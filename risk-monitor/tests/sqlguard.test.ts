import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openNodeDb } from '../src/core/db/node.ts';
import { createMartSchema } from '../src/core/dict/ddl.ts';
import { GuardError } from '../src/core/ask/sqlguard.ts';
import { runUserSql } from '../src/core/ask/execute.ts';

const db = openNodeDb(':memory:');
createMartSchema(db);
db.insertMany('vendors', ['entity_code', 'vendor_id', 'vendor_name', 'bank_account'], [['KR10', 'V1', '가람테크', '110-234-567890'], ['KR20', 'V2', '나래상사', '220-111-222333'], ['VN11', 'V3', 'Song Hong', '9704']]);
db.insertMany('payments', ['entity_code', 'payment_id', 'vendor_id', 'paid_at', 'amount_krw'], [['KR10', 'P1', 'V1', '2026-12-01 10:00:00', 100], ['KR20', 'P2', 'V2', '2026-12-02 10:00:00', 900]]);
db.insertMany('_truth', ['entity_code', 'scenario_id', 'indicator_id', 'ref_type', 'ref_id'], [['KR10', 'S01', 'P2P-07', 'payments', 'P1']]);
db.insertMany('fx_rates', ['month', 'currency', 'rate_krw'], [['2026-12', 'USD', 1400]]);

const q = (sql: string, codes = ['KR10'], pii = false) => runUserSql(db, sql, { codes, pii });

test('볼 수 있는 법인만 나온다', () => {
  assert.deepEqual(q('select vendor_id from vendors').rows, [['V1']]);
  assert.deepEqual(q('select vendor_id from vendors order by 1;', ['KR10', 'KR20']).rows, [['V1'], ['V2']]);
  assert.deepEqual(q('select count(*) from vendors', []).rows, [[0]]);
});

test('조인·하위 질의·CTE·별칭에서도 법인 조건이 지켜진다', () => {
  assert.deepEqual(q('select v.vendor_name, p.amount_krw from payments p join vendors v using (entity_code, vendor_id)').rows, [['가람테크', 100]]);
  assert.deepEqual(q("with big as (select * from payments where amount_krw > 0) select count(*) from big").rows, [[1]]);
  assert.deepEqual(q("with recursive n(x) as (select 1 union all select x + 1 from n where x < 3), p as (select * from payments) select count(*) from n, p").rows, [[3]]);
  assert.deepEqual(q("select (select count(*) from \"payments\"), (select sum(amount_krw) from [payments]), (select count(*) from `payments`)").rows, [[1, 100, 1]]);
  assert.deepEqual(q("select count(*) from 'payments'").rows, [[1]]);
  assert.deepEqual(q('SELECT count(*) FROM PAYMENTS').rows, [[1]]);
  assert.deepEqual(q("select vendor_id from vendors union all select vendor_id from payments").rows, [['V1'], ['V1']]);
  assert.deepEqual(q('select rate_krw from fx_rates').rows, [[1400]]);
});

test('개인정보 열은 권한이 없으면 가린다', () => {
  assert.equal(q('select bank_account from vendors').rows[0][0], '110-***-***890');
  assert.equal(q('select bank_account from vendors', ['KR10'], true).rows[0][0], '110-234-567890');
  assert.equal(q('select * from vendors').rows[0].includes('110-234-567890'), false);
});

test('쓰기, 여러 문장, 다른 문장은 막는다', () => {
  for (const sql of [
    "delete from vendors", "insert into vendors values (1)", "update vendors set vendor_name='x'", 'drop table vendors', "attach 'x.db' as y", 'pragma table_info(vendors)',
    "select 1; select 2", "with x as (select 1) delete from vendors", 'explain select 1', '', '  ;; ', 'vacuum', "create table t(a)", "select 1; drop table vendors --",
  ]) assert.throws(() => q(sql), GuardError, sql);
});

test('숨긴 표와 스키마 우회는 막는다', () => {
  for (const sql of [
    'select * from _truth', 'select * from "_truth"', "select * from '_truth'", 'select * from [_truth]', 'select * from `_TRUTH`', 'select * from main.vendors', 'select * from "main".vendors', 'select * from [MAIN].[vendors]',
    'select * from main . vendors', 'select * from/**/main./**/vendors', 'select * from temp.run_scope', 'select * from run_scope', 'select * from sqlite_master', 'select * from sqlite_schema', "select * from pragma_table_info('vendors')", "select * from 'sqlite_master'",
    'select * from mart_meta', 'select sql from sqlite_temp_master', "with vendors as (select 1) select * from vendors", "with a as (select 1), payments as (select 2) select * from payments", 'with _truth as (select 1) select * from _truth',
    'select main.vendors.vendor_id from vendors', "select load_extension('x')", "select readfile('/etc/passwd')", 'select randomblob(1000000000)', 'select zeroblob(10)', "select * from fsdir('/')", 'select ?', 'select :a', 'select $x', 'select "unclosed', "select 'x",
  ]) assert.throws(() => q(sql), GuardError, sql);
});

test('주석이나 문자열로 감춘 문장도 막거나 무해하다', () => {
  assert.throws(() => q('select 1 /* ; */ ; /* x */ delete from vendors'), GuardError);
  assert.deepEqual(q("select 'delete from vendors; --' as t").rows, [['delete from vendors; --']]);
  assert.deepEqual(q("select vendor_id -- 주석; drop\n from vendors").rows, [['V1']]);
  assert.throws(() => q('select 1 /* 안 닫힘'), GuardError);
  // 데이터에 우연히 나온 예약어 같은 별칭
  assert.deepEqual(q("select replace(vendor_name, '가', 'A') r from vendors").rows, [['A람테크']]);
});

test('조인 조건이 빠진 큰 곱은 막고, 자르면 알린다', () => {
  db.insertMany('customers', ['entity_code', 'customer_id', 'customer_name'], Array.from({ length: 3000 }, (_, i) => ['KR10', `C${i}`, `고객${i}`]));
  assert.throws(() => q('select count(*) from customers a, customers b, customers c'), GuardError);
  assert.throws(() => q('select (select count(*) from customers b, customers c where b.customer_name <> a.customer_name) from customers a'), GuardError);
  assert.equal(q('select count(*) from customers a join customers b using (entity_code, customer_id)').rows[0][0], 3000);
  // 이름을 붙이려고 같은 표를 여러 번 잇는 것은 막지 않는다
  const named = 'select count(b.customer_name), count(c.customer_name), count(d.customer_name) from customers a'
    + ['b', 'c', 'd'].map((x) => ` left join customers ${x} on ${x}.entity_code = a.entity_code and ${x}.customer_id = a.customer_id`).join('');
  assert.deepEqual(q(named).rows[0], [3000, 3000, 3000]);
  assert.equal(q('select count(*) from customers a where exists (select 1 from customers b where b.entity_code = a.entity_code and b.customer_id = a.customer_id)').rows[0][0], 3000);
  // 조건이 빠진 바깥 조인과, OR로 나뉜 찾기 안에 숨은 큰 곱은 막는다
  assert.throws(() => q('select count(*) from customers a left join customers b on b.customer_name <> a.customer_name left join customers c on c.customer_name <> b.customer_name'), GuardError);
  const r = runUserSql(db, 'select customer_id from customers', { codes: ['KR10'], maxRows: 10 });
  assert.equal(r.rows.length, 10);
  assert.equal(r.truncated, true);
});

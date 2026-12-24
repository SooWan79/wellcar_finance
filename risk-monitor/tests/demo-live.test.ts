// '실시간 재생'에서 한 건씩 넣는 거래(L1~L6) 시험. 넣은 거래가 이야기에 적힌 지표에 걸리는지 여기서 따로 쓴 SQL로 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openNodeDb } from '../src/core/db/node.ts';
import type { Db } from '../src/core/db/types.ts';
import { generateDemo } from '../src/core/demo/generate.ts';
import { applyLive, isApplied } from '../src/core/demo/live.ts';
import { LIVE_EVENTS } from '../src/core/demo/scenarios.ts';
import { SOURCE_TABLES, TABLES } from '../src/core/dict/tables.ts';
import { REFS } from '../src/core/detect/refs.ts';
import { addDays, addMonths } from '../src/core/time.ts';

/** 지표마다 그 건(:ref)이 걸리는지. 걸리면 한 줄이 나온다 */
const CAUGHT: Record<string, string> = {
  'P2P-07': `SELECT 1 FROM payments p JOIN vendor_changes c ON c.entity_code = p.entity_code AND c.vendor_id = p.vendor_id AND c.field = '계좌번호' AND c.new_value = p.payee_account
    WHERE p.entity_code = 'KR10' AND p.payment_id = :ref AND p.amount_krw >= 10000000 AND c.changed_at < p.paid_at AND substr(c.changed_at, 1, 10) >= date(substr(p.paid_at, 1, 10), '-14 days')`,
  'CRD-03': `SELECT 1 FROM card_transactions WHERE entity_code = 'KR40' AND txn_id = :ref AND merchant_category = '유흥주점' AND approval_status = '승인' AND substr(used_at, 12, 2) = '01'`,
  'P2P-01': `SELECT 1 FROM payments q JOIN payments p ON p.entity_code = q.entity_code AND p.vendor_id = q.vendor_id AND p.amount = q.amount AND p.invoice_id = q.invoice_id AND p.payment_id <> q.payment_id
    WHERE q.entity_code = 'KR20' AND q.payment_id = :ref AND p.paid_at < q.paid_at AND substr(p.paid_at, 1, 10) >= date(substr(q.paid_at, 1, 10), '-30 days')`,
  'TRY-01': `SELECT 1 FROM bank_transactions b WHERE b.entity_code = 'KR60' AND b.txn_id = :ref AND b.direction = '출금' AND b.amount_krw >= 1000000
    AND NOT EXISTS (SELECT 1 FROM vendors v WHERE v.entity_code = 'KR60' AND v.bank_account = b.counterparty_account) AND NOT EXISTS (SELECT 1 FROM employees m WHERE m.entity_code = 'KR60' AND m.bank_account = b.counterparty_account)
    AND NOT EXISTS (SELECT 1 FROM bank_transactions o WHERE o.entity_code = 'KR60' AND o.account_no = b.counterparty_account)`,
  'ITG-04': `SELECT 1 FROM access_logs a JOIN employees m USING (entity_code, emp_id) WHERE a.entity_code = 'KR50' AND a.log_id = :ref AND a.action = '다운로드' AND a.record_count >= 10000 AND a.system_name = '설계도면' AND m.status = '재직' AND m.resign_date > substr(a.accessed_at, 1, 10)`,
  'INV-02': `SELECT 1 FROM inventory_adjustments WHERE entity_code = 'CN12' AND adj_id = :ref AND value_krw BETWEEN -61000000 AND -59000000 AND qty_diff < 0 AND reason = '폐기'`,
};
const counts = (db: Db): number[] => SOURCE_TABLES.map((t) => Number(db.get<{ n: number }>(`SELECT count(*) n FROM ${t.name}`)?.n));

async function ledger(today: string): Promise<Db> {
  const db = openNodeDb(':memory:');
  await generateDemo(db, { today });
  return db;
}

for (const [today, clock] of [['2026-12-24', '10:20:00'], ['2027-01-01', '00:30:00'], ['2027-03-01', '06:00:00'], ['2028-02-29', '23:50:10']]) {
  test(`${today} ${clock}에 여섯 건을 넣으면 모두 지표에 걸린다`, async () => {
    const db = await ledger(today);
    const now = `${today} ${clock}`;
    const before = db.get<{ n: number }>('SELECT count(*) n FROM payments')?.n ?? 0;
    for (const e of LIVE_EVENTS) {
      assert.equal(isApplied(db, e.id), false);
      const r = applyLive(db, e.id, { today, now });
      assert.deepEqual([r.entity_code, r.indicator, r.ref_type], [e.entity, e.indicator, REFS[e.indicator].table], e.id);
      assert.ok(db.get(CAUGHT[e.indicator], { ref: r.ref_id }), `${e.id} 지표에 걸리지 않음`);
      assert.equal(isApplied(db, e.id), true);
      const kept = counts(db);
      assert.throws(() => applyLive(db, e.id, { today, now }), /이미 넣은 거래입니다/);
      assert.deepEqual(counts(db), kept, `${e.id} 두 번째에 자료가 늘어남`);
    }
    assert.equal(db.get<{ n: number }>('SELECT count(*) n FROM payments')?.n, before + 2);

    // 넣은 건에 지금보다 뒤의 시각이 없고, 이어진 번호가 모두 있다
    for (const t of SOURCE_TABLES) for (const c of t.columns) {
      const id = t.key.find((k) => k !== 'entity_code');
      if (c.type === 'datetime') assert.ok((db.get<{ v: string | null }>(`SELECT max(${c.name}) v FROM ${t.name} WHERE ${id} LIKE '%-LIVE-%'`)?.v ?? '') <= now, `${t.name}.${c.name}`);
      const [table, col] = (c.ref ?? '').split('.');
      if (!table) continue;
      const same = table !== 'entities' && t.columns.some((x) => x.name === 'entity_code') && TABLES.find((x) => x.name === table)?.key.includes('entity_code') ? 'x.entity_code = a.entity_code AND ' : '';
      assert.deepEqual(db.all(`SELECT a.${c.name} v FROM ${t.name} a WHERE a.${id} LIKE '%-LIVE-%' AND a.${c.name} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${table} x WHERE ${same}x.${col} = a.${c.name})`), [], `${t.name}.${c.name}`);
    }
    // 새벽 1시 결제는 아직 그 시각이 안 됐으면 어제 것으로 넣는다
    const used = db.get<{ used_at: string }>("SELECT used_at FROM card_transactions WHERE txn_id LIKE '%LIVE%'")?.used_at ?? '';
    assert.equal(used.slice(0, 10), clock < '01:12:36' ? addDays(today, -1) : today);
  });
}

test('한 건만 따로 넣어도 되고, 순서를 바꿔도 된다', async () => {
  const today = '2027-07-05';
  const db = await ledger(today);
  for (const e of [...LIVE_EVENTS].reverse()) assert.ok(db.get(CAUGHT[e.indicator], { ref: applyLive(db, e.id, { today, now: `${today} 14:05:00` }).ref_id }), e.id);
});

test('없는 번호와 빈 장부는 까닭을 알려 주고, 반쯤 넣은 자료를 남기지 않는다', async () => {
  const today = '2026-12-24';
  const db = await ledger(today);
  const at = { today, now: `${today} 10:00:00` };
  assert.throws(() => applyLive(db, 'L9', at), /준비되지 않은 거래입니다/);
  // 지급을 넣은 뒤 은행 출금에서 막히게 한다
  db.run("DELETE FROM bank_transactions WHERE entity_code IN ('KR10', 'KR20')");
  const before = counts(db);
  for (const id of ['L1', 'L3']) assert.throws(() => applyLive(db, id, at), /회사 계좌 자료가 없어/);
  assert.deepEqual(counts(db), before);
  assert.equal(isApplied(db, 'L1'), false);
});

test('달마다 넣어 봐도 늘 걸린다', async () => {
  for (let i = 0; i < 4; i += 1) {
    const today = `${addMonths('2026-11', i * 3)}-${['01', '15', '27', '30'][i]}`;
    const db = await ledger(today);
    for (const e of LIVE_EVENTS) assert.ok(db.get(CAUGHT[e.indicator], { ref: applyLive(db, e.id, { today, now: `${today} 07:15:00` }).ref_id }), `${today} ${e.id}`);
  }
});

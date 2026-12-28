// 원천에서 받지 않은 열. 질문하기가 그것을 '비어 있다'거나 '없다'로 세지 않고, 지표와 다른 화면이 하듯 빼고 까닭을 말하는지 본다
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { asking } from './helpers/ask.ts';
import { won } from '../src/core/format.ts';
import { TABLE, hasEntity } from '../src/core/dict/tables.ts';
import { BASES, MEASURES } from '../src/core/ask/semantic.ts';
import type { AskTurn } from '../src/core/api/contract.ts';

const app = await demoApp();
after(() => app.close());
const { ask, chain, sql, one, refused } = asking(app);
const run = (text: string): void => { app.mart.run(text, {}); };

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const USED = "coalesce(approval_status, '') <> '취소' AND amount_krw > 0";
const said = (n: number): string => n.toLocaleString('ko-KR');
/** 한 열을 잠시 비우고(모든 법인이 함께 쓰는 표는 통째로) 물어본 뒤 되돌린다 */
async function without(column: string, entity: string, work: () => Promise<void>): Promise<void> {
  const [t, c] = column.split('.');
  const own = hasEntity(TABLE[t]) ? `entity_code = '${entity}'` : '1 = 1';
  run(`CREATE TEMP TABLE kept AS SELECT rowid AS at, ${c} AS v FROM ${t} WHERE ${own}`);
  run(`UPDATE ${t} SET ${c} = NULL WHERE ${own}`);
  try { await work(); } finally {
    run(`UPDATE ${t} SET ${c} = (SELECT v FROM kept WHERE at = ${t}.rowid) WHERE ${own}`);
    run('DROP TABLE kept');
  }
}
/** 표를 한 번도 받지 않은 것처럼 비운다. 맞춰 둔 표는 0건을 받은 것과 가리려고 맞춘 기록도 지운다 */
async function never(table: string, entity: string, work: () => Promise<void>): Promise<void> {
  const p = { table, entity };
  const maps = app.sys.all('SELECT m.* FROM connector_mappings m JOIN connectors c ON c.id = m.connector_id WHERE c.entity_code = :entity AND m.target = :table', p);
  run(`CREATE TEMP TABLE kept AS SELECT * FROM ${table} WHERE entity_code = '${entity}'`);
  run(`DELETE FROM ${table} WHERE entity_code = '${entity}'`);
  app.sys.run('DELETE FROM connector_mappings WHERE target = :table AND connector_id IN (SELECT id FROM connectors WHERE entity_code = :entity)', p);
  try { await work(); } finally {
    run(`INSERT INTO ${table} SELECT * FROM kept`);
    run('DROP TABLE kept');
    if (maps.length) app.sys.insertMany('connector_mappings', Object.keys(maps[0]), maps.map((r) => Object.values(r)));
  }
}
/** 답에 쓴 SQL이 읽는 원장의 열. 행을 가리키는 번호와 이 시스템이 채우는 표는 뺀다 */
function read(t: AskTurn): string[] {
  const at = Object.fromEntries([...Object.values(BASES).map((b) => [b.a, b.table]), ...[...t.sql!.matchAll(/\b(?:FROM|JOIN) ([a-z_]+) ([a-z]\w*)/g)].map(([, table, a]) => [a, table])]);
  return [...new Set([...t.sql!.matchAll(/\b([a-z]\w*)\.([a-z_]+)/g)].filter(([, a, c]) => { const d = TABLE[at[a]]; return d && d.group !== 'RESULT' && c !== 'entity_code' && !d.key.includes(c) && d.columns.some((x) => x.name === c); }).map(([, a, c]) => `${at[a]}.${c}`))];
}

test('어느 볼 값이든 그 값이 읽는 열을 받지 않은 법인은 까닭을 말하고 뺀다', async () => {
  // 뺄 것이 있는지 모를 뿐 셈할 수 있는 값이다. 취소한 결제와 지운 계정을 표시하지 않는 원천에는 그런 행이 아예 없는 때가 많다
  const fine = new Set(['card_transactions.approval_status', 'user_accounts.status role_holders']);
  const asks = new Map<string, { key: string; before: AskTurn }[]>();
  for (const [key, m] of Object.entries(MEASURES)) {
    if (!BASES[m.base] || TABLE[BASES[m.base].table]?.group === 'RESULT' || !m.words.length) continue;
    const before = (await ask(`케미칼 ${m.label}`)).turn;
    // 케미칼은 공사를 하지 않아 그 표가 없다
    if (!before.data) { assert.match(before.answer, /^케미칼에서는 '공사 진행' 자료를 한 건도 받지 않아 답할 수 없습니다/); continue; }
    for (const c of read(before)) if (!fine.has(c) && !fine.has(`${c} ${key}`)) asks.set(c, [...(asks.get(c) ?? []), { key, before }]);
  }
  assert.ok(asks.size > 80);
  for (const [column, list] of asks) await without(column, 'KR20', async () => {
    for (const { key, before } of list) {
      const { turn } = await ask(before.question);
      if (JSON.stringify(turn.data?.result.rows) !== JSON.stringify(before.data!.result.rows)) assert.match(turn.answer, /받지 않아/, `${column}을 비웠는데 ${key}에 말이 없습니다: ${turn.answer}`);
    }
  });
});
test('표를 통째로 받지 않은 법인을 물으면 없다고 하지 않고, 그룹의 답에는 뺐다고 적는다', async () => {
  const of = new Map<string, string[]>();
  for (const [key, m] of Object.entries(MEASURES)) {
    const t = BASES[m.base]?.table;
    if (t && TABLE[t].group !== 'RESULT' && t !== 'entities' && hasEntity(TABLE[t]) && m.words.length) of.set(t, [...(of.get(t) ?? []), key]);
  }
  assert.ok(of.size > 25);
  for (const [table, keys] of of) await never(table, 'KR20', async () => {
    const label = TABLE[table].label;
    for (const k of keys) {
      const { turn } = await ask(`케미칼 ${MEASURES[k].label}`);
      refused(turn);
      assert.ok(turn.answer.startsWith(`케미칼에서는 '${label}' 자료를 한 건도 받지 않아 답할 수 없습니다.`), `${table} ${k}: ${turn.answer}`);
    }
    // 그 표를 점검하기로 한 법인이면 이름을 대고, 하지 않는 업무일 수도 있으면 자료가 있는 법인만 적는다
    const all = (await ask(MEASURES[keys[0]].label)).turn;
    assert.match(all.answer, new RegExp(`'${label.replace(/[()]/g, '\\$&')}' 자료를 받지 않아 뺐습니다|'${label.replace(/[()]/g, '\\$&')}' 자료(가 있는 법인 \\d+곳을|를) 보았습니다`), `${table}: ${all.answer}`);
  });
});
test('받지 않은 표의 값은 0이 아니라 비워 두고, 비율과 차이와 조건에 쓰는 표가 없으면 그 법인을 통째로 뺀다', async () => {
  await never('ap_invoices', 'KR20', async () => {
    const both = (await ask('법인별 지급액과 매입액')).turn;
    const row = both.data!.result.rows.find((r) => r[0] === '케미칼')!;
    assert.ok(Number(row[1]) > 0 && row[2] === null, both.answer);
    assert.match(both.answer, /케미칼은 '매입 송장' 자료를 받지 않아 그 값에는 들어 있지 않습니다/);
    const gap = (await ask('법인별 지급액과 매입액 차이')).turn;
    assert.ok(!gap.data!.result.rows.some((r) => r.includes('케미칼')), gap.answer);
    assert.match(gap.answer, /케미칼은 '매입 송장' 자료를 받지 않아 뺐습니다/);
    const more = (await ask('케미칼보다 매입액이 큰 법인')).turn;
    refused(more);
    assert.match(more.answer, /^케미칼은 '매입 송장' 자료를 한 건도 받지 않아 견줄 기준으로 쓸 수 없습니다/);
    refused((await ask('케미칼 매입 비중')).turn);
    // 권하는 질문도 답할 수 있는 것만 적는다
    const { turn } = await ask('케미칼 이번 달 매입액');
    refused(turn);
    assert.ok(turn.options!.length > 0);
    for (const q of turn.options!) assert.ok((await ask(q)).turn.data, q);
  });
  await never('employees', 'KR20', async () => {
    refused((await ask('케미칼 퇴직했는데 계정이 살아 있는 사람')).turn);
    assert.match((await ask('퇴직했는데 계정이 살아 있는 사람')).turn.answer, /케미칼은 '임직원' 자료를 받지 않아 뺐습니다/);
  });
});
test('0건을 받은 법인은 없다고 답하고, 준비 중인 법인은 그룹의 답에 적지 않는다', async () => {
  const id = app.sys.all<{ id: string }>("SELECT id FROM connectors WHERE entity_code = 'KR40' ORDER BY id LIMIT 1")[0].id;
  refused((await ask('리테일 올해 안전사고 건수')).turn);
  app.sys.run("INSERT INTO connector_mappings (connector_id, target, mapping, updated_at) VALUES (:id, 'safety_incidents', :m, '2026-09-01 00:00:00')", { id, m: JSON.stringify({ target: 'safety_incidents', source: 'INCIDENTS', enabled: true, columns: {} }) });
  const { turn } = await ask('리테일 올해 안전사고 건수');
  assert.deepEqual(turn.data!.result.rows, [[0]], turn.answer);
  assert.match(turn.answer, /리테일에는 .*없습니다/);
  app.sys.run("DELETE FROM connector_mappings WHERE target = 'safety_incidents' AND connector_id = :id", { id });
  assert.doesNotMatch((await ask('올해 매출')).turn.answer, /받지 않아|자료가 있는 법인/);
});
test('날짜, 묶음의 조건, 기한, 금액 기준에 쓰는 열도 본다', async () => {
  const rest = "entity_code <> 'KR20'";
  const last = one(`SELECT 100.0 * sum(total_liabilities_krw) / sum(equity_krw) FROM monthly_financials f WHERE ${rest} AND month = (SELECT max(month) FROM monthly_financials z WHERE z.entity_code = f.entity_code)`);
  await without('monthly_financials.total_liabilities_krw', 'KR20', async () => {
    const { turn } = await ask('그룹 부채비율');
    assert.ok(Math.abs(Number(turn.data!.result.rows[0][0]) - last) < 1e-9, turn.answer);
    assert.match(turn.answer, /케미칼은 월별 재무의 부채 총계를 한 건도 받지 않아 뺐습니다/);
    // 견줄 기준이 된 법인에 값이 없으면 '큰 곳이 없다'고 하지 않는다
    const more = (await ask('케미칼보다 부채비율이 높은 법인')).turn;
    refused(more);
    assert.match(more.answer, /^케미칼은 .*받지 않아 견줄 기준으로 쓸 수 없습니다/);
  });
  await without('employees.hire_date', 'KR20', async () => refused((await ask('케미칼 올해 입사자 수')).turn));
  await without('employees.resign_date', 'KR20', async () => {
    refused((await ask('케미칼 올해 퇴직자 수')).turn);
    refused((await ask('케미칼 작년 말 직원 수')).turn);
    // 때를 말하지 않으면 재직 상태로 센다
    assert.deepEqual((await ask('케미칼 퇴직자 수')).turn.data!.result.rows, sql("SELECT count(*) FROM employees WHERE entity_code = 'KR20' AND status = '퇴직'"));
  });
  await without('payroll.overtime_hours', 'KR20', async () => {
    refused((await ask('케미칼 연장근로 52시간 넘는 직원')).turn);
    const { turn } = await ask('법인별 매출과 연장근로 시간');
    assert.ok(!turn.data!.result.rows.some((r) => r.includes('케미칼')), turn.answer);
    assert.match(turn.answer, /케미칼은 .*연장근로 시간을 한 건도 받지 않아 뺐습니다/);
  });
  await without('ap_invoices.due_date', 'KR20', async () => {
    const { turn } = await ask('이번 주에 기한 되는 송장');
    assert.match(turn.answer, new RegExp(`모두 ${one(`SELECT count(*) FROM ap_invoices WHERE ${rest} AND status IS NOT '지급완료' AND due_date BETWEEN '2026-12-21' AND '2026-12-27'`)}건`));
    assert.match(turn.answer, /케미칼은 매입 송장의 지급 기일을 한 건도 받지 않아 뺐습니다/);
  });
  await without('customers.credit_limit_krw', 'KR20', async () => assert.match((await ask('여신 한도 100억 넘는 고객')).turn.answer, /케미칼은 .*한도.*받지 않아 뺐습니다/));
  await without('ar_invoices.customer_id', 'KR20', async () => assert.match((await ask('고객별 매출')).turn.answer, /케미칼은 .*받지 않아 뺐습니다/));
});
test('퇴직한 사람이 없는 법인은 퇴사일이 비어 있어도 빼지 않는다', async () => {
  const none = sql("SELECT entity_code FROM employees GROUP BY 1 HAVING sum(resign_date <> '') IS NOT 1 AND sum(CASE WHEN resign_date <> '' OR status = '퇴직' THEN 1 ELSE 0 END) = 0");
  assert.ok(none.length > 0);
  const { turn } = await ask('법인별 월별 직원 수');
  assert.doesNotMatch(turn.answer, /받지 않아/);
  assert.equal(new Set(turn.data!.result.rows.map((r) => r[1])).size, one('SELECT count(DISTINCT entity_code) FROM employees'));
});
test('내역은 금액을 받지 않아도 보이고, 합계에서 빠진 것을 알린다', async () => {
  await without('contracts.amount_krw', 'KR20', async () => {
    const n = one("SELECT count(*) FROM contracts WHERE end_date BETWEEN '2027-01-01' AND '2027-12-31' AND status IS NOT '해지'");
    const { turn } = await ask('내년에 끝나는 계약');
    assert.match(turn.answer, new RegExp(`모두 ${n}건`), turn.answer);
    assert.match(turn.answer, /케미칼은 계약의 .*받지 않아 금액이 비어 있고 합계에도 들어 있지 않습니다/);
    const own = (await ask('케미칼 내년에 끝나는 계약')).turn;
    assert.ok(own.data!.result.rows.length > 0, own.answer);
    assert.doesNotMatch(own.answer, /모두 더하면/);
  });
});
test('취소 여부를 받지 않은 법인의 카드 사용도 빠뜨리지 않는다', async () => {
  run("UPDATE card_transactions SET approval_status = NULL WHERE entity_code = 'KR50'");
  const all = one(`SELECT sum(amount_krw) FROM card_transactions WHERE entity_code = 'KR50' AND date(used_at) ${Y}`);
  assert.ok(all > 0);
  assert.ok((await ask('제약 카드 사용액')).turn.answer.includes(won(all)));
  assert.deepEqual((await ask('카드 사용 건수')).turn.data!.result.rows, sql(`SELECT count(*) FROM card_transactions WHERE ${USED} AND date(used_at) ${Y}`));
});
test('영수증 칸을 받지 않은 법인은 영수증이 없다고 세지 않고 뺐다고 적는다', async () => {
  run("UPDATE card_transactions SET receipt_attached = NULL WHERE entity_code = 'KR60'");
  const n = one(`SELECT count(*) FROM card_transactions WHERE ${USED} AND receipt_attached = 0 AND entity_code <> 'KR60' AND date(used_at) ${Y}`);
  const [first, by, next] = await chain('영수증 없는 카드 사용 건수', '법인별로', '카드 사용액은?');
  assert.deepEqual(first.data!.result.rows, [[n]], first.answer);
  assert.match(first.answer, /로지스는 법인카드 사용의 영수증 첨부를 한 건도 받지 않아 뺐습니다\. 원천에 있는 값이면 데이터 연결에서 그 열을 이어 주세요\./);
  assert.ok(!by.data!.result.rows.some((r) => r.includes('로지스')), by.answer);
  // 영수증을 묻지 않으면 다시 넣는다
  const more = (await ask('법인별 카드 사용액')).turn;
  assert.ok(more.data!.result.rows.some((r) => r.includes('로지스')), more.answer);
  assert.ok(next.data, next.answer);
  const only = (await ask('로지스 영수증 없는 카드 사용 건수')).turn;
  refused(only);
  assert.match(only.answer, /^로지스에서는 법인카드 사용의 영수증 첨부를 한 건도 받지 않아 답할 수 없습니다\./);
  // 첨부율도 0%라고 하지 않는다
  refused((await ask('로지스 영수증 첨부율')).turn);
});
test('시각 없이 날짜만 받은 법인은 심야로도 심야가 아닌 것으로도 세지 않는다', async () => {
  run("UPDATE card_transactions SET used_at = substr(used_at, 1, 10) || ' 00:00:00' WHERE entity_code = 'KR40'");
  const { turn } = await ask('심야 카드 사용 건수');
  assert.deepEqual(turn.data!.result.rows, sql(`SELECT count(*) FROM card_transactions WHERE ${USED} AND entity_code <> 'KR40' AND (substr(used_at, 12, 2) >= '23' OR substr(used_at, 12, 2) < '05') AND date(used_at) ${Y}`));
  assert.match(turn.answer, /리테일은 .*사용 시각을 한 건도 받지 않아 뺐습니다/);
  refused((await ask('리테일 심야 카드 사용 내역')).turn);
  const hours = (await ask('리테일 시간대별 카드 사용 건수')).turn;
  assert.deepEqual(hours.data!.result.rows.map((r) => r[0]), ['시각 없음'], hours.answer);
});
test('수금 상태를 받지 않아도 받은 금액이 있으면 미수금을 셈한다', async () => {
  run("UPDATE ar_invoices SET status = NULL WHERE entity_code = 'KR30'");
  const left = one("SELECT sum(amount_krw - coalesce(collected_krw, 0)) FROM ar_invoices WHERE entity_code = 'KR30'");
  assert.ok((await ask('건설 미수금')).turn.answer.includes(won(left)));
  run("UPDATE ar_invoices SET collected_krw = NULL WHERE entity_code = 'KR30'");
  const { turn } = await ask('건설 미수금');
  refused(turn);
  assert.match(turn.answer, /매출채권의 수금 상태나 .*을 한 건도 받지 않아|한 건도 받지 않아 답할 수 없습니다/);
});
test('지표로 찾는 질문도 그 지표를 점검할 수 없는 법인을 뺀다', async () => {
  run("UPDATE ap_invoices SET po_no = NULL WHERE entity_code = 'KR20'");
  const { turn } = await ask('발주번호 없는 송장 건수');
  assert.deepEqual(turn.data!.result.rows, [[one("SELECT count(*) FROM ap_invoices WHERE coalesce(trim(po_no), '') = '' AND entity_code <> 'KR20'")]], turn.answer);
  assert.match(turn.answer, new RegExp(`${said(Number(turn.data!.result.rows[0][0]))}건`));
  assert.match(turn.answer, /케미칼은 매입 송장의 발주번호를 한 건도 받지 않아 뺐습니다/);
});

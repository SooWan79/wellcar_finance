// 한 질문에 여러 뜻이 섞인 말: 금액과 건수, 지금 있는 수와 쌓이는 값, 비율로 세운 순서
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import type { AskTurn } from '../src/core/api/contract.ts';

const app = await demoApp();
after(() => app.close());

async function ask(question: string, threadId: string | null = null, user = 'admin', scope?: string): Promise<{ turn: AskTurn; id: string }> {
  const r = await app.lines(user, 'POST', '/api/ask', { question, threadId, scope });
  assert.equal(r.status, 200, question);
  const e = r.events.at(-1);
  assert.equal(e.t, 'done', `${question}: ${JSON.stringify(e)}`);
  return { turn: e.turn, id: e.threadId };
}
const sql = (text: string): unknown[][] => app.mart.raw(text, {}, 5000).rows;
const one = (text: string): unknown => sql(text)[0][0];
const near = (a: unknown, b: unknown, why: string): void => {
  if (typeof a === 'number' && typeof b === 'number') assert.ok(Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * 1e-9), `${why}: ${a} 대신 ${b}`);
  else assert.equal(a, b, why);
};
/** 열 이름으로 꺼낸 표. 셈한 값끼리 견주려고 줄마다 배열로 준다 */
const rowsOf = (t: AskTurn, ...names: string[]): unknown[][] => {
  assert.ok(t.data, `${t.question}: ${t.answer}`);
  const at = names.map((n) => { const i = t.data!.result.columns.indexOf(n); assert.ok(i >= 0, `${t.question}: ${n} 열이 없습니다(${t.data!.result.columns.join(', ')})`); return i; });
  return t.data.result.rows.map((r) => at.map((i) => r[i]));
};
/** 물은 값이 직접 쓴 SQL과 줄마다 같은지. 순서는 보지 않는다 */
async function same(question: string, names: string[], text: string, said?: RegExp): Promise<AskTurn> {
  const { turn } = await ask(question);
  const got = rowsOf(turn, ...names).map(String).sort();
  assert.deepEqual(got, sql(text).map(String).sort(), `${question}: ${turn.answer}`);
  if (said) assert.match(turn.answer, said, question);
  return turn;
}

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const NAME = (sub: string, cols: string): string => `SELECT e.short_name, ${cols} FROM (${sub}) z JOIN entities e USING (entity_code)`;
const PEOPLE = "(SELECT count(*) FROM employees u WHERE u.entity_code = e.entity_code AND status <> '퇴직')";

// ───── 금액과 건수 ─────
for (const [q, names, text] of [
  ['법인별 발주금액과 건수', ['법인', '발주액', '발주 건수'], NAME(`SELECT entity_code, sum(amount_krw) a, count(*) n FROM purchase_orders WHERE status <> '취소' AND po_date ${Y} GROUP BY 1`, 'a, n')],
  ['법인별 매출 금액이랑 건수', ['법인', '매출', '매출 건수'], NAME(`SELECT entity_code, sum(amount_krw) a, count(*) n FROM ar_invoices WHERE revenue_date ${Y} GROUP BY 1`, 'a, n')],
  ['법인별 지급 건수와 금액', ['법인', '지급 건수', '지급액'], NAME(`SELECT entity_code, sum(amount_krw) a, count(*) n FROM payments WHERE date(paid_at) ${Y} GROUP BY 1`, 'n, a')],
] as [string, string[], string][]) test(`금액과 건수를 함께: ${q}`, async () => { await same(q, names, text); });

test('건수만 물으면 금액 열을 앞세우지 않는다', async () => {
  const { turn } = await ask('법인별 매출 건수');
  assert.equal(turn.data!.result.columns[1], '매출 건수');
  assert.equal(turn.data!.result.columns.length, 2);
});

// ───── 지금 있는 수와 쌓이는 값 ─────
test('직원 수와 매출을 함께 물으면 직원 수는 지금, 매출은 기간으로 본다', async () => {
  for (const q of ['법인별 매출과 직원 수', '법인별 직원 수와 매출']) {
    const t = await same(q, ['법인', '매출', '직원 수'], `SELECT e.short_name, (SELECT sum(amount_krw) FROM ar_invoices r WHERE r.entity_code = e.entity_code AND revenue_date ${Y}), ${PEOPLE} FROM entities e WHERE e.entity_code IN (SELECT entity_code FROM employees)`.replace(', (SELECT sum', ', (SELECT coalesce(sum').replace('sum(amount_krw)', 'sum(amount_krw), 0)'));
    assert.match(t.answer, /직원 수는 12월 24일 현재의 상태입니다/, q);
  }
  const t = await same('법인별 재고와 직원 수', ['법인', '직원 수'], `SELECT e.short_name, ${PEOPLE} FROM entities e WHERE e.entity_code IN (SELECT entity_code FROM employees)`);
  assert.match(t.answer, /직원 수는 12월 24일 현재의 상태입니다/);
  const pay = await same('법인별 직원 수와 급여 총액', ['법인', '직원 수', '급여'], `SELECT e.short_name, ${PEOPLE}, (SELECT sum(gross_pay_krw) FROM payroll p WHERE p.entity_code = e.entity_code AND month BETWEEN '2026-01' AND '2026-12') FROM entities e WHERE e.entity_code IN (SELECT entity_code FROM employees)`);
  assert.match(pay.answer, /최근 12개월/);
});
test('미수금과 재고처럼 지금을 재는 값끼리도 함께 본다', async () => {
  for (const q of ['법인별 미수금과 재고 금액', '매출액이랑 미수금 고객별', '고객 수 대비 매출']) {
    const { turn } = await ask(q);
    assert.ok(turn.data, `${q}: ${turn.answer}`);
    assert.ok(turn.data.result.columns.length >= 2, q);
  }
});
test('지난 때의 직원 수와 고객 수는 그때 있던 수다', async () => {
  const on = (d: string): string => `SELECT count(*) FROM employees WHERE hire_date <= '${d}' AND (coalesce(resign_date, '') = '' OR resign_date > '${d}')`;
  const first = async (q: string): Promise<AskTurn> => (await ask(q)).turn;
  const nov = await first('11월 직원 수');
  assert.equal(nov.data!.result.rows[0][0], one(on('2026-11-30')));
  assert.match(nov.answer, /11월 30일에 재직하거나 휴직 중이던 사람을 세었습니다/);
  assert.equal((await first('올해 직원 수')).data!.result.rows[0][0], one("SELECT count(*) FROM employees WHERE status <> '퇴직'"));
  assert.equal((await first('올해 입사자 수')).data!.result.rows[0][0], one(`SELECT count(*) FROM employees WHERE hire_date ${Y}`));
  const all = await first('올해 고객 수');
  assert.equal(all.data!.result.rows[0][0], one('SELECT count(*) FROM customers'));
  assert.match(all.answer, /'올해 신규 고객 수'라고 물어봐 주세요/);
  assert.match((await first('올해 신규 고객 수')).answer, new RegExp(`모두 ${one(`SELECT count(*) FROM customers WHERE created_date ${Y}`)}곳`));
  const month = await first('월별 직원 수 추이');
  const rows = month.data!.result.rows;
  assert.equal(rows.length, 12);
  assert.deepEqual(rows[4], ['2026-05', one(on('2026-05-31'))]);
  assert.deepEqual(rows[11], ['2026-12', one(on('2026-12-24'))]);
  assert.match(month.answer, /달마다 마지막 날에 있던 수입니다/);
  // 달마다 센 사람을 더하면 뜻이 없다
  assert.doesNotMatch((await first('법인별 월별 직원 수')).answer, /기간 전체/);
  assert.match((await first('2024년 직원 수')).answer, /퇴사한 기록이 2025년 10월부터 있어/);
});

// ───── 증가율 ─────
test('증가율을 물으면 늘어난 금액이 아니라 비율이 큰 순서로 본다', async () => {
  const { turn } = await ask('전년 동기 대비 매출 증가율이 가장 높은 법인');
  const rate = rowsOf(turn, '증감률').flat() as (number | null)[];
  const known = rate.filter((x): x is number => x != null);
  assert.deepEqual(known, [...known].sort((a, b) => b - a));
  assert.match(turn.answer, /가장 큰 비율로 늘어난 곳은 .+% ?\(/);
  const low = rowsOf((await ask('전년 대비 매출 감소율이 큰 법인')).turn, '증감률').flat().filter((x): x is number => x != null);
  assert.deepEqual(low, [...low].sort((a, b) => a - b));
  const sum = rowsOf((await ask('전년 대비 매출 많이 늘어난 법인')).turn, '증감').flat() as number[];
  assert.deepEqual(sum, [...sum].sort((a, b) => b - a));
  near(rowsOf(turn, '증감률')[0][0], Math.max(...known), '첫 줄');
});

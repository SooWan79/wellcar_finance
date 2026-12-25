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

// ───── 상위 몇 % ─────
test("'상위 10%'는 자료가 있는 곳을 세어 그 10%만 고른다", async () => {
  for (const [q, unit, groups, asc] of [
    ['매출 상위 10% 고객', '곳', `SELECT sum(amount_krw) v FROM ar_invoices WHERE revenue_date ${Y} GROUP BY entity_code, customer_id`, false],
    ['매출 하위 5프로 고객', '곳', `SELECT sum(amount_krw) v FROM ar_invoices WHERE revenue_date ${Y} GROUP BY entity_code, customer_id`, true],
    ['카드 많이 쓴 상위 3% 직원', '명', `SELECT sum(CASE WHEN approval_status = '취소' THEN min(amount_krw, 0) ELSE amount_krw END) v FROM card_transactions WHERE date(used_at) ${Y} GROUP BY entity_code, emp_id`, false],
  ] as const) {
    const { turn } = await ask(q);
    const pct = Number(/\d+/.exec(q)![0]);
    const all = one(`SELECT count(*) FROM (${groups})`) as number;
    const n = Math.round((all * pct) / 100);
    assert.equal(turn.data!.result.rows.length, n, `${q}: ${turn.answer}`);
    near(turn.data!.result.rows[0][2], one(`SELECT v FROM (${groups}) ORDER BY v ${asc ? '' : 'DESC'} LIMIT 1`), q);
    assert.match(turn.answer, new RegExp(`자료가 있는 (고객|직원) ${all}${unit} 가운데 ${asc ? '하위' : '상위'} ${pct}%인 ${n}${unit}[을를] 골랐습니다`), q);
  }
});
test("이어 물으면 '상위 10%'를 새 조건에서 다시 센다", async () => {
  const first = await ask('매출 상위 10% 고객');
  const next = await ask('12월만', first.id);
  const all = one("SELECT count(*) FROM (SELECT 1 FROM ar_invoices WHERE revenue_date BETWEEN '2026-12-01' AND '2026-12-24' GROUP BY entity_code, customer_id)") as number;
  assert.equal(next.turn.data!.result.rows.length, Math.max(1, Math.round(all / 10)), next.turn.answer);
  assert.equal((await ask('상위 3곳만', next.id)).turn.data!.result.rows.length, 3);
});
test('무엇의 몇 %인지 알 수 없으면 되묻는다', async () => {
  assert.match((await ask('카드 사용액 상위 10%')).turn.answer, /무엇의 상위 10%인지 알지 못했습니다/);
  assert.match((await ask('법인별 월별 매출 상위 10%')).turn.answer, /때로 나누면서 상위 10%만 고르지는 못합니다/);
});

// ───── 기준에 맞는 것이 몇이고, 없으면 무엇이 가장 가까운가 ─────
test('한 건이나 한 달이 기준을 넘는 사람은 몇 명인지부터 답한다', async () => {
  const over = (n: number): string => `SELECT emp_id, sum(overtime_hours) h FROM payroll WHERE month BETWEEN '2026-01' AND '2026-12' AND overtime_hours > ${n} GROUP BY entity_code, emp_id`;
  const { turn } = await ask('연장근로 50시간 초과한 직원');
  assert.match(turn.answer, new RegExp(`연장근로 시간이 50시간 넘는 달이 있는 직원은 모두 ${one(`SELECT count(*) FROM (${over(50)})`)}명입니다\\. 그런 달만 더하면`));
  const top = (await ask('연장근로 60시간 넘는 직원 상위 3명')).turn;
  assert.match(top.answer, /연장근로 시간이 60시간 넘는 달만 직원별로 더하면/);
  assert.equal(top.data!.result.rows.length, 3);
  const po = (await ask('1억 넘는 발주를 한 직원')).turn;
  assert.match(po.answer, new RegExp(`1억 원 넘는 발주가 있는 직원은 모두 ${one(`SELECT count(*) FROM (SELECT 1 FROM purchase_orders WHERE status <> '취소' AND po_date ${Y} AND amount_krw > 1e8 GROUP BY entity_code, requester_id)`)}명입니다`));
});
test("'할인율 15% 넘는 판매가 많은 고객'은 그런 판매를 고객마다 센다", async () => {
  const { turn } = await ask('할인율 15% 넘는 판매가 많은 고객');
  const want = sql(`SELECT count(*) FROM sales_orders WHERE status <> '취소' AND so_date ${Y} AND discount_pct > 15 GROUP BY entity_code, customer_id ORDER BY 1 DESC`).flat();
  assert.deepEqual(rowsOf(turn, '건수').flat(), want, turn.answer);
  assert.match(turn.answer, new RegExp(`할인율이 15% 넘는 수주가 있는 고객은 모두 ${want.length}곳`));
});
test('기준에 맞는 것이 없으면 없다고 하고 가장 가까운 값을 말한다', async () => {
  for (const [q, said] of [
    ['매출 1조 넘는 법인', /매출이 1조 원 넘는 법인은 없습니다\. 매출이 가장 큰 곳은 전자로 [\d,]+억/],
    ['반품률 90% 넘는 고객', /반품률이 90% 넘는 고객은 없습니다\. 반품률이 가장 높은 곳은 .+로 [\d.]+%입니다/],
    ['연장근로 200시간 넘는 직원', /200시간 넘는 달이 있는 직원은 없습니다\. 연장근로 시간이 가장 많은 것은 2026년 \d+월 .+ 건으로 [\d.]+시간입니다/],
    ['한 건에 1000억 넘는 지급', /1,000억 원 넘는 지급을 찾지 못했습니다\. 지급금액이 가장 큰 것은/],
    ['할인율 90% 넘는 판매', /할인율이 가장 높은 것은 .+ 건으로 [\d.]+%입니다/],
  ] as [string, RegExp][]) assert.match((await ask(q)).turn.answer, said, q);
  // 지금 상태를 보는 값은 기간을 넓혀도 달라지지 않는다
  const vn = (await ask('리스크 점수가 99점 넘는 법인', null, 'vn11')).turn.answer;
  assert.match(vn, /위험도가 99점 넘는 법인은 없습니다\. 위험도가 가장 높은 곳은 전자 베트남으로/);
  assert.doesNotMatch(vn, /기간을 넓혀/);
});
test('기준을 넘는 달만 물으면 그런 달만 보여 준다', async () => {
  const months = `SELECT month, sum(revenue_krw - cogs_krw - sga_krw) v FROM monthly_financials WHERE month >= '2026-01' GROUP BY 1`;
  const cut = Math.round((one(`SELECT avg(v) FROM (${months})`) as number) / 1e8);
  const { turn } = await ask(`영업이익 ${cut}억 넘는 달`);
  const want = sql(`SELECT month FROM (${months}) WHERE v > ${cut}e8 ORDER BY 1`).flat();
  assert.deepEqual(rowsOf(turn, '월').flat(), want, turn.answer);
  assert.match(turn.answer, new RegExp(`${cut}억 원 넘는 달은 모두 ${want.length}개입니다`));
});
test('나누어 볼 기준으로 쓴 말을 따로 못 보았다고 하지 않는다', async () => {
  assert.doesNotMatch((await ask('로그인 실패가 많은 계정')).turn.answer, /함께 보지 못했습니다/);
});

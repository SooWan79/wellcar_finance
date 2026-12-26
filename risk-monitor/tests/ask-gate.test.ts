// 알아들은 말을 모두 썼는지 보는 문지기와, 비율, 없는 값, 확인할 거래, 새 알림. 숫자는 직접 쓴 SQL과 견준다
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { asking } from './helpers/ask.ts';
import type { AskTurn } from '../src/core/api/contract.ts';

const app = await demoApp();
after(() => app.close());
const { ask, chain, sql, one, rowsOf, refused, again } = asking(app);

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const near = (got: unknown, want: number, why: string): void => assert.ok(Math.abs(Number(got) - want) < 1e-6, `${why}: ${got} !== ${want}`);
const only = (t: AskTurn, column: string): unknown => rowsOf(t, column)[0][0];

// ───── 이익률 ─────
const RATES: [string, string, string][] = [
  ['매출총이익률', '매출총이익', 'revenue_krw - cogs_krw'], ['영업이익률', '영업이익', 'operating_profit_krw'], ['순이익률', '순이익', 'net_income_krw'],
];
test('매출총이익률과 순이익률은 영업이익률로 바꾸지 않고 저마다 셈한다', async () => {
  for (const [rate, profit, sum] of RATES) {
    const text = `100.0 * sum(${sum}) / sum(revenue_krw)`;
    const total = (await ask(rate)).turn;
    near(only(total, rate), one(`SELECT ${text} FROM monthly_financials WHERE month BETWEEN '2026-01' AND '2026-12'`), rate);
    assert.equal(only(total, profit), one(`SELECT sum(${sum}) FROM monthly_financials WHERE month BETWEEN '2026-01' AND '2026-12'`), profit);
    const [name, best] = sql(`SELECT e.short_name, ${text} FROM monthly_financials f JOIN entities e USING (entity_code) WHERE month BETWEEN '2026-01' AND '2026-12' GROUP BY 1 ORDER BY 2 DESC LIMIT 1`)[0];
    const row = rowsOf((await ask(`${rate}이 가장 높은 법인`)).turn, '법인', rate)[0];
    assert.equal(row[0], name);
    near(row[1], Number(best), `${rate} 1위`);
  }
  const values = RATES.map(([, , sum]) => one(`SELECT sum(${sum}) FROM monthly_financials WHERE month BETWEEN '2026-01' AND '2026-12'`));
  assert.equal(new Set(values).size, 3, '세 이익이 같으면 시험이 되지 않습니다');
  const low = (await ask('매출총이익률 20% 밑인 법인')).turn;
  assert.equal(low.data!.result.rows.length, one("SELECT count(*) FROM (SELECT 1 FROM monthly_financials WHERE month BETWEEN '2026-01' AND '2026-12' GROUP BY entity_code HAVING 100.0 * sum(revenue_krw - cogs_krw) / sum(revenue_krw) < 20)"));
  again(['법인별 순이익률', '매출총이익률 20% 밑인 법인', '전자와 케미칼의 순이익률 비교']);
});

// ───── 없는 값 ─────
test('자료에 없는 값은 비슷한 값으로 바꾸지 않고, 왜 못 보는지와 대신 물을 말을 알려 준다', async () => {
  for (const [q, why] of [
    ['순매출액', /순매출은 한 번에 셈하지 못합니다/], ['순부채', /순액은 셈하지 못합니다/], ['판매 단가', /판매 단가는/], ['고객 단가', /단가는/], ['카드 한도', /한도는/],
    ['개인 카드 사용액', /개인 카드만/], ['할인 금액', /할인 금액/], ['입고 금액', /./], ['월별 순매출액', /순매출/],
  ] as const) { const { turn } = await ask(q); refused(turn); assert.match(turn.answer, why, q); }
});

test('쓰지 않은 말이 남으면 그 말을 뺀 숫자를 답하지 않는다', async () => {
  for (const q of ['영업사원 카드 사용액', '취소된 송장 금액', '주말 매출', '심야 매입액', '영수증 없는 송장 건수', '확인할 영업이익', '주말 카드 사용액과 평일 카드 사용액의 비중']) refused((await ask(q)).turn);
});

// ───── 확인할 거래 ─────
const FLAG: [string, string, string, string][] = [
  ['카드 사용', 'card_transactions', "txn_id", "AND approval_status <> '취소' AND amount_krw > 0"], ['지급', 'payments', 'payment_id', ''], ['송장', 'ap_invoices', 'invoice_id', ''], ['발주', 'purchase_orders', 'po_no', "AND status <> '취소'"],
];
const flagged = (what: string, table: string, key: string, more = ''): number => one(`SELECT ${what} FROM ${table} t WHERE EXISTS (SELECT 1 FROM risk_alerts a WHERE a.ref_type = '${table}' AND a.entity_code = t.entity_code AND a.ref_id = t.${key} AND a.status <> '종결') ${more}`);
test("'확인할, 확인이 필요한, 기준에 걸린, 알림이 뜬' 거래는 끝나지 않은 알림이 가리키는 건이다", async () => {
  for (const [noun, table, key, more] of FLAG) for (const say of ['확인할', '확인이 필요한', '기준에 걸린', '알림이 뜬']) {
    const { turn } = await ask(`${say} ${noun} 건수`);
    assert.equal(only(turn, `${noun} 건수`), flagged('count(*)', table, key, more), `${say} ${noun}`);
    assert.match(turn.answer, /알림이 아직 끝나지 않은 것만 보았습니다/, `${say} ${noun}`);
  }
  assert.equal(only((await ask('확인할 카드 사용액')).turn, '카드 사용액'), flagged('sum(amount_krw)', 'card_transactions', 'txn_id', "AND approval_status <> '취소' AND amount_krw > 0"));
  assert.equal(rowsOf((await ask('법인별 확인할 카드 사용 건수')).turn, '카드 사용 건수').reduce((n, [v]) => n + Number(v), 0), flagged('count(*)', 'card_transactions', 'txn_id', "AND approval_status <> '취소' AND amount_krw > 0"));
  assert.equal(only((await ask('처리할 알림 건수')).turn, '알림 건수'), one("SELECT count(*) FROM risk_alerts WHERE status <> '종결'"));
  again(['확인할 카드 사용 건수', '기준에 걸린 지급 건수', '처리할 알림 건수']);
});

test("'확인해 줘, 확인할 수 있어'는 조건이 아니라 보여 달라는 말이다", async () => {
  const all = only((await ask('카드 사용액')).turn, '카드 사용액');
  for (const q of ['카드 사용액 확인해 줘', '카드 사용액 확인할 수 있어?', '카드 사용액 확인 부탁해']) assert.equal(only((await ask(q)).turn, '카드 사용액'), all, q);
});

// ───── 새 알림 ─────
test("'새 알림'은 찾은 날로 보고, 기간을 물어도 나누어 물어도 같은 자료다", async () => {
  const found = (where: string): number => one(`SELECT count(*) FROM risk_alerts WHERE ${where}`);
  for (const [q, where] of [
    ['새 알림 건수', `date(detected_at) ${Y}`], ['지난달 새 알림 건수', "detected_at LIKE '2026-11%'"], ['올해 새로운 알림은 몇 건이야?', `date(detected_at) ${Y}`], ['새 알림 중 카드 알림은 몇 건', `date(detected_at) ${Y} AND process = 'CRD'`],
  ]) assert.equal(only((await ask(q)).turn, '알림 건수'), found(where), q);
  assert.notEqual(found("detected_at LIKE '2026-11%'"), found("event_date LIKE '2026-11%'"), '찾은 날과 일어난 날의 수가 같으면 시험이 되지 않습니다');
  assert.deepEqual(rowsOf((await ask('월별 새 알림 건수')).turn, '월', '알림 건수'), sql(`SELECT substr(detected_at, 1, 7), count(*) FROM risk_alerts WHERE date(detected_at) ${Y} GROUP BY 1 ORDER BY 1`));
  const top = sql(`SELECT e.short_name, count(*) FROM risk_alerts a JOIN entities e USING (entity_code) WHERE date(a.detected_at) ${Y} GROUP BY 1 ORDER BY 2 DESC LIMIT 1`)[0];
  assert.deepEqual(rowsOf((await ask('새 알림이 가장 많은 법인')).turn, '법인', '알림 건수')[0], top);
  const next = rowsOf((await chain('지난달 알림 건수', '새 알림은?'))[1], 'detected_at').flat();
  assert.deepEqual([next.length, next.filter((d) => !String(d).startsWith('2026-11'))], [found("detected_at LIKE '2026-11%'"), []]);
  // '신규'는 알림의 상태 이름이다
  assert.equal(only((await ask('신규 알림 건수')).turn, '알림 건수'), found(`status = '신규' AND event_date ${Y}`));
});

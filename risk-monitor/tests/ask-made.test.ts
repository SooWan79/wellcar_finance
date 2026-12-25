// '올해 등록한 거래처의 매입액'처럼 언제 생긴 대상인지로 좁혀 묻는 질문. 이 말을 거래한 날로 읽으면 회사 전체 금액을 답하게 된다
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { asking } from './helpers/ask.ts';
import { won } from '../src/core/format.ts';

const app = await demoApp();
after(() => app.close());
const { ask, chain, sql, one, rowsOf, refused, again } = asking(app);

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const LAST = "BETWEEN '2025-01-01' AND '2025-12-31'";
/** 이 때에 생긴 대상의 번호만 */
const made = (table: string, id: string, when: string, day = 'created_date'): string => `EXISTS (SELECT 1 FROM ${table} q WHERE q.entity_code = x.entity_code AND q.${id} = x.${id} AND q.${day} ${when})`;
const buy = (when: string, day = Y): number => one(`SELECT sum(amount_krw) FROM ap_invoices x WHERE posting_date ${day} AND ${made('vendors', 'vendor_id', when)}`);
const card = (when: string, day = Y): number => one(`SELECT sum(amount_krw) FROM card_transactions x WHERE (approval_status <> '취소' OR amount_krw < 0) AND date(used_at) ${day} AND ${made('employees', 'emp_id', when, 'hire_date')}`);
/** 답이 말한 금액이 직접 셈한 값인지 */
async function says(question: string, value: number, also?: RegExp): Promise<void> {
  const { turn } = await ask(question);
  assert.ok(value > 0, `${question}: 견줄 값이 없습니다`);
  assert.ok(turn.answer.includes(won(value)), `${question}: ${won(value)} 대신 ${turn.answer}`);
  if (also) assert.match(turn.answer, also, question);
}

test('등록한 때로 거래처를 고르면 그 거래처와의 거래만 더하고 어느 때인지 밝힌다', async () => {
  for (const q of ['올해 등록한 거래처 매입액', '올해 새로 등록한 거래처의 매입액', '거래처 중 올해 등록한 곳의 매입액', '올해 신규 거래처 매입액', '올해 거래를 시작한 업체 매입액']) await says(q, buy(Y), /거래처는 등록한 날이 2026년 1월 1일부터 12월 24일까지인 곳만 보았습니다/);
  await says('작년에 등록한 거래처 올해 매입액', buy(LAST), /올해\(2026년 1월 1일부터 12월 24일까지\)의 자료/);
  await says('올해 등록된 거래처 발주액', one(`SELECT sum(amount_krw) FROM purchase_orders x WHERE status <> '취소' AND po_date ${Y} AND ${made('vendors', 'vendor_id', Y)}`));
  await says('2020년까지 등록한 거래처 매입액', buy("<= '2020-12-31'"), /등록한 날이 2020년 12월 31일까지인 곳만/);
  await says('등록한 지 3개월 안 된 거래처 매입액', buy(">= '2026-09-25'"));
});
test('고객과 계약, 직원도 생긴 때로 고른다', async () => {
  for (const q of ['올해 등록한 고객 매출', '올해 등록한 거래처 매출']) await says(q, one(`SELECT sum(amount_krw) FROM ar_invoices x WHERE revenue_date ${Y} AND ${made('customers', 'customer_id', Y)}`), /고객은 등록한 날이/);
  await says('올해 체결한 계약의 발주액', one(`SELECT sum(amount_krw) FROM purchase_orders x WHERE status <> '취소' AND po_date ${Y} AND ${made('contracts', 'contract_no', Y, 'signed_date')}`), /계약은 체결한 날이/);
  await says('올해 입사한 직원 카드 사용액', card(Y), /직원은 입사한 날이 2026년 1월 1일부터 12월 24일까지인 사람만/);
  await says('입사한 지 1년 안 된 직원 카드 사용액', card(">= '2025-12-25'"), /입사한 지 1년 안 된 직원의 카드 사용액/);
  await says('작년에 입사한 직원들의 올해 카드 사용액', card(LAST));
});
test('거래처나 계약의 수를 물으면 등록하거나 체결한 날로 센다', async () => {
  for (const [q, text] of [
    ['올해 등록한 거래처 수', `SELECT count(*) FROM vendors WHERE created_date ${Y}`], ['작년에 등록한 거래처 수', `SELECT count(*) FROM vendors WHERE created_date ${LAST}`], ['올해 등록한 고객 수', `SELECT count(*) FROM customers WHERE created_date ${Y}`],
    ['올해 체결한 계약 건수', `SELECT count(*) FROM contracts WHERE signed_date ${Y}`], ['3월에 체결한 계약 건수', "SELECT count(*) FROM contracts WHERE signed_date LIKE '2026-03%'"],
    ['입사 1년 미만 직원 수', "SELECT count(*) FROM employees WHERE status <> '퇴직' AND hire_date >= '2025-12-25'"], ['근속 5년 이상 직원 수', "SELECT count(*) FROM employees WHERE status <> '퇴직' AND hire_date <= '2021-12-24'"],
    ['올해 입사한 직원 수', `SELECT count(*) FROM employees WHERE hire_date ${Y}`], ['등록된 거래처 수', 'SELECT count(*) FROM vendors'],
  ]) { const { turn } = await ask(q); assert.equal(turn.data!.result.rows[0][0], one(text), `${q}: ${turn.answer}`); }
  assert.match((await ask('올해 체결한 계약 금액')).turn.answer, /체결한 날 기준으로/);
});
test('함께 적은 금액 조건을 버리지 않는다', async () => {
  const over = (n: number): number => sql(`SELECT vendor_id FROM ap_invoices x WHERE posting_date ${Y} AND ${made('vendors', 'vendor_id', Y)} GROUP BY entity_code, vendor_id HAVING sum(amount_krw) > ${n}`).length;
  assert.equal((await ask('올해 새로 등록한 거래처 중 매입 1억 넘는 곳')).turn.data!.result.rows.length, over(1e8));
  const { turn } = await ask('올해 새로 등록한 거래처 중 매입 100억 넘는 곳');
  assert.equal(over(1e10), 0);
  assert.match(turn.answer, /매입액이 100억 원 넘는 거래처는 없습니다/);
  const last = (await ask('작년에 등록한 거래처 중 매입 10억 넘는 곳')).turn;
  assert.deepEqual(rowsOf(last, '매입액').flat(), sql(`SELECT sum(amount_krw) n FROM ap_invoices x WHERE posting_date ${Y} AND ${made('vendors', 'vendor_id', LAST)} GROUP BY entity_code, vendor_id HAVING n > 1000000000 ORDER BY n DESC`).flat());
});
test("'빼고'가 붙으면 그 거래처를 빼고, '만'이라고 이어 물으면 앞 질문을 좁힌다", async () => {
  await says('작년에 등록한 거래처 빼고 매입액', one(`SELECT sum(amount_krw) FROM ap_invoices x WHERE posting_date ${Y} AND NOT ${made('vendors', 'vendor_id', LAST)}`), /인 곳을 빼고 보았습니다/);
  const [, only] = await chain('거래처별 매입액', '작년에 등록한 거래처만');
  assert.deepEqual(only.data!.result.columns.slice(0, 3), ['거래처', '법인', '매입액']);
  assert.deepEqual(rowsOf(only, '매입액').flat(), sql(`SELECT sum(amount_krw) n FROM ap_invoices x WHERE posting_date ${Y} AND ${made('vendors', 'vendor_id', LAST)} GROUP BY entity_code, vendor_id ORDER BY n DESC`).flat());
});
test('거래가 없으면 회사 전체가 아니라 없다고 답한다', async () => {
  const { turn } = await ask('11월에 등록한 거래처에 지급한 금액');
  assert.equal(one(`SELECT count(*) FROM payments x WHERE ${made('vendors', 'vendor_id', "LIKE '2026-11%'")}`), 0);
  assert.match(turn.answer, /2026년 11월에 등록한 거래처의 지급을 찾지 못했습니다/);
});
test('전표나 송장처럼 날짜가 곧 등록한 날인 자료에서는 덧붙인 말로 본다', async () => {
  assert.equal((await ask('지난달 등록된 전표 건수')).turn.data!.result.rows[0][0], one("SELECT count(*) FROM journal_entries WHERE posting_date LIKE '2026-11%'"));
});
test('언제 생겼는지로 고를 수 없으면 까닭을 말하고 답하지 않는다', async () => {
  for (const [q, why] of [['올해 등록한 품목 매출', /거래처, 고객, 계약, 직원입니다/], ['오래전에 등록한 거래처 매입액', /언제부터 언제까지인지 알지 못했습니다/], ['올해 등록한 거래처와 작년에 등록한 거래처 매입 비교', /한 번에 하나만 고를 수 있습니다/]] as [string, RegExp][]) {
    const { turn } = await ask(q);
    refused(turn);
    assert.match(turn.answer, why, q);
  }
});
test('생긴 때를 말한 질문을 다시 쓴 것도 같은 SQL이 된다', () => {
  again(['올해 등록한 거래처 매입액', '올해 등록한 고객 매출', '11월에 등록한 거래처에 지급한 금액', '작년에 등록한 거래처 올해 매입액', '올해 체결한 계약의 발주액', '올해 새로 등록한 거래처 중 매입 1억 넘는 곳', '올해 입사한 직원 카드 사용액', '올해 등록한 거래처 수', '올해 신규 거래처 매입액', '올해 체결한 계약 건수',
    '3월에 체결한 계약 목록', '입사한 지 1년 안 된 직원 카드 사용액', '입사 1년 미만 직원 수', '근속 5년 이상 직원 수', '등록한 지 3개월 안 된 거래처 매입액', '2020년 이전에 등록한 거래처 매입액', '2025년 3월 이후 등록한 고객 매출', '올해 등록한 거래처 빼고 매입액', '작년에 입사한 사원들 부서별 카드 사용액',
    '올해 등록한 거래처의 알림', '올해 등록한 거래처별 매입액', '최근 등록한 거래처 매입액', '입사 반년 안 된 직원 카드 사용액', '근속 10년 넘은 직원 연장근로', '입사한 지 2주 이내인 직원 카드 사용액']);
});

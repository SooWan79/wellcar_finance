// '매출 100억 넘는 고객은 몇 곳이야', '올해 거래한 거래처 수', '카드 쓴 직원은 몇 명'처럼 건수가 아니라 그런 곳과 사람을 세는 질문. 숫자는 직접 쓴 SQL과 견준다
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { asking } from './helpers/ask.ts';
import type { AskTurn } from '../src/core/api/contract.ts';

const app = await demoApp();
after(() => app.close());
const { ask, chain, one, refused, again } = asking(app);

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const NOV = "BETWEEN '2026-11-01' AND '2026-11-30'";
/** 답이 말한 곳과 사람의 수 */
const said = (t: AskTurn): number => { const m = /(?:모두|수는|가운데) ([\d,]+)(?:곳|명)/.exec(t.answer); assert.ok(t.data && m, `${t.question}: ${t.answer}`); return Number(m[1].replace(/,/g, '')); };
async function heads(question: string, text: string): Promise<AskTurn> {
  const { turn } = await ask(question);
  const n = one(text);
  assert.ok(n > 0, `${question}: 셀 것이 없으면 시험이 되지 않습니다`);
  assert.equal(said(turn), n, `${question}: ${turn.answer}`);
  return turn;
}
const over = (from: string, by: string, having: string): string => `SELECT count(*) FROM (SELECT 1 FROM ${from} GROUP BY ${by} HAVING ${having})`;
const distinct = (from: string, key: string): string => `SELECT count(DISTINCT entity_code || '|' || ${key}) FROM ${from}`;
const CARD = `card_transactions WHERE (approval_status <> '취소' OR amount_krw < 0) AND date(used_at) ${Y}`;
const PAYROLL = "payroll WHERE month BETWEEN '2026-01' AND '2026-12'";

test("금액과 시간의 기준은 '몇 곳, 몇 명'을 붙여도 건수가 아니라 그 값에 건다", async () => {
  await heads('매출 100억 넘는 고객은 몇 곳이야', over(`ar_invoices WHERE revenue_date ${Y}`, 'entity_code, customer_id', 'sum(amount_krw) > 1e10'));
  await heads('매출 2000억 넘는 법인은 몇 곳', over(`ar_invoices WHERE revenue_date ${Y}`, 'entity_code', 'sum(amount_krw) > 2e11'));
  await heads('매입 100억 넘는 거래처는 몇 곳?', over(`ap_invoices WHERE posting_date ${Y}`, 'entity_code, vendor_id', 'sum(amount_krw) > 1e10'));
  await heads('매입액이 10억 원 넘는 거래처는 몇 곳이야?', over(`ap_invoices WHERE posting_date ${Y}`, 'entity_code, vendor_id', 'sum(amount_krw) > 1e9'));
  for (const q of ['카드 500만원 넘게 쓴 직원 몇 명', '카드 사용액이 500만 원 넘는 직원은 몇 명이야?']) await heads(q, over(CARD, 'entity_code, emp_id', 'sum(amount_krw) > 5e6'));
  await heads('연장근로 50시간 초과한 직원 몇 명', distinct(`${PAYROLL} AND overtime_hours > 50`, 'emp_id'));
  await heads('지난달 연장근로 40시간 넘은 사람 몇 명', distinct("payroll WHERE month = '2026-11' AND overtime_hours > 40", 'emp_id'));
  await heads('광고비가 10억 넘는 법인은 몇 곳', over(`journal_entries j JOIN accounts a ON a.account_code = j.account_debit WHERE a.account_name = '광고선전비' AND j.posting_date ${Y}`, 'j.entity_code', 'sum(j.amount_krw) > 1e9'));
});

test("'몇 명이야'를 빼고 물은 답과 이어서 물은 답도 같은 수다", async () => {
  const people = over(CARD, 'entity_code, emp_id', 'sum(amount_krw) > 5e6');
  const [first, next] = await chain('카드 사용액이 500만 원 넘는 직원', '몇 명이야?');
  assert.deepEqual([said(first), said(next)], [one(people), one(people)]);
});

test('두 값을 견주거나 앞 기간과 견준 뒤에도 남은 곳을 센다', async () => {
  const per = (table: string, date: string): string => `(SELECT entity_code, sum(amount_krw) AS n FROM ${table} WHERE ${date} ${Y} GROUP BY 1)`;
  await heads('매출이 매입보다 큰 법인은 몇 곳이야?', `SELECT count(*) FROM ${per('ar_invoices', 'revenue_date')} a JOIN ${per('ap_invoices', 'posting_date')} b USING (entity_code) WHERE a.n > b.n`);
  const month = (m: string): string => `sum(CASE WHEN revenue_date LIKE '${m}%' THEN amount_krw ELSE 0 END)`;
  await heads('지난달 매출이 줄어든 법인은 몇 곳이야?', over('ar_invoices', 'entity_code', `${month('2026-11')} < ${month('2026-10')}`));
  const meal = (w: string): string => `sum(CASE WHEN t.purpose = '${w}' THEN t.amount_krw ELSE 0 END)`;
  await heads('접대비가 회의비보다 많은 부서는 몇 곳이야?', over(`card_transactions t JOIN employees u ON u.entity_code = t.entity_code AND u.emp_id = t.emp_id WHERE (t.approval_status <> '취소' OR t.amount_krw < 0) AND date(t.used_at) ${Y}`, 'u.entity_code, u.dept_code', `${meal('접대비')} > ${meal('회의비')}`));
  const deal = (table: string, date: string): string => `SELECT entity_code, vendor_id, ${table === 'payments' ? 'amount_krw, 0' : '0, amount_krw'} FROM ${table} WHERE date(${date}) ${Y}`;
  await heads('지급액이 발주액보다 큰 거래처는 몇 곳이야?', `WITH z(e, v, paid, ordered) AS (${deal('payments', 'paid_at')} UNION ALL ${deal('purchase_orders', 'po_date')}) SELECT count(*) FROM (SELECT 1 FROM z GROUP BY e, v HAVING sum(paid) > sum(ordered) AND sum(ordered) > 0)`);
});

test('그 일을 한 거래처와 직원만 센다. 등록된 전체 수가 아니다', async () => {
  await heads('올해 발주한 거래처 수', distinct(`purchase_orders WHERE po_date ${Y}`, 'vendor_id'));
  await heads('올해 발주한 거래처는 몇 곳이야?', distinct(`purchase_orders WHERE po_date ${Y}`, 'vendor_id'));
  await heads('올해 지급한 거래처 수', distinct(`payments WHERE date(paid_at) ${Y}`, 'vendor_id'));
  await heads('올해 계약한 거래처 수', distinct(`contracts WHERE start_date ${Y}`, 'vendor_id'));
  for (const q of ['카드 쓴 직원 수', '카드 쓴 직원은 몇 명이야?']) await heads(q, distinct(CARD, 'emp_id'));
  await heads('이번 달 휴가 쓴 직원 수', distinct("leaves WHERE start_date BETWEEN '2026-12-01' AND '2026-12-24'", 'emp_id'));
  await heads('전표를 입력한 직원 수', distinct(`journal_entries WHERE date(entry_at) ${Y}`, 'created_by'));
  await heads('알림이 있는 법인 수', `SELECT count(DISTINCT entity_code) FROM risk_alerts WHERE event_date ${Y}`);
  await heads('지급실행 권한 가진 사람 몇 명', "SELECT count(DISTINCT a.entity_code || '|' || a.emp_id) FROM user_roles r JOIN user_accounts a USING (entity_code, account_id) WHERE r.role_name = '지급실행' AND a.status <> '삭제'");
});

test("'거래한'은 버리지 않고 무엇을 거래로 보았는지 답에 밝힌다", async () => {
  const deals = (tables: [string, string][], key: string, at: string): string => `SELECT count(*) FROM (${tables.map(([t, d]) => `SELECT entity_code, ${key} FROM ${t} WHERE date(${d}) ${at}`).join(' UNION ')})`;
  const { answer } = await heads('올해 거래한 거래처 수', deals([['purchase_orders', 'po_date'], ['ap_invoices', 'posting_date'], ['payments', 'paid_at']], 'vendor_id', Y));
  assert.match(answer, /발주와 송장, 지급 가운데 한 건이라도 있는 곳만/);
  const sold = await heads('지난달 거래한 고객 수', deals([['sales_orders', 'so_date'], ['ar_invoices', 'revenue_date']], 'customer_id', NOV));
  assert.match(sold.answer, /수주와 매출 가운데 한 건이라도/);
});

test('무엇을 세는지 알 수 없으면 큰 수를 답하지 않고 되묻는다', async () => {
  for (const q of ['매출은 몇 명이야?', '카드 사용액 몇 곳']) refused((await ask(q)).turn);
  again(['매출 100억 넘는 고객은 몇 곳이야', '올해 발주한 거래처 수', '카드 쓴 직원은 몇 명이야?', '알림이 있는 법인 수', '연장근로 50시간 초과한 직원 몇 명']);
});

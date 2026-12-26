// 직원 명단과 직급 '사원', 그리고 '가장 많은 것, 가장 오래된 것'을 고르는 질문. 숫자는 직접 쓴 SQL과 견준다
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { asking } from './helpers/ask.ts';
import type { AskTurn } from '../src/core/api/contract.ts';

const app = await demoApp();
after(() => app.close());
const { ask, chain, sql, one, rowsOf, refused } = asking(app);

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const CARD = `card_transactions t JOIN employees u ON u.entity_code = t.entity_code AND u.emp_id = t.emp_id WHERE (t.approval_status <> '취소' OR t.amount_krw < 0) AND date(t.used_at) ${Y}`;
const HERE = "FROM employees u WHERE u.status <> '퇴직'";
const team = (name: string): string => `u.dept_code IN (SELECT dept_code FROM departments d WHERE d.entity_code = u.entity_code AND d.dept_name = '${name}')`;
const answered = (t: AskTurn): unknown[][] => { assert.ok(t.data, `${t.question}: ${t.answer}`); return t.data.result.rows; };
const names = (t: AskTurn, column = 'emp_name'): unknown[] => rowsOf(t, column).flat();

// ───── 직원 명단과 직급 ─────
test('직원 명단은 카드 내역이 아니라 다니는 직원의 이름이다', async () => {
  for (const [q, where] of [['인사팀 직원 명단', team('인사팀')], ['영업팀 직원 명단', team('영업팀')], ['전자 직원 명단', "u.entity_code = 'KR10'"]] as const) {
    const { turn } = await ask(q);
    assert.deepEqual(names(turn).sort(), sql(`SELECT emp_name ${HERE} AND ${where}`).flat().sort(), q);
    assert.match(turn.answer, /퇴직한 직원은 빼고 보았습니다/, q);
  }
  const all = (await ask('직원 목록')).turn;
  assert.ok(all.answer.includes(`모두 ${one(`SELECT count(*) ${HERE}`)}명`), all.answer);
  assert.ok(!rowsOf(all, 'status').flat().includes('퇴직'));
  // 퇴직자를 물으면 퇴직자를 보인다
  assert.ok(rowsOf((await ask('올해 퇴직자 명단')).turn, 'emp_name').length > 0);
});

test("'사원'은 뒤에 값이나 직원이 오면 직급이고, 그렇게 읽었다고 답에 적는다", async () => {
  const wants: [string, string][] = [
    ['사원 직원 수', `SELECT count(*) ${HERE} AND u.position = '사원'`],
    ['사원 카드 사용액', `SELECT sum(t.amount_krw) FROM ${CARD} AND u.position = '사원'`],
    ['사원 급여', "SELECT sum(p.gross_pay_krw) FROM payroll p JOIN employees u USING (entity_code, emp_id) WHERE p.month BETWEEN '2026-01' AND '2026-12' AND u.position = '사원'"],
    ['사원 연장근로 시간', "SELECT sum(p.overtime_hours) FROM payroll p JOIN employees u USING (entity_code, emp_id) WHERE p.month BETWEEN '2026-01' AND '2026-12' AND u.position = '사원'"],
  ];
  for (const [q, text] of wants) { const { turn } = await ask(q); assert.equal(answered(turn)[0][0], one(text), q); assert.match(turn.answer, /사원은 직급으로 읽었습니다/, q); }
  const [, next] = await chain('대리 카드 사용액', '사원은?');
  assert.equal(answered(next)[0][0], one(`SELECT sum(t.amount_krw) FROM ${CARD} AND u.position = '사원'`));
  assert.equal(answered((await ask('부장 수')).turn)[0][0], one(`SELECT count(*) ${HERE} AND u.position = '부장'`));
  // '사원 수'는 흔히 모든 직원의 수를 뜻한다
  assert.equal(answered((await ask('사원 수')).turn)[0][0], one(`SELECT count(*) ${HERE}`));
});

// ───── 가장 많은 것 ─────
const NO_SPLIT: [string, RegExp][] = [
  ['사고가 가장 많은 부서', /사고 자료는 부서별로/], ['지급액이 가장 많은 품목', /지급 자료는 품목별로/], ['매입이 많은 창고', /창고별로/], ['미수금이 많은 업종', /업종별로/],
  ...['품목', '사업장', '업종', '직급', '시스템', '계정', '은행', '공사'].map((x): [string, RegExp] => [`알림이 많은 ${x === '계정' ? '계정과목' : x}`, new RegExp(`알림 자료는 ${x}별로`)]), ['위험 알림이 많은 창고', /알림 자료는 창고별로/],
];
test("그 자료를 그 기준으로 나눌 수 없으면 '…별'과 똑같이 거절한다", async () => {
  for (const [q, why] of NO_SPLIT) { const { turn } = await ask(q); refused(turn); assert.match(turn.answer, why, q); assert.match(turn.answer, /나눌 수 없습니다/, q); }
  refused((await chain('지급액', '가장 많은 품목은?'))[1]);
});

test("'과장, 임원, 물류 업체'로 끝나는 순위는 그 가운데 사람과 거래처를 견준다", async () => {
  const best = (text: string): unknown => sql(`${text} ORDER BY 2 DESC LIMIT 1`)[0][0];
  const pay = (what: string): string => `SELECT u.emp_name, sum(p.${what}) FROM payroll p JOIN employees u USING (entity_code, emp_id) WHERE p.month BETWEEN '2026-01' AND '2026-12' AND u.position`;
  for (const [q, column, text] of [
    ['카드를 가장 많이 쓴 과장', '직원', `SELECT u.emp_name, sum(t.amount_krw) FROM ${CARD} AND u.position = '과장' GROUP BY t.entity_code, t.emp_id`],
    ['야근 가장 많이 한 과장', '직원', `${pay('overtime_hours')} = '과장' GROUP BY p.entity_code, p.emp_id`],
    ['급여가 가장 많은 임원', '직원', `${pay('gross_pay_krw')} = '임원' GROUP BY p.entity_code, p.emp_id`],
    ['매입이 가장 많은 물류 업체', '거래처', `SELECT v.vendor_name, sum(i.amount_krw) FROM ap_invoices i JOIN vendors v USING (entity_code, vendor_id) WHERE v.category = '물류' AND i.posting_date ${Y} GROUP BY i.entity_code, i.vendor_id`],
  ]) assert.equal(rowsOf((await ask(q)).turn, column)[0][0], best(text), q);
  assert.equal(rowsOf((await chain('카드 사용액', '가장 많이 쓴 과장은?'))[1], '직원')[0][0], best(`SELECT u.emp_name, sum(t.amount_krw) FROM ${CARD} AND u.position = '과장' GROUP BY t.entity_code, t.emp_id`));
});

test("'오래 연체된'은 금액이 아니라 지난 날수로 줄을 세운다", async () => {
  const [name, late] = sql("SELECT c.customer_name, cast(julianday('2026-12-24') - julianday(r.due_date) AS INTEGER) FROM ar_invoices r JOIN customers c USING (entity_code, customer_id) WHERE r.status <> '완납' AND r.due_date < '2026-12-24' ORDER BY r.due_date LIMIT 1")[0];
  assert.deepEqual(rowsOf((await ask('가장 오래 연체된 미수금')).turn, 'customer_name', '지난 날수')[0], [name, late]);
  const [vendor, days] = sql("SELECT v.vendor_name, cast(julianday('2026-12-24') - julianday(i.due_date) AS INTEGER) FROM ap_invoices i JOIN vendors v USING (entity_code, vendor_id) WHERE i.status <> '지급완료' AND i.due_date < '2026-12-24' ORDER BY i.due_date LIMIT 1")[0];
  assert.deepEqual(rowsOf((await ask('가장 오래 연체된 송장')).turn, 'vendor_name', '지난 날수')[0], [vendor, days]);
});

test("'누가 많이 입력했어'는 건수로 견주고, 최대와 최소는 한 건을 답한다", async () => {
  const typed = sql(`SELECT u.emp_name, count(*) FROM journal_entries j JOIN employees u ON u.entity_code = j.entity_code AND u.emp_id = j.created_by WHERE date(j.entry_at) ${Y} GROUP BY j.entity_code, j.created_by ORDER BY 2 DESC LIMIT 1`)[0];
  assert.deepEqual(rowsOf((await ask('누가 전표를 가장 많이 입력했어?')).turn, '직원', '전표 건수')[0], typed);
  const signed = sql(`SELECT u.emp_name, count(*) FROM payments p JOIN employees u ON u.entity_code = p.entity_code AND u.emp_id = p.approved_by WHERE date(p.paid_at) ${Y} GROUP BY p.entity_code, p.approved_by ORDER BY 2 DESC LIMIT 1`)[0];
  assert.deepEqual(rowsOf((await ask('누가 지급을 가장 많이 승인했어?')).turn, '승인자', '지급 건수')[0], signed);
  for (const [q, pick] of [['최대 지급액은 얼마야?', 'max'], ['최고 지급액', 'max'], ['최소 지급액은 얼마야?', 'min']]) assert.equal(rowsOf((await ask(q)).turn, 'amount_krw')[0][0], one(`SELECT ${pick}(amount_krw) FROM payments WHERE date(paid_at) ${Y}`), q);
});

// '법인당 매출', '한 사람당 카드 사용액'처럼 합계를 대상의 수로 나누어 묻는 질문
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { engineEnv } from '../src/core/services/ask.ts';
import { allowedCodes, entityTree } from '../src/core/scope.ts';
import { parse } from '../src/core/ask/parse.ts';
import { compile } from '../src/core/ask/compile.ts';
import { renderQuestion } from '../src/core/ask/answer.ts';
import { won } from '../src/core/format.ts';
import type { AskTurn } from '../src/core/api/contract.ts';
import type { User } from '../src/core/types.ts';

const app = await demoApp();
after(() => app.close());

async function ask(question: string, threadId: string | null = null): Promise<{ turn: AskTurn; id: string }> {
  const r = await app.lines('admin', 'POST', '/api/ask', { question, threadId });
  assert.equal(r.status, 200, question);
  const e = r.events.at(-1);
  assert.equal(e.t, 'done', `${question}: ${JSON.stringify(e)}`);
  return { turn: e.turn, id: e.threadId };
}
/** 이어서 묻고 답을 모두 준다 */
async function chain(...questions: string[]): Promise<AskTurn[]> {
  const out = [await ask(questions[0])];
  for (const q of questions.slice(1)) out.push(await ask(q, out[out.length - 1].id));
  return out.map((x) => x.turn);
}
const sql = (text: string): unknown[][] => app.mart.raw(text, {}, 5000).rows;
const rowsOf = (t: AskTurn, ...names: string[]): unknown[][] => {
  assert.ok(t.data, `${t.question}: ${t.answer}`);
  const at = names.map((n) => { const i = t.data!.result.columns.indexOf(n); assert.ok(i >= 0, `${t.question}: ${n} 열이 없습니다(${t.data!.result.columns.join(', ')})`); return i; });
  return t.data.result.rows.map((r) => at.map((i) => r[i]));
};
const close = (a: unknown, b: unknown, why: string): void => assert.ok(typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * 1e-9), `${why}: ${a} 대신 ${b}`);
/** 나눈 값과 나누기 전의 두 값이 직접 쓴 SQL과 같은지 */
async function each(question: string, label: string, text: string, said?: RegExp): Promise<AskTurn> {
  const { turn } = await ask(question);
  const [total, n] = sql(text)[0] as number[];
  const row = turn.data!.result.rows[0] as number[];
  assert.equal(turn.data!.result.columns[0], label, question);
  close(row[1], total, `${question}의 합계`);
  close(row[2], n, `${question}의 수`);
  close(row[0], total / n, question);
  if (said) assert.match(turn.answer, said, question);
  return turn;
}

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const CARD = `(approval_status <> '취소' OR amount_krw < 0) AND date(used_at) ${Y}`;
const SALES = (key: string): string => `SELECT sum(amount_krw), count(DISTINCT ${key}) FROM ar_invoices WHERE revenue_date ${Y}`;

test('법인당, 고객당, 거래처당은 한 건의 평균이나 순위가 아니라 합계를 그 수로 나눈 값이다', async () => {
  for (const q of ['법인당 평균 매출', '법인당 매출', '법인 평균 매출', '법인 한 곳당 매출', '평균 법인당 매출', '법인 수로 나눈 매출']) await each(q, '법인당 매출', SALES('entity_code'), /매출이 없는 법인은 세지 않았습니다/);
  for (const q of ['고객당 평균 매출', '고객사 한 곳당 매출']) await each(q, '고객당 매출', SALES("entity_code || '|' || customer_id"), /고객 수는 [\d,]+곳입니다/);
  const text = `SELECT sum(amount_krw), count(DISTINCT entity_code || '|' || vendor_id) FROM ap_invoices WHERE posting_date ${Y}`;
  for (const q of ['거래처당 평균 매입액', '한 곳당 매입액', '협력사당 매입액']) await each(q, '거래처당 매입액', text, /거래처 수는 [\d,]+곳입니다/);
});
test('한 사람당은 카드를 쓴 직원의 수로, 부서당은 카드를 쓴 부서의 수로 나눈다', async () => {
  const people = `SELECT sum(amount_krw), count(DISTINCT entity_code || '|' || emp_id) FROM card_transactions WHERE ${CARD}`;
  for (const q of ['한 사람당 카드 사용액', '1인당 카드 사용액', '직원당 카드 사용액', '직원 1인당 카드 사용액', '직원 평균 카드 사용액', '직원 수로 나눈 카드 사용액']) await each(q, '직원당 카드 사용액', people, /카드 사용액이 없는 직원은 세지 않았습니다/);
  const depts = `SELECT sum(t.amount_krw), count(DISTINCT u.entity_code || '|' || u.dept_code) FROM card_transactions t JOIN employees u ON u.entity_code = t.entity_code AND u.emp_id = t.emp_id WHERE ${CARD.replace(/(?=approval|amount|used)/g, 't.')} AND u.dept_code IS NOT NULL`;
  for (const q of ['부서당 평균 카드 사용액', '부서 평균 카드 사용액', '팀당 카드 사용액']) await each(q, '부서당 카드 사용액', depts);
});
test('1인당 접대비는 참석자 한 사람당이고, 직원당 접대비는 쓴 직원 한 사람당이다', async () => {
  const meal = `SELECT sum(amount_krw) * 1.0 / sum(attendees) FROM card_transactions WHERE purpose = '접대비' AND attendees > 0 AND ${CARD}`;
  for (const q of ['1인당 접대비', '1인당 평균 접대비', '한 사람당 접대비', '한 명당 식사비']) {
    const { turn } = await ask(q);
    close(turn.data!.result.rows[0][0], sql(meal)[0][0], q);
    assert.equal(turn.data!.result.columns[0], '1인당 접대비', q);
  }
  for (const q of ['직원당 접대비', '직원 한 사람당 접대비']) await each(q, '직원당 카드 사용액', `SELECT sum(amount_krw), count(DISTINCT entity_code || '|' || emp_id) FROM card_transactions WHERE purpose = '접대비' AND ${CARD}`);
});
test('연장근로와 급여는 한 사람의 한 달 값으로 답하고 그렇다고 밝힌다', async () => {
  const hours = sql("SELECT avg(overtime_hours) FROM payroll WHERE month BETWEEN '2026-01' AND '2026-12'")[0][0];
  for (const q of ['한 사람당 평균 연장근로 시간', '1인당 연장근로', '직원당 연장근로 시간', '1인당 야근 시간']) {
    const { turn } = await ask(q);
    close(turn.data!.result.rows[0][0], hours, q);
    assert.equal(turn.data!.result.rows.length, 1, `${q}: 순위가 아니라 값 하나`);
    assert.match(turn.answer, /한 사람이 한 달에 한 시간의 평균입니다/, q);
  }
  const pay = sql("SELECT avg(gross_pay_krw) FROM payroll WHERE month BETWEEN '2026-01' AND '2026-12'")[0][0];
  for (const q of ['평균 급여', '1인당 월평균 급여']) { const { turn } = await ask(q); close(turn.data!.result.rows[0][0], pay, q); assert.equal(turn.data!.result.columns[0], '직원당 월평균 급여', q); }
  await each('1인당 급여', '직원당 급여', "SELECT sum(gross_pay_krw), count(DISTINCT entity_code || '|' || emp_id) FROM payroll WHERE month BETWEEN '2026-01' AND '2026-12'");
});
test('건수와 지금 있는 수도 나누고, 센 것의 이름과 단위를 바르게 적는다', async () => {
  await each('거래처당 송장 건수', '거래처당 송장 건수', `SELECT count(*), count(DISTINCT entity_code || '|' || vendor_id) FROM ap_invoices WHERE posting_date ${Y}`, /송장 건수 합계는 [\d,]+건, 거래처 수는 [\d,]+곳/);
  await each('법인당 직원 수', '법인당 직원 수', "SELECT count(*), count(DISTINCT entity_code) FROM employees WHERE status <> '퇴직'", /직원 수 합계는 [\d,]+명, 법인 수는 \d+곳/);
  await each('부서당 인원', '부서당 직원 수', "SELECT count(*), count(DISTINCT entity_code || '|' || dept_code) FROM employees WHERE status <> '퇴직'");
  await each('고객당 미수금', '고객당 미수금', "SELECT sum(amount_krw - coalesce(collected_krw, 0)), count(DISTINCT entity_code || '|' || customer_id) FROM ar_invoices WHERE status <> '완납' AND revenue_date <= '2026-12-24'");
  await each('영업사원당 수주액', '영업 담당자당 수주액', `SELECT sum(amount_krw), count(DISTINCT entity_code || '|' || salesperson_id) FROM sales_orders WHERE status <> '취소' AND so_date ${Y}`, /영업 담당자 수는 \d+명/);
});
test('나눈 값을 부서나 달마다 견준다', async () => {
  const text = `SELECT u.entity_code e, u.dept_code d, sum(t.amount_krw) * 1.0 / count(DISTINCT t.emp_id) v FROM card_transactions t JOIN employees u ON u.entity_code = t.entity_code AND u.emp_id = t.emp_id WHERE ${CARD.replace(/(?=approval|amount|used)/g, 't.')} GROUP BY 1, 2`;
  const named = sql(`SELECT d.dept_name, e.short_name, z.v FROM (${text}) z JOIN departments d ON d.entity_code = z.e AND d.dept_code = z.d JOIN entities e ON e.entity_code = z.e ORDER BY z.v DESC`);
  for (const q of ['부서별 1인당 카드 사용액', '1인당 카드 사용액이 가장 많은 부서']) {
    const got = rowsOf((await ask(q)).turn, '부서', '법인', '직원당 카드 사용액');
    assert.deepEqual(got.slice(0, 5).map((r) => [r[0], r[1], Math.round(r[2] as number)]), named.slice(0, 5).map((r) => [r[0], r[1], Math.round(r[2] as number)]), q);
  }
  const over = (await ask('한 사람당 카드 사용액이 500만 원 넘는 부서')).turn;
  assert.equal(over.data!.result.rows.length, named.filter((r) => (r[2] as number) > 5_000_000).length);
  const months = rowsOf((await ask('월별 법인당 매출')).turn, '월', '법인당 매출');
  const want = sql(`SELECT substr(revenue_date, 1, 7), sum(amount_krw) * 1.0 / count(DISTINCT entity_code) FROM ar_invoices WHERE revenue_date ${Y} GROUP BY 1 ORDER BY 1`);
  assert.deepEqual(months.map((r) => [r[0], Math.round(r[1] as number)]), want.map((r) => [r[0], Math.round(r[1] as number)]));
});
test('달과 법인으로 함께 나눈 값은 끝난 달의 합계를 두 수로 나눈다', async () => {
  const { turn } = await ask('법인당 월평균 매출');
  const [total, n] = sql("SELECT sum(amount_krw), count(DISTINCT entity_code) FROM ar_invoices WHERE revenue_date BETWEEN '2026-01-01' AND '2026-11-30'")[0] as number[];
  close(turn.data!.result.rows[0][0], total / n / 11, turn.answer);
  assert.match(turn.answer, /11개월로 나눈 월평균입니다/);
});
test('누가 가장 큰지 물으면 하나당 값이 아니라 그 이름별로 견준다', async () => {
  const top = (key: string, table: string): unknown[] => sql(`SELECT sum(amount_krw) n FROM ${table} GROUP BY ${key} ORDER BY n DESC LIMIT 1`)[0];
  assert.deepEqual(rowsOf((await ask('법인당 매출이 가장 큰 곳')).turn, '매출')[0], top('entity_code', `ar_invoices WHERE revenue_date ${Y}`));
  assert.deepEqual(rowsOf((await ask('1인당 카드 사용액 상위 10명')).turn, '카드 사용액')[0], top('entity_code, emp_id', `card_transactions WHERE ${CARD}`));
});
test("이어서 '매입은?'이라고 하면 같은 셈을 하고, '법인별로'라고 하면 나누지 않은 값을 견준다", async () => {
  const buy = sql(`SELECT sum(amount_krw), count(DISTINCT entity_code) FROM ap_invoices WHERE posting_date ${Y}`)[0] as number[];
  const [, a, b, c] = await chain('법인당 매출', '매입은?', '거래처당은?', '법인별로');
  assert.equal(a.data!.result.columns[0], '법인당 매입액');
  close(a.data!.result.rows[0][0], buy[0] / buy[1], a.answer);
  assert.equal(b.data!.result.columns[0], '거래처당 매입액');
  assert.deepEqual(c.data!.result.columns.slice(0, 2), ['법인', '거래처당 매입액']);
  const [, plain] = await chain('법인당 매출', '법인별로');
  assert.deepEqual(plain.data!.result.columns.slice(0, 2), ['법인', '매출']);
  const [, ratio] = await chain('법인당 매출', '부채비율은?');
  assert.equal(ratio.data!.result.columns[0], '부채비율');
  const [, monthly] = await chain('월평균 매출', '매입은?');
  assert.equal(monthly.data!.result.columns[0], '월평균 매입액');
});
test('나눌 수 없는 값이면 까닭과 대신 물을 말을 알려 준다', async () => {
  for (const [q, why, next] of [
    ['1인당 매출', /매출은 직원마다 나누어 적힌 값이 아니라서/, '법인별 매출과 직원 수'],
    ['1인당 매입액', /매입액은 직원마다 나누어 적힌 값이 아니라서/, '법인별 매입액과 직원 수'],
    ['법인당 부채비율', /이미 나누어 낸 값이라 법인 수로 다시 나눌 수 없습니다/, '법인별 부채비율'],
    ['고객당 평균 할인율', /할인율은 이미 나누어 낸 값이라/, '고객별 할인율'],
    ['법인당 알림 관련 금액', /같은 거래를 한 번만 세느라/, '법인별 알림 관련 금액'],
  ] as [string, RegExp, string][]) {
    const { turn } = await ask(q);
    assert.equal(turn.data ?? null, null, `${q}: ${turn.answer}`);
    assert.match(turn.answer, why, q);
    assert.ok(turn.answer.includes(`'${next}'`), `${q}: ${turn.answer}`);
    assert.ok((await ask(next)).turn.data, `권한 말 '${next}'에 답하지 못했습니다`);
  }
  for (const q of ['시간당 매출', '한 사람당 카드 사용액이 500만 원 넘어?', '개당 재고 금액']) assert.equal((await ask(q)).turn.data ?? null, null, q);
});
test('답에 쓴 금액은 표의 값과 같고, 다시 쓴 질문은 같은 SQL이 된다', async () => {
  const { turn } = await ask('법인당 매출');
  assert.ok(turn.answer.includes(won(turn.data!.result.rows[0][0] as number)), turn.answer);
  const tree = entityTree(app.mart);
  const user = app.sys.get<User & Record<string, never>>("SELECT * FROM users WHERE role = 'admin' LIMIT 1", {}) as User;
  const env = engineEnv({ mart: app.mart, sys: app.sys, today: '2026-12-24' }, tree, user, allowedCodes(tree, user), 'ALL', () => Promise.reject(new Error('쓰지 않음')));
  const names = new Map(tree.map((e) => [e.entity_code, e.short_name]));
  const plan = (q: string) => { const r = parse(q, env); assert.equal(r.type, 'plan', q); return (r as Extract<typeof r, { type: 'plan' }>).plan; };
  for (const q of ['법인당 평균 매출', '고객당 평균 매출', '거래처당 평균 매입액', '부서당 평균 카드 사용액', '한 사람당 카드 사용액', '한 사람당 평균 연장근로 시간', '1인당 접대비', '1인당 급여', '평균 급여', '법인당 월평균 매출', '부서별 1인당 카드 사용액', '직원당 접대비',
    '거래처당 송장 건수', '승인자당 전표 건수', '작성자당 전표 건수', '요청자당 발주액', '담당자당 알림 건수', '거래처당 알림 건수', '법인당 직원 수', '고객당 미수금', '월별 법인당 매출', '팀당 카드 사용액 상위 5개 법인', '영업팀 직원당 주말 카드 사용액', '거래처당 미지급 송장 건수',
    '한 사람당 카드 사용액이 500만 원 넘는 부서', '고객당 매출과 미수금', '영업사원당 수주액', '한 사람당 출장 건수']) {
    const p = plan(q);
    const again = renderQuestion(p, { names });
    assert.equal(compile(plan(again), env).sql, compile(p, env).sql, `${q} → ${again}`);
  }
});

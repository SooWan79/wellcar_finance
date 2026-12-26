// '주말 카드 사용 건수와 평일 카드 사용 건수'처럼 값마다 조건이 다른 질문과 '미지급 매입액'처럼 조건이 든 말이 자료를 꾸미는 질문. 숫자는 직접 쓴 SQL과 견준다
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { asking } from './helpers/ask.ts';
import type { AskTurn } from '../src/core/api/contract.ts';

const app = await demoApp();
after(() => app.close());
const { ask, chain, one, rowsOf, refused, again } = asking(app);

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const card = (what: string, where = '1 = 1'): number => one(`SELECT ${what} FROM card_transactions t JOIN employees u ON u.entity_code = t.entity_code AND u.emp_id = t.emp_id JOIN entities e ON e.entity_code = t.entity_code WHERE (t.approval_status <> '취소' OR t.amount_krw < 0) AND date(t.used_at) ${Y} AND ${where}`);
const alerts = (where: string): number => one(`SELECT count(*) FROM risk_alerts WHERE event_date ${Y} AND ${where}`);
const WEEKEND = "strftime('%w', t.used_at) IN ('0', '6')";
const NIGHT = "substr(t.used_at, 12) > '00:00:00' AND (substr(t.used_at, 12, 2) >= '23' OR substr(t.used_at, 12, 2) < '05')";
const HOME = "(t.country = '' OR t.country = e.country)";

/** 값의 이름마다 숫자 하나. 같은 기준의 두 값(위험과 경고)은 줄로, 나머지는 열로 나온다 */
function shown(t: AskTurn): Record<string, unknown> {
  assert.ok(t.data, `${t.question}: ${t.answer}`);
  const { columns, rows } = t.data.result;
  return rows.length > 1 ? Object.fromEntries(rows.map((r) => [r[0], r[1]])) : Object.fromEntries(columns.map((c, i) => [c, rows[0][i]]));
}
async function both(question: string, want: Record<string, number>): Promise<AskTurn> {
  const { turn } = await ask(question);
  const got = shown(turn);
  for (const [name, n] of Object.entries(want)) assert.equal(got[name], n, `${question}: ${name} (${JSON.stringify(got)})`);
  assert.notEqual(...(Object.values(want).slice(0, 2) as [number, number]), `${question}: 두 값이 같으면 시험이 되지 않습니다`);
  return turn;
}

test('나란히 적은 값마다 바로 앞의 조건을 그 값에만 건다', async () => {
  await both('주말 카드 사용 건수와 평일 카드 사용 건수', { '주말 카드 사용 건수': card('count(*)', WEEKEND), '평일 카드 사용 건수': card('count(*)', `NOT ${WEEKEND}`) });
  await both('심야 카드 사용액과 주말 카드 사용액', { '심야 카드 사용액': card('sum(t.amount_krw)', NIGHT), '주말 카드 사용액': card('sum(t.amount_krw)', WEEKEND) });
  await both('수기 전표 건수와 자동 전표 건수', { 수기: one(`SELECT count(*) FROM journal_entries WHERE source = '수기' AND posting_date ${Y}`), 자동: one(`SELECT count(*) FROM journal_entries WHERE source = '자동' AND posting_date ${Y}`) });
  await both('위험 알림 건수와 경고 알림 건수', { 위험: alerts('severity = 4'), 경고: alerts('severity = 3') });
  await both('병가 건수와 연차 건수', { 병가: one(`SELECT count(*) FROM leaves WHERE leave_type = '병가' AND start_date ${Y}`), 연차: one(`SELECT count(*) FROM leaves WHERE leave_type = '연차' AND start_date ${Y}`) });
  await both('영업팀 카드 사용액과 재무회계팀 카드 사용액', { '영업팀 카드 사용액': card('sum(t.amount_krw)', "u.dept_code IN (SELECT dept_code FROM departments d WHERE d.entity_code = u.entity_code AND d.dept_name = '영업팀')"), '재무회계팀 카드 사용액': card('sum(t.amount_krw)', "u.dept_code IN (SELECT dept_code FROM departments d WHERE d.entity_code = u.entity_code AND d.dept_name = '재무회계팀')") });
  await both('계좌이체 지급액과 현금 지급액', { 계좌이체: one(`SELECT sum(amount_krw) FROM payments WHERE method = '계좌이체' AND date(paid_at) ${Y}`), 현금: one(`SELECT sum(amount_krw) FROM payments WHERE method = '현금' AND date(paid_at) ${Y}`) });
  await both('특권 계정 수와 일반 계정 수', { 특권: one("SELECT count(*) FROM user_accounts WHERE privilege = '특권' AND status <> '삭제'"), 일반: one("SELECT count(*) FROM user_accounts WHERE privilege = '일반' AND status <> '삭제'") });
});

test('한쪽에만 조건을 달았으면 다른 쪽은 전체다', async () => {
  await both('연체된 미수금과 전체 매출', { '기한이 지난 미수금': one("SELECT sum(amount_krw - coalesce(collected_krw, 0)) FROM ar_invoices WHERE status <> '완납' AND due_date < '2026-12-24'"), '전체 매출': one(`SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date ${Y}`) });
  await both('미지급 송장 건수와 전체 송장 건수', { '미지급 송장 건수': one("SELECT count(*) FROM ap_invoices WHERE status <> '지급완료'"), '전체 송장 건수': one(`SELECT count(*) FROM ap_invoices WHERE posting_date ${Y}`) });
  await both('접대비와 전체 카드 사용액', { '접대비 카드 사용액': card('sum(t.amount_krw)', "t.purpose = '접대비'"), '전체 카드 사용액': card('sum(t.amount_krw)') });
  await both('수기 전표 금액과 전체 전표 금액', { '수기 전표 금액': one(`SELECT sum(amount_krw) FROM journal_entries WHERE source = '수기' AND posting_date ${Y}`), '전체 전표 금액': one(`SELECT sum(amount_krw) FROM journal_entries WHERE posting_date ${Y}`) });
  await both('전자 매출과 그룹 전체 매출', { '전자 매출': one(`SELECT sum(amount_krw) FROM ar_invoices WHERE entity_code = 'KR10' AND revenue_date ${Y}`), '전체 매출': one(`SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date ${Y}`) });
});

test('값의 이름을 대신한 말(접대비)도 제 앞의 조건만 받는다', async () => {
  const MEAL = "t.purpose = '접대비'";
  await both('주말 카드 사용액과 평일 접대비', { '주말 카드 사용액': card('sum(t.amount_krw)', WEEKEND), '평일 접대비 카드 사용액': card('sum(t.amount_krw)', `NOT ${WEEKEND} AND ${MEAL}`) });
  await both('주말 카드 사용액과 접대비', { '주말 카드 사용액': card('sum(t.amount_krw)', WEEKEND), '접대비 카드 사용액': card('sum(t.amount_krw)', MEAL) });
  await both('전자 접대비와 케미칼 카드 사용액', { '전자 접대비 카드 사용액': card('sum(t.amount_krw)', `t.entity_code = 'KR10' AND ${MEAL}`), '케미칼 카드 사용액': card('sum(t.amount_krw)', "t.entity_code = 'KR20'") });
});

test('다른 자료의 값에 단 조건도 그 값에만 남는다', async () => {
  await both('매출 건수와 위험 등급 알림 건수', { '매출 건수': one(`SELECT count(*) FROM ar_invoices WHERE revenue_date ${Y}`), '위험 등급 알림 건수': alerts('severity = 4') });
  await both('급여와 퇴직자 수', { 급여: one("SELECT sum(gross_pay_krw) FROM payroll WHERE month BETWEEN '2026-01' AND '2026-12'"), '퇴직자 수': one(`SELECT count(*) FROM employees WHERE resign_date ${Y}`) });
  const total = (t: AskTurn, name: string): number => rowsOf(t, name).reduce((n, [v]) => n + Number(v), 0);
  for (const [q, name, where] of [
    ['법인별 카드 알림 건수와 카드 사용액', '카드 알림 건수', "process = 'CRD'"],
    ['법인별 위험 알림 건수와 매출', '위험 등급 알림 건수', 'severity = 4'],
    ['법인별 구매 알림 건수와 발주액', '구매 알림 건수', "process = 'P2P'"],
  ]) assert.equal(total((await ask(q)).turn, name), alerts(where), q);
});

test('국내와 해외를 견주면 두 값으로 나누고, 거래처와 고객은 그 나라로 가른다', async () => {
  await both('국내 카드 사용과 해외 카드 사용 비교', { '국내 카드 사용액': card('sum(t.amount_krw)', HOME), '해외 카드 사용액': card('sum(t.amount_krw)', `NOT ${HOME}`) });
  const trips = (home: boolean): number => one(`SELECT count(*) FROM business_trips b JOIN entities e USING (entity_code) WHERE b.start_date ${Y} AND ${home ? '' : 'NOT '}(b.country = '' OR b.country = e.country)`);
  await both('국내 출장과 해외 출장 비교', { '국내 출장 건수': trips(true), '해외 출장 건수': trips(false) });
  const bought = (home: boolean): number => one(`SELECT sum(i.amount_krw) FROM ap_invoices i JOIN vendors v ON v.entity_code = i.entity_code AND v.vendor_id = i.vendor_id JOIN entities e ON e.entity_code = i.entity_code WHERE i.posting_date ${Y} AND ${home ? '' : 'NOT '}(coalesce(v.country, '') = '' OR v.country = e.country)`);
  await both('해외 거래처와 국내 거래처의 매입액 비교', { '해외 거래처 매입액': bought(false), '국내 거래처 매입액': bought(true) });
  const sold = (home: boolean): number => one(`SELECT sum(r.amount_krw) FROM ar_invoices r JOIN customers c ON c.entity_code = r.entity_code AND c.customer_id = r.customer_id JOIN entities e ON e.entity_code = r.entity_code WHERE r.revenue_date ${Y} AND ${home ? '' : 'NOT '}(coalesce(c.country, '') = '' OR c.country = e.country)`);
  await both('해외 고객과 국내 고객의 매출 비교', { '해외 고객 매출': sold(false), '국내 고객 매출': sold(true) });
});

test('해외 카드 사용액은 해외 법인이 아니라 나라 밖에서 쓴 돈이다', async () => {
  for (const q of ['해외 카드 사용액은 얼마야?', '해외 법인카드 사용액', '해외에서 카드 사용액', '해외만 카드 사용액']) assert.equal(rowsOf((await ask(q)).turn, '카드 사용액')[0][0], card('sum(t.amount_krw)', `NOT ${HOME}`), q);
  assert.equal(rowsOf((await ask('국내 카드 사용액')).turn, '카드 사용액')[0][0], card('sum(t.amount_krw)', HOME));
  assert.equal(rowsOf((await ask('부서별 해외 카드 사용액')).turn, '카드 사용액').reduce((n, [v]) => n + Number(v), 0), card('sum(t.amount_krw)', `NOT ${HOME}`));
});

test('조건이 든 말이 자료의 이름을 꾸미면 그 조건을 지킨다', async () => {
  const OPEN = "FROM ap_invoices i WHERE i.status <> '지급완료'";
  const DUE = "FROM ar_invoices WHERE status <> '완납'";
  const wants: [string, string][] = [
    ['미지급 매입액', `SELECT sum(i.amount_krw) ${OPEN}`], ['아직 지급 안 한 매입액', `SELECT sum(i.amount_krw) ${OPEN}`], ['외상 매입액', `SELECT sum(i.amount_krw) ${OPEN}`],
    ['미지급 매입 건수', `SELECT count(*) ${OPEN}`], ['미지급 송장 건수', `SELECT count(*) ${OPEN}`],
    ['미지급 전자 송장 건수', `SELECT count(*) ${OPEN} AND i.entity_code = 'KR10'`],
    ['미지급 외화 송장 건수', `SELECT count(*) ${OPEN} AND i.currency <> 'KRW'`], ['미지급 외화 송장 금액', `SELECT sum(i.amount_krw) ${OPEN} AND i.currency <> 'KRW'`],
    ['미지급 1억 넘는 송장 건수', `SELECT count(*) ${OPEN} AND i.amount_krw > 1e8`], ['미지급 지난달 송장 건수', `SELECT count(*) ${OPEN} AND i.posting_date LIKE '2026-11%'`],
    ['미수 매출 건수', `SELECT count(*) ${DUE}`], ['아직 못 받은 매출액', `SELECT sum(amount_krw - coalesce(collected_krw, 0)) ${DUE}`],
    ['출금 거래 건수', `SELECT count(*) FROM bank_transactions WHERE direction = '출금' AND date(txn_at) ${Y}`], ['입금 거래 건수', `SELECT count(*) FROM bank_transactions WHERE direction = '입금' AND date(txn_at) ${Y}`],
    ['비용 전표 건수', `SELECT count(*) FROM journal_entries j JOIN accounts a ON a.account_code = j.account_debit WHERE a.account_type = '비용' AND j.posting_date ${Y}`],
  ];
  for (const [q, text] of wants) assert.equal((await ask(q)).turn.data?.result.rows[0][0], one(text), q);
  const [name, top] = app.mart.raw(`SELECT v.vendor_name, sum(i.amount_krw) FROM ap_invoices i JOIN vendors v USING (entity_code, vendor_id) WHERE i.status <> '지급완료' GROUP BY i.entity_code, i.vendor_id ORDER BY 2 DESC LIMIT 1`, {}, 1).rows[0];
  const { turn } = await ask('거래처별 미지급 매입액');
  assert.deepEqual([turn.data!.result.rows[0][0], turn.data!.result.rows[0].includes(top as number)], [name, true]);
});

test("'알림 중 카드 알림'은 나란히 적은 두 값이 아니라 그 가운데를 고르는 말이다", async () => {
  assert.deepEqual(shown((await ask('지난달 새 알림 중 카드 알림은 몇 건')).turn), { '알림 건수': one("SELECT count(*) FROM risk_alerts WHERE process = 'CRD' AND detected_at LIKE '2026-11%'") });
  assert.equal((await ask('카드 사용 중 접대비 카드 사용 건수')).turn.data!.result.rows[0][0], card('count(*)', "t.purpose = '접대비'"));
});

test('값마다 걸 수 없는 짝은 한쪽만 답하지 않고 하나씩 물어 달라고 한다', async () => {
  for (const q of ['하루 평균 주말 카드 사용액과 평일 카드 사용액', '평균 주말 카드 사용액과 평일 카드 사용액', '전자 매출과 케미칼 직원 평균 급여']) { const { turn } = await ask(q); refused(turn); assert.match(turn.answer, /나누어 (?:다시 )?물어봐 주세요/, q); }
});

test('나란히 본 답에 이어서 나누거나 다시 쓴 말로 물어도 값마다의 조건이 남는다', async () => {
  const [, by] = await chain('주말 카드 사용 건수와 평일 카드 사용 건수', '법인별로');
  assert.equal(rowsOf(by, '주말 카드 사용 건수').reduce((n, [v]) => n + Number(v), 0), card('count(*)', WEEKEND));
  again(['주말 카드 사용 건수와 평일 카드 사용 건수', '심야 카드 사용액과 주말 카드 사용액', '연체된 미수금과 전체 매출', '미지급 송장 건수와 전체 송장 건수', '매출 건수와 위험 등급 알림 건수', '접대비와 전체 카드 사용액', '해외 거래처와 국내 거래처의 매입액 비교', '국내 출장과 해외 출장 비교', '미지급 매입액', '미지급 1억 넘는 송장 건수', '비용 전표 건수', '출금 거래 건수']);
});

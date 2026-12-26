// 이어 묻기: 기한과 입퇴사, 하위 몇 곳, 견줄 기준, 답 아래에 권하는 질문. 처음부터 물은 답이나 직접 쓴 SQL과 견준다
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { asking } from './helpers/ask.ts';
import { josa, won } from '../src/core/format.ts';
import type { AskTurn } from '../src/core/api/contract.ts';

const app = await demoApp();
after(() => app.close());
const { ask, chain, sql, one, rowsOf, refused, again } = asking(app);

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const number = (t: AskTurn): unknown => { assert.ok(t.data, `${t.question}: ${t.answer}`); return t.data.result.rows[0]?.[0]; };
const last = async (...questions: string[]): Promise<AskTurn> => (await chain(...questions)).at(-1)!;
/** 이어 물은 것과 처음부터 물은 것이 같은 SQL인지 */
async function same(from: string, then: string, whole: string): Promise<AskTurn> {
  const [next, fresh] = [await last(from, then), (await ask(whole)).turn];
  assert.ok(next.sql, `${from} => ${then}: ${next.answer}`);
  assert.equal(next.sql, fresh.sql, `${from} => ${then}`);
  return next;
}

// ───── 기한, 입사, 퇴사, 등급 ─────
const LATER: [from: string, then: string, text: string, say: RegExp][] = [
  ['직원 수', '올해 입사한 사람은?', `SELECT count(*) FROM employees WHERE hire_date ${Y}`, /입사한 날 기준으로 올해/],
  ['직원 수', '올해 퇴사한 사람은?', `SELECT count(*) FROM employees WHERE status = '퇴직' AND resign_date ${Y}`, /퇴사한 날 기준으로 올해/],
  ['계약 건수', '올해 만료되는 것만', "SELECT count(*) FROM contracts WHERE end_date LIKE '2026-%' AND status <> '해지'", /올해 끝나는 계약/],
  ['계약 건수', '다음 달 끝나는 것만', "SELECT count(*) FROM contracts WHERE end_date LIKE '2027-01-%' AND status <> '해지'", /다음 달에 끝나는 계약/],
  ['송장 건수', '다음 달 기한인 것만', "SELECT count(*) FROM ap_invoices WHERE due_date LIKE '2027-01-%' AND status <> '지급완료'", /다음 달\(2027년 1월\)/],
  ['미수금', '다음 달에 회수 기일이 돌아오는 것만', "SELECT sum(amount_krw - coalesce(collected_krw, 0)) FROM ar_invoices WHERE due_date LIKE '2027-01-%' AND status <> '완납'", /다음 달\(2027년 1월\)/],
  ['매출', 'A등급만', `SELECT sum(r.amount_krw) FROM ar_invoices r JOIN customers c USING (entity_code, customer_id) WHERE r.revenue_date ${Y} AND c.credit_grade = 'A'`, /A등급 고객의 매출은/],
  ['미수금', 'A등급 고객만', "SELECT sum(r.amount_krw - coalesce(r.collected_krw, 0)) FROM ar_invoices r JOIN customers c USING (entity_code, customer_id) WHERE r.status <> '완납' AND c.credit_grade = 'A'", /A등급 고객의 미수금은/],
  ['매입액', '수의계약만', `SELECT sum(i.amount_krw) FROM ap_invoices i JOIN purchase_orders o USING (entity_code, po_no) WHERE i.posting_date ${Y} AND o.contract_method = '수의계약'`, /수의계약 매입액은/],
];
for (const [from, then, text, say] of LATER) test(`이어 물어도 제 날짜와 조건을 본다: ${from} => ${then}`, async () => {
  const t = await last(from, then);
  assert.ok(one(text) > 0);
  assert.equal(number(t), one(text), t.answer);
  assert.match(t.answer, say);
});

test('이어 물은 말이 새로운 것을 물으면 앞 질문에 걸지 않는다', async () => {
  assert.equal((await last('매출', '수의계약 발주액')).sql, (await ask('수의계약 발주액')).turn.sql);
  assert.equal((await last('직원 수', '올해 만료되는 계약')).sql, (await ask('올해 만료되는 계약')).turn.sql);
});

// ───── 답 아래에 권하는 질문 ─────
const PILLS = [
  ['직원 수'], ['전자 직원 수'], ['법인별 고객 수'], ['전자 거래처 수'], ['계약 건수'], ['송장 건수'], ['미수금'], ['매출', 'A등급만'], ['재고 금액과 매출'], ['거래처별 매입액 하위 5곳'],
  ['케미칼보다 매출이 큰 법인', '케미칼 빼고'], ['하루에 50만 원 넘게 쓴 직원', '월별로'], ['전자의 부채비율은 케미칼의 몇 배야?'], ['전자 매출은 케미칼의 몇 배야?', '평균은?'], ['월별 매출 증감률'], ['전자 매출 비중'],
  ['매출과 매입의 차이가 가장 작은 달'], ['90일 넘게 연체된 미수금'], ['심야에 쓴 법인카드 내역'], ['이번 달 위험 등급 알림'],
  // 거절한 답이 대신 권하는 질문
  ['지난달 알림 건수', '대변은?'], ['광고비를 가장 많이 쓴 법인', '가장 많은 곳은?'],
];
test('답 아래에 권하는 질문은 모두 답할 수 있고, 눌러 이어 물은 답이 새로 물은 답과 같다', async () => {
  for (const talk of PILLS) {
    const t = await last(...talk);
    const pills = [...(t.followups ?? []), ...(t.options ?? [])];
    assert.ok(pills.length, `${talk.join(' => ')}: 권하는 질문이 없습니다`);
    for (const q of pills) {
      const fresh = (await ask(q)).turn;
      assert.ok(fresh.data, `${talk.join(' => ')} 뒤에 권한 '${q}': ${fresh.answer}`);
      const next = await last(...talk, q);
      assert.equal(next.sql, fresh.sql, `${talk.join(' => ')} => ${q}: ${next.answer}`);
    }
  }
});
test("'전자 직원 수' 뒤에는 전자의 명단이라고 적어 권한다", async () => {
  const [from, then] = await chain('전자 직원 수', '올해 전자 퇴직자 명단');
  assert.ok(from.followups?.includes('올해 전자 퇴직자 명단'), from.followups?.join(' / '));
  assert.equal(rowsOf(then, 'emp_name').length, one(`SELECT count(*) FROM employees WHERE entity_code = 'KR10' AND status = '퇴직' AND resign_date ${Y}`));
});

// ───── 하위 몇 곳 ─────
test("이어 물은 '하위 3곳'은 작은 것부터다", async () => {
  const low = (n: number): unknown[] => sql(`SELECT e.short_name FROM ar_invoices r JOIN entities e USING (entity_code) WHERE r.revenue_date ${Y} GROUP BY 1 ORDER BY sum(r.amount_krw) LIMIT ${n}`).flat();
  const three = await same('법인별 매출', '하위 3곳', '법인별 매출 하위 3곳');
  assert.deepEqual(rowsOf(three, '법인').flat(), low(3));
  assert.match(three.answer, /가장 적습니다/);
  const quarter = await same('법인별 매출', '하위 25%만', '법인별 매출 하위 25%');
  assert.deepEqual(rowsOf(quarter, '법인').flat(), low(3));
  await same('거래처별 매입액', '하위 5곳', '거래처별 매입액 하위 5곳');
  assert.match((await same('법인별 회수율', '하위 3곳', '법인별 회수율 하위 3곳')).answer, /가장 낮습니다/);
  // 뒤이어 '상위'라고 하면 다시 큰 것부터다
  assert.equal((await last('법인별 매출', '하위 3곳', '상위 3곳')).sql, (await ask('법인별 매출 상위 3곳')).turn.sql);
});

// ───── 견줄 기준과 하루 기준 ─────
const byEntity = (table: string, day: string): [string, number][] => sql(`SELECT e.short_name, sum(x.amount_krw) n FROM ${table} x JOIN entities e USING (entity_code) WHERE x.${day} ${Y} GROUP BY 1 ORDER BY n DESC`) as [string, number][];
test('견줄 상대를 표에서 빼도 그 값은 남겨 견준다', async () => {
  const all = byEntity('ar_invoices', 'revenue_date');
  const bar = all.find(([name]) => name === '케미칼')![1];
  const t = await last('케미칼보다 매출이 큰 법인', '케미칼 빼고');
  assert.deepEqual(rowsOf(t, '법인', '매출', '견준 값'), all.filter(([, n]) => n > bar).map(([name, n]) => [name, n, bar]));
  assert.ok(t.answer.includes(`케미칼(${won(bar)})보다 큰 법인`), t.answer);
  assert.doesNotMatch(t.answer, /해당하는 자료 없음/);
});
test("견준 뒤의 '매입은?'은 같은 상대와 매입을 견준다", async () => {
  const all = byEntity('ap_invoices', 'posting_date');
  const bar = all.find(([name]) => name === '케미칼')![1];
  const t = await same('케미칼보다 매출이 큰 법인', '매입은?', '케미칼보다 매입이 큰 법인');
  assert.ok(t.answer.includes(`케미칼(${won(bar)})보다 큰 법인은 모두 ${all.filter(([, n]) => n > bar).length}곳`), t.answer);
});
test("고른 뒤의 '합계는?'은 기준을 빼고 모두 더하며 그렇다고 알린다", async () => {
  const t = await last('평균보다 카드 사용액이 많은 부서', '합계는?');
  assert.equal(number(t), one(`SELECT sum(amount_krw) FROM card_transactions WHERE (approval_status <> '취소' OR amount_krw < 0) AND date(used_at) ${Y}`));
  assert.match(t.answer, /고르던 기준은 빼고 모두 더했습니다/);
});
test('하루 기준으로 고른 뒤에 월별로 보면 한 달 기준으로 바꾸고 알린다', async () => {
  const t = await last('하루에 50만 원 넘게 쓴 직원', '월별로');
  const [heads, times] = sql(`SELECT count(DISTINCT e || who), count(*) FROM (SELECT entity_code e, emp_id who FROM card_transactions WHERE (approval_status <> '취소' OR amount_krw < 0) AND date(used_at) ${Y} GROUP BY 1, 2, substr(used_at, 1, 7) HAVING sum(amount_krw) > 5e5)`)[0];
  assert.match(t.answer, new RegExp(`한 달에 카드 사용액이 50만 원 넘는 직원은 모두 ${heads}명입니다\\. 달마다 따로 세면 ${times}번`));
  assert.match(t.answer, /하루.*한 달/);
  assert.doesNotMatch(t.answer, /하루에 카드 사용액이/);
  // 기간만 바꾸면 하루 기준은 그대로다
  assert.match((await last('하루에 50만 원 넘게 쓴 직원', '이번 달만')).answer, /하루에 카드 사용액이 50만 원 넘는 직원/);
});

// ───── 몇 배 ─────
test("비율과 평균도 '몇 배'를 답하고 권할 질문 때문에 멈추지 않는다", async () => {
  const debt = (code: string): number => one(`SELECT 100.0 * total_liabilities_krw / equity_krw FROM monthly_financials WHERE entity_code = '${code}' ORDER BY month DESC LIMIT 1`);
  const avg = (code: string): number => one(`SELECT avg(amount_krw) FROM ar_invoices WHERE entity_code = '${code}' AND revenue_date ${Y}`);
  const month = (code: string): number => one(`SELECT sum(amount_krw) / 11.0 FROM ar_invoices WHERE entity_code = '${code}' AND revenue_date BETWEEN '2026-01-01' AND '2026-11-30'`);
  for (const [talk, of] of [[['전자의 부채비율은 케미칼의 몇 배야?'], debt], [['전자의 월평균 매출은 케미칼의 몇 배야?'], month], [['전자 매출은 케미칼의 몇 배야?', '평균은?'], avg]] as const) {
    const t = await last(...talk);
    const [a, b] = [of('KR10'), of('KR20')];
    assert.ok(t.answer.includes(`${Number((Math.max(a, b) / Math.min(a, b)).toFixed(2))}배입니다`), `${talk.join(' => ')}: ${t.answer}`);
    assert.ok(t.followups?.length);
  }
});

// ───── 지금 값과 기간에 쌓인 값을 함께 ─────
test('지금 값을 앞에 두어도 뒤의 값은 최근 12개월이고, 순서를 바꾸어도 같다', async () => {
  const flow: [string, string, string, string][] = [
    ['재고 금액', '매출', '매출', `SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date ${Y}`],
    ['재고 금액', '매출 건수', '매출 건수', `SELECT count(*) FROM ar_invoices WHERE revenue_date ${Y}`],
    ['법인별 부채비율', '발주액', '발주액', `SELECT sum(amount_krw) FROM purchase_orders WHERE status <> '취소' AND po_date ${Y}`],
    ['법인별 위험도', '카드 사용액', '카드 사용액', `SELECT sum(amount_krw) FROM card_transactions WHERE (approval_status <> '취소' OR amount_krw < 0) AND date(used_at) ${Y}`],
    ['법인별 재고 금액', '발주 건수', '발주 건수', `SELECT count(*) FROM purchase_orders WHERE status <> '취소' AND po_date ${Y}`],
  ];
  for (const [now, sum, column, text] of flow) {
    const [by, first] = now.startsWith('법인별 ') ? ['법인별 ', now.slice(4)] : ['', now];
    for (const q of [`${by}${josa(first, '과', '와')} ${sum}`, `${by}${josa(sum, '과', '와')} ${first}`]) {
      const { turn } = await ask(q);
      assert.equal(rowsOf(turn, column).reduce((a, [v]) => a + Number(v ?? 0), 0), one(text), `${q}: ${turn.answer}`);
      assert.match(turn.answer, /최근 12개월/, q);
      assert.match(turn.answer, /가장 최근/, q);
    }
  }
});

test('이어 묻기를 되읽은 질문도 같은 답이다', () => again(['법인별 매출 하위 25%', '케미칼보다 매입이 큰 법인', '재고 금액과 매출', '올해 전자 퇴직자 명단', '다음 달 끝나는 계약 건수']));
test('거꾸로 된 기준은 거절한다', async () => refused(await last('평균보다 매출이 큰 법인', '가장 작은 곳은?')));

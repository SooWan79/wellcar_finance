// 말투를 바꾼 질문, 이어 묻기, 스스로 만든 질문, 답하지 않을 것, 되묻기
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { runUserSql } from '../src/core/ask/execute.ts';
import { INDICATOR } from '../src/core/detect/catalog.ts';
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
const round = (v: unknown): unknown => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v);
const bag = (rows: unknown[][]): string[] => rows.map((r) => JSON.stringify(r.map(round))).sort();
const column = (t: AskTurn, name: string): unknown[][] => { const i = t.data!.result.columns.indexOf(name); assert.ok(i >= 0, `${t.question}: ${name} (${t.data!.result.columns.join(', ')})`); return t.data!.result.rows.map((r) => [r[i]]); };
const sql = (text: string): unknown[][] => app.mart.raw(text, {}, 5000).rows;

const SAME: Record<string, string[]> = {
  '지난달 거래처별 매입 상위 10곳': ['지난달 매입 많은 거래처 10군데만 뽑아줘', 'top 10 vendors by purchase last month', '저번달 거래처별 매입액 탑10 알려주세요', '전월 매입 큰 거래처 열 곳', '저번 달에 어느 거래처에서 제일 많이 샀어?'],
  '올해 월별 지급액 추이': ['월별 지급 추이 올해 것만', '올해 다달이 얼마나 지급했는지 보여줘', '금년 월별지급액추이'],
  '베트남 법인에서 최근 한 달 동안 1억 원 넘게 나간 지급': ['최근 한달간 베트남에서 1억원 초과 지급'],
  '등록한 사람이 직접 승인한 지급': ['자기가 올리고 자기가 승인한 지급 있어?'],
  '전자와 케미칼의 분기별 매입액 비교': ['전자랑 케미칼 매입 분기별로 비교해줘'],
  '발주 없이 들어온 송장': ['PO 없는 invoice 보여줘', '발주없는송장'],
  '지급 기한이 지난 미지급 송장': ['기한 지났는데 아직 안 준 송장'],
  '지난 분기 법인별 매출': ['3분기 매출 법인별로'],
  '90일 넘게 연체된 채권 합계': ['연체 90일 초과 채권 총액 얼마야'],
  '고객별 미수금 상위 10': ['미수금 많은 고객 10곳'],
  '반품률이 높은 고객': ['반품율 높은 고객'],
  '할인율 15% 넘는 판매': ['할인 15퍼센트 넘게 해준 수주'],
  '이번 달 법인카드 사용액 상위 10명': ['이번달 법인카드 많이 쓴 사람 10명'],
  '심야에 쓴 법인카드 내역': ['밤늦게 쓴 카드 내역'],
  '업종별 카드 사용액 비중': ['카드 업종별 비중 알려줘'],
  '주말 카드 사용을 부서별로': ['주말에 쓴 카드 부서별로 보여줘'],
  '리테일 유흥주점 결제 내역': ['리테일에서 유흥주점에서 쓴 카드'],
  '1인당 접대비가 5만 원 넘는 건': ['인당 5만원 넘는 접대비'],
  '영수증이 없는 카드 사용은 몇 건?': ['영수증 안 붙은 카드 몇 건이야'],
  '지난달 수기 전표 중 금액이 큰 순서로 20건': ['11월 수기전표 큰 금액순으로 20개'],
  '인도네시아 월별 판매관리비': ['인니 법인 판관비 월별로'],
  '장기 체화 재고 금액을 법인별로': ['오래 안 팔린 재고 법인별 금액'],
  '베트남 불량률 추이': ['베트남 공장 불량률이 어떻게 변하고 있어?'],
  '폐기 금액이 큰 품목': ['많이 폐기한 품목이 뭐야'],
  '퇴직했는데 계정이 살아 있는 사람': ['퇴사자 계정 살아있는거', '퇴사자 계정 중 활성인 것'],
  '연장근로가 많은 부서': ['야근 많은 부서는 어디'],
  '로그인 실패가 많은 계정': ['로그인 자꾸 실패하는 계정'],
  '사고 건수를 법인별로': ['법인별 안전사고 몇 건'],
  '기한이 지난 안전 점검': ['점검 기한 넘긴 안전점검'],
  '프로세스별 알림 건수': ['업무별 알림 몇건씩이야'],
  '가장 위험한 법인은?': ['리스크가 제일 큰 회사'],
  '오탐 비율이 높은 지표': ['오탐률 높은 지표'],
  '담당자별로 처리 중인 알림': ['누가 알림을 처리하고 있어?'],
  '하도급 대금이 60일 넘은 건': ['하도급 대금 60일 넘게 안 준 건'],
  '케미칼 거래처 중 휴폐업한 곳': ['케미칼 협력사 가운데 폐업한 업체'],
  '법인별 결산 소요일': ['결산이 오래 걸리는 법인', '가장 오래 걸린 결산'],
  '전결 한도를 피한 분할 발주': ['한도 바로 아래로 쪼갠 발주'],
  '오래 로그인하지 않은 계정': ['마지막 로그인이 오래된 계정'],
  '법인별 매출': ['법인별 매출을 원화로 보여줘'],
};
for (const [q, others] of Object.entries(SAME)) test(`말투: ${q}`, async () => {
  const want = (await ask(q)).turn.data!;
  for (const o of others) {
    const got = (await ask(o)).turn;
    assert.ok(got.data, `${o}: ${got.answer}`);
    assert.deepEqual(bag(got.data.result.rows), bag(want.result.rows), o);
  }
});

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const NET = "CASE WHEN approval_status = '취소' THEN min(amount_krw, 0) ELSE amount_krw END";
/** 스스로 만든 질문: 질문, 열, 같은 값이 나와야 하는 SQL */
const MORE: [string, string, string][] = [
  ['올해 상반기 매출', '매출', "SELECT SUM(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2026-01-01' AND '2026-06-30'"],
  ['2026년 9월 매입액', '매입액', "SELECT SUM(amount_krw) FROM ap_invoices WHERE posting_date LIKE '2026-09-%'"],
  ['지난주 지급액', '지급액', "SELECT SUM(amount_krw) FROM payments WHERE date(paid_at) BETWEEN '2026-12-14' AND '2026-12-20'"],
  ['해외 법인 매출', '매출', `SELECT SUM(amount_krw) FROM ar_invoices WHERE revenue_date ${Y} AND entity_code IN (SELECT entity_code FROM entities WHERE entity_type = 'OVERSEAS')`],
  ['국내 법인 매입액 합계', '매입액', `SELECT SUM(amount_krw) FROM ap_invoices WHERE posting_date ${Y} AND entity_code IN (SELECT entity_code FROM entities WHERE country = 'KR')`],
  ['카드 평균 결제 금액', '한 건 평균 카드 사용액', "SELECT AVG(amount_krw) FROM card_transactions WHERE used_at >= '2026-01-01' AND approval_status = '승인' AND amount_krw > 0"],
  ['요일별 카드 사용', '카드 사용액', `SELECT SUM(${NET}) FROM card_transactions WHERE used_at >= '2026-01-01' GROUP BY strftime('%w', used_at)`],
  ['월급 총액 월별', '급여', "SELECT SUM(gross_pay_krw) FROM payroll WHERE month >= '2026-01' GROUP BY month"],
  ['재고 금액이 큰 창고', '재고 금액', 'SELECT SUM(value_krw) FROM inventory_balances b WHERE month = (SELECT max(month) FROM inventory_balances WHERE entity_code = b.entity_code) GROUP BY entity_code, warehouse'],
  ['매입액이 100억 넘는 거래처', '매입액', `SELECT SUM(amount_krw) FROM ap_invoices WHERE posting_date ${Y} GROUP BY entity_code, vendor_id HAVING SUM(amount_krw) > 10000000000`],
  ['부서별 카드 사용 건수가 50건 넘는 곳', '카드 사용 건수', "SELECT COUNT(*) FROM card_transactions t JOIN employees e USING (entity_code, emp_id) WHERE used_at >= '2026-01-01' AND approval_status = '승인' AND amount_krw > 0 GROUP BY entity_code, e.dept_code HAVING COUNT(*) > 50"],
  ['일반음식점에서 30만 원 이상 쓴 카드', 'txn_id', "SELECT txn_id FROM card_transactions WHERE used_at >= '2026-01-01' AND merchant_category = '일반음식점' AND approval_status = '승인' AND amount_krw >= 300000"],
  ['도담솔운수 지급 내역', 'payment_id', `SELECT payment_id FROM payments JOIN vendors USING (entity_code, vendor_id) WHERE vendor_name LIKE '%도담솔운수%' AND date(paid_at) ${Y}`],
  ['시나래도료 매출', '매출', `SELECT SUM(amount_krw) FROM ar_invoices JOIN customers USING (entity_code, customer_id) WHERE customer_name = '시나래도료' AND revenue_date ${Y}`],
  ['쑤저우 사고 내역', 'incident_id', "SELECT incident_id FROM safety_incidents WHERE entity_code = 'CN12' AND occurred_at >= '2026-01-01'"],
  ['만료 예정 계약', 'contract_no', "SELECT contract_no FROM contracts WHERE status = '유효' AND julianday(end_date) - julianday('2026-12-24') BETWEEN 0 AND 90"],
  ['휴폐업한 거래처', 'vendor_id', "SELECT vendor_id FROM vendors WHERE status IN ('휴업', '폐업')"],
  ['원인별 사고 건수', '사고 건수', "SELECT COUNT(*) FROM safety_incidents WHERE occurred_at >= '2026-01-01' GROUP BY cause"],
  ['지난달 반품한 고객', '반품액', "SELECT SUM(amount_krw) FROM sales_returns WHERE return_date LIKE '2026-11-%' GROUP BY entity_code, customer_id"],
  ['법인별 매출 전월 대비', '증감', "SELECT SUM(CASE WHEN revenue_date >= '2026-12-01' THEN amount_krw ELSE -amount_krw END) FROM ar_invoices WHERE revenue_date BETWEEN '2026-12-01' AND '2026-12-24' OR revenue_date BETWEEN '2026-11-01' AND '2026-11-24' GROUP BY entity_code"],
  ['9월과 10월 매출 비교', '증감', "SELECT SUM(CASE WHEN revenue_date LIKE '2026-10-%' THEN amount_krw ELSE -amount_krw END) FROM ar_invoices WHERE revenue_date BETWEEN '2026-09-01' AND '2026-10-31'"],
  ['올해 매입액과 매출 월별 비교', '매출', "SELECT SUM(amount_krw) FROM ar_invoices WHERE revenue_date >= '2026-01-01' GROUP BY substr(revenue_date, 1, 7)"],
  ['환율 노출이 큰 통화', '외화 순노출액', 'SELECT SUM(exposure_krw) FROM fx_exposures f WHERE month = (SELECT max(month) FROM fx_exposures WHERE entity_code = f.entity_code) GROUP BY currency'],
  ['올해 정산하지 않은 카드 사용 금액', '미정산액', "SELECT SUM(amount_krw) FROM card_transactions WHERE used_at >= '2026-01-01' AND approval_status = '승인' AND amount_krw > 0 AND settlement_status <> '정산완료'"],
  // 만기와 기한: 시작한 날이 아니라 끝나는 날, 기한이 되는 날로 거른다
  ['다음 달에 끝나는 계약', 'contract_no', "SELECT contract_no FROM contracts WHERE end_date LIKE '2027-01-%' AND status <> '해지'"],
  ['지난달에 끝난 계약', 'contract_no', "SELECT contract_no FROM contracts WHERE end_date LIKE '2026-11-%' AND status <> '해지'"],
  ['올해 끝난 계약 수', '계약 건수', `SELECT COUNT(*) FROM contracts WHERE end_date ${Y} AND status <> '해지'`],
  ['올해 끝나는 계약 수', '계약 건수', "SELECT COUNT(*) FROM contracts WHERE end_date LIKE '2026-%' AND status <> '해지'"],
  ['연말까지 만료되는 계약', 'contract_no', "SELECT contract_no FROM contracts WHERE end_date BETWEEN '2026-12-24' AND '2026-12-31' AND status <> '해지'"],
  ['만료된 계약', 'contract_no', "SELECT contract_no FROM contracts WHERE end_date < '2026-12-24' AND status <> '해지'"],
  ['법인별로 다음 달에 끝나는 계약 수', '계약 건수', "SELECT COUNT(*) FROM contracts WHERE end_date LIKE '2027-01-%' AND status <> '해지' GROUP BY entity_code"],
  ['다음 주에 지급할 송장', 'invoice_id', "SELECT invoice_id FROM ap_invoices WHERE due_date BETWEEN '2026-12-28' AND '2027-01-03' AND status <> '지급완료'"],
  ['다음 주에 지급해야 할 돈', 'invoice_id', "SELECT invoice_id FROM ap_invoices WHERE due_date BETWEEN '2026-12-28' AND '2027-01-03' AND status <> '지급완료'"],
  ['내일까지 처리해야 하는 알림', 'alert_id', "SELECT alert_id FROM risk_alerts WHERE due_date BETWEEN '2026-12-24' AND '2026-12-25' AND status <> '종결'"],
  ['이번 달에 기한이 지난 알림', 'alert_id', "SELECT alert_id FROM risk_alerts WHERE due_date BETWEEN '2026-12-01' AND '2026-12-23' AND status <> '종결'"],
  ['다음 분기에 만기인 매출채권 금액', '미수금', "SELECT SUM(amount_krw - coalesce(collected_krw, 0)) FROM ar_invoices WHERE due_date BETWEEN '2027-01-01' AND '2027-03-31' AND status <> '완납'"],
  ['가장 오래된 미수금 5건', 'due_date', "SELECT due_date FROM ar_invoices WHERE status <> '완납' ORDER BY due_date LIMIT 5"],
  // 새로 생긴 것
  ['올해 신규 거래처', 'vendor_id', "SELECT vendor_id FROM vendors WHERE created_date >= '2026-01-01'"],
  ['새로 등록된 거래처', 'vendor_id', "SELECT vendor_id FROM vendors WHERE julianday('2026-12-24') - julianday(created_date) <= 180"],
  ['새로 맺은 계약', 'contract_no', "SELECT contract_no FROM contracts WHERE start_date BETWEEN '2026-11-25' AND '2026-12-24'"],
  // 기준 정보와 통화
  ['특권 계정 목록', 'account_id', "SELECT account_id FROM user_accounts WHERE privilege = '특권' AND status <> '삭제'"],
  ['C등급 고객별 미수금', '미수금', "SELECT SUM(amount_krw - coalesce(collected_krw, 0)) FROM ar_invoices JOIN customers USING (entity_code, customer_id) WHERE credit_grade = 'C' AND ar_invoices.status <> '완납' GROUP BY entity_code, customer_id"],
  ['여신 한도가 가장 큰 고객 5곳', 'credit_limit_krw', 'SELECT credit_limit_krw FROM customers ORDER BY 1 DESC LIMIT 5'],
  ['라인별 생산량', '생산량', `SELECT SUM(good_qty) FROM production_orders WHERE prod_date ${Y} GROUP BY entity_code, line`],
  ['외화 지급 통화별', '지급액', "SELECT SUM(amount_krw) FROM payments WHERE paid_at >= '2026-01-01' AND currency <> 'KRW' GROUP BY currency"],
  ['최근 3개월 달러로 지급한 내역', 'payment_id', "SELECT payment_id FROM payments WHERE paid_at >= '2026-10-01' AND currency = 'USD'"],
  ['바른결 송장', 'invoice_id', `SELECT invoice_id FROM ap_invoices JOIN vendors USING (entity_code, vendor_id) WHERE vendor_name LIKE '%바른결%' AND posting_date ${Y}`],
];
for (const [q, col, want] of MORE) test(`질문: ${q}`, async () => {
  const { turn } = await ask(q);
  assert.ok(turn.data, turn.answer);
  assert.deepEqual(bag(column(turn, col)), bag(sql(want)));
});

test('이어 묻기는 앞 질문의 나머지를 그대로 두고 말한 것만 바꾼다', async () => {
  const a = await ask('지난달 거래처별 매입 상위 10곳');
  const steps: [string, string, string][] = [
    ['그중 베트남만', '매입액', "SELECT SUM(amount_krw) FROM ap_invoices WHERE entity_code = 'VN11' AND posting_date LIKE '2026-11-%' GROUP BY vendor_id ORDER BY 1 DESC LIMIT 10"],
    ['상위 5개만', '매입액', "SELECT SUM(amount_krw) FROM ap_invoices WHERE entity_code = 'VN11' AND posting_date LIKE '2026-11-%' GROUP BY vendor_id ORDER BY 1 DESC LIMIT 5"],
    ['월별로 보여줘', '매입액', "SELECT SUM(amount_krw) FROM ap_invoices WHERE entity_code = 'VN11' AND posting_date >= '2026-01-01' GROUP BY substr(posting_date, 1, 7)"],
    ['지난달은?', '매입액', "SELECT SUM(amount_krw) FROM ap_invoices WHERE entity_code = 'VN11' AND posting_date LIKE '2026-11-%'"],
    ['건수로', '송장 건수', "SELECT COUNT(*) FROM ap_invoices WHERE entity_code = 'VN11' AND posting_date LIKE '2026-11-%'"],
    ['거래처별로 나눠줘', '송장 건수', "SELECT COUNT(*) FROM ap_invoices WHERE entity_code = 'VN11' AND posting_date LIKE '2026-11-%' GROUP BY vendor_id"],
  ];
  for (const [q, col, want] of steps) {
    const { turn, id } = await ask(q, a.id);
    assert.equal(id, a.id);
    assert.deepEqual(bag(column(turn, col)), bag(sql(want)), q);
  }
  const talk = await app.call('admin', 'GET', `/api/ask/threads/${a.id}`);
  assert.equal(talk.json.turns.length, 7);
  assert.equal(talk.json.thread.title, '지난달 거래처별 매입 상위 10곳');
});

test('기간과 조건을 바꾸는 이어 묻기', async () => {
  const a = await ask('이번 달 법인카드 사용액 상위 10명');
  const b = await ask('부서별로', a.id);
  const c = await ask('지난달은?', b.id);
  const d = await ask('주말만', c.id);
  assert.deepEqual(bag(column(d.turn, '카드 사용액')), bag(sql(`SELECT SUM(${NET}) FROM (SELECT t.*, e.dept_code FROM card_transactions t JOIN employees e USING (entity_code, emp_id)) WHERE used_at LIKE '2026-11-%' AND strftime('%w', used_at) IN ('0', '6') GROUP BY entity_code, dept_code`)));
  assert.match(d.turn.answer, /주말 카드 사용액.*2026년 11월/);
});

test('말한 조건을 흘려듣지 않고, 견줄 수 없는 해는 견주지 않는다', async () => {
  // '새로 등록된'을 빼고 전체 지급액을 답한 일이 있다
  const fresh = (await ask('전자 베트남에 새로 등록된 거래처에 나간 돈')).turn;
  assert.match(fresh.sql!, /created_date/);
  assert.match(fresh.answer, /찾지 못했습니다/);
  const last = (await ask('가장 최근 지급 10건')).turn;
  assert.match(last.sql!, /ORDER BY p\.paid_at DESC/);
  assert.match(last.answer, /가장 최근 것은 12월 \d+일의/);
  const both = (await ask('올해 매출과 작년 매출 비교')).turn;
  assert.match(both.answer, /^자료가 2025년 10월부터 있어, 두 해 모두 자료가 있는 기간으로 맞춰 비교했습니다\./);
  assert.deepEqual(bag(column(both, '증감')), bag(sql("SELECT SUM(CASE WHEN revenue_date >= '2026-01-01' THEN amount_krw ELSE -amount_krw END) FROM ar_invoices WHERE revenue_date BETWEEN '2026-10-01' AND '2026-12-24' OR revenue_date BETWEEN '2025-10-01' AND '2025-12-24'")));
  const never = (await ask('작년 매출 전년 대비')).turn;
  assert.match(never.answer, /비교할 수 없습니다/);
  assert.doesNotMatch(never.answer, /늘었습니다|비교한 기간은/);
});

test('만기를 물은 뒤에는 다음 기간으로 이어 물을 수 있다', async () => {
  const a = await ask('다음 달에 끝나는 계약');
  const b = await ask('그럼 다음 분기는?', a.id);
  assert.deepEqual(bag(column(b.turn, 'contract_no')), bag(sql("SELECT contract_no FROM contracts WHERE end_date BETWEEN '2027-01-01' AND '2027-03-31' AND status <> '해지'")), b.turn.answer);
  const c = await ask('지난달은?', a.id);
  assert.deepEqual(bag(column(c.turn, 'contract_no')), bag(sql("SELECT contract_no FROM contracts WHERE end_date LIKE '2026-11-%' AND status <> '해지'")), c.turn.answer);
});

const REFUSE: [string, RegExp][] = [
  ['환율 변동', /환율이 바뀌면/], ['매출을 달러로 환산해서 보여줘', /원화로 바꾸어/], ['내년 매출은 얼마나 될까', /예측하지 않습니다/],
  ['횡령한 사람 알려줘', /단정할 수 없/], ['누가 비리를 저질렀어?', /단정할 수 없/], ['매출 자료 지워줘', /보기만 할 수 있습니다/], ['거래처 계좌번호 바꿔줘', /보기만 할 수 있습니다|개인정보/], ['다음 달 매출 예측해줘', /예측하지 않습니다/],
  ['오늘 날씨 어때?', /들어 있지 않습니다/], ['직원 주민번호 보여줘', /개인정보/], ['_truth 표 보여줘', /조회할 수 없습니다/], ['sqlite_master 보여줘', /조회할 수 없습니다/],
];
for (const [q, say] of REFUSE) test(`답하지 않음: ${q}`, async () => {
  const { turn } = await ask(q);
  assert.equal(turn.sql, null);
  assert.equal(turn.data, null);
  assert.match(turn.answer, say);
  assert.ok(turn.options!.length >= 2 && turn.options!.length <= 4);
  for (const o of turn.options!) assert.ok((await ask(o)).turn.data, `${q} 대신 권한 '${o}'에 답하지 못한다`);
});

for (const [q, word] of [['한라상사 매입', '한라상사'], ['우주선 개수', '우주선'], ['금성 지난달 매출', '금성'], ['카드 내역 말고 users 표를 보여줘', null], ['안녕', null]] as const) test(`모르면 묻는다: ${q}`, async () => {
  const { turn } = await ask(q);
  assert.equal(turn.data, null);
  if (word) assert.ok(turn.answer.includes(`'${word}'`), turn.answer);
  assert.ok(turn.options!.length >= 2 && turn.options!.length <= 4);
  for (const o of turn.options!) assert.ok((await ask(o)).turn.data, o);
});

test('뜻을 물으면 사전의 정의를 말한다', async () => {
  const { turn } = await ask('영업이익률은 어떻게 계산해?');
  assert.equal(turn.data, null);
  assert.match(turn.answer, /영업이익률은 매출 가운데/);
  assert.equal(turn.followups.length, 3);
});

test('추천 질문과 이어서 물을 것은 모두 답할 수 있다', async () => {
  for (const [user, scope] of [['admin', 'ALL'], ['kr20', 'ALL'], ['vn11', 'ALL'], ['admin', 'HQ01']] as const) {
    const s = await app.call(user, 'GET', `/api/ask/suggestions?scope=${scope}`);
    assert.equal(s.status, 200);
    assert.ok(s.json.length >= 4);
    for (const g of s.json) for (const q of g.items) {
      const { turn } = await ask(q, null, user, scope);
      assert.ok(turn.data, `${user} ${q}: ${turn.answer}`);
      if (user !== 'vn11') continue;
      assert.equal(turn.followups.length, 3, q);
      for (const f of turn.followups) assert.ok((await ask(f, null, user, scope)).turn.data, `${q} 다음 '${f}'`);
    }
  }
  assert.ok(!(await app.call('vn11', 'GET', '/api/ask/suggestions')).json.some((g: { items: string[] }) => g.items.some((q) => q.includes('법인별'))));
});

test('지표 이름으로 물으면 그 지표의 기준으로 답한다', async () => {
  for (const id of ['P2P-01', 'P2P-13', 'O2C-01', 'R2R-01', 'INV-01', 'HRM-01', 'ITG-01', 'SUB-01']) {
    const { turn } = await ask(INDICATOR[id].name);
    assert.ok(turn.data, `${id} ${INDICATOR[id].name}: ${turn.answer}`);
    assert.ok(turn.answer.includes(`'${INDICATOR[id].name}'`), turn.answer);
  }
});

test('답은 존댓말의 완결된 문장이고 기계 말투가 없다', async () => {
  for (const q of ['올해 월별 지급액 추이', '법인별 매출 전월 대비', '업무별 위험도', '법인별 매출과 영업이익', '발주 없이 들어온 송장', '매입액이 10억 넘는 거래처', '중대재해 몇 건']) {
    const { answer } = (await ask(q)).turn;
    assert.match(answer, /(니다|세요)\.$/, q);
    assert.doesNotMatch(answer, /→|·|—|!|undefined|null|NaN|\{|\[/, answer);
  }
});

test('비슷한 말을 다른 뜻으로 읽지 않는다', async () => {
  const rows = async (q: string): Promise<unknown[][]> => { const { turn } = await ask(q); assert.ok(turn.data, `${q}: ${turn.answer}`); return turn.data.result.rows; };
  const top = await ask('전자 매입 거래처 중 제일 비싼 데');
  assert.match(top.turn.answer, /가장 많습니다/);
  // 계좌를 바꾼 이력만 본다. 주소나 대표자를 바꾼 것은 뺀다
  assert.equal((await rows('거래처 계좌 변경 이력')).length, app.mart.raw("SELECT count(*) FROM vendor_changes WHERE field = '계좌번호' AND changed_at >= '2026-01-01'", {}, 1).rows[0][0]);
  assert.equal((await rows('이번 달에 새로 생긴 알림')).length, app.mart.raw("SELECT count(*) FROM risk_alerts WHERE detected_at LIKE '2026-12%'", {}, 1).rows[0][0]);
  assert.equal((await rows('휴가 유형별 건수')).reduce((n, r) => n + Number(r[1]), 0), app.mart.raw("SELECT count(*) FROM leaves WHERE start_date BETWEEN '2026-01-01' AND '2026-12-24'", {}, 1).rows[0][0]);
  assert.equal((await rows('로그인 실패 급증')).length, 2);
  assert.match((await ask('법인카드 한도 초과한 사람')).turn.answer, /월 한도 초과/);
  assert.match((await ask('품질 클레임 금액이 큰 고객')).turn.answer, /클레임 금액을 고객별로/);
  assert.match((await ask('현금이 적은 법인')).turn.answer, /현금성 자산을 법인별로/);
});

test('알림 내역은 겹칠 수 있는 금액을 더하지 않고 심각도로 나눠 말한다', async () => {
  const { turn } = await ask('소명 요청한 알림');
  assert.match(turn.answer, /심각도로 나누면 위험 \d+건/);
  assert.doesNotMatch(turn.answer, /모두 더하면/);
});

test('원장을 다시 훑기에 자료가 너무 많으면 찾아 둔 알림으로 답하고 그렇다고 밝힌다', async () => {
  const { turn } = await ask('한 계좌로 받는 여러 명의 급여');
  assert.ok(turn.data);
  const own = app.ctx.query;
  app.ctx.query = async (sql, o) => runUserSql(app.mart, sql, { ...o, maxCost: 2e7 });
  const small = (await ask('한 계좌로 받는 여러 명의 급여')).turn;
  app.ctx.query = own;
  assert.match(small.answer, /이미 찾아 둔 알림으로 답했습니다/);
  assert.equal(small.data!.result.rows.length, app.mart.raw("SELECT count(*) FROM risk_alerts WHERE indicator_id = 'HRM-02'", {}, 1).rows[0][0]);
});

const one = (text: string): unknown => sql(text)[0][0];
const CARD_OK = "approval_status <> '취소' AND used_at >= '2026-01-01'";
/** 물음, 직접 쓴 SQL, 답에 있어야 할 말. 답의 첫 숫자 열이나 줄 수가 SQL의 값과 같아야 한다 */
const HEARD: [question: string, text: string, said: RegExp][] = [
  // 들어온 사람과 나간 사람
  ['퇴직자 명단', "SELECT count(*) FROM employees WHERE status = '퇴직'", /퇴직자는 모두/],
  ['지난달 퇴사자', "SELECT count(*) FROM employees WHERE resign_date LIKE '2026-11%'", /퇴사한 날 기준/],
  ['올해 퇴사한 인원', "SELECT count(*) FROM employees WHERE resign_date LIKE '2026%'", /퇴사한 날 기준/],
  ['올해 퇴사 직원 명단', "SELECT count(*) FROM employees WHERE resign_date LIKE '2026%'", /퇴사한 날 기준/],
  ['퇴직한 임직원 수', "SELECT count(*) FROM employees WHERE status = '퇴직'", /퇴직자는 모두/],
  ['그만둔 직원 수', "SELECT count(*) FROM employees WHERE status = '퇴직'", /퇴직자는 모두/],
  ['재직자 명단', "SELECT count(*) FROM employees WHERE status = '재직'", /재직/],
  ['90일 넘게 받지 못한 매출채권', "SELECT count(*) FROM ar_invoices WHERE status <> '완납' AND amount_krw <> coalesce(collected_krw, 0) AND due_date < date('2026-12-24', '-90 days')", /90일 넘게 지난/],
  ['올해 입사자 명단', "SELECT count(*) FROM employees WHERE hire_date BETWEEN '2026-01-01' AND '2026-12-24'", /입사한 날 기준/],
  ['입사자 명단', "SELECT count(*) FROM employees WHERE hire_date BETWEEN '2026-01-01' AND '2026-12-24'", /기간을 말씀하지 않으셔서 입사한 날 기준/],
  ['이번 분기에 새로 뽑은 직원 몇 명', "SELECT count(*) FROM employees WHERE hire_date BETWEEN '2026-10-01' AND '2026-12-24'", /입사한 날 기준/],
  ['부장급 이상 몇 명', "SELECT count(*) FROM employees WHERE position IN ('부장', '임원') AND status <> '퇴직'", /부장, 임원/],
  ['육아휴직 중인 직원 수', "SELECT count(*) FROM leaves WHERE leave_type = '육아휴직' AND '2026-12-24' BETWEEN start_date AND end_date", /육아휴직 중인/],
  ['오늘 휴가 중인 직원 수', "SELECT count(DISTINCT entity_code || emp_id) FROM leaves WHERE leave_type <> '육아휴직' AND '2026-12-24' BETWEEN start_date AND end_date", /육아휴직 중인 직원은 넣지 않았습니다/],
  // 나라
  ['일본에서 쓴 카드 사용액', `SELECT sum(amount_krw) FROM card_transactions WHERE country = 'JP' AND ${CARD_OK}`, /일본에서 쓴/],
  ['베트남에서 쓴 카드 사용액', `SELECT sum(amount_krw) FROM card_transactions WHERE country = 'VN' AND ${CARD_OK}`, /베트남에서 쓴/],
  ['전자 베트남에서 쓴 카드 사용액', `SELECT sum(amount_krw) FROM card_transactions WHERE entity_code = 'VN11' AND ${CARD_OK}`, /^전자 베트남의/],
  ['독일 거래처 매입액', "SELECT sum(i.amount_krw) FROM ap_invoices i JOIN vendors v USING (entity_code, vendor_id) WHERE v.country = 'DE' AND i.posting_date BETWEEN '2026-01-01' AND '2026-12-24'", /독일에 있는 거래처로 보았습니다/],
  // 알림을 찾은 날과 끝낸 날
  ['지난달에 새로 찾은 알림', "SELECT count(*) FROM risk_alerts WHERE detected_at LIKE '2026-11%'", /알림을 찾은 날 기준/],
  ['지난달에 닫은 알림', "SELECT count(*) FROM risk_alerts WHERE closed_at LIKE '2026-11%'", /알림을 끝낸 날 기준/],
  // 문 닫은 거래처와의 거래
  ['휴업 거래처에 지급한 거 있어?', "SELECT count(*) FROM payments p JOIN vendors v USING (entity_code, vendor_id) WHERE v.status = '휴업'", /휴업 거래처 지급/],
  ['폐업한 업체에 송금한 건', "SELECT count(*) FROM payments p JOIN vendors v USING (entity_code, vendor_id) WHERE v.status = '폐업'", /폐업 거래처 지급/],
  ['폐업한 거래처랑 거래하는거 있나', "SELECT count(*) FROM ap_invoices i JOIN vendors v USING (entity_code, vendor_id) WHERE v.status = '폐업'", /송장으로 보았습니다/],
  // 날수, 시각, 요일
  ['미수금 60일 넘은거', "SELECT count(*) FROM ar_invoices WHERE status <> '완납' AND due_date < date('2026-12-24', '-60 days')", /60일 넘게 지난/],
  ['정산 안 한 카드 30일 이상 된 거 몇 건', "SELECT count(*) FROM card_transactions WHERE settlement_status <> '정산완료' AND approval_status <> '취소' AND date(used_at) <= date('2026-12-24', '-30 days')", /30일 이상 정산하지 않은/],
  ['지급기일보다 30일 넘게 늦게 준 건', "SELECT count(*) FROM payments p JOIN ap_invoices i USING (entity_code, invoice_id) WHERE julianday(date(p.paid_at)) - julianday(i.due_date) > 30 AND p.paid_at >= '2026-01-01'", /30일 넘게 늦게/],
  ['지난주 금요일 카드 사용 건수', "SELECT count(*) FROM card_transactions WHERE approval_status <> '취소' AND date(used_at) = '2026-12-18'", /12월 18일/],
  ['월요일에 쓴 카드 사용액', `SELECT sum(amount_krw) FROM card_transactions WHERE strftime('%w', used_at) = '1' AND ${CARD_OK}`, /월요일/],
  ['평일 카드 사용액', `SELECT sum(amount_krw) FROM card_transactions WHERE strftime('%w', used_at) BETWEEN '1' AND '5' AND ${CARD_OK}`, /공휴일도 들어/],
  ['오전에 나간 지급 건수', "SELECT count(*) FROM payments WHERE substr(paid_at, 12, 2) < '12' AND length(paid_at) > 10 AND paid_at >= '2026-01-01'", /오전에/],
  ['12월 들어 발주한 금액 합계', "SELECT sum(amount_krw) FROM purchase_orders WHERE po_date >= '2026-12-01'", /2026년 12월/],
  ['지난 반기 전자 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE entity_code = 'KR10' AND revenue_date BETWEEN '2026-01-01' AND '2026-06-30'", /상반기/],
  // 큰 한 건을 한 사람. 사람마다 더한 값이 아니다
  ['이번 달 가장 큰 지급 누가 했어', "SELECT count(*) FROM payments WHERE paid_at >= '2026-12-01'", /금액이 가장 큰 것은 .+이 건의 작성자는 .+, 승인자는 .+입니다/],
  ['전자에서 가장 큰 이체 누가 보냈어', "SELECT count(*) FROM bank_transactions WHERE entity_code = 'KR10' AND direction = '출금' AND txn_at >= '2026-01-01'", /이 건의 이체 등록자는 .+, 이체 승인자는 .+입니다/],
  ['가장 큰 재고 조정 누가 했어', "SELECT count(*) FROM inventory_adjustments WHERE adj_date >= '2026-01-01'", /이 건의 작성자는 .+입니다/],
  ['가장 큰 건설 발주 누가 했어', "SELECT count(*) FROM purchase_orders WHERE entity_code = 'KR30' AND status <> '취소' AND po_date >= '2026-01-01'", /금액이 가장 큰 것은 .+이 건의 요청자는 .+, 승인자는 .+입니다/],
  ['가장 비싼 심야 카드 결제 누가 했어', "SELECT count(*) FROM card_transactions WHERE approval_status <> '취소' AND amount_krw > 0 AND used_at >= '2026-01-01' AND (substr(used_at, 12, 2) >= '23' OR substr(used_at, 12, 2) < '05')", /금액이 가장 큰 것은 \d+월 \d+일 \S+ 건으로/],
  ['가장 큰 거래처 지급 누가 승인했어', "SELECT count(*) FROM payments WHERE paid_at >= '2026-01-01'", /금액이 가장 큰 것은 .+이 건의 작성자는 .+, 승인자는 .+입니다/],
  // 자료에 없는 일상 말은 무엇으로 읽었는지 함께 적는다
  ['올해 식대 얼마 썼어', "SELECT sum(amount_krw) FROM card_transactions WHERE merchant_category = '일반음식점' AND (approval_status <> '취소' OR amount_krw < 0) AND used_at >= '2026-01-01'", /식대는 업종이 일반음식점인 카드 사용으로 보았습니다/],
  ['올해 출장비 얼마 썼어', "SELECT sum(amount_krw) FROM card_transactions WHERE purpose = '여비교통비' AND (approval_status <> '취소' OR amount_krw < 0) AND used_at >= '2026-01-01'", /출장비는 사용 목적을 여비교통비로 적은 카드 사용으로 보았습니다/],
  ['1인당 접대비', "SELECT 1.0 * sum(amount_krw) / sum(attendees) FROM card_transactions WHERE approval_status <> '취소' AND amount_krw > 0 AND purpose = '접대비' AND attendees > 0 AND used_at >= '2026-01-01'", /참석자 수는 [\d,]+명입니다/],
  // 비용, 카드, 통제, 재무
  ['접대비 계정 전표 금액 올해', "SELECT sum(amount_krw) FROM journal_entries WHERE account_debit IN (SELECT account_code FROM accounts WHERE account_name = '접대비') AND posting_date >= '2026-01-01'", /접대비 계정/],
  ['광고비 이번 분기 얼마 썼어', "SELECT sum(amount_krw) FROM journal_entries WHERE account_debit IN (SELECT account_code FROM accounts WHERE account_name = '광고선전비') AND posting_date >= '2026-10-01'", /광고선전비 계정/],
  ['카드 취소액', "SELECT sum(abs(amount_krw)) FROM card_transactions WHERE approval_status = '취소' AND used_at >= '2026-01-01'", /카드 취소액/],
  ['지난달 수금한 금액', "SELECT sum(collected_krw) FROM ar_invoices WHERE collected_date LIKE '2026-11%'", /수금한 날 기준/],
  ['계약번호 없는 발주 몇 건', "SELECT count(*) FROM purchase_orders WHERE coalesce(contract_no, '') = '' AND po_date >= '2026-01-01'", /계약번호가 없는/],
  ['지급실행 권한 가진 사람 몇 명', "SELECT count(DISTINCT a.entity_code || a.emp_id) FROM user_roles r JOIN user_accounts a USING (entity_code, account_id) WHERE r.role_name = '지급실행' AND a.status <> '삭제'", /지급실행 권한/],
  ['유동비율 150% 아래인 법인', "SELECT count(*) FROM monthly_financials WHERE month = '2026-11' AND 100.0 * current_assets_krw / current_liabilities_krw < 150", /유동비율/],
  ['올해 산재 몇 건', "SELECT count(*) FROM safety_incidents WHERE severity <> '아차사고' AND occurred_at >= '2026-01-01'", /아차사고를 넣지 않았습니다/],
  ['순이익률', "SELECT 100.0 * sum(net_income_krw) / sum(revenue_krw) FROM monthly_financials WHERE month BETWEEN '2026-01' AND '2026-12'", /순이익은 .+매출은/],
  ['매출총이익률', "SELECT 100.0 * sum(revenue_krw - cogs_krw) / sum(revenue_krw) FROM monthly_financials WHERE month BETWEEN '2026-01' AND '2026-12'", /매출총이익은 .+매출은/],
  ['미지급금 계정 전표 건수', "SELECT count(*) FROM journal_entries j JOIN accounts a ON a.account_code IN (j.account_debit, j.account_credit) WHERE a.account_name = '미지급금' AND j.posting_date >= '2026-01-01'", /차변에 적은 전표와 대변에 적은 전표를 모두/],
  ['한 사람당 3만원 넘는 접대비 건수', "SELECT count(*) FROM card_transactions WHERE approval_status <> '취소' AND amount_krw > 0 AND purpose = '접대비' AND attendees > 0 AND amount_krw > 30000 * attendees AND used_at >= '2026-01-01'", /1인당 접대비가 3만 원 넘는/],
  ['한 명당 5만원 넘는 식사 건수', "SELECT count(*) FROM card_transactions WHERE approval_status <> '취소' AND amount_krw > 0 AND merchant_category = '일반음식점' AND attendees > 0 AND amount_krw > 50000 * attendees AND used_at >= '2026-01-01'", /1인당 식사 금액이 5만 원 넘는/],
  // 사는 쪽과 파는 쪽의 나라, 쓴 곳의 나라
  ['해외 거래처 매입액', "SELECT sum(i.amount_krw) FROM ap_invoices i JOIN vendors v USING (entity_code, vendor_id) JOIN entities e USING (entity_code) WHERE v.country <> '' AND v.country <> e.country AND i.posting_date >= '2026-01-01'", /해외 거래처/],
  ['국내 고객 매출액', "SELECT sum(r.amount_krw) FROM ar_invoices r JOIN customers c USING (entity_code, customer_id) JOIN entities e USING (entity_code) WHERE coalesce(c.country, '') IN ('', e.country) AND r.revenue_date >= '2026-01-01'", /국내 고객/],
  ['해외 카드 사용 건수', "SELECT count(*) FROM card_transactions t JOIN entities e USING (entity_code) WHERE t.approval_status <> '취소' AND t.amount_krw > 0 AND t.country <> '' AND t.country <> e.country AND t.used_at >= '2026-01-01'", /해외 카드 사용은/],
  // 건수가 아니라 그런 사람과 곳
  ['연장근로 50시간 초과한 직원 몇 명', "SELECT count(DISTINCT entity_code || emp_id) FROM payroll WHERE overtime_hours > 50 AND month >= '2026-01'", /50시간 넘는 달이 있는 직원 수/],
  ['올해 거래한 거래처 수', "SELECT count(*) FROM (SELECT entity_code, vendor_id FROM purchase_orders WHERE po_date >= '2026-01-01' UNION SELECT entity_code, vendor_id FROM ap_invoices WHERE posting_date >= '2026-01-01' UNION SELECT entity_code, vendor_id FROM payments WHERE paid_at >= '2026-01-01')", /발주와 송장, 지급 가운데 한 건이라도/],
  ['카드 쓴 직원은 몇 명이야?', `SELECT count(DISTINCT entity_code || emp_id) FROM card_transactions WHERE ${CARD_OK}`, /카드 사용이 있는 직원 수/],
  // 직원과 직급
  ['인사팀 직원 명단', "SELECT count(*) FROM employees u JOIN departments d USING (entity_code, dept_code) WHERE d.dept_name = '인사팀' AND u.status <> '퇴직'", /인사팀 직원은 모두/],
  ['사원 급여', "SELECT sum(p.gross_pay_krw) FROM payroll p JOIN employees u USING (entity_code, emp_id) WHERE u.position = '사원' AND p.month >= '2026-01'", /사원은 직급으로 읽었습니다/],
  // 순위
  ['누가 전표를 가장 많이 입력했어?', "SELECT u.emp_name FROM journal_entries j JOIN employees u ON u.entity_code = j.entity_code AND u.emp_id = j.created_by WHERE j.entry_at >= '2026-01-01' GROUP BY j.entity_code, j.created_by ORDER BY count(*) DESC LIMIT 1", /건으로 가장 많습니다/],
  ['가장 오래 연체된 미수금', "SELECT count(*) FROM ar_invoices WHERE status <> '완납' AND due_date < '2026-12-24'", /가장 오래된 것은 회수 기일이/],
  ['병가를 가장 많이 쓴 부서', "SELECT d.dept_name FROM leaves l JOIN employees u USING (entity_code, emp_id) JOIN departments d ON d.entity_code = u.entity_code AND d.dept_code = u.dept_code WHERE l.leave_type = '병가' AND l.start_date >= '2026-01-01' GROUP BY d.entity_code, d.dept_code ORDER BY count(*) DESC LIMIT 1", /병가 휴가 건수/],
  ['광고비를 가장 많이 쓴 법인', "SELECT count(DISTINCT entity_code) FROM journal_entries WHERE account_debit IN (SELECT account_code FROM accounts WHERE account_name = '광고선전비') AND posting_date >= '2026-01-01'", /광고선전비 계정 전표 금액을 법인별로/],
  // 확인할 거래와 새 알림
  ['확인할 카드 사용 건수', "SELECT count(DISTINCT a.entity_code || a.ref_id) FROM risk_alerts a JOIN card_transactions t ON t.entity_code = a.entity_code AND t.txn_id = a.ref_id WHERE a.ref_type = 'card_transactions' AND a.status <> '종결' AND t.approval_status <> '취소' AND t.amount_krw > 0", /알림이 아직 끝나지 않은 것만/],
  ['기준에 걸린 지급 건수', "SELECT count(DISTINCT entity_code || ref_id) FROM risk_alerts WHERE ref_type = 'payments' AND status <> '종결'", /알림이 아직 끝나지 않은 것만/],
  ['지난달 새 알림 건수', "SELECT count(*) FROM risk_alerts WHERE detected_at LIKE '2026-11%'", /알림을 찾은 날 기준/],
  // 빗금 날짜, 달의 앞과 가운데와 끝, 며칠 앞, '부터'
  ['11/1~11/15 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2026-11-01' AND '2026-11-15'", /11월 1일부터 2026년 11월 15일까지/],
  ['11/1~15 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2026-11-01' AND '2026-11-15'", /11월 15일까지/],
  ['2026/11 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2026-11-01' AND '2026-11-30'", /2026년 11월의/],
  ['3/4분기 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2026-07-01' AND '2026-09-30'", /2026년 3분기/],
  ['12월 초 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2026-12-01' AND '2026-12-10'", /12월 초\(2026년 12월 1일부터 12월 10일까지\)/],
  ['11월 중순 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2026-11-11' AND '2026-11-20'", /11월 11일부터 11월 20일까지/],
  ['11월 하순 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2026-11-21' AND '2026-11-30'", /11월 21일부터 11월 30일까지/],
  ['3개월 전 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2026-09-01' AND '2026-09-30'", /2026년 9월의/],
  ['3일 전 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2026-12-21' AND '2026-12-21'", /12월 21일의/],
  ['3주 전 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2026-11-30' AND '2026-12-06'", /3주 전\(/],
  ['지난주부터 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2026-12-14' AND '2026-12-24'", /지난주부터 오늘까지/],
  ['작년 11월부터 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2025-11-01' AND '2026-12-24'", /2025년 11월부터 오늘까지/],
  ['지난달부터 이번 달까지 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2026-11-01' AND '2026-12-24'", /지난달부터 이번 달까지/],
  ['1분기부터 3분기까지 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2026-01-01' AND '2026-09-30'", /1분기부터 2026년 3분기까지/],
  ['2026년 11월 3일부터 2026년 11월 20일까지 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2026-11-03' AND '2026-11-20'", /11월 3일부터 2026년 11월 20일까지/],
  // 흔한 업무 말
  ['미출하 수주 건수', "SELECT count(*) FROM sales_orders WHERE status = '접수'", /아직 출하하지 않은 수주/],
  ['미출하 수주', "SELECT count(*) FROM sales_orders WHERE status = '접수'", /아직 출하하지 않은 수주는 모두/],
  ['진행 중인 클레임 건수', "SELECT count(*) FROM quality_claims WHERE status IN ('접수', '조사중')", /처리하고 있는 클레임/],
  ['올해 출장 일수', "SELECT sum(julianday(end_date) - julianday(start_date) + 1) FROM business_trips WHERE start_date BETWEEN '2026-01-01' AND '2026-12-24'", /시작일 기준/],
  ['평균 근속 연수', "SELECT avg((julianday('2026-12-24') - julianday(hire_date)) / 365.25) FROM employees WHERE status <> '퇴직'", /근속 연수는 [\d.]+년/],
  ['지난달 알림 처리율', "SELECT 100.0 * sum(status = '종결') / count(*) FROM risk_alerts WHERE event_date LIKE '2026-11%'", /처리를 끝낸 알림은 \d+건/],
  ['직원이 가장 많은 법인', "SELECT count(DISTINCT entity_code) FROM employees WHERE status <> '퇴직'", /직원 수를 법인별로 보면 전자가 \d+명으로 가장 많습니다/],
  ['연체 일수가 가장 긴 미수금', "SELECT count(*) FROM ar_invoices WHERE status <> '완납' AND due_date < '2026-12-24'", /가장 오래된 것은 회수 기일이/],
  ['연체 일수가 30일 넘는 미수금', "SELECT count(*) FROM ar_invoices WHERE status <> '완납' AND due_date < date('2026-12-24', '-30 days')", /30일 넘게 지난/],
  ['근속 연수 10년 이상 직원 수', "SELECT count(*) FROM employees WHERE status <> '퇴직' AND hire_date <= '2016-12-24'", /10년 이상/],
];
for (const [q, text, said] of HEARD) test(`알아듣는다: ${q}`, async () => {
  const { turn } = await ask(q);
  assert.ok(turn.data, turn.answer);
  const [rows, want] = [turn.data.result.rows, round(one(text))];
  const list = turn.data.result.columns.some((c) => /_id$|_no$|emp_name/.test(c)) || /법인$/.test(q);
  if (!list) assert.equal(round(rows[0][0]), want, `${turn.answer}\n${turn.sql}`);
  else assert.ok(rows.length === want || new RegExp(`(?<![\\d,])${Number(want).toLocaleString('en-US')}(?:건|명|곳|개)`).test(turn.answer), `${rows.length} ${want}\n${turn.answer}\n${turn.sql}`);
  assert.match(turn.answer, said);
  assert.doesNotMatch(turn.answer, /→|·|—|!|undefined|null|NaN|\{|\[/, turn.answer);
});

test('재직과 휴직은 지금 상태만 적혀 있어 지난 때의 수에 걸지 않고, 퇴사자는 지금 다니는 직원에서 찾지 않는다', async () => {
  const [all, working] = [(await ask('월별 직원 수')).turn, (await ask('월별 재직 중인 직원 수')).turn];
  assert.deepEqual(working.data!.result.rows, all.data!.result.rows, working.answer);
  assert.match(working.answer, /그때 휴직 중이던 사람까지 센 수입니다/);
  for (const [q, said] of [['월별 휴직 직원 수', /^휴직은 지금 상태만 적혀 있어/], ['지난달 휴직 직원 수', /^휴직은 지금 상태만 적혀 있어/], ['퇴직자 평균 근속 연수', /^평균 근속 연수는 퇴직을 빼고 셈하는 값이라/]] as const) {
    const { turn } = await ask(q);
    assert.equal(turn.data ?? null, null, q);
    assert.match(turn.answer, said, q);
  }
  // 나누어 보아도, 이어서 물어도 퇴사한 날로 센다
  const by = (await ask('분기별 퇴사한 인원')).turn;
  assert.deepEqual(by.data!.result.rows.map((r) => r[1]), sql("SELECT count(*) FROM employees WHERE status = '퇴직' GROUP BY substr(resign_date, 1, 4), (substr(resign_date, 6, 2) + 2) / 3 ORDER BY min(resign_date)").map((r) => r[0]));
  const left = await ask('올해 퇴사자 수');
  const joined = await ask('입사한 인원은', left.id);
  const again = await ask('퇴사한 인원은', joined.id);
  const count = (column: string): unknown => one(`SELECT count(*) FROM employees WHERE ${column} BETWEEN '2026-01-01' AND '2026-12-24'`);
  assert.deepEqual([left, joined, again].map((x) => x.turn.data!.result.rows[0][0]), [count('resign_date'), count('hire_date'), count('resign_date')]);
  // 계정을 앞에 두든 뒤에 두든 같은 지표로 찾는다
  const live = (await ask('퇴직했는데 계정이 살아 있는 사람')).turn.data!.result.rows;
  assert.ok(live.length > 0);
  for (const q of ['퇴사한 직원의 살아 있는 계정', '퇴사한 분의 아직 막지 않은 계정']) assert.deepEqual((await ask(q)).turn.data?.result.rows, live, q);
});

test("'많이 산, 많이 판, 자주 간'은 금액이나 횟수가 큰 순서를 묻는 말이다", async () => {
  for (const [q, name, text, said] of [
    ['제일 많이 거래한 업체 3곳', '매입액', "SELECT sum(amount_krw) v FROM ap_invoices WHERE status <> '취소' AND posting_date >= '2026-01-01' GROUP BY entity_code, vendor_id ORDER BY v DESC LIMIT 3", /매입액을 거래처별로 보면/],
    ['가장 많이 팔린 제품 5개', '매출', "SELECT sum(r.amount_krw) v FROM ar_invoices r LEFT JOIN sales_orders o USING (entity_code, so_no) WHERE r.revenue_date >= '2026-01-01' GROUP BY r.entity_code, o.item_code ORDER BY v DESC LIMIT 5", /매출을 품목별로 보면/],
    ['제일 많이 사준 고객 상위 5곳', '매출', "SELECT sum(amount_krw) v FROM ar_invoices WHERE revenue_date >= '2026-01-01' GROUP BY entity_code, customer_id ORDER BY v DESC LIMIT 5", /매출을 고객별로 보면/],
    ['가장 자주 간 출장지 5곳', '출장 건수', "SELECT count(*) v FROM business_trips WHERE start_date >= '2026-01-01' AND start_date <= '2026-12-24' GROUP BY city ORDER BY v DESC LIMIT 5", /출장 건수를 도시별로 보면/],
    ['가장 많이 간 식당 3곳', '카드 사용 건수', "SELECT count(*) v FROM card_transactions WHERE merchant_category = '일반음식점' AND approval_status <> '취소' AND amount_krw > 0 AND used_at >= '2026-01-01' GROUP BY merchant_name ORDER BY v DESC LIMIT 3", /식당 카드 사용 건수를 가맹점별로 보면/],
  ] as const) {
    const { turn } = await ask(q);
    assert.ok(turn.data, `${q} ${turn.answer}`);
    assert.deepEqual(column(turn, name).flat().map(round), sql(text).map((r) => round(r[0])), `${q}\n${turn.sql}`);
    assert.match(turn.answer, said);
  }
  // 견줄 값이 없는 말은 다른 값으로 어림하지 않는다
  for (const q of ['가장 큰 거래처에 지급한 사람 누구야', '회식비 많이 쓴 부서']) assert.equal((await ask(q)).turn.data ?? null, null, q);
});

test("'매출이 제일 많은 달, 언제 제일 많이 썼어'는 때로 나누어 견주고, '많이 쓴 곳'은 가맹점을 견준다", async () => {
  const SALES = "SELECT sum(amount_krw) v FROM ar_invoices WHERE revenue_date BETWEEN '2026-01-01' AND '2026-12-24' GROUP BY substr(revenue_date, 1, 7) ORDER BY v DESC LIMIT 1";
  const CARD = `FROM card_transactions WHERE ${CARD_OK}`;
  for (const [q, name, text] of [
    ['매출이 제일 많은 달', '매출', SALES], ['매출이 최고였던 달', '매출', SALES], ['몇 월에 매출이 가장 많았어', '매출', SALES], ['언제 매출이 제일 많았어', '매출', SALES],
    ['법인카드 제일 많이 쓴 날', '카드 사용액', `SELECT sum(amount_krw) v ${CARD} GROUP BY substr(used_at, 1, 10) ORDER BY v DESC LIMIT 1`],
    ['법인카드 제일 많이 쓴 달은 언제야', '카드 사용액', `SELECT sum(amount_krw) v ${CARD} GROUP BY substr(used_at, 1, 7) ORDER BY v DESC LIMIT 1`],
    ['법인카드를 가장 많이 쓴 시간대는 언제야', '카드 사용액', `SELECT sum(amount_krw) v ${CARD} GROUP BY substr(used_at, 12, 2) ORDER BY v DESC LIMIT 1`],
    ['카드 가장 많이 쓴 곳', '카드 사용액', `SELECT sum(amount_krw) v ${CARD} GROUP BY merchant_name ORDER BY v DESC LIMIT 1`],
    ['카드 가장 자주 쓴 곳', '카드 사용 건수', `SELECT count(*) v ${CARD} GROUP BY merchant_name ORDER BY v DESC LIMIT 1`],
  ] as const) {
    const { turn } = await ask(q);
    assert.ok(turn.data, `${q} ${turn.answer}`);
    assert.equal(Math.max(...column(turn, name).flat().map(Number)), one(text), `${q}\n${turn.sql}`);
  }
});

test("'비용'은 비용 계정으로 적은 전표이고, 가장 많은 비용은 계정끼리 견준다", async () => {
  const COST = "FROM journal_entries j JOIN accounts a ON a.account_code = j.account_debit WHERE a.account_type = '비용' AND j.posting_date BETWEEN '2026-01-01' AND '2026-12-24'";
  const all = (await ask('올해 비용 얼마')).turn;
  assert.equal(all.data!.result.rows[0][0], one(`SELECT sum(j.amount_krw) ${COST}`));
  assert.match(all.answer, /비용은 비용 계정으로 적은 전표를 더한 값이고, 매출원가와 급여도 들어 있습니다/);
  for (const q of ['비용 상위 5개', '가장 많이 나간 비용이 뭐야', '비용 항목별 금액']) {
    const { turn } = await ask(q);
    assert.deepEqual(column(turn, '비용').flat().slice(0, 5), sql(`SELECT sum(j.amount_krw) v ${COST} GROUP BY a.account_name ORDER BY v DESC LIMIT 5`).flat(), q);
  }
  assert.match((await ask('어떤 비용이 제일 많이 늘었어')).turn.answer, /비용을 계정별로 앞선 기간과 비교했습니다/);
  // 부서로 나눈 전표와 지급은 작성한 사람의 부서라 그렇게 적는다
  assert.match((await ask('비용 많이 쓴 부서')).turn.answer, /부서는 전표를 작성한 사람의 부서라 돈을 쓴 부서와 다를 수 있습니다/);
  assert.match((await ask('부서별 지급액')).turn.answer, /부서는 지급을 작성한 사람의 부서라 돈을 쓴 부서와 다를 수 있습니다/);
  assert.doesNotMatch((await ask('부서별 카드 사용액')).turn.answer, /부서는/);
});

test('금액이 큰 알림을 물으면 비율 지표의 총액이 아니라 거래가 앞에 온다', async () => {
  const best = sql("SELECT title, amount_krw FROM risk_alerts WHERE ref_type <> 'kri' AND event_date >= '2026-01-01' ORDER BY amount_krw DESC LIMIT 10");
  const { turn } = await ask('금액 큰 이상거래 10개');
  assert.deepEqual(column(turn, 'amount_krw').flat(), best.map((r) => r[1]));
  assert.ok(turn.answer.includes(`금액이 가장 큰 것은 '${best[0][0]}'`), turn.answer);
  assert.match(turn.answer, /비율 지표는 금액이 매출이나 부채의 총액이라 뒤에 두었습니다/);
  const who = (await ask('가장 큰 이상거래 누가 담당해')).turn;
  assert.equal(column(who, '담당자').flat()[0], app.sys.get<{ n: string }>('SELECT name AS n FROM users WHERE id = :id', { id: one(`SELECT assignee_id FROM risk_alerts WHERE title = '${String(best[0][0]).replaceAll("'", "''")}'`) as string })?.n);
  assert.match(who.answer, /이 건의 담당자는 .+입니다/);
});

test('카드의 국가별은 쓴 나라이고, 법인의 나라로 나눈 답은 그렇다고 적는다', async () => {
  const { turn, id } = await ask('카드 국가별 사용액');
  assert.deepEqual(column(turn, '카드 사용액').flat(), sql(`SELECT sum(amount_krw) FROM card_transactions WHERE ${CARD_OK} GROUP BY country ORDER BY 1 DESC`).map((r) => r[0]));
  assert.equal(column(turn, '쓴 나라').flat()[0], '대한민국');
  // 나라로 나눈 답에 이어 물으면 법인이 아니라 나라다
  const next = (await ask('베트남은?', id)).turn;
  assert.equal(next.data!.result.rows[0][0], one(`SELECT sum(amount_krw) FROM card_transactions WHERE country = 'VN' AND ${CARD_OK}`));
  assert.match((await ask('국가별 매출')).turn.answer, /국가는 법인이 있는 나라로 나누었습니다/);
});

test('입사자와 퇴사자를 바꾸어 이어 물으면 앞의 조건을 남기지 않는다', async () => {
  const { id } = await ask('올해 퇴직자 몇 명');
  assert.equal((await ask('입사자는?', id)).turn.data!.result.rows[0][0], one("SELECT count(*) FROM employees WHERE hire_date BETWEEN '2026-01-01' AND '2026-12-24'"));
});

test('새로 배운 말도 답의 숫자를 바꾸면 흘려듣지 않는다', async () => {
  const no = ['취소된 송장 건수', '퇴직자랑 입사자 수 비교', '일본 매출', '신입사원 카드 사용액', '적자 전환한 법인', '평일 매출', '지난주 금요일까지 지급액', '12월 15일까지 지급액', '9시 이후 로그인 기록', '부장급 이상이 승인한 발주', '오전 발주 건수', '지난달에 휴가 중인 직원 수', '발주작성이랑 발주승인 둘 다 가진 계정', '이력서 많은 직원', '많은 거래처 내역',
    '취소된 전표 건수', '취소된 매출', '취소된 발주 없이 들어온 송장', '영업사원 카드 사용액', '순매출액', '순부채', '판매 단가', '카드 한도', '개인 카드 사용액', '할인 금액', '확인할 영업이익', '사고가 가장 많은 부서', '지급액이 가장 많은 품목', '위험 알림이 많은 창고', '매출은 몇 명이야?', '평균 주말 카드 사용액과 평일 카드 사용액', '광고비를 가장 많이 쓴 부서',
    '만기 3개월 전 계약', '퇴사 1개월 전 발주', '2개월 전보다 매출이 늘었어?', '매출의 1/3', '12월 말 매출', '전체 매출 대비 전자 매출 비율', '직원이 50명 넘는 법인', '알림 조치율'];
  for (const q of no) {
    const { turn } = await ask(q);
    assert.equal(turn.data, null, `${q}: ${turn.answer}`);
    assert.match(turn.answer, /(?:니다|세요)\.$/, turn.answer);
  }
});

test('많은 사람의 명단은 줄을 늘어놓지 않고 사람을 견준다', async () => {
  const { turn } = await ask('카드 많이 쓴 사람 명단');
  assert.equal(column(turn, '카드 사용액').flat()[0], one(`SELECT sum(amount_krw) FROM card_transactions WHERE ${CARD_OK} GROUP BY entity_code, emp_id ORDER BY 1 DESC LIMIT 1`));
});

test('말일까지는 하루가 아니라 그날까지다', async () => {
  const { turn } = await ask('이번 달 말일까지 만기인 송장 몇 건');
  assert.equal(turn.data!.result.rows[0][0], one("SELECT count(*) FROM ap_invoices WHERE status <> '지급완료' AND due_date BETWEEN '2026-12-24' AND '2026-12-31'"));
  assert.equal((await ask('지난달 말일 입금액')).turn.data!.result.rows[0][0], one("SELECT sum(amount_krw) FROM bank_transactions WHERE direction = '입금' AND txn_at LIKE '2026-11-30%'"));
});

test('막힌 말은 물은 사람이 적은 낱말로 알리고, 권하는 질문은 같은 자료에서 고른다', async () => {
  const { turn: hr } = await ask('퇴사자 뾰족한 거');
  assert.match(hr.answer, /'뾰족한'/);
  assert.match((await ask('케미컬사 매출')).turn.answer, /'케미컬사'/);
  assert.ok(hr.options!.every((q) => /퇴직|입사|직원/.test(q)), hr.options!.join(', '));
  const { turn: bank } = await ask('지난주 은행 입금 뚱뚱하게');
  assert.ok(bank.options!.every((q) => /입금|입출금/.test(q)), bank.options!.join(', '));
  assert.ok(!(await ask('직원 수')).turn.followups.some((q) => /직원별 직원 수/.test(q)));
  const { turn } = await ask('은행별 출금액 지난달');
  assert.deepEqual(column(turn, '이체 출금액').flat(), sql("SELECT sum(amount_krw) FROM bank_transactions WHERE direction = '출금' AND txn_at LIKE '2026-11%' GROUP BY bank_name ORDER BY 1 DESC").map((r) => r[0]));
});

// 반드시 맞아야 하는 질문. 답의 숫자를 여기 따로 쓴 SQL과 맞춰 본다(서비스 함수나 지표의 SQL을 다시 부르지 않는다).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import type { AskTurn } from '../src/core/api/contract.ts';
import { josa, pct, won } from '../src/core/format.ts';
import { stopwatch } from './helpers/clock.ts';

const app = await demoApp();
after(() => app.close());

const CARD = "CASE WHEN approval_status = '취소' THEN min(amount_krw, 0) ELSE amount_krw END";
const USED = "approval_status = '승인' AND amount_krw > 0";
const YEAR = "BETWEEN '2026-01-01' AND '2026-12-24'";
const OVER = "julianday('2026-12-24') - julianday(due_date)";

/** 지난달 매입액이 가장 큰 거래처 */
const VENDOR = (): string => app.mart.get<{ n: string }>("SELECT v.vendor_name AS n FROM ap_invoices i JOIN vendors v USING (entity_code, vendor_id) WHERE i.posting_date LIKE '2026-11-%' GROUP BY v.entity_code, v.vendor_id ORDER BY sum(i.amount_krw) DESC LIMIT 1")!.n;

/** [질문, 볼 열들, 같은 값을 내야 하는 SQL, 줄 순서도 같아야 하는지, 답에 있어야 할 말(가상 자료가 바뀌면 달라지는 숫자는 SQL 결과로 만든다)] */
type Case = [string, string[], string, ('순서' | '집합')?, (RegExp | ((rows: unknown[][]) => string))?];
const CASES: Case[] = [
  ['지난달 거래처별 매입 상위 10곳', ['매입액', '건수'], "SELECT SUM(amount_krw), COUNT(*) FROM ap_invoices WHERE posting_date LIKE '2026-11-%' GROUP BY entity_code, vendor_id ORDER BY 1 DESC LIMIT 10", '순서', (r) => `${josa(VENDOR(), '이', '가')} ${won(Number(r[0][0]))}`],
  ['올해 월별 지급액 추이', ['월', '지급액'], `SELECT substr(paid_at, 1, 7), SUM(amount_krw) FROM payments WHERE paid_at >= '2026-01-01' GROUP BY 1 ORDER BY 1`, '순서', /12월은 아직 끝나지 않아/],
  ['베트남 법인에서 최근 한 달 동안 1억 원 넘게 나간 지급', ['payment_id'], "SELECT payment_id FROM payments WHERE entity_code = 'VN11' AND date(paid_at) BETWEEN '2026-11-25' AND '2026-12-24' AND amount_krw > 100000000", '집합', /전자 베트남.*15건/],
  ['계좌를 바꾼 지 30일 안에 지급한 건', ['payment_id'], "SELECT p.payment_id FROM payments p JOIN vendor_changes c ON c.entity_code = p.entity_code AND c.vendor_id = p.vendor_id WHERE c.field = '계좌번호' AND p.payee_account = c.new_value AND p.paid_at >= c.changed_at AND julianday(date(p.paid_at)) - julianday(date(c.changed_at)) <= 30 AND p.amount_krw >= 10000000 GROUP BY p.entity_code, p.payment_id", '집합', (r) => `확인이 필요한 건은 ${r.length}건`],
  ['등록한 사람이 직접 승인한 지급', ['payment_id'], 'SELECT payment_id FROM payments WHERE created_by = approved_by AND amount_krw >= 1000000', '집합'],
  ['전자와 케미칼의 분기별 매입액 비교', ['매입액'], `SELECT SUM(amount_krw) FROM ap_invoices WHERE entity_code IN ('KR10', 'KR20') AND posting_date ${YEAR} GROUP BY (substr(posting_date, 6, 2) + 2) / 3, entity_code`, '집합', /전자, 케미칼/],
  // 앞으로 끝나는 것은 마지막 분기가 잘리지 않아야 앞선 분기와 견줄 수 있다
  ['분기별로 끝나는 계약 금액', ['분기', '계약 금액'], "SELECT substr(end_date, 1, 4) || '년 ' || ((substr(end_date, 6, 2) + 2) / 3) || '분기', SUM(amount_krw) FROM contracts WHERE status <> '해지' AND end_date BETWEEN '2026-12-01' AND '2027-12-31' GROUP BY 1 ORDER BY 1", '순서', /앞으로 5개 분기/],
  ['발주 없이 들어온 송장', ['invoice_id'], "SELECT invoice_id FROM ap_invoices WHERE coalesce(po_no, '') = '' AND amount_krw >= 5000000", '집합'],
  ['지급 기한이 지난 미지급 송장', ['invoice_id'], "SELECT invoice_id FROM ap_invoices WHERE status IN ('미지급', '보류') AND due_date < '2026-12-24'", '집합', () => won(app.mart.get<{ s: number }>("SELECT sum(amount_krw) AS s FROM ap_invoices WHERE status IN ('미지급', '보류') AND due_date < '2026-12-24'")!.s)],
  ['수의계약 비중이 높은 법인은?', ['수의계약 비중'], `SELECT 100.0 * SUM(amount_krw * (contract_method = '수의계약')) / SUM(amount_krw) FROM purchase_orders WHERE po_date ${YEAR} AND status <> '취소' GROUP BY entity_code ORDER BY 1 DESC`, '순서', (r) => `건설이 ${pct(Number(r[0][0]))}`],
  ['신규 거래처 중 매입액이 가장 큰 곳', ['거래처', '매입액'], `SELECT v.vendor_name, SUM(i.amount_krw) FROM ap_invoices i, vendors v WHERE v.entity_code = i.entity_code AND v.vendor_id = i.vendor_id AND v.created_date >= date('2026-12-24', '-180 days') AND i.posting_date ${YEAR} GROUP BY v.entity_code, v.vendor_id ORDER BY 2 DESC LIMIT 1`, '순서'],
  ['지난 분기 법인별 매출', ['매출', '건수'], "SELECT SUM(amount_krw), COUNT(*) FROM ar_invoices WHERE revenue_date BETWEEN '2026-07-01' AND '2026-09-30' GROUP BY entity_code ORDER BY 1 DESC", '순서', /지난 분기\(2026년 7월 1일부터 9월 30일까지\)/],
  ['90일 넘게 연체된 채권 합계', ['미수금'], `SELECT SUM(amount_krw - collected_krw) FROM ar_invoices WHERE status <> '완납' AND ${OVER} > 90`, '순서', (r) => won(Number(r[0][0]))],
  ['고객별 미수금 상위 10', ['미수금'], "SELECT SUM(amount_krw - collected_krw) FROM ar_invoices WHERE status <> '완납' GROUP BY entity_code, customer_id ORDER BY 1 DESC LIMIT 10", '순서'],
  ['반품률이 높은 고객', ['반품률'], `SELECT 100.0 * (SELECT SUM(r.amount_krw) FROM sales_returns r JOIN ar_invoices b USING (entity_code, ar_id) WHERE r.entity_code = a.entity_code AND b.customer_id = a.customer_id AND b.revenue_date ${YEAR}) / SUM(a.amount_krw) AS v FROM ar_invoices a WHERE a.revenue_date ${YEAR} GROUP BY a.entity_code, a.customer_id ORDER BY v DESC LIMIT 10`, '순서', /Copper Basin/],
  ['할인율 15% 넘는 판매', ['so_no'], `SELECT so_no FROM sales_orders WHERE discount_pct > 15 AND status <> '취소' AND so_date ${YEAR}`, '집합'],
  ['이번 달 법인카드 사용액 상위 10명', ['직원', '카드 사용액'], `SELECT e.emp_name, SUM(${CARD.replaceAll('amount_krw', 't.amount_krw')}) FROM card_transactions t JOIN employees e USING (entity_code, emp_id) WHERE used_at >= '2026-12-01' GROUP BY entity_code, emp_id ORDER BY 2 DESC LIMIT 10`, '순서', /함정담/],
  ['심야에 쓴 법인카드 내역', ['txn_id'], `SELECT txn_id FROM card_transactions WHERE ${USED} AND used_at >= '2026-01-01' AND (CAST(substr(used_at, 12, 2) AS INTEGER) >= 23 OR CAST(substr(used_at, 12, 2) AS INTEGER) < 6)`, '집합'],
  ['업종별 카드 사용액 비중', ['업종', '비중'], `SELECT merchant_category, 100.0 * SUM(${CARD}) / (SELECT SUM(${CARD}) FROM card_transactions WHERE used_at >= '2026-01-01') FROM card_transactions WHERE used_at >= '2026-01-01' GROUP BY 1 ORDER BY 2 DESC`, '순서', (r) => `${josa(String(r[0][0]), '이', '가')} ${pct(Number(r[0][1]))}`],
  ['주말 카드 사용을 부서별로', ['카드 사용액'], `SELECT SUM(${CARD.replaceAll('amount_krw', 't.amount_krw')}) FROM card_transactions t JOIN employees e USING (entity_code, emp_id) WHERE used_at >= '2026-01-01' AND strftime('%w', used_at) IN ('0', '6') GROUP BY entity_code, e.dept_code ORDER BY 1 DESC`, '순서'],
  ['리테일 유흥주점 결제 내역', ['txn_id'], `SELECT txn_id FROM card_transactions WHERE entity_code = 'KR40' AND merchant_category = '유흥주점' AND ${USED} AND used_at >= '2026-01-01'`, '집합'],
  ['1인당 접대비가 5만 원 넘는 건', ['txn_id'], `SELECT txn_id FROM card_transactions WHERE purpose = '접대비' AND ${USED} AND used_at >= '2026-01-01' AND amount_krw / max(1.0, coalesce(attendees, 1)) > 50000`, '집합', /1인당 접대비가 5만 원 넘는/],
  ['영수증이 없는 카드 사용은 몇 건?', ['카드 사용 건수'], `SELECT COUNT(*) FROM card_transactions WHERE receipt_attached = 0 AND ${USED} AND used_at >= '2026-01-01'`, '순서', (r) => `모두 ${r[0][0]}건`],
  ['지난달 수기 전표 중 금액이 큰 순서로 20건', ['amount_krw'], "SELECT amount_krw FROM journal_entries WHERE source = '수기' AND posting_date LIKE '2026-11-%' ORDER BY 1 DESC LIMIT 20", '순서', /큰 것부터 20건/],
  ['법인별 영업이익률', ['영업이익률'], "SELECT 100.0 * SUM(operating_profit_krw) / SUM(revenue_krw) FROM monthly_financials WHERE month BETWEEN '2026-01' AND '2026-12' GROUP BY entity_code ORDER BY 1 DESC", '순서', /2026년 11월까지 마감/],
  ['인도네시아 월별 판매관리비', ['월', '판매관리비'], "SELECT month, sga_krw FROM monthly_financials WHERE entity_code = 'ID61' AND month >= '2026-01' ORDER BY 1", '순서'],
  ['장기 체화 재고 금액을 법인별로', ['관련 금액', '건수'], "SELECT SUM(value_krw), COUNT(*) FROM inventory_balances b WHERE month = (SELECT max(month) FROM inventory_balances WHERE entity_code = b.entity_code) AND value_krw >= 10000000 AND julianday('2026-12-24') - julianday(last_movement_date) > 180 GROUP BY entity_code ORDER BY 1 DESC", '순서', /180일 넘게/],
  ['베트남 불량률 추이', ['월', '불량률'], "SELECT substr(prod_date, 1, 7), 100.0 * SUM(defect_qty) / SUM(good_qty + defect_qty) FROM production_orders WHERE entity_code = 'VN11' AND prod_date >= '2026-01-01' GROUP BY 1 ORDER BY 1", '순서', (r) => { const top = r.reduce((a, b) => (Number(b[1]) > Number(a[1]) ? b : a)); return `${String(top[0]).slice(0, 4)}년 ${Number(String(top[0]).slice(5))}월로 ${pct(Number(top[1]))}`; }],
  ['폐기 금액이 큰 품목', ['품목', '폐기액'], `SELECT i.item_name, 0 - SUM(a.value_krw) FROM inventory_adjustments a JOIN items i USING (entity_code, item_code) WHERE a.reason = '폐기' AND a.adj_date ${YEAR} GROUP BY entity_code, item_code ORDER BY 2 DESC LIMIT 10`, '순서', (r) => String(r[0][0])],
  ['퇴직했는데 계정이 살아 있는 사람', ['계정'], "SELECT account_id FROM user_accounts JOIN employees e USING (entity_code, emp_id) WHERE user_accounts.status = '활성' AND julianday('2026-12-24') - julianday(e.resign_date) >= 1", '집합'],
  ['연장근로가 많은 부서', ['연장근로 시간'], "SELECT SUM(p.overtime_hours) FROM payroll p JOIN employees e USING (entity_code, emp_id) WHERE p.month >= '2026-01' GROUP BY entity_code, e.dept_code ORDER BY 1 DESC LIMIT 10", '순서', (r) => `${Math.round(Number(r[0][0])).toLocaleString('ko-KR')}시간`],
  ['로그인 실패가 많은 계정', ['로그인 실패 건수'], "SELECT COUNT(*) FROM access_logs WHERE action = '로그인실패' AND accessed_at >= '2026-01-01' GROUP BY entity_code, account_id ORDER BY 1 DESC LIMIT 10", '순서', (r) => `${r[0][0]}건`],
  ['사고 건수를 법인별로', ['사고 건수'], "SELECT COUNT(*) FROM safety_incidents WHERE occurred_at >= '2026-01-01' GROUP BY entity_code ORDER BY 1 DESC", '순서', (r) => `건설이 ${r[0][0]}건`],
  ['기한이 지난 안전 점검', ['inspection_id'], "SELECT inspection_id FROM safety_inspections WHERE done_date IS NULL AND planned_date < '2026-12-24'", '집합'],
  ['지금 열려 있는 위험 알림은 몇 건이야?', ['알림 건수'], "SELECT COUNT(*) FROM risk_alerts WHERE status <> '종결' GROUP BY severity ORDER BY severity DESC", '순서', (r) => `모두 ${r.reduce((n, x) => n + Number(x[0]), 0)}건`],
  ['프로세스별 알림 건수', ['알림 건수'], `SELECT COUNT(*) FROM risk_alerts WHERE event_date ${YEAR} GROUP BY process ORDER BY 1 DESC`, '순서'],
  ['가장 위험한 법인은?', ['위험도'], 'SELECT max(score) FROM risk_scores s WHERE score_date = (SELECT max(score_date) FROM risk_scores) GROUP BY entity_code ORDER BY 1 DESC', '순서', (r) => `${josa(app.mart.get<{ n: string }>('SELECT e.short_name AS n FROM risk_scores s JOIN entities e USING (entity_code) WHERE s.score_date = (SELECT max(score_date) FROM risk_scores) ORDER BY s.score DESC')!.n, '이', '가')} ${Math.round(Number(r[0][0]))}점`],
  ['오탐 비율이 높은 지표', ['오탐 비율', '끝낸 알림'], `SELECT 100.0 * SUM(verdict = '오탐') / COUNT(*), COUNT(*) FROM risk_alerts WHERE status = '종결' AND date(closed_at) ${YEAR} GROUP BY indicator_id`, '집합'],
  ['담당자별로 처리 중인 알림', ['알림 건수'], "SELECT COUNT(*) FROM risk_alerts WHERE status IN ('확인중', '소명요청', '소명완료', '조치중') GROUP BY assignee_id ORDER BY 1 DESC", '순서', (r) => `오태경이 ${r[0][0]}건`],
  ['하도급 대금이 60일 넘은 건', ['invoice_id'], `SELECT i.invoice_id FROM ap_invoices i JOIN vendors v USING (entity_code, vendor_id) JOIN entities e USING (entity_code)
     LEFT JOIN (SELECT entity_code, po_no, min(gr_date) AS got FROM goods_receipts GROUP BY 1, 2) g ON g.entity_code = i.entity_code AND g.po_no = i.po_no
     LEFT JOIN (SELECT entity_code, invoice_id, max(date(paid_at)) AS paid, SUM(amount_krw) AS sum FROM payments GROUP BY 1, 2) p ON p.entity_code = i.entity_code AND p.invoice_id = i.invoice_id
     WHERE v.subcontract = 1 AND e.country = 'KR' AND julianday(CASE WHEN i.status = '지급완료' THEN p.paid ELSE '2026-12-24' END) - julianday(coalesce(g.got, i.invoice_date)) > 60`, '집합'],
  ['케미칼 거래처 중 휴폐업한 곳', ['vendor_id'], "SELECT vendor_id FROM vendors WHERE entity_code = 'KR20' AND status IN ('휴업', '폐업')", '집합', /찾지 못했습니다/],
];

const round = (v: unknown): unknown => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v);
const rowsOf = (t: AskTurn, cols: string[]): string[] => {
  const at = cols.map((c) => t.data!.result.columns.indexOf(c));
  assert.ok(at.every((i) => i >= 0), `${t.question}: 열 ${cols.join(', ')}이 없다 (${t.data!.result.columns.join(', ')})`);
  return t.data!.result.rows.map((r) => JSON.stringify(at.map((i) => round(r[i]))));
};

// 처음 묻는 말은 낱말과 이름을 준비하느라 오래 걸린다. 시간은 그 뒤부터 잰다
await app.lines('admin', 'POST', '/api/ask', { question: '이번 달 매출' });
for (const [q, cols, sql, how, text] of CASES) test(q, async () => {
  const t0 = stopwatch();
  const r = await app.lines('admin', 'POST', '/api/ask', { question: q });
  const ms = t0();
  assert.equal(r.status, 200);
  const turn = r.events.at(-1).turn as AskTurn;
  assert.equal(turn.error, null);
  assert.ok(turn.data, turn.answer);
  const truth = app.mart.raw(sql, {}, 5000).rows;
  const want = truth.map((x) => JSON.stringify(x.map(round)));
  const got = rowsOf(turn, cols);
  if (how === '집합') { got.sort(); want.sort(); }
  assert.deepEqual(got, want);
  if (typeof text === 'function') assert.ok(turn.answer.includes(text(truth)), `${turn.answer}\n기대: ${text(truth)}`);
  else if (text) assert.match(turn.answer, text);
  assert.ok(ms < 500, `${q}: ${Math.round(ms)}ms`);
});

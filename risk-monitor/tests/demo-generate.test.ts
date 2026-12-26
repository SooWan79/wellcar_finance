// 데모 자료 생성기 시험. 탐지 엔진을 쓰지 않고, 지표 정의(catalog.ts)와 대표 건 약속(refs.ts)을 보고 이 파일에서 따로 쓴 점검 SQL로
// 심은 건만 걸리는지, 심은 건은 모두 걸리는지 확인한다. 생성기와 탐지 규칙이 같은 실수를 하면 서로 맞아 보이기 때문이다.
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openNodeDb } from '../src/core/db/node.ts';
import type { Db } from '../src/core/db/types.ts';
import { generateDemo } from '../src/core/demo/generate.ts';
import { SCENARIOS } from '../src/core/demo/scenarios.ts';
import { INDICATORS } from '../src/core/detect/catalog.ts';
import { REFS, isState } from '../src/core/detect/refs.ts';
import { SOURCE_TABLES, TABLES } from '../src/core/dict/tables.ts';
import { addDays, addMonths, diffDays, monthEnd } from '../src/core/time.ts';
import { stopwatch } from './helpers/clock.ts';

const DAYS = ['2026-12-24', '2027-01-01', '2027-01-02', '2027-03-01', '2027-07-05', '2028-02-29'];
const TODAY = DAYS[0];

// ───────────── 점검 SQL ─────────────
/** 쉬는 날(주말과 그 나라 공휴일)과 늦은 시간 */
const off = (e: string, d: string) => `(strftime('%w', ${d}) IN ('0', '6') OR EXISTS (SELECT 1 FROM holidays h JOIN entities n ON n.country = h.country WHERE n.entity_code = ${e} AND h.holiday_date = ${d}))`;
const day = (c: string) => `substr(${c}, 1, 10)`;
const hour = (c: string) => `CAST(substr(${c}, 12, 2) AS INTEGER)`;
const po = (where: string) => `SELECT p.entity_code e, p.po_no ref, p.po_date d FROM purchase_orders p JOIN vendors v USING (entity_code, vendor_id) WHERE p.status <> '취소' AND ${where}`;
const card = (where: string, d = day('t.used_at')) => `SELECT t.entity_code e, t.txn_id ref, ${d} d FROM card_transactions t WHERE t.approval_status = '승인' AND ${where}`;
const je = (where: string) => `SELECT j.entity_code e, j.je_no ref, ${day('j.entry_at')} d FROM journal_entries j WHERE j.source = '수기' AND ${where}`;
const paid = (where: string) => `SELECT p.entity_code e, p.payment_id ref, ${day('p.paid_at')} d FROM payments p WHERE ${where}`;
const out = (where: string) => `SELECT b.entity_code e, b.txn_id ref, ${day('b.txn_at')} d FROM bank_transactions b WHERE b.direction = '출금' AND ${where}`;
const own = (table: string, a: string) => `SELECT 1 FROM ${table} x WHERE x.entity_code = b.entity_code AND x.${a} = b.counterparty_account`;

/** 지표마다 걸리는 건: e 법인, ref 대표 건, d 날짜 */
const EXCEPTION: Record<string, string> = {
  'P2P-01': `SELECT DISTINCT q.entity_code e, q.payment_id ref, ${day('q.paid_at')} d FROM payments p JOIN payments q ON q.entity_code = p.entity_code AND q.vendor_id = p.vendor_id AND q.amount = p.amount AND (q.paid_at > p.paid_at OR (q.paid_at = p.paid_at AND q.payment_id > p.payment_id))
    JOIN ap_invoices i ON i.entity_code = p.entity_code AND i.invoice_id = p.invoice_id JOIN ap_invoices k ON k.entity_code = q.entity_code AND k.invoice_id = q.invoice_id
    WHERE k.vendor_invoice_no = i.vendor_invoice_no AND julianday(${day('q.paid_at')}) - julianday(${day('p.paid_at')}) <= 30`,
  'P2P-02': `SELECT entity_code e, invoice_id ref, posting_date d FROM ap_invoices WHERE po_no IS NULL AND amount_krw >= 5000000`,
  // 묶음의 첫 발주만: 앞 7일 안에 같은 사람이 같은 곳에 낸 발주가 없어야 한다
  'P2P-03': `WITH small AS (SELECT p.*, n.approval_limit_krw cap FROM purchase_orders p JOIN entities n USING (entity_code) WHERE p.status <> '취소' AND p.amount_krw < n.approval_limit_krw)
    SELECT a.entity_code e, a.po_no ref, max(b.po_date) d FROM small a JOIN small b ON b.entity_code = a.entity_code AND b.vendor_id = a.vendor_id AND b.requester_id = a.requester_id AND b.po_date BETWEEN a.po_date AND date(a.po_date, '+7 days')
    WHERE NOT EXISTS (SELECT 1 FROM small z WHERE z.entity_code = a.entity_code AND z.vendor_id = a.vendor_id AND z.requester_id = a.requester_id AND z.po_no < a.po_no AND z.po_date BETWEEN date(a.po_date, '-7 days') AND a.po_date)
    GROUP BY a.entity_code, a.po_no HAVING count(*) >= 2 AND sum(b.amount_krw) >= a.cap`,
  'P2P-04': `SELECT p.entity_code e, p.po_no ref, p.po_date d FROM purchase_orders p JOIN entities n USING (entity_code) WHERE p.status <> '취소' AND p.amount_krw >= n.approval_limit_krw * 0.95 AND p.amount_krw < n.approval_limit_krw`,
  'P2P-05': `SELECT i.entity_code e, i.invoice_id ref, i.posting_date d FROM ap_invoices i JOIN purchase_orders p USING (entity_code, po_no)
    LEFT JOIN (SELECT entity_code, po_no, sum(qty) qty FROM goods_receipts GROUP BY 1, 2) g USING (entity_code, po_no) WHERE i.unit_price > p.unit_price * 1.03 OR i.qty > g.qty * 1.02`,
  'P2P-06': paid('p.created_by = p.approved_by AND p.amount_krw >= 1000000'),
  'P2P-07': paid(`p.amount_krw >= 10000000 AND EXISTS (SELECT 1 FROM vendor_changes c WHERE c.entity_code = p.entity_code AND c.vendor_id = p.vendor_id AND c.field = '계좌번호' AND c.new_value = p.payee_account AND c.changed_at <= p.paid_at AND julianday(${day('p.paid_at')}) - julianday(${day('c.changed_at')}) <= 14)`),
  'P2P-08': `SELECT v.entity_code e, v.vendor_id ref, v.created_date d FROM vendors v JOIN employees m ON m.entity_code = v.entity_code AND m.bank_account = v.bank_account`,
  'P2P-09': `SELECT v.entity_code e, v.vendor_id ref, max(p.po_date) d FROM vendors v JOIN purchase_orders p USING (entity_code, vendor_id) WHERE p.status <> '취소' AND p.po_date BETWEEN v.created_date AND date(v.created_date, '+60 days') GROUP BY 1, 2 HAVING sum(p.amount_krw) > 100000000`,
  'P2P-10': paid(`EXISTS (SELECT 1 FROM vendors v WHERE v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id AND v.status <> '정상')`),
  'P2P-11': po(`p.amount_krw >= 5000000 AND p.unit_price > 1.25 * (SELECT avg(q.unit_price) FROM purchase_orders q WHERE q.entity_code = p.entity_code AND q.vendor_id = p.vendor_id AND q.item_code = p.item_code AND q.status <> '취소' AND q.po_date >= date(p.po_date, '-6 months') AND q.po_date < p.po_date)`),
  'P2P-12': `SELECT p.entity_code e, p.payment_id ref, ${day('p.paid_at')} d FROM payments p JOIN ap_invoices i USING (entity_code, invoice_id) LEFT JOIN (SELECT entity_code, po_no, min(gr_date) gr_date FROM goods_receipts GROUP BY 1, 2) g USING (entity_code, po_no)
    WHERE i.po_no IS NOT NULL AND p.amount_krw >= 10000000 AND (g.gr_date IS NULL OR g.gr_date > ${day('p.paid_at')})`,
  'P2P-13': po(`p.amount_krw >= 1000000 AND (EXISTS (SELECT 1 FROM goods_receipts g WHERE g.entity_code = p.entity_code AND g.po_no = p.po_no AND g.gr_date < p.po_date) OR EXISTS (SELECT 1 FROM ap_invoices i WHERE i.entity_code = p.entity_code AND i.po_no = p.po_no AND i.invoice_date < p.po_date))`),
  'P2P-14': po(`p.contract_method = '경쟁입찰' AND p.bid_count <= 1 AND p.amount_krw >= 50000000`),
  'O2C-01': `SELECT c.entity_code e, c.customer_id ref, :today d FROM customers c JOIN ar_invoices a USING (entity_code, customer_id) WHERE a.status <> '완납' GROUP BY 1, 2 HAVING sum(a.amount_krw - a.collected_krw) > max(c.credit_limit_krw)`,
  'O2C-02': `SELECT entity_code e, ar_id ref, due_date d FROM ar_invoices WHERE status <> '완납' AND amount_krw - collected_krw >= 10000000 AND date(due_date, '+90 days') < :today`,
  'O2C-03': `SELECT r.entity_code e, r.return_id ref, r.return_date d FROM sales_returns r JOIN ar_invoices a USING (entity_code, ar_id) WHERE substr(a.revenue_date, 6, 2) IN ('03', '06', '09', '12') AND substr(date(a.revenue_date, '+5 days'), 1, 7) > substr(a.revenue_date, 1, 7) AND r.return_date BETWEEN a.revenue_date AND date(a.revenue_date, '+45 days')`,
  'O2C-04': `SELECT entity_code e, so_no ref, so_date d FROM sales_orders WHERE status <> '취소' AND discount_pct >= 15 AND (approver_id IS NULL OR approver_id = salesperson_id)`,
  'O2C-05': `SELECT entity_code e, ar_id ref, revenue_date d FROM ar_invoices WHERE amount_krw >= 1000000 AND substr(ship_date, 1, 7) > substr(revenue_date, 1, 7)`,
  'O2C-08': `SELECT c.entity_code e, c.customer_id ref, c.created_date d FROM customers c JOIN ar_invoices a USING (entity_code, customer_id) WHERE a.status <> '완납' AND a.revenue_date <= date(c.created_date, '+90 days') GROUP BY 1, 2 HAVING sum(a.amount_krw - a.collected_krw) > 100000000`,
  'R2R-01': je(`j.amount_krw >= 10000000 AND (${off('j.entity_code', day('j.entry_at'))} OR ${hour('j.entry_at')} >= 22 OR ${hour('j.entry_at')} < 6)`),
  'R2R-02': je(`j.amount_krw >= 1000000 AND ${day('j.entry_at')} > date(j.posting_date, 'start of month', '+1 month', '-1 day', '+10 days')`),
  'R2R-03': je('j.amount_krw >= 50000000 AND j.amount_krw % 10000000 = 0'),
  'R2R-04': je('j.amount_krw >= 1000000 AND (j.approved_by IS NULL OR j.approved_by = j.created_by)'),
  'R2R-05': je(`j.amount_krw >= 5000000 AND (${['임시', '차이 조정', '맞춤', '지시', '대표님', '원인불명', '추후 정리'].map((w) => `j.description LIKE '%${w}%'`).join(' OR ')})`),
  'R2R-06': `SELECT j.entity_code e, j.je_no ref, j.posting_date d FROM journal_entries j JOIN accounts a ON a.account_code = j.account_debit WHERE a.account_name = '가지급금' AND j.cleared_date IS NULL AND j.is_reversal = 0 AND j.amount_krw >= 1000000 AND date(j.posting_date, '+60 days') < :today`,
  'R2R-07': `SELECT entity_code e, asset_id ref, disposed_date d FROM fixed_assets WHERE disposed_date IS NOT NULL AND (disposal_price_krw < book_value_krw * 0.5 OR disposed_date < date(acquired_date, '+12 months'))`,
  'INV-01': `SELECT entity_code e, item_code ref, max(last_movement_date) d FROM inventory_balances WHERE month = :last GROUP BY 1, 2 HAVING sum(value_krw) >= 10000000 AND date(max(last_movement_date), '+180 days') < :today`,
  'INV-02': `SELECT entity_code e, adj_id ref, adj_date d FROM inventory_adjustments WHERE abs(value_krw) >= 30000000`,
  'INV-03': `SELECT DISTINCT entity_code e, item_code ref, :last_day d FROM inventory_balances WHERE month = :last AND qty < 0`,
  'TRY-01': out(`b.amount_krw >= 1000000 AND b.counterparty_account IS NOT NULL AND NOT EXISTS (${own('vendors', 'bank_account')}) AND NOT EXISTS (${own('employees', 'bank_account')}) AND NOT EXISTS (${own('vendor_changes', 'old_value')})
    AND b.counterparty_account NOT IN (SELECT DISTINCT account_no FROM bank_transactions)`),
  'TRY-02': out(`b.amount_krw >= 10000000 AND (${off('b.entity_code', day('b.txn_at'))} OR ${hour('b.txn_at')} >= 22 OR ${hour('b.txn_at')} < 6)`),
  'TRY-03': out('b.amount_krw >= 10000000 AND b.initiated_by = b.approved_by'),
  'HRM-01': `SELECT w.entity_code e, w.month || '|' || w.emp_id ref, w.pay_date d FROM payroll w JOIN employees m USING (entity_code, emp_id) WHERE w.month > substr(m.resign_date, 1, 7)`,
  'HRM-02': `SELECT entity_code e, min(first_emp) ref, min(d) d FROM (SELECT entity_code, bank_account, min(emp_id) first_emp, min(pay_date) d FROM payroll GROUP BY entity_code, month, bank_account HAVING count(DISTINCT emp_id) > 1) GROUP BY entity_code, bank_account`,
  'HRM-03': `SELECT entity_code e, month || '|' || emp_id ref, pay_date d FROM payroll WHERE overtime_hours > 52`,
  'CRD-01': card(`t.amount_krw >= 50000 AND t.merchant_category NOT IN ('주유', '주차', '택시와 대중교통', '항공', '숙박', '통신', '소프트웨어') AND ${off('t.entity_code', day('t.used_at'))}`),
  'CRD-02': card(`t.amount_krw >= 50000 AND t.merchant_category NOT IN ('주유', '주차', '택시와 대중교통', '항공', '숙박', '통신', '소프트웨어') AND (${hour('t.used_at')} >= 23 OR ${hour('t.used_at')} < 5)`),
  'CRD-03': card(`t.merchant_category IN ('유흥주점', '노래연습장', '골프장', '사우나와 마사지', '귀금속')`),
  'CRD-04': card(`(SELECT count(*) > 1 AND sum(q.amount_krw) > 300000 FROM card_transactions q WHERE q.entity_code = t.entity_code AND q.card_id = t.card_id AND q.merchant_name = t.merchant_name AND q.approval_status = '승인' AND q.used_at BETWEEN t.used_at AND datetime(t.used_at, '+60 minutes'))
    AND NOT EXISTS (SELECT 1 FROM card_transactions z WHERE z.entity_code = t.entity_code AND z.card_id = t.card_id AND z.merchant_name = t.merchant_name AND z.approval_status = '승인' AND z.used_at < t.used_at AND z.used_at >= datetime(t.used_at, '-60 minutes'))`),
  'CRD-05': `SELECT e, ref, min(d) d FROM (SELECT t.entity_code e, t.card_id, t.txn_id ref, t.used_at d, k.monthly_limit_krw cap, t.amount_krw, sum(t.amount_krw) OVER (PARTITION BY t.entity_code, t.card_id, substr(t.used_at, 1, 7) ORDER BY t.used_at, t.txn_id) total
    FROM card_transactions t JOIN cards k USING (entity_code, card_id) WHERE t.approval_status = '승인') WHERE total > cap AND total - amount_krw <= cap GROUP BY e, ref`,
  'CRD-06': card(`t.amount_krw >= 10000 AND t.merchant_category NOT IN ('통신', '소프트웨어') AND EXISTS (SELECT 1 FROM cards k WHERE k.entity_code = t.entity_code AND k.card_id = t.card_id AND k.card_type <> '공용') AND EXISTS (SELECT 1 FROM leaves l WHERE l.entity_code = t.entity_code AND l.emp_id = t.emp_id AND ${day('t.used_at')} BETWEEN l.start_date AND l.end_date)`),
  'CRD-07': card(`t.merchant_category NOT IN ('소프트웨어', '온라인쇼핑', '항공') AND t.country <> (SELECT n.country FROM entities n WHERE n.entity_code = t.entity_code) AND NOT EXISTS (SELECT 1 FROM business_trips b WHERE b.entity_code = t.entity_code AND b.emp_id = t.emp_id AND ${day('t.used_at')} BETWEEN date(b.start_date, '-1 day') AND date(b.end_date, '+1 day'))`),
  'CRD-08': card(`t.amount_krw >= 50000 AND date(${day('t.used_at')}, '+30 days') < :today AND (t.settlement_status <> '정산완료' OR t.receipt_attached = 0)`),
  'CRD-09': card(`t.purpose = '접대비' AND (coalesce(t.attendees, 0) = 0 OR t.amount_krw > 50000.0 * t.attendees)`),
  'CRD-10': card(`t.merchant_category = '상품권' AND t.amount_krw >= 100000`),
  'CRD-11': card(`EXISTS (SELECT 1 FROM employees m WHERE m.entity_code = t.entity_code AND m.emp_id = t.emp_id AND (m.resign_date < ${day('t.used_at')} OR EXISTS (SELECT 1 FROM leaves l WHERE l.entity_code = m.entity_code AND l.emp_id = m.emp_id AND l.leave_type IN ('휴직', '육아휴직') AND ${day('t.used_at')} BETWEEN l.start_date AND l.end_date)))`),
  'CRD-12': `SELECT a.e, a.ref, a.d FROM (SELECT entity_code e, emp_id, substr(used_at, 1, 7) m, merchant_name, count(*) n, sum(amount_krw) krw, min(txn_id) ref, max(${day('used_at')}) d FROM card_transactions WHERE approval_status = '승인' GROUP BY 1, 2, 3, 4) a
    JOIN (SELECT entity_code e, emp_id, substr(used_at, 1, 7) m, sum(amount_krw) krw FROM card_transactions WHERE approval_status = '승인' GROUP BY 1, 2, 3) b USING (e, emp_id, m) WHERE a.n >= 6 AND a.krw >= 1000000 AND a.krw >= 0.4 * b.krw`,
  'CRD-13': card(`t.merchant_category NOT IN ('온라인쇼핑', '소프트웨어', '통신', '항공') AND EXISTS (SELECT 1 FROM card_transactions q WHERE q.entity_code = t.entity_code AND q.card_id = t.card_id AND q.city <> t.city AND q.approval_status = '승인' AND q.merchant_category NOT IN ('온라인쇼핑', '소프트웨어', '통신', '항공') AND q.used_at < t.used_at AND q.used_at >= datetime(t.used_at, '-60 minutes'))`),
  'ITG-01': `SELECT a.entity_code e, a.account_id ref, m.resign_date d FROM user_accounts a JOIN employees m USING (entity_code, emp_id) WHERE a.status = '활성' AND date(m.resign_date, '+1 day') < :today`,
  'ITG-02': `SELECT DISTINCT a.entity_code e, a.account_id ref, max(x.granted_date, y.granted_date) d FROM user_accounts a JOIN user_roles x USING (entity_code, account_id) JOIN user_roles y USING (entity_code, account_id) JOIN sod_rules s ON s.role_a = x.role_name AND s.role_b = y.role_name WHERE a.status = '활성'`,
  'ITG-03': `SELECT entity_code e, account_id ref, last_login_date d FROM user_accounts WHERE status = '활성' AND date(coalesce(last_login_date, created_date), '+90 days') < :today`,
  'ITG-04': `SELECT entity_code e, log_id ref, ${day('accessed_at')} d FROM access_logs WHERE action = '다운로드' AND record_count >= 10000`,
  'ITG-05': `SELECT entity_code e, min(log_id) ref, ${day('accessed_at')} d FROM access_logs WHERE action = '로그인실패' GROUP BY entity_code, account_id, d HAVING count(*) >= 10`,
  'CTR-01': po(`EXISTS (SELECT 1 FROM contracts c WHERE c.entity_code = p.entity_code AND c.contract_no = p.contract_no AND c.auto_renew = 0 AND c.end_date < p.po_date)`),
  'CTR-02': po(`EXISTS (SELECT 1 FROM contracts c WHERE c.entity_code = p.entity_code AND c.contract_no = p.contract_no AND c.signed_date > p.po_date)`),
  'CTR-03': `SELECT entity_code e, contract_no ref, date(end_date, '-30 days') d FROM contracts WHERE status = '유효' AND auto_renew = 0 AND end_date BETWEEN :today AND date(:today, '+30 days')`,
  'CTR-04': po(`EXISTS (SELECT 1 FROM contracts c WHERE c.entity_code = p.entity_code AND c.contract_no = p.contract_no AND c.item_code = p.item_code AND p.unit_price > c.unit_price * 1.02)`),
  'CMP-01': `SELECT i.entity_code e, i.invoice_id ref, date(g.gr_date, '+61 days') d FROM ap_invoices i JOIN vendors v USING (entity_code, vendor_id) JOIN entities n USING (entity_code) JOIN (SELECT entity_code, po_no, min(gr_date) gr_date FROM goods_receipts GROUP BY 1, 2) g USING (entity_code, po_no)
    LEFT JOIN (SELECT entity_code, invoice_id, min(paid_at) paid_at FROM payments GROUP BY 1, 2) p USING (entity_code, invoice_id) WHERE v.subcontract = 1 AND n.country = 'KR' AND coalesce(${day('p.paid_at')}, :today) > date(g.gr_date, '+60 days')`,
  'CMP-02': `SELECT v.entity_code e, v.vendor_id ref, v.created_date d FROM vendors v JOIN watchlist w ON lower(trim(w.party_name)) = lower(trim(v.vendor_name)) UNION SELECT c.entity_code, c.customer_id, c.created_date FROM customers c JOIN watchlist w ON lower(trim(w.party_name)) = lower(trim(c.customer_name))`,
  'CMP-03': po(`v.related_party = 1 AND p.contract_method = '수의계약' AND p.amount_krw >= 50000000`),
  'EHS-01': `SELECT entity_code e, incident_id ref, ${day('occurred_at')} d FROM safety_incidents WHERE severity IN ('휴업재해', '중대재해')`,
  'EHS-02': `SELECT entity_code e, inspection_id ref, date(planned_date, '+8 days') d FROM safety_inspections WHERE done_date IS NULL AND date(planned_date, '+7 days') < :today`,
  // 하위 법인 쪽 행이 대표다. 상하 관계가 아니면 채권을 적은 쪽이다
  'SUB-01': `WITH RECURSIVE up(e, u) AS (SELECT entity_code, parent_code FROM entities WHERE parent_code IS NOT NULL UNION SELECT up.e, n.parent_code FROM up JOIN entities n ON n.entity_code = up.u WHERE n.parent_code IS NOT NULL)
    SELECT a.entity_code e, a.month || '|' || a.counterparty_code || '|' || a.side ref, date(a.month || '-01', '+1 month', '-1 day') d FROM intercompany_balances a LEFT JOIN intercompany_balances b ON b.entity_code = a.counterparty_code AND b.counterparty_code = a.entity_code AND b.month = a.month AND b.side <> a.side
    WHERE abs(a.amount_krw - coalesce(b.amount_krw, 0)) >= 10000000 AND abs(a.amount_krw - coalesce(b.amount_krw, 0)) > 0.01 * max(a.amount_krw, coalesce(b.amount_krw, 0))
      AND CASE WHEN EXISTS (SELECT 1 FROM up WHERE e = a.entity_code AND u = a.counterparty_code) THEN 1 WHEN EXISTS (SELECT 1 FROM up WHERE e = a.counterparty_code AND u = a.entity_code) THEN 0 ELSE a.side = '채권' END`,
  'SUB-03': paid(`p.method = '현금' AND p.amount_krw >= 5000000`),
};

const last3 = (col: string) => `substr(${col}, 1, 7) BETWEEN strftime('%Y-%m', :m || '-01', '-2 months') AND :m`;
/** 한 달(:m)의 법인별 값 */
const METRIC: Record<string, string> = {
  'P2P-15': `SELECT entity_code e, 100.0 * sum((contract_method = '수의계약') * amount_krw) / sum(amount_krw) v FROM purchase_orders WHERE status <> '취소' AND ${last3('po_date')} GROUP BY 1`,
  'O2C-06': `SELECT a.entity_code e, 100.0 * sum(c.related_party * a.amount_krw) / sum(a.amount_krw) v FROM ar_invoices a JOIN customers c USING (entity_code, customer_id) WHERE ${last3('a.revenue_date')} GROUP BY 1`,
  'O2C-07': `SELECT entity_code e, 90.0 * sum(CASE WHEN collected_date IS NULL OR substr(collected_date, 1, 7) > :m THEN amount_krw - CASE WHEN collected_date IS NULL THEN collected_krw ELSE 0 END ELSE amount_krw - collected_krw END) / sum(CASE WHEN ${last3('revenue_date')} THEN amount_krw END) v FROM ar_invoices WHERE substr(revenue_date, 1, 7) <= :m GROUP BY 1`,
  'R2R-08': `SELECT entity_code e, max(100.0 * est_total_cost_krw / contract_amount_krw) v FROM project_monthly WHERE month = :m GROUP BY 1`,
  'R2R-09': `SELECT entity_code e, 100.0 * sum(max(revenue_to_date_krw - billed_to_date_krw, 0)) / sum(revenue_to_date_krw) v FROM project_monthly WHERE month = :m GROUP BY 1`,
  'INV-04': `SELECT i.e, 90.0 * i.krw / f.cogs v FROM (SELECT entity_code e, sum(value_krw) krw FROM inventory_balances WHERE month = :m GROUP BY 1) i JOIN (SELECT entity_code e, sum(cogs_krw) cogs FROM monthly_financials WHERE ${last3('month')} GROUP BY 1) f USING (e)`,
  'INV-05': `SELECT entity_code e, 100.0 * sum(defect_qty) / sum(good_qty + defect_qty) v FROM production_orders WHERE substr(prod_date, 1, 7) = :m GROUP BY 1`,
  'TRY-04': `SELECT f.entity_code e, f.cash_krw / (SELECT avg(cogs_krw + sga_krw) FROM monthly_financials g WHERE g.entity_code = f.entity_code AND ${last3('g.month')}) v FROM monthly_financials f WHERE f.month = :m`,
  'TRY-05': `SELECT entity_code e, 100.0 * sum(hedged_krw) / sum(exposure_krw) v FROM fx_exposures WHERE month = :m GROUP BY 1`,
  'TRY-06': `SELECT entity_code e, 100.0 * total_liabilities_krw / equity_krw v FROM monthly_financials WHERE month = :m`,
  'HRM-04': `SELECT entity_code e, 100.0 * sum(substr(coalesce(resign_date, ''), 1, 7) = :m) / sum(hire_date < :m || '-01' AND coalesce(resign_date, '9') >= :m || '-01') v FROM employees GROUP BY 1`,
  'ITG-06': `SELECT entity_code e, 100.0 * sum(privilege = '특권') / count(*) v FROM user_accounts WHERE status = '활성' AND substr(created_date, 1, 7) <= :m GROUP BY 1`,
  'EHS-03': `SELECT m.entity_code e, 100.0 * (SELECT count(*) FROM safety_incidents s WHERE s.entity_code = m.entity_code AND s.severity IN ('휴업재해', '중대재해') AND substr(s.occurred_at, 1, 7) BETWEEN strftime('%Y-%m', :m || '-01', '-11 months') AND :m) / count(*) v
    FROM employees m WHERE substr(m.hire_date, 1, 7) <= :m AND substr(coalesce(m.resign_date, '9'), 1, 7) > :m GROUP BY 1`,
  // 끝나지 않은 결산은 주의 기준(8일)을 넘은 뒤에만 값으로 삼는다
  'SUB-02': `SELECT entity_code e, julianday(coalesce(closed_date, :today)) - julianday(date(month || '-01', '+1 month', '-1 day')) v FROM monthly_financials WHERE month = :m`,
  'SUB-04': `SELECT f.entity_code e, abs(100.0 * f.operating_profit_krw / f.revenue_krw - (SELECT avg(100.0 * g.operating_profit_krw / g.revenue_krw) FROM monthly_financials g WHERE g.entity_code = f.entity_code AND g.month < :m AND g.month >= strftime('%Y-%m', :m || '-01', '-6 months'))) v
    FROM monthly_financials f WHERE f.month = :m`,
};

// ───────────── 준비 ─────────────
interface Truth { entity_code: string; scenario_id: string; indicator_id: string; ref_type: string; ref_id: string; label: string; ai_only: number }
interface Hit { e: string; ref: string; d: string }
interface Made { db: Db; rows: number; byTable: Record<string, number>; truth: Truth[]; hits: Map<string, Hit[]>; ms: number; last: string }

async function make(today: string, seed?: number): Promise<Made> {
  const db = openNodeDb(':memory:');
  const t = stopwatch();
  const { rows, byTable } = await generateDemo(db, { today, seed });
  const ms = t();
  const last = addMonths(today.slice(0, 7), -1);
  const at = { today, last, last_day: monthEnd(last) };
  const hits = new Map(Object.entries(EXCEPTION).map(([id, sql]) => [id, db.all<Hit>(sql, at)]));
  return { db, rows, byTable, truth: db.all<Truth>('SELECT * FROM _truth'), hits, ms, last };
}
const made = new Map<string, Made>();
for (const today of DAYS) made.set(today, await make(today));
const each = (fn: (m: Made, today: string) => void): void => { for (const [today, m] of made) fn(m, today); };

function hash(db: Db): string {
  const h = createHash('sha256');
  for (const t of TABLES.filter((x) => x.group !== 'RESULT' || x.name === '_truth')) for (const r of db.raw(`SELECT * FROM ${t.name} ORDER BY rowid`, {}, 1e6).rows) h.update(JSON.stringify(r));
  return h.digest('hex');
}

// ───────────── 시험 ─────────────
test('점검 SQL이 모든 지표에 하나씩 있다', () => {
  assert.deepEqual(Object.keys(EXCEPTION).sort(), INDICATORS.filter((i) => i.kind === 'exception').map((i) => i.id).sort());
  assert.deepEqual(Object.keys(METRIC).sort(), INDICATORS.filter((i) => i.kind === 'metric').map((i) => i.id).sort());
});

test('어느 날에 만들어도 6만~8만 건이고, 돌려준 건수가 실제와 같다', () => each((m, today) => {
  assert.ok(m.rows >= 60_000 && m.rows <= 80_000, `${today} ${m.rows}건`);
  let sum = 0;
  for (const [table, n] of Object.entries(m.byTable)) {
    assert.equal(m.db.get<{ n: number }>(`SELECT count(*) n FROM ${table}`)?.n, n, `${today} ${table}`);
    sum += n;
  }
  assert.equal(sum, m.rows, today);
  for (const t of SOURCE_TABLES) assert.ok(m.byTable[t.name] > 0, `${today} ${t.name} 표가 비어 있음`);
}));

test('같은 날짜와 씨앗이면 똑같고, 씨앗이 다르면 다르다', async () => {
  const base = hash((made.get(TODAY) as Made).db);
  assert.equal(hash((await make(TODAY)).db), base);
  assert.notEqual(hash((await make(TODAY, 7)).db), base);
});

test('오늘 6시 뒤의 거래와 아직 끝나지 않은 달의 자료가 없다', () => {
  // 급여는 25일에 나가므로 이번 달 것이 있을 수 있다. 지급일이 어제까지인지는 pay_date로 본다
  /** 앞으로의 날짜를 적는 것이 당연한 열 */
  const ahead = new Set(['purchase_orders.delivery_due', 'ap_invoices.due_date', 'ar_invoices.due_date', 'contracts.start_date', 'contracts.end_date', 'leaves.start_date', 'leaves.end_date', 'business_trips.start_date', 'business_trips.end_date', 'safety_inspections.planned_date', 'holidays.holiday_date']);
  each((m, today) => {
    for (const t of SOURCE_TABLES) for (const c of t.columns) {
      if (ahead.has(`${t.name}.${c.name}`)) continue;
      const cap = c.type === 'datetime' ? `${today} 05:59:59` : c.type === 'date' ? (c.name === 'last_login_date' ? today : addDays(today, -1)) : c.type === 'month' && t.name !== 'payroll' ? m.last : null;
      if (!cap || t.name === 'fx_rates') continue;
      const max = m.db.get<{ v: string | null }>(`SELECT max(${c.name}) v FROM ${t.name}`)?.v ?? '';
      assert.ok(max <= cap, `${today} ${t.name}.${c.name} ${max}`);
    }
  });
});

test('오늘 새벽 자료와 13개월 넘는 거래가 있다', () => each((m, today) => {
  const start = `${addMonths(today.slice(0, 7), -14)}-01`;
  for (const [table, col] of [['bank_transactions', 'txn_at'], ['access_logs', 'accessed_at'], ['card_transactions', 'used_at']]) assert.ok((m.db.get<{ n: number }>(`SELECT count(*) n FROM ${table} WHERE ${col} >= :today`, { today })?.n ?? 0) > 0, `${today} ${table}`);
  const first = m.db.get<{ v: string }>('SELECT min(po_date) v FROM purchase_orders')?.v ?? '';
  assert.ok(first >= start && diffDays(start, first) < 10, `${today} 첫 발주 ${first}`);
  assert.equal(m.db.get<{ n: number }>('SELECT count(DISTINCT month) n FROM monthly_financials')?.n, 14, today);
}));

test('키가 겹치지 않고, 이어진 번호가 모두 있고, 정해진 값만 쓴다', () => each((m, today) => {
  for (const t of SOURCE_TABLES) {
    const dup = m.db.all(`SELECT ${t.key.join(', ')} FROM ${t.name} GROUP BY ${t.key.map((_, i) => i + 1).join(', ')} HAVING count(*) > 1 LIMIT 3`);
    assert.deepEqual(dup, [], `${today} ${t.name} 키 중복`);
    const scoped = t.columns.some((c) => c.name === 'entity_code');
    for (const c of t.columns) {
      const where = `${today} ${t.name}.${c.name}`;
      if (c.required || t.key.includes(c.name)) assert.equal(m.db.get<{ n: number }>(`SELECT count(*) n FROM ${t.name} WHERE ${c.name} IS NULL OR ${c.name} = ''`)?.n, 0, `${where} 비어 있음`);
      if (c.enum) assert.deepEqual(m.db.all<{ v: string }>(`SELECT DISTINCT ${c.name} v FROM ${t.name} WHERE ${c.name} IS NOT NULL`).map((r) => r.v).filter((v) => !c.enum?.includes(v)), [], `${where} 정해지지 않은 값`);
      if (c.type === 'flag') assert.deepEqual(m.db.all(`SELECT DISTINCT ${c.name} v FROM ${t.name} WHERE ${c.name} NOT IN (0, 1)`), [], `${where} 0과 1이 아닌 값`);
      if (c.ref) {
        const [table, col] = c.ref.split('.');
        const same = scoped && table !== 'entities' && TABLES.find((x) => x.name === table)?.key.includes('entity_code') ? 'x.entity_code = a.entity_code AND ' : '';
        assert.deepEqual(m.db.all(`SELECT DISTINCT a.${c.name} v FROM ${t.name} a WHERE a.${c.name} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${table} x WHERE ${same}x.${col} = a.${c.name}) LIMIT 3`), [], `${where} 이어지는 건이 없음`);
      }
    }
  }
}));

test('장부끼리 맞는다: 지급과 은행 출금, 매출과 결산, 급여 계좌', () => each((m, today) => {
  const none = (sql: string, what: string) => assert.deepEqual(m.db.all(`${sql} LIMIT 3`), [], `${today} ${what}`);
  none(`SELECT p.payment_id FROM payments p LEFT JOIN bank_transactions b ON b.entity_code = p.entity_code AND b.payment_id = p.payment_id WHERE p.method = '계좌이체' AND (b.txn_id IS NULL OR b.amount_krw <> p.amount_krw OR b.counterparty_account <> p.payee_account)`, '은행 출금이 없거나 금액, 계좌가 다른 지급');
  none(`SELECT p.payment_id FROM payments p JOIN ap_invoices i USING (entity_code, invoice_id) WHERE i.status <> '지급완료' OR p.amount <> i.amount`, '송장과 맞지 않는 지급');
  none(`SELECT i.invoice_id FROM ap_invoices i WHERE i.status = '지급완료' AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.entity_code = i.entity_code AND p.invoice_id = i.invoice_id)`, '지급 기록이 없는 지급완료 송장');
  none(`SELECT i.invoice_id FROM ap_invoices i WHERE abs(i.qty * i.unit_price - i.supply_amount) > max(1, i.supply_amount * 0.001) OR abs(i.supply_amount + i.vat_amount - i.amount) > 0.011`, '금액이 맞지 않는 송장');
  none(`SELECT f.entity_code, f.month FROM monthly_financials f JOIN (SELECT entity_code, substr(revenue_date, 1, 7) month, sum(amount_krw) krw FROM ar_invoices GROUP BY 1, 2) a USING (entity_code, month) WHERE abs(f.revenue_krw - a.krw) > 0.12 * a.krw`, '매출 장부와 12% 넘게 다른 결산');
  none(`SELECT f.entity_code, f.month FROM monthly_financials f WHERE abs(f.revenue_krw - f.cogs_krw - f.sga_krw - f.operating_profit_krw) > 1`, '영업이익이 맞지 않는 결산');
}));

/** 사람이 아무 날에나 하는 일의 날짜. 지급(화요일과 목요일), 급여, 결산처럼 날이 정해진 일은 뺀다 */
const ANY_DAY: [table: string, col: string, where?: string][] = [
  ['purchase_orders', 'po_date'], ['purchase_orders', 'delivery_due'], ['goods_receipts', 'gr_date'], ['ap_invoices', 'invoice_date'], ['ap_invoices', 'posting_date'],
  ['sales_orders', 'so_date'], ['ar_invoices', 'collected_date'], ['sales_returns', 'return_date'], ['quality_claims', 'claim_date'],
  ['inventory_adjustments', 'adj_date'], ['inventory_balances', 'last_movement_date'], ['fixed_assets', 'acquired_date'], ['contracts', 'signed_date'], ['vendors', 'created_date'], ['customers', 'created_date'],
  ['journal_entries', 'posting_date', "source = '수기' AND substr(posting_date, 9, 2) < '25'"], ['journal_entries', 'cleared_date'], ['cards', 'issued_date'], ['card_transactions', 'settled_date'],
  ['card_transactions', 'used_at', "purpose = '접대비'"],
  ['leaves', 'start_date'], ['business_trips', 'start_date'], ['access_logs', 'accessed_at'], ['safety_incidents', 'occurred_at'], ['safety_inspections', 'planned_date'], ['safety_inspections', 'done_date'],
];

test('일한 날이 어느 요일에도 몰리지 않고, 쉬는 날에는 거의 없다', () => {
  for (const [table, col, where = '1 = 1'] of ANY_DAY) {
    const n = new Array<number>(7).fill(0);
    each((m) => { for (const r of m.db.all<{ w: string; n: number }>(`SELECT strftime('%w', substr(${col}, 1, 10)) w, count(*) n FROM ${table} WHERE ${col} IS NOT NULL AND ${where} GROUP BY 1`)) n[+r.w] += r.n; });
    const all = n.reduce((x, y) => x + y, 0);
    const pct = n.map((x) => Math.round((1000 * x) / all) / 10);
    assert.ok(pct.slice(1, 6).every((x) => x >= 14 && x <= 26), `${table}.${col} 일요일부터 ${pct}`);
    // 이야기에 맞춰 오늘에서 며칠 앞으로 잡은 몇 건만 쉬는 날에 걸린다
    assert.ok(pct[0] + pct[6] <= 2, `${table}.${col} 쉬는 날, 일요일부터 ${pct}`);
  }
});

test('날짜를 고르게 나누어도 일의 차례는 그대로고, 한 거래처에 한 주에 두 번 지급하지 않는다', () => each((m, today) => {
  /** 심은 건이 아닌 것 */
  const plain = (key: string) => `NOT EXISTS (SELECT 1 FROM _truth t WHERE t.entity_code = x.entity_code AND t.ref_id = x.${key})`;
  const none = (sql: string, what: string) => assert.deepEqual(m.db.all(`${sql} LIMIT 3`), [], `${today} ${what}`);
  none(`SELECT x.po_no FROM purchase_orders x JOIN goods_receipts g USING (entity_code, po_no) WHERE g.gr_date <= x.po_date AND ${plain('po_no')}`, '발주한 날이나 그 앞에 받은 물건');
  none(`SELECT i.invoice_id FROM ap_invoices i JOIN goods_receipts g USING (entity_code, po_no) LEFT JOIN payments x ON x.entity_code = i.entity_code AND x.invoice_id = i.invoice_id WHERE i.invoice_date < g.gr_date AND ${plain('payment_id')}`, '받기 전에 온 송장');
  none('SELECT invoice_id FROM ap_invoices WHERE posting_date < invoice_date', '송장보다 이른 전기');
  none(`SELECT x.payment_id FROM payments x JOIN ap_invoices i USING (entity_code, invoice_id) WHERE substr(x.paid_at, 1, 10) < i.posting_date AND ${plain('payment_id')}`, '전기하기 전의 지급');
  none('SELECT a.ar_id FROM ar_invoices a JOIN sales_orders s USING (entity_code, so_no) WHERE a.ship_date <= s.so_date OR a.collected_date <= a.revenue_date', '수주한 날의 출하나 매출보다 이른 수금');
  none('SELECT r.return_id FROM sales_returns r JOIN ar_invoices a USING (entity_code, ar_id) WHERE r.return_date <= a.ship_date', '출하하기 전의 반품');
  none('SELECT je_no FROM journal_entries WHERE cleared_date <= posting_date', '전표보다 이른 정리');
  none(`SELECT x.inspection_id, x.planned_date, x.done_date FROM safety_inspections x WHERE julianday(x.done_date) - julianday(x.planned_date) NOT BETWEEN 0 AND 6 AND ${plain('inspection_id')}`, '미뤄진 점검');
  const twice = m.db.all(`WITH d AS (SELECT DISTINCT x.entity_code, x.vendor_id, substr(x.paid_at, 1, 10) AS d FROM payments x WHERE ${plain('payment_id')} AND ${plain('vendor_id')})
    SELECT * FROM (SELECT *, julianday(d) - julianday(lag(d) OVER (PARTITION BY entity_code, vendor_id ORDER BY d)) AS gap FROM d) WHERE gap <= 5`);
  // 이야기가 지급일을 정해 둔 몇 건만 다른 지급과 가깝다
  assert.ok(twice.length < 15, `${today} ${twice.length}건`);
}));

test('이름과 연락처가 모두 지어낸 것이다', () => each((m, today) => {
  for (const [table, col] of [['employees', 'phone'], ['vendors', 'phone']]) for (const { v } of m.db.all<{ v: string }>(`SELECT ${col} v FROM ${table} WHERE ${col} LIKE '010%'`)) assert.match(v, /^010-0000-\d{4}$/, `${today} ${table}`);
  for (const { v } of m.db.all<{ v: string }>('SELECT email v FROM employees')) assert.match(v, /@[a-z0-9.]+\.example\.com$/, today);
  // 주민등록번호처럼 생긴 글자가 없어야 한다
  for (const t of SOURCE_TABLES) for (const c of t.columns) if (c.type === 'text') assert.equal(m.db.get<{ n: number }>(`SELECT count(*) n FROM ${t.name} WHERE ${c.name} GLOB '[0-9][0-9][0-9][0-9][0-9][0-9]-[1-4][0-9][0-9][0-9][0-9][0-9][0-9]'`)?.n, 0, `${today} ${t.name}.${c.name}`);
}));

test('시나리오마다 정해진 건수를 심는다', () => each((m, today) => {
  const count = new Map<string, number>();
  for (const t of m.truth) if (t.scenario_id !== 'H00') { const k = `${t.scenario_id} ${t.entity_code} ${t.indicator_id}`; count.set(k, (count.get(k) ?? 0) + 1); }
  // 지난달에 난 휴업재해는 그 법인의 재해율도 함께 올린다
  if (count.has('S21 KR20 EHS-03')) count.delete('S21 KR20 EHS-03');
  for (const s of SCENARIOS) for (const p of s.plants) {
    const k = `${s.id} ${p.entity} ${p.indicator}`;
    assert.equal(count.get(k) ?? 0, p.count, `${today} ${k}`);
    count.delete(k);
  }
  assert.deepEqual([...count.keys()], [], `${today} 목록에 없는 정답`);
}));

test('예외형 지표는 심은 건만 걸리고, 심은 건은 모두 걸린다', () => each((m, today) => {
  for (const [id, hits] of m.hits) {
    const truth = m.truth.filter((t) => t.indicator_id === id);
    assert.ok(hits.length > 0, `${today} ${id} 걸린 건이 없음`);
    assert.deepEqual(hits.map((h) => `${h.e} ${h.ref}`).sort(), truth.map((t) => `${t.entity_code} ${t.ref_id}`).sort(), `${today} ${id}`);
    for (const t of truth) assert.equal(t.ref_type, REFS[id].table, `${today} ${id} 근거 표`);
  }
}));

test('이야기는 최근 석 달 안에 있고, 지난 이력은 90일보다 오래됐다', () => each((m, today) => {
  const history = m.truth.filter((t) => t.scenario_id === 'H00');
  assert.ok(history.length >= 150 && history.length <= 250, `${today} 지난 이력 ${history.length}건`);
  for (const t of m.truth.filter((x) => !x.ai_only && EXCEPTION[x.indicator_id] && !isState(x.indicator_id))) {
    const d = m.hits.get(t.indicator_id)?.find((h) => h.e === t.entity_code && h.ref === t.ref_id)?.d ?? '';
    const age = diffDays(d.slice(0, 10), today);
    assert.ok(t.scenario_id === 'H00' ? age > 90 : age >= 0 && age <= 90, `${today} ${t.scenario_id} ${t.entity_code} ${t.indicator_id} ${t.ref_id} ${age}일 전`);
  }
}));

test('AI만 찾을 수 있게 심은 건은 어떤 규칙에도 걸리지 않는다', () => each((m, today) => {
  const hit = new Set([...m.hits].flatMap(([id, hits]) => hits.map((h) => `${h.e} ${REFS[id].table} ${h.ref}`)));
  const only = m.truth.filter((t) => t.ai_only);
  assert.ok(only.length >= 25, `${today} ${only.length}건`);
  assert.deepEqual(only.filter((t) => hit.has(`${t.entity_code} ${t.ref_type} ${t.ref_id}`)).map((t) => t.label), [], today);
}));

/** 그 업종에서 쓴 까닭으로 읽히는 말. 적지 않은 업종은 물건을 산 것이다 */
const PAID_FOR: Record<string, RegExp> = {
  일반음식점: /식사|점심|저녁|오찬/, 카페: /다과|간식/, 편의점: /간식/, 유흥주점: /자리/, 노래연습장: /자리/, 골프장: /초청/, '택시와 대중교통': /이동/, 주유: /주유/, 주차: /주차/, 숙박: /숙박/, 항공: /항공권/, '택배와 물류': /발송/, 소프트웨어: /구독|이용료/, 통신: /요금/,
};
test('카드 정산 메모가 업종과 쓴 시각에 맞는다', () => each((m, today) => {
  // 메모가 이상하다고 AI가 짚는 건(S34)은 일부러 어긋나게 심었다
  const rows = m.db.all<{ id: string; kind: string; at: string; memo: string }>(`SELECT t.entity_code || ' ' || t.txn_id AS id, t.merchant_category AS kind, substr(t.used_at, 12, 5) AS at, t.memo FROM card_transactions t
    WHERE t.memo IS NOT NULL AND NOT EXISTS (SELECT 1 FROM _truth x WHERE x.entity_code = t.entity_code AND x.ref_id = t.txn_id AND x.indicator_id = 'AI-TXT')`);
  const fits = (r: (typeof rows)[number]): boolean => (PAID_FOR[r.kind] ?? /물품|비품|소모품|준비|간식|구매|선물/).test(r.memo)
    && !(/점심|오찬/.test(r.memo) && (r.at < '11:00' || r.at >= '16:00')) && !(/저녁|야간/.test(r.memo) && r.at >= '06:00' && r.at < '16:00') && !(/부서 저녁/.test(r.memo) && r.at >= '22:00');
  assert.ok(rows.length > 5_000, `${today} ${rows.length}건`);
  assert.deepEqual(rows.filter((r) => !fits(r)).slice(0, 10), [], today);
}));

test('비율형 지표는 이야기에 나온 법인만 기준을 넘는다', () => each((m, today) => {
  for (const [id, sql] of Object.entries(METRIC)) {
    const meta = INDICATORS.find((i) => i.id === id) as (typeof INDICATORS)[number];
    const over = (v: number): boolean => (meta.direction === 'low' ? v <= meta.thresholds.warn : v >= meta.thresholds.warn);
    const story = [...new Set(m.truth.filter((t) => t.indicator_id === id).map((t) => t.entity_code))].sort();
    // 월초의 끝나지 않은 결산은 아직 값이 아니라서 그 앞 달이 마지막이다
    const last = id === 'SUB-02' && diffDays(monthEnd(m.last), today) < 8 ? addMonths(m.last, -1) : m.last;
    const named = new Set(SCENARIOS.flatMap((s) => s.plants).filter((p) => p.indicator === id).map((p) => p.entity));
    for (let back = 0; back < 8; back += 1) {
      const rows = m.db.all<{ e: string; v: number | null }>(sql, { m: addMonths(last, -back), today }).filter((r) => r.v != null && over(r.v)).map((r) => r.e).sort();
      if (back === 0) assert.deepEqual(rows, story, `${today} ${id}`);
      else assert.deepEqual(rows.filter((e) => !named.has(e) && !story.includes(e)), [], `${today} ${id} ${back}달 전`);
    }
  }
}));

test('대표 이야기(S01)는 평일 밤 11시 41분에 바뀐 계좌로 3억 8,200만 원이 나간 것이다', () => each((m, today) => {
  const t = m.truth.find((x) => x.scenario_id === 'S01' && x.indicator_id === 'P2P-07') as Truth;
  const p = m.db.get<{ paid_at: string; amount_krw: number; payee_account: string; changed_at: string; weekday: string }>(`
    SELECT p.paid_at, p.amount_krw, p.payee_account, c.changed_at, strftime('%w', substr(p.paid_at, 1, 10)) weekday FROM payments p
    JOIN vendor_changes c ON c.entity_code = p.entity_code AND c.vendor_id = p.vendor_id AND c.field = '계좌번호' AND c.new_value = p.payee_account WHERE p.entity_code = 'VN11' AND p.payment_id = :id`, { id: t.ref_id });
  assert.equal(p?.amount_krw, 382_000_000, today);
  assert.equal(p?.paid_at.slice(11), '23:41:00', today);
  assert.ok(Number(p?.weekday) >= 1 && Number(p?.weekday) <= 5 && p!.changed_at < p!.paid_at, today);
}));

test('설명 문장이 문장 규칙을 지킨다', () => each((m, today) => {
  for (const t of m.truth) {
    assert.ok(t.label.length > 5 && t.label.length < 120, `${today} ${t.label}`);
    assert.doesNotMatch(t.label, /[→—!]|undefined|null|NaN|~/, today);
  }
}));

test('진행 상황을 알리고 화면에 차례를 넘긴다', async () => {
  const seen: number[] = [];
  let total = 0;
  let pauses = 0;
  await generateDemo(openNodeDb(':memory:'), { today: TODAY, onProgress: (p) => { seen.push(p.done); total = p.total; assert.ok(p.label); }, pause: async () => { pauses += 1; } });
  assert.deepEqual(seen, seen.map((_, i) => i + 1));
  assert.equal(seen.at(-1), total);
  assert.equal(pauses, total);
});

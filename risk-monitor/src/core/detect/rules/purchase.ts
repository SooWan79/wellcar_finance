// 구매와 지급(P2P) 지표
import { dateKo, dateTimeKo, dec, josa, laterKo, maskAccount, won } from '../../format.ts';
import type { Rule, RuleRow } from './types.ts';

/** '김지후가 ' 또는 이름을 모르면 빈 글자. 이름이 없어도 뒤 문장이 이어진다 */
const who = (name: string | null): string => (name ? `${josa(name, '이', '가')} ` : '');
const vendorOf = (r: RuleRow): string => r.vendor_name ?? '이름 없는 거래처';
/** 단가는 거래 통화 기준이라 통화를 함께 적는다 */
const price = (v: number, currency: string | null): string => (currency === 'KRW' ? `${dec(v, 2)}원` : `${dec(v, 2)}${currency ? ` ${currency}` : ''}`);

/** 묶음에 든 발주를 '12월 1일 4,800만 원'처럼 적는다. 많으면 앞의 여섯 건만 */
function listOrders(json: string): string {
  const all = (JSON.parse(json) as [string, string, number][]).sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  const text = all.slice(0, 6).map(([date, , krw]) => `${dateKo(date, date)} ${won(krw)}`).join(', ');
  return all.length > 6 ? `${text} 외 ${all.length - 6}건` : text;
}

export const RULES: Rule[] = [
  {
    // 거래 통화 금액으로 견준다. 원화로 견주면 두 지급의 환율이 달라 같은 금액을 놓친다.
    // 송장번호는 공백·기호·대소문자를 지우고 견준다. 번호가 비어 있으면 같은 송장 전표를 두 번 지급한 것만 본다.
    id: 'P2P-01', kind: 'exception',
    sql: `
WITH paid AS (
  SELECT p.entity_code, p.payment_id, p.paid_at, p.amount_krw, p.payee_name, p.created_by, p.approved_by,
         coalesce(p.vendor_id, i.vendor_id) AS vendor_id,
         coalesce(p.amount, p.amount_krw) AS amount,
         coalesce(p.currency, '') AS currency,
         i.vendor_invoice_no, i.amount_krw AS invoice_krw,
         coalesce(
           nullif(upper(replace(replace(replace(replace(replace(replace(i.vendor_invoice_no, ' ', ''), '-', ''), '/', ''), '.', ''), '_', ''), '#', '')), ''),
           '전표 ' || p.invoice_id
         ) AS invoice_key
  FROM payments p
  LEFT JOIN ap_invoices i ON i.entity_code = p.entity_code AND i.invoice_id = p.invoice_id
  WHERE {scope:p} AND p.amount_krw > 0
),
paired AS (
  SELECT paid.*, lag(paid_at) OVER same_bill AS prev_paid_at, lag(payment_id) OVER same_bill AS prev_payment_id
  FROM paid
  WHERE vendor_id IS NOT NULL AND invoice_key IS NOT NULL
  WINDOW same_bill AS (PARTITION BY entity_code, vendor_id, amount, currency, invoice_key ORDER BY paid_at, payment_id)
)
SELECT p.entity_code, 'payments' AS ref_type, p.payment_id AS ref_id, substr(p.paid_at, 1, 10) AS event_date,
       p.paid_at, p.amount_krw, p.prev_paid_at, p.prev_payment_id, days_between(p.prev_paid_at, p.paid_at) AS gap_days,
       p.vendor_invoice_no, p.invoice_krw, coalesce(v.vendor_name, p.payee_name, p.vendor_id) AS vendor_name,
       coalesce(e.emp_name, p.created_by) AS creator_name, coalesce(a.emp_name, p.approved_by) AS approver_name
FROM paired p
LEFT JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id
LEFT JOIN employees e ON e.entity_code = p.entity_code AND e.emp_id = p.created_by
LEFT JOIN employees a ON a.entity_code = p.entity_code AND a.emp_id = p.approved_by
WHERE p.prev_paid_at IS NOT NULL AND days_between(p.prev_paid_at, p.paid_at) <= :days`,
    hit: (r, p) => ({
      title: `${vendorOf(r)}에 다시 나간 ${won(r.amount_krw)}`,
      summary: `${dateKo(r.prev_paid_at)}에 ${vendorOf(r)}의 ${r.vendor_invoice_no ? `송장 ${r.vendor_invoice_no}` : '송장'} 대금을 보냈는데, ${laterKo(r.gap_days)} ${dateKo(r.paid_at, r.prev_paid_at)}에 같은 송장으로 ${won(r.amount_krw)}이 다시 나갔습니다.`,
      party: r.vendor_name, amount: r.amount_krw,
      facts: [
        { label: '거래처', value: r.vendor_name }, { label: '송장번호', value: r.vendor_invoice_no ?? '번호 없음(같은 송장 전표)', flag: true }, { label: '송장금액', value: r.invoice_krw, format: 'krw' },
        { label: '먼저 나간 지급', value: r.prev_paid_at, format: 'datetime' }, { label: '먼저 나간 지급번호', value: r.prev_payment_id },
        { label: '다시 나간 지급', value: r.paid_at, format: 'datetime', flag: true }, { label: '지급금액', value: r.amount_krw, format: 'krw', flag: true },
        { label: '두 지급의 간격', value: r.gap_days, format: 'days' }, { label: '비교 기간', value: p.days as number, format: 'days' }, { label: '작성자와 승인자', value: `${r.creator_name ?? '모름'}, ${r.approver_name ?? '없음'}` },
      ],
    }),
  },
  {
    id: 'P2P-02', kind: 'exception',
    sql: `
SELECT i.entity_code, 'ap_invoices' AS ref_type, i.invoice_id AS ref_id, coalesce(i.posting_date, i.invoice_date) AS event_date,
       i.invoice_date, i.vendor_invoice_no, i.amount_krw, i.description, i.status, coalesce(v.vendor_name, i.vendor_id) AS vendor_name,
       coalesce(e.emp_name, i.created_by) AS creator_name, coalesce(a.emp_name, i.approved_by) AS approver_name
FROM ap_invoices i
LEFT JOIN vendors v ON v.entity_code = i.entity_code AND v.vendor_id = i.vendor_id
LEFT JOIN employees e ON e.entity_code = i.entity_code AND e.emp_id = i.created_by
LEFT JOIN employees a ON a.entity_code = i.entity_code AND a.emp_id = i.approved_by
WHERE {scope:i} AND coalesce(trim(i.po_no), '') = '' AND i.amount_krw >= :min_krw`,
    hit: (r, p) => ({
      title: `${vendorOf(r)} 송장 ${won(r.amount_krw)}, 발주 없음`,
      summary: `${who(r.creator_name)}${dateKo(r.event_date)}에 ${vendorOf(r)}의 송장 ${won(r.amount_krw)}을 장부에 올렸는데, 연결된 발주번호가 없습니다.`,
      party: r.vendor_name, amount: r.amount_krw,
      facts: [
        { label: '거래처', value: r.vendor_name }, { label: '송장번호', value: r.vendor_invoice_no }, { label: '발주번호', value: '없음', flag: true },
        { label: '송장금액', value: r.amount_krw, format: 'krw', flag: true }, { label: '기준 금액', value: p.min_krw as number, format: 'krw' }, { label: '작성일', value: r.invoice_date, format: 'date' },
        { label: '적요', value: r.description }, { label: '작성자', value: r.creator_name }, { label: '승인자', value: r.approver_name }, { label: '지급 상태', value: r.status },
      ],
    }),
  },
  {
    // 발주마다 '그날까지 며칠 동안의 합계'를 구해 한도를 넘은 구간을 찾고, 겹치는 구간을 한 묶음으로 합친다.
    // 건별 금액이 모두 한도보다 작으므로 합계가 한도를 넘으면 발주는 늘 두 건 이상이다.
    id: 'P2P-03', kind: 'exception',
    sql: `
WITH small_orders AS (
  SELECT p.entity_code, p.requester_id, p.vendor_id, p.po_no, p.po_date, p.amount_krw, p.contract_method, e.approval_limit_krw
  FROM purchase_orders p
  JOIN entities e ON e.entity_code = p.entity_code
  WHERE {scope:p} AND p.requester_id IS NOT NULL AND p.vendor_id IS NOT NULL AND coalesce(p.status, '') <> '취소'
    AND p.amount_krw > 0 AND p.amount_krw < e.approval_limit_krw
),
rolling AS (
  SELECT entity_code, requester_id, vendor_id, po_date, approval_limit_krw,
         sum(amount_krw) OVER recent AS recent_krw, min(po_date) OVER recent AS recent_from
  FROM small_orders
  WINDOW recent AS (PARTITION BY entity_code, requester_id, vendor_id ORDER BY julianday(po_date) RANGE BETWEEN :days PRECEDING AND CURRENT ROW)
),
over_limit AS (
  SELECT DISTINCT entity_code, requester_id, vendor_id, recent_from, po_date AS recent_to, recent_krw
  FROM rolling
  WHERE recent_krw > approval_limit_krw
),
marked AS (
  SELECT over_limit.*, CASE WHEN recent_from <= lag(recent_to) OVER by_date THEN 0 ELSE 1 END AS starts_new
  FROM over_limit
  WINDOW by_date AS (PARTITION BY entity_code, requester_id, vendor_id ORDER BY recent_to)
),
numbered AS (
  SELECT marked.*, sum(starts_new) OVER (PARTITION BY entity_code, requester_id, vendor_id ORDER BY recent_to) AS bundle_no
  FROM marked
),
bundles AS (
  SELECT entity_code, requester_id, vendor_id, bundle_no,
         min(recent_from) AS first_date, min(recent_to) AS crossed_date, max(recent_to) AS last_date, max(recent_krw) AS peak_krw
  FROM numbered
  GROUP BY entity_code, requester_id, vendor_id, bundle_no
)
SELECT b.entity_code, 'purchase_orders' AS ref_type, min(CASE WHEN s.po_date = b.first_date THEN s.po_no END) AS ref_id, b.crossed_date AS event_date,
       b.first_date, b.last_date, b.peak_krw, count(*) AS order_count, sum(s.amount_krw) AS total_krw, max(s.amount_krw) AS largest_krw,
       s.approval_limit_krw, json_group_array(json_array(s.po_date, s.po_no, s.amount_krw)) AS orders,
       sum(CASE WHEN s.contract_method = '수의계약' THEN 1 ELSE 0 END) AS private_count,
       coalesce(v.vendor_name, b.vendor_id) AS vendor_name, coalesce(r.emp_name, b.requester_id) AS requester_name
FROM bundles b
JOIN small_orders s ON s.entity_code = b.entity_code AND s.requester_id = b.requester_id AND s.vendor_id = b.vendor_id
                   AND s.po_date BETWEEN b.first_date AND b.last_date
LEFT JOIN vendors v ON v.entity_code = b.entity_code AND v.vendor_id = b.vendor_id
LEFT JOIN employees r ON r.entity_code = b.entity_code AND r.emp_id = b.requester_id
GROUP BY b.entity_code, b.requester_id, b.vendor_id, b.bundle_no`,
    hit: (r, p) => ({
      title: `${vendorOf(r)} 발주 ${r.order_count}건, 합계 ${won(r.total_krw)}`,
      summary: `${who(r.requester_name)}${r.first_date === r.last_date ? `${dateKo(r.first_date)} 하루에` : `${dateKo(r.first_date)}부터 ${dateKo(r.last_date, r.first_date)}까지`} ${vendorOf(r)}에 ${r.order_count}번 나눠 발주했습니다. 건별로는 전결 한도 ${won(r.approval_limit_krw)}보다 작지만 합계 ${won(r.total_krw)}은 한도를 넘습니다.`,
      party: r.vendor_name, amount: r.total_krw,
      facts: [
        { label: '요청자', value: r.requester_name }, { label: '거래처', value: r.vendor_name }, { label: '발주 건수', value: r.order_count, format: 'int', flag: true },
        { label: '발주 내역', value: listOrders(r.orders) }, { label: '발주 합계', value: r.total_krw, format: 'krw', flag: true }, { label: `${p.days}일 합계 가운데 최고`, value: r.peak_krw, format: 'krw', flag: true },
        { label: '전결 한도', value: r.approval_limit_krw, format: 'krw' }, { label: '가장 큰 한 건', value: r.largest_krw, format: 'krw' }, { label: '수의계약 건수', value: r.private_count, format: 'int' },
      ],
    }),
  },
  {
    id: 'P2P-04', kind: 'exception',
    sql: `
SELECT p.entity_code, 'purchase_orders' AS ref_type, p.po_no AS ref_id, p.po_date AS event_date,
       p.amount_krw, l.approval_limit_krw, 100.0 * p.amount_krw / l.approval_limit_krw AS limit_pct, p.contract_method,
       coalesce(v.vendor_name, p.vendor_id) AS vendor_name, coalesce(r.emp_name, p.requester_id) AS requester_name, coalesce(a.emp_name, p.approver_id) AS approver_name
FROM purchase_orders p
JOIN entities l ON l.entity_code = p.entity_code
LEFT JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id
LEFT JOIN employees r ON r.entity_code = p.entity_code AND r.emp_id = p.requester_id
LEFT JOIN employees a ON a.entity_code = p.entity_code AND a.emp_id = p.approver_id
WHERE {scope:p} AND coalesce(p.status, '') <> '취소'
  AND 100.0 * p.amount_krw >= :pct * l.approval_limit_krw AND p.amount_krw < l.approval_limit_krw`,
    hit: (r, p) => ({
      title: `${vendorOf(r)} 발주 ${won(r.amount_krw)}, 한도 바로 아래`,
      summary: `${who(r.requester_name)}${dateKo(r.event_date)}에 ${vendorOf(r)}에 ${won(r.amount_krw)}을 발주했습니다. 전결 한도 ${won(r.approval_limit_krw)}까지 ${won(r.approval_limit_krw - r.amount_krw)}이 남는 금액입니다.`,
      party: r.vendor_name, amount: r.amount_krw,
      facts: [
        { label: '발주금액', value: r.amount_krw, format: 'krw', flag: true }, { label: '전결 한도', value: r.approval_limit_krw, format: 'krw' }, { label: '한도 대비', value: r.limit_pct, format: 'pct', flag: true },
        { label: '기준 비율', value: p.pct as number, format: 'pct' }, { label: '거래처', value: r.vendor_name }, { label: '요청자', value: r.requester_name }, { label: '승인자', value: r.approver_name }, { label: '계약 방식', value: r.contract_method },
      ],
    }),
  },
  {
    // 나눠 청구할 수 있으므로 청구 수량은 그 송장까지의 누적으로 본다. 입고 기록이 하나도 없는 발주는 견줄 수량이 없어 P2P-12에 맡긴다.
    // 통화가 다르면 단가를 견주지 않는다.
    id: 'P2P-05', kind: 'exception',
    sql: `
WITH billed AS (
  SELECT i.*, sum(i.qty) OVER (PARTITION BY i.entity_code, i.po_no ORDER BY i.posting_date, i.invoice_id) AS billed_qty
  FROM ap_invoices i
  WHERE {scope:i} AND i.po_no IS NOT NULL
),
received AS (
  SELECT g.entity_code, g.po_no, sum(g.qty) AS received_qty
  FROM goods_receipts g
  WHERE {scope:g}
  GROUP BY g.entity_code, g.po_no
),
compared AS (
  SELECT i.*, p.unit_price AS po_price, g.received_qty,
         i.unit_price > round(p.unit_price * (1 + :price_pct / 100.0), 6) AND p.unit_price > 0
           AND coalesce(i.currency, p.currency, '') = coalesce(p.currency, i.currency, '') AS price_over,
         i.qty > 0 AND i.billed_qty > round(g.received_qty * (1 + :qty_pct / 100.0), 6) AS qty_over
  FROM billed i
  JOIN purchase_orders p ON p.entity_code = i.entity_code AND p.po_no = i.po_no
  LEFT JOIN received g ON g.entity_code = i.entity_code AND g.po_no = i.po_no
)
SELECT c.entity_code, 'ap_invoices' AS ref_type, c.invoice_id AS ref_id, coalesce(c.posting_date, c.invoice_date) AS event_date,
       c.vendor_invoice_no, c.po_no, c.amount_krw, c.currency, c.unit_price, c.po_price, c.qty, c.billed_qty, c.received_qty,
       c.price_over, c.qty_over, coalesce(v.vendor_name, c.vendor_id) AS vendor_name, coalesce(e.emp_name, c.created_by) AS creator_name
FROM compared c
LEFT JOIN vendors v ON v.entity_code = c.entity_code AND v.vendor_id = c.vendor_id
LEFT JOIN employees e ON e.entity_code = c.entity_code AND e.emp_id = c.created_by
WHERE c.price_over OR c.qty_over`,
    hit: (r, p) => {
      const pricePct = r.po_price > 0 && r.unit_price != null ? 100 * (r.unit_price / r.po_price - 1) : null;
      const reasons: string[] = [];
      if (r.price_over) reasons.push(`발주 단가는 ${price(r.po_price, r.currency)}인데 ${josa(price(r.unit_price, r.currency), '으로', '로')} 청구했습니다`);
      if (r.qty_over) reasons.push(`받은 수량은 ${dec(r.received_qty, 2)}인데 청구 수량은 ${r.billed_qty > r.qty ? '앞선 송장까지 더해 ' : ''}${dec(r.billed_qty, 2)}입니다`);
      const qtyPct = r.received_qty > 0 && r.billed_qty != null ? 100 * (r.billed_qty / r.received_qty - 1) : null;
      const what = r.price_over && r.qty_over ? '단가와 수량 모두 초과' : r.price_over ? `발주 단가보다 ${dec(pricePct as number)}% 높음` : qtyPct == null ? '받은 수량 없음' : `입고 수량보다 ${dec(qtyPct)}% 많음`;
      return {
        title: `${vendorOf(r)} 송장, ${what}`,
        summary: `${dateKo(r.event_date)}에 장부에 올린 ${vendorOf(r)}의 송장 ${won(r.amount_krw)}이 발주나 입고 기록과 맞지 않습니다. ${reasons.join('. ')}.`,
        party: r.vendor_name, amount: r.amount_krw,
        facts: [
          { label: '송장번호', value: r.vendor_invoice_no }, { label: '송장금액', value: r.amount_krw, format: 'krw' },
          { label: '청구 단가', value: r.unit_price, format: 'num', flag: !!r.price_over }, { label: '발주 단가', value: r.po_price, format: 'num' }, { label: `단가 차이(허용 ${p.price_pct}%)`, value: pricePct, format: 'pct', flag: !!r.price_over },
          { label: '청구 수량(누적)', value: r.billed_qty, format: 'num', flag: !!r.qty_over }, { label: '입고 수량', value: r.received_qty, format: 'num' },
          { label: `수량 차이(허용 ${p.qty_pct}%)`, value: qtyPct, format: 'pct', flag: !!r.qty_over },
          { label: '발주번호', value: r.po_no }, { label: '송장 작성자', value: r.creator_name },
        ],
      };
    },
  },
  {
    id: 'P2P-06', kind: 'exception',
    sql: `
SELECT p.entity_code, 'payments' AS ref_type, p.payment_id AS ref_id, substr(p.paid_at, 1, 10) AS event_date,
       p.paid_at, p.amount_krw, p.memo, coalesce(v.vendor_name, p.payee_name, p.vendor_id) AS vendor_name, coalesce(e.emp_name, p.created_by) AS emp_name, d.dept_name
FROM payments p
LEFT JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id
LEFT JOIN employees e ON e.entity_code = p.entity_code AND e.emp_id = p.created_by
LEFT JOIN departments d ON d.entity_code = e.entity_code AND d.dept_code = e.dept_code
WHERE {scope:p} AND p.created_by = p.approved_by AND p.amount_krw >= :min_krw`,
    hit: (r, p) => ({
      title: `${josa(r.emp_name, '이', '가')} 혼자 처리한 지급 ${won(r.amount_krw)}`,
      summary: `${dateTimeKo(r.paid_at)}에 ${josa(vendorOf(r), '으로', '로')} ${won(r.amount_krw)}을 보냈는데, 작성자와 승인자가 모두 ${r.emp_name}입니다.`,
      party: r.vendor_name, amount: r.amount_krw,
      facts: [
        { label: '지급 일시', value: r.paid_at, format: 'datetime' }, { label: '거래처', value: r.vendor_name }, { label: '지급금액', value: r.amount_krw, format: 'krw' }, { label: '기준 금액', value: p.min_krw as number, format: 'krw' },
        { label: '작성자', value: r.emp_name, flag: true }, { label: '승인자', value: r.emp_name, flag: true }, { label: '부서', value: r.dept_name }, { label: '메모', value: r.memo },
      ],
    }),
  },
  {
    // 시각 없이 날짜만 들어오는 ERP가 있어 날짜로 견준다. 숫자가 그대로면(하이픈만 고침) 계좌를 바꾼 것으로 보지 않는다.
    // 한 지급 앞에 변경이 여러 번이면 가장 늦은 변경을 보인다(max가 고른 행의 값이 함께 나온다).
    id: 'P2P-07', kind: 'exception',
    sql: `
SELECT p.entity_code, 'payments' AS ref_type, p.payment_id AS ref_id, substr(p.paid_at, 1, 10) AS event_date,
       p.paid_at, p.amount_krw, p.payee_name, p.created_by, max(c.changed_at) AS changed_at, c.old_value, c.new_value, c.changed_by,
       days_between(c.changed_at, p.paid_at) AS gap_days, coalesce(v.vendor_name, p.payee_name, p.vendor_id) AS vendor_name,
       coalesce(h.emp_name, c.changed_by) AS changer_name, coalesce(e.emp_name, p.created_by) AS creator_name, coalesce(a.emp_name, p.approved_by) AS approver_name
FROM payments p
JOIN vendor_changes c ON c.entity_code = p.entity_code AND c.vendor_id = p.vendor_id
LEFT JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id
LEFT JOIN employees h ON h.entity_code = p.entity_code AND h.emp_id = c.changed_by
LEFT JOIN employees e ON e.entity_code = p.entity_code AND e.emp_id = p.created_by
LEFT JOIN employees a ON a.entity_code = p.entity_code AND a.emp_id = p.approved_by
WHERE {scope:p} AND p.amount_krw >= :min_krw AND c.field = '계좌번호'
  AND digits(c.new_value) <> '' AND digits(c.new_value) IS NOT digits(c.old_value) AND digits(p.payee_account) = digits(c.new_value)
  AND days_between(c.changed_at, p.paid_at) BETWEEN 0 AND :days
GROUP BY p.entity_code, p.payment_id`,
    hit: (r, p) => {
      const same = r.changed_by != null && r.changed_by === r.created_by;
      return {
        title: `${vendorOf(r)}의 바뀐 계좌로 ${won(r.amount_krw)} 지급`,
        summary: `${r.changer_name ? `${who(r.changer_name)}${dateTimeKo(r.changed_at)}에 ${vendorOf(r)}의 계좌를 바꿨고` : `${vendorOf(r)}의 계좌가 ${dateTimeKo(r.changed_at)}에 바뀌었고`}, ${laterKo(r.gap_days)} ${dateTimeKo(r.paid_at, r.changed_at)}에 그 계좌로 ${won(r.amount_krw)}이 나갔습니다.${same ? ' 계좌를 바꾼 사람과 지급을 작성한 사람이 같습니다.' : ''}`,
        party: r.vendor_name, amount: r.amount_krw,
        facts: [
          { label: '계좌 변경', value: r.changed_at, format: 'datetime' }, { label: '바꾸기 전 계좌', value: maskAccount(r.old_value) }, { label: '바꾼 뒤 계좌', value: maskAccount(r.new_value), flag: true },
          { label: '지급 일시', value: r.paid_at, format: 'datetime', flag: true }, { label: `변경 뒤 지난 날(기준 ${p.days}일)`, value: r.gap_days, format: 'days', flag: true }, { label: '지급금액', value: r.amount_krw, format: 'krw', flag: true },
          { label: '받는 사람', value: r.payee_name }, { label: '계좌 변경자', value: r.changer_name, flag: same }, { label: '지급 작성자', value: r.creator_name, flag: same }, { label: '지급 승인자', value: r.approver_name },
        ],
      };
    },
  },
  {
    // 0으로만 채운 임시 계좌는 뺀다. 계좌를 바꾼 기록도 등록일도 없으면 오늘 찾은 것으로 본다.
    id: 'P2P-08', kind: 'exception',
    sql: `
WITH staff AS MATERIALIZED (
  SELECT e.entity_code, digits(e.bank_account) AS account, min(e.emp_id) AS emp_id, count(*) AS people
  FROM employees e
  WHERE {scope:e} AND trim(digits(e.bank_account), '0') <> ''
  GROUP BY e.entity_code, digits(e.bank_account)
),
suppliers AS MATERIALIZED (
  SELECT v.*, digits(v.bank_account) AS account
  FROM vendors v
  WHERE {scope:v}
)
SELECT m.entity_code, 'vendors' AS ref_type, m.vendor_id AS ref_id,
       coalesce((SELECT substr(max(c.changed_at), 1, 10) FROM vendor_changes c
                 WHERE c.entity_code = m.entity_code AND c.vendor_id = m.vendor_id AND c.field = '계좌번호' AND digits(c.new_value) = m.account),
                m.created_date, :today) AS event_date,
       coalesce(m.vendor_name, m.vendor_id) AS vendor_name, m.bank_name, m.bank_account, m.account_holder, m.created_date, m.created_by, m.status, s.emp_id, s.people,
       coalesce(e.emp_name, s.emp_id) AS emp_name, e.status AS emp_status, d.dept_name, coalesce(b.emp_name, m.created_by) AS creator_name,
       (SELECT sum(p.amount_krw) FROM payments p WHERE p.entity_code = m.entity_code AND p.vendor_id = m.vendor_id) AS paid_krw
FROM suppliers m
JOIN staff s ON s.entity_code = m.entity_code AND s.account = m.account
JOIN employees e ON e.entity_code = s.entity_code AND e.emp_id = s.emp_id
LEFT JOIN departments d ON d.entity_code = e.entity_code AND d.dept_code = e.dept_code
LEFT JOIN employees b ON b.entity_code = m.entity_code AND b.emp_id = m.created_by`,
    hit: (r) => {
      const person = `${r.dept_name ? `${r.dept_name} ` : ''}${r.emp_name}${r.people > 1 ? ` 외 ${r.people - 1}명` : ''}`;
      return {
        title: `${vendorOf(r)} 계좌가 ${r.emp_name}의 급여 계좌와 같음`,
        summary: `거래처 ${vendorOf(r)}에 등록된 계좌가 ${person}의 급여 계좌와 같습니다. ${r.paid_krw ? `지금까지 이 거래처에 나간 돈은 ${won(r.paid_krw)}입니다.` : '이 거래처에 나간 돈은 아직 없습니다.'}`,
        party: r.vendor_name, amount: r.paid_krw,
        facts: [
          { label: '거래처', value: r.vendor_name }, { label: '거래처 계좌', value: `${r.bank_name ? `${r.bank_name} ` : ''}${maskAccount(r.bank_account)}`, flag: true }, { label: '예금주', value: r.account_holder },
          { label: '계좌가 같은 임직원', value: person, flag: true }, { label: '재직 상태', value: r.emp_status }, { label: '지금까지 지급', value: r.paid_krw ?? 0, format: 'krw' },
          { label: '이 계좌를 쓴 날', value: r.event_date, format: 'date' }, { label: '거래처 등록일', value: r.created_date, format: 'date' }, { label: '거래처 등록자', value: r.creator_name, flag: r.created_by === r.emp_id }, { label: '거래 상태', value: r.status },
        ],
      };
    },
  },
  {
    // 등록일보다 앞선 발주는 세지 않는다. 시스템을 옮기며 등록일이 새로 찍힌 오래된 거래처가 걸리지 않게 하려는 것이다.
    id: 'P2P-09', kind: 'exception',
    sql: `
WITH early_orders AS (
  SELECT v.entity_code, v.vendor_id, p.po_date, p.amount_krw,
         sum(p.amount_krw) OVER (PARTITION BY v.entity_code, v.vendor_id ORDER BY p.po_date, p.po_no) AS running_krw
  FROM vendors v
  JOIN purchase_orders p ON p.entity_code = v.entity_code AND p.vendor_id = v.vendor_id
  WHERE {scope:v} AND coalesce(p.status, '') <> '취소'
    AND p.po_date BETWEEN v.created_date AND date(v.created_date, '+' || :days || ' days')
),
totals AS (
  SELECT entity_code, vendor_id, min(CASE WHEN running_krw > :min_krw THEN po_date END) AS crossed_date,
         count(*) AS order_count, sum(amount_krw) AS total_krw, min(po_date) AS first_date, max(po_date) AS last_date
  FROM early_orders
  GROUP BY entity_code, vendor_id
)
SELECT t.entity_code, 'vendors' AS ref_type, t.vendor_id AS ref_id, t.crossed_date AS event_date,
       t.order_count, t.total_krw, t.first_date, t.last_date, days_between(v.created_date, t.crossed_date) AS crossed_days,
       coalesce(v.vendor_name, v.vendor_id) AS vendor_name, v.created_date, v.category, v.ceo_name, coalesce(e.emp_name, v.created_by) AS creator_name
FROM totals t
JOIN vendors v ON v.entity_code = t.entity_code AND v.vendor_id = t.vendor_id
LEFT JOIN employees e ON e.entity_code = v.entity_code AND e.emp_id = v.created_by
WHERE t.crossed_date IS NOT NULL`,
    hit: (r, p) => ({
      title: `새 거래처 ${vendorOf(r)}에 발주 ${won(r.total_krw)}`,
      summary: `${josa(vendorOf(r), '은', '는')} ${dateKo(r.created_date)}에 등록한 거래처입니다. ${r.crossed_days === 0 ? '등록한 날' : `등록한 지 ${r.crossed_days}일 만에`} 발주 합계가 ${won(p.min_krw as number)}을 넘었고, 등록 뒤 ${p.days}일 안의 발주는 ${r.order_count}건, ${won(r.total_krw)}입니다.`,
      party: r.vendor_name, amount: r.total_krw,
      facts: [
        { label: '거래처 등록일', value: r.created_date, format: 'date', flag: true }, { label: '기준을 넘은 날', value: r.event_date, format: 'date' }, { label: `등록 뒤 지난 날(기준 ${p.days}일)`, value: r.crossed_days, format: 'days', flag: true },
        { label: '발주 합계', value: r.total_krw, format: 'krw', flag: true }, { label: '기준 금액', value: p.min_krw as number, format: 'krw' }, { label: '발주 건수', value: r.order_count, format: 'int' },
        { label: '첫 발주일', value: r.first_date, format: 'date' }, { label: '마지막 발주일', value: r.last_date, format: 'date' }, { label: '거래처 유형', value: r.category }, { label: '거래처 등록자', value: r.creator_name },
      ],
    }),
  },
  {
    // 원장에 상태가 바뀐 날이 없어 지금 상태로 본다. 그래서 문장에도 '지금'이라고 적는다.
    id: 'P2P-10', kind: 'exception',
    sql: `
SELECT p.entity_code, 'payments' AS ref_type, p.payment_id AS ref_id, substr(p.paid_at, 1, 10) AS event_date,
       p.paid_at, p.amount_krw, p.method, p.memo, coalesce(v.vendor_name, p.payee_name, v.vendor_id) AS vendor_name, v.status AS vendor_status, v.biz_no,
       coalesce(e.emp_name, p.created_by) AS creator_name, coalesce(a.emp_name, p.approved_by) AS approver_name
FROM payments p
JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id
LEFT JOIN employees e ON e.entity_code = p.entity_code AND e.emp_id = p.created_by
LEFT JOIN employees a ON a.entity_code = p.entity_code AND a.emp_id = p.approved_by
WHERE {scope:p} AND v.status IN ('거래중지', '휴업', '폐업') AND p.amount_krw > 0`,
    hit: (r) => ({
      title: `${r.vendor_status} 거래처 ${vendorOf(r)}에 ${won(r.amount_krw)} 지급`,
      summary: `${who(r.creator_name)}${dateKo(r.paid_at)}에 ${vendorOf(r)}에 ${won(r.amount_krw)}을 보냈는데, 이 거래처의 지금 상태는 ${r.vendor_status}입니다. 지급할 때도 같은 상태였는지 확인이 필요합니다.`,
      party: r.vendor_name, amount: r.amount_krw,
      facts: [
        { label: '거래처', value: r.vendor_name }, { label: '지금 거래 상태', value: r.vendor_status, flag: true }, { label: '사업자번호', value: r.biz_no }, { label: '지급 일시', value: r.paid_at, format: 'datetime' },
        { label: '지급금액', value: r.amount_krw, format: 'krw', flag: true }, { label: '지급 방법', value: r.method }, { label: '작성자', value: r.creator_name }, { label: '승인자', value: r.approver_name }, { label: '메모', value: r.memo },
      ],
    }),
  },
  {
    // 평균은 그 발주보다 앞선 발주만으로 구한다. 앞선 발주가 없거나 통화가 다르면 견주지 않는다.
    // month_no는 날짜를 달 수로 바꾼 값이다. 달력으로 몇 달 전 같은 날까지, 그날 자신은 빼고(0.01) 평균을 낸다.
    id: 'P2P-11', kind: 'exception',
    sql: `
WITH priced AS (
  SELECT p.entity_code, p.po_no, p.po_date, p.vendor_id, p.item_code, p.unit_price, p.qty, p.currency, p.amount_krw, p.requester_id,
         12 * substr(p.po_date, 1, 4) + substr(p.po_date, 6, 2) + substr(p.po_date, 9, 2) / 32.0 AS month_no
  FROM purchase_orders p
  WHERE {scope:p} AND p.vendor_id IS NOT NULL AND p.item_code IS NOT NULL AND p.unit_price > 0 AND coalesce(p.status, '') <> '취소'
),
compared AS (
  SELECT priced.*, avg(unit_price) OVER past AS avg_price, count(*) OVER past AS past_count, max(po_date) OVER past AS last_date
  FROM priced
  WINDOW past AS (PARTITION BY entity_code, vendor_id, item_code, currency ORDER BY month_no RANGE BETWEEN :months PRECEDING AND 0.01 PRECEDING)
)
SELECT c.entity_code, 'purchase_orders' AS ref_type, c.po_no AS ref_id, c.po_date AS event_date,
       c.unit_price, c.avg_price, 100.0 * (c.unit_price / c.avg_price - 1) AS rise_pct, c.past_count, c.last_date, c.qty, c.currency, c.amount_krw,
       coalesce(v.vendor_name, c.vendor_id) AS vendor_name, coalesce(t.item_name, c.item_code) AS item_name, coalesce(e.emp_name, c.requester_id) AS requester_name
FROM compared c
LEFT JOIN vendors v ON v.entity_code = c.entity_code AND v.vendor_id = c.vendor_id
LEFT JOIN items t ON t.entity_code = c.entity_code AND t.item_code = c.item_code
LEFT JOIN employees e ON e.entity_code = c.entity_code AND e.emp_id = c.requester_id
WHERE c.amount_krw >= :min_krw AND c.unit_price > round(c.avg_price * (1 + :pct / 100.0), 6)`,
    hit: (r, p) => ({
      title: `${r.item_name} 단가가 ${dec(r.rise_pct)}% 오름`,
      summary: `${who(r.requester_name)}${dateKo(r.event_date)}에 ${vendorOf(r)}에 ${josa(r.item_name, '을', '를')} 단가 ${josa(price(r.unit_price, r.currency), '으로', '로')} 발주했습니다. 지난 ${p.months}개월 평균 ${price(r.avg_price, r.currency)}보다 ${dec(r.rise_pct)}% 높습니다.`,
      party: r.vendor_name, amount: r.amount_krw,
      facts: [
        { label: '거래처', value: r.vendor_name }, { label: '품목', value: r.item_name }, { label: '이번 단가', value: r.unit_price, format: 'num', flag: true }, { label: `지난 ${p.months}개월 평균 단가`, value: r.avg_price, format: 'num' },
        { label: '상승률', value: r.rise_pct, format: 'pct', flag: true }, { label: '기준 상승률', value: p.pct as number, format: 'pct' }, { label: '견준 발주 건수', value: r.past_count, format: 'int' }, { label: '직전 발주일', value: r.last_date, format: 'date' },
        { label: '발주 수량', value: r.qty, format: 'num' }, { label: '발주금액', value: r.amount_krw, format: 'krw' },
      ],
    }),
  },
  {
    // 나눠 받는 발주는 첫 입고일을 기준으로 본다. 입고 기록이 없으면 아직 받지 않은 것으로 보되, 입고를 잡지 않는 용역과 뜻을 모르는 품목군은 뺀다.
    // 발주번호가 없는 송장은 입고를 찾을 수 없어 P2P-02에 맡긴다.
    id: 'P2P-12', kind: 'exception',
    sql: `
WITH matched AS (
  SELECT p.entity_code, p.payment_id, p.paid_at, p.amount_krw, p.vendor_id, p.payee_name, p.memo, p.created_by, p.approved_by, i.po_no, i.vendor_invoice_no,
         (SELECT min(g.gr_date) FROM goods_receipts g WHERE g.entity_code = i.entity_code AND g.po_no = i.po_no) AS first_receipt
  FROM payments p
  JOIN ap_invoices i ON i.entity_code = p.entity_code AND i.invoice_id = p.invoice_id
  WHERE {scope:p} AND p.amount_krw >= :min_krw AND trim(i.po_no) <> ''
)
SELECT m.entity_code, 'payments' AS ref_type, m.payment_id AS ref_id, substr(m.paid_at, 1, 10) AS event_date,
       m.paid_at, m.amount_krw, m.memo, m.po_no, m.vendor_invoice_no, m.first_receipt, days_between(m.paid_at, m.first_receipt) AS early_days,
       o.po_date, o.delivery_due, coalesce(t.item_name, o.item_code) AS item_name, coalesce(v.vendor_name, m.payee_name, m.vendor_id) AS vendor_name,
       coalesce(e.emp_name, m.created_by) AS creator_name, coalesce(a.emp_name, m.approved_by) AS approver_name
FROM matched m
LEFT JOIN purchase_orders o ON o.entity_code = m.entity_code AND o.po_no = m.po_no
LEFT JOIN items t ON t.entity_code = o.entity_code AND t.item_code = o.item_code
LEFT JOIN vendors v ON v.entity_code = m.entity_code AND v.vendor_id = m.vendor_id
LEFT JOIN employees e ON e.entity_code = m.entity_code AND e.emp_id = m.created_by
LEFT JOIN employees a ON a.entity_code = m.entity_code AND a.emp_id = m.approved_by
WHERE m.first_receipt > substr(m.paid_at, 1, 10)
   OR (m.first_receipt IS NULL AND coalesce(t.item_group, '') IN ('', '원자재', '부품', '반제품', '제품', '상품', '소모품'))`,
    hit: (r, p) => ({
      title: r.first_receipt ? `${vendorOf(r)}에 입고 ${r.early_days}일 전 ${won(r.amount_krw)} 지급` : `${vendorOf(r)}에 입고 없이 ${won(r.amount_krw)} 지급`,
      summary: `${who(r.creator_name)}${dateKo(r.paid_at)}에 ${vendorOf(r)}에 ${won(r.amount_krw)}을 보냈는데, ${r.first_receipt ? `물건은 ${r.early_days}일 뒤인 ${dateKo(r.first_receipt, r.paid_at)}에 들어왔습니다.` : '아직 입고 기록이 없습니다.'}`,
      party: r.vendor_name, amount: r.amount_krw,
      facts: [
        { label: '지급 일시', value: r.paid_at, format: 'datetime', flag: true }, { label: '첫 입고일', value: r.first_receipt ? dateKo(r.first_receipt) : '입고 기록 없음', flag: true }, { label: '지급금액', value: r.amount_krw, format: 'krw' }, { label: '기준 금액', value: p.min_krw as number, format: 'krw' },
        { label: '거래처', value: r.vendor_name }, { label: '품목', value: r.item_name }, { label: '발주번호', value: r.po_no }, { label: '납기일', value: r.delivery_due, format: 'date' }, { label: '작성자와 승인자', value: `${r.creator_name ?? '모름'}, ${r.approver_name ?? '없음'}` }, { label: '메모', value: r.memo },
      ],
    }),
  },
  {
    id: 'P2P-13', kind: 'exception',
    sql: `
WITH dated AS MATERIALIZED (
  SELECT p.entity_code, p.po_no, p.po_date, p.vendor_id, p.item_code, p.amount_krw, p.requester_id, p.approver_id, p.approved_at,
         (SELECT min(i.invoice_date) FROM ap_invoices i WHERE i.entity_code = p.entity_code AND i.po_no = p.po_no) AS first_invoice,
         (SELECT min(g.gr_date) FROM goods_receipts g WHERE g.entity_code = p.entity_code AND g.po_no = p.po_no) AS first_receipt
  FROM purchase_orders p
  WHERE {scope:p} AND p.amount_krw >= :min_krw AND coalesce(p.status, '') <> '취소'
)
SELECT d.entity_code, 'purchase_orders' AS ref_type, d.po_no AS ref_id, d.po_date AS event_date,
       d.amount_krw, d.approved_at, d.first_invoice, d.first_receipt, d.first_invoice < d.po_date AS invoice_first, d.first_receipt < d.po_date AS receipt_first,
       days_between(min(coalesce(d.first_invoice, d.first_receipt), coalesce(d.first_receipt, d.first_invoice)), d.po_date) AS late_days,
       coalesce(v.vendor_name, d.vendor_id) AS vendor_name, coalesce(t.item_name, d.item_code) AS item_name,
       coalesce(r.emp_name, d.requester_id) AS requester_name, coalesce(a.emp_name, d.approver_id) AS approver_name
FROM dated d
LEFT JOIN vendors v ON v.entity_code = d.entity_code AND v.vendor_id = d.vendor_id
LEFT JOIN items t ON t.entity_code = d.entity_code AND t.item_code = d.item_code
LEFT JOIN employees r ON r.entity_code = d.entity_code AND r.emp_id = d.requester_id
LEFT JOIN employees a ON a.entity_code = d.entity_code AND a.emp_id = d.approver_id
WHERE d.first_invoice < d.po_date OR d.first_receipt < d.po_date`,
    hit: (r, p) => {
      const invoice = r.invoice_first ? `송장은 ${dateKo(r.first_invoice)}에 작성됐는데` : '';
      const receipt = r.receipt_first ? `물건은 ${dateKo(r.first_receipt)}에 들어왔${invoice ? '고 ' : '는데'}` : '';
      return {
        title: `${vendorOf(r)} 발주서가 ${r.late_days}일 늦음`,
        summary: `${receipt}${invoice}, ${who(r.requester_name)}${dateKo(r.event_date)}에야 ${vendorOf(r)}에 ${won(r.amount_krw)} 발주서를 냈습니다.`,
        party: r.vendor_name, amount: r.amount_krw,
        facts: [
          { label: '발주일', value: r.event_date, format: 'date', flag: true }, { label: '첫 입고일', value: r.first_receipt, format: 'date', flag: !!r.receipt_first }, { label: '첫 송장 작성일', value: r.first_invoice, format: 'date', flag: !!r.invoice_first },
          { label: '늦은 날', value: r.late_days, format: 'days', flag: true }, { label: '발주금액', value: r.amount_krw, format: 'krw' }, { label: '기준 금액', value: p.min_krw as number, format: 'krw' }, { label: '품목', value: r.item_name },
          { label: '요청자', value: r.requester_name }, { label: '승인자', value: r.approver_name }, { label: '승인 일시', value: r.approved_at, format: 'datetime' },
        ],
      };
    },
  },
  {
    id: 'P2P-14', kind: 'exception',
    sql: `
SELECT p.entity_code, 'purchase_orders' AS ref_type, p.po_no AS ref_id, p.po_date AS event_date,
       p.amount_krw, p.bid_count, p.contract_method, coalesce(v.vendor_name, p.vendor_id) AS vendor_name, coalesce(t.item_name, p.item_code) AS item_name,
       coalesce(r.emp_name, p.requester_id) AS requester_name, coalesce(a.emp_name, p.approver_id) AS approver_name
FROM purchase_orders p
LEFT JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id
LEFT JOIN items t ON t.entity_code = p.entity_code AND t.item_code = p.item_code
LEFT JOIN employees r ON r.entity_code = p.entity_code AND r.emp_id = p.requester_id
LEFT JOIN employees a ON a.entity_code = p.entity_code AND a.emp_id = p.approver_id
WHERE {scope:p} AND p.contract_method = '경쟁입찰' AND p.bid_count = 1 AND p.amount_krw >= :min_krw AND coalesce(p.status, '') <> '취소'`,
    hit: (r, p) => ({
      title: `${vendorOf(r)}만 참여한 입찰 ${won(r.amount_krw)}`,
      summary: `${who(r.requester_name)}${dateKo(r.event_date)}에 경쟁입찰로 ${won(r.amount_krw)}을 발주했는데, 입찰에 참여한 업체는 ${vendorOf(r)} 한 곳뿐이었습니다.`,
      party: r.vendor_name, amount: r.amount_krw,
      facts: [
        { label: '계약 방식', value: r.contract_method }, { label: '입찰 참여 업체 수', value: r.bid_count, format: 'int', flag: true }, { label: '발주금액', value: r.amount_krw, format: 'krw', flag: true }, { label: '기준 금액', value: p.min_krw as number, format: 'krw' },
        { label: '거래처', value: r.vendor_name }, { label: '품목', value: r.item_name }, { label: '요청자', value: r.requester_name }, { label: '승인자', value: r.approver_name },
      ],
    }),
  },
  {
    id: 'P2P-15', kind: 'metric',
    sql: `
SELECT p.entity_code, m.month,
       100.0 * sum(CASE WHEN p.contract_method = '수의계약' THEN p.amount_krw ELSE 0 END) / sum(p.amount_krw) AS value,
       sum(CASE WHEN p.contract_method = '수의계약' THEN p.amount_krw ELSE 0 END) AS num, sum(p.amount_krw) AS den,
       sum(CASE WHEN p.contract_method = '수의계약' THEN 1 ELSE 0 END) AS n
FROM run_months m
JOIN purchase_orders p ON p.po_date BETWEEN m.from3 AND m.month_end
WHERE {scope:p} AND coalesce(p.status, '') <> '취소'
GROUP BY p.entity_code, m.month
HAVING sum(p.amount_krw) > 0`,
    hit: (r) => ({
      title: `수의계약 비중 ${r.value.toFixed(1)}%`,
      summary: `최근 3개월 발주 ${won(r.den)} 가운데 ${won(r.num)}(${r.n}건)이 경쟁 없는 수의계약입니다.`,
      amount: r.num,
      facts: [{ label: '수의계약 비중', value: r.value, format: 'pct', flag: true }, { label: '수의계약 금액', value: r.num, format: 'krw' }, { label: '전체 발주금액', value: r.den, format: 'krw' }, { label: '수의계약 건수', value: r.n, format: 'int' }],
    }),
  },
];

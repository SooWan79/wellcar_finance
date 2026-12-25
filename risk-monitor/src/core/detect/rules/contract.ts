// 계약(CTR)과 컴플라이언스(CMP) 지표
import { dateKo, dec, josa, won } from '../../format.ts';
import type { Rule, RuleRow } from './types.ts';

/** '김지후가 ' 또는 이름을 모르면 빈 글자 */
const who = (name: string | null): string => (name ? `${josa(name, '이', '가')} ` : '');
const vendorOf = (r: RuleRow): string => r.vendor_name ?? '이름 없는 거래처';
/** 계약명이 '계약'으로 끝나면 되풀이하지 않는다. 계약명이 없으면 번호로 부른다 */
const contractOf = (r: RuleRow): string => (r.contract_title ? `'${r.contract_title}'${/계약(서)?$/.test(r.contract_title) ? '' : ' 계약'}` : `계약 ${r.contract_no}`);
const price = (v: number, currency: string | null): string => (currency === 'KRW' ? `${dec(v, 2)}원` : `${dec(v, 2)}${currency ? ` ${currency}` : ''}`);

export const RULES: Rule[] = [
  {
    // 자동 갱신 여부가 비어 있으면 갱신 조항이 없는 것으로 본다. 만료일 당일의 발주는 계약 안이다.
    id: 'CTR-01', kind: 'exception',
    sql: `
SELECT p.entity_code, 'purchase_orders' AS ref_type, p.po_no AS ref_id, p.po_date AS event_date,
       p.amount_krw, p.contract_no, c.title AS contract_title, c.end_date, days_between(c.end_date, p.po_date) AS late_days,
       coalesce(v.vendor_name, p.vendor_id) AS vendor_name, coalesce(r.emp_name, p.requester_id) AS requester_name, coalesce(o.emp_name, c.owner_id) AS owner_name
FROM purchase_orders p
JOIN contracts c ON c.entity_code = p.entity_code AND c.contract_no = p.contract_no
LEFT JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id
LEFT JOIN employees r ON r.entity_code = p.entity_code AND r.emp_id = p.requester_id
LEFT JOIN employees o ON o.entity_code = c.entity_code AND o.emp_id = c.owner_id
WHERE {scope:p} AND coalesce(p.status, '') <> '취소' AND coalesce(c.auto_renew, 0) = 0 AND p.po_date > c.end_date`,
    hit: (r) => ({
      title: `${vendorOf(r)} 발주, 계약 끝난 지 ${r.late_days}일`,
      summary: `${who(r.requester_name)}${dateKo(r.event_date)}에 ${vendorOf(r)}에 ${won(r.amount_krw)}을 발주했는데, 근거인 ${josa(contractOf(r), '은', '는')} ${dateKo(r.end_date)}에 끝났고 자동 갱신 조항이 없습니다.`,
      party: r.vendor_name, amount: r.amount_krw,
      facts: [
        { label: '계약번호', value: r.contract_no }, { label: '계약명', value: r.contract_title }, { label: '계약 만료일', value: r.end_date, format: 'date', flag: true }, { label: '발주일', value: r.event_date, format: 'date', flag: true },
        { label: '만료 뒤 지난 날', value: r.late_days, format: 'days', flag: true }, { label: '발주금액', value: r.amount_krw, format: 'krw' }, { label: '거래처', value: r.vendor_name }, { label: '요청자', value: r.requester_name }, { label: '계약 담당자', value: r.owner_name },
      ],
    }),
  },
  {
    // 체결일이 비어 있는 계약은 서명 전인지 자료가 빠진 것인지 알 수 없어 걸지 않는다.
    id: 'CTR-02', kind: 'exception',
    sql: `
SELECT p.entity_code, 'purchase_orders' AS ref_type, p.po_no AS ref_id, p.po_date AS event_date,
       p.amount_krw, p.contract_no, c.title AS contract_title, c.contract_type, c.signed_date, days_between(p.po_date, c.signed_date) AS early_days, v.subcontract,
       coalesce(v.vendor_name, p.vendor_id) AS vendor_name, coalesce(r.emp_name, p.requester_id) AS requester_name, coalesce(o.emp_name, c.owner_id) AS owner_name
FROM purchase_orders p
JOIN contracts c ON c.entity_code = p.entity_code AND c.contract_no = p.contract_no
LEFT JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id
LEFT JOIN employees r ON r.entity_code = p.entity_code AND r.emp_id = p.requester_id
LEFT JOIN employees o ON o.entity_code = c.entity_code AND o.emp_id = c.owner_id
WHERE {scope:p} AND coalesce(p.status, '') <> '취소' AND p.po_date < c.signed_date`,
    hit: (r) => ({
      title: `${vendorOf(r)} 발주, 계약 서명 ${r.early_days}일 전`,
      summary: `${who(r.requester_name)}${dateKo(r.event_date)}에 ${vendorOf(r)}에 ${won(r.amount_krw)}을 발주했는데, ${josa(contractOf(r), '은', '는')} ${r.early_days}일 뒤인 ${dateKo(r.signed_date, r.event_date)}에 서명했습니다.`,
      party: r.vendor_name, amount: r.amount_krw,
      facts: [
        { label: '계약번호', value: r.contract_no }, { label: '계약명', value: r.contract_title }, { label: '발주일', value: r.event_date, format: 'date', flag: true }, { label: '계약 체결일', value: r.signed_date, format: 'date', flag: true },
        { label: '서명보다 앞선 날', value: r.early_days, format: 'days', flag: true }, { label: '발주금액', value: r.amount_krw, format: 'krw' }, { label: '계약 유형', value: r.contract_type }, { label: '하도급 거래', value: r.subcontract ? '예' : '아니요' },
        { label: '요청자', value: r.requester_name }, { label: '계약 담당자', value: r.owner_name },
      ],
    }),
  },
  {
    // 오늘 끝나는 계약까지 넣고, 이미 끝난 계약은 뺀다(그 뒤의 발주는 CTR-01이 잡는다).
    id: 'CTR-03', kind: 'exception',
    sql: `
SELECT c.entity_code, 'contracts' AS ref_type, c.contract_no AS ref_id, date(c.end_date, '-' || :days || ' days') AS event_date,
       c.contract_no, c.title AS contract_title, c.contract_type, c.amount_krw, c.start_date, c.end_date, days_between(:today, c.end_date) AS days_left,
       coalesce(v.vendor_name, c.vendor_id) AS vendor_name, coalesce(o.emp_name, c.owner_id) AS owner_name, o.status AS owner_status
FROM contracts c
LEFT JOIN vendors v ON v.entity_code = c.entity_code AND v.vendor_id = c.vendor_id
LEFT JOIN employees o ON o.entity_code = c.entity_code AND o.emp_id = c.owner_id
WHERE {scope:c} AND c.status = '유효' AND coalesce(c.auto_renew, 0) = 0
  AND c.end_date BETWEEN :today AND date(:today, '+' || :days || ' days')`,
    hit: (r, p) => ({
      title: `${vendorOf(r)} 계약, ${r.days_left === 0 ? '오늘 끝남' : `${r.days_left}일 뒤 끝남`}`,
      summary: `${josa(vendorOf(r), '과', '와')} 맺은 ${josa(contractOf(r), '이', '가')} ${dateKo(r.end_date)}에 끝나는데 자동 갱신 조항이 없습니다.${r.owner_name ? ` 담당자는 ${r.owner_name}입니다.` : ' 등록된 담당자가 없습니다.'}`,
      party: r.vendor_name, amount: r.amount_krw,
      facts: [
        { label: '계약번호', value: r.contract_no }, { label: '계약명', value: r.contract_title }, { label: '계약 유형', value: r.contract_type }, { label: '계약 만료일', value: r.end_date, format: 'date', flag: true }, { label: '남은 날', value: r.days_left, format: 'days', flag: true },
        { label: '알림 기준', value: p.days as number, format: 'days' }, { label: '자동 갱신', value: '없음', flag: true }, { label: '계약금액', value: r.amount_krw, format: 'krw' }, { label: '담당자', value: r.owner_name }, { label: '담당자 재직 상태', value: r.owner_status, flag: r.owner_status === '퇴직' },
      ],
    }),
  },
  {
    // 품목이나 통화가 계약과 다른 발주는 단가를 견줄 수 없어 뺀다. 한쪽이 비어 있으면 같은 것으로 본다.
    id: 'CTR-04', kind: 'exception',
    sql: `
SELECT p.entity_code, 'purchase_orders' AS ref_type, p.po_no AS ref_id, p.po_date AS event_date,
       p.amount_krw, p.qty, p.unit_price, c.unit_price AS contract_price, coalesce(p.currency, c.currency) AS currency,
       100.0 * (p.unit_price / c.unit_price - 1) AS over_pct, p.amount_krw * (1 - c.unit_price / p.unit_price) AS over_krw,
       p.contract_no, c.title AS contract_title, coalesce(t.item_name, p.item_code) AS item_name,
       coalesce(v.vendor_name, p.vendor_id) AS vendor_name, coalesce(r.emp_name, p.requester_id) AS requester_name, coalesce(a.emp_name, p.approver_id) AS approver_name
FROM purchase_orders p
JOIN contracts c ON c.entity_code = p.entity_code AND c.contract_no = p.contract_no
LEFT JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id
LEFT JOIN items t ON t.entity_code = p.entity_code AND t.item_code = p.item_code
LEFT JOIN employees r ON r.entity_code = p.entity_code AND r.emp_id = p.requester_id
LEFT JOIN employees a ON a.entity_code = p.entity_code AND a.emp_id = p.approver_id
WHERE {scope:p} AND coalesce(p.status, '') <> '취소' AND c.unit_price > 0
  AND coalesce(p.item_code, c.item_code, '') = coalesce(c.item_code, p.item_code, '')
  AND coalesce(p.currency, c.currency, '') = coalesce(c.currency, p.currency, '')
  AND p.unit_price > round(c.unit_price * (1 + :pct / 100.0), 6)`,
    hit: (r, p) => ({
      title: `${vendorOf(r)} 단가, 계약보다 ${dec(r.over_pct)}% 높음`,
      summary: `${who(r.requester_name)}${dateKo(r.event_date)}에 ${vendorOf(r)}에 ${r.item_name ? `${josa(r.item_name, '을', '를')} ` : ''}단가 ${josa(price(r.unit_price, r.currency), '으로', '로')} 발주했습니다. 계약 단가 ${price(r.contract_price, r.currency)}보다 ${dec(r.over_pct)}% 높아 ${won(r.over_krw)}을 더 내게 됩니다.`,
      party: r.vendor_name, amount: r.amount_krw,
      facts: [
        { label: '계약 단가', value: r.contract_price, format: 'num' }, { label: '발주 단가', value: r.unit_price, format: 'num', flag: true }, { label: '계약 대비', value: r.over_pct, format: 'pct', flag: true }, { label: '허용 차이', value: p.pct as number, format: 'pct' },
        { label: '더 내는 금액', value: r.over_krw, format: 'krw', flag: true }, { label: '발주금액', value: r.amount_krw, format: 'krw' }, { label: '발주 수량', value: r.qty, format: 'num' }, { label: '계약번호', value: r.contract_no }, { label: '품목', value: r.item_name }, { label: '승인자', value: r.approver_name },
      ],
    }),
  },
  {
    // 받은 날: 나눠 받는 발주는 송장 작성일까지의 마지막 입고일로 본다. 송장이 먼저 왔으면 첫 입고일이다. 입고 기록이 없으면 기한이 시작되지 않는다.
    // 지급한 날: 나눠 지급했으면 송장금액을 다 채운 날이다. 원장에 지급완료로만 적혀 있고 지급 기록이 없으면 늦었는지 알 수 없어 걸지 않는다.
    id: 'CMP-01', kind: 'exception',
    sql: `
WITH received AS (
  SELECT i.entity_code, i.invoice_id, i.vendor_id, i.vendor_invoice_no, i.po_no, i.invoice_date, i.amount_krw, i.status,
         coalesce(max(CASE WHEN g.gr_date <= i.invoice_date THEN g.gr_date END), min(g.gr_date)) AS received_date
  FROM ap_invoices i
  JOIN entities n ON n.entity_code = i.entity_code AND n.country = 'KR'
  JOIN vendors v ON v.entity_code = i.entity_code AND v.vendor_id = i.vendor_id AND v.subcontract = 1
  JOIN goods_receipts g ON g.entity_code = i.entity_code AND g.po_no = i.po_no
  WHERE {scope:i} AND i.amount_krw > 0
  GROUP BY i.entity_code, i.invoice_id
),
paid AS (
  SELECT p.entity_code, p.invoice_id, substr(p.paid_at, 1, 10) AS paid_date,
         sum(p.amount_krw) OVER (PARTITION BY p.entity_code, p.invoice_id ORDER BY p.paid_at, p.payment_id) AS running_krw
  FROM payments p
  WHERE {scope:p} AND p.invoice_id IS NOT NULL
),
settled AS (
  SELECT r.entity_code, r.invoice_id, r.vendor_id, r.vendor_invoice_no, r.po_no, r.invoice_date, r.amount_krw, r.status, r.received_date,
         coalesce(max(p.running_krw), 0) AS paid_krw,
         coalesce(min(CASE WHEN p.running_krw >= r.amount_krw THEN p.paid_date END), CASE WHEN r.status = '지급완료' THEN max(p.paid_date) END) AS settled_date
  FROM received r
  LEFT JOIN paid p ON p.entity_code = r.entity_code AND p.invoice_id = r.invoice_id
  GROUP BY r.entity_code, r.invoice_id
)
SELECT s.entity_code, 'ap_invoices' AS ref_type, s.invoice_id AS ref_id, date(s.received_date, '+' || (:days + 1) || ' days') AS event_date,
       s.vendor_invoice_no, s.po_no, s.invoice_date, s.amount_krw, s.paid_krw, s.status, s.received_date, s.settled_date,
       days_between(s.received_date, coalesce(s.settled_date, :today)) AS elapsed_days, coalesce(v.vendor_name, s.vendor_id) AS vendor_name
FROM settled s
JOIN vendors v ON v.entity_code = s.entity_code AND v.vendor_id = s.vendor_id
WHERE (s.settled_date >= date(:today, '-90 days') OR (s.settled_date IS NULL AND coalesce(s.status, '') IN ('', '미지급', '보류')))  -- 늦게라도 다 준 건은 석 달까지만 보여 준다
  AND days_between(s.received_date, coalesce(s.settled_date, :today)) > :days`,
    hit: (r, p) => {
      const over = r.elapsed_days - (p.days as number);
      const result = r.settled_date ? `대금 ${won(r.amount_krw)}은 ${r.elapsed_days}일이 지난 ${dateKo(r.settled_date, r.received_date)}에 지급을 마쳤습니다.`
        : r.paid_krw > 0 ? `${r.elapsed_days}일이 지나도록 대금 ${won(r.amount_krw)} 가운데 ${won(r.paid_krw)}만 지급했습니다.`
          : `${r.elapsed_days}일이 지나도록 대금 ${won(r.amount_krw)}을 지급하지 않았습니다.`;
      return {
        title: `${vendorOf(r)} 하도급 대금 ${r.settled_date ? `${over}일 늦게 지급` : `미지급, 기한 ${over}일 지남`}`,
        summary: `${dateKo(r.received_date)}에 ${vendorOf(r)}의 물건을 받았는데, ${result}`,
        party: r.vendor_name, amount: r.amount_krw,
        facts: [
          { label: '거래처', value: r.vendor_name }, { label: '송장번호', value: r.vendor_invoice_no }, { label: '물건을 받은 날', value: r.received_date, format: 'date' }, { label: '지급을 마친 날', value: r.settled_date ?? '아직 마치지 않음', flag: true },
          { label: '받은 뒤 지난 날', value: r.elapsed_days, format: 'days', flag: true }, { label: '지급 기한', value: p.days as number, format: 'days' }, { label: '송장금액', value: r.amount_krw, format: 'krw' }, { label: '지급한 금액', value: r.paid_krw, format: 'krw' }, { label: '지급 상태', value: r.status }, { label: '발주번호', value: r.po_no },
        ],
      };
    },
  },
  {
    // 법인격 표기와 띄어쓰기를 뗀 이름으로 견준다. 이름만 같은 다른 회사일 수 있어 국가를 함께 보인다.
    // 마지막 거래일도 등록일도 없으면 오늘 찾은 것으로 본다.
    id: 'CMP-02', kind: 'exception',
    sql: `
WITH listed AS MATERIALIZED (
  SELECT norm_name(party_name) AS name_key, group_concat(DISTINCT reason) AS reasons, group_concat(DISTINCT country) AS list_country,
         min(listed_date) AS listed_date, min(party_name) AS listed_name
  FROM watchlist
  WHERE norm_name(party_name) <> ''
  GROUP BY norm_name(party_name)
),
parties AS (
  SELECT v.entity_code, 'vendors' AS ref_type, v.vendor_id AS ref_id, v.vendor_name AS party_name, v.country, v.created_date, v.status, w.*,
         (SELECT max(p.po_date) FROM purchase_orders p WHERE p.entity_code = v.entity_code AND p.vendor_id = v.vendor_id
            AND coalesce(p.status, '') <> '취소') AS last_order,
         (SELECT substr(max(p.paid_at), 1, 10) FROM payments p WHERE p.entity_code = v.entity_code AND p.vendor_id = v.vendor_id) AS last_trade,
         (SELECT sum(p.amount_krw) FROM payments p WHERE p.entity_code = v.entity_code AND p.vendor_id = v.vendor_id AND p.paid_at >= date(:today, '-1 year')) AS year_krw
  FROM vendors v
  JOIN listed w ON w.name_key = norm_name(v.vendor_name)
  WHERE {scope:v}
  UNION ALL
  SELECT c.entity_code, 'customers', c.customer_id, c.customer_name, c.country, c.created_date, c.status, w.*,
         (SELECT max(s.so_date) FROM sales_orders s WHERE s.entity_code = c.entity_code AND s.customer_id = c.customer_id AND coalesce(s.status, '') <> '취소'),
         (SELECT max(a.revenue_date) FROM ar_invoices a WHERE a.entity_code = c.entity_code AND a.customer_id = c.customer_id),
         (SELECT sum(a.amount_krw) FROM ar_invoices a WHERE a.entity_code = c.entity_code AND a.customer_id = c.customer_id AND a.revenue_date >= date(:today, '-1 year'))
  FROM customers c
  JOIN listed w ON w.name_key = norm_name(c.customer_name)
  WHERE {scope:c}
)
SELECT p.*, nullif(max(coalesce(p.last_order, ''), coalesce(p.last_trade, '')), '') AS last_date,
       coalesce(nullif(max(coalesce(p.last_order, ''), coalesce(p.last_trade, '')), ''), p.created_date, :today) AS event_date
FROM parties p`,
    hit: (r) => {
      const kind = r.ref_type === 'vendors' ? '거래처' : '고객';
      const flow = r.ref_type === 'vendors' ? '지급한 금액' : '매출';
      const reasons = String(r.reasons ?? '').split(',').filter(Boolean).join(', ');
      return {
        title: `${kind} ${r.party_name}, 주의 명단과 이름 같음`,
        summary: `${kind} ${r.party_name}의 이름이 제재나 주의 명단에 오른 ${josa(`'${r.listed_name}'`, '과', '와')} 같습니다${reasons ? `(등재 사유: ${reasons})` : ''}. ${r.last_date ? `마지막 거래일은 ${dateKo(r.last_date)}이고 최근 1년 ${josa(flow, '은', '는')} ${won(r.year_krw ?? 0)}입니다.` : '거래 기록은 아직 없습니다.'}`,
        party: r.party_name, amount: r.year_krw,
        facts: [
          { label: kind, value: r.party_name, flag: true }, { label: '명단에 오른 이름', value: r.listed_name, flag: true }, { label: '등재 사유', value: reasons || null, flag: true }, { label: '등재일', value: r.listed_date, format: 'date' },
          { label: `${kind} 국가`, value: r.country }, { label: '명단의 국가', value: r.list_country }, { label: '마지막 거래일', value: r.last_date, format: 'date' }, { label: `최근 1년 ${flow}`, value: r.year_krw ?? 0, format: 'krw' }, { label: '거래 상태', value: r.status },
        ],
      };
    },
  },
  {
    // '경쟁 없이'는 수의계약만 뜻한다. 단가계약은 앞서 단가를 정해 둔 것이라 넣지 않는다.
    id: 'CMP-03', kind: 'exception',
    sql: `
SELECT p.entity_code, 'purchase_orders' AS ref_type, p.po_no AS ref_id, p.po_date AS event_date,
       p.amount_krw, p.contract_method, p.contract_no, coalesce(v.vendor_name, v.vendor_id) AS vendor_name, coalesce(t.item_name, p.item_code) AS item_name,
       coalesce(r.emp_name, p.requester_id) AS requester_name, coalesce(a.emp_name, p.approver_id) AS approver_name
FROM purchase_orders p
JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id
LEFT JOIN items t ON t.entity_code = p.entity_code AND t.item_code = p.item_code
LEFT JOIN employees r ON r.entity_code = p.entity_code AND r.emp_id = p.requester_id
LEFT JOIN employees a ON a.entity_code = p.entity_code AND a.emp_id = p.approver_id
WHERE {scope:p} AND v.related_party = 1 AND p.contract_method = '수의계약' AND p.amount_krw >= :min_krw AND coalesce(p.status, '') <> '취소'`,
    hit: (r, p) => ({
      title: `특수관계 ${josa(vendorOf(r), '과', '와')} 수의계약 ${won(r.amount_krw)}`,
      summary: `${who(r.requester_name)}${dateKo(r.event_date)}에 특수관계자인 ${vendorOf(r)}에 ${won(r.amount_krw)}을 경쟁 없이 수의계약으로 발주했습니다.`,
      party: r.vendor_name, amount: r.amount_krw,
      facts: [
        { label: '거래처', value: r.vendor_name }, { label: '특수관계자', value: '예', flag: true }, { label: '계약 방식', value: r.contract_method, flag: true }, { label: '발주금액', value: r.amount_krw, format: 'krw', flag: true }, { label: '기준 금액', value: p.min_krw as number, format: 'krw' },
        { label: '품목', value: r.item_name }, { label: '계약번호', value: r.contract_no }, { label: '요청자', value: r.requester_name }, { label: '승인자', value: r.approver_name },
      ],
    }),
  },
];

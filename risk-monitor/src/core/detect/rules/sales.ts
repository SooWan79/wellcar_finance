// 매출과 채권(O2C) 지표
import { dateKo, josa, laterKo, monthKo, pct, won } from '../../format.ts';
import type { Rule, RuleRow } from './types.ts';

/** 아직 다 받지 못한 채권. 변환표에 없어 뜻을 모르는 상태값은 미수로 단정하지 않는다 */
const UNPAID = "coalesce(a.status, '') IN ('', '미수', '부분수금')";
const customer = (r: RuleRow): string => r.customer_name ?? r.customer_id ?? '고객 미상';

export const RULES: Rule[] = [
  {
    // 여신 한도가 비어 있으면 견줄 기준이 없어 걸지 않는다. 한도가 0이면 외상을 주지 않기로 한 고객이라 건다.
    id: 'O2C-01', kind: 'exception',
    sql: `
WITH unpaid AS (
  SELECT a.entity_code, a.customer_id, a.revenue_date, a.due_date, a.amount_krw - coalesce(a.collected_krw, 0) AS open_krw,
         sum(a.amount_krw - coalesce(a.collected_krw, 0)) OVER (PARTITION BY a.entity_code, a.customer_id ORDER BY a.revenue_date, a.ar_id) AS running_krw
  FROM ar_invoices a
  WHERE {scope:a} AND ${UNPAID} AND a.revenue_date <= :today
)
SELECT u.entity_code, 'customers' AS ref_type, u.customer_id AS ref_id,
       min(CASE WHEN 100.0 * u.running_krw > c.credit_limit_krw * :pct THEN u.revenue_date END) AS event_date,
       c.customer_id, c.customer_name, c.credit_limit_krw, c.credit_grade,
       sum(u.open_krw) AS open_krw, sum(u.open_krw > 0) AS n,
       sum(CASE WHEN u.due_date < :today THEN u.open_krw ELSE 0 END) AS overdue_krw
FROM unpaid u
JOIN customers c ON c.entity_code = u.entity_code AND c.customer_id = u.customer_id
GROUP BY u.entity_code, u.customer_id
HAVING 100.0 * sum(u.open_krw) > c.credit_limit_krw * :pct`,
    hit: (r, p) => {
      const ratio = r.credit_limit_krw > 0 ? (100 * r.open_krw) / r.credit_limit_krw : null;
      const against = ratio == null ? '이 고객의 여신 한도는 0원입니다.' : `여신 한도 ${won(r.credit_limit_krw)}의 ${pct(ratio)}이며, ${dateKo(r.event_date)} 매출로 기준(한도의 ${pct(Number(p.pct))})을 넘었습니다.`;
      return {
        title: ratio == null ? `한도 없이 외상 준 ${customer(r)}` : `${customer(r)} 미수금, 한도의 ${pct(ratio, 0)}`,
        summary: `${customer(r)}에서 받지 못한 매출이 ${r.n}건, 모두 ${won(r.open_krw)}입니다. ${against}`,
        party: r.customer_name, amount: r.open_krw,
        facts: [
          { label: '고객', value: customer(r) }, { label: '받지 못한 매출', value: r.open_krw, format: 'krw', flag: true }, { label: '여신 한도', value: r.credit_limit_krw, format: 'krw' },
          { label: '한도 대비', value: ratio, format: 'pct', flag: true }, { label: '기준', value: Number(p.pct), format: 'pct' }, { label: '미수 건수', value: r.n, format: 'int' },
          { label: '기일이 지난 금액', value: r.overdue_krw, format: 'krw' }, { label: '기준을 넘은 매출일', value: r.event_date, format: 'date' }, { label: '신용 등급', value: r.credit_grade },
        ],
      };
    },
  },
  {
    id: 'O2C-02', kind: 'exception',
    sql: `
SELECT a.entity_code, 'ar_invoices' AS ref_type, a.ar_id AS ref_id, date(a.due_date, (:days + 1) || ' days') AS event_date,
       a.ar_id, a.revenue_date, a.due_date, days_between(a.due_date, :today) AS overdue_days,
       a.amount_krw, coalesce(a.collected_krw, 0) AS collected_krw, a.amount_krw - coalesce(a.collected_krw, 0) AS open_krw,
       a.customer_id, c.customer_name, c.credit_grade
FROM ar_invoices a
LEFT JOIN customers c ON c.entity_code = a.entity_code AND c.customer_id = a.customer_id
WHERE {scope:a} AND ${UNPAID}
  AND a.due_date < date(:today, -:days || ' days')
  AND a.amount_krw - coalesce(a.collected_krw, 0) >= :min_krw`,
    hit: (r, p) => ({
      title: `${customer(r)} 채권 ${r.overdue_days}일 연체`,
      summary: `${customer(r)}에 ${dateKo(r.revenue_date)} 판 금액 가운데 ${won(r.open_krw)}을 아직 받지 못했습니다. 회수 기일인 ${dateKo(r.due_date)}에서 ${r.overdue_days}일이 지났습니다.`,
      party: r.customer_name, amount: r.open_krw,
      facts: [
        { label: '고객', value: customer(r) }, { label: '매출 전표번호', value: r.ar_id }, { label: '받지 못한 금액', value: r.open_krw, format: 'krw', flag: true }, { label: '매출금액', value: r.amount_krw, format: 'krw' },
        { label: '받은 금액', value: r.collected_krw, format: 'krw' }, { label: '매출일', value: r.revenue_date, format: 'date' }, { label: '회수 기일', value: r.due_date, format: 'date' },
        { label: '연체일', value: r.overdue_days, format: 'days', flag: true }, { label: '기준 연체일', value: Number(p.days), format: 'days' }, { label: '신용 등급', value: r.credit_grade },
      ],
    }),
  },
  {
    // 분기 마지막 5일은 분기 말일을 포함해 센다(12월 27일~31일).
    id: 'O2C-03', kind: 'exception',
    sql: `
SELECT t.entity_code, 'sales_returns' AS ref_type, t.return_id AS ref_id, t.return_date AS event_date,
       t.ar_id, a.revenue_date, date(a.revenue_date, 'start of month', '+1 month', '-1 day') AS quarter_end,
       days_between(a.revenue_date, t.return_date) AS days_to_return,
       a.amount_krw AS sales_krw, t.amount_krw AS return_krw, t.reason, a.customer_id, c.customer_name
FROM sales_returns t
JOIN ar_invoices a ON a.entity_code = t.entity_code AND a.ar_id = t.ar_id
LEFT JOIN customers c ON c.entity_code = a.entity_code AND c.customer_id = a.customer_id
WHERE {scope:t} AND t.return_date IS NOT NULL
  AND substr(a.revenue_date, 6, 2) IN ('03', '06', '09', '12')
  AND days_between(a.revenue_date, date(a.revenue_date, 'start of month', '+1 month', '-1 day')) < :end_days
  AND days_between(a.revenue_date, t.return_date) BETWEEN 0 AND :return_days`,
    hit: (r, p) => ({
      title: `분기 말 매출 ${r.days_to_return ? `${r.days_to_return}일 뒤` : '당일'} 반품, ${customer(r)}`,
      summary: `${customer(r)}에 ${dateKo(r.revenue_date)} 매출로 잡은 ${won(r.sales_krw)} 가운데 ${won(r.return_krw)}이 ${laterKo(r.days_to_return)} ${dateKo(r.event_date)}에 반품됐습니다. 매출일은 분기 마지막 ${p.end_days}일 안에 들어 있습니다.`,
      party: r.customer_name, amount: r.return_krw,
      facts: [
        { label: '고객', value: customer(r) }, { label: '매출 전표번호', value: r.ar_id }, { label: '매출일', value: r.revenue_date, format: 'date', flag: true }, { label: '분기 말일', value: r.quarter_end, format: 'date' },
        { label: '반품일', value: r.event_date, format: 'date' }, { label: '반품까지 걸린 날', value: r.days_to_return, format: 'days', flag: true }, { label: '기준 기간', value: Number(p.return_days), format: 'days' },
        { label: '매출금액', value: r.sales_krw, format: 'krw' }, { label: '반품금액', value: r.return_krw, format: 'krw' }, { label: '반품 사유', value: r.reason },
      ],
    }),
  },
  {
    id: 'O2C-04', kind: 'exception',
    sql: `
SELECT s.entity_code, 'sales_orders' AS ref_type, s.so_no AS ref_id, s.so_date AS event_date,
       s.discount_pct, s.list_price, s.unit_price, s.currency, s.amount_krw, s.customer_id, c.customer_name, s.approver_id,
       coalesce(e.emp_name, s.salesperson_id) AS salesperson, i.item_name
FROM sales_orders s
LEFT JOIN customers c ON c.entity_code = s.entity_code AND c.customer_id = s.customer_id
LEFT JOIN employees e ON e.entity_code = s.entity_code AND e.emp_id = s.salesperson_id
LEFT JOIN items i ON i.entity_code = s.entity_code AND i.item_code = s.item_code
WHERE {scope:s} AND s.so_date IS NOT NULL AND s.status IS NOT '취소'
  AND s.discount_pct >= :pct
  AND (s.approver_id IS NULL OR s.approver_id = s.salesperson_id)`,
    hit: (r, p) => ({
      title: `${customer(r)}에 승인 없이 ${pct(r.discount_pct)} 할인`,
      summary: `${r.salesperson ? `영업 담당자 ${josa(r.salesperson, '이', '가')} ` : ''}${dateKo(r.event_date)} ${customer(r)} 수주(${won(r.amount_krw)})를 ${pct(r.discount_pct)} 할인했는데, ${r.approver_id ? '승인자가 담당자 본인입니다' : '승인자가 기록되지 않았습니다'}.`,
      party: r.customer_name, amount: r.amount_krw,
      facts: [
        { label: '할인율', value: r.discount_pct, format: 'pct', flag: true }, { label: '기준 할인율', value: Number(p.pct), format: 'pct' }, { label: '승인자', value: r.approver_id ? r.salesperson : '없음', flag: true },
        { label: '영업 담당자', value: r.salesperson }, { label: '고객', value: customer(r) }, { label: '품목', value: r.item_name }, { label: '정가', value: r.list_price, format: 'num' },
        { label: '판매 단가', value: r.unit_price, format: 'num' }, { label: '통화', value: r.currency }, { label: '수주금액', value: r.amount_krw, format: 'krw' },
      ],
    }),
  },
  {
    // 출하일이 비어 있으면 용역처럼 출하가 없는 매출일 수 있어 걸지 않는다.
    id: 'O2C-05', kind: 'exception',
    sql: `
SELECT a.entity_code, 'ar_invoices' AS ref_type, a.ar_id AS ref_id, a.revenue_date AS event_date,
       a.ar_id, a.ship_date, days_between(a.revenue_date, a.ship_date) AS early_days, a.amount_krw, a.so_no, a.bl_no, a.customer_id, c.customer_name
FROM ar_invoices a
LEFT JOIN customers c ON c.entity_code = a.entity_code AND c.customer_id = a.customer_id
WHERE {scope:a} AND substr(a.ship_date, 1, 7) > substr(a.revenue_date, 1, 7) AND a.amount_krw >= :min_krw`,
    hit: (r, p) => ({
      title: `${+r.ship_date.slice(5, 7)}월에 실은 물건을 ${+r.event_date.slice(5, 7)}월 매출로`,
      summary: `${customer(r)}에 ${dateKo(r.ship_date)} 출하한 ${won(r.amount_krw)}을 ${r.early_days}일 앞선 ${dateKo(r.event_date)} 매출로 잡았습니다. 매출을 잡은 달과 출하한 달이 다릅니다.`,
      party: r.customer_name, amount: r.amount_krw,
      facts: [
        { label: '고객', value: customer(r) }, { label: '매출일', value: r.event_date, format: 'date', flag: true }, { label: '출하일', value: r.ship_date, format: 'date', flag: true }, { label: '앞당긴 날', value: r.early_days, format: 'days' },
        { label: '매출금액', value: r.amount_krw, format: 'krw' }, { label: '기준 금액', value: Number(p.min_krw), format: 'krw' }, { label: '매출 전표번호', value: r.ar_id }, { label: '수주번호', value: r.so_no }, { label: '선하증권 번호', value: r.bl_no },
      ],
    }),
  },
  {
    id: 'O2C-06', kind: 'metric',
    sql: `
SELECT a.entity_code, m.month,
       100.0 * sum(CASE WHEN c.related_party = 1 THEN a.amount_krw ELSE 0 END) / sum(a.amount_krw) AS value,
       sum(CASE WHEN c.related_party = 1 THEN a.amount_krw ELSE 0 END) AS num, sum(a.amount_krw) AS den,
       count(CASE WHEN c.related_party = 1 THEN 1 END) AS n,
       count(DISTINCT CASE WHEN c.related_party = 1 THEN c.customer_id END) AS customers
FROM run_months m
JOIN ar_invoices a ON a.revenue_date BETWEEN m.from3 AND m.month_end
LEFT JOIN customers c ON c.entity_code = a.entity_code AND c.customer_id = a.customer_id
WHERE {scope:a}
GROUP BY a.entity_code, m.month
HAVING sum(a.amount_krw) > 0`,
    hit: (r) => ({
      title: `특수관계자 매출이 ${pct(r.value)}`,
      summary: `${monthKo(r.month)}까지 석 달 동안 매출 ${won(r.den)} 가운데 ${won(r.num)}(${r.n}건)이 특수관계자 ${r.customers}곳에서 나왔습니다.`,
      amount: r.num,
      facts: [{ label: '특수관계자 비중', value: r.value, format: 'pct', flag: true }, { label: '특수관계자 매출', value: r.num, format: 'krw' }, { label: '전체 매출', value: r.den, format: 'krw' }, { label: '특수관계자 매출 건수', value: r.n, format: 'int' }, { label: '특수관계자 고객 수', value: r.customers, format: 'int' }],
    }),
  },
  {
    // 말일 뒤에 들어온 돈은 그달 말에는 아직 못 받은 것으로 되돌린다. 수금일이 비어 있으면 언제 받았는지 알 수 없어 이미 받은 것으로 본다.
    // 자료가 시작된 달부터 석 달이 차지 않으면 매출이 적게 잡혀 일수가 부풀므로 그 달은 내지 않는다.
    id: 'O2C-07', kind: 'metric',
    sql: `
WITH sales AS (
  SELECT a.entity_code, substr(a.revenue_date, 1, 7) AS sales_month, substr(a.collected_date, 1, 7) AS paid_month,
         sum(a.amount_krw) AS sales_krw, count(*) AS n,
         sum(CASE WHEN ${UNPAID} THEN a.amount_krw - coalesce(a.collected_krw, 0) ELSE 0 END) AS unpaid_krw,
         sum(${UNPAID} AND a.amount_krw > coalesce(a.collected_krw, 0)) AS unpaid_n
  FROM ar_invoices a
  WHERE {scope:a}
  GROUP BY a.entity_code, sales_month, paid_month
), month_end AS (
  SELECT s.entity_code, m.month, s.sales_month, substr(m.from3, 1, 7) AS from_month, s.sales_krw,
         CASE WHEN s.paid_month > m.month THEN s.sales_krw ELSE s.unpaid_krw END AS open_krw,
         CASE WHEN s.paid_month > m.month THEN s.n ELSE s.unpaid_n END AS open_n
  FROM run_months m
  JOIN sales s ON s.sales_month <= m.month
)
SELECT entity_code, month,
       90.0 * sum(open_krw) / sum(CASE WHEN sales_month >= from_month THEN sales_krw ELSE 0 END) AS value,
       sum(open_krw) AS open_krw, sum(open_n) AS n,
       sum(CASE WHEN sales_month >= from_month THEN sales_krw ELSE 0 END) AS revenue3_krw,
       sum(CASE WHEN sales_month < from_month THEN open_krw ELSE 0 END) AS old_krw
FROM month_end
GROUP BY entity_code, month
HAVING sum(CASE WHEN sales_month >= from_month THEN sales_krw ELSE 0 END) > 0
   AND min(sales_month) <= from_month`,
    hit: (r) => ({
      title: `외상값 회수에 ${Math.round(r.value)}일`,
      summary: `${monthKo(r.month)} 말에 받지 못한 매출이 ${won(r.open_krw)}(${r.n}건)으로, 최근 석 달 매출 ${won(r.revenue3_krw)}에 견주면 받는 데 ${Math.round(r.value)}일이 걸리는 셈입니다.`,
      amount: r.open_krw,
      facts: [{ label: '회수일수', value: r.value, format: 'days', flag: true }, { label: '월말 미수 매출', value: r.open_krw, format: 'krw' }, { label: '최근 석 달 매출', value: r.revenue3_krw, format: 'krw' }, { label: '미수 건수', value: r.n, format: 'int' }, { label: '석 달이 넘은 미수', value: r.old_krw, format: 'krw' }],
    }),
  },
  {
    // 등록일보다 앞선 매출은 기준정보를 옮겨 온 고객이라 신규로 보지 않는다.
    id: 'O2C-08', kind: 'exception',
    sql: `
WITH unpaid AS (
  SELECT a.entity_code, a.customer_id, a.revenue_date, c.customer_name, c.created_date, c.credit_limit_krw, c.credit_grade,
         a.amount_krw - coalesce(a.collected_krw, 0) AS open_krw,
         sum(a.amount_krw - coalesce(a.collected_krw, 0)) OVER (PARTITION BY a.entity_code, a.customer_id ORDER BY a.revenue_date, a.ar_id) AS running_krw
  FROM ar_invoices a
  JOIN customers c ON c.entity_code = a.entity_code AND c.customer_id = a.customer_id
  WHERE {scope:a} AND ${UNPAID} AND a.revenue_date <= :today
    AND a.revenue_date BETWEEN c.created_date AND date(c.created_date, :days || ' days')
)
SELECT entity_code, 'customers' AS ref_type, customer_id AS ref_id, min(CASE WHEN running_krw > :min_krw THEN revenue_date END) AS event_date,
       customer_id, customer_name, created_date, credit_limit_krw, credit_grade, sum(open_krw) AS open_krw, sum(open_krw > 0) AS n,
       days_between(created_date, min(CASE WHEN running_krw > :min_krw THEN revenue_date END)) AS days_after
FROM unpaid
GROUP BY entity_code, customer_id
HAVING sum(open_krw) > :min_krw`,
    hit: (r, p) => ({
      title: `등록 ${r.days_after ? `${r.days_after}일 만에` : '당일'} 외상 ${won(r.open_krw)}, ${customer(r)}`,
      summary: `${dateKo(r.created_date)}에 등록한 ${customer(r)}의 미수금이 ${laterKo(r.days_after)} ${dateKo(r.event_date)}에 기준 ${won(Number(p.min_krw))}을 넘었습니다. 등록한 지 ${p.days}일 안의 매출 ${r.n}건에서 ${won(r.open_krw)}을 아직 받지 못했습니다.`,
      party: r.customer_name, amount: r.open_krw,
      facts: [
        { label: '고객', value: customer(r) }, { label: '등록일', value: r.created_date, format: 'date' }, { label: '기준을 넘은 매출일', value: r.event_date, format: 'date' }, { label: '등록 뒤 지난 날', value: r.days_after, format: 'days', flag: true },
        { label: '미수금', value: r.open_krw, format: 'krw', flag: true }, { label: '기준 금액', value: Number(p.min_krw), format: 'krw' }, { label: '미수 건수', value: r.n, format: 'int' }, { label: '여신 한도', value: r.credit_limit_krw, format: 'krw' }, { label: '신용 등급', value: r.credit_grade },
      ],
    }),
  },
];

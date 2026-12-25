// 재고와 생산(INV) 지표
import { dateKo, dec, int, josa, monthKo, pct, won } from '../../format.ts';
import type { Rule, RuleRow } from './types.ts';

const item = (r: RuleRow): string => r.item_name ?? r.item_code ?? '품목 미상';

export const RULES: Rule[] = [
  {
    // 창고 하나에서라도 움직였으면 그 품목은 움직인 것으로 본다.
    id: 'INV-01', kind: 'exception',
    sql: `
WITH latest AS (
  SELECT x.entity_code, max(x.month) AS month
  FROM inventory_balances x
  WHERE {scope:x} AND x.month < substr(:today, 1, 7)
  GROUP BY x.entity_code
)
SELECT b.entity_code, 'items' AS ref_type, b.item_code AS ref_id, date(max(b.last_movement_date), (:days + 1) || ' days') AS event_date,
       b.item_code, i.item_name, i.item_group, i.unit, b.month, sum(b.qty) AS qty, sum(b.value_krw) AS value_krw,
       max(b.last_movement_date) AS last_date, days_between(max(b.last_movement_date), :today) AS idle_days,
       group_concat(b.warehouse, ', ') AS warehouses
FROM latest l
JOIN inventory_balances b ON b.entity_code = l.entity_code AND b.month = l.month
LEFT JOIN items i ON i.entity_code = b.entity_code AND i.item_code = b.item_code
GROUP BY b.entity_code, b.item_code
HAVING sum(b.value_krw) >= :min_krw AND days_between(max(b.last_movement_date), :today) > :days`,
    hit: (r, p) => ({
      title: `${r.idle_days}일째 그대로인 ${item(r)} ${won(r.value_krw)}`,
      summary: `${josa(item(r), '은', '는')} ${dateKo(r.last_date)} 뒤로 ${r.idle_days}일 동안 들어오거나 나간 기록이 없습니다. ${monthKo(r.month)} 말 재고는 ${dec(r.qty)}${r.unit ?? '개'}, ${won(r.value_krw)}입니다.`,
      party: item(r), amount: r.value_krw,
      facts: [
        { label: '품목', value: item(r) }, { label: '품목군', value: r.item_group }, { label: '재고금액', value: r.value_krw, format: 'krw', flag: true }, { label: '기준 금액', value: Number(p.min_krw), format: 'krw' }, { label: '수량', value: r.qty, format: 'num' },
        { label: '마지막 입출고일', value: r.last_date, format: 'date', flag: true }, { label: '움직이지 않은 날', value: r.idle_days, format: 'days', flag: true }, { label: '기준 일수', value: Number(p.days), format: 'days' }, { label: '창고', value: r.warehouses }, { label: '재고 기준월', value: r.month, format: 'month' },
      ],
    }),
  },
  {
    id: 'INV-02', kind: 'exception',
    sql: `
SELECT a.entity_code, 'inventory_adjustments' AS ref_type, a.adj_id AS ref_id, a.adj_date AS event_date,
       a.adj_id, a.item_code, i.item_name, i.unit, a.warehouse, a.qty_diff, a.value_krw, a.reason,
       coalesce(e.emp_name, a.created_by) AS creator, coalesce(v.emp_name, a.approved_by) AS approver
FROM inventory_adjustments a
LEFT JOIN items i ON i.entity_code = a.entity_code AND i.item_code = a.item_code
LEFT JOIN employees e ON e.entity_code = a.entity_code AND e.emp_id = a.created_by
LEFT JOIN employees v ON v.entity_code = a.entity_code AND v.emp_id = a.approved_by
WHERE {scope:a} AND a.adj_date IS NOT NULL AND abs(a.value_krw) >= :min_krw`,
    hit: (r, p) => {
      const change = r.value_krw < 0 ? '줄였' : '늘렸';
      return {
        title: `${item(r)} 재고 ${won(Math.abs(r.value_krw))} ${change === '줄였' ? '줄임' : '늘림'}`,
        summary: `${josa(r.creator ?? '작성자 미상', '이', '가')} ${dateKo(r.event_date)}에 ${r.warehouse ? `${r.warehouse}의 ` : ''}${item(r)} 재고를 ${r.reason ? `${r.reason} 사유로 ` : ''}${won(Math.abs(r.value_krw))}만큼 ${change}습니다. ${r.approver ? `승인자는 ${r.approver}입니다.` : '승인자는 기록되지 않았습니다.'}`,
        party: item(r), amount: Math.abs(r.value_krw),
        facts: [
          { label: '품목', value: item(r) }, { label: '조정금액', value: r.value_krw, format: 'krw', flag: true }, { label: '기준 금액', value: Number(p.min_krw), format: 'krw' }, { label: '조정 수량', value: r.qty_diff, format: 'num' }, { label: '조정 사유', value: r.reason },
          { label: '조정일', value: r.event_date, format: 'date' }, { label: '창고', value: r.warehouse }, { label: '작성자', value: r.creator }, { label: '승인자', value: r.approver ?? '없음', flag: !r.approver || r.approver === r.creator },
        ],
      };
    },
  },
  {
    id: 'INV-03', kind: 'exception',
    sql: `
WITH latest AS (
  SELECT x.entity_code, max(x.month) AS month
  FROM inventory_balances x
  WHERE {scope:x} AND x.month < substr(:today, 1, 7)
  GROUP BY x.entity_code
)
SELECT b.entity_code, 'items' AS ref_type, b.item_code AS ref_id, date(b.month || '-01', '+1 month', '-1 day') AS event_date,
       b.item_code, i.item_name, i.item_group, i.unit, b.month,
       sum(CASE WHEN b.qty < 0 THEN b.qty ELSE 0 END) AS minus_qty, sum(CASE WHEN b.qty < 0 THEN b.value_krw ELSE 0 END) AS minus_krw,
       sum(b.qty) AS total_qty, sum(b.qty < 0) AS n, group_concat(CASE WHEN b.qty < 0 THEN b.warehouse END, ', ') AS warehouses
FROM latest l
JOIN inventory_balances b ON b.entity_code = l.entity_code AND b.month = l.month
LEFT JOIN items i ON i.entity_code = b.entity_code AND i.item_code = b.item_code
GROUP BY b.entity_code, b.item_code
HAVING min(b.qty) < 0`,
    hit: (r) => ({
      title: `${item(r)} 수량이 ${dec(r.minus_qty)}${r.unit ?? '개'}`,
      summary: `${monthKo(r.month)} 말 ${r.warehouses}에 있는 ${item(r)}의 장부 수량이 0보다 작은 ${dec(r.minus_qty)}${r.unit ?? '개'}입니다. 출고를 먼저 적었거나 입고를 빠뜨렸는지 확인해야 합니다.`,
      party: item(r), amount: r.minus_krw == null ? null : Math.abs(r.minus_krw),
      facts: [
        { label: '품목', value: item(r) }, { label: '품목군', value: r.item_group }, { label: '음수 수량', value: r.minus_qty, format: 'num', flag: true }, { label: '음수 재고금액', value: r.minus_krw, format: 'krw', flag: true },
        { label: '음수인 창고', value: r.warehouses }, { label: '창고 합계 수량', value: r.total_qty, format: 'num' }, { label: '기준월', value: r.month, format: 'month' },
      ],
    }),
  },
  {
    // 석 달 치 매출원가가 다 있는 달만 계산한다. 모자라면 일수가 부풀어 보인다.
    id: 'INV-04', kind: 'metric',
    sql: `
WITH stock AS (
  SELECT b.entity_code, b.month, sum(b.value_krw) AS stock_krw, count(DISTINCT b.item_code) AS n
  FROM inventory_balances b
  WHERE {scope:b}
  GROUP BY b.entity_code, b.month
)
SELECT s.entity_code, m.month, 90.0 * s.stock_krw / sum(f.cogs_krw) AS value, s.stock_krw, sum(f.cogs_krw) AS cogs3_krw, s.n
FROM run_months m
JOIN stock s ON s.month = m.month
JOIN monthly_financials f ON f.entity_code = s.entity_code AND f.month BETWEEN substr(m.from3, 1, 7) AND m.month
GROUP BY s.entity_code, m.month
HAVING count(f.cogs_krw) = 3 AND sum(f.cogs_krw) > 0`,
    hit: (r) => ({
      title: `재고가 ${Math.round(r.value)}일 치 쌓임`,
      summary: `${monthKo(r.month)} 말 재고가 ${won(r.stock_krw)}입니다. 최근 석 달 매출원가 ${won(r.cogs3_krw)}에 견주면 ${Math.round(r.value)}일 동안 팔 물량입니다.`,
      amount: r.stock_krw,
      facts: [{ label: '회전일수', value: r.value, format: 'days', flag: true }, { label: '월말 재고금액', value: r.stock_krw, format: 'krw' }, { label: '최근 석 달 매출원가', value: r.cogs3_krw, format: 'krw' }, { label: '재고 품목 수', value: r.n, format: 'int' }],
    }),
  },
  {
    // 전체 생산 수량은 양품과 불량을 더한 수량이다.
    id: 'INV-05', kind: 'metric',
    sql: `
SELECT o.entity_code, m.month,
       100.0 * sum(coalesce(o.defect_qty, 0)) / sum(coalesce(o.good_qty, 0) + coalesce(o.defect_qty, 0)) AS value,
       sum(coalesce(o.defect_qty, 0)) AS defect_qty, sum(coalesce(o.good_qty, 0) + coalesce(o.defect_qty, 0)) AS total_qty, count(*) AS n
FROM production_orders o
JOIN run_months m ON m.month = substr(o.prod_date, 1, 7)
WHERE {scope:o}
GROUP BY o.entity_code, m.month
HAVING sum(coalesce(o.good_qty, 0) + coalesce(o.defect_qty, 0)) > 0`,
    hit: (r) => ({
      title: `생산 불량률 ${pct(r.value)}`,
      summary: `${monthKo(r.month)}에 만든 ${int(r.total_qty)}개 가운데 ${int(r.defect_qty)}개가 불량으로 나왔습니다. 불량률은 ${pct(r.value)}입니다.`,
      facts: [{ label: '불량률', value: r.value, format: 'pct', flag: true }, { label: '불량 수량', value: r.defect_qty, format: 'int' }, { label: '전체 생산 수량', value: r.total_qty, format: 'int' }, { label: '생산 지시 건수', value: r.n, format: 'int' }],
    }),
  },
];

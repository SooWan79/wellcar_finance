// 구매·지급(P2P) 지표
import { dateTimeKo, josa, won } from '../../format.ts';
import type { Rule } from './types.ts';

export const RULES: Rule[] = [
  {
    id: 'P2P-06', kind: 'exception',
    sql: `
SELECT p.entity_code, 'payments' AS ref_type, p.payment_id AS ref_id, substr(p.paid_at, 1, 10) AS event_date,
       p.paid_at, p.amount_krw, p.memo, v.vendor_name, e.emp_name, d.dept_name
FROM payments p
LEFT JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id
LEFT JOIN employees e ON e.entity_code = p.entity_code AND e.emp_id = p.created_by
LEFT JOIN departments d ON d.entity_code = e.entity_code AND d.dept_code = e.dept_code
WHERE {scope:p} AND p.created_by = p.approved_by AND p.amount_krw >= :min_krw`,
    hit: (r) => ({
      title: `${r.emp_name ?? '한 사람'}이 혼자 처리한 지급`.replace(/^(.+)이 혼자/, (_, n: string) => `${josa(n, '이', '가')} 혼자`),
      summary: `${dateTimeKo(r.paid_at)}에 ${josa(r.vendor_name ?? '거래처', '으로', '로')} ${won(r.amount_krw)}을 보냈는데, 작성자와 승인자가 모두 ${r.emp_name ?? '같은 사람'}입니다.`,
      party: r.vendor_name, amount: r.amount_krw,
      facts: [
        { label: '지급 일시', value: r.paid_at, format: 'datetime' }, { label: '거래처', value: r.vendor_name }, { label: '지급금액', value: r.amount_krw, format: 'krw' },
        { label: '작성자', value: r.emp_name, flag: true }, { label: '승인자', value: r.emp_name, flag: true }, { label: '부서', value: r.dept_name },
      ],
    }),
  },
  {
    id: 'P2P-15', kind: 'metric',
    sql: `
SELECT p.entity_code, m.month,
       100.0 * sum(CASE WHEN p.contract_method = '수의계약' THEN p.amount_krw ELSE 0 END) / sum(p.amount_krw) AS value,
       sum(CASE WHEN p.contract_method = '수의계약' THEN p.amount_krw ELSE 0 END) AS num, sum(p.amount_krw) AS den,
       sum(p.contract_method = '수의계약') AS n
FROM run_months m
JOIN purchase_orders p ON p.po_date BETWEEN m.from3 AND m.month_end AND p.status <> '취소'
WHERE {scope:p}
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

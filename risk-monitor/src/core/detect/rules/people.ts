// 인사와 급여(HRM) 지표
import { dateKo, dec, int, josa, maskAccount, monthKo, pct, won } from '../../format.ts';
import type { Rule, RuleRow } from './types.ts';

const name = (r: RuleRow): string => r.emp_name ?? `사번 ${r.emp_id}`;
const person = (r: RuleRow): string => (r.emp_name && r.position ? `${r.emp_name} ${r.position}` : r.emp_name ?? `사번 ${r.emp_id} 직원`);
/** 쉼표로 이은 이름에서 앞의 몇 명만 남긴다 */
const firstOf = (names: string, n: number): string => names.split(', ').slice(0, n).join(', ');

export const RULES: Rule[] = [
  {
    // 지급일이 비어 있으면 그달 말일로 본다.
    id: 'HRM-01', kind: 'exception',
    sql: `
SELECT p.entity_code, 'payroll' AS ref_type, p.month || '|' || p.emp_id AS ref_id,
       coalesce(p.pay_date, date(p.month || '-01', '+1 month', '-1 day')) AS event_date,
       p.month, p.pay_date, p.base_pay_krw, p.overtime_pay_krw, p.gross_pay_krw, p.bank_account,
       p.emp_id, e.emp_name, e.position, e.resign_date, d.dept_name
FROM payroll p
JOIN employees e ON e.entity_code = p.entity_code AND e.emp_id = p.emp_id
LEFT JOIN departments d ON d.entity_code = e.entity_code AND d.dept_code = e.dept_code
WHERE {scope:p} AND p.month > substr(e.resign_date, 1, 7) AND p.gross_pay_krw > 0`,
    hit: (r) => ({
      title: `퇴사한 ${name(r)}에게 급여 ${won(r.gross_pay_krw)}`,
      summary: `${josa(person(r), '은', '는')} ${dateKo(r.resign_date)} 퇴사했는데, ${monthKo(r.month)} 급여로 ${won(r.gross_pay_krw)}이 나갔습니다. 퇴직 정산분인지 확인이 필요합니다.`,
      party: r.emp_name, amount: r.gross_pay_krw,
      facts: [
        { label: '퇴사일', value: r.resign_date, format: 'date', flag: true }, { label: '급여 월', value: r.month, format: 'month', flag: true }, { label: '지급일', value: r.pay_date, format: 'date' },
        { label: '급여 총액', value: r.gross_pay_krw, format: 'krw' }, { label: '기본급', value: r.base_pay_krw, format: 'krw' }, { label: '연장수당', value: r.overtime_pay_krw, format: 'krw' },
        { label: '직원', value: r.emp_name ?? r.emp_id }, { label: '부서', value: r.dept_name }, { label: '입금 계좌', value: maskAccount(r.bank_account) },
      ],
    }),
  },
  {
    // 지금도 이어지는 상태를 보므로, 그 법인의 가장 최근 급여 월에도 함께 쓰는 계좌만 남긴다.
    id: 'HRM-02', kind: 'exception',
    sql: `
WITH paid AS (
  SELECT p.entity_code, p.month, p.emp_id, p.bank_account, digits(p.bank_account) AS account_no, p.gross_pay_krw,
         coalesce(p.pay_date, date(p.month || '-01', '+1 month', '-1 day')) AS paid_on
  FROM payroll p
  WHERE {scope:p} AND p.gross_pay_krw > 0
),
shared AS (  -- 한 달에 두 명 이상이 함께 쓴 계좌
  SELECT p.entity_code, p.account_no, p.month, min(p.paid_on) AS paid_on, sum(p.gross_pay_krw) AS paid_krw
  FROM paid p
  WHERE p.account_no <> ''
  GROUP BY p.entity_code, p.account_no, p.month
  HAVING count(*) >= 2
),
history AS (
  SELECT s.entity_code, s.account_no, min(s.paid_on) AS first_on, count(*) AS months, sum(s.paid_krw) AS total_krw, max(s.month) AS last_month
  FROM shared s
  GROUP BY s.entity_code, s.account_no
)
SELECT h.entity_code, 'employees' AS ref_type, min(p.emp_id) AS ref_id, h.first_on AS event_date,
       h.first_on, h.months, h.total_krw, h.last_month, count(*) AS people, sum(p.gross_pay_krw) AS last_krw, p.bank_account,
       group_concat(coalesce(e.emp_name, '사번 ' || p.emp_id), ', ' ORDER BY p.emp_id) AS names,
       group_concat(DISTINCT d.dept_name) AS depts
FROM history h
JOIN paid p ON p.entity_code = h.entity_code AND p.account_no = h.account_no AND p.month = h.last_month
LEFT JOIN employees e ON e.entity_code = p.entity_code AND e.emp_id = p.emp_id
LEFT JOIN departments d ON d.entity_code = e.entity_code AND d.dept_code = e.dept_code
WHERE h.last_month = (SELECT max(x.month) FROM payroll x WHERE x.entity_code = h.entity_code)
GROUP BY h.entity_code, h.account_no`,
    hit: (r) => ({
      title: `${firstOf(r.names, 1)} 등 ${r.people}명 급여가 한 계좌로`,
      summary: `${firstOf(r.names, 5)} 등 ${r.people}명의 급여가 같은 계좌로 들어갑니다. ${dateKo(r.first_on)}부터 ${r.months}개월 치 급여 ${won(r.total_krw)}이 나갔습니다. 실제로 일하는 직원인지, 계좌를 함께 쓰는 이유가 있는지 확인이 필요합니다.`,
      party: firstOf(r.names, 1), amount: r.total_krw,
      facts: [
        { label: '함께 받는 사람', value: r.names, flag: true }, { label: '인원', value: r.people, format: 'int', flag: true }, { label: '입금 계좌', value: maskAccount(r.bank_account), flag: true },
        { label: '처음 함께 지급된 날', value: r.first_on, format: 'date' }, { label: '함께 지급된 달 수', value: r.months, format: 'int' }, { label: '가장 최근 급여 월', value: r.last_month, format: 'month' },
        { label: '최근 월 지급액', value: r.last_krw, format: 'krw' }, { label: '누적 지급액', value: r.total_krw, format: 'krw' }, { label: '부서', value: r.depts?.replaceAll(',', ', ') ?? null },
      ],
    }),
  },
  {
    id: 'HRM-03', kind: 'exception',
    sql: `
SELECT p.entity_code, 'payroll' AS ref_type, p.month || '|' || p.emp_id AS ref_id,
       coalesce(p.pay_date, date(p.month || '-01', '+1 month', '-1 day')) AS event_date,
       p.month, p.pay_date, p.overtime_hours, p.overtime_pay_krw, p.gross_pay_krw, p.emp_id, e.emp_name, e.position, e.job, d.dept_name
FROM payroll p
LEFT JOIN employees e ON e.entity_code = p.entity_code AND e.emp_id = p.emp_id
LEFT JOIN departments d ON d.entity_code = e.entity_code AND d.dept_code = e.dept_code
WHERE {scope:p} AND p.overtime_hours > :hours`,
    hit: (r, p) => ({
      title: `${name(r)}, 한 달 연장근로 ${dec(r.overtime_hours)}시간`,
      summary: `${josa(person(r), '이', '가')} ${monthKo(r.month)}에 연장근로를 ${dec(r.overtime_hours)}시간 했습니다. 기준 ${dec(p.hours as number)}시간보다 ${dec(r.overtime_hours - (p.hours as number))}시간 많습니다.`,
      party: r.emp_name, amount: r.overtime_pay_krw,
      facts: [
        { label: '연장근로 시간', value: r.overtime_hours, format: 'hours', flag: true }, { label: '월 기준', value: p.hours as number, format: 'hours' }, { label: '급여 월', value: r.month, format: 'month' },
        { label: '연장수당', value: r.overtime_pay_krw, format: 'krw' }, { label: '급여 총액', value: r.gross_pay_krw, format: 'krw' },
        { label: '직원', value: r.emp_name ?? r.emp_id }, { label: '직무', value: r.job }, { label: '부서', value: r.dept_name },
      ],
    }),
  },
  {
    // 퇴사일은 마지막 근무일로 본다. 1일에 입사했거나 1일에 퇴사한 사람은 월초 재직 인원에 든다.
    // 퇴직 상태인데 퇴사일이 없는 사람은 언제 나갔는지 알 수 없어 뺀다.
    id: 'HRM-04', kind: 'metric',
    sql: `
SELECT e.entity_code, m.month,
       100.0 * sum(coalesce(e.resign_date BETWEEN m.month_start AND m.month_end, 0))
             / sum(coalesce(e.hire_date, '') <= m.month_start AND coalesce(e.resign_date, '9999-12-31') >= m.month_start) AS value,
       sum(coalesce(e.resign_date BETWEEN m.month_start AND m.month_end, 0)) AS leavers,
       sum(coalesce(e.hire_date, '') <= m.month_start AND coalesce(e.resign_date, '9999-12-31') >= m.month_start) AS headcount,
       sum(coalesce(e.hire_date BETWEEN m.month_start AND m.month_end, 0)) AS joiners
FROM run_months m
JOIN employees e ON e.status IS NOT '퇴직' OR e.resign_date IS NOT NULL
WHERE {scope:e}
GROUP BY e.entity_code, m.month
HAVING headcount > 0`,
    hit: (r) => ({
      title: `한 달 퇴사 ${r.leavers}명, 퇴직률 ${pct(r.value)}`,
      summary: `${monthKo(r.month)}에 ${int(r.leavers)}명이 퇴사했습니다. 월초 재직 인원 ${int(r.headcount)}명의 ${pct(r.value)}입니다.`,
      facts: [
        { label: '월 퇴직률', value: r.value, format: 'pct', flag: true }, { label: '그달 퇴사자', value: r.leavers, format: 'int', flag: true },
        { label: '월초 재직 인원', value: r.headcount, format: 'int' }, { label: '그달 입사자', value: r.joiners, format: 'int' },
      ],
    }),
  },
];

// 안전과 환경(EHS) 지표
import { dateKo, dateTimeKo, int, josa, monthKo, pct } from '../../format.ts';
import type { Rule, RuleRow } from './types.ts';

const site = (r: RuleRow): string => r.site ?? '사업장 미기재';

export const RULES: Rule[] = [
  {
    id: 'EHS-01', kind: 'exception',
    sql: `
SELECT s.entity_code, 'safety_incidents' AS ref_type, s.incident_id AS ref_id, substr(s.occurred_at, 1, 10) AS event_date,
       s.occurred_at, s.site, s.severity, s.lost_days, s.cause, s.reported_date, days_between(s.occurred_at, s.reported_date) AS report_days, s.status
FROM safety_incidents s
WHERE {scope:s} AND s.severity IN ('휴업재해', '중대재해') AND s.occurred_at IS NOT NULL`,
    hit: (r) => ({
      title: `${site(r)}, ${r.cause ? `${r.cause} 사고로 ` : ''}${r.severity}`,
      summary: `${dateTimeKo(r.occurred_at)}에 ${r.site ?? '사업장이 적히지 않은 곳'}에서 ${r.cause ? `${r.cause} 사고로 ` : ''}${josa(r.severity, '이', '가')} 났습니다.${r.lost_days ? ` 휴업일수는 ${int(r.lost_days)}일입니다.` : ''}${r.status ? ` 조치 상태는 ${r.status}입니다.` : ''}`,
      facts: [
        { label: '사고 등급', value: r.severity, flag: true }, { label: '발생 일시', value: r.occurred_at, format: 'datetime' }, { label: '사업장', value: r.site }, { label: '원인', value: r.cause },
        { label: '휴업일수', value: r.lost_days, format: 'days', flag: r.lost_days > 0 }, { label: '보고일', value: r.reported_date, format: 'date' }, { label: '보고까지 걸린 날', value: r.report_days, format: 'days' }, { label: '조치 상태', value: r.status },
      ],
    }),
  },
  {
    id: 'EHS-02', kind: 'exception',
    sql: `
SELECT i.entity_code, 'safety_inspections' AS ref_type, i.inspection_id AS ref_id, date(i.planned_date, '+' || (:days + 1) || ' days') AS event_date,
       i.planned_date, days_between(i.planned_date, :today) AS late_days, i.site, i.inspector_id, e.emp_name, d.dept_name
FROM safety_inspections i
LEFT JOIN employees e ON e.entity_code = i.entity_code AND e.emp_id = i.inspector_id
LEFT JOIN departments d ON d.entity_code = e.entity_code AND d.dept_code = e.dept_code
WHERE {scope:i} AND i.done_date IS NULL AND days_between(i.planned_date, :today) > :days`,
    hit: (r, p) => ({
      title: `${site(r)} 안전 점검 ${int(r.late_days)}일째 미완료`,
      summary: `${dateKo(r.planned_date)}에 하기로 한 ${r.site ?? '사업장이 적히지 않은 곳'}의 안전 점검이 ${int(r.late_days)}일이 지나도록 끝나지 않았습니다.${r.emp_name ? ` 점검자는 ${r.emp_name}입니다.` : ' 점검자를 확인할 수 없습니다.'}`,
      facts: [
        { label: '점검 예정일', value: r.planned_date, format: 'date', flag: true }, { label: '지난 날수', value: r.late_days, format: 'days', flag: true }, { label: '여유 일수 기준', value: p.days as number, format: 'days' },
        { label: '점검 완료일', value: '없음', flag: true }, { label: '사업장', value: r.site }, { label: '점검자', value: r.emp_name ?? r.inspector_id }, { label: '점검자 부서', value: r.dept_name },
      ],
    }),
  },
  {
    // 재직 인원은 그달 말일 기준이다. 사고가 없는 달도 0%로 남겨 흐름이 끊기지 않게 한다.
    id: 'EHS-03', kind: 'metric',
    sql: `
WITH heads AS (
  SELECT e.entity_code, m.month, m.month_start, m.month_end, count(*) AS headcount
  FROM run_months m
  JOIN employees e ON coalesce(e.hire_date, '') <= m.month_end AND coalesce(e.resign_date, '9999-12-31') >= m.month_end
   AND (e.status IS NOT '퇴직' OR e.resign_date IS NOT NULL)
  WHERE {scope:e}
  GROUP BY e.entity_code, m.month
)
SELECT h.entity_code, h.month, 100.0 * count(s.incident_id) / h.headcount AS value,
       count(s.incident_id) AS incidents, coalesce(sum(s.severity = '중대재해'), 0) AS fatal, coalesce(sum(s.lost_days), 0) AS lost_days, h.headcount
FROM heads h
LEFT JOIN safety_incidents s ON s.entity_code = h.entity_code AND s.severity IN ('휴업재해', '중대재해')
 AND substr(s.occurred_at, 1, 10) BETWEEN date(h.month_start, '-11 months') AND h.month_end
GROUP BY h.entity_code, h.month`,
    hit: (r) => ({
      title: `최근 12개월 휴업재해와 중대재해 ${r.incidents}건`,
      summary: `${monthKo(r.month)}까지 12개월 동안 휴업재해와 중대재해가 ${int(r.incidents)}건 났습니다. 재직 인원 ${int(r.headcount)}명의 ${pct(r.value)}에 해당합니다.`,
      facts: [
        { label: '연 재해 발생률', value: r.value, format: 'pct', flag: true }, { label: '휴업재해와 중대재해', value: r.incidents, format: 'int', flag: true }, { label: '그중 중대재해', value: r.fatal, format: 'int', flag: r.fatal > 0 },
        { label: '휴업일수 합계', value: r.lost_days, format: 'days' }, { label: '재직 인원', value: r.headcount, format: 'int' },
      ],
    }),
  },
];

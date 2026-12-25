// IT와 보안(ITG) 지표
import { dateKo, dateTimeKo, int, josa, monthKo, pct } from '../../format.ts';
import { hasTime } from '../../time.ts';
import type { Rule, RuleRow } from './types.ts';

const owner = (r: RuleRow): string => r.emp_name ?? (r.emp_id ? `사번 ${r.emp_id}` : '사용자 미확인');
/** 'ERP 계정'처럼 뒤에 오는 말을 꾸미는 말. '김지후 과장의 ', '사용자가 확인되지 않은 ' */
const whose = (r: RuleRow): string => (r.emp_name ? `${r.emp_name}${r.position ? ` ${r.position}` : ''}의 ` : r.emp_id ? `사번 ${r.emp_id}의 ` : '사용자가 확인되지 않은 ');
const system = (r: RuleRow): string => r.system_name ?? '시스템';
const clock = (s: string): string => s.slice(11, 16);

export const RULES: Rule[] = [
  {
    id: 'ITG-01', kind: 'exception',
    sql: `
SELECT a.entity_code, 'user_accounts' AS ref_type, a.account_id AS ref_id, date(e.resign_date, '+' || (:days + 1) || ' days') AS event_date,
       days_between(e.resign_date, :today) AS days_since, e.resign_date, a.account_id, a.system_name, a.privilege, a.last_login_date,
       a.emp_id, e.emp_name, e.position, d.dept_name
FROM user_accounts a
JOIN employees e ON e.entity_code = a.entity_code AND e.emp_id = a.emp_id
LEFT JOIN departments d ON d.entity_code = e.entity_code AND d.dept_code = e.dept_code
WHERE {scope:a} AND a.status = '활성' AND days_between(e.resign_date, :today) > :days`,
    hit: (r, p) => {
      const after = r.last_login_date > r.resign_date;
      return {
        title: `퇴사 ${int(r.days_since)}일 뒤에도 열린 ${owner(r)} 계정`,
        summary: `${dateKo(r.resign_date)} 퇴사한 ${whose(r)}${system(r)} 계정(${r.account_id})을 ${int(r.days_since)}일이 지난 지금도 쓸 수 있습니다.${after ? ` 퇴사 뒤인 ${dateKo(r.last_login_date)}에 로그인한 기록도 있습니다.` : ''}`,
        party: r.emp_name,
        facts: [
          { label: '퇴사일', value: r.resign_date, format: 'date', flag: true }, { label: '퇴사 뒤 지난 날', value: r.days_since, format: 'days', flag: true }, { label: '여유 일수 기준', value: p.days as number, format: 'days' },
          { label: '마지막 로그인', value: r.last_login_date, format: 'date', flag: after }, { label: '계정', value: r.account_id }, { label: '시스템', value: r.system_name },
          { label: '권한 구분', value: r.privilege, flag: r.privilege === '특권' }, { label: '사용자', value: r.emp_name ?? r.emp_id }, { label: '부서', value: r.dept_name },
        ],
      };
    },
  },
  {
    // 잠기거나 지운 계정은 권한이 남아 있어도 쓸 수 없으므로 활성 계정만 본다. 부여일이 비어 있으면 아는 날짜로 대신한다.
    id: 'ITG-02', kind: 'exception',
    sql: `
SELECT a.entity_code, 'user_accounts' AS ref_type, a.account_id AS ref_id,
       min(coalesce(max(ra.granted_date, rb.granted_date), ra.granted_date, rb.granted_date, a.created_date, :today)) AS event_date,
       ra.role_name AS role_a, rb.role_name AS role_b, s.risk_desc, ra.granted_date AS granted_a, rb.granted_date AS granted_b,
       count(*) AS pairs, group_concat(ra.role_name || ' + ' || rb.role_name, ', ' ORDER BY s.rule_id) AS pair_list,
       a.account_id, a.system_name, a.privilege, a.emp_id, e.emp_name, e.position, d.dept_name
FROM user_accounts a
JOIN user_roles ra ON ra.entity_code = a.entity_code AND ra.account_id = a.account_id
JOIN sod_rules s ON s.role_a = ra.role_name
JOIN user_roles rb ON rb.entity_code = a.entity_code AND rb.account_id = a.account_id AND rb.role_name = s.role_b
LEFT JOIN employees e ON e.entity_code = a.entity_code AND e.emp_id = a.emp_id
LEFT JOIN departments d ON d.entity_code = e.entity_code AND d.dept_code = e.dept_code
WHERE {scope:a} AND a.status = '활성'
GROUP BY a.entity_code, a.account_id`,
    hit: (r) => ({
      title: `${owner(r)} 계정에 ${josa(r.role_a, '과', '와')} ${r.role_b}`,
      summary: `${whose(r)}${system(r)} 계정(${r.account_id})이 함께 가지면 안 되는 ${josa(r.role_a, '과', '와')} ${r.role_b} 권한을 ${dateKo(r.event_date)}부터 모두 갖고 있습니다.${r.pairs > 1 ? ` 이런 조합이 모두 ${r.pairs}쌍입니다.` : ''}`,
      party: r.emp_name,
      facts: [
        { label: '함께 가진 권한', value: r.pair_list, flag: true }, { label: '겹친 조합 수', value: r.pairs, format: 'int' }, { label: '겹치면 생기는 일', value: r.risk_desc },
        { label: `${r.role_a} 부여일`, value: r.granted_a, format: 'date' }, { label: `${r.role_b} 부여일`, value: r.granted_b, format: 'date' },
        { label: '계정', value: r.account_id }, { label: '시스템', value: r.system_name }, { label: '사용자', value: r.emp_name ?? r.emp_id }, { label: '부서', value: r.dept_name },
      ],
    }),
  },
  {
    id: 'ITG-03', kind: 'exception',
    sql: `
SELECT a.entity_code, 'user_accounts' AS ref_type, a.account_id AS ref_id,
       date(coalesce(a.last_login_date, a.created_date), '+' || (:days + 1) || ' days') AS event_date,
       days_between(coalesce(a.last_login_date, a.created_date), :today) AS idle_days,
       a.last_login_date, a.created_date, a.account_id, a.system_name, a.privilege, a.emp_id, e.emp_name, e.position, e.status AS emp_status, d.dept_name
FROM user_accounts a
LEFT JOIN employees e ON e.entity_code = a.entity_code AND e.emp_id = a.emp_id
LEFT JOIN departments d ON d.entity_code = e.entity_code AND d.dept_code = e.dept_code
WHERE {scope:a} AND a.status = '활성'
  AND days_between(coalesce(a.last_login_date, a.created_date), :today) > :days`,
    hit: (r, p) => ({
      title: `${owner(r)}, ${system(r)} 계정 ${int(r.idle_days)}일째 미사용`,
      summary: r.last_login_date
        ? `${whose(r)}${system(r)} 계정(${r.account_id})은 ${dateKo(r.last_login_date)}에 마지막으로 로그인한 뒤 ${int(r.idle_days)}일 동안 쓰지 않았는데 아직 활성 상태입니다.`
        : `${whose(r)}${system(r)} 계정(${r.account_id})은 ${dateKo(r.created_date)}에 만든 뒤 ${int(r.idle_days)}일 동안 한 번도 로그인하지 않았는데 아직 활성 상태입니다.`,
      party: r.emp_name,
      facts: [
        { label: '쓰지 않은 날', value: r.idle_days, format: 'days', flag: true }, { label: '미사용 기준', value: p.days as number, format: 'days' },
        r.last_login_date ? { label: '마지막 로그인', value: r.last_login_date, format: 'date', flag: true } : { label: '마지막 로그인', value: '없음', flag: true }, { label: '생성일', value: r.created_date, format: 'date' },
        { label: '계정', value: r.account_id }, { label: '시스템', value: r.system_name }, { label: '권한 구분', value: r.privilege, flag: r.privilege === '특권' },
        { label: '사용자', value: r.emp_name ?? r.emp_id }, { label: '재직 상태', value: r.emp_status }, { label: '부서', value: r.dept_name },
      ],
    }),
  },
  {
    // 기록에 사번이 없으면 계정 주인으로 본다.
    id: 'ITG-04', kind: 'exception',
    sql: `
SELECT l.entity_code, 'access_logs' AS ref_type, l.log_id AS ref_id, substr(l.accessed_at, 1, 10) AS event_date,
       l.accessed_at, l.system_name, l.record_count, l.ip_address, l.account_id, a.privilege,
       coalesce(l.emp_id, a.emp_id) AS emp_id, e.emp_name, e.position, e.resign_date, d.dept_name
FROM access_logs l
LEFT JOIN user_accounts a ON a.entity_code = l.entity_code AND a.account_id = l.account_id
LEFT JOIN employees e ON e.entity_code = l.entity_code AND e.emp_id = coalesce(l.emp_id, a.emp_id)
LEFT JOIN departments d ON d.entity_code = e.entity_code AND d.dept_code = e.dept_code
WHERE {scope:l} AND l.action = '다운로드' AND l.record_count >= :count`,
    hit: (r, p) => {
      const left = r.resign_date && r.accessed_at.slice(0, 10) > r.resign_date;
      const leaving = r.resign_date && !left;
      return {
        title: `${owner(r)}, ${system(r)} 자료 ${int(r.record_count)}건 내려받음`,
        summary: `${whose(r)}계정으로 ${dateTimeKo(r.accessed_at)}에 ${system(r)}에서 자료 ${int(r.record_count)}건을 한 번에 내려받았습니다.${left ? ` ${dateKo(r.resign_date)} 퇴사한 뒤의 기록입니다.` : leaving ? ` 이 직원의 퇴사일은 ${dateKo(r.resign_date)}입니다.` : ''}`,
        party: r.emp_name,
        facts: [
          { label: '내려받은 건수', value: r.record_count, format: 'int', flag: true }, { label: '건수 기준', value: p.count as number, format: 'int' }, { label: '접속 일시', value: r.accessed_at, format: 'datetime' },
          { label: '시스템', value: r.system_name }, { label: '계정', value: r.account_id }, { label: '권한 구분', value: r.privilege }, { label: '사용자', value: r.emp_name ?? r.emp_id }, { label: '부서', value: r.dept_name },
          ...(r.resign_date ? [{ label: '퇴사일', value: r.resign_date, format: 'date' as const, flag: true }] : []),
        ],
      };
    },
  },
  {
    id: 'ITG-05', kind: 'exception',
    sql: `
WITH failures AS (
  SELECT l.*, substr(l.accessed_at, 1, 10) AS day,
         row_number() OVER (PARTITION BY l.entity_code, l.account_id, substr(l.accessed_at, 1, 10) ORDER BY l.accessed_at, l.log_id) AS seq
  FROM access_logs l
  WHERE {scope:l} AND l.action = '로그인실패' AND l.account_id IS NOT NULL
),
daily AS (
  SELECT f.entity_code, f.account_id, f.day, max(CASE WHEN f.seq = 1 THEN f.log_id END) AS first_log_id,
         count(*) AS n, min(f.accessed_at) AS first_at, max(f.accessed_at) AS last_at, count(DISTINCT f.ip_address) AS ips
  FROM failures f
  GROUP BY f.entity_code, f.account_id, f.day
  HAVING count(*) >= :count
)
SELECT f.entity_code, 'access_logs' AS ref_type, f.first_log_id AS ref_id, f.day AS event_date,
       f.account_id, f.n, f.first_at, f.last_at, f.ips, a.system_name, a.status, a.emp_id, e.emp_name, e.position, d.dept_name
FROM daily f
LEFT JOIN user_accounts a ON a.entity_code = f.entity_code AND a.account_id = f.account_id
LEFT JOIN employees e ON e.entity_code = a.entity_code AND e.emp_id = a.emp_id
LEFT JOIN departments d ON d.entity_code = e.entity_code AND d.dept_code = e.dept_code`,
    hit: (r, p) => ({
      title: `${r.emp_name ?? r.account_id} 계정, 하루 ${int(r.n)}번 로그인 실패`,
      summary: `${whose(r)}계정(${r.account_id})에서 ${hasTime(r.first_at) ? `${dateKo(r.first_at)} ${clock(r.first_at)}부터 ${clock(r.last_at)}까지` : `${dateKo(r.first_at)}에`} 로그인에 ${int(r.n)}번 실패했습니다.${r.ips > 1 ? ` 접속한 IP 주소는 ${r.ips}곳입니다.` : ''} 본인이 시도한 것인지 확인이 필요합니다.`,
      party: r.emp_name,
      facts: [
        { label: '실패 횟수', value: r.n, format: 'int', flag: true }, { label: '하루 기준', value: p.count as number, format: 'int' }, { label: '첫 실패', value: r.first_at, format: 'datetime' }, { label: '마지막 실패', value: r.last_at, format: 'datetime' },
        { label: 'IP 주소 수', value: r.ips, format: 'int', flag: r.ips > 1 }, { label: '계정', value: r.account_id }, { label: '시스템', value: r.system_name }, { label: '계정 상태', value: r.status },
        { label: '사용자', value: r.emp_name ?? r.emp_id }, { label: '부서', value: r.dept_name },
      ],
    }),
  },
  {
    // 계정을 언제 잠갔거나 지웠는지는 자료에 없다. 지난달 값은 지금 활성인 계정 가운데 그때 이미 있던 것으로 구한다.
    id: 'ITG-06', kind: 'metric',
    sql: `
SELECT a.entity_code, m.month,
       100.0 * sum(a.privilege IS '특권') / count(*) AS value,
       sum(a.privilege IS '특권') AS privileged, count(*) AS accounts
FROM run_months m
JOIN user_accounts a ON coalesce(a.created_date, '') <= m.month_end
WHERE {scope:a} AND a.status = '활성'
GROUP BY a.entity_code, m.month`,
    hit: (r) => ({
      title: `활성 계정의 ${pct(r.value)}가 특권 계정`,
      summary: `${monthKo(r.month)} 말 기준으로 활성 계정 ${int(r.accounts)}개 가운데 ${int(r.privileged)}개가 특권 계정입니다. 비중은 ${pct(r.value)}입니다.`,
      facts: [{ label: '특권 계정 비중', value: r.value, format: 'pct', flag: true }, { label: '특권 계정', value: r.privileged, format: 'int', flag: true }, { label: '일반 계정', value: r.accounts - r.privileged, format: 'int' }, { label: '활성 계정', value: r.accounts, format: 'int' }],
    }),
  },
];

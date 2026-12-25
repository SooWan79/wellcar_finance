// 자금(TRY) 지표
import { dateTimeKo, dec, josa, maskAccount, monthKo, pct, won } from '../../format.ts';
import { offHours } from './finance.ts';
import type { Rule, RuleRow } from './types.ts';

const payee = (r: RuleRow): string => r.counterparty_name ?? '이름이 적히지 않은 상대';
const digits = (v: unknown): string => String(v ?? '').replace(/\D/g, '');
const sameAccount = (r: RuleRow): boolean => digits(r.payee_account) === digits(r.counterparty_account);

export const RULES: Rule[] = [
  {
    // 상대 계좌가 비어 있는 출금(은행 간 자금 이동, 급여, 세금)과 우리 법인의 다른 계좌로 옮긴 돈은 걸지 않는다.
    // 거래처 변경 기록에 남은 예전 계좌도 등록됐던 계좌로 본다. 지급에 적힌 계좌라고 해서 빼지는 않는다. 등록하지 않은 계좌를 지급에 바로 적어 보낸 돈이 바로 찾으려는 것이다.
    // 변경 기록을 아직 연결하지 않았거나 기록에 예전 계좌가 적히지 않은 법인은 예전 계좌를 알 수 없으므로, 같은 거래처에 석 달 넘게 써 온 계좌를 예전 계좌로 본다.
    id: 'TRY-01', kind: 'exception',
    sql: `
WITH known AS (
  SELECT v.entity_code, digits(v.bank_account) AS account FROM vendors v WHERE {scope:v}
  UNION
  SELECT e.entity_code, digits(e.bank_account) FROM employees e WHERE {scope:e}
  UNION
  SELECT o.entity_code, digits(o.account_no) FROM (SELECT DISTINCT entity_code, account_no FROM bank_transactions) o WHERE {scope:o}
  UNION
  SELECT c.entity_code, digits(c.old_value) FROM vendor_changes c WHERE {scope:c} AND c.field = '계좌번호'
  UNION
  SELECT c.entity_code, digits(c.new_value) FROM vendor_changes c WHERE {scope:c} AND c.field = '계좌번호'
)
SELECT b.entity_code, 'bank_transactions' AS ref_type, b.txn_id AS ref_id, substr(b.txn_at, 1, 10) AS event_date,
       b.txn_id, b.txn_at, b.amount_krw, b.bank_name, b.counterparty_name, b.counterparty_account, b.memo, b.payment_id, p.payee_account,
       coalesce(i.emp_name, b.initiated_by) AS initiator, coalesce(a.emp_name, b.approved_by) AS approver
FROM bank_transactions b
LEFT JOIN payments p ON p.entity_code = b.entity_code AND p.payment_id = b.payment_id
LEFT JOIN employees i ON i.entity_code = b.entity_code AND i.emp_id = b.initiated_by
LEFT JOIN employees a ON a.entity_code = b.entity_code AND a.emp_id = b.approved_by
WHERE {scope:b} AND b.direction = '출금' AND b.txn_at IS NOT NULL AND b.amount_krw >= :min_krw
  AND digits(b.counterparty_account) <> ''
  AND NOT EXISTS (SELECT 1 FROM known k WHERE k.entity_code = b.entity_code AND k.account = digits(b.counterparty_account))
  AND (EXISTS (SELECT 1 FROM vendor_changes c WHERE c.entity_code = b.entity_code AND c.field = '계좌번호' AND digits(c.old_value) <> '')
    OR NOT EXISTS (SELECT 1 FROM payments q WHERE q.entity_code = p.entity_code AND q.vendor_id = p.vendor_id
      AND digits(q.payee_account) = digits(b.counterparty_account) AND q.paid_at < date(b.txn_at, '-90 days')))`,
    hit: (r, p) => ({
      title: `등록 안 된 ${r.counterparty_name ? `${r.counterparty_name} ` : ''}계좌로 ${won(r.amount_krw)}`,
      summary: `${dateTimeKo(r.txn_at)}에 ${josa(payee(r), '으로', '로')} ${won(r.amount_krw)}이 나갔는데, 받은 계좌가 거래처나 임직원 계좌로 등록돼 있지 않습니다. ${!r.payment_id ? '연결된 ERP 지급도 없습니다.' : !r.payee_account ? '연결된 지급에는 받는 계좌가 적혀 있지 않습니다.' : sameAccount(r) ? '등록하지 않은 계좌를 지급에 바로 적어 보냈습니다.' : '연결된 지급에 적힌 계좌와도 다릅니다.'}`,
      party: r.counterparty_name, amount: r.amount_krw,
      facts: [
        { label: '거래 일시', value: r.txn_at, format: 'datetime' }, { label: '받은 사람', value: r.counterparty_name }, { label: '받은 계좌', value: maskAccount(r.counterparty_account), flag: true }, { label: '출금액', value: r.amount_krw, format: 'krw' }, { label: '기준 금액', value: Number(p.min_krw), format: 'krw' },
        { label: '연결된 지급', value: r.payment_id ?? '없음', flag: !r.payment_id }, ...(r.payment_id ? [{ label: '지급에 적힌 계좌', value: maskAccount(r.payee_account), flag: !sameAccount(r) }] : []),
        { label: '이체 등록자', value: r.initiator }, { label: '이체 승인자', value: r.approver }, { label: '메모', value: r.memo },
      ],
    }),
  },
  {
    // 심야는 시작 시각부터 끝 시각 직전까지다(22시~6시면 22:00~05:59). 시각은 그 법인의 현지 시각이다. 0시 0분 0초 정각은 날짜만 들어온 거래라 휴일인지만 본다.
    id: 'TRY-02', kind: 'exception',
    sql: `
WITH outgoing AS (
  SELECT b.*, substr(b.txn_at, 1, 10) AS txn_date, strftime('%w', substr(b.txn_at, 1, 10)) AS weekday,
         CASE WHEN substr(b.txn_at, 12) > '00:00:00' THEN CAST(substr(b.txn_at, 12, 2) AS INTEGER) END AS txn_hour
  FROM bank_transactions b
  WHERE {scope:b} AND b.direction = '출금' AND b.amount_krw >= :min_krw
), timed AS (
  SELECT o.*, CASE WHEN :night_from > :night_to THEN txn_hour >= :night_from OR txn_hour < :night_to
                   ELSE txn_hour >= :night_from AND txn_hour < :night_to END AS is_night
  FROM outgoing o
)
SELECT t.entity_code, 'bank_transactions' AS ref_type, t.txn_id AS ref_id, t.txn_date AS event_date,
       t.txn_at, t.amount_krw, t.counterparty_name, t.bank_name, t.memo, t.weekday, t.is_night, h.holiday_date IS NOT NULL AS is_holiday, h.holiday_name,
       coalesce(i.emp_name, t.initiated_by) AS initiator, coalesce(a.emp_name, t.approved_by) AS approver
FROM timed t
JOIN entities n ON n.entity_code = t.entity_code
LEFT JOIN holidays h ON h.country = n.country AND h.holiday_date = t.txn_date
LEFT JOIN employees i ON i.entity_code = t.entity_code AND i.emp_id = t.initiated_by
LEFT JOIN employees a ON a.entity_code = t.entity_code AND a.emp_id = t.approved_by
WHERE h.holiday_date IS NOT NULL OR t.weekday IN ('0', '6') OR t.is_night`,
    hit: (r, p) => ({
      title: `${offHours(r)}에 나간 ${won(r.amount_krw)}${r.counterparty_name ? `, ${r.counterparty_name}` : ''}`,
      summary: `${offHours(r)}인 ${dateTimeKo(r.txn_at)}에 ${josa(payee(r), '으로', '로')} ${won(r.amount_krw)}이 나갔습니다. ${r.initiator ? `이체를 등록한 사람은 ${r.initiator}입니다.` : '이체를 등록한 사람은 기록되지 않았습니다.'}`,
      party: r.counterparty_name, amount: r.amount_krw,
      facts: [
        { label: '거래 일시', value: r.txn_at, format: 'datetime', flag: true }, { label: '구분', value: offHours(r), flag: true }, { label: '받은 사람', value: r.counterparty_name }, { label: '이체금액', value: r.amount_krw, format: 'krw' }, { label: '기준 금액', value: Number(p.min_krw), format: 'krw' },
        { label: '이체 등록자', value: r.initiator }, { label: '이체 승인자', value: r.approver }, { label: '은행', value: r.bank_name }, { label: '메모', value: r.memo },
      ],
    }),
  },
  {
    id: 'TRY-03', kind: 'exception',
    sql: `
SELECT b.entity_code, 'bank_transactions' AS ref_type, b.txn_id AS ref_id, substr(b.txn_at, 1, 10) AS event_date,
       b.txn_at, b.amount_krw, b.counterparty_name, b.bank_name, b.memo, coalesce(e.emp_name, b.initiated_by) AS initiator, d.dept_name
FROM bank_transactions b
LEFT JOIN employees e ON e.entity_code = b.entity_code AND e.emp_id = b.initiated_by
LEFT JOIN departments d ON d.entity_code = e.entity_code AND d.dept_code = e.dept_code
WHERE {scope:b} AND b.direction = '출금' AND b.txn_at IS NOT NULL AND b.amount_krw >= :min_krw AND b.initiated_by = b.approved_by`,
    hit: (r, p) => ({
      title: `${josa(r.initiator, '이', '가')} 혼자 보낸 ${won(r.amount_krw)}`,
      summary: `${dateTimeKo(r.txn_at)}에 ${josa(payee(r), '으로', '로')} ${won(r.amount_krw)}을 이체했는데, 등록자와 승인자가 모두 ${r.initiator}입니다.`,
      party: r.counterparty_name, amount: r.amount_krw,
      facts: [
        { label: '이체 등록자', value: r.initiator, flag: true }, { label: '이체 승인자', value: r.initiator, flag: true }, { label: '부서', value: r.dept_name }, { label: '거래 일시', value: r.txn_at, format: 'datetime' }, { label: '받은 사람', value: r.counterparty_name },
        { label: '이체금액', value: r.amount_krw, format: 'krw' }, { label: '기준 금액', value: Number(p.min_krw), format: 'krw' }, { label: '은행', value: r.bank_name }, { label: '메모', value: r.memo },
      ],
    }),
  },
  {
    // 월 비용은 매출원가와 판매관리비를 더한 금액이다.
    id: 'TRY-04', kind: 'metric',
    sql: `
SELECT f.entity_code, m.month, 1.0 * f.cash_krw / avg(c.cogs_krw + c.sga_krw) AS value, f.cash_krw, avg(c.cogs_krw + c.sga_krw) AS cost_krw,
       f.current_liabilities_krw
FROM run_months m
JOIN monthly_financials f ON f.month = m.month
JOIN monthly_financials c ON c.entity_code = f.entity_code AND c.month BETWEEN substr(m.from3, 1, 7) AND m.month
WHERE {scope:f} AND f.cash_krw IS NOT NULL
GROUP BY f.entity_code, m.month
HAVING avg(c.cogs_krw + c.sga_krw) > 0`,
    hit: (r) => ({
      title: `현금으로 버틸 수 있는 기간 ${dec(r.value)}개월`,
      summary: `${monthKo(r.month)} 말 현금성 자산이 ${won(r.cash_krw)}입니다. 최근 석 달의 평균 월 비용 ${won(r.cost_krw)}으로 나누면 ${dec(r.value)}개월 치입니다.`,
      amount: r.cash_krw,
      facts: [{ label: '현금 보유 개월 수', value: r.value, format: 'num', flag: true }, { label: '현금성 자산', value: r.cash_krw, format: 'krw' }, { label: '평균 월 비용', value: r.cost_krw, format: 'krw' }, { label: '유동부채', value: r.current_liabilities_krw, format: 'krw' }],
    }),
  },
  {
    // 통화가 다르면 받을 돈과 줄 돈이 서로 상쇄되지 않으므로, 통화별 노출액의 크기를 더한다.
    id: 'TRY-05', kind: 'metric',
    sql: `
SELECT x.entity_code, m.month, 100.0 * sum(abs(coalesce(x.hedged_krw, 0))) / sum(abs(x.exposure_krw)) AS value,
       sum(abs(coalesce(x.hedged_krw, 0))) AS hedged_krw, sum(abs(x.exposure_krw)) AS exposure_krw, group_concat(x.currency, ', ') AS currencies
FROM fx_exposures x
JOIN run_months m ON m.month = x.month
WHERE {scope:x} AND x.exposure_krw IS NOT NULL
GROUP BY x.entity_code, m.month
HAVING sum(abs(x.exposure_krw)) > 0`,
    hit: (r) => ({
      title: `환헤지 비율이 ${pct(r.value)}`,
      summary: `${monthKo(r.month)} 말 외화 순노출액 ${won(r.exposure_krw)}(${r.currencies}) 가운데 ${won(r.hedged_krw)}만 헤지했습니다. 나머지는 환율이 움직이는 대로 손익에 나타납니다.`,
      amount: Math.max(0, r.exposure_krw - r.hedged_krw),
      facts: [{ label: '헤지 비율', value: r.value, format: 'pct', flag: true }, { label: '외화 순노출액', value: r.exposure_krw, format: 'krw' }, { label: '헤지 금액', value: r.hedged_krw, format: 'krw' }, { label: '헤지하지 않은 금액', value: Math.max(0, r.exposure_krw - r.hedged_krw), format: 'krw' }, { label: '통화', value: r.currencies }],
    }),
  },
  {
    // 자본이 0 이하면 비율을 계산할 수 없다. 가장 위험한 상태를 놓치지 않도록 999%로 둔다.
    id: 'TRY-06', kind: 'metric',
    sql: `
SELECT f.entity_code, m.month, CASE WHEN f.equity_krw > 0 THEN 100.0 * f.total_liabilities_krw / f.equity_krw ELSE 999 END AS value,
       f.total_liabilities_krw, f.equity_krw, f.current_liabilities_krw, f.cash_krw
FROM monthly_financials f
JOIN run_months m ON m.month = f.month
WHERE {scope:f} AND f.total_liabilities_krw IS NOT NULL AND f.equity_krw IS NOT NULL`,
    hit: (r) => ({
      title: r.equity_krw > 0 ? `부채가 자본의 ${pct(r.value)}` : '자본이 모두 잠식된 상태',
      summary: `${monthKo(r.month)} 말 부채가 ${won(r.total_liabilities_krw)}, 자본이 ${won(r.equity_krw)}입니다. ${r.equity_krw > 0 ? `부채비율은 ${pct(r.value)}입니다.` : '자본이 0 이하여서 부채비율을 계산할 수 없습니다.'}`,
      amount: r.total_liabilities_krw,
      facts: [{ label: '부채비율', value: r.equity_krw > 0 ? r.value : null, format: 'pct', flag: r.equity_krw > 0 }, { label: '부채 총계', value: r.total_liabilities_krw, format: 'krw' }, { label: '자본 총계', value: r.equity_krw, format: 'krw', flag: r.equity_krw <= 0 }, { label: '유동부채', value: r.current_liabilities_krw, format: 'krw' }, { label: '현금성 자산', value: r.cash_krw, format: 'krw' }],
    }),
  },
];

// 결산과 회계(R2R) 지표
import { dateKo, dateTimeKo, josa, monthKo, pct, won } from '../../format.ts';
import { voucherSql } from '../../dict/voucher.ts';
import type { Rule, RuleRow } from './types.ts';

const memo = (r: RuleRow): string => (r.description ? `적요는 "${r.description}"입니다.` : '적요가 비어 있습니다.');
const accounts = (r: RuleRow): string => `${r.debit_name ?? '-'} / ${r.credit_name ?? '-'}${r.siblings ? ` 외 ${r.siblings}` : ''}`;

/** 업무 시간이 아닌 까닭. holiday_name, weekday(0 일요일~6 토요일), is_holiday, is_night 열을 읽는다. 예: '토요일 심야' */
export function offHours(r: RuleRow): string {
  const day = r.holiday_name ? `공휴일(${r.holiday_name})` : r.weekday === '0' ? '일요일' : r.weekday === '6' ? '토요일' : r.is_holiday ? '공휴일' : '';
  return [day, r.is_night ? '심야' : ''].filter(Boolean).join(' ');
}

export const RULES: Rule[] = [
  {
    // 심야는 시작 시각부터 끝 시각 직전까지다(22시~6시면 22:00~05:59). 0시 0분 0초 정각은 날짜만 들어온 전표라 휴일인지만 본다.
    id: 'R2R-01', kind: 'exception',
    sql: `
WITH manual AS (
  SELECT j.*, {voucher:j} AS voucher_krw, substr(j.entry_at, 1, 10) AS entry_date, strftime('%w', substr(j.entry_at, 1, 10)) AS weekday,
         CASE WHEN substr(j.entry_at, 12) > '00:00:00' THEN CAST(substr(j.entry_at, 12, 2) AS INTEGER) END AS entry_hour
  FROM journal_entries j
  WHERE {scope:j} AND j.source = '수기' AND {voucher:j} >= :min_krw
), timed AS (
  SELECT m.*, CASE WHEN :night_from > :night_to THEN entry_hour >= :night_from OR entry_hour < :night_to
                   ELSE entry_hour >= :night_from AND entry_hour < :night_to END AS is_night
  FROM manual m
)
SELECT t.entity_code, 'journal_entries' AS ref_type, t.je_no AS ref_id, t.entry_date AS event_date,
       t.je_no, t.entry_at, t.posting_date, t.voucher_krw AS amount_krw, t.amount_krw AS pair_krw, t.description, t.weekday, t.is_night, h.holiday_date IS NOT NULL AS is_holiday, h.holiday_name,
       coalesce(e.emp_name, t.created_by) AS creator, coalesce(d.account_name, t.account_debit) AS debit_name, coalesce(c.account_name, t.account_credit) AS credit_name
FROM timed t
JOIN entities n ON n.entity_code = t.entity_code
LEFT JOIN holidays h ON h.country = n.country AND h.holiday_date = t.entry_date
LEFT JOIN employees e ON e.entity_code = t.entity_code AND e.emp_id = t.created_by
LEFT JOIN accounts d ON d.account_code = t.account_debit
LEFT JOIN accounts c ON c.account_code = t.account_credit
WHERE h.holiday_date IS NOT NULL OR t.weekday IN ('0', '6') OR t.is_night`,
    hit: (r, p) => ({
      title: `${offHours(r)}에 넣은 ${won(r.amount_krw)} 전표`,
      summary: `${josa(r.creator ?? '작성자 미상', '이', '가')} ${offHours(r)}인 ${dateTimeKo(r.entry_at)}에 ${won(r.amount_krw)} 전표를 손으로 입력했습니다. ${memo(r)}`,
      party: r.creator, amount: r.amount_krw,
      facts: [
        { label: '입력 일시', value: r.entry_at, format: 'datetime', flag: true }, { label: '구분', value: offHours(r), flag: true }, { label: '전표금액', value: r.amount_krw, format: 'krw' }, { label: '기준 금액', value: Number(p.min_krw), format: 'krw' },
        { label: '작성자', value: r.creator }, { label: '차변 / 대변', value: accounts(r) }, { label: '전기일', value: r.posting_date, format: 'date' }, { label: '적요', value: r.description }, { label: '전표번호', value: r.je_no },
      ],
    }),
  },
  {
    id: 'R2R-02', kind: 'exception',
    sql: `
SELECT j.entity_code, 'journal_entries' AS ref_type, j.je_no AS ref_id, substr(j.entry_at, 1, 10) AS event_date,
       j.je_no, j.posting_date, j.entry_at, {voucher:j} AS amount_krw, j.amount_krw AS pair_krw, j.description,
       days_between(date(j.posting_date, 'start of month', '+1 month', '-1 day'), j.entry_at) AS late_days, f.closed_date,
       coalesce(e.emp_name, j.created_by) AS creator, coalesce(d.account_name, j.account_debit) AS debit_name, coalesce(c.account_name, j.account_credit) AS credit_name
FROM journal_entries j
LEFT JOIN monthly_financials f ON f.entity_code = j.entity_code AND f.month = substr(j.posting_date, 1, 7)
LEFT JOIN employees e ON e.entity_code = j.entity_code AND e.emp_id = j.created_by
LEFT JOIN accounts d ON d.account_code = j.account_debit
LEFT JOIN accounts c ON c.account_code = j.account_credit
WHERE {scope:j} AND j.source = '수기' AND {voucher:j} >= :min_krw
  AND days_between(date(j.posting_date, 'start of month', '+1 month', '-1 day'), j.entry_at) > :days`,
    hit: (r, p) => ({
      title: `${+r.posting_date.slice(5, 7)}월 장부에 ${r.late_days}일 늦게 넣은 전표`,
      summary: `${josa(r.creator ?? '작성자 미상', '이', '가')} ${dateKo(r.event_date)}에 ${won(r.amount_krw)} 전표를 ${dateKo(r.posting_date)} 날짜로 입력했습니다. ${monthKo(r.posting_date)} 말일에서 ${r.late_days}일이 지난 때입니다. ${memo(r)}`,
      party: r.creator, amount: r.amount_krw,
      facts: [
        { label: '전기일', value: r.posting_date, format: 'date', flag: true }, { label: '입력 일시', value: r.entry_at, format: 'datetime', flag: true }, { label: '월말 뒤 지난 날', value: r.late_days, format: 'days', flag: true }, { label: '마감 여유', value: Number(p.days), format: 'days' },
        { label: '결산 마감일', value: r.closed_date, format: 'date' }, { label: '전표금액', value: r.amount_krw, format: 'krw' }, { label: '작성자', value: r.creator }, { label: '차변 / 대변', value: accounts(r) }, { label: '적요', value: r.description }, { label: '전표번호', value: r.je_no },
      ],
    }),
  },
  {
    // 환산한 금액에 소수가 남으면 딱 떨어지는 금액이 아니므로 나머지(%) 대신 곱해서 견준다.
    id: 'R2R-03', kind: 'exception',
    sql: `
SELECT j.entity_code, 'journal_entries' AS ref_type, j.je_no AS ref_id, substr(j.entry_at, 1, 10) AS event_date,
       j.je_no, j.posting_date, {voucher:j} AS amount_krw, j.amount_krw AS pair_krw, j.description,
       coalesce(e.emp_name, j.created_by) AS creator, coalesce(d.account_name, j.account_debit) AS debit_name, coalesce(c.account_name, j.account_credit) AS credit_name
FROM journal_entries j
LEFT JOIN employees e ON e.entity_code = j.entity_code AND e.emp_id = j.created_by
LEFT JOIN accounts d ON d.account_code = j.account_debit
LEFT JOIN accounts c ON c.account_code = j.account_credit
WHERE {scope:j} AND j.source = '수기' AND j.entry_at IS NOT NULL AND {voucher:j} >= :min_krw
  AND {voucher:j} = CAST({voucher:j} / 10000000 AS INTEGER) * 10000000`,
    hit: (r, p) => ({
      title: `딱 떨어지는 ${won(r.amount_krw)} 수기 전표`,
      summary: `${josa(r.creator ?? '작성자 미상', '이', '가')} ${dateKo(r.event_date)}에 천만 원 단위로 떨어지는 ${won(r.amount_krw)} 전표를 손으로 입력했습니다. ${memo(r)}`,
      party: r.creator, amount: r.amount_krw,
      facts: [
        { label: '전표금액', value: r.amount_krw, format: 'krw', flag: true }, { label: '기준 금액', value: Number(p.min_krw), format: 'krw' }, { label: '입력일', value: r.event_date, format: 'date' }, { label: '전기일', value: r.posting_date, format: 'date' },
        { label: '작성자', value: r.creator }, { label: '차변 / 대변', value: accounts(r) }, { label: '적요', value: r.description }, { label: '전표번호', value: r.je_no },
      ],
    }),
  },
  {
    id: 'R2R-04', kind: 'exception',
    sql: `
SELECT j.entity_code, 'journal_entries' AS ref_type, j.je_no AS ref_id, substr(j.entry_at, 1, 10) AS event_date,
       j.je_no, j.entry_at, j.posting_date, {voucher:j} AS amount_krw, j.amount_krw AS pair_krw, j.description, j.approved_by,
       coalesce(e.emp_name, j.created_by) AS creator, coalesce(d.account_name, j.account_debit) AS debit_name, coalesce(c.account_name, j.account_credit) AS credit_name
FROM journal_entries j
LEFT JOIN employees e ON e.entity_code = j.entity_code AND e.emp_id = j.created_by
LEFT JOIN accounts d ON d.account_code = j.account_debit
LEFT JOIN accounts c ON c.account_code = j.account_credit
WHERE {scope:j} AND j.source = '수기' AND j.entry_at IS NOT NULL AND {voucher:j} >= :min_krw
  AND (j.approved_by IS NULL OR j.approved_by = j.created_by)`,
    hit: (r, p) => ({
      title: r.approved_by ? `${josa(r.creator, '이', '가')} 쓰고 승인한 ${won(r.amount_krw)} 전표` : `승인자 없는 ${won(r.amount_krw)} 전표`,
      summary: `${josa(r.creator ?? '작성자 미상', '이', '가')} ${dateTimeKo(r.entry_at)}에 ${won(r.amount_krw)} 수기 전표를 입력했는데, ${r.approved_by ? '승인한 사람도 본인입니다' : '승인한 사람이 기록되지 않았습니다'}. ${memo(r)}`,
      party: r.creator, amount: r.amount_krw,
      facts: [
        { label: '작성자', value: r.creator, flag: Boolean(r.approved_by) }, { label: '승인자', value: r.approved_by ? r.creator : '없음', flag: true }, { label: '전표금액', value: r.amount_krw, format: 'krw' }, { label: '기준 금액', value: Number(p.min_krw), format: 'krw' },
        { label: '입력 일시', value: r.entry_at, format: 'datetime' }, { label: '전기일', value: r.posting_date, format: 'date' }, { label: '차변 / 대변', value: accounts(r) }, { label: '적요', value: r.description }, { label: '전표번호', value: r.je_no },
      ],
    }),
  },
  {
    // '차이 조정'을 찾을 때 '차이조정'처럼 붙여 쓴 적요도 함께 찾는다. 적요의 빈칸을 없애고 견주면 '책임 시공'이 '임시'에 걸리므로 그렇게 하지 않는다.
    id: 'R2R-05', kind: 'exception',
    sql: `
SELECT j.entity_code, 'journal_entries' AS ref_type, j.je_no AS ref_id, substr(j.entry_at, 1, 10) AS event_date,
       j.je_no, j.posting_date, {voucher:j} AS amount_krw, j.amount_krw AS pair_krw, j.description, group_concat(w.value, ', ') AS found,
       coalesce(e.emp_name, j.created_by) AS creator, coalesce(d.account_name, j.account_debit) AS debit_name, coalesce(c.account_name, j.account_credit) AS credit_name
FROM journal_entries j
JOIN json_each(:words) w ON w.value <> '' AND (instr(j.description, w.value) > 0 OR instr(j.description, replace(w.value, ' ', '')) > 0)
LEFT JOIN employees e ON e.entity_code = j.entity_code AND e.emp_id = j.created_by
LEFT JOIN accounts d ON d.account_code = j.account_debit
LEFT JOIN accounts c ON c.account_code = j.account_credit
WHERE {scope:j} AND j.source = '수기' AND j.entry_at IS NOT NULL AND {voucher:j} >= :min_krw
GROUP BY j.entity_code, j.je_no`,
    hit: (r, p) => ({
      title: `"${r.found}" 적요의 ${won(r.amount_krw)} 전표`,
      summary: `${josa(r.creator ?? '작성자 미상', '이', '가')} ${dateKo(r.event_date)}에 입력한 ${won(r.amount_krw)} 수기 전표의 적요가 "${r.description}"입니다. 무엇을 왜 고쳤는지 근거를 확인해야 합니다.`,
      party: r.creator, amount: r.amount_krw,
      facts: [
        { label: '적요', value: r.description, flag: true }, { label: '찾은 말', value: r.found, flag: true }, { label: '전표금액', value: r.amount_krw, format: 'krw' }, { label: '기준 금액', value: Number(p.min_krw), format: 'krw' },
        { label: '입력일', value: r.event_date, format: 'date' }, { label: '전기일', value: r.posting_date, format: 'date' }, { label: '작성자', value: r.creator }, { label: '차변 / 대변', value: accounts(r) }, { label: '전표번호', value: r.je_no },
      ],
    }),
  },
  {
    // 계정코드는 회사마다 달라 계정과목명으로 찾는다. '임원가지급금' 같은 하위 계정도 들어간다.
    id: 'R2R-06', kind: 'exception',
    sql: `
WITH open AS (
  SELECT j.*, coalesce(d.account_name, j.account_debit) AS debit_name, sum(j.amount_krw) OVER (PARTITION BY j.entity_code, ${voucherSql('j.je_no')}) AS advance_krw
  FROM journal_entries j
  LEFT JOIN accounts d ON d.account_code = j.account_debit
  WHERE {scope:j} AND coalesce(d.account_name, j.account_debit) LIKE '%가지급금%' AND j.cleared_date IS NULL AND j.posting_date < date(:today, -:days || ' days')
)
SELECT o.entity_code, 'journal_entries' AS ref_type, o.je_no AS ref_id, date(o.posting_date, (:days + 1) || ' days') AS event_date,
       o.je_no, o.posting_date, days_between(o.posting_date, :today) AS open_days, o.advance_krw AS amount_krw, o.amount_krw AS pair_krw, o.description, o.debit_name,
       coalesce(e.emp_name, o.created_by) AS creator, t.dept_name
FROM open o
LEFT JOIN employees e ON e.entity_code = o.entity_code AND e.emp_id = o.created_by
LEFT JOIN departments t ON t.entity_code = e.entity_code AND t.dept_code = e.dept_code
WHERE o.advance_krw >= :min_krw`,
    hit: (r, p) => ({
      title: `${r.open_days}일째 정리 안 된 가지급금 ${won(r.amount_krw)}`,
      summary: `${dateKo(r.posting_date)}에 나간 가지급금 ${won(r.amount_krw)}이 ${r.open_days}일이 지나도록 정리되지 않았습니다. ${r.creator ? `전표는 ${josa(r.creator, '이', '가')} 작성했습니다. ` : ''}${memo(r)}`,
      party: r.creator, amount: r.amount_krw,
      facts: [
        { label: '경과일', value: r.open_days, format: 'days', flag: true }, { label: '기준 경과일', value: Number(p.days), format: 'days' }, { label: '가지급금', value: r.amount_krw, format: 'krw', flag: true }, { label: '전기일', value: r.posting_date, format: 'date' },
        { label: '계정', value: r.debit_name }, { label: '작성자', value: r.creator }, { label: '부서', value: r.dept_name }, { label: '적요', value: r.description }, { label: '전표번호', value: r.je_no },
      ],
    }),
  },
  {
    // 처분금액이 비어 있으면 판 것이 아니라 폐기한 것으로 보고 뺀다. 0원은 거저 넘긴 것이라 건다.
    id: 'R2R-07', kind: 'exception',
    sql: `
SELECT f.entity_code, 'fixed_assets' AS ref_type, f.asset_id AS ref_id, f.disposed_date AS event_date,
       f.asset_id, f.asset_name, f.category, f.acquired_date, f.acquired_cost_krw, f.book_value_krw, f.disposal_price_krw, f.disposed_to,
       coalesce(e.emp_name, f.approved_by) AS approver, days_between(f.acquired_date, f.disposed_date) AS held_days,
       coalesce(100.0 * f.disposal_price_krw < f.book_value_krw * :pct, 0) AS is_cheap,
       coalesce(f.disposed_date <= date(f.acquired_date, :months || ' months'), 0) AS is_short
FROM fixed_assets f
LEFT JOIN employees e ON e.entity_code = f.entity_code AND e.emp_id = f.approved_by
WHERE {scope:f} AND f.disposed_date IS NOT NULL AND f.disposal_price_krw IS NOT NULL
  AND (100.0 * f.disposal_price_krw < f.book_value_krw * :pct OR f.disposed_date <= date(f.acquired_date, :months || ' months'))`,
    hit: (r, p) => {
      const ratio = r.book_value_krw > 0 ? (100 * r.disposal_price_krw) / r.book_value_krw : null;
      const name = r.asset_name ?? r.asset_id;
      const months = r.held_days == null ? null : Math.floor(r.held_days / 30.4375);
      const held = months == null ? null : months < 1 ? `${r.held_days}일` : `${months}개월`;
      return {
        title: r.is_cheap ? `장부가의 ${pct(ratio, 0)}에 판 ${name}` : r.held_days === 0 ? `산 날 바로 판 ${name}` : `산 지 ${held} 만에 판 ${name}`,
        summary: `${dateKo(r.event_date)}에 ${josa(name, '을', '를')} ${r.disposed_to ? `${r.disposed_to}에 ` : ''}${won(r.disposal_price_krw)}에 팔았습니다. ${r.book_value_krw == null ? '장부가액은 기록되지 않았습니다' : `장부가액은 ${won(r.book_value_krw)}입니다`}.${held == null ? '' : r.held_days === 0 ? ' 산 날 바로 판 것입니다.' : ` 산 지 ${held}이 지난 때입니다.`}`,
        party: r.disposed_to, amount: r.disposal_price_krw,
        facts: [
          { label: '자산', value: name }, { label: '처분금액', value: r.disposal_price_krw, format: 'krw' }, { label: '장부가액', value: r.book_value_krw, format: 'krw' },
          { label: '장부가액 대비', value: ratio, format: 'pct', flag: r.is_cheap === 1 }, { label: '기준 비율', value: Number(p.pct), format: 'pct' }, { label: '취득일', value: r.acquired_date, format: 'date' },
          { label: '보유 기간', value: held, flag: r.is_short === 1 }, { label: '기준 기간', value: `${p.months}개월` }, { label: '사 간 곳', value: r.disposed_to }, { label: '승인자', value: r.approver },
        ],
      };
    },
  },
  {
    id: 'R2R-08', kind: 'metric',
    sql: `
WITH ranked AS (
  SELECT p.*, 100.0 * p.est_total_cost_krw / p.contract_amount_krw AS cost_rate, count(*) OVER (PARTITION BY p.entity_code, p.month) AS n,
         row_number() OVER (PARTITION BY p.entity_code, p.month ORDER BY 1.0 * p.est_total_cost_krw / p.contract_amount_krw DESC, p.project_code) AS rank_no
  FROM project_monthly p
  WHERE {scope:p} AND p.contract_amount_krw > 0 AND p.est_total_cost_krw IS NOT NULL
)
SELECT r.entity_code, r.month, r.cost_rate AS value, r.project_code, r.project_name, r.contract_amount_krw, r.est_total_cost_krw, r.cost_to_date_krw, r.progress_pct, r.n
FROM ranked r
JOIN run_months m ON m.month = r.month
WHERE r.rank_no = 1`,
    hit: (r) => {
      const name = r.project_name ?? r.project_code;
      const margin = r.contract_amount_krw - r.est_total_cost_krw;
      return {
        title: `${name}, 예정원가가 도급금액의 ${pct(r.value)}`,
        summary: `${monthKo(r.month)} 말 ${name}의 총 예정원가가 ${won(r.est_total_cost_krw)}으로 도급금액 ${won(r.contract_amount_krw)}의 ${pct(r.value)}입니다. ${margin < 0 ? `이대로 끝나면 ${won(-margin)} 손실이 예상됩니다.` : `남는 이익은 ${won(margin)}입니다.`}`,
        party: name, amount: r.est_total_cost_krw,
        facts: [
          { label: '공사', value: name, flag: true }, { label: '예정원가율', value: r.value, format: 'pct', flag: true }, { label: '총 예정원가', value: r.est_total_cost_krw, format: 'krw' }, { label: '도급금액', value: r.contract_amount_krw, format: 'krw' },
          { label: '누적 원가', value: r.cost_to_date_krw, format: 'krw' }, { label: '진행률', value: r.progress_pct, format: 'pct' }, { label: '진행 중인 공사 수', value: r.n, format: 'int' },
        ],
      };
    },
  },
  {
    // 많이 청구한 공사가 적게 청구한 공사를 가리지 않도록, 미청구 금액은 공사별로 구해 더한다.
    id: 'R2R-09', kind: 'metric',
    sql: `
WITH projects AS (
  SELECT p.entity_code, p.month, coalesce(p.project_name, p.project_code) AS project_name, p.revenue_to_date_krw,
         max(p.revenue_to_date_krw - coalesce(p.billed_to_date_krw, 0), 0) AS unbilled_krw,
         row_number() OVER (PARTITION BY p.entity_code, p.month ORDER BY p.revenue_to_date_krw - coalesce(p.billed_to_date_krw, 0) DESC, p.project_code) AS rank_no
  FROM project_monthly p
  WHERE {scope:p} AND p.revenue_to_date_krw IS NOT NULL
)
SELECT p.entity_code, p.month, 100.0 * sum(p.unbilled_krw) / sum(p.revenue_to_date_krw) AS value,
       sum(p.unbilled_krw) AS unbilled_krw, sum(p.revenue_to_date_krw) AS revenue_krw, sum(p.unbilled_krw > 0) AS n,
       max(CASE WHEN p.rank_no = 1 THEN p.project_name END) AS top_name, max(p.unbilled_krw) AS top_krw
FROM projects p
JOIN run_months m ON m.month = p.month
GROUP BY p.entity_code, p.month
HAVING sum(p.revenue_to_date_krw) > 0`,
    hit: (r) => ({
      title: `청구하지 못한 공사 매출이 ${pct(r.value)}`,
      summary: `${monthKo(r.month)} 말까지 잡은 공사 매출 ${won(r.revenue_krw)} 가운데 ${won(r.unbilled_krw)}을 아직 청구하지 못했습니다. ${r.top_krw > 0 ? `${josa(r.top_name, '이', '가')} ${won(r.top_krw)}으로 가장 큽니다.` : ''}`.trim(),
      amount: r.unbilled_krw,
      facts: [
        { label: '미청구 비중', value: r.value, format: 'pct', flag: true }, { label: '미청구 금액', value: r.unbilled_krw, format: 'krw' }, { label: '누적 매출', value: r.revenue_krw, format: 'krw' },
        { label: '미청구가 있는 공사 수', value: r.n, format: 'int' }, { label: '미청구가 가장 큰 공사', value: r.top_name }, { label: '그 공사의 미청구 금액', value: r.top_krw, format: 'krw' },
      ],
    }),
  },
];

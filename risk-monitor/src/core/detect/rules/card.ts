// 법인카드(CRD) 지표
import { dateKo, dateTimeKo, int, josa, monthKo, pct, won } from '../../format.ts';
import { weekday } from '../../time.ts';
import type { Fact } from '../../types.ts';
import type { Rule, RuleRow } from './types.ts';

// 취소된 결제는 돈이 돌아온 거래라 모든 카드 지표에서 뺀다. 카드사 자료는 두 가지 모양으로 들어온다.
// - 원래 건의 승인 구분이 '취소'로 바뀐다. 그 건만 빼면 된다.
// - 원래 건은 '승인'으로 남고 음수 금액의 취소 전표가 따로 온다. 취소 전표만 빼면 쓰지 않은 돈이 사용으로 남으므로
//   카드, 가맹점, 금액이 모두 같아 정확히 상쇄되는 승인 건도 뺀다. 취소 한 건은 바로 앞에 남은 승인 한 건만 지운다.
//   일부만 취소한 건은 나머지를 쓴 것이므로 원래 건을 그대로 본다.
const USED = `
WITH canceled AS (  -- 음수 금액의 취소 전표가 있는 결제
  SELECT DISTINCT c.entity_code, c.card_id, c.merchant_name, -c.amount_krw AS pay_krw
  FROM card_transactions c
  WHERE {scope:c} AND c.amount_krw < 0
),
pay_flow AS (  -- 같은 결제의 승인(+1)과 취소(-1)를 시간순으로 더해 남은 건수를 센다
  SELECT c.*, t.txn_id, t.amount_krw, row_number() OVER same_pay AS seq,
         sum(CASE WHEN t.amount_krw > 0 THEN 1 ELSE -1 END) OVER same_pay AS left_count
  FROM canceled c
  JOIN card_transactions t ON t.entity_code = c.entity_code AND t.merchant_name = c.merchant_name AND t.card_id = c.card_id
   AND abs(t.amount_krw) = c.pay_krw AND (t.amount_krw < 0 OR t.approval_status IS NOT '취소')
  WINDOW same_pay AS (PARTITION BY c.entity_code, c.card_id, c.merchant_name, c.pay_krw ORDER BY t.used_at, t.amount_krw DESC, t.txn_id)
),
voided AS (  -- 뒤에 온 취소 전표와 상쇄된 승인 건
  SELECT f.entity_code, f.txn_id
  FROM (
    SELECT p.*, min(p.left_count) OVER (
             PARTITION BY p.entity_code, p.card_id, p.merchant_name, p.pay_krw
             ORDER BY p.seq ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING) AS later_min
    FROM pay_flow p
  ) f
  WHERE f.amount_krw > 0 AND f.later_min < f.left_count
),
used AS (  -- 취소되지 않은 사용 건
  SELECT t.*
  FROM card_transactions t
  LEFT JOIN voided v ON v.entity_code = t.entity_code AND v.txn_id = t.txn_id
  WHERE {scope:t} AND t.amount_krw > 0 AND t.approval_status IS NOT '취소' AND v.txn_id IS NULL
)`;

/** 사용 건 하나가 알림 하나가 되는 지표의 공통 열 */
const PICK = `
SELECT t.entity_code, 'card_transactions' AS ref_type, t.txn_id AS ref_id, substr(t.used_at, 1, 10) AS event_date,
       t.used_at, t.merchant_name, t.merchant_category, t.amount_krw, t.purpose, t.memo,
       t.emp_id, e.emp_name, e.position, d.dept_name`;
const WHO = `
LEFT JOIN employees e ON e.entity_code = t.entity_code AND e.emp_id = t.emp_id
LEFT JOIN departments d ON d.entity_code = e.entity_code AND d.dept_code = e.dept_code`;

const name = (r: RuleRow): string => r.emp_name ?? (r.emp_id ? `사번 ${r.emp_id}` : '이름 미확인 사용자');
const person = (r: RuleRow): string => (r.emp_name && r.position ? `${r.emp_name} ${r.position}` : r.emp_name ?? (r.emp_id ? `사번 ${r.emp_id} 사용자` : '이름이 확인되지 않은 사용자'));
const place = (r: RuleRow): string => r.merchant_name ?? '이름이 적히지 않은 가맹점';
const who = (r: RuleRow): string => josa(person(r), '이', '가');
const spent = (r: RuleRow): string => `${won(r.amount_krw)}을`;
/** 금액이 기준에 바짝 붙은 건은 만 원 단위로 줄이면 기준과 같아 보여 원까지 적는다 */
const exact = (n: number): string => `${int(n)}원`;
const dayName = (s: string): string => `${'일월화수목금토'[weekday(s)]}요일`;
const clock = (s: string): string => s.slice(11, 16);

/** 사용 건 하나의 근거 값. flag에 적은 항목에 빨간 표시를 한다 */
function useFacts(r: RuleRow, ...flag: string[]): Fact[] {
  const facts: Fact[] = [
    { label: '사용 일시', value: r.used_at, format: 'datetime' }, { label: '사용자', value: r.emp_name ?? r.emp_id }, { label: '부서', value: r.dept_name },
    { label: '가맹점', value: r.merchant_name }, { label: '업종', value: r.merchant_category }, { label: '사용금액', value: r.amount_krw, format: 'krw' },
    { label: '사용 목적', value: r.purpose }, { label: '정산 메모', value: r.memo },
  ];
  return facts.map((f) => (flag.includes(f.label) ? { ...f, flag: true } : f));
}

const REGION = new Intl.DisplayNames('ko', { type: 'region' });
/** 'JP' = '일본'. 국가코드가 아닌 값이면 적힌 그대로 */
function countryName(code: string): string {
  try { return REGION.of(code) ?? code; } catch { return code; }
}

export const RULES: Rule[] = [
  {
    id: 'CRD-01', kind: 'exception',
    sql: `${USED}${PICK},
       coalesce(nullif(trim(h.holiday_name), ''), CASE strftime('%w', t.used_at) WHEN '0' THEN '일요일' WHEN '6' THEN '토요일' ELSE '공휴일' END) AS day_off
FROM used t
JOIN entities n ON n.entity_code = t.entity_code
LEFT JOIN holidays h ON h.country = n.country AND h.holiday_date = substr(t.used_at, 1, 10)${WHO}
WHERE (h.holiday_date IS NOT NULL OR strftime('%w', t.used_at) IN ('0', '6'))
  AND t.amount_krw >= :min_krw
  AND coalesce(t.merchant_category, '') NOT IN (SELECT value FROM json_each(:exempt))`,
    hit: (r, p) => ({
      title: `${name(r)}, ${r.day_off}에 ${won(r.amount_krw)} 사용`,
      summary: `${who(r)} ${r.day_off}인 ${dateTimeKo(r.used_at)}에 ${place(r)}에서 ${spent(r)} 썼습니다.`,
      party: r.merchant_name, amount: r.amount_krw,
      facts: [{ label: '휴일 구분', value: r.day_off, flag: true }, ...useFacts(r), { label: '최소 금액 기준', value: p.min_krw as number, format: 'krw' }],
    }),
  },
  {
    // 끝 시각은 넣지 않는다. 23시~5시면 23:00부터 04:59까지다. 0시 0분 0초 정각은 날짜만 들어온 건이라 뺀다.
    id: 'CRD-02', kind: 'exception',
    sql: `${USED}${PICK}
FROM (SELECT u.*, CAST(strftime('%H', u.used_at) AS INTEGER) AS hour FROM used u WHERE substr(u.used_at, 12) > '00:00:00') t${WHO}
WHERE CASE WHEN :night_from > :night_to THEN t.hour >= :night_from OR t.hour < :night_to  -- 자정을 넘는 구간
           ELSE t.hour >= :night_from AND t.hour < :night_to END
  AND t.amount_krw >= :min_krw
  AND coalesce(t.merchant_category, '') NOT IN (SELECT value FROM json_each(:exempt))`,
    hit: (r, p) => ({
      title: `${name(r)}, 심야 ${clock(r.used_at)}에 ${won(r.amount_krw)} 사용`,
      summary: `${who(r)} ${dateTimeKo(r.used_at)}에 ${place(r)}에서 ${spent(r)} 썼습니다. 심야로 보는 ${p.night_from}시부터 ${p.night_to}시 사이의 사용입니다.`,
      party: r.merchant_name, amount: r.amount_krw,
      facts: [...useFacts(r, '사용 일시'), { label: '심야 구간', value: `${p.night_from}시~${p.night_to}시` }, { label: '최소 금액 기준', value: p.min_krw as number, format: 'krw' }],
    }),
  },
  {
    id: 'CRD-03', kind: 'exception',
    sql: `${USED}${PICK}, t.attendees
FROM used t${WHO}
WHERE t.merchant_category IN (SELECT value FROM json_each(:categories))`,
    hit: (r) => ({
      title: `${name(r)}, ${r.merchant_category}에서 ${won(r.amount_krw)}`,
      summary: `${who(r)} ${dateTimeKo(r.used_at)}에 카드 규정에서 제한한 ${r.merchant_category} 업종의 ${place(r)}에서 ${spent(r)} 썼습니다. 사전 승인을 받았는지 확인이 필요합니다.`,
      party: r.merchant_name, amount: r.amount_krw,
      facts: [...useFacts(r, '업종'), { label: '참석자 수', value: r.attendees, format: 'int' }],
    }),
  },
  {
    // 카드를 바꿔 가며 나누는 경우도 보려고 카드가 아니라 사람으로 묶는다. 사용자가 비어 있으면 카드로 묶는다.
    id: 'CRD-04', kind: 'exception',
    sql: `${USED},
gaps AS (  -- 같은 사람이 같은 가맹점에서 바로 앞과 바로 뒤에 결제한 시각
  SELECT t.entity_code, t.txn_id, t.card_id, t.merchant_name, t.used_at, t.amount_krw, coalesce(t.emp_id, t.card_id) AS user_key,
         lag(t.used_at) OVER same_place AS prev_at, lead(t.used_at) OVER same_place AS next_at
  FROM used t
  WHERE t.merchant_name IS NOT NULL AND substr(t.used_at, 12) > '00:00:00'  -- 시각을 모르는 건은 간격을 잴 수 없다
  WINDOW same_place AS (PARTITION BY t.entity_code, coalesce(t.emp_id, t.card_id), t.merchant_name ORDER BY t.used_at, t.txn_id)
),
linked AS (  -- 앞이나 뒤 결제와 정한 시간 안에 이어지는 건. 앞 건과 이어지지 않으면 묶음의 첫 건이다
  SELECT g.*, coalesce(unixepoch(g.used_at) - unixepoch(g.prev_at) > :minutes * 60, 1) AS is_first
  FROM gaps g
  WHERE unixepoch(g.used_at) - unixepoch(g.prev_at) <= :minutes * 60 OR unixepoch(g.next_at) - unixepoch(g.used_at) <= :minutes * 60
),
numbered AS (
  SELECT k.*, sum(k.is_first) OVER (PARTITION BY k.entity_code, k.user_key, k.merchant_name ORDER BY k.used_at, k.txn_id) AS bundle_no
  FROM linked k
),
bundles AS (
  SELECT b.entity_code, b.merchant_name, max(CASE WHEN b.is_first THEN b.txn_id END) AS first_txn_id,
         count(*) AS n, sum(b.amount_krw) AS total_krw, max(b.used_at) AS last_at, (unixepoch(max(b.used_at)) - unixepoch(min(b.used_at))) / 60 AS span_minutes,
         count(DISTINCT b.card_id) AS cards,
         json_group_array(json_object('at', b.used_at, 'krw', b.amount_krw) ORDER BY b.used_at, b.txn_id) AS uses
  FROM numbered b
  GROUP BY b.entity_code, b.user_key, b.merchant_name, b.bundle_no
  HAVING sum(b.amount_krw) > :min_krw
)${PICK},
       b.n, b.total_krw, b.last_at, b.span_minutes, b.cards, b.uses
FROM bundles b
JOIN card_transactions t ON t.entity_code = b.entity_code AND t.txn_id = b.first_txn_id${WHO}`,
    hit: (r, p) => {
      const uses = JSON.parse(r.uses) as { at: string; krw: number }[];
      const shown = uses.slice(0, 8).map((u) => `${clock(u.at)} ${won(u.krw)}`).join(', ') + (uses.length > 8 ? ` 외 ${uses.length - 8}건` : '');
      return {
        title: `${name(r)}, 한 곳에서 ${r.n}번 나눠 ${won(r.total_krw)}`,
        summary: `${who(r)} ${dateKo(r.used_at)} ${place(r)}에서 ${r.span_minutes < 1 ? '1분 안에' : `${r.span_minutes}분 동안`} ${r.n}번 결제해 모두 ${won(r.total_krw)}을 썼습니다. 결제 내역은 ${shown}입니다.`,
        party: r.merchant_name, amount: r.total_krw,
        facts: [
          { label: '결제 횟수', value: r.n, format: 'int', flag: true }, { label: '합계', value: r.total_krw, format: 'krw', flag: true }, { label: '합계 기준', value: p.min_krw as number, format: 'krw' },
          { label: '결제 내역', value: shown }, { label: '첫 결제', value: r.used_at, format: 'datetime' }, { label: '마지막 결제', value: r.last_at, format: 'datetime' },
          { label: '사용자', value: r.emp_name ?? r.emp_id }, { label: '부서', value: r.dept_name }, { label: '가맹점', value: r.merchant_name }, { label: '사용한 카드 수', value: r.cards, format: 'int' },
        ],
      };
    },
  },
  {
    // CROSS JOIN은 사용 건을 먼저 읽도록 순서를 못박는다. 반대 순서로 읽으면 한도를 넘긴 카드마다 전체를 훑어 몇 초가 걸린다.
    id: 'CRD-05', kind: 'exception',
    sql: `${USED},
over_limit AS (  -- 한도를 넘긴 카드와 달
  SELECT t.entity_code, t.card_id, substr(t.used_at, 1, 7) AS month, sum(t.amount_krw) AS month_krw, k.monthly_limit_krw, k.card_type
  FROM used t
  JOIN cards k ON k.entity_code = t.entity_code AND k.card_id = t.card_id
  WHERE k.monthly_limit_krw > 0
  GROUP BY t.entity_code, t.card_id, substr(t.used_at, 1, 7)
  HAVING sum(t.amount_krw) > k.monthly_limit_krw
),
running AS (  -- 그 카드가 그달에 쓴 금액을 차례로 더한 누적
  SELECT t.entity_code, t.txn_id, t.amount_krw, o.month_krw, o.monthly_limit_krw, o.card_type,
         sum(t.amount_krw) OVER (PARTITION BY t.entity_code, t.card_id, o.month ORDER BY t.used_at, t.txn_id) AS running_krw
  FROM used t
  CROSS JOIN over_limit o ON o.entity_code = t.entity_code AND o.card_id = t.card_id AND o.month = substr(t.used_at, 1, 7)
)${PICK},
       t.card_id, r.card_type, r.monthly_limit_krw, r.month_krw
FROM running r
JOIN card_transactions t ON t.entity_code = r.entity_code AND t.txn_id = r.txn_id${WHO}
WHERE r.running_krw > r.monthly_limit_krw
  AND r.running_krw - r.amount_krw <= r.monthly_limit_krw  -- 누적이 처음 한도를 넘은 건`,
    hit: (r) => ({
      title: `${name(r)} 카드, 월 한도 ${won(r.month_krw - r.monthly_limit_krw)} 초과`,
      summary: `${who(r)} 쓰는 카드가 ${dateKo(r.used_at)} 월 한도 ${won(r.monthly_limit_krw)}을 넘었습니다. ${monthKo(r.used_at)}에 모두 ${exact(r.month_krw)}을 썼습니다.`,
      party: r.emp_name, amount: r.month_krw - r.monthly_limit_krw,
      facts: [
        { label: '그달 사용액', value: r.month_krw, format: 'krw', flag: true }, { label: '월 한도', value: r.monthly_limit_krw, format: 'krw' }, { label: '한도 대비', value: (100 * r.month_krw) / r.monthly_limit_krw, format: 'pct', flag: true },
        { label: '한도를 넘은 일시', value: r.used_at, format: 'datetime' }, { label: '한도를 넘긴 가맹점', value: r.merchant_name }, { label: '한도를 넘긴 결제', value: r.amount_krw, format: 'krw' },
        { label: '사용자', value: r.emp_name ?? r.emp_id }, { label: '부서', value: r.dept_name }, { label: '카드번호', value: r.card_id }, { label: '카드 구분', value: r.card_type },
      ],
    }),
  },
  {
    // 공용 카드는 쉬는 동안 동료가 썼을 수 있어 뺀다. 처음 보는 카드 구분도 공용일 수 있어 뺀다. 휴직의 종료일이 비어 있으면 아직 쉬는 중으로, 다른 휴가면 하루짜리로 본다.
    id: 'CRD-06', kind: 'exception',
    sql: `${USED}${PICK},
       l.leave_type, l.start_date, l.end_date
FROM used t
LEFT JOIN cards k ON k.entity_code = t.entity_code AND k.card_id = t.card_id
JOIN leaves l ON l.entity_code = t.entity_code AND l.leave_id = (
       SELECT x.leave_id
       FROM leaves x
       WHERE x.entity_code = t.entity_code AND x.emp_id = t.emp_id AND x.start_date <= substr(t.used_at, 1, 10)
         AND coalesce(x.end_date, CASE WHEN x.leave_type IN ('휴직', '육아휴직') THEN '9999-12-31' ELSE x.start_date END) >= substr(t.used_at, 1, 10)
       ORDER BY x.start_date, x.leave_id
       LIMIT 1)${WHO}
WHERE t.amount_krw >= :min_krw
  AND coalesce(k.card_type, '') IN ('', '개인형')
  AND coalesce(t.merchant_category, '') NOT IN (SELECT value FROM json_each(:exempt))`,
    hit: (r) => {
      const leave = r.leave_type ?? '휴가';
      const span = r.end_date === r.start_date ? dateKo(r.start_date) : `${dateKo(r.start_date)}부터 ${r.end_date ? `${dateKo(r.end_date)}까지` : '계속'}`;
      return {
        title: `${name(r)}, ${leave} 중 ${won(r.amount_krw)} 사용`,
        summary: `${who(r)} ${leave} 기간인 ${dateTimeKo(r.used_at)}에 본인 카드로 ${place(r)}에서 ${spent(r)} 썼습니다. 등록된 ${josa(leave, '은', '는')} ${span}입니다.`,
        party: r.merchant_name, amount: r.amount_krw,
        facts: [{ label: '휴가 종류', value: leave, flag: true }, { label: '휴가 기간', value: `${r.start_date} ~ ${r.end_date ?? ''}`.trim(), flag: true }, ...useFacts(r, '사용 일시')],
      };
    },
  },
  {
    // 국내 출장 기록은 해외 사용을 설명하지 못하므로 출장으로 치지 않는다. 경유지에서 쓸 수 있어 출장지와 사용 국가가 같은지는 따지지 않는다.
    id: 'CRD-07', kind: 'exception',
    sql: `${USED}${PICK},
       t.country, t.city, t.amount, t.currency, n.country AS home_country
FROM used t
JOIN entities n ON n.entity_code = t.entity_code${WHO}
WHERE t.country <> '' AND t.country <> n.country
  AND coalesce(t.merchant_category, '') NOT IN (SELECT value FROM json_each(:exempt))
  AND NOT EXISTS (  -- 앞뒤 하루는 이동일로 본다
    SELECT 1
    FROM business_trips b
    WHERE b.entity_code = t.entity_code AND b.emp_id = t.emp_id AND b.country IS NOT n.country
      AND substr(t.used_at, 1, 10) BETWEEN date(b.start_date, '-1 day') AND date(coalesce(b.end_date, b.start_date), '+1 day')
  )`,
    hit: (r) => {
      const at = countryName(r.country);
      return {
        title: `${name(r)}, 출장 없이 ${at}에서 ${won(r.amount_krw)}`,
        summary: `${who(r)} ${dateTimeKo(r.used_at)}에 ${at}${r.city ? ` ${r.city}` : ''}의 ${place(r)}에서 ${spent(r)} 썼는데, 그 날짜에 등록된 해외 출장이 없습니다.`,
        party: r.merchant_name, amount: r.amount_krw,
        facts: [
          { label: '사용 국가', value: r.city ? `${at} ${r.city}` : at, flag: true }, { label: '법인 소재국', value: countryName(r.home_country) }, { label: '해외 출장 기록', value: '없음', flag: true },
          ...useFacts(r).filter((f) => f.label !== '사용 목적' && f.label !== '업종'),
          ...(r.amount != null && r.currency && r.currency !== 'KRW' ? [{ label: '현지 금액', value: `${r.currency} ${int(r.amount)}` }] : []),
        ],
      };
    },
  },
  {
    // 정산 상태나 영수증 표시가 비어 있으면 정산하지 않았고 영수증도 없는 것으로 본다. 반려된 건도 아직 정산되지 않은 건이다.
    // 다만 그 법인의 그 연결이 한 번도 주지 않은 열은 비었다고 보지 않고, 준 열만으로 점검한다.
    // 변환표에 없어 뜻을 모르는 상태값은 미정산으로 단정하지 않는다. 자료 점검이 그 값을 따로 알린다.
    id: 'CRD-08', kind: 'exception',
    sql: `${USED},
got AS (  -- 연결마다 정산 상태와 영수증 표시를 주고 있는지
  SELECT c.entity_code, c._src AS src, max(coalesce(c.settlement_status, '') <> '') AS settles, max(c.receipt_attached IS NOT NULL) AS receipts
  FROM card_transactions c WHERE {scope:c} GROUP BY c.entity_code, c._src
)
SELECT t.entity_code, 'card_transactions' AS ref_type, t.txn_id AS ref_id, date(t.used_at, '+' || (:days + 1) || ' days') AS event_date,
       days_between(t.used_at, :today) AS elapsed, t.used_at, t.merchant_name, t.merchant_category, t.amount_krw, t.purpose, t.memo,
       CASE WHEN g.settles THEN coalesce(nullif(t.settlement_status, ''), '미정산') END AS settlement_status,
       CASE WHEN g.receipts THEN coalesce(t.receipt_attached, 0) END AS receipt_attached,
       t.emp_id, e.emp_name, e.position, d.dept_name
FROM used t
JOIN got g ON g.entity_code = t.entity_code AND g.src IS t._src${WHO}
WHERE t.amount_krw >= :min_krw
  AND days_between(t.used_at, :today) > :days
  AND ((g.settles AND coalesce(t.settlement_status, '') IN ('', '미정산', '반려'))
    OR (g.receipts AND coalesce(t.receipt_attached, 0) = 0 AND (NOT g.settles OR t.settlement_status = '정산완료')))`,
    hit: (r, p) => {
      const settled = r.settlement_status == null || r.settlement_status === '정산완료';
      const noReceipt = r.receipt_attached === 0;
      const state = r.settlement_status == null ? '영수증이 붙어 있지 않습니다' : settled ? '정산은 끝났지만 영수증이 붙어 있지 않습니다'
        : `${r.settlement_status === '반려' ? '정산이 반려된 뒤 다시 처리되지 않았' : '아직 정산되지 않았'}${noReceipt ? '고 영수증도 붙어 있지 않습니다' : '습니다'}`;
      return {
        title: `${name(r)}, ${settled ? '영수증 없는' : `${int(r.elapsed)}일째 미정산`} ${won(r.amount_krw)}`,
        summary: `${who(r)} ${dateKo(r.used_at)} ${place(r)}에서 쓴 ${won(r.amount_krw)}은 ${int(r.elapsed)}일이 지났는데, ${state}.`,
        party: r.merchant_name, amount: r.amount_krw,
        facts: [
          { label: '지난 날수', value: r.elapsed, format: 'days', flag: !settled }, { label: '경과일 기준', value: p.days as number, format: 'days' },
          { label: '정산 상태', value: r.settlement_status ?? '알 수 없음', flag: !settled }, { label: '영수증', value: r.receipt_attached == null ? '알 수 없음' : noReceipt ? '없음' : '있음', flag: noReceipt },
          ...useFacts(r).filter((f) => f.label !== '업종' && f.label !== '부서'),
        ],
      };
    },
  },
  {
    id: 'CRD-09', kind: 'exception',
    sql: `${USED}${PICK}, t.attendees,
       CASE WHEN t.attendees > 0 THEN 1.0 * t.amount_krw / t.attendees END AS per_person_krw
FROM used t${WHO}
WHERE t.purpose = '접대비'
  AND (coalesce(t.attendees, 0) <= 0 OR 1.0 * t.amount_krw / t.attendees > :per_person)`,
    hit: (r, p) => {
      const each = r.per_person_krw as number | null;
      const limit = p.per_person as number;
      return {
        title: each == null ? `${name(r)}, 참석자 수 없는 접대비 ${won(r.amount_krw)}` : `${name(r)}, 1인당 ${won(each)} 접대(${r.attendees}명)`,
        summary: each == null
          ? `${who(r)} ${dateTimeKo(r.used_at)}에 ${place(r)}에서 접대비로 ${spent(r)} 썼는데, 참석자 수가 적혀 있지 않아 1인당 금액을 확인할 수 없습니다.`
          : `${who(r)} ${dateTimeKo(r.used_at)}에 ${place(r)}에서 ${r.attendees}명 접대비로 ${spent(r)} 썼습니다. 1인당 ${exact(each)}으로 한도 ${exact(limit)}을 넘습니다.`,
        party: r.merchant_name, amount: r.amount_krw,
        facts: [
          each == null ? { label: '참석자 수', value: '적지 않음', flag: true } : { label: '1인당 금액', value: Math.round(each), format: 'krw', flag: true },
          { label: '1인당 한도', value: limit, format: 'krw' }, ...(each == null ? [] : [{ label: '참석자 수', value: r.attendees, format: 'int' as const }]),
          ...useFacts(r).filter((f) => f.label !== '사용 목적'),
        ],
      };
    },
  },
  {
    id: 'CRD-10', kind: 'exception',
    sql: `${USED}${PICK}
FROM used t${WHO}
WHERE t.amount_krw >= :min_krw
  AND t.merchant_category IN (SELECT value FROM json_each(:categories))`,
    hit: (r, p) => ({
      title: `${name(r)}, ${r.merchant_category} ${won(r.amount_krw)} 구매`,
      summary: `${who(r)} ${dateTimeKo(r.used_at)}에 ${place(r)}에서 ${r.merchant_category} 업종으로 ${spent(r)} 결제했습니다. 받은 사람과 쓴 곳을 확인할 필요가 있습니다.`,
      party: r.merchant_name, amount: r.amount_krw,
      facts: [...useFacts(r, '업종', '사용금액'), { label: '최소 금액 기준', value: p.min_krw as number, format: 'krw' }],
    }),
  },
  {
    id: 'CRD-11', kind: 'exception',
    sql: `${USED}${PICK},
       t.card_id, k.card_type, k.status AS card_status,
       CASE WHEN substr(t.used_at, 1, 10) > e.resign_date THEN e.resign_date END AS resign_date, l.leave_type, l.start_date, l.end_date
FROM used t
LEFT JOIN cards k ON k.entity_code = t.entity_code AND k.card_id = t.card_id
LEFT JOIN leaves l ON l.entity_code = t.entity_code AND l.leave_id = (
       SELECT x.leave_id
       FROM leaves x
       WHERE x.entity_code = t.entity_code AND x.emp_id = t.emp_id AND x.leave_type IN ('휴직', '육아휴직')
         AND x.start_date <= substr(t.used_at, 1, 10) AND coalesce(x.end_date, '9999-12-31') >= substr(t.used_at, 1, 10)
       ORDER BY x.start_date, x.leave_id
       LIMIT 1)${WHO}
WHERE substr(t.used_at, 1, 10) > e.resign_date OR l.leave_id IS NOT NULL`,
    hit: (r) => {
      const left = r.resign_date as string | null;
      return {
        title: left ? `퇴직한 ${name(r)} 카드로 ${won(r.amount_krw)} 사용` : `휴직 중인 ${name(r)} 카드로 ${won(r.amount_krw)}`,
        summary: left
          ? `${dateKo(left)} 퇴사한 ${person(r)}의 카드가 ${dateTimeKo(r.used_at)} ${place(r)}에서 ${won(r.amount_krw)} 쓰였습니다. 카드를 회수했는지 확인이 필요합니다.`
          : `${dateKo(r.start_date)}부터 ${r.leave_type} 중인 ${person(r)}의 카드가 ${dateTimeKo(r.used_at)} ${place(r)}에서 ${won(r.amount_krw)} 쓰였습니다.`,
        party: r.emp_name, amount: r.amount_krw,
        facts: [
          left ? { label: '퇴사일', value: left, format: 'date', flag: true } : { label: '휴직 기간', value: `${r.start_date} ~ ${r.end_date ?? ''}`.trim(), flag: true },
          { label: '카드번호', value: r.card_id }, { label: '카드 상태', value: r.card_status }, ...useFacts(r, '사용 일시').filter((f) => f.label !== '정산 메모'),
        ],
      };
    },
  },
  {
    id: 'CRD-12', kind: 'exception',
    sql: `${USED},
spots AS (  -- 사람, 월, 가맹점별 합계와 그 사람의 그달 전체 사용액
  SELECT t.entity_code, substr(t.used_at, 1, 7) AS month, t.merchant_name, min(t.used_at || ' ' || t.txn_id) AS first_use, max(t.used_at) AS last_at,
         count(*) AS n, sum(t.amount_krw) AS spot_krw,
         sum(sum(t.amount_krw)) OVER (PARTITION BY t.entity_code, coalesce(t.emp_id, t.card_id), substr(t.used_at, 1, 7)) AS month_krw
  FROM used t
  GROUP BY t.entity_code, coalesce(t.emp_id, t.card_id), substr(t.used_at, 1, 7), t.merchant_name
)
SELECT t.entity_code, 'card_transactions' AS ref_type, t.txn_id AS ref_id, substr(s.last_at, 1, 10) AS event_date,
       s.month, s.n, s.spot_krw, s.month_krw, 100.0 * s.spot_krw / s.month_krw AS share, t.used_at, s.last_at,
       t.merchant_name, t.merchant_category, t.emp_id, e.emp_name, e.position, d.dept_name
FROM spots s
JOIN card_transactions t ON t.entity_code = s.entity_code AND t.merchant_name = s.merchant_name AND t.used_at || ' ' || t.txn_id = s.first_use  -- 그달 첫 건${WHO}
WHERE s.n >= :min_count AND s.spot_krw >= :min_krw
  AND 100.0 * s.spot_krw / s.month_krw >= :pct`,
    hit: (r, p) => ({
      title: `${name(r)}, ${place(r)}에서 한 달 ${r.n}번 사용`,
      summary: `${who(r)} ${monthKo(r.month)}에 ${place(r)}에서만 ${r.n}번, 모두 ${won(r.spot_krw)}을 썼습니다. 그달 본인 사용액 ${won(r.month_krw)}의 ${pct(r.share)}입니다.`,
      party: r.merchant_name, amount: r.spot_krw,
      facts: [
        { label: '사용 횟수', value: r.n, format: 'int', flag: true }, { label: '횟수 기준', value: p.min_count as number, format: 'int' }, { label: '사용액 비중', value: r.share, format: 'pct', flag: true }, { label: '비중 기준', value: p.pct as number, format: 'pct' },
        { label: '가맹점 합계', value: r.spot_krw, format: 'krw' }, { label: '그달 본인 사용액', value: r.month_krw, format: 'krw' }, { label: '사용 기간', value: `${r.used_at.slice(0, 10)} ~ ${r.last_at.slice(0, 10)}` },
        { label: '사용자', value: r.emp_name ?? r.emp_id }, { label: '부서', value: r.dept_name }, { label: '업종', value: r.merchant_category },
      ],
    }),
  },
  {
    // 도시나 시각을 모르는 건을 먼저 덜어 내고 바로 앞 건과 견준다. 그래야 두 도시 사이에 빈 건이 끼어도 놓치지 않는다.
    id: 'CRD-13', kind: 'exception',
    sql: `${USED},
steps AS (
  SELECT t.entity_code, t.txn_id, t.city, t.used_at, lag(t.city) OVER same_card AS prev_city, lag(t.used_at) OVER same_card AS prev_at,
         lag(t.merchant_name) OVER same_card AS prev_merchant, lag(t.amount_krw) OVER same_card AS prev_krw
  FROM used t
  WHERE t.card_id IS NOT NULL AND trim(t.city) <> '' AND substr(t.used_at, 12) > '00:00:00'
    AND coalesce(t.merchant_category, '') NOT IN (SELECT value FROM json_each(:exempt))
  WINDOW same_card AS (PARTITION BY t.entity_code, t.card_id ORDER BY t.used_at, t.txn_id)
)${PICK},
       t.city, t.card_id, s.prev_city, s.prev_at, s.prev_merchant, s.prev_krw,
       (unixepoch(s.used_at) - unixepoch(s.prev_at)) / 60 AS gap_minutes
FROM steps s
JOIN card_transactions t ON t.entity_code = s.entity_code AND t.txn_id = s.txn_id${WHO}
WHERE trim(s.prev_city) <> trim(s.city)
  AND unixepoch(s.used_at) - unixepoch(s.prev_at) <= :minutes * 60`,
    hit: (r, p) => {
      const gap = r.gap_minutes < 1 ? '1분도 안 되어' : `${r.gap_minutes}분 뒤`;
      return {
        title: `${name(r)} 카드, ${r.prev_city} 사용 ${gap} ${r.city}`,
        summary: `${person(r)}의 카드가 ${dateTimeKo(r.prev_at)} ${r.prev_city}의 ${r.prev_merchant ?? '가맹점'}에서 쓰이고 ${gap} ${r.city}의 ${place(r)}에서 ${won(r.amount_krw)} 쓰였습니다. 한 사람이 들고 다닌 카드인지 확인이 필요합니다.`,
        party: r.emp_name, amount: r.amount_krw,
        facts: [
          { label: '두 사용의 간격', value: `${r.gap_minutes}분`, flag: true }, { label: '간격 기준', value: `${p.minutes}분` },
          { label: '앞 사용', value: `${r.prev_at.slice(0, 16)} ${r.prev_city} ${r.prev_merchant ?? ''}`.trim(), flag: true }, { label: '앞 사용금액', value: r.prev_krw, format: 'krw' },
          { label: '뒤 사용', value: `${r.used_at.slice(0, 16)} ${r.city} ${r.merchant_name ?? ''}`.trim(), flag: true }, { label: '뒤 사용금액', value: r.amount_krw, format: 'krw' },
          { label: '사용자', value: r.emp_name ?? r.emp_id }, { label: '부서', value: r.dept_name }, { label: '카드번호', value: r.card_id }, { label: '업종', value: r.merchant_category },
        ],
      };
    },
  },
];

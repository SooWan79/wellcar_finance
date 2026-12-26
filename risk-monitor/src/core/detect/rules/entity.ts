// 자회사 관리(SUB) 지표
import { dateKo, dateTimeKo, dec, josa, monthKo, pct, won } from '../../format.ts';
import type { Rule } from './types.ts';

export const RULES: Rule[] = [
  {
    // 한 거래에 알림이 하나만 생기도록 하위 법인 쪽 행을 고른다. 상하 관계가 아니면 채권을 적은 쪽, 한쪽만 적었으면 적은 쪽이다.
    // 허용 차이는 두 장부 가운데 큰 금액을 기준으로 잰다. 상대 법인은 지표를 켜지 않았어도 견주므로 법인 조건을 걸지 않는다.
    id: 'SUB-01', kind: 'exception',
    sql: `
WITH RECURSIVE above(entity_code, upper_code) AS (
  SELECT entity_code, parent_code FROM entities WHERE parent_code IS NOT NULL
  UNION
  SELECT b.entity_code, e.parent_code
  FROM above b
  JOIN entities e ON e.entity_code = b.upper_code
  WHERE e.parent_code IS NOT NULL
), given AS (  -- 금액을 준 적이 있는 연결
  SELECT DISTINCT i.entity_code, i._src AS src FROM intercompany_balances i WHERE i.amount_krw IS NOT NULL
), pair AS (
  SELECT a.entity_code, a.month, a.counterparty_code, a.side, coalesce(a.amount_krw, 0) AS own_krw, coalesce(o.amount_krw, 0) AS other_krw,
         o.entity_code IS NULL AS is_missing, o._src AS other_src, abs(coalesce(a.amount_krw, 0) - coalesce(o.amount_krw, 0)) AS diff_krw
  FROM intercompany_balances a
  LEFT JOIN intercompany_balances o ON o.entity_code = a.counterparty_code AND o.month = a.month AND o.counterparty_code = a.entity_code AND o.side <> a.side
  WHERE {scope:a}
)
SELECT p.entity_code, 'intercompany_balances' AS ref_type, p.month || '|' || p.counterparty_code || '|' || p.side AS ref_id,
       date(p.month || '-01', '+1 month', '-1 day') AS event_date,
       p.month, p.side, p.own_krw, p.other_krw, p.diff_krw, p.is_missing,
       coalesce(n.entity_name, p.entity_code) AS own_name, coalesce(c.entity_name, p.counterparty_code) AS other_name
FROM pair p
LEFT JOIN entities n ON n.entity_code = p.entity_code
LEFT JOIN entities c ON c.entity_code = p.counterparty_code
WHERE p.diff_krw >= :min_krw
  AND 100.0 * p.diff_krw > :pct * max(abs(p.own_krw), abs(p.other_krw))
  AND EXISTS (SELECT 1 FROM given g WHERE g.entity_code = p.counterparty_code AND (p.is_missing OR g.src IS p.other_src))  -- 상대 법인의 금액을 받은 적이 없으면 견줄 수 없다
  AND (p.is_missing
    OR EXISTS (SELECT 1 FROM above b WHERE b.entity_code = p.entity_code AND b.upper_code = p.counterparty_code)
    OR (p.side = '채권' AND NOT EXISTS (SELECT 1 FROM above b WHERE b.entity_code = p.counterparty_code AND b.upper_code = p.entity_code)))`,
    hit: (r, p) => {
      const other = r.side === '채권' ? '채무' : '채권';
      const rate = (100 * r.diff_krw) / Math.max(Math.abs(r.own_krw), Math.abs(r.other_krw));
      return {
        title: `${josa(r.other_name, '과', '와')} 잔액 ${won(r.diff_krw)} 차이`,
        summary: `${monthKo(r.month)} 말 ${josa(r.own_name, '은', '는')} ${r.other_name}에 대한 ${josa(r.side, '을', '를')} ${won(r.own_krw)}으로 적었는데, ${r.is_missing ? `상대 장부에는 맞는 ${josa(other, '이', '가')} 없습니다` : `상대 장부의 ${josa(other, '은', '는')} ${won(r.other_krw)}입니다`}. 차이는 ${won(r.diff_krw)}입니다.`,
        party: r.other_name, amount: r.diff_krw,
        facts: [
          { label: '기준월', value: r.month, format: 'month' }, { label: '상대 법인', value: r.other_name }, { label: `우리 장부의 ${r.side}`, value: r.own_krw, format: 'krw', flag: true }, { label: `상대 장부의 ${other}`, value: r.is_missing ? '기록 없음' : r.other_krw, format: 'krw', flag: true },
          { label: '차이', value: r.diff_krw, format: 'krw', flag: true }, { label: '차이 비율', value: rate, format: 'pct' }, { label: '기준 금액', value: Number(p.min_krw), format: 'krw' }, { label: '허용 차이', value: Number(p.pct), format: 'pct' },
        ],
      };
    },
  },
  {
    // 아직 끝내지 않은 결산은 오늘까지 지난 날로 센다. 마감일을 한 번도 적지 않은 법인은 자료가 없는 것으로 보고 뺀다.
    // 월초의 '3일째'는 빨리 끝냈다는 뜻이 아니므로 주의 기준을 넘은 뒤에만 값으로 삼는다.
    id: 'SUB-02', kind: 'metric', pending: (r) => !r.closed_date,
    sql: `
SELECT f.entity_code, m.month, days_between(m.month_end, coalesce(f.closed_date, :today)) AS value, m.month_end, f.closed_date
FROM monthly_financials f
JOIN run_months m ON m.month = f.month
WHERE {scope:f}
  AND f.entity_code IN (SELECT entity_code FROM monthly_financials WHERE closed_date IS NOT NULL)`,
    hit: (r) => ({
      title: r.closed_date ? `결산에 ${r.value}일 걸림` : `${r.value}일째 끝나지 않은 결산`,
      summary: r.closed_date
        ? `${monthKo(r.month)} 결산을 ${dateKo(r.closed_date)}에 끝냈습니다. 말일에서 ${r.value}일이 걸렸습니다.`
        : `${monthKo(r.month)} 결산이 말일에서 ${r.value}일이 지나도록 끝나지 않았습니다.`,
      facts: [{ label: '결산 대상 월', value: r.month, format: 'month' }, { label: '말일', value: r.month_end, format: 'date' }, { label: '결산을 끝낸 날', value: r.closed_date ?? '아직 끝나지 않음', format: 'date', flag: !r.closed_date }, { label: '걸린 날', value: r.value, format: 'days', flag: true }],
    }),
  },
  {
    id: 'SUB-03', kind: 'exception',
    sql: `
SELECT p.entity_code, 'payments' AS ref_type, p.payment_id AS ref_id, substr(p.paid_at, 1, 10) AS event_date,
       p.payment_id, p.paid_at, p.amount_krw, p.memo, p.invoice_id, coalesce(v.vendor_name, p.payee_name) AS payee,
       coalesce(e.emp_name, p.created_by) AS creator, coalesce(a.emp_name, p.approved_by) AS approver
FROM payments p
LEFT JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id
LEFT JOIN employees e ON e.entity_code = p.entity_code AND e.emp_id = p.created_by
LEFT JOIN employees a ON a.entity_code = p.entity_code AND a.emp_id = p.approved_by
WHERE {scope:p} AND p.method = '현금' AND p.amount_krw >= :min_krw`,
    hit: (r, p) => ({
      title: `${r.payee ?? '받은 사람 미상'}에 현금 ${won(r.amount_krw)}`,
      summary: `${dateTimeKo(r.paid_at)}에 ${r.payee ?? '받은 사람이 적히지 않은 곳'}에 ${won(r.amount_krw)}을 현금으로 내줬습니다. ${r.creator ? `지급을 작성한 사람은 ${r.creator}입니다.` : '지급을 작성한 사람은 기록되지 않았습니다.'}`,
      party: r.payee, amount: r.amount_krw,
      facts: [
        { label: '지급 방법', value: '현금', flag: true }, { label: '지급금액', value: r.amount_krw, format: 'krw', flag: true }, { label: '기준 금액', value: Number(p.min_krw), format: 'krw' }, { label: '받은 곳', value: r.payee }, { label: '지급 일시', value: r.paid_at, format: 'datetime' },
        { label: '작성자', value: r.creator }, { label: '승인자', value: r.approver }, { label: '송장 전표번호', value: r.invoice_id }, { label: '메모', value: r.memo },
      ],
    }),
  },
  {
    // 오르든 내리든 벗어난 크기를 잰다. 앞선 여섯 달이 모두 있어야 계산한다.
    id: 'SUB-04', kind: 'metric',
    sql: `
WITH margins AS (
  SELECT f.entity_code, f.month, f.revenue_krw, f.operating_profit_krw, 100.0 * f.operating_profit_krw / f.revenue_krw AS margin
  FROM monthly_financials f
  WHERE {scope:f} AND f.revenue_krw > 0 AND f.operating_profit_krw IS NOT NULL
)
SELECT n.entity_code, m.month, abs(n.margin - avg(b.margin)) AS value, n.margin, avg(b.margin) AS base_margin, n.revenue_krw, n.operating_profit_krw
FROM run_months m
JOIN margins n ON n.month = m.month
JOIN margins b ON b.entity_code = n.entity_code
              AND b.month BETWEEN strftime('%Y-%m', m.month_start, '-6 months') AND strftime('%Y-%m', m.month_start, '-1 month')
GROUP BY n.entity_code, m.month
HAVING count(*) = 6`,
    hit: (r) => {
      const way = r.margin < r.base_margin ? '하락' : '상승';
      return {
        title: `영업이익률 ${dec(r.value)}%p ${way}`,
        summary: `${monthKo(r.month)} 영업이익률이 ${pct(r.margin)}로, 앞선 여섯 달 평균 ${pct(r.base_margin)}보다 ${dec(r.value)}%p ${way === '하락' ? '낮습니다' : '높습니다'}. 매출은 ${won(r.revenue_krw)}, 영업이익은 ${won(r.operating_profit_krw)}입니다.`,
        amount: r.operating_profit_krw,
        facts: [{ label: '평균과의 차이(%p)', value: r.value, format: 'num', flag: true }, { label: '그달 영업이익률', value: r.margin, format: 'pct', flag: true }, { label: '앞선 여섯 달 평균', value: r.base_margin, format: 'pct' }, { label: '매출액', value: r.revenue_krw, format: 'krw' }, { label: '영업이익', value: r.operating_profit_krw, format: 'krw' }],
      };
    },
  },
];

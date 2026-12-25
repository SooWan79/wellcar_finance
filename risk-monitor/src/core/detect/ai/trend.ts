// AI-TRD 지표 흐름 급변. 법인별 월 지표를 앞선 흐름으로 예측하고, 실제 값이 예측 범위를 크게 벗어난 달을 찾는다.
import type { Db } from '../../db/types.ts';
import type { AiContext, AiFinding, AiResult, DetectorImpl } from './types.ts';
import type { Entity, Fact } from '../../types.ts';
import { dec, josa, monthKo, pct, won } from '../../format.ts';
import { addMonths, monthEnd, monthOf, monthsBetween } from '../../time.ts';
import { ascending, curve, mad, median, quantile } from './ml.ts';
import { add, codesOf, groupBy, toFactors } from './util.ts';

export const detectors: DetectorImpl[] = [{ id: 'AI-TRD', run }];

/** 알림을 내는 달 수. 예측에는 이 달들을 쓰지 않아, 몇 달에 걸친 급변도 앞선 흐름과 견줄 수 있다 */
const RECENT = 3;
/** 예측에 필요한 최소 달 수 */
const MIN_BASE = 6;

interface Metric {
  id: string;
  name: string;
  /** 나쁜 방향. both면 어느 쪽으로 벗어나도 알린다 */
  bad: 'up' | 'both';
  /** 이만큼은 늘 흔들린다고 보는 폭. 값의 비율(rel)과 절댓값(abs) 가운데 큰 쪽 */
  rel: number;
  abs: number;
  unit: 'pct' | 'index';
  /** 매출에 대한 비율이면 벗어난 폭을 금액으로 바꿔 보여 준다 */
  ofRevenue: boolean;
  tables: string;
}
export const METRICS: Metric[] = [
  { id: 'sga_ratio', name: '판매관리비율', bad: 'up', rel: 0.08, abs: 0.5, unit: 'pct', ofRevenue: true, tables: '판매관리비 ÷ 매출액' },
  { id: 'gross_margin', name: '매출총이익률', bad: 'both', rel: 0.05, abs: 1, unit: 'pct', ofRevenue: true, tables: '(매출액 - 매출원가) ÷ 매출액' },
  { id: 'return_rate', name: '반품률', bad: 'up', rel: 0.2, abs: 0.7, unit: 'pct', ofRevenue: false, tables: '반품금액 ÷ 매출 인식 금액' },
  { id: 'unit_price_index', name: '매입 단가 지수', bad: 'up', rel: 0.025, abs: 2.5, unit: 'index', ofRevenue: false, tables: '품목별 매입 단가 ÷ 그 품목의 보통 단가 × 100' },
  { id: 'entertainment_ratio', name: '접대비 비율', bad: 'up', rel: 0.2, abs: 0.003, unit: 'pct', ofRevenue: true, tables: '법인카드 접대비 ÷ 매출액' },
  { id: 'receivable_ratio', name: '미수금 비율', bad: 'up', rel: 0.1, abs: 5, unit: 'pct', ofRevenue: false, tables: '월말 미수금 ÷ 최근 3개월 매출' },
];

/** 법인별·지표별 월 값. 열쇠는 '법인|지표' */
type Series = Map<string, Map<string, number>>;

function run(ctx: AiContext): AiResult {
  let last = monthOf(ctx.today);
  if (monthEnd(last) >= ctx.today) last = addMonths(last, -1);
  const { series, revenue } = load(ctx.db, codesOf(ctx), last);
  const findings: AiFinding[] = [];
  const seen = new Map<string, number>();
  let scored = 0;
  for (const e of ctx.entities) {
    for (const m of METRICS) {
      const values = series.get(`${e.entity_code}|${m.id}`);
      if (!values) continue;
      for (const [month, v] of values) seen.set(`${e.entity_code}|${m.id}:${month}`, v);
      const cut = Number(ctx.params(e.entity_code).cut ?? 80);
      const r = check(e, m, values, revenue.get(e.entity_code) ?? new Map(), last, cut);
      scored += r.scored;
      if (r.finding) findings.push(r.finding);
    }
  }
  return { findings, scored, values: seen };
}

function load(db: Db, codes: string, last: string): { series: Series; revenue: Map<string, Map<string, number>> } {
  const p = { codes, last, end: monthEnd(last) };
  const inScope = 'entity_code IN (SELECT value FROM json_each(:codes))';
  const series: Series = new Map();
  const put = (code: string, metric: string, month: string, v: number) => {
    if (!Number.isFinite(v)) return;
    const k = `${code}|${metric}`;
    const s = series.get(k) ?? new Map<string, number>();
    s.set(month, v);
    series.set(k, s);
  };
  const revenue = new Map<string, Map<string, number>>();
  for (const f of db.all<{ e: string; m: string; r: number; c: number | null; s: number | null }>(`SELECT entity_code AS e, month AS m, revenue_krw AS r, cogs_krw AS c, sga_krw AS s FROM monthly_financials WHERE ${inScope} AND month <= :last AND revenue_krw > 0 ORDER BY 1, 2`, p)) {
    revenue.set(f.e, (revenue.get(f.e) ?? new Map<string, number>()).set(f.m, f.r));
    if (f.s != null) put(f.e, 'sga_ratio', f.m, (100 * f.s) / f.r);
    if (f.c != null) put(f.e, 'gross_margin', f.m, (100 * (f.r - f.c)) / f.r);
  }
  for (const r of db.all<{ e: string; m: string; x: number }>(`SELECT entity_code AS e, substr(used_at, 1, 7) AS m, sum(amount_krw) AS x FROM card_transactions WHERE ${inScope} AND purpose = '접대비' AND coalesce(approval_status, '승인') <> '취소' AND used_at < :end || ' 99' GROUP BY 1, 2`, p)) {
    const rev = revenue.get(r.e)?.get(r.m);
    if (rev) put(r.e, 'entertainment_ratio', r.m, (100 * r.x) / rev);
  }

  // 매출 인식액, 수금액, 반품액의 월 합계로 반품률과 월말 미수금을 만든다
  const [sold, paid, back] = [new Map<string, number>(), new Map<string, number>(), new Map<string, number>()];
  const sum = (sql: string, into: Map<string, number>) => { for (const r of db.all<{ e: string; m: string; x: number }>(sql, p)) add(into, `${r.e}|${r.m}`, r.x); };
  sum(`SELECT entity_code AS e, substr(revenue_date, 1, 7) AS m, sum(amount_krw) AS x FROM ar_invoices WHERE ${inScope} AND revenue_date <= :end GROUP BY 1, 2`, sold);
  sum(`SELECT entity_code AS e, substr(collected_date, 1, 7) AS m, sum(collected_krw) AS x FROM ar_invoices WHERE ${inScope} AND collected_date <= :end AND collected_krw > 0 GROUP BY 1, 2`, paid);
  sum(`SELECT entity_code AS e, substr(return_date, 1, 7) AS m, sum(amount_krw) AS x FROM sales_returns WHERE ${inScope} AND return_date <= :end GROUP BY 1, 2`, back);
  const firstMonth = new Map<string, string>();
  for (const k of sold.keys()) { const [e, m] = k.split('|'); if (!firstMonth.has(e) || m < (firstMonth.get(e) as string)) firstMonth.set(e, m); }
  for (const [e, from] of firstMonth) {
    let open = 0;
    monthsBetween(from, last).forEach((m, i) => {
      const s = sold.get(`${e}|${m}`) ?? 0;
      open += s - (paid.get(`${e}|${m}`) ?? 0);
      if (s > 0) put(e, 'return_rate', m, (100 * (back.get(`${e}|${m}`) ?? 0)) / s);
      // 자료가 시작된 뒤 넉 달은 앞선 미수금이 빠져 있어 쓰지 않는다
      const recent = [m, addMonths(m, -1), addMonths(m, -2)].reduce((x, k) => x + (sold.get(`${e}|${k}`) ?? 0), 0);
      if (i >= 4 && recent > 0) put(e, 'receivable_ratio', m, (100 * open) / recent);
    });
  }

  // 품목 구성이 바뀌어도 흔들리지 않게 품목마다 자기 단가의 중앙값과 견준 뒤 묶는다
  const bought = db.all<{ e: string; item: string; m: string; price: number }>(`
    SELECT i.entity_code AS e, o.item_code AS item, substr(i.posting_date, 1, 7) AS m, i.amount_krw / i.qty AS price
    FROM ap_invoices i JOIN purchase_orders o ON o.entity_code = i.entity_code AND o.po_no = i.po_no
    WHERE i.${inScope} AND i.posting_date <= :end AND i.qty > 0 AND i.amount_krw > 0 AND o.item_code IS NOT NULL`, p);
  const ratios = new Map<string, number[]>();
  for (const list of groupBy(bought, (r) => `${r.e}|${r.item}`).values()) {
    if (list.length < 5) continue;
    const base = median(list.map((r) => r.price));
    for (const r of list) { const k = `${r.e}|${r.m}`; const a = ratios.get(k); if (a) a.push(r.price / base); else ratios.set(k, [r.price / base]); }
  }
  for (const [k, xs] of ratios) if (xs.length >= 5) { const [e, m] = k.split('|'); const s = ascending(xs); put(e, 'unit_price_index', m, 100 * ((quantile(s, 0.25) + quantile(s, 0.5) + quantile(s, 0.75)) / 3)); }
  return { series, revenue };
}

/** 기울기의 중앙값(Theil–Sen). 한두 달 튄 값에 끌려가지 않는다 */
function slopeOf(xs: number[]): number {
  const s: number[] = [];
  for (let i = 0; i < xs.length; i += 1) for (let j = i + 1; j < xs.length; j += 1) s.push((xs[j] - xs[i]) / (j - i));
  return median(s);
}

function check(e: Entity, m: Metric, values: Map<string, number>, revenue: Map<string, number>, last: string, cut: number): { finding: AiFinding | null; scored: number } {
  const from = addMonths(last, 1 - RECENT);
  const months = [...values.keys()].filter((x) => x < from).sort().slice(-12);
  if (months.length < MIN_BASE) return { finding: null, scored: 0 };
  const base = months.map((x) => values.get(x) as number);
  // 추세는 절반만 이어진다고 본다. 짧은 자료의 기울기를 그대로 늘이면 예측이 멀리 벗어난다
  const slope = slopeOf(base) / 2;
  const rest = base.map((x, i) => x - slope * (i - (base.length - 1)));
  const level = median(rest);
  const sd = Math.sqrt(rest.reduce((s, x) => s + (x - level) ** 2, 0) / (rest.length - 1));
  const width = Math.max(mad(rest, level), 0.8 * sd, m.rel * Math.abs(level), m.abs);
  const hits = monthsBetween(from, last).filter((x) => values.has(x)).map((month, k) => {
    const value = values.get(month) as number;
    const expected = level + slope * (k + 1);
    const z = (value - expected) / width;
    return { month, value, expected, z, score: curve(m.bad === 'up' ? z : Math.abs(z), 3, 4.5) };
  });
  // 이어서 벗어났으면 가장 최근 달 하나만 알린다
  const over = hits.filter((h) => h.score >= cut);
  const h = over.length ? over[over.length - 1] : hits.reduce<(typeof hits)[number] | null>((a, b) => (!a || b.score > a.score ? b : a), null);
  if (!h || h.score < 40) return { finding: null, scored: hits.length };

  const show = (x: number) => (m.unit === 'pct' ? pct(x, Math.abs(x) < 1 ? 3 : 1) : dec(x));
  const range = `${show(Math.max(0, h.expected - 2 * width))}~${show(h.expected + 2 * width)}`;
  const rev = revenue.get(h.month) ?? 0;
  const effect = m.ofRevenue && rev ? Math.abs(((h.value - h.expected) / 100) * rev) : null;
  const before = values.get(addMonths(h.month, -1));
  const run = over.length > 1 ? over.length : 1;
  const up = h.value > h.expected;
  const facts: Fact[] = [
    { label: '지표', value: m.name },
    { label: '계산식', value: m.tables },
    { label: '대상 월', value: h.month, format: 'month' },
    { label: '실제 값', value: show(h.value), flag: true },
    { label: '예측한 값', value: show(h.expected) },
    { label: '예측 범위', value: range },
    { label: '앞선 달의 값', value: before == null ? '-' : show(before) },
    { label: '예측과 차이 나는 금액', value: effect == null ? null : Math.round(effect), format: 'krw' },
  ].filter((f) => f.value != null) as Fact[];
  return {
    scored: hits.length,
    finding: {
      entity_code: e.entity_code, ref_type: 'kri', ref_id: `${m.id}:${h.month}`, event_date: monthEnd(h.month), score: h.score,
      title: `${m.name} 급${up ? '등' : '락'}, ${show(h.value)}`,
      summary: `${e.entity_name}의 ${monthKo(h.month)} ${josa(m.name, '이', '가')} ${josa(show(h.value), '으로', '로')}, 앞선 ${months.length}개월의 흐름으로 예측한 ${range} 범위를 벗어났습니다.${effect ? ` 금액으로는 약 ${won(effect)} 차이입니다.` : ''} ${run > 1 ? `최근 ${run}개월 동안 이어졌으므로` : '한 달 사이의 변화이므로'} 원인을 확인할 필요가 있습니다.`,
      party: e.short_name, amount: effect == null ? null : Math.round(effect), facts,
      factors: toFactors([
        { key: 'level', label: `${m.name}의 예측 오차`, value: `예측보다 ${show(Math.abs(h.value - h.expected))}${m.unit === 'pct' ? 'p' : ''} ${up ? '높음' : '낮음'}`, normal: `평소 흔들림 ${show(width)}${m.unit === 'pct' ? 'p' : ''} 안팎`, size: Math.abs(h.z) },
        { key: 'jump', label: '앞선 달과의 차이', value: before == null ? '-' : `${show(Math.abs(h.value - before))}${m.unit === 'pct' ? 'p' : ''} ${h.value >= before ? '오름' : '내림'}`, normal: `평소 ${show(typicalStep(base))}${m.unit === 'pct' ? 'p' : ''}`, size: before == null ? 0 : Math.min(Math.abs(h.value - before) / width, Math.abs(h.z)) / 2 },
        { key: 'run', label: '이어진 달 수', value: `${run}개월`, normal: '이어지지 않음', size: run - 1 },
      ]),
      pattern: `metric:${m.id}|${up ? 'up' : 'down'}`,
    },
  };
}
const typicalStep = (xs: number[]): number => median(xs.slice(1).map((x, i) => Math.abs(x - xs[i])));

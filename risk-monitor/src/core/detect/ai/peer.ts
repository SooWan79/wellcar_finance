// AI-PEER 법인 간 비교. 규모를 맞춘 비율로 비슷한 법인끼리 견주어 혼자 동떨어진 곳을 찾는다.
import type { AiContext, AiFinding, AiResult, DetectorImpl } from './types.ts';
import type { Entity, Fact, Factor } from '../../types.ts';
import { dec, josa, monthKo, pct, won } from '../../format.ts';
import { addMonths, monthEnd, monthOf, monthStart } from '../../time.ts';
import { curve, mad, median } from './ml.ts';
import { groupCodes, toFactors } from './util.ts';

export const detectors: DetectorImpl[] = [{ id: 'AI-PEER', run }];

/** 자기 자신까지 이만큼은 있어야 비슷한 법인끼리의 비교가 된다 */
const MIN_GROUP = 4;

interface Ratio {
  id: string;
  name: string;
  /** 이보다 작은 차이는 뜻이 없다고 보는 값(%). 0에 가까운 비율끼리 배수가 튀는 것을 막는다 */
  floor: number;
  /** 분자가 뜻하는 것과 분모 */
  num: keyof Sums;
  den: 'revenue' | 'cogs' | 'paid';
  desc: string;
}
interface Sums { revenue: number; cogs: number; sga: number; entertainment: number; card: number; adjusted: number; paid: number; cash: number }

export const RATIOS: Ratio[] = [
  { id: 'entertainment_ratio', name: '매출 대비 접대비', floor: 0.003, num: 'entertainment', den: 'revenue', desc: '법인카드 접대비 ÷ 매출액' },
  { id: 'sga_ratio', name: '매출 대비 판매관리비', floor: 2, num: 'sga', den: 'revenue', desc: '판매관리비 ÷ 매출액' },
  { id: 'card_ratio', name: '매출 대비 카드 사용액', floor: 0.05, num: 'card', den: 'revenue', desc: '법인카드 사용액 ÷ 매출액' },
  { id: 'inventory_adjustment_ratio', name: '매출원가 대비 재고 감액', floor: 0.3, num: 'adjusted', den: 'cogs', desc: '재고를 줄인 조정금액 ÷ 매출원가' },
  { id: 'cash_payment_ratio', name: '현금 지급 비중', floor: 2, num: 'cash', den: 'paid', desc: '현금으로 지급한 금액 ÷ 전체 지급금액' },
];

function run(ctx: AiContext): AiResult {
  let last = monthOf(ctx.today);
  if (monthEnd(last) >= ctx.today) last = addMonths(last, -1);
  // 한 달만 보면 분기 말이나 행사에 흔들리므로 최근 석 달을 묶는다
  const from = monthStart(addMonths(last, -2));
  const codes = groupCodes(ctx.db);
  const all = ctx.db.all<Pick<Entity, 'entity_code' | 'entity_type' | 'industry'>>("SELECT entity_code, entity_type, industry FROM entities WHERE status = '운영' ORDER BY entity_code");
  const sums = load(ctx, codes, from, monthEnd(last), last);
  const findings: AiFinding[] = [];
  const seen = new Map<string, number>();
  let scored = 0;
  for (const e of ctx.entities) {
    const mine = sums.get(e.entity_code);
    if (!mine) continue;
    const near = all.filter((x) => x.industry === e.industry && sums.has(x.entity_code));
    const alike = all.filter((x) => x.entity_type === e.entity_type && sums.has(x.entity_code));
    const [group, groupName, widest] = near.length >= MIN_GROUP ? [near, '같은 업종', 0.35] as const : alike.length >= MIN_GROUP ? [alike, e.entity_type === 'OVERSEAS' ? '다른 해외법인' : '다른 국내 계열사', 0.4] as const : [all.filter((x) => sums.has(x.entity_code)), '그룹 전체', 0.7] as const;
    const peers = group.filter((x) => x.entity_code !== e.entity_code);
    if (peers.length < MIN_GROUP - 1) continue;
    for (const r of RATIOS) {
      if (!(mine[r.den] > 0)) continue;
      const others = peers.filter((x) => (sums.get(x.entity_code) as Sums)[r.den] > 0).map((x) => ratio(sums.get(x.entity_code) as Sums, r)).sort((a, b) => b - a);
      if (others.length < MIN_GROUP - 1) continue;
      scored += 1;
      const value = ratio(mine, r);
      seen.set(`${e.entity_code}|${r.id}:${last}`, value);
      const f = compare(e, r, value, others, groupName, widest, last, mine);
      if (f) findings.push(f);
    }
  }
  return { findings, scored, values: seen };
}

const ratio = (s: Sums, r: Ratio): number => (100 * s[r.num]) / s[r.den];

function load(ctx: AiContext, codes: string, from: string, to: string, last: string): Map<string, Sums> {
  const out = new Map<string, Sums>();
  const p = { codes, from, to, last, first: from.slice(0, 7) };
  const inScope = 'entity_code IN (SELECT value FROM json_each(:codes))';
  for (const r of ctx.db.all<{ e: string; r: number; c: number | null; s: number | null }>(`SELECT entity_code AS e, sum(revenue_krw) AS r, sum(cogs_krw) AS c, sum(sga_krw) AS s FROM monthly_financials WHERE ${inScope} AND month BETWEEN :first AND :last GROUP BY 1`, p)) {
    if (r.r > 0) out.set(r.e, { revenue: r.r, cogs: r.c ?? 0, sga: r.s ?? 0, entertainment: 0, card: 0, adjusted: 0, paid: 0, cash: 0 });
  }
  const put = (sql: string, a: keyof Sums, b: keyof Sums | null) => {
    for (const r of ctx.db.all<{ e: string; a: number | null; b: number | null }>(sql, p)) { const s = out.get(r.e); if (!s) continue; s[a] = r.a ?? 0; if (b) s[b] = r.b ?? 0; }
  };
  put(`SELECT entity_code AS e, sum(amount_krw) AS a, sum(CASE WHEN purpose = '접대비' THEN amount_krw END) AS b FROM card_transactions WHERE ${inScope} AND used_at >= :from AND used_at < :to || ' 99' AND coalesce(approval_status, '승인') <> '취소' GROUP BY 1`, 'card', 'entertainment');
  put(`SELECT entity_code AS e, -sum(value_krw) AS a, NULL AS b FROM inventory_adjustments WHERE ${inScope} AND adj_date BETWEEN :from AND :to AND value_krw < 0 GROUP BY 1`, 'adjusted', null);
  put(`SELECT entity_code AS e, sum(amount_krw) AS a, sum(CASE WHEN method = '현금' THEN amount_krw END) AS b FROM payments WHERE ${inScope} AND paid_at >= :from AND paid_at < :to || ' 99' GROUP BY 1`, 'paid', 'cash');
  return out;
}

function compare(e: Entity, r: Ratio, value: number, others: number[], groupName: string, widest: number, last: string, mine: Sums): AiFinding | null {
  const log = (x: number) => Math.log(x + r.floor);
  const logs = others.map(log);
  const center = median(logs);
  const spread = Math.max(mad(logs, center), widest);
  const z = (log(value) - center) / spread;
  // 다른 법인의 이름은 적지 않는다. 이 알림을 보는 사람에게 그 법인을 볼 권한이 없을 수 있다
  const highest = others[0];
  // 다른 법인 가운데 가장 높은 곳보다도 뚜렷이 높아야 동떨어졌다고 본다
  const apart = (log(value) - log(highest)) / Math.LN2;
  const score = curve(z, 1.9, 3) * Math.min(1, Math.max(0, 0.6 + 0.6 * apart));
  if (score < 40) return null;

  const show = (x: number) => pct(x, x < 1 ? 3 : 1);
  const middle = median(others);
  const times = middle > 0 ? value / middle : null;
  const base = mine[r.den];
  const extra = Math.round(((value - middle) / 100) * base);
  const compared = times != null && times < 100 ? `가운데 값의 ${dec(times)}배` : '다른 법인에는 거의 없음';
  const facts: Fact[] = [
    { label: '비율', value: r.name },
    { label: '계산식', value: `${r.desc}(최근 석 달 합계)` },
    { label: `${e.short_name}의 값`, value: show(value), flag: true },
    { label: `${groupName}의 가운데 값`, value: show(middle) },
    { label: '견준 법인 가운데 가장 높은 값', value: show(highest) },
    { label: '견준 법인', value: `${others.length}곳` },
    { label: '가운데 값과의 차이를 금액으로', value: extra, format: 'krw' },
  ];
  const factors: Factor[] = toFactors([
    { key: 'peer', label: `${groupName}과의 차이`, value: compared, normal: `${groupName} ${show(others[others.length - 1])}~${show(highest)}`, size: z },
    { key: 'next', label: '가장 높은 다른 법인과의 차이', value: highest > 0 ? `${dec(Math.min(value / highest, 999))}배` : '다른 법인은 모두 0%', normal: '비슷한 수준', size: Math.max(0, apart) },
  ]);
  return {
    entity_code: e.entity_code, ref_type: 'kri', ref_id: `${r.id}:${last}`, event_date: monthEnd(last), score,
    title: `${josa(r.name, '이', '가')} ${times != null && times < 100 ? `${dec(times)}배` : '홀로 높음'}`,
    summary: `${e.entity_name}의 ${monthKo(last)}까지 석 달 ${josa(r.name, '은', '는')} ${show(value)}입니다. ${groupName} ${others.length}곳의 가운데 값은 ${show(middle)}이고, 차이를 금액으로 바꾸면 ${won(extra)}입니다. 사업 특성 때문인지 확인이 필요합니다.`,
    party: e.short_name, amount: extra, facts, factors, pattern: `ratio:${r.id}|high`,
  };
}

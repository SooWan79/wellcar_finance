// AI-PAY 지급과 송장 이상 패턴. 지급마다 특징별 '드묾'을 구하고 Isolation Forest로 여러 특징이 함께 어긋난 건을 고른다.
import type { AiContext, AiFinding, AiResult, DetectorImpl } from './types.ts';
import type { Fact } from '../../types.ts';
import { dateKo, dateTimeKo, dec, josa, won } from '../../format.ts';
import { diffDays, hasTime, weekday } from '../../time.ts';
import { ascending, isolationForest, mad, median, rareMass, tailFit } from './ml.ts';
import { add, codesOf, employeeNames, evidenceScores, groupBy, toFactors, topReason, wonRange } from './util.ts';
import type { Reason } from './util.ts';

interface Pay {
  entity_code: string; payment_id: string; vendor_id: string; vendor_name: string | null; category: string | null;
  paid_at: string; amount_krw: number; currency: string | null; method: string | null; created_by: string | null; approved_by: string | null; due_date: string | null;
}

/** 이 건수보다 적은 법인은 배울 자료가 없다고 보고 건너뛴다 */
const MIN_ENTITY = 40;
/** 거래처의 다른 지급이 이보다 적으면 같은 분류 거래처와 견준다 */
const MIN_VENDOR = 5;
const DAY = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
const KEYS = ['amount', 'gap', 'approver', 'creator', 'method', 'time', 'due'] as const;
type Key = (typeof KEYS)[number];
/** 특징별 무게. 금액과 간격은 상대를 가리지 않고 뜻이 분명하고, 사람과 시각은 우연히 드물 수 있다 */
const WEIGHT: Record<Key, number> = { amount: 1.3, gap: 1, approver: 0.9, creator: 0.7, method: 0.8, time: 0.6, due: 0.7 };

export const detectors: DetectorImpl[] = [{ id: 'AI-PAY', run }];

function run(ctx: AiContext): AiResult {
  const codes = codesOf(ctx);
  const rows = ctx.db.all<Pay>(`
    SELECT p.entity_code, p.payment_id, p.vendor_id, v.vendor_name, v.category, p.paid_at, p.amount_krw, p.currency, p.method, p.created_by, p.approved_by, i.due_date
    FROM payments p
    LEFT JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id
    LEFT JOIN ap_invoices i ON i.entity_code = p.entity_code AND i.invoice_id = p.invoice_id
    WHERE p.entity_code IN (SELECT value FROM json_each(:codes)) AND p.amount_krw > 0 AND p.vendor_id IS NOT NULL AND substr(p.paid_at, 1, 10) <= :today
    ORDER BY p.entity_code, p.paid_at, p.payment_id`, { codes, today: ctx.today });
  const nameOf = employeeNames(ctx.db, codes);
  const findings: AiFinding[] = [];
  let scored = 0;
  for (const list of groupBy(rows, (r) => r.entity_code).values()) {
    if (list.length < MIN_ENTITY) continue;
    scored += list.length;
    findings.push(...scoreEntity(list, nameOf));
  }
  return { findings, scored };
}

/** 한 거래처의 지급 이력. 지급은 날짜순이다 */
interface Vendor { idx: number[]; sorted: number[]; spread: number; days: string[]; gap: number; shortGaps: number[]; lead: number | null; approvers: Map<string, number>; creators: Map<string, number>; methods: Map<string, number> }

function scoreEntity(list: Pay[], nameOf: ReturnType<typeof employeeNames>): AiFinding[] {
  const day = (r: Pay) => r.paid_at.slice(0, 10);
  const logs = list.map((r) => Math.log(r.amount_krw));
  const methodOf = (r: Pay) => `${r.currency ?? '-'} ${r.method ?? '-'}`;
  const vendors = new Map<string, Vendor>();
  for (const [id, idx] of groupBy(list.map((_, i) => String(i)), (i) => list[+i].vendor_id)) {
    const at = idx.map(Number);
    const vl = at.map((i) => logs[i]);
    const days = [...new Set(at.map((i) => day(list[i])))];
    const gaps = days.slice(1).map((d, k) => diffDays(days[k], d));
    const leads = at.filter((i) => list[i].due_date).map((i) => diffDays(day(list[i]), list[i].due_date as string));
    const v: Vendor = { idx: at, sorted: ascending(vl), spread: mad(vl), days, gap: gaps.length >= 4 ? median(gaps) : 0, shortGaps: ascending(gaps).slice(0, 4), lead: leads.length >= MIN_VENDOR ? median(leads) : null, approvers: new Map(), creators: new Map(), methods: new Map() };
    for (const i of at) { add(v.approvers, list[i].approved_by ?? ''); add(v.creators, list[i].created_by ?? ''); add(v.methods, methodOf(list[i])); }
    vendors.set(id, v);
  }
  const known = [...vendors.values()].filter((v) => v.idx.length > MIN_VENDOR);
  const usualSpread = Math.max(known.length ? median(known.map((v) => v.spread)) : 0.6, 0.15);
  const weekdays = new Map<string, number>();
  const hours = new Map<string, number>();
  const all = { approvers: new Map<string, number>(), creators: new Map<string, number>(), methods: new Map<string, number>() };
  const byCategory = new Map<string, number[]>();
  list.forEach((r, i) => {
    add(weekdays, DAY[weekday(day(r))]);
    if (hasTime(r.paid_at)) add(hours, r.paid_at.slice(11, 13));
    add(all.approvers, r.approved_by ?? ''); add(all.creators, r.created_by ?? ''); add(all.methods, methodOf(r));
    const c = r.category ?? '';
    const g = byCategory.get(c);
    if (g) g.push(logs[i]); else byCategory.set(c, [logs[i]]);
  });
  const category = new Map([...byCategory].map(([c, xs]) => [c, { center: median(xs), spread: Math.max(mad(xs), 0.7), xs }]));

  /** 거래처 안의 구성에 법인 전체의 구성을 조금 섞는다. 이 건 자신은 뺀다 */
  const blend = (own: Map<string, number>, whole: Map<string, number>, self: string): Map<string, number> => {
    const m = new Map<string, number>();
    for (const [k, n] of whole) m.set(k, (3 * n) / list.length + (own.get(k) ?? 0) - (k === self ? 1 : 0));
    return m;
  };

  // 금액, 간격, 지급 시점은 숫자로 재고 법인 전체의 꼬리로 확률을 매긴다
  const n = list.length;
  const zAmount = new Array<number>(n).fill(0);
  const zGap = new Array<number>(n).fill(0);
  const zDue = new Array<number>(n).fill(0);
  const gapDays = new Array<number | null>(n).fill(null);
  const compare = new Array<boolean>(n).fill(false);
  const center = new Array<number>(n).fill(0);
  for (const v of vendors.values()) {
    const enough = v.idx.length > MIN_VENDOR;
    const spread = Math.max(0.15, Math.sqrt((v.idx.length * v.spread ** 2 + 8 * usualSpread ** 2) / (v.idx.length + 8)));
    const dayAt = new Map(v.days.map((d, k) => [d, k]));
    for (const i of v.idx) {
      const r = list[i];
      compare[i] = enough;
      const c = category.get(r.category ?? '');
      // 큰 지급과 작은 지급이 섞인 거래처는 가운데 값만으로 볼 수 없다. 비슷하게 큰 지급이 앞뒤로 세 건 있으면 평소 크기로 본다
      center[i] = enough ? Math.max(medianWithout(v.sorted, logs[i]), thirdLargestWithout(v.sorted, logs[i]) - 1.5 * spread) : c?.center ?? logs[i];
      zAmount[i] = (logs[i] - center[i]) / (enough ? spread : c?.spread ?? 1);
      const k = dayAt.get(day(r)) as number;
      if (k > 0) gapDays[i] = diffDays(v.days[k - 1], v.days[k]);
      if (v.gap >= 2 && gapDays[i] != null) {
        // 이만큼 짧은 간격이 이 거래처에 세 번 더 있었으면 이른 지급이 아니다
        const g = gapDays[i] as number;
        const third = v.shortGaps[v.shortGaps.indexOf(g) >= 0 && v.shortGaps.indexOf(g) < 3 ? 3 : 2];
        zGap[i] = Math.max(0, Math.log(Math.min(v.gap, 2 * third) / g));
      }
      if (v.lead != null && r.due_date) zDue[i] = Math.max(0, diffDays(day(r), r.due_date) - v.lead);
    }
  }
  const pAmount = tailFit(zAmount.filter((_, i) => compare[i]), 1.3, 0.5);
  const pGap = tailFit(zGap, 0.7, 0.35);
  const pDue = tailFit(zDue, 7, 5);

  const surprise = list.map((r, i): Record<Key, number> => {
    const v = vendors.get(r.vendor_id) as Vendor;
    const s = (p: number) => Math.min(12, -Math.log(p));
    const person = (own: Map<string, number>, whole: Map<string, number>, self: string) => (compare[i] ? s(rareMass(blend(own, whole, self), self)) : 0);
    return {
      amount: compare[i] ? s(zAmount[i] > 0 ? pAmount(zAmount[i]) : 1) : Math.max(0, zAmount[i]) * 1.2,
      gap: s(zGap[i] > 0 ? pGap(zGap[i]) : 1),
      approver: person(v.approvers, all.approvers, r.approved_by ?? ''),
      creator: person(v.creators, all.creators, r.created_by ?? ''),
      method: person(v.methods, all.methods, methodOf(r)),
      time: s(Math.min(rareMass(weekdays, DAY[weekday(day(r))]), hasTime(r.paid_at) ? rareMass(hours, r.paid_at.slice(11, 13)) : 1)),
      due: s(zDue[i] > 0 ? pDue(zDue[i]) : 1),
    };
  });
  // 통계로는 드물어도 평소의 두 배가 안 되는 금액은 확인할 값어치가 작아 그만큼 낮춘다
  const material = (i: number, k: Key) => (k === 'amount' ? Math.min(1, Math.max(0, (logs[i] - center[i]) / Math.LN2)) : 1);
  const parts = surprise.map((s, i) => KEYS.map((k) => WEIGHT[k] * material(i, k) * Math.max(0, s[k] - 1)));
  const forest = isolationForest(parts, 20260101);
  const mid = median(forest);
  const wide = Math.max(mad(forest, mid), 0.02);
  const evidence = parts.map((p, i) => {
    const sum = p.reduce((a, b) => a + b, 0);
    // 한 가지만 어긋난 건은 낮추고, 숲에서도 외따로 떨어진 건만 제 점수를 받는다
    const several = p.filter((x) => x >= 0.7).length >= 2 ? 1 : 0.6;
    return sum * several * Math.min(1, Math.max(0.4, (forest[i] - mid) / wide / 3));
  });
  const scores = evidenceScores(evidence, diffDays(day(list[0]), day(list[n - 1])), 3.2, 5.6);

  const out: AiFinding[] = [];
  scores.forEach((score, i) => {
    if (score < 40) return;
    const r = list[i];
    const v = vendors.get(r.vendor_id) as Vendor;
    const vendor = r.vendor_name ?? r.vendor_id;
    const others = v.idx.filter((j) => j !== i);
    const usual = compare[i] ? others.map((j) => list[j].amount_krw) : (category.get(r.category ?? '')?.xs ?? []).map(Math.exp);
    const ratio = r.amount_krw / Math.exp(center[i]);
    const most = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0];
    const seen = (m: Map<string, number>, k: string) => (m.get(k) ?? 1) - 1;
    const lead = r.due_date ? diffDays(day(r), r.due_date) : null;
    const value: Record<Key, [string, string, string]> = {
      amount: ['지급 금액', won(r.amount_krw), compare[i] ? `평소 ${wonRange(usual)}` : `같은 분류 거래처 ${wonRange(usual)}`],
      gap: ['직전 지급과의 간격', gapDays[i] == null ? '첫 지급' : `${gapDays[i]}일`, v.gap ? `보통 ${dec(v.gap, 0)}일` : '간격을 볼 이력이 적음'],
      approver: ['승인자', nameOf(r.entity_code, r.approved_by), `이 거래처는 주로 ${nameOf(r.entity_code, most(v.approvers))}, 이 승인자는 다른 지급 ${seen(v.approvers, r.approved_by ?? '')}건`],
      creator: ['작성자', nameOf(r.entity_code, r.created_by), `이 거래처는 주로 ${nameOf(r.entity_code, most(v.creators))}, 이 작성자는 다른 지급 ${seen(v.creators, r.created_by ?? '')}건`],
      method: ['통화와 지급 방법', methodOf(r), `주로 ${most(v.methods)}`],
      time: ['요일과 시각', `${DAY[weekday(day(r))]}${hasTime(r.paid_at) ? ` ${r.paid_at.slice(11, 16)}` : ''}`, `이 법인은 주로 ${most(weekdays)}${hours.size ? `, ${+most(hours)}시대` : ''}`],
      due: ['지급 기일', lead == null ? '기일 없음' : lead >= 0 ? `${lead}일 일찍` : `${-lead}일 늦게`, v.lead == null ? '-' : v.lead >= 0 ? `보통 ${dec(v.lead, 0)}일 일찍` : `보통 ${dec(-v.lead, 0)}일 늦게`],
    };
    const reasons: Reason[] = KEYS.map((key, k) => ({ key, label: value[key][0], value: value[key][1], normal: value[key][2], size: parts[i][k] }));
    const top = topReason(reasons).key as Key;
    const short: Record<Key, string> = {
      amount: `평소의 ${dec(ratio)}배를 지급`, gap: '평소보다 이른 간격으로 지급', approver: '평소와 다른 승인자가 지급', creator: '평소와 다른 작성자가 지급',
      method: '평소와 다른 방법으로 지급', time: '드문 요일이나 시각에 지급', due: '기일보다 훨씬 일찍 지급',
    };
    const odd = [value[top][0], ...reasons.filter((x) => x.key !== top && x.size >= 0.7).sort((a, b) => b.size - a.size).map((x) => x.label)].slice(0, 3);
    const facts: Fact[] = [
      { label: '거래처', value: vendor },
      { label: '지급 일시', value: r.paid_at, format: 'datetime', flag: parts[i][5] >= 1 },
      { label: '지급 금액', value: r.amount_krw, format: 'krw', flag: parts[i][0] >= 1 },
      { label: compare[i] ? '이 거래처의 보통 금액' : '같은 분류의 보통 금액', value: Math.round(Math.exp(center[i])), format: 'krw' },
      { label: '직전 지급과의 간격', value: gapDays[i], format: 'days', flag: parts[i][1] >= 1 },
      { label: '승인자', value: nameOf(r.entity_code, r.approved_by), flag: parts[i][2] >= 1 },
      { label: '작성자', value: nameOf(r.entity_code, r.created_by), flag: parts[i][3] >= 1 },
      { label: '이 거래처의 지급 이력', value: `${v.idx.length}건` },
    ];
    out.push({
      entity_code: r.entity_code, ref_type: 'payments', ref_id: r.payment_id, event_date: day(r), score,
      title: `${vendor}에 ${short[top]}`,
      summary: `${dateTimeKo(r.paid_at, list[n - 1].paid_at)}에 ${vendor}에 ${josa(won(r.amount_krw), '을', '를')} 지급했습니다. ${josa(odd.join(', '), '이', '가')} ${odd.length > 1 ? '모두 ' : ''}평소와 달라 확인이 필요합니다.`,
      party: vendor, amount: r.amount_krw, facts, factors: toFactors(reasons), pattern: `vendor:${r.vendor_id}|${top}`,
    });
  });
  return out;
}

/** 정렬된 값에서 x 하나를 뺀 중앙값 */
function medianWithout(sorted: number[], x: number): number {
  const at = sorted.indexOf(x);
  const pick = (k: number) => sorted[k < at ? k : k + 1];
  const m = sorted.length - 1;
  return m % 2 ? pick((m - 1) / 2) : (pick(m / 2 - 1) + pick(m / 2)) / 2;
}

function thirdLargestWithout(sorted: number[], x: number): number {
  const m = sorted.length;
  return sorted[m - (sorted.indexOf(x) >= m - 3 ? 4 : 3)];
}

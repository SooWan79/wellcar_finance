// AI-CRD 법인카드 사용 패턴. 본인의 다른 사용과 같은 직무 동료의 사용을 섞은 기대 분포에서 얼마나 벗어났는지 본다.
import type { AiContext, AiFinding, AiResult, DetectorImpl } from './types.ts';
import type { Fact } from '../../types.ts';
import { dateTimeKo, dec, josa, pct, won } from '../../format.ts';
import { addDays, diffDays, hasTime, isWeekend } from '../../time.ts';
import { mad, median, poissonTail, rareMass, tailFit } from './ml.ts';
import { add, codesOf, evidenceScores, groupBy, mainReasons, toFactors } from './util.ts';
import type { Reason } from './util.ts';

interface Txn {
  entity_code: string; txn_id: string; emp_id: string; emp_name: string | null; job: string | null; used_at: string;
  merchant_name: string | null; category: string; city: string; amount_krw: number; purpose: string | null; trip: number;
}

const MIN_ENTITY = 60;
/** 본인 이력에 섞는 동료 자료의 무게(건수로 친 값). 이력이 짧을수록 동료 쪽을 따른다 */
const PEER_WEIGHT = 15;
/** 반복 흐름을 보는 기간 */
const BURST_DAYS = 42;
/** 업무와 먼 업종. 갑자기 늘면 개인 사용일 수 있다 */
const PERSONAL = new Set(['백화점', '온라인쇼핑', '마트', '상품권', '귀금속', '병원과 약국', '골프장', '사우나와 마사지', '유흥주점', '노래연습장']);
const KEYS = ['burst', 'category', 'amount', 'time', 'city'] as const;
type Key = (typeof KEYS)[number];
const WEIGHT: Record<Key, number> = { burst: 1.2, category: 1, amount: 1, time: 0.7, city: 0.7 };

export const detectors: DetectorImpl[] = [{ id: 'AI-CRD', run }];

function run(ctx: AiContext): AiResult {
  const rows = ctx.db.all<Txn>(`
    SELECT t.entity_code, t.txn_id, t.emp_id, e.emp_name, e.job, t.used_at, t.merchant_name, coalesce(t.merchant_category, '기타') AS category, coalesce(t.city, '-') AS city, t.amount_krw, t.purpose,
      EXISTS (SELECT 1 FROM business_trips b WHERE b.entity_code = t.entity_code AND b.emp_id = t.emp_id AND substr(t.used_at, 1, 10) BETWEEN b.start_date AND b.end_date) AS trip
    FROM card_transactions t
    LEFT JOIN employees e ON e.entity_code = t.entity_code AND e.emp_id = t.emp_id
    WHERE t.entity_code IN (SELECT value FROM json_each(:codes)) AND t.amount_krw > 0 AND coalesce(t.approval_status, '승인') <> '취소' AND t.emp_id IS NOT NULL AND substr(t.used_at, 1, 10) <= :today
    ORDER BY t.entity_code, t.used_at, t.txn_id`, { codes: codesOf(ctx), today: ctx.today });
  const findings: AiFinding[] = [];
  let scored = 0;
  for (const list of groupBy(rows, (r) => r.entity_code).values()) {
    if (list.length < MIN_ENTITY) continue;
    scored += list.length;
    findings.push(...scoreEntity(list));
  }
  return { findings, scored };
}

const day = (r: Txn): string => r.used_at.slice(0, 10);
/** 주중·주말과 4시간 단위 시간대. 자정부터 6시까지는 한 칸으로 본다. 시각을 모르면 빈 글자이고 시간대로는 따지지 않는다 */
function slot(r: Txn): string {
  if (!hasTime(r.used_at)) return '';
  const h = +r.used_at.slice(11, 13);
  const band = h < 6 ? '0~6시' : h < 10 ? '6~10시' : h < 14 ? '10~14시' : h < 18 ? '14~18시' : h < 22 ? '18~22시' : '22~24시';
  return `${isWeekend(day(r)) ? '주말' : '평일'} ${band}`;
}

interface Mix { n: number; category: Map<string, number>; slot: Map<string, number>; city: Map<string, number> }
/** 업무와 먼 업종을 몰아 쓴 때. usual은 본인이 같은 업종을 다른 때에 같은 기간 동안 쓴 평균 건수 */
interface Burst { count: number; usual: number; categories: string }
const emptyMix = (): Mix => ({ n: 0, category: new Map(), slot: new Map(), city: new Map() });
const count = (m: Mix, r: Txn, s: string): void => { m.n += 1; add(m.category, r.category); if (s) add(m.slot, s); add(m.city, r.city); };

/** 본인의 앞선 사용에 동료 구성을 PEER_WEIGHT건만큼 섞은 기대 분포에서 key만큼 드문 값의 비중 */
function expected(own: ReadonlyMap<string, number>, peer: ReadonlyMap<string, number>, peerTotal: number, key: string): number {
  const m = new Map<string, number>();
  for (const [k, n] of peer) m.set(k, (PEER_WEIGHT * n) / peerTotal);
  for (const [k, n] of own) m.set(k, (m.get(k) ?? 0) + n);
  return rareMass(m, key);
}

function scoreEntity(list: Txn[]): AiFinding[] {
  const slots = list.map(slot);
  const people = groupBy(list.map((_, i) => String(i)), (i) => list[+i].emp_id);
  const jobOf = (r: Txn) => r.job ?? '';
  // 같은 직무가 3명보다 적으면 법인 전체를 동료로 본다
  const jobPeople = new Map<string, Set<string>>();
  for (const r of list) jobPeople.set(jobOf(r), (jobPeople.get(jobOf(r)) ?? new Set()).add(r.emp_id));
  const peerKey = (r: Txn) => ((jobPeople.get(jobOf(r))?.size ?? 0) >= 3 ? jobOf(r) : '*');
  const whole = emptyMix();
  const peers = new Map<string, Mix>([['*', whole]]);
  const mine = new Map<string, Mix>();
  list.forEach((r, i) => {
    count(whole, r, slots[i]);
    const k = peerKey(r);
    if (k !== '*') { if (!peers.has(k)) peers.set(k, emptyMix()); count(peers.get(k) as Mix, r, slots[i]); }
    if (!mine.has(r.emp_id)) mine.set(r.emp_id, emptyMix());
    count(mine.get(r.emp_id) as Mix, r, slots[i]);
  });
  /** 본인을 뺀 동료 구성. 법인 전체 구성을 조금 섞어 동료가 적을 때도 0이 되지 않게 한다 */
  const others = new Map<string, Mix>();
  for (const [emp, idx] of people) {
    const base = peers.get(peerKey(list[+idx[0]])) as Mix;
    const me = mine.get(emp) as Mix;
    const minus = (a: Map<string, number>, w: Map<string, number>, b: Map<string, number>) => new Map([...w].map(([k, n]) => [k, Math.max(0, (a.get(k) ?? 0) - (b.get(k) ?? 0)) + (10 * n) / whole.n]));
    others.set(emp, { n: base.n - me.n + 10, category: minus(base.category, whole.category, me.category), slot: minus(base.slot, whole.slot, me.slot), city: minus(base.city, whole.city, me.city) });
  }
  const byCategory = new Map([...groupBy(list, (r) => r.category)].map(([c, rs]) => {
    const logs = rs.map((r) => Math.log(r.amount_krw));
    return [c, { center: median(logs), spread: Math.max(mad(logs), 0.35) }];
  }));

  const n = list.length;
  const usual = new Array<number>(n).fill(0);
  const zAmount = new Array<number>(n).fill(0);
  const pCategory = new Array<number>(n).fill(1);
  const pTime = new Array<number>(n).fill(1);
  const pCity = new Array<number>(n).fill(1);
  const pBurst = new Array<number>(n).fill(1);
  const burst = new Array<Burst | null>(n).fill(null);
  for (const [emp, keys] of people) {
    const idx = keys.map(Number);
    const other = others.get(emp) as Mix;
    const own = emptyMix();
    const amounts = new Map<string, number[]>();
    for (const i of idx) {
      const r = list[i];
      pCategory[i] = expected(own.category, other.category, other.n, r.category);
      if (slots[i]) pTime[i] = expected(own.slot, other.slot, other.n, slots[i]);
      if (!r.trip) pCity[i] = expected(own.city, other.city, other.n, r.city);
      const c = byCategory.get(r.category) as { center: number; spread: number };
      const before = amounts.get(r.category) ?? [];
      // 본인이 그 업종에서 쓴 이력이 쌓일수록 본인 금액을 따른다
      usual[i] = before.length ? (before.length * median(before) + 5 * c.center) / (before.length + 5) : c.center;
      zAmount[i] = (Math.log(r.amount_krw) - usual[i]) / c.spread;
      count(own, r, slots[i]);
      before.push(Math.log(r.amount_krw));
      amounts.set(r.category, before);
    }
    markBurst(list, idx, other, pBurst, burst);
  }

  const tail = tailFit(zAmount, 1.3, 0.5);
  const parts = list.map((_, i) => {
    const s: Record<Key, number> = { burst: -Math.log(pBurst[i]), category: -Math.log(pCategory[i]), amount: zAmount[i] > 0 ? -Math.log(tail(zAmount[i])) : 0, time: -Math.log(pTime[i]), city: -Math.log(pCity[i]) };
    return KEYS.map((k) => WEIGHT[k] * Math.max(0, Math.min(12, s[k]) - 1));
  });
  const evidence = parts.map((p) => p.reduce((a, b) => a + b, 0) * (p.filter((x) => x >= 0.7).length >= 2 ? 1 : 0.7));
  const scores = evidenceScores(evidence, diffDays(day(list[0]), day(list[n - 1])), 4.5, 8.5);

  const out: AiFinding[] = [];
  scores.forEach((score, i) => {
    if (score < 40) return;
    const r = list[i];
    const who = r.emp_name ?? r.emp_id;
    const place = r.merchant_name ?? r.category;
    const other = others.get(r.emp_id) as Mix;
    // 점수처럼 이 건보다 앞선 사용하고만 견준다
    const past = emptyMix();
    for (const j of (people.get(r.emp_id) as string[]).map(Number)) if (j < i) count(past, list[j], slots[j]);
    const habit = (m: Map<string, number>, now: string): string => {
      if (!m.size) return '본인은 견줄 앞선 사용이 없음';
      const most = [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0];
      return most === now ? `본인은 앞선 사용 ${past.n}건 가운데 ${m.get(now)}건` : `본인은 주로 ${most}`;
    };
    const same = past.category.get(r.category);
    const center = Math.round(Math.exp(usual[i]));
    const b = burst[i];
    const text: Record<Key, [string, string, string]> = {
      burst: ['업무와 먼 업종의 반복 사용', b ? `${b.categories} ${b.count}건(${BURST_DAYS}일 안)` : '-', b ? (!b.usual ? '다른 때에는 없음' : b.usual < 1 ? '다른 때에는 평균 1건 미만' : `다른 때에는 평균 ${dec(b.usual)}건`) : '-'],
      category: ['업종', r.category, `동료 사용의 ${pct((100 * (other.category.get(r.category) ?? 0)) / other.n)}, ${habit(past.category, r.category)}`],
      amount: ['금액', won(r.amount_krw), `이 업종은 보통 ${won(center)}${same ? `(본인의 앞선 사용 ${same}건 반영)` : ''}`],
      time: ['사용 시간대', slots[i] || '-', habit(past.slot, slots[i])],
      city: ['사용 도시', r.city, habit(past.city, r.city)],
    };
    const reasons: Reason[] = KEYS.map((key, k) => ({ key, label: text[key][0], value: text[key][1], normal: text[key][2], size: parts[i][k] }));
    const main = mainReasons(reasons);
    const top = main[0].key as Key;
    const title: Record<Key, string> = {
      burst: `${who} 님의 ${b?.categories.split(', ')[0] ?? r.category} 등 반복 사용`, category: `${who} 님의 낯선 업종 ${r.category} 사용`, amount: `${who} 님의 평소보다 큰 ${r.category} 결제`,
      time: `${who} 님의 평소와 다른 시간 사용`, city: `${who} 님의 낯선 도시 ${r.city} 사용`,
    };
    const facts: Fact[] = [
      { label: '사용자', value: r.job ? `${who}(${r.job})` : who },
      { label: '가맹점', value: place },
      { label: '업종', value: r.category, flag: parts[i][0] >= 1 || parts[i][1] >= 1 },
      { label: '사용 일시', value: r.used_at, format: 'datetime', flag: parts[i][3] >= 1 },
      { label: '금액', value: r.amount_krw, format: 'krw', flag: parts[i][2] >= 1 },
      { label: '이 업종의 보통 금액', value: center, format: 'krw' },
      { label: '정산 목적', value: r.purpose ?? '-' },
      { label: '이 건보다 앞선 사용', value: `${past.n}건` },
    ];
    const odd = main.filter((x) => x.size >= 0.7 || x.key === top).slice(0, 3).map((x) => (x.key === 'burst' ? '업무와 먼 업종을 쓴 횟수' : x.label));
    const why = top === 'burst' && b
      ? `${BURST_DAYS}일 안에 ${b.categories} 업종에서 ${b.count}번 결제했는데, 다른 때에는 같은 기간에 ${!b.usual ? '1건도 없었습니다' : b.usual < 1 ? '평균 1건이 되지 않았습니다' : `평균 ${dec(b.usual)}건쯤이었습니다`}.`
      : `본인의 앞선 사용과 같은 직무 동료의 사용에 견주면 ${josa(odd.join(', '), '이', '가')} ${odd.length > 1 ? '모두 ' : ''}다릅니다.`;
    out.push({
      entity_code: r.entity_code, ref_type: 'card_transactions', ref_id: r.txn_id, event_date: day(r), score,
      title: title[top],
      summary: `${who} 님이 ${dateTimeKo(r.used_at, list[n - 1].used_at)}에 ${place}에서 ${josa(won(r.amount_krw), '을', '를')} 결제했습니다. ${why}`,
      party: who, amount: r.amount_krw, facts, factors: toFactors(reasons), pattern: `emp:${r.emp_id}|${top}${top === 'category' || top === 'amount' ? `:${r.category}` : ''}`,
    });
  });
  return out;
}

/**
 * 업무와 먼 업종의 사용이 짧은 기간에 갑자기 되풀이되는 흐름을 찾는다. 한 건씩 보면 평범해도 모아 보면 드러난다.
 * 그 기간을 뺀 본인의 비중에 동료의 비중을 섞어 보통 몇 건일지 구한다. 견줄 이력이 10건도 없는 신입은 보지 않는다.
 */
function markBurst(list: Txn[], idx: number[], other: Mix, pBurst: number[], burst: (Burst | null)[]): void {
  const personal = idx.filter((i) => PERSONAL.has(list[i].category));
  if (personal.length < 3) return;
  const peerShare = [...PERSONAL].reduce((s, c) => s + (other.category.get(c) ?? 0), 0) / other.n;
  const history = diffDays(day(list[idx[0]]), day(list[idx[idx.length - 1]])) - BURST_DAYS;
  for (let a = 0; a < personal.length; a += 1) {
    const from = day(list[personal[a]]);
    const end = addDays(from, BURST_DAYS);
    let b = a;
    while (b + 1 < personal.length && list[personal[b + 1]].used_at < end) b += 1;
    const size = b - a + 1;
    if (size < 3) continue;
    const inWindow = idx.filter((j) => list[j].used_at >= from && list[j].used_at < end).length;
    const outside = idx.length - inWindow;
    if (outside < 10 || history < BURST_DAYS) continue;
    const share = (personal.length - size + 10 * peerShare) / (outside + 10);
    const p = poissonTail(size, Math.max(0.4, (share * outside * BURST_DAYS) / history));
    const kinds = new Set(personal.slice(a, b + 1).map((i) => list[i].category));
    const rest = personal.filter((i, k) => (k < a || k > b) && kinds.has(list[i].category)).length;
    for (const i of personal.slice(a, b + 1)) if (p < pBurst[i]) { pBurst[i] = p; burst[i] = { count: size, usual: (rest * BURST_DAYS) / history, categories: [...kinds].join(', ') }; }
  }
}

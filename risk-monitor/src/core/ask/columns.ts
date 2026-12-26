// 나란히 적은 값마다 제 앞의 조건을 단다: '주말 카드 사용 건수와 평일 카드 사용 건수', '연체된 미수금과 전체 매출'.
// 조건을 한곳에 모아 모든 값에 걸면 둘 다인 것만 남아 틀린 답이 된다.
import { BASES, MEASURES, VALUES } from './semantic.ts';
import { additive, condSay, measureOf, plainKey } from './compile.ts';
import type { Hit } from './gate.ts';
import type { NameUse } from './plan.ts';
import { JOIN, isVerb, leftovers } from './text.ts';
import type { Reading } from './text.ts';
import { AS_VALUE, BEFORE, readSide, sideOf } from './versus.ts';

export interface Mate { say: string; at: number; dims: { dim: NameUse['dim']; names: string[] }[] }
/** 질문에서 알아들은 자리 하나. than이면 뒤에 '보다'가 붙었다 */
export interface Party { at: number; end: number; codes?: string[]; name?: Mate; hit?: Hit; than?: true }
export interface Columns {
  /** 값마다 조건을 단 이름: 'only:#weekend==주말:card_count' */
  keys: string[];
  /** 같은 값의 맞서는 두 쪽이라 차이까지 보인다 */
  gap: boolean;
  /** 한 값에만 건 것들. 온 질문의 조건에서는 뺀다 */
  used: Party[];
  /** 값마다 따로 걸 수 없는 말 */
  stuck?: string;
}
/** noun은 '주말 접대비'의 접대비처럼 값의 이름을 대신한 말 */
interface Column { key: string; own: Party[]; whole: boolean; at: number; noun?: Party }

export const isMeasure = (h: Hit | undefined): h is Hit & { kind: 'measure' | 'loose' } => h?.kind === 'measure' || h?.kind === 'loose';
/** 그 자료를 통틀어 부르는 값(매입액, 송장 건수)과, 그 가운데 어떤 것만 세는 값(미지급액). 카드의 취소처럼 늘 빼고 보는 것은 조건으로 치지 않는다 */
const wholeOf = (key: string): boolean => { const b = BASES[MEASURES[key].base]; return !!b && key !== 'bank_out' && (key === b.sum || key === b.count); };
export const narrows = (key: string): boolean => !!MEASURES[key].where && !MEASURES[key].ratio && !wholeOf(key);
const counted = (key: string): boolean => /^COUNT\(/.test(MEASURES[key].sql);
/** 다른 표에 적히지만 그 가운데 일부인 것. '매출 중 반품' */
const PART_OF: Record<string, string> = { sales_returns: 'sales' };
const AMONG = /^ ?(?:들 ?)?(?:(?:중|가운데)(?:에서?)?|에서)[\s\u0001]*$/;
/** 조건이 든 말이 자료의 이름을 꾸미거나('미지급 매입액') 그 가운데를 고르면('매입 중 미지급') 조건이 든 쪽을 남긴다 */
export function keepNarrow(a: Hit, b: Hit, gap: string): [keep: Hit, drop: Hit] | null {
  const among = AMONG.test(gap);
  if (among && PART_OF[MEASURES[b.key].base] === a.key) return [b, a];
  if (MEASURES[a.key].base !== MEASURES[b.key].base) return null;
  if (narrows(a.key) && wholeOf(b.key) && /^[\s\u0001]*$/.test(gap)) return [a, b];
  return narrows(b.key) && wholeOf(a.key) && among ? [b, a] : null;
}
/** 조건이 든 값은 그 조건을 지킨 채 센다. 이체를 세면서 입금까지 세지 않는다 */
export const countOf = (key: string): string => { const m = MEASURES[key]; const rows = BASES[m.base].count; return counted(key) ? key : m.where && (key !== BASES[m.base].sum || key === 'bank_out') && rows !== key ? `count:${key}` : rows; };

const COUNT = /^ ?(?:건수|횟수|갯수|개수|수(?=[와는의가를도]| |$))/;
const MONEY = /^ ?(?:금액|총액|합계|액수|사용액)/;
const ALL = /(?<![가-힣])(?:전체|총|모든)(?![가-힣])/;
const AND_ALL = new RegExp(`^(?:에서|의|에|인|한|된)? ?${JOIN} (?:전체|총|모든) `);
const both = (a: Party, b: Party): boolean => (a.codes && b.codes ? a.codes.join() === b.codes.join() : a.name && b.name ? a.name.say === b.name.say : !!a.hit && !!b.hit && a.hit.kind === b.hit.kind && a.hit.key === b.hit.key && String(a.hit.values[0]?.value) === String(b.hit.values[0]?.value));
/** 같은 갈래의 다른 말이라 함께 걸 수 없는지 */
const clash = (a: Party, b: Party): boolean => !both(a, b) && ((!!a.codes && !!b.codes) || (!!a.name && !!b.name && a.name.dims.some((d) => b.name?.dims.some((e) => e.dim === d.dim))) || (!!a.hit && !!b.hit && dimsOf(a.hit).some((d) => dimsOf(b.hit as Hit).includes(d))));
const dimsOf = (h: Hit): string[] => (h.kind === 'cond' ? ['cond', ...(AS_VALUE[h.key]?.slice(0, 1) ?? [])] : h.values.map((v) => v.dim));

/** spots는 알아들은 말을 적힌 차례로 늘어놓은 것, groupAt은 '그룹 전체'가 적힌 자리다. 모든 조건이 온 질문에 걸리면 비운다 */
export function readColumns(t: Reading, spots: Party[], groupAt: number, nameOf: (code: string) => string): Columns | null {
  const cols: Column[] = [];
  let own: Party[] = [];
  let from = 0;
  let folded = false;
  const whole = (a: number, b: number): boolean => ALL.test(t.s.slice(a, b)) || (groupAt >= a && groupAt < b);
  const add = (key: string, end: number, at: number, noun?: Party): boolean => {
    const between = t.s.slice(from, at);
    // 앞의 값과 사이에 뜻을 모르는 말이 있으면 나란히 적은 것인지 알 수 없다
    if (cols.length && (/금액|건수|합계|총액|얼마/.test(between) || leftovers(between.replace(new RegExp(`^ ?${JOIN}(?= )`), '')).some((x) => !isVerb(x.w)))) return false;
    cols.push({ key, own, whole: whole(from, at), at, noun });
    own = []; from = end;
    return true;
  };
  for (let i = 0; i < spots.length; i += 1) {
    const x = spots[i];
    // '고객당 매출과 고객당 미수금'의 고객은 고르는 조건이 아니라 나누는 기준이다
    if (x.hit?.kind === 'dim') continue;
    const rest = t.s.slice(x.end);
    if (!isMeasure(x.hit)) {
      const h = x.hit;
      own.push(x);
      const implies = h?.kind === 'value' ? h.values[0].implies : undefined;
      const next = spots.find((y, j) => j > i && isMeasure(y.hit));
      // '병가 건수와 연차 건수'는 자료의 이름을 말하지 않고 값만 센 것이다
      const word = implies && !(next && /^[\s\u0001]*$/.test(t.s.slice(x.end, next.at))) ? COUNT.exec(rest) ?? (BASES[implies].sum ? MONEY.exec(rest) : null) : null;
      if (word && implies) {
        if (!add(COUNT.test(word[0]) ? BASES[implies].count : BASES[implies].sum as string, x.end + word[0].length, own[0].at, x)) return null;
        continue;
      }
      // '접대비와 전체 카드 사용액'의 접대비도 카드 사용액이다
      const all = !!next && (AND_ALL.test(rest) || (groupAt > x.end && groupAt < next.at && new RegExp(`^ ?${JOIN} \\u0001`).test(rest)));
      const cost = h?.kind === 'value' && implies === 'card_transactions' && (h.values[0].dim === 'purpose' || h.values[0].dim === 'category');
      // '급여와 접대비'의 접대비는 급여를 고르는 조건이 아니고, '주말 카드 사용액과 접대비'의 접대비는 주말에 걸리지 않는다
      const tail = cols.at(-1);
      const apart = own.some((y) => y !== x && tail?.own.some((z) => clash(y, z)));
      if (cost && !next && tail && (apart || tail.own.some((z) => !!z.hit) || MEASURES[plainKey(tail.key)].base !== implies) && new RegExp(`^ ?${JOIN} ${apart ? '[\\s\\u0001]*' : ''}$`).test(t.s.slice(from, x.at)) && /^(?:은|는|을|를|이|가|도)?(?= |$)/.test(rest)) { if (!add(BASES[implies].sum as string, x.end, x.at, x)) return null; continue; }
      const split = !!next && spots.slice(i + 1, spots.indexOf(next)).some((y) => own.some((z) => clash(y, z)));
      if (next?.hit && (all || (cost && new RegExp(`^ ?${JOIN} ${split ? '[\\s\\u0001]*' : ''}$`).test(t.s.slice(x.end, next.at))))) {
        const base = cost && !all ? BASES[implies].sum as string : next.hit.key;
        const key = COUNT.test(t.s.slice(next.end)) ? countOf(base) : base;
        if (!add(key, x.end, own[0].at, x)) return null;
      }
      continue;
    }
    // 이어 적은 말은 하나로 본다: '미지급 전자 송장 건수', '법인카드 카드 사용액', '알림 중 카드 알림'
    let hit: Hit = x.hit; let end = x.end; let counts = counted(hit.key);
    for (let j = i + 1; j < spots.length; j += 1) {
      const b = spots[j].hit;
      if (!isMeasure(b)) continue;
      const gap = t.s.slice(end, spots[j].at);
      const two = keepNarrow(hit, b, gap) ?? (AMONG.test(gap) && (hit.key === b.key || (wholeOf(hit.key) && MEASURES[hit.key].base === MEASURES[b.key].base)) ? [b, hit] : /^[\s\u0001]*$/.test(gap) && MEASURES[hit.key].base === MEASURES[b.key].base && (hit.kind === 'loose' || b.kind === 'loose') ? (hit.kind === 'loose' && !narrows(hit.key) ? [b, hit] : [hit, b]) : null);
      if (!two) break;
      own.push(...spots.slice(i + 1, j));
      folded ||= two[0] === hit && narrows(hit.key);
      hit = two[0]; end = spots[j].end; counts ||= counted(b.key); i = j;
    }
    const word = COUNT.exec(t.s.slice(end)) ?? MONEY.exec(t.s.slice(end));
    if (word) { end += word[0].length; counts ||= COUNT.test(word[0]); }
    const key = counts ? countOf(hit.key) : hit.key;
    if (!add(key, end, Math.min(x.at, own[0]?.at ?? x.at))) return null;
  }
  // '주말 카드 사용액과 전체'
  const last = cols.at(-1);
  if (last && new RegExp(`^ ?${JOIN} (?:전체|총계|\\u0001+)(?:는|은|를|을)?(?= |$)`).test(t.s.slice(from)) && (groupAt >= from || ALL.test(t.s.slice(from).replace('총계', '전체'))) && !own.length) cols.push({ key: last.key, own: [], whole: true, at: t.s.length });
  if (cols.length < 2) return null;

  // 첫 값 앞의 조건은 뒤의 값에도 걸리는 말일 수 있다. 뒤의 값이 제 조건을 따로 말했거나 걸 수 없는 자료이면 첫 값의 것이다.
  // '접대비 주말 카드 사용액과 평일 카드 사용액'은 주말과 평일을 견주는 말이라 접대비는 둘 다에 걸린다
  const [first, ...others] = cols;
  const table = (c: Column): string => MEASURES[plainKey(c.key)].base;
  const takes = (x: Party, c: Column): boolean => !!x.codes || side(x, table(c), nameOf) !== null;
  const what = first.own.filter((x) => x.hit);
  const mine = first.own.filter((x) => !others.every((c) => c.own.some((y) => both(x, y))) && (x === first.noun || others.some((c) => c.own.some((y) => clash(x, y)) || !takes(x, c)
    || (c.whole && (!!x.hit || !what.length || groupAt >= 0)) || (!!x.hit && c.key === first.key && !c.own.some((y) => both(x, y)) && !first.own.some((z) => c.own.some((y) => clash(z, y)))))));
  // '전자 직원 수와 전자 카드 사용액'처럼 같은 말을 값마다 되풀이했으면 온 질문의 조건이다
  const repeated = others.some((c) => c.own.length > 0);
  for (const c of others) c.own = c.own.filter((x) => !cols.every((d) => d.own.some((y) => both(x, y))));
  first.own = mine;
  const used = cols.flatMap((c) => c.own);
  // 같은 값을 두 번 말했는데 무엇이 다른지 알 수 없으면 같은 숫자를 두 번 보이게 된다
  if (!used.length && others.some((c) => c.whole && cols.some((d) => d !== c && d.key === c.key))) return { keys: [], gap: false, used, stuck: MEASURES[plainKey(first.key)].label };
  if (!used.length && !folded && !repeated && !cols.some((c) => c.key.startsWith('count:'))) return null;

  const stuck: string[] = [];
  const keys = cols.map((c) => {
    const parts = c.own.map((x) => side(x, table(c), nameOf)).filter((s): s is string => !!s);
    if (parts.length < c.own.length || (parts.length && !additive(measureOf(c.key, table(c)))) || c.own.some((x, i) => c.own.some((y, j) => j > i && clash(x, y) && !(x.hit?.kind === 'cond' && y.hit?.kind === 'cond')))) stuck.push(MEASURES[plainKey(c.key)].label);
    // 다른 값에만 건 조건이 이 값에도 걸 수 있는 것이면 조건 없이 모두 더했다고 밝힌다
    const bare = !c.own.length && cols.some((d) => d !== c && d.own.some((x) => !!x.codes || !!x.name || table(d) === table(c)));
    return `${bare || (c.whole && !c.own.length) ? 'all:' : ''}${parts.join(':')}${parts.length ? ':' : ''}${c.key}`;
  });
  const gap = cols.length === 2 && first.key === others[0].key && first.own.length === 1 && others[0].own.length === 1 && clash(first.own[0], others[0].own[0]);
  return { keys, gap, used, ...(stuck.length ? { stuck: stuck[0] } : {}) };
}

/** 한 값에만 거는 조건을 측정값 앞에 붙일 모양으로 바꾼다. 그 자료에 걸 수 없으면 비운다 */
function side(x: Party, base: string, nameOf: (code: string) => string): string | null {
  let out: string | null = null;
  if (x.codes) out = x.codes.length === 1 ? sideOf('entity', x.codes[0], nameOf(x.codes[0])) : null;
  else if (x.name) { const d = x.name.dims.find((y) => BASES[base].dims[y.dim]); out = d && d.names.length === 1 ? sideOf(d.dim, d.names[0], d.names[0]) : null; } else if (x.hit?.kind === 'cond') {
    const v = AS_VALUE[x.hit.key];
    out = v && VALUES.some((w) => w.dim === v[0] && w.on[base]) ? sideOf(v[0], v[1], v[1]) : sideOf(`#${x.hit.key}`, '', BEFORE[x.hit.key] ?? condSay({ key: x.hit.key }));
  } else if (x.hit?.kind === 'value') {
    const v = x.hit.values.find((w) => w.on[base]);
    out = v ? sideOf(v.dim, v.value, v.dim === 'severity' ? `${x.hit.text.trim().split(' ')[0].replace(/등급.*$/, '')} 등급` : x.hit.text.trim().replace(/(에서|으로|인|의)$/, '')) : null;
  }
  return out && readSide(out, base) ? out : null;
}

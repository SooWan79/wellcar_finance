// 우리말 질문을 풀어 계획(Plan)으로 바꾸는 내장 해석기.
// 숫자, 기간, 이름, 지표, 뜻 사전의 낱말 순으로 알아들은 부분을 지워 가고, 남은 말이 있으면 답하지 않고 되묻는다.
import type { Db } from '../db/types.ts';
import type { EntityNode } from '../api/contract.ts';
import { INDICATOR } from '../detect/catalog.ts';
import { addDays, addMonths, diffDays, monthEnd, monthOf, monthStart, weekStart } from '../time.ts';
import { dateKo, josa, monthKo, won } from '../format.ts';
import { COUNTRIES, MONEY_NAME, BASES, CONDS, COND, DIMS, MEASURES, VALUES } from './semantic.ts';
import type { DimKey, ValueWord } from './semantic.ts';
import { DUE, EXCEPT, baseOf, condSay, contractState, measureOf, plainKey, standing } from './compile.ts';
import { PERSONAL, readOne } from './each.ts';
import type { One } from './each.ts';
import { spaceOut } from './spacing.ts';
import { MADE, readIdle, readMade, readNew, strayMade } from './made.ts';
import type { MadeKey } from './made.ts';
import { emptyPlan, isTime, rivalOf } from './plan.ts';
import type { CondUse, Limit, NameUse, PerUnit, Plan, ValueUse } from './plan.ts';
import { earlier, isPartial, monthPeriod, periodText, readPeriod, recentDays, recentMonths } from './period.ts';
import type { Period } from './period.ts';
import { readClock, readDays, readHours, readMoney, readPct, readScore, readTimes, readTop } from './numbers.ts';
import type { Range } from './numbers.ts';
import { RULE_WORDS, ruleBase } from './rules.ts';
import { Reading, endsWell, isVerb, leftovers, normalize, wordRegex } from './text.ts';
import { Names } from './names.ts';
import { AS_VALUE, AVERAGE, BEFORE, GAP, LEFT, WHEN, WHICH, eatThan, isAmong, sideOf } from './versus.ts';

export interface ParseEnv {
  mart: Db;
  today: string;
  /** 볼 수 있는 법인 가운데 화면에서 고른 범위 */
  codes: string[];
  /** 볼 수 있는 모든 법인 */
  entities: EntityNode[];
  /** 볼 수 없는 법인. 이름을 말하면 모르는 이름과 똑같이 답한다 */
  hidden: EntityNode[];
}
export type Parsed =
  | { type: 'plan'; plan: Plan; /** 이어 물은 것인지 */ followed: boolean }
  | { type: 'define'; key: string }
  | { type: 'unknown'; words: string[]; /** 알아들은 데까지 */ plan: Plan | null; reason?: string; /** 묻던 자료. 대신 권할 질문을 고를 때 쓴다 */ near?: string };

// ───── 낱말 목록 ─────
type Entry = { re: RegExp; kind: 'measure' | 'loose' | 'dim' | 'cond' | 'value'; key: string; value?: ValueWord };
const ALERT_BASES = new Set(['risk_alerts', 'risk_scores']);
const RANK: Record<Entry['kind'], number> = { measure: 0, cond: 1, value: 2, loose: 3, dim: 4 };
const ONE_SYLLABLE_TIME = new Set(['연', '해', '월', '달', '주', '일', '시간', '분기', '연도', '년도']);

let entries: Entry[] | null = null;
function dictionary(): Entry[] {
  if (entries) return entries;
  const out: Entry[] = [];
  for (const m of Object.values(MEASURES)) {
    for (const w of m.words) out.push({ re: wordRegex(w), kind: 'measure', key: m.key });
    for (const w of m.loose ?? []) out.push({ re: wordRegex(w), kind: 'loose', key: m.key });
  }
  for (const [key, d] of Object.entries(DIMS)) for (const w of d.words) if (!ONE_SYLLABLE_TIME.has(w)) out.push({ re: wordRegex(w), kind: 'dim', key });
  for (const c of CONDS) for (const w of c.words) out.push({ re: wordRegex(w), kind: 'cond', key: c.key });
  for (const v of VALUES) for (const w of v.words) out.push({ re: wordRegex(w), kind: 'value', key: v.dim, value: v });
  entries = out;
  return out;
}
/** '거래처별', '각 법인', '매월'처럼 나눠 보라는 말 */
let splits: { re: RegExp; key: DimKey }[] | null = null;
function splitters(): { re: RegExp; key: DimKey }[] {
  if (splits) return splits;
  splits = Object.entries(DIMS).flatMap(([key, d]) => {
    const w = `(?:${d.words.slice().sort((a, b) => b.length - a.length).join('|')})`;
    const time = d.time ? '|간(?= ?(?:추이|추세|흐름|그래프))' : '';
    return [{ re: wordRegex(`${w}(?:들)?(?: ?(?:별|마다|단위)(?:로|의|에|로는)?${time}${key === 'entity' ? '|간(?! ?(?:내부|거래|채권|채무|대여))|끼리' : ''}| ?기준(?:으로)?)`), key: key as DimKey }, { re: wordRegex(`(?:각|매) ?${w}(?:의|별)?`), key: key as DimKey }];
  });
  return splits;
}

interface Hit { kind: Entry['kind']; key: string; values: ValueWord[]; /** 같은 말이 기준의 이름이기도 할 때 */ dim?: string; at: number; end: number; text: string; /** 견줄 한쪽으로 써서 거르는 조건이 아닌 것 */ side?: true; /** 대상이 생긴 때 */ span?: Period }

/** 가장 긴 말부터 겹치지 않게 고른다 */
function readWords(t: Reading, use: (e: Entry) => boolean): Hit[] {
  const out: Hit[] = [];
  const dict = dictionary().filter(use);
  for (let pass = 0; pass < 4; pass += 1) {
    const found: { e: Entry; at: number; end: number }[] = [];
    for (const e of dict) {
      e.re.lastIndex = 0;
      for (let m = e.re.exec(t.s); m; m = e.re.exec(t.s)) {
        const len = m[0].trimEnd().length;
        if (!len) { e.re.lastIndex += 1; continue; }
        if (endsWell(t.s, m.index + len)) found.push({ e, at: m.index, end: m.index + len });
      }
    }
    if (!found.length) break;
    found.sort((a, b) => (b.end - b.at) - (a.end - a.at) || RANK[a.e.kind] - RANK[b.e.kind] || a.at - b.at);
    const taken: { at: number; end: number; hit: Hit }[] = [];
    for (const f of found) {
      const same = taken.find((x) => x.at === f.at && x.end === f.end);
      if (same) { if (f.e.kind === 'value' && f.e.value) same.hit.values.push(f.e.value); continue; }
      if (taken.some((x) => f.at < x.end && x.at < f.end)) continue;
      taken.push({ at: f.at, end: f.end, hit: { kind: f.e.kind, key: f.e.key, values: f.e.value ? [f.e.value] : [], at: f.at, end: f.end, text: t.s.slice(f.at, f.end) } });
    }
    // 같은 낱말이 기준이기도 값이기도 하면(계정, 담당자) 모두 남긴다
    for (const f of found) if (f.e.kind === 'dim') for (const x of taken) if (x.at === f.at && x.end === f.end && x.hit.kind === 'dim' && x.hit.key !== f.e.key && !x.hit.key.split(',').includes(f.e.key)) x.hit.key += `,${f.e.key}`;
    for (const f of found) if (f.e.kind === 'dim') { const x = taken.find((y) => y.hit.kind === 'loose' && y.at === f.at && y.end === f.end); if (x) x.hit.dim ??= f.e.key; }
    for (const x of taken) { t.eat(x.at, x.end); out.push(x.hit); }
  }
  return out.sort((a, b) => a.at - b.at);
}

// ───── 지표와 이어진 말 ─────
let ruleWords: { id: string; frags: RegExp[] }[] | null = null;
function readRule(t: Reading): { id: string; text: string } | null {
  ruleWords ??= Object.entries(RULE_WORDS).flatMap(([id, w]) => [...w.say, ...(w.say.length && !w.say.some((l) => l.includes('지표')) ? [[normalize(INDICATOR[id].name)]] : [])].map((line) => ({ id, frags: line.map((f) => new RegExp(f.replace(/\[[^\]]*\]| (?!\?)/g, (m) => (m === ' ' ? ' ?' : m)))) })));
  let best: { id: string; spans: [number, number][]; size: number } | null = null;
  for (const r of ruleWords) {
    const spans: [number, number][] = [];
    let rest = t.s;
    for (const f of r.frags) {
      const m = f.exec(rest);
      if (!m || !m[0].trim() || (m.index > 0 && /[가-힣a-z0-9]/.test(rest[m.index - 1]) && /[가-힣a-z0-9]/.test(m[0][0]))) { spans.length = 0; break; }
      spans.push([m.index, m.index + m[0].length]);
      rest = rest.slice(0, m.index) + '\u0001'.repeat(m[0].length) + rest.slice(m.index + m[0].length);
    }
    const size = spans.reduce((n, [a, b]) => n + b - a, 0);
    if (spans.length && (!best || size > best.size)) best = { id: r.id, spans, size };
  }
  if (!best) return null;
  const text = best.spans.map(([a, b]) => t.s.slice(a, b)).join(' ');
  for (const [a, b] of best.spans) t.eat(a, b);
  // 풀어 쓴 말로 알아들었으면 함께 적은 지표 이름의 나머지 낱말도 알아들은 것이다
  for (const w of normalize(INDICATOR[best.id].name).split(' ')) t.take(new RegExp(`(?<![가-힣a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![가-힣a-z0-9])`));
  return { id: best.id, text };
}
/** 말한 날수와 금액을 지표의 기준값에 넣는다 */
/** 정한 금액보다 적은 것까지 모두 보라는 말. '그룹 전체'나 '모든 법인'은 볼 범위를 말한 것이라 여기에 들지 않는다 */
const EVERY = /(?<![가-힣])(?<!(?:그룹|회사|법인|전사|기간|계열사) ?)(?:전체|모든|모두|전부|빠짐없이)(?! ?(?:법인|계열사|자회사|회사|그룹|기간|부서|직원|사람|거래처|고객|업체|나라|국가|사업장|창고|공장|합))/;
const FREE = /(?<![가-힣])(?:금액|액수)(?:에|과|와|은|는)? ?(?:상관 ?없이|관계 ?없이|무관하게|무관)(?:하게)?|(?<![가-힣])(?:소액|적은 ?금액)(?:까지|도)? ?(?:포함(?:해서|해|한|하여)?|모두|전부)/;
function ruleParams(id: string, days: number | null, money: Range | null, every: boolean): Record<string, number> {
  const out: Record<string, number> = {};
  const ps = INDICATOR[id].params;
  if (days != null && ps.some((p) => p.key === 'days')) out.days = days;
  if (money?.min != null && ps.some((p) => p.key === 'min_krw')) out.min_krw = money.min;
  else if (every && ps.some((p) => p.key === 'min_krw' && p.label === '최소 금액')) out.min_krw = 0;
  return out;
}

// ───── 빼라는 말 ─────
interface Span { at: number; end: number; /** 나란히 적으면 함께 빠지는 무리 */ group: string; not?: true }
const JOIN = '(?:와|과|랑|이랑|하고|및|그리고|나|이나|또는|혹은|거나|이거나)';
const DROP = '(?:빼고|빼놓고|빼면|뺀|제외(?:하고|하면|한|해서|시키고)?|말고|이외(?:의|에)?|외(?:의|에)?|아닌|아니고)(?:는|도)?';
const DENY = '(?:안|못) ?(?:한|된|받은)|(?:하지|되지|이지|지) ?(?:않은|않는|못 ?한)';
const AFTER = new RegExp(`^(?:인|한|된|의|으로|에|에서|에는)?(?: ?(?:쓴|사용한|사용된|결제한|결제된|긁은|나간|지급한|지급된|보낸|이체한|발주한|입력한|등록한|발생한|생긴|산|다녀온))? ?(?:사용|거래|건|것|거|분|알림|전표|업종|업체|부서|사람|직원)?(?:을|를|은|는|이|가|도|만|들)? ?(${DROP}|${DENY})(?![가-힣])`);
/** 알아들은 말 바로 뒤의 '빼고, 아닌, 안 한'을 읽어 그 말을 뒤집는다. '전자랑 건설 빼고'처럼 나란히 적은 것도 함께 뒤집는다 */
function readExcept(t: Reading, spans: Span[]): void {
  const order = [...spans].sort((a, b) => a.at - b.at);
  const eaten: [number, number][] = [];
  order.forEach((x, i) => {
    const m = AFTER.exec(t.s.slice(x.end));
    if (!m) return;
    x.not = true;
    for (let j = i - 1; j >= 0 && new RegExp(`^ ?${JOIN}? ?$`).test(t.s.slice(order[j].end, order[j + 1].at)) && order[j].group === x.group; j -= 1) order[j].not = true;
    eaten.push([x.end, x.end + m[0].length]);
  });
  for (const [a, b] of eaten) t.eat(a, b);
}

// ───── 법인 ─────
interface Alias { key: string; codes: string[]; say: string }
const COUNTRY_WORD: Record<string, string[]> = { US: ['미국', '아메리카'], CN: ['중국', '쑤저우'], DE: ['독일', '유럽'], VN: ['베트남'], ID: ['인도네시아', '인니'], IN: ['인도', '인디아'] };
function aliases(entities: EntityNode[]): Alias[] {
  const out = new Map<string, Alias>();
  const add = (say: string, code: string): void => { const key = say.toLowerCase(); const a = out.get(key) ?? { key, codes: [], say }; if (!a.codes.includes(code)) a.codes.push(code); out.set(key, a); };
  for (const e of entities) {
    add(e.entity_name, e.entity_code); add(e.short_name, e.entity_code); add(e.entity_code, e.entity_code);
    if (e.entity_type === 'HQ') { add('지주사', e.entity_code); add('지주회사', e.entity_code); add('본사', e.entity_code); }
    if (e.country !== 'KR') {
      add(e.country_name, e.entity_code);
      const parts = e.short_name.split(' ');
      if (parts.length > 1) add(parts.slice(1).join(' '), e.entity_code);
      for (const w of COUNTRY_WORD[e.country] ?? []) if (!Object.values(COUNTRY_WORD).some((l) => l.includes(e.short_name) && l !== COUNTRY_WORD[e.country])) add(w, e.entity_code);
    }
  }
  return [...out.values()].sort((a, b) => b.key.length - a.key.length);
}
const ENTITY_TAIL = '(?: ?(?:현지 ?)?(?:법인|공장|지사|계열사|회사|사업장|쪽|측)(?! ?(?:별|마다|단위)))?';
function readEntities(t: Reading, entities: EntityNode[]): { codes: string[]; without: string[]; /** 뺀 법인이 적힌 자리 */ dropped: number[]; family: boolean; spans: (Span & { codes: string[] })[] } {
  const spans: (Span & { codes: string[] })[] = [];
  let family = false;
  for (const a of aliases(entities)) {
    const re = new RegExp(`(?<![가-힣a-z0-9])${a.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, ' ?')}`, 'g');
    for (let m = re.exec(t.s); m; m = re.exec(t.s)) {
      const end = m.index + m[0].length;
      const tail = new RegExp(`^${ENTITY_TAIL}`).exec(t.s.slice(end))?.[0].length ?? 0;
      const stop = endsWell(t.s, end + tail) ? end + tail : endsWell(t.s, end) ? end : 0;
      // '건설 공사'는 법인이지만 '건설사'는 아니다. 공장 이름은 이름으로 찾는다
      if (!stop) continue;
      t.eat(m.index, stop);
      const codes = [...a.codes];
      spans.push({ at: m.index, end: stop, group: 'entity', codes });
      const fam = /^[\u0001 ]*(?:과|와|및)? ?(?:그 ?)?(?:하위|아래|산하|해외|자회사|계열)(?: ?(?:법인|회사|계열사|자회사))?(?:까지|들|를|을|의)*(?: ?(?:포함해서|포함한|포함해|포함|전체|모두|합쳐서|합쳐))?/.exec(t.s.slice(stop));
      if (fam && fam[0].replace(/[\u0001 ]/g, '')) {
        t.eat(stop, stop + fam[0].length);
        spans[spans.length - 1].end = stop + fam[0].length;
        family = true;
        const kids = entities.filter((e) => a.codes.some((c) => e.path.includes(c) && e.entity_code !== c));
        for (const e of kids) if (!codes.includes(e.entity_code)) codes.push(e.entity_code);
        if (/해외/.test(fam[0]) && !/포함|까지/.test(fam[0])) for (const c of a.codes) codes.splice(codes.indexOf(c), 1);
      }
    }
  }
  readExcept(t, spans);
  const pick = (not: boolean): string[] => entities.map((e) => e.entity_code).filter((c) => spans.some((s) => !!s.not === not && s.codes.includes(c)));
  const without = pick(true);
  return { codes: pick(false).filter((c) => !without.includes(c)), without, dropped: spans.filter((s) => s.not).map((s) => s.at), family, spans };
}

/** 차례가 있는 값. 직급은 낮은 것부터, 신용 등급은 나쁜 것부터 */
const LADDER: [DimKey, string[]][] = [['position', ['사원', '대리', '과장', '차장', '부장', '임원']], ['grade', ['d', 'c', 'b', 'a']], ['severity', ['참고', '주의', '경고', '위험']]];
/** '부장급 이상', '신용등급 C 이하', '경고 이상 알림'을 그 범위의 값들로 읽는다 */
function readLadder(t: Reading, alerts: boolean): Hit[] {
  for (const [dim, steps] of LADDER) {
    if (alerts !== (dim === 'severity')) continue;
    const one = dim === 'severity' ? `(${steps.join('|')})()(?: ?(?:등급|단계))?` : dim === 'grade' ? `(?:(?:신용|고객|여신) ?)?(?:등급(?:이|은)? ?(${steps.join('|')})|(${steps.join('|')}) ?등급)` : `(${steps.join('|')})급?()`;
    const m = t.take(new RegExp(`(?<![가-힣a-z0-9])${one}(?:이|보다)? ?(이상|이하|미만|초과|부터|위|아래)${alerts ? '(?! ?(?:거래|징후))(?: ?(?:등급|단계))?' : ''}(?:인|의)?(?= |$|\u0001|[가-힣])`));
    if (!m) continue;
    const at = steps.indexOf(m[1] || m[2]);
    const list = /이상|부터/.test(m[3]) ? steps.slice(at) : /이하/.test(m[3]) ? steps.slice(0, at + 1) : /미만|아래/.test(m[3]) ? steps.slice(0, at) : steps.slice(at + 1);
    return list.map((x) => ({ kind: 'value', key: dim, values: VALUES.filter((v) => v.dim === dim && v.value === (dim === 'grade' ? x.toUpperCase() : dim === 'severity' ? steps.indexOf(x) + 1 : x)), at: m.index, end: m.index + m[0].length, text: dim === 'position' && x === '사원' ? '사원급' : dim === 'severity' ? `${x} 등급` : x }));
  }
  return [];
}
/** '일본에서 쓴 카드', '베트남 출장'의 나라. 법인 이름과 같은 말이라 법인보다 먼저 읽는다 */
function readPlace(t: Reading, entities: EntityNode[], notes: string[], prev: Plan | null | undefined): Hit[] {
  const card = /카드|법카|결제|긁/.test(t.s);
  // 나라로 나눈 답에 이어 '베트남은?'이라고 하면 법인이 아니라 그 나라다
  const more = !!prev && !!BASES[prev.base]?.dims.country?.label && (prev.dims.includes('country') || prev.values.some((v) => v.dim === 'country'));
  const out: Hit[] = [];
  for (const [code, words] of Object.entries(COUNTRIES)) {
    // '독일 거래처', '미국에 있는 고객'은 그 나라의 법인이 아니라 거래 상대가 있는 나라다
    const w = new RegExp(`(?<![가-힣a-z0-9])(${words.join('|')})(?:에 ?있는|의|쪽)? ?(?=(거래처|협력사|공급사|업체|고객|매출처)(?! ?(?:별|마다|중|가운데|순|수(?![가-힣])|몇)))`).exec(t.s);
    if (w && !entities.some((e) => t.s.slice(0, w.index + w[1].length).replace(/ /g, '').endsWith(e.short_name.toLowerCase().replace(/ /g, '')))) {
      const dim: DimKey = /고객|매출처/.test(w[2]) ? 'customer_country' : 'vendor_country';
      t.eat(w.index, w.index + w[0].length);
      out.push({ kind: 'value', key: dim, values: VALUES.filter((v) => v.dim === dim && v.value === code), at: w.index, end: w.index + w[0].length, text: words[0] });
      const own = entities.find((e) => e.country === code && e.country !== 'KR');
      if (own) notes.push(`${words[0]}에 있는 ${josa(w[2], '으로', '로')} 보았습니다. 법인의 ${josa(w[2], '을', '를')} 보시려면 '${own.short_name} 법인 ${w[2]}별'처럼 물어봐 주세요.`);
      continue;
    }
    const m = new RegExp(`(?<![가-힣a-z0-9])(${words.join('|')})(?:${card ? '(?:에서|에 ?가서)(?:는|만|의)? ?(?:쓴|사용한|결제한|긁은)?|' : ''}(?:으로|로|에)? ?(?:간|다녀온|가는)?(?= ?출장)${more ? '|(?:만|은|는|도)?' : ''})(?![가-힣])`).exec(t.s);
    // '전자 베트남에서'는 나라가 아니라 법인이다
    if (!m || entities.some((e) => new RegExp(`[가-힣a-z] ?${m[1]}$`).test(e.short_name) && t.s.slice(0, m.index + m[1].length).replace(/ /g, '').endsWith(e.short_name.toLowerCase().replace(/ /g, '')))) continue;
    t.eat(m.index, m.index + m[0].length);
    out.push({ kind: 'value', key: 'country', values: VALUES.filter((v) => v.dim === 'country' && v.value === code), at: m.index, end: m.index + m[0].length, text: words[0] });
  }
  return out;
}
/** 비용 이름을 부르는 다른 말과 계정과목 이름의 첫머리 */
const COST: Record<string, string> = { 광고비: '광고선전비', 임대료: '임차료', 월세: '임차료', 수리비: '수선비', 운송비: '운반비', 물류비: '운반비', 수수료: '지급수수료', 이자: '이자비용' };
/** '접대비 계정 전표', '광고비'처럼 계정과목을 말한 것. 카드의 사용 목적과 겹치는 말은 전표나 계정이라고 했을 때만 계정으로 본다 */
function readAccount(t: Reading, env: ParseEnv, prev: Plan | null): { say: string; at: number; dims: { dim: NameUse['dim']; names: string[] }[] }[] {
  const all = env.mart.all<{ n: string; k: string | null }>('SELECT account_name AS n, account_type AS k FROM accounts');
  const find = (w: string, cost: boolean): string | undefined => all.find((x) => (!cost || x.k === '비용') && x.n === (COST[w] ?? w))?.n;
  for (const [re, cost] of [[/(?<![가-힣])([가-힣]{2,10}?) ?계정(?: ?과목)?(?:의|으로|에)?(?![가-힣])/g, false], [/(?<![가-힣])([가-힣]{2,10}?)(?: ?(?=전표))/g, true], [/(?<![가-힣])([가-힣]{2,10}(?:비|료|이자)|월세)(?=(?:로|은|는|을|를|의|가|이|도)?(?: |$))/g, true]] as [RegExp, boolean][]) {
    for (const m of t.s.matchAll(re)) {
      const name = find(m[1], cost);
      if (!name || (!/계정|전표/.test(t.s) && (/카드|법카|결제|긁/.test(t.s) || (prev?.base ?? '') === 'card_transactions' || /^(?:접대비|회의비|여비교통비)$/.test(name)))) continue;
      t.eat(m.index, m.index + m[0].length);
      return [{ say: m[1], at: m.index, dims: [{ dim: 'account', names: [name] }] }];
    }
  }
  return [];
}

/** 볼 수 없는 법인의 이름. 그대로 두면 이름의 일부가 같은 다른 거래처를 찾아 엉뚱한 답을 한다 */
function hiddenNames(t: Reading, hidden: EntityNode[]): string[] {
  const out: string[] = [];
  for (const a of aliases(hidden)) {
    if (/^(본사|지주사|지주회사)$/.test(a.key)) continue;
    const m = new RegExp(`(?<![가-힣a-z0-9])${a.key.replace(/ /g, ' ?')}`).exec(t.s);
    if (!m || !endsWell(t.s, m.index + m[0].length)) continue;
    t.take(new RegExp(`(?<![가-힣a-z0-9])${a.key.replace(/ /g, ' ?')}${ENTITY_TAIL}`));
    out.push(m[0]);
  }
  return out;
}

/** 앞말의 뜻을 뒤집는 말. 무엇을 뒤집는지 읽지 못했으면 답하지 않는다 */
const DENIAL = /^(?:안|못)(?:$|한|된|했|됐|하|되|받|낸|쓴|간|온)|^않|^지않|^(?:빼|뺀|제외|말고|아니|아닌|이외|포함|또는|혹은|아니면)|^외(?:에|의)?$/;
/** 이름만 말했을 때 볼 자료 */
const NAME_BASE: Record<NameUse['dim'], string> = { vendor: 'purchase', customer: 'sales', emp: 'card', merchant: 'card', item: 'order_amount', dept: 'card', project: 'unbilled', site: 'incident_count', warehouse: 'stock', indicator: 'alert_count', account: 'log_count', city: 'card' };
/** 조건을 걸 수 없을 때 대신 볼 수 있는 가까운 자료 */
const NEAR: Record<string, string> = { sales: 'so_amount', purchase: 'order_amount', sales_count: 'so_count', invoice_count: 'order_count', order_amount: 'purchase', order_count: 'invoice_count' };
const MASTER: Partial<Record<DimKey, string>> = { vendor: 'vendors', customer: 'customers', emp: 'employees', project: 'project_monthly', account: 'user_accounts' };
/** '10곳', '5명'이 무엇을 세는 말인지. 표마다 앞에 있는 것부터 */
const UNIT_DIMS: Record<string, DimKey[]> = { 곳: ['vendor', 'customer', 'merchant', 'site', 'warehouse', 'project', 'entity'], 명: ['emp', 'assignee', 'approver'], 사람: ['emp', 'assignee', 'approver'], 개: ['item', 'indicator', 'category'], 군데: ['vendor', 'customer', 'merchant', 'site', 'entity'] };
const GROUP_NOUN = /^[\s\u0001]*(?:인 |의 |되는 |하는 )?(?:법인|회사|거래처|협력사|업체|고객|직원|사람|부서|팀|가맹점|품목|제품|곳|계정|지표|계열사|업종|창고|담당자|승인자|라인|사업장|공장|요일|시간대|분기|달|월|(?:해|날|주)(?=[은는이가을를도 ]|$))(?![가-힣]*(?: ?계좌))/;
const WORST = '(?:가장|제일|최고로?|젤|매우|특히|유독)';
/** 거래 한 건을 가리키는 '가장 큰 지급'. '지급 가장 많이 한 사람'은 사람마다 더한 값을 묻는 말이라 여기에 들지 않는다 */
const BIGGEST = /(?:가장|제일|젤) ?(?:큰|비싼) ?(?:금액의? ?)?(?:거래처 (?=지급|송금|이체|발주|결제))?(?:(?!거래처|업체|공급사|고객|부서|팀|품목|가맹점|업종|직원|사람|담당)[가-힣A-Za-z]{2,10} ){0,2}?(?:법인 ?)?(?:카드 ?)?(?:지급|발주|구매|송금|이체|출금|결제|사용(?!자)|(?:수기 ?)?전표|(?:재고 ?)?조정|계약|주문|수주|식사|(?:이상 ?)?거래(?!처)|알림|건(?![가-힣]*설)|카드(?![가-힣]))/;
const BIG = '(?:높은|많은|큰|비싼|긴|많이|크게|높게|높았|많았|컸|높아|많아|커|위험한|심한|잦은|자주|최다|최대|최고|오래)';
const SMALL = '(?:낮은|적은|작은|짧은|적게|낮게|낮았|적었|작았|낮아|적어|최저|최소|(?<!비)싼)';

/** '판매가 많은 고객'처럼 견줄 대상의 이름으로 끝나는 물음 */
const ASKS_GROUP = new RegExp(`(?:${BIG}|${SMALL}) ?(?:법인|회사|거래처|업체|고객사?|매출처|직원|사람|부서|팀|가맹점|품목|제품|창고|업종|계정)(?:들)?(?:은|는|이|가|을|를)?(?: ?(?:누구|어디|보여|알려|뽑아|찾아|조회)[가-힣 ]*)?$`);

export function parse(question: string, env: ParseEnv, prev: Plan | null = null): Parsed {
  const first = read(question, env, prev);
  // 뜻을 알고 거절한 것은 다시 읽지 않는다
  if (first.type !== 'unknown' || first.reason) return first;
  const apart = spaceOut(normalize(question), env.entities);
  const again = apart ? read(apart, env, prev) : first;
  if (again.type === 'unknown') return again.reason ? again : first;
  if (again.type === 'plan') again.plan.notes.push(`'${apart}'${josa(apart as string, '으로', '로').slice((apart as string).length)} 띄어 읽었습니다.`);
  return again;
}
function read(question: string, env: ParseEnv, prev: Plan | null): Parsed {
  const text = normalize(question);
  const t = new Reading(text);
  const plan = emptyPlan();
  /** '아니 심야만'처럼 앞에 한 말을 고쳐 말하는지. 앞 질문의 조건에 더하지 않고 바꾼다 */
  const redo = /^\s*(?:아니(?:요|야|아니)?|아뇨|그게 ?아니(?:라|고)|그거 ?말고)[,.\s]/.test(question);
  // 알림을 보고 나서 '그중 구매만'이라고 하면 구매 자료가 아니라 구매 업무의 알림을 말한다
  const narrowing = !!prev && ALERT_BASES.has(prev.base) && /^(?:그 ?중|이 ?중|거기|여기)|만(?: ?(?:보여|알려|골라|추려|뽑아|봐|줘)[가-힣 ]*)?$/.test(text) && !/금액|액(?= |$)|내역|건수|얼마/.test(text);
  const alerts = narrowing || /알림|이상 ?거래|이상 ?징후|위험도|위험 ?점수|위험한|리스크|오탐|정탐|예외 ?승인|미해결|종결/.test(text) && !/^(?!.*알림).*(사고|클레임)/.test(text) && !/리스크 ?pool/.test(text);

  // ───── 언제 생긴 대상인지 ─────
  let made = readMade(t, env.today, (k) => !!prev && prev.base !== MADE[k].master && !!COND[k].on[prev.base]);
  const stray = strayMade(t.s);
  /** '올해 거래가 없는 거래처', '휴면 고객' */
  const idle = readIdle(t, env.today, (k) => prev?.base === COND[k].implies);

  // ───── 뜻을 묻는 말 ─────
  const asksMeaning = /^[가-힣a-z ]{2,14}(이|가|은|는|란|이란) ?(뭐|무엇|뭔)[가-힣]{0,4}$/.test(text) && !new RegExp(`${BIG}|${SMALL}|상위`).test(text) || /(뜻|의미|정의|개념)[가-힣]{0,3}( |$)|(이|)란 ?(뭐|무엇|무슨)|무슨 ?(말|뜻)|어떻게 ?(계산|구)/.test(text);

  // ───── 견줄 기간 ─────
  let compare: Plan['compare'];
  let compareUnit: Period['unit'] | null = null;
  /** '적자 난 법인', '흑자인 달' */
  const lossWord = t.take(/(?<![가-힣])(적자|흑자)(?:가|를|인|난|본|낸|로|는)?(?: ?(?:발생한|난|본|낸|보는|나는|기록한))?/)?.[1] as '적자' | '흑자' | undefined;
  const cmp = t.take(/(전월|지난 ?달|저번 ?달|전달|전 ?분기|지난 ?분기|직전 ?(?:달|분기)?|전기|전주|지난 ?주|전일)(?:과|와|이랑|랑|하고)? ?(?:대비|비교해서?|비교하면|비교|비해서?|에 ?비해|보다)(?:로)?/);
  if (cmp) { compare = 'prev'; compareUnit = /분기/.test(cmp[1]) ? 'quarter' : /주/.test(cmp[1]) ? 'week' : /일/.test(cmp[1]) ? 'day' : 'month'; }
  const yoy = !cmp ? t.take(/((?<!재)(?:전년|작년)|지난 ?해)(?:(?:과|와|이랑|랑|하고)(?= ?(?:대비|비교|비해|비하)))? ?(?:(동기|동월|같은 ?(?:기간|달|월|분기)|이 ?(?:맘때|때쯤?|무렵|시기)쯤?)(?:과|와|이랑|랑|에)?)? ?(?:대비|비교해서?|비교하면|비교|비해서?|에 ?비해|보다)(?:는|도)?(?:로)?|(?:yoy)/) : null;
  if (yoy) { compare = 'yoy'; compareUnit = /동월|달|월|이 ?(?:맘때|때|무렵|시기)/.test(yoy[2] ?? '') ? 'month' : 'year'; }
  let delta: Plan['sort'];
  const grew = '(?<![가-힣])(?:증가|급증|늘어|늘었|늘은|늘고|늘(?= )|불어|불었|올라|올랐|오른|상승|뛰었|뛴|커진|커졌|많아진|많아졌)';
  const fell = '(?<![가-힣])(?:감소|급감|줄어|줄었|줄은|줄고|떨어|내려간|내려갔|내린|하락|작아진|작아졌|적어진|적어졌)';
  // '로그인 실패 급증'처럼 지표 이름에 든 말은 견주라는 뜻이 아니다
  const inName = Object.values(INDICATOR).some((i) => /급[증등감변]/.test(i.name) && text.includes(normalize(i.name)));
  // 증가율은 늘어난 금액이 아니라 앞 기간에 견준 비율로 줄을 세운다. 성장률은 따로 말하지 않으면 작년과 견준다
  const rated = t.take(/(?<![가-힣])(증가|감소|증감|성장|신장|상승|하락) ?(?:률|율)(?:이|은|는|을|의)?(?:(?: ?(?:가장|제일))? ?(높|크|큰|많|낮|작|적)[가-힣]{0,2}(?: ?순(?:서)?(?:대로|으로)?)?)?(?= |$)/);
  const rate = rated !== null;
  if (rated) {
    const down = /감소|하락/.test(rated[1]) !== /낮|작|적/.test(rated[2] ?? '');
    delta = down ? 'delta_down' : 'delta_up';
    if (!compare) { compare = /성장|신장/.test(rated[1]) ? 'yoy' : 'prev'; compareUnit = /성장|신장/.test(rated[1]) ? 'year' : null; }
  }
  const swing = !rate && t.take(/(?<![가-힣])증감(?:액|폭|분)?(?:은|는|이|을)?(?= |$)/) !== null;
  if (swing && !compare) { compare = 'prev'; compareUnit = null; }
  if (!rate && (cmp || yoy || !inName && new RegExp(`${grew}[가-힣]*|${fell}[가-힣]*`).test(text))) {
    const up = t.take(new RegExp(`(?:가장 ?|제일 ?)?(?:많이 ?|크게 ?)?${grew}(?!인)[가-힣]{0,3}(?: ?순(?:서)?(?:대로|으로)?)?`));
    const down = up ? null : t.take(new RegExp(`(?:가장 ?|제일 ?)?(?:많이 ?|크게 ?)?${fell}[가-힣]{0,3}(?: ?순(?:서)?(?:대로|으로)?)?`));
    if (up) delta = 'delta_up'; else if (down) delta = 'delta_down';
    if (delta && !compare) { compare = 'prev'; compareUnit = null; }
  }

  // ───── 기간으로 나눈 평균 ─────
  // '지난 분기 평균'의 분기는 기간이고 '분기 평균'의 분기는 나누는 단위다
  let per: PerUnit | null = null;
  const perWord = t.take(/(?<![가-힣0-9])(?<!(?:이번|지난|저번|전|올|최근|직전|\d) ?)(하루|일일|일|일주일|주간?|월간?|한 ?달|분기|연간?|한 ?해)(?:에|당)? ?평균(?:적으로|적인|으로|은|이)?/);
  if (perWord) per = perUnit(perWord[1]);

  // '한 달에 200만 원 넘게 쓴 직원'의 한 달은 보는 기간이 아니라 값을 모으는 단위다
  const lapWord = t.take(LAP);
  /** '하루에 가장 많이 쓴 직원'. 기준 없이 큰 것부터 보여 준다 */
  const lapTop = lapWord !== null && !/\d/.test(t.s.slice(lapWord.index + lapWord[0].length).split(/(?:가장|제일) ?(?:많|큰|크)/)[0]) && /(?:가장|제일) ?(?:많|큰|크)/.test(t.s.slice(lapWord.index + lapWord[0].length));
  const lapSay = lapWord ? (lapWord[1] ?? lapWord[2] ?? '한 달') : '';
  let lap: PerUnit | null = lapWord ? lapUnit(lapSay) : null;

  // '전자 매출이 케미칼 매출의 2배야?'는 둘을 견주고 몇 배인지 적으라는 말이다
  const fold = t.take(/(?:의 ?)?(?<![가-힣0-9])(?:몇|두|세|네|다섯|\d+(?:\.\d+)?) ?배(?:나|쯤|정도|가량|는|가)?(?: ?(?:야|이야|인가요?|인지|돼|되나요?|넘어|넘나요?|커|큰가요?|많아|많은가요?|높아|입니까))?(?= |$)/) !== null;
  if (fold) plan.times = true;

  // ───── 기간과 숫자 ─────
  /** 뜻을 읽었지만 이 자료로는 지킬 수 없어 답하면 안 되는 말 */
  const refused: string[] = [];
  let reason: string | undefined;
  const back = readBack(t, prev, env.today);
  if (back.word && !back.period) refused.push(back.word);
  // '이번 달에 끝나는 계약'의 이번 달은 시작한 달이 아니라 끝나는 달이다
  const past = /(?:끝난|만료된|만료 ?계약|종료된|지난|넘은|넘긴) ?(?:계약|송장|채권|점검|알림)/.test(text);
  const byDue = !/매출 ?(?:로|을|를)? ?잡|발행|올린/.test(text) && /끝나는|끝날|끝난 ?계약|만료|만기|종료(?:되는|될|된| ?예정)|(?:기일|기한)(?:이|인|일이)? ?(?:돌아|다가|도래|되는|임박|가까|얼마|이번|다음|오늘|내일|올해|내년|\d)|(?:기일|기한)인|(?:지급|납부|회수|수금|점검|처리)(?:할|해야)|(?:지난 ?주|지난 ?달|이번 ?주|이번 ?달|어제|오늘|올해|작년|\d ?월)(?:에|의|중에?)? ?(?:지급 ?|회수 ?|처리 ?)?(?:기한|기일)(?:이|을)? ?(?:지난|넘은|넘긴|넘어간)|(?:지급|회수|수금|점검) ?예정|(?:줘|내|갚아|받아|마쳐|끝내|답해)야 ?(?:할|하는)|갚을 ?(?:돈|금액)|받을 ?(?:돈|금액)/.test(text);
  const ahead = (byDue || !!prev?.due) && !past;
  /** '작년 같은 달'. 앞에 말한 때가 있으면 그때의 한 해 전이다 */
  if (prev) t.take(/(?<![가-힣])(?<!(?:작년|전년|지난 ?해) ?(?:의 ?)?)(?:같은|동일한|그) ?(?:기간|때|시기)(?:에는|에|의|엔|은|는)?(?= |$)/);
  const last = back.period ? null : t.take(/(?<![가-힣])(?:(?:작년|전년|지난 ?해) ?(?:의 ?)?(?:같은|동일한?) ?(달|월|기간|분기|반기|주|때|시기)|전년 ?동(월|기))(?:과|와|이랑|랑|에|은|는|엔|의|도)*(?= |$)/);
  const undated = t.s;
  let feast = back.period ? null : readFeast(t, env);
  /** 그해의 같은 명절 */
  const feastIn = (name: string, year: number) => readFeast(new Reading(`${year}년 ${name}`), env);
  // '추석 카드 사용액' 뒤의 '작년에는?'은 작년 추석을 묻는 말이다
  const was = !feast && prev && !prev.assumed ? prev.period : null;
  const nextYear = was?.feast ? /^(?:그럼 ?|그러면 ?)?(재작년|작년|전년|지난 ?해|올해|금년)(?: ?(?:같은 ?(?:때|시기|기간|명절)|이맘때))?(?:에는|에|은|는|엔|의|도)*(?: ?(?:어때|어땠[가-힣]*|얼마[가-힣]*))?$/.exec(text)?.[1] : undefined;
  if (was?.feast && (nextYear || last)) { t.s = nextYear ? '' : t.s; feast = feastIn(was.feast, +env.today.slice(0, 4) - (/재작년/.test(nextYear ?? '') ? 2 : /올해|금년/.test(nextYear ?? '') ? 0 : 1)); }
  if (feast && 'why' in feast) { reason = feast.why; refused.push(feast.word); }
  plan.period = back.period ?? (feast && 'period' in feast ? feast.period : null) ?? readPeriod(t, env.today, ahead);
  if (last && !was?.feast) {
    const unit = last[1] ?? (last[2] === '월' ? '달' : '기간');
    const from = plan.period ?? (prev && !prev.assumed ? prev.period : null);
    const kind = ({ 달: 'month', 월: 'month', 분기: 'quarter', 반기: 'half', 주: 'week' } as Record<string, string>)[unit];
    if (plan.period) { compare ??= 'yoy'; }
    else if (from && (!kind || kind === from.unit)) {
      const e = earlier(from, 'yoy');
      // 끝난 때를 온전히 본다. 아직 끝나지 않은 달도 작년 것은 다 지났다. '같은 기간'만 지난 날수를 맞춘다
      plan.period = kind === 'month' ? monthPeriod(monthOf(e.from), env.today) : { ...e, end: unit === '기간' ? e.to : e.end, to: unit === '기간' ? e.to : e.end, unit: kind && e.unit !== 'week' ? e.unit : 'range', say: from.unit === 'quarter' && unit !== '기간' ? `${e.from.slice(0, 4)}년 ${Math.ceil(+e.from.slice(5, 7) / 3)}분기` : `${dateKo(e.from)}부터 ${dateKo(unit === '기간' ? e.to : e.end, e.from)}까지` };
    } else if (!from && (kind === 'month' || /때|시기/.test(unit))) plan.period = monthPeriod(addMonths(monthOf(env.today), -12), env.today, '작년 이맘때');
    else { const said = last[0].trim().replace(/(?:과|와|이랑|랑|에|은|는|엔|의|도)+$/, ''); reason ??= `'${said}'${josa(said, '이', '가').slice(said.length)} 언제인지 알지 못했습니다. '2025년 11월 매출'처럼 때를 직접 적어 주세요.`; refused.push(said); }
  }
  // 명절은 해마다 날짜가 달라 작년 같은 날짜가 아니라 작년의 그 명절과 견준다
  const held = plan.period ?? (compare === 'yoy' && prev && !prev.assumed ? prev.period : null);
  // '작년 추석과 올해 추석', '추석과 설 연휴'처럼 명절 둘을 나란히 적은 것
  const twin = feast && 'period' in feast ? readFeast(t, env) : null;
  if (held?.feast && (compare === 'yoy' || twin)) {
    const past = twin ?? feastIn(held.feast, +held.from.slice(0, 4) - 1);
    if (past && 'period' in past && past.period.from !== held.from) {
      const [b, a] = [held, past.period].sort((x, y) => (x.from < y.from ? -1 : 1));
      plan.period = a; plan.against = b; compare = 'with';
      const [n, m] = [a, b].map((x) => diffDays(x.from, x.end) + 1);
      if (n !== m) plan.notes.push(`쉬는 날이 이어진 기간은 ${n}일과 ${m}일로 길이가 다릅니다.`);
    } else { if (past && 'why' in past) reason ??= past.why; refused.push(held.say); }
  }
  /** 기간을 적은 말이 끝난 자리들. 뒤에 붙은 '보다'를 볼 때 쓴다 */
  const dateEnds = [lastChange(undated, t.s)];
  // 날짜를 읽었는데 기간이 되지 않으면(끝이 처음보다 앞서면) 그 말을 알린다. 모른 체하면 최근 12개월로 답하게 된다
  if (!plan.period && t.s !== undated) refused.push([...undated].filter((c, i) => c !== t.s[i]).join('').trim());
  const only = t.s;
  const lead = plan.period;
  const second = lead ? readPeriod(t, env.today, ahead) : null;
  if (plan.period && second) {
    dateEnds.push(lastChange(only, t.s));
    const [a, b] = plan.period.from > second.from ? [plan.period, second] : [second, plan.period];
    if (earlier(a, 'prev').from === b.from && a.unit === b.unit) { plan.period = a; compare = 'prev'; }
    else if (earlier(a, 'yoy').from === b.from && a.unit === b.unit) { plan.period = a; compare = 'yoy'; }
    // '3월과 5월'처럼 떨어진 두 때는 그 둘만 견준다. 아직 끝나지 않은 때와 견주면 앞의 것도 같은 날수만 본다
    else if (a.unit === b.unit && a.unit !== 'range' && a.from !== b.from) { const cut = addDays(b.from, diffDays(a.from, a.to)); plan.period = a; compare = 'with'; plan.against = isPartial(a) && cut < b.end ? { ...b, to: cut } : b; }
    // '이번 달 매출을 작년과 비교'의 작년은 작년 한 해가 아니라 작년 같은 때다
    else if (/비교|대비|견주|견줘|차이|vs/.test(text) && a.unit !== b.unit) {
      if (b.unit === 'year' && a.unit !== 'range' && +a.from.slice(0, 4) - 1 === +b.from.slice(0, 4)) { plan.period = a; compare = 'yoy'; }
      else { reason ??= `길이가 다른 두 때(${b.say}, ${a.say})는 견주지 못합니다. '이번 달과 작년 12월 매출 비교'처럼 같은 길이로 적어 주세요.`; refused.push(b.say); }
    }
    else { plan.period = { from: b.from, to: a.to, end: a.end, unit: 'range', say: `${b.say}부터 ${a.say}까지` }; if (!plan.dims.length && a.unit === b.unit && a.unit !== 'range') plan.dims.push(a.unit === 'half' ? 'quarter' : a.unit); plan.notes.push('두 기간 사이도 함께 보았습니다.'); }
  }
  // '8월, 9월, 10월 매출'처럼 이어진 때를 셋 넘게 적은 것. 띄엄띄엄 적은 셋은 한꺼번에 견주지 못한다
  if (lead && second) {
    const third = readPeriod(t, env.today, ahead);
    if (third) {
      const all = [lead, second, third];
      for (let more = readPeriod(t, env.today, ahead); more; more = readPeriod(t, env.today, ahead)) all.push(more);
      const list = [...new Map(all.map((x) => [x.from, x])).values()].sort((a, b) => (a.from < b.from ? -1 : 1));
      const same = list.every((x) => x.unit === list[0].unit && x.unit !== 'range');
      if (same && list.every((x, i) => !i || addDays(list[i - 1].end, 1) === x.from)) {
        const [a, b] = [list[0], list[list.length - 1]];
        plan.period = { from: a.from, to: b.to, end: b.end, unit: 'range', say: `${a.unit === 'week' ? dateKo(a.from) : a.say}부터 ${a.unit === 'week' ? dateKo(b.to, a.from) : b.say}까지` };
        plan.dims = [a.unit === 'half' ? 'quarter' : a.unit as DimKey];
        plan.notes = plan.notes.filter((x) => x !== '두 기간 사이도 함께 보았습니다.');
      } else { reason ??= "떨어져 있는 때를 셋 넘게 한꺼번에 견주지는 못합니다. '8월부터 10월까지 월별 매출'처럼 이어서 적거나 두 때씩 나누어 물어봐 주세요."; refused.push(third.say); }
      compare = undefined;
      plan.against = undefined;
    }
  }
  if (plan.period && plan.period.from > env.today && !ahead) { reason ??= `${josa(periodText({ ...plan.period, to: plan.period.end }, env.today), '은', '는')} 아직 오지 않은 때라 볼 자료가 없습니다. 지난 때로 바꾸어 물어봐 주세요.`; refused.push(plan.period.say); }
  // 누적은 그해 처음부터 더한 값으로 본다. 달마다 쌓아 올린 값은 만들지 않는다
  const running = t.take(/(?<![가-힣])(?:누적(?:된|으로|해서|해)?|누계(?:로)?)(?:의|은|는)?(?= |$|(?=매출|매입|지급|카드|발주|수주))/) !== null;
  if (running && !plan.period && !prev?.period) { plan.period = readPeriod(new Reading('올해'), env.today); plan.notes.push('누적은 올해 1월 1일부터 오늘까지 더한 값으로 보았습니다.'); }
  const rest = /(?<![가-힣])(?:그 ?)?나머지(?: ?(?:전부|모두|다))?(?:의|은|는|도|만|를|을)?(?= |$)/.exec(t.s);
  if (rest) {
    t.eat(rest.index, rest.index + rest[0].length);
    if (!/(?:빼|뺀|말고|제외|아닌|외에?)/.test(t.s.slice(0, rest.index))) { reason ??= "무엇을 뺀 나머지인지 알지 못했습니다. '전자 빼고 법인별 매출'처럼 뺄 것을 적어 주세요."; refused.push('나머지'); }
  }
  const free = t.take(FREE) !== null;
  // 발주번호가 비었다는 말은 금액을 따지지 않는다
  const every = free || EVERY.test(text) || /(?:발주|po) ?번호(?:가|이)? ?(?:없|안 ?적|빈|비어|누락)/.test(text);
  const pct = readPct(t);
  const cash = readMoney(t);
  const bareSum = cash ? null : /(?<![0-9.])\d+ ?천(?= ?(?:이상|넘|초과|이하|미만))/.exec(t.s)?.[0];
  if (bareSum) { reason ??= `'${bareSum}'이 ${bareSum} 원인지 ${bareSum}만 원인지 알지 못했습니다. '${bareSum}만 원 이상'처럼 단위까지 적어 주세요.`; refused.push(bareSum); }
  const cashAhead = cash ? t.s.slice(cash.at) : '';
  const pctAhead = pct ? t.s.slice(pct.at) : '';
  const hours = readHours(t);
  const hoursAhead = hours ? t.s.slice(hours.at) : '';
  const score = readScore(t);

  // ───── 지표와 이어진 말 ─────
  const names = new Names(env.mart, env.codes, env.entities);
  const clock = readClock(t) ?? (/카드|결제|법카|지급|이체|전표|접속|로그인|사고|입력/.test(t.s) ? halfDay(t) : null);
  // '7시 이후'는 아침인지 저녁인지 알 수 없다
  const vague = clock ? null : /(?<!\d)\d{1,2}시(?!간)/.exec(t.s);
  if (vague) { reason = `${josa(`'${vague[0]}'`, '이', '가')} 오전인지 밤인지, 언제부터 언제까지인지 알지 못했습니다. '밤 9시 이후'나 '오전 9시부터 11시까지'처럼 적어 주세요.`; refused.push(vague[0]); }
  const placed = alerts ? readLadder(t, true) : [...readLadder(t, false), ...readPlace(t, env.entities, plan.notes, prev)];
  const where = readEntities(t, env.entities);
  plan.entities = where.codes;
  if (where.without.length) plan.without = where.without;
  const barred = hiddenNames(t, env.hidden);
  const indicatorNamed = alerts ? null : readRule(t);
  let ruleDays: number | null = null;
  let rule: string | null = null;
  if (indicatorNamed) {
    rule = indicatorNamed.id;
    const d = readDays(new Reading(indicatorNamed.text)) ?? readDays(t);
    ruleDays = d?.n ?? null;
  }
  let days = readDays(t);
  // 날수를 뺀 글자에서 다시 찾는다: '계좌를 바꾼 지 30일 안에 지급한 건'
  if (!rule && days && !alerts) {
    const again = new Reading(t.s);
    const hit = readRule(again);
    if (hit) { rule = hit.id; ruleDays = days.n; days = null; t.s = again.s; }
  }
  if (!rule && !made && plan.period && !second) made = readNew(t, plan.period);
  const bare = lap && !cash ? /(\d+) ?(?:번|회|건|차례)(?:씩|이나)?(?= |$)/ : null;
  const times: { r: Range; at: number } | null = readTimes(t) ?? ((m) => (m ? { r: { min: Number(m[1]) }, at: m.index + m[0].length } : null))(bare && t.take(bare));
  // 한 번 이상은 때마다 빠짐없이 있었는지를 묻는 말로도 읽힌다
  if (lap && times?.r.min === 1 && !times.r.minStrict) { reason ??= `'${lapSay}에 1번 이상'은 때마다 빠짐없이 있었는지를 묻는 말로도 읽혀 답을 정하지 못했습니다. '${lapSay}에 2번 이상'처럼 적거나 '월별 건수'로 물어봐 주세요.`; refused.push(`${lapSay}에 1번 이상`); }
  // 쓰지 않은 달은 자료에 없으므로 '한 달에 100만 원 미만'은 셀 수 없다
  if (lap && [cash, times].some((x) => x && x.r.min == null)) { reason ??= `기준에 못 미치는 때를 세려면 아무 거래도 없던 때까지 알아야 하는데 그런 때는 자료에 남지 않습니다. '이상'이나 '넘는'으로 물어봐 주세요.`; refused.push(lapSay); }
  if (lap && !cash && !times && !hours && !lapTop) { reason ??= `${josa(`'${lapSay}'`, '이', '가').replace(/'(이|가)$/, `'${josa(lapSay, '이', '가').slice(lapSay.length)}`)} 얼마를 넘어야 하는지 알지 못했습니다. '${lapSay}에 100만 원 이상 쓴 직원'처럼 기준을 함께 적어 주세요.`; refused.push(lapSay); }
  const timesAhead = times ? t.s.slice(times.at) : '';
  const top = readTop(t);
  if (top) { if (top.pct) plan.topPct = top.pct; else plan.top = top.n; if (top.asc) plan.sort = 'asc'; }

  // ───── 이름 ─────
  const accounts = alerts || rule ? [] : readAccount(t, env, prev);
  // 통신비, 소모품비는 카드의 사용 목적에도 있다. 전표로 보고 카드로 보는 법을 알린다
  const both = accounts[0] && !/계정|전표|비용/.test(text) ? accounts[0].dims[0].names[0] : null;
  if (both && VALUES.some((v) => v.dim === 'purpose' && v.value === both)) plan.notes.push(`${josa(both, '은', '는')} 전표에 적힌 금액으로 보았습니다. 카드로 쓴 것만 보려면 '${both} 카드 사용액'이라고 물어봐 주세요.`);
  /** 카드나 출장을 묻는지. 도시와 가맹점의 두 글자 이름은 이때만 찾는다 */
  const cards = /카드|법카|결제|가맹점|출장|긁|접대비|회의비|식대|식비/.test(text) || ['card_transactions', 'business_trips'].includes(prev?.base ?? '');
  const named = [...accounts, ...names.take(t, alerts, cards)];

  // ───── 본사, 국내, 해외 ─────
  if (t.take(/(?:그룹|전사|전 ?법인|모든 ?법인|전체 ?법인|모든 ?계열사|전 ?계열사)(?: ?전체)?(?:의|에서)?(?![가-힣])/)) plan.entities = [];
  const flip = t.take(new RegExp(`(해외|국내) ?(?:법인|자회사|지사|계열사|회사)(?:들)?(?:만|은|는|을|를|이|가)? ?${DROP}(?![가-힣])`));
  /** 카드와 출장에서 국내와 해외는 법인이 아니라 쓴 곳과 간 곳이다 */
  const away = /카드|법카|결제|출장|긁/.test(text) || ['card_transactions', 'business_trips'].includes(prev?.base ?? '');
  // '해외 빼고 카드 사용액'은 국내에서 쓴 것만 본다
  const less = flip || !away ? null : t.take(new RegExp(`(?<![가-힣])(해외|국내) ?${DROP}(?![가-힣])`));
  if (less) placed.push({ kind: 'cond', key: less[1] === '해외' ? 'domestic' : 'abroad', values: [], at: t.s.length, end: t.s.length, text: less[1] === '해외' ? '국내' : '해외' });
  const side = flip || less ? null : t.take(/(?<![가-힣])(국내|해외)(?:만|(?:은|는)(?=\??$))(?: ?(?:따로 ?)?(?:보여|알려|골라|봐)[가-힣 ]*)?(?= |$)/);
  if (side) { if (away) placed.push({ kind: 'cond', key: side[1] === '해외' ? 'abroad' : 'domestic', values: [], at: t.s.length, end: t.s.length, text: side[1] }); else plan.etype = side[1] === '해외' ? 'OVERSEAS' : 'KR'; }
  if (flip) plan.etype = flip[1] === '해외' ? 'KR' : 'OVERSEAS';
  else if (t.take(/해외 ?(?:법인|자회사|지사|계열사)(?:들)?(?:만|의|에서|은|는)?(?! ?별|마다)/)) plan.etype = 'OVERSEAS';
  else if (t.take(/국내 ?(?:법인|자회사|계열사|회사)(?:들)?(?:만|의|에서|은|는)?(?! ?별|마다)/)) plan.etype = 'KR';

  // ───── 하나당 ─────
  /** '법인당', '직원 한 사람당'처럼 합계를 나눌 대상 */
  let byOne: One | null = readOne(t, /접대|식사|식대|밥값|참석/.test(text) || prev?.measures[0] === 'per_person' || !!prev?.values.some((v) => v.value === '접대비'), UNIT_DIMS.곳);

  // ───── 나눠 볼 기준 ─────
  const by: DimKey[][] = [];
  /** '반품 사유별'의 반품처럼 기준의 이름에 든 자료 이름 */
  let within: string | null = null;
  for (let again = true; again;) {
    again = false;
    let best: { key: DimKey; at: number; end: number }[] = [];
    for (const s of splitters()) {
      s.re.lastIndex = 0;
      const m = s.re.exec(t.s);
      if (!m) continue;
      const c = { key: s.key, at: m.index, end: m.index + m[0].length };
      const len = c.end - c.at; const bl = best.length ? best[0].end - best[0].at : 0;
      if (len > bl) best = [c]; else if (len === bl && best[0].at === c.at) best.push(c);
    }
    if (best.length) { by.push(best.map((b) => b.key)); within ??= topicOf(t.s.slice(best[0].at, best[0].end), best.map((b) => b.key)); t.eat(best[0].at, best[0].end); again = true; }
  }
  // '적자 난 달', '영업이익 100억 넘는 분기'
  const when = lossWord || cash || pct || hours || times ? t.take(/(?<=\u0001 ?)(달|분기|해|날|주|요일|시간대)(?:은|이|도|을)?(?= |$)/) : null;
  if (when) by.push([({ 달: 'month', 분기: 'quarter', 해: 'year', 날: 'day', 주: 'week', 요일: 'weekday', 시간대: 'hour' } as Record<string, DimKey>)[when[1]]]);
  const trend = t.take(/추이|추세|흐름|변화|변동(?! ?폭)|동향|트렌드|시계열/) !== null;

  // ───── 뜻 사전 ─────
  // '취소된 건은 빼고'는 발주, 수주, 카드에서 늘 하는 일이다
  const noCancel = t.take(/취소(?:된|한|분)?(?: ?(?:발주|주문|수주|송장|결제|거래|건|거|것))?(?:은|는|을|를)? ?(?:제외(?:하고|한|하면|해서)?|빼고|뺀|말고)(?:는|의)?/);
  const share0 = /비중|비율|구성비|점유율|차지|몇 ?(?:%|퍼센트|프로)/.test(t.s);
  // '법인별 알림 건수와 매출'의 매출은 알림의 업무가 아니라 나란히 보려는 값이다
  const beside = new Set<string>();
  if (alerts) {
    const all = readWords(new Reading(t.s), (e) => e.kind === 'measure' || e.kind === 'loose');
    all.forEach((b, i) => { const a = all[i - 1]; if (a && ALERT_BASES.has(MEASURES[a.key].base) !== ALERT_BASES.has(MEASURES[b.key].base) && new RegExp(`^ ?(?:${JOIN}|대비) ?$`).test(t.s.slice(a.end, b.at))) beside.add(ALERT_BASES.has(MEASURES[a.key].base) ? b.key : a.key); });
  }
  const hits = readWords(t, (e) => {
    if (beside.size && e.kind === 'value' && e.value?.dim === 'process') return false;
    if (e.kind === 'measure' || e.kind === 'loose') return alerts ? ALERT_BASES.has(MEASURES[e.key].base) || beside.has(e.key) : !ALERT_BASES.has(MEASURES[e.key].base) || e.kind === 'measure';
    if (e.kind === 'value') return alerts ? !!e.value?.on.risk_alerts : !e.value?.on.risk_alerts || Object.keys(e.value.on).length > 2;
    if (e.kind === 'cond') return !alerts || !!COND[e.key].on.risk_alerts;
    return true;
  });
  hits.unshift(...placed);
  for (const x of [made, idle]) if (x) { const { key, at, end, say, span } = x; const i = hits.findIndex((h) => h.at > at); hits.splice(i < 0 ? hits.length : i, 0, { kind: 'cond', key, values: [], at, end, text: say, span }); }
  if (idle && plan.period) { reason ??= "거래가 없는 곳을 찾을 때는 언제 거래가 없었는지 한 때만 볼 수 있습니다. '올해 거래가 없는 거래처'처럼 적어 주세요."; refused.push(plan.period.say); }
  // 달마다 나누어 보라고 했으면 말한 두 때의 사이도 함께 본다
  if (compare === 'with' && plan.period && plan.against && (trend || by.some((ks) => ks.some(isTime)))) {
    plan.period = { from: plan.against.from, to: plan.period.to, end: plan.period.end, unit: 'range', say: `${plan.against.say}부터 ${plan.period.say}까지` };
    plan.against = undefined; compare = undefined;
    plan.notes.push('두 기간 사이도 함께 보았습니다.');
  }
  const versus = readVersus();
  let shareWord = share0 && t.take(/(?:비중|비율|구성비|점유율|차지(?:하는)?|몇 ?(?:%|퍼센트|프로))[가-힣]{0,3}/) !== null;
  if (shareWord) t.take(/차지[가-힣]{0,4}|비중[가-힣]{0,2}|비율[가-힣]{0,2}/);
  // '전표 많은 직원 내역'은 줄을 늘어놓는 것이 아니라 직원을 견주는 물음이다
  const list0 = !/(?:내역|이력) ?많은|(?:많은|많이 [가-힣]{1,4}) ?(?:직원|사람|거래처|업체|고객|법인|부서|창고|품목|가맹점|계정)[가-힣]{0,2} ?(?:내역|이력|상세|목록|리스트|명단)/.test(text) && /내역|목록|리스트|명단|어떤 ?건|건들|상세|자세히/.test(t.s) || /이력(?!서| ?많은)/.test(text) || (alerts && !by.length && /(?<![가-힣])새(?:로| )/.test(text));
  // '카드를 자주 쓴 직원'은 금액이 아니라 횟수를 견주는 말이다
  const countWord = t.take(/몇 ?(?:건|번|회|명|곳|개|군데|사람)|건수|횟수|갯수|개수|몇이나/) ?? /(?<![가-힣])(?:자주|잦은|잦게|빈번)/.exec(text);
  const isMoney = /합계|총액|얼마|금액/.test(text);
  const totalWord = /합계|총액|총 ?얼마|얼마|합산|총합|전부 ?얼마|금액은|금액이 ?얼마/.test(t.s);
  // '큰 순으로 10건'은 열 건을 읽을 때 순서까지 함께 읽혔다
  const rankText = (top && /(?:큰|많은) ?(?:순|것)|상위|하위/.exec(text)?.[0]) || new RegExp(`(?:${WORST} ?)?(?:높은|큰|비싼|낮은|작은|(?<!비)싼|많은 ?순|적은 ?순)|순(?:서)?(?:대로|으로)|[큰많높적작은] ?순(?= |$)|상위|하위|순위|랭킹`).exec(t.s)?.[0];
  // '건당 매입액'은 한 건 평균이다. 금액을 함께 적었으면 한 건의 금액을 견주는 말이다
  const avgWord = t.take(/평균(?: ?금액)?(?:은|이|의)?/) ?? (cash ? null : t.take(/(?:한 ?)?건당/));
  // '부서 평균 카드 사용액'은 한 건의 평균이 아니라 부서 하나의 평균이다
  if (avgWord && !per && !byOne && /^평균/.test(avgWord[0])) {
    const i = hits.findIndex((h) => h.kind === 'dim' && !h.key.split(',').some((k) => isTime(k as DimKey)) && /^ ?$/.test(t.s.slice(h.end, avgWord.index)));
    if (i >= 0) { byOne = { keys: hits[i].key.split(',') as DimKey[], say: `${hits[i].text.trim()} 평균` }; hits.splice(i, 1); }
  }
  if (avgWord && !per) { const u = t.take(/(?<![가-힣0-9])(하루|일|주|월|연|분기)(?= |$)/); if (u) per = perUnit(u[1]); }
  // '한 달 카드 사용액'은 이번 달인지 월평균인지 알 수 없다
  const loose1 = lap || per ? null : t.take(/(?<![가-힣0-9])(하루|한 ?달|한 ?주|일주일)(?:에|동안|치|간)?(?= ?\u0001| ?$| ?얼마)/);
  if (loose1) { const [now, mean] = ({ day: ['어제', '하루 평균'], week: ['이번 주', '주 평균'], month: ['이번 달', '월평균'] } as Record<string, string[]>)[lapUnit(loose1[1])]; const h = hits.find((x) => x.kind === 'measure' || x.kind === 'loose'); const w = (h && MEASURES[h.key]?.label) || '카드 사용액'; reason ??= `'${loose1[1]}'${josa(loose1[1], '이', '가').slice(loose1[1].length)} 언제를 말하는지, 평균을 말하는지 알지 못했습니다. '${now} ${w}'${josa(w, '이나', '나').slice(w.length)} '${mean} ${w}'처럼 적어 주세요.`; refused.push(loose1[1]); }
  const eachWord = /비교|각각|견줘|견주/.test(text) && !compare;
  const asks = /누가|누구/.test(t.s) ? '명' : /어디(?!서)|어느 ?곳/.test(t.s) ? '곳' : null;
  // '가장 최근'의 '가장'은 금액이 아니라 날짜의 순서다
  const newest = t.take(/(?:가장|제일|맨) ?(?:최근|최신|마지막)(?:에|의|으로)?|(?<![가-힣])마지막(?:에|으로)? ?(?=\u0001|(?:나간 |들어온 |올린 |낸 )?(?:지급|송장|전표|발주|이체|입금|알림|계약|거래))/) !== null;
  const recent = newest || /최근|최신|새로/.test(t.s);
  // '새로 만든 계정', '새로 맺은 계약'은 기간을 말하지 않았어도 최근 한 달을 뜻한다. 알림은 최근 것부터 보여 주면 된다
  if (t.take(/(?<![가-힣])새로(?= |$|\u0001|[가-힣])/) !== null && !alerts && !plan.period) plan.period = recentDays(30, env.today, '최근 한 달');
  const oldest = !recent && t.take(/(?:(?:가장|제일|맨) ?)?(?:오래 ?된|묵은|맨 ?처음|먼저 ?(?:생긴|발생한|잡힌|나간))(?: ?순(?:서)?(?:대로|으로)?)?/) !== null;
  const ranked = new RegExp(`${WORST} ?[가-힣]{0,3} ?|${BIG}|${SMALL}|순위|랭킹|상위|하위|순(?:서)?(?:대로|으로)|순(?= |$)`).test(t.s);
  const small = new RegExp(`${SMALL}(?! ?순서)|하위|오름차순`).test(t.s);
  const unitNoun = new RegExp(`(?:${BIG}|${SMALL}) ?(?:[가-힣\u0001]{0,5}(?:[쓴한된은는간온난린산판낸준긁]|\u0001) ?)?(곳|데|사람|업체)(?=[은는이가 \u0001]|$)`).exec(t.s)?.[1];
  t.s = t.s.replace(new RegExp(`${WORST}|${BIG}(?:지|가|나|고)?|${SMALL}(?:지|가|나|고)?|순위|랭킹|상위|하위|오름차순|내림차순|비싼|한 ?건(?:당|에)|건당`, 'g'), (m) => '\u0001'.repeat(m.length));

  // '법인당 매출이 가장 큰 곳', '고객당 매출 상위 10'은 하나당 값이 아니라 그 이름별로 견주는 말이다
  if (byOne && !by.length && !hits.some((h) => h.kind === 'dim') && (ranked || top !== null || asks !== null || unitNoun)) by.push(byOne.keys);

  // ───── 누가 했는지 ─────
  const asksWho = /누가|누구/.test(t.s);
  const approves = asksWho && t.take(/(?:승인|결재)(?:했|한|하|해)[가-힣]*/) !== null;
  if (asksWho && !approves) t.take(/(?:(?:요청|신청|작성|입력|등록|기안|발주|처리|변경|조정|이체|지급|사용|결제|다운로드|담당)(?:했|한|하|해)|맡(?:고|은|아|았|는)|보냈|보낸|올렸|올린)[가-힣]*/);

  // ───── 이름의 일부와 빼라는 말 ─────
  const parts = leftovers(t.s).flatMap((x) => { const p = x.w.length < 2 || isVerb(x.w) || DENIAL.test(x.w) ? null : names.partial(x.w, cards); if (p) t.eat(x.at, x.end); return p ? [{ ...p, at: x.at, end: x.end }] : []; });
  // '클레임 많은 제품'의 제품은 품목군의 값이 아니라 품목을 하나씩 견주라는 말이다
  for (const h of hits) if (h.kind === 'value' && h.values.some((v) => v.dim === 'item_group') && /^(제품|상품)$/.test(h.text) && (new RegExp(`(?:${BIG}|${SMALL}|(?:이상|이하|초과|미만|넘는|넘은|넘긴)(?:인|의|한|하는)?(?: 매출)?) ?${h.text}(?! ?(?:매출|재고|생산|판매|수주|발주|단가))`).test(text) || new RegExp(`${h.text}(?:은|이|을)? ?(?:순위|랭킹|top|상위|\\d+ ?개)`).test(text))) { h.kind = 'dim'; h.key = 'item'; h.values = []; }
  const found: (Span & { name: string; hit?: Hit })[] = [
    ...hits.filter((h) => !h.side).map((h, i) => ({ at: h.at, end: h.end, group: h.kind === 'cond' ? 'cond' : h.kind === 'value' ? h.values[0].dim : `${h.kind}${i}`, name: h.text, hit: h })),
    ...[...named.map((n) => ({ ...n, end: n.at + n.say.length })), ...parts].map((n) => ({ at: n.at, end: n.end, group: n.dims[0].dim, name: n.say })),
  ].sort((a, b) => a.at - b.at);
  readExcept(t, found);
  // '전자랑 접대비 빼고'는 둘 다 빼라는 말일 수 있다. 서로 다른 기준을 나란히 적고 빼라고 하면 어디까지 빼는지 짐작하지 않는다
  for (const f of found) {
    const joinedBefore = f.not && new RegExp(`\u0001${JOIN} ?$`).test(t.s.slice(0, f.at)) && !found.some((g) => g.not && g.end < f.at && f.at - g.end <= 4);
    const joinedAfter = !f.not && where.dropped.some((at) => at > f.end && new RegExp(`^ ?${JOIN} ?$`).test(t.s.slice(f.end, at)));
    if (joinedBefore || joinedAfter) { reason = '서로 다른 기준을 나란히 적고 빼라고 하셔서 어디까지 빼야 할지 정하지 못했습니다. 뺄 말마다 하나씩 "전자 빼고 접대비 빼고"처럼 적어 주세요.'; refused.push(f.name.trim()); }
  }
  const dropped = (at: number): true | undefined => found.find((f) => f.at === at)?.not;
  for (const f of found) if (f.not && f.hit && !(f.hit.kind === 'value' || (f.hit.kind === 'cond' && EXCEPT[f.hit.key]))) refused.push(`${f.name.trim()} 빼고`);
  // '심야와 주말'은 둘 중 하나라는 뜻인데, 조건을 둘 다 걸면 둘 다인 것만 남는다
  found.filter((f) => !f.hit || f.hit.kind === 'cond' || f.hit.kind === 'value').forEach((b, i, all) => {
    const a = all[i - 1];
    if (a && a.group !== (b.group === 'cond' ? '' : b.group) && !(a.not && b.not) && new RegExp(`^(?:에|의)? ?${JOIN}(?:에|의)? ?$`).test(t.s.slice(a.end, b.at))) {
      reason = `${josa(`'${a.name.trim()}'`, '과', '와')} '${b.name.trim()}' 가운데 하나라도 맞는 건을 한꺼번에 모아 볼 수는 없습니다. 하나씩 나누어 물어봐 주세요.`;
      refused.push(b.name.trim());
    }
  });

  // '이번 달에 새로 생긴 알림'은 그 달에 생긴 알림이지 아직 아무도 보지 않은 알림이 아니다
  let fresh = alerts && /(?<![가-힣])(?:찾은|탐지된|탐지한|발견된|발견한|잡힌|나온|생긴|올라온|들어온|뜬) ?(?:새 ?)?(?:위험 ?|리스크 ?)?(?:알림|이상)|(?<![가-힣])새로(?![가-힣]*운)/.test(text);
  const dated = !!plan.period || (prev?.base === 'risk_alerts' && !!prev.period && !prev.assumed && /(?<![가-힣])새로 /.test(text));
  if (alerts && dated) { const i = hits.findIndex((h) => h.kind === 'value' && h.values[0].dim === 'status' && /^새/.test(h.text)); if (i >= 0) { hits.splice(i, 1); fresh = true; } }
  if (alerts) t.take(/(?<![가-힣])(?:찾은|탐지된|탐지한|발견된|발견한|잡힌|나온|올라온|들어온|뜬)(?=[ \u0001]|$)/);
  // 채권은 내부거래의 한쪽이기도 하지만, 수금이나 미수금과 함께 말하면 매출채권이다
  if (!/내부|계열사|관계사/.test(text)) for (const h of hits.filter((x) => x.kind === 'value' && x.key === 'direction' && x.text.trim() === '채권')) if (hits.some((x) => x !== h && ((x.kind === 'value' && x.values.some((v) => v.on.ar_invoices)) || (x.kind === 'cond' && COND[x.key].on.ar_invoices)))) hits.splice(hits.indexOf(h), 1);
  // '제일 큰 창고의 품목'처럼 순위로 고른 하나를 다시 조건으로 쓰는 말은 한 번에 풀지 못한다
  for (const h of hits) { const m = h.kind === 'dim' && new RegExp(`${WORST} ?${BIG} ?${h.text}(?:의|에서|에게|에|한테|[와과]|하고)(?= )`).exec(text); if (m) refused.push(m[0]); }

  const strong = hits.filter((h) => h.kind === 'measure');
  const loose = hits.filter((h) => h.kind === 'loose');
  if (asksMeaning && (strong.length || loose.length) && !hits.some((h) => h.kind !== 'measure' && h.kind !== 'loose')) return { type: 'define', key: (strong[0] ?? loose[0]).key };

  // ───── 앞 질문을 이어받는지 ─────
  const pointer = /^(?:그럼 ?|그러면 ?)?(?:그 ?중|이 ?중|거기|여기|그걸|이걸|그거|이거|그것|이것|위 ?|방금|아까|앞의)|그중에?서?/.test(text);
  const implied = [...hits.filter((h) => h.kind === 'cond').map((h) => COND[h.key].implies), ...hits.flatMap((h) => (h.kind === 'value' ? [h.values[0].implies] : []))].filter(Boolean) as string[];
  const ownSubject = rule !== null || strong.length > 0 || loose.length > 0;
  const headNoun: Hit[] = hits.flatMap((h) => (h.kind === 'dim' ? [h] : h.dim && strong.length ? [{ ...h, kind: 'dim' as const, key: h.dim }] : []));
  /** '거래처별 매입액' 뒤의 '올해 등록한 거래처만'은 거래처 명부가 아니라 그 매입액을 좁히는 말이다 */
  const onlyThose = !!prev && /만(?: ?(?:보여|알려|골라|추려|뽑아|봐|줘)[가-힣 ]*)?$/.test(text) && hits.some((h) => h.kind === 'cond') && hits.every((h) => h.kind !== 'cond' || !!COND[h.key].on[prev.base]);
  const bareTopic = !!prev && !rule && text.length <= 14 && /(은|는)$/.test(text) && strong.length + loose.length > 0 && !by.length && !plan.period && !hits.some((h) => h.kind === 'cond' || h.kind === 'value');
  const follows = !!prev && (pointer || bareTopic || (!ownSubject && (!implied.length || implied.includes(prev.base) || onlyThose)
    && !(headNoun.length && !by.length && !ranked && !top && !named.length && !plan.period && !plan.entities.length && MASTER[headNoun[0].key.split(',')[0] as DimKey] && !implied.length && text.length > 12)));

  // ───── 측정값과 표 ─────
  let measures: string[] = [];
  if (!rule) {
    const linked = (a: Hit, b: Hit): boolean => /^[이와과랑하고및대비, \u0001]*$/.test(text.length === t.s.length ? text.slice(a.end, b.at) : '') || eachWord;
    const pool = strong.length ? strong : loose;
    if (pool.length) {
      measures = [pool[0].key];
      for (let i = 1; i < pool.length; i += 1) {
        if (measures.includes(pool[i].key)) continue;
        if (MEASURES[pool[i].key].base === MEASURES[measures[0]].base || linked(pool[i - 1], pool[i])) measures.push(pool[i].key);
        else if (pool[i].text.length > pool[0].text.length && measures.length === 1) measures = [pool[i].key];
      }
      if (strong.length === 1) for (const l of loose) {
        const near = l.at < strong[0].at ? linked(l, strong[0]) : linked(strong[0], l);
        if (!measures.includes(l.key) && near && /[와과랑,]|및|하고|대비/.test(text.slice(Math.min(l.end, strong[0].end) - 1, Math.max(l.at, strong[0].at)))) { if (l.at < strong[0].at) measures.unshift(l.key); else measures.push(l.key); }
      }
      // 조건의 뜻이 이미 든 말(전표, 카드)이 함께 나오면 하나로 본다
      if (pool.length > 1 && measures.length > 1 && measures.some((k) => MEASURES[k].now && MEASURES[k].where) && !eachWord && !/[와과랑,]|및|하고/.test(text.slice(pool[0].end - 1, pool[1].at))) { const bases = new Set(measures.map((k) => MEASURES[k].base)); if (bases.size === 1 && !strong.length) measures = [measures.find((k) => MEASURES[k].where) ?? measures[0]]; }
    }
  }
  // '입출금 합계'는 들어온 돈과 나간 돈을 나란히 보려는 말이다
  if (measures.length === 1 && measures[0] === 'bank_count' && isMoney && /입출금/.test(text)) measures = ['bank_in', 'bank_out'];
  // 취소는 카드 결제에만 있다. '취소된 주문'을 카드 취소액과 수주액으로 나누어 답하지 않는다
  const cancel = hits.find((h) => h.kind === 'loose' && h.key === 'card_canceled');
  if (cancel && measures.length) {
    if (measures.every((k) => MEASURES[k].base === 'card_transactions')) measures = ['card_canceled'];
    else if (!/카드|결제/.test(cancel.text)) { refused.push(cancel.text.trim()); measures = measures.filter((k) => k !== 'card_canceled'); hits.splice(hits.indexOf(cancel), 1); }
  }
  // 나란히 적은 값은 모두 본다. 함께 볼 수 없는 것은 그렇다고 알린다
  const said = hits.filter((h) => h.kind === 'measure' || h.kind === 'loose');
  const tied = (a: Hit, b: Hit): boolean => { const gap = t.s.slice(a.end, b.at); return new RegExp(`^ ?${JOIN} ?$`).test(gap) || (/^(?: ?대비)? ?$/.test(gap) && MEASURES[a.key].base !== MEASURES[b.key].base); };
  if (measures.length) {
    for (let more = true; more;) {
      const i = said.findIndex((h, j) => !measures.includes(h.key) && [[said[j - 1], h], [h, said[j + 1]]].some(([a, b]) => a && b && measures.includes(a === h ? b.key : a.key) && tied(a, b)));
      more = i >= 0;
      if (more) measures.push(said[i].key);
    }
    const order = (k: string): number => said.findIndex((h) => h.key === k);
    if (measures.length > 1) measures.sort((a, b) => order(a) - order(b));
  }
  if (versus.order) measures = [...versus.order];
  const missed = new Map(said.filter((h) => !measures.includes(h.key) && MEASURES[h.key].base !== (rule ? ruleBase(rule).table : MEASURES[measures[0]]?.base) && !(rule && h.kind === 'loose')).map((h) => [MEASURES[h.key].label, h.dim]));
  // '카드 사용액이랑 접대비'는 전체와 그 가운데 접대비를 함께 보려는 말이다
  if (measures.length === 1 && !compare && /^(?:SUM\(|COUNT\(\*\))/.test(MEASURES[measures[0]].sql) && !MEASURES[measures[0]].ratio && hits.some((h, i) => h.kind === 'value' && !dropped(h.at) && h.values.some((v) => v.on[MEASURES[measures[0]].base]) && ['measure', 'loose'].includes(hits[i - 1]?.kind) && new RegExp(`^ ?${JOIN} ?$`).test(t.s.slice(hits[i - 1].end, h.at)))) shareWord = true;
  const isLoose = !strong.length;
  let dealt = false;

  // ───── 조건과 값 ─────
  let conds: CondUse[] = hits.filter((h) => h.kind === 'cond' && !h.side).map((h) => ({ ...(dropped(h.at) ? { not: true as const } : {}), key: h.key, ...(h.span ? { span: h.span } : {}), ...(COND[h.key].n != null ? { n: COND[h.key].n } : {}), say: h.text.trim() }));
  if (clock) conds.push({ key: 'clock', h: clock });
  conds = conds.filter((c, i) => conds.findIndex((x) => x.key === c.key) === i);
  if (conds.some((c) => c.key === 'holiday') && !conds.some((c) => c.not)) conds = conds.filter((c) => c.key !== 'weekend');
  if (conds.some((c) => c.key === 'night') && !conds.some((c) => c.not)) conds = conds.filter((c) => c.key !== 'dawn');
  if (conds.some((c) => c.key === 'open_advance')) conds = conds.filter((c) => c.key !== 'advance');
  // 판 자산을 물었으면 산 금액과 산 날이 아니라 판 금액과 판 날로 본다
  if (conds.some((c) => (c.key === 'disposed' && !c.not) || c.key === 'cheap_sale') && (!measures.length || (isLoose && measures[0] === 'asset_cost'))) measures = ['disposal'];
  if (days) {
    const d = days;
    const late = conds.find((c) => c.key === 'overdue' && !c.not) ?? (measures[0] === 'overdue_ar' || measures[0] === 'late_inspection' ? { key: 'overdue' } : null);
    const slot = conds.find((c) => COND[c.key].n != null && !c.not);
    const ge = d.ge ? { ge: true as const } : {};
    const about = measures[0] ?? (follows ? (prev?.conds.some((c) => c.key === 'unsettled' && !c.not) ? 'unsettled' : prev?.measures[0]) : undefined);
    // '미수금 60일 넘은 거'는 회수 기일이, '미정산 30일 넘은 거'는 쓴 날이 그만큼 지난 것이다
    const aged = d.how === 'over' && !slot && !late && !hits.some((h) => h.kind === 'cond' && h.key !== 'unsettled') ? (about === 'unsettled' || conds.some((c) => c.key === 'unsettled') ? 'unsettled_n' : about === 'receivable' || about === 'unpaid' ? 'overdue_n' : null) : null;
    if (aged) {
      conds = [...conds.filter((c) => c.key !== 'unsettled'), { key: aged, n: d.n, ...ge }];
      days = null;
    } else if (late) {
      conds = [...conds.filter((c) => c !== late), { key: 'overdue_n', n: d.n, ...ge }];
      if (measures[0] === 'overdue_ar') measures[0] = 'receivable';
      if (measures[0] === 'late_inspection') measures[0] = 'inspection_count';
      days = null;
    } else if (slot) { slot.n = d.n; if (d.ge) slot.ge = true; days = null; } else if (measures[0] === 'slow_stock') { plan.rule = { id: 'INV-01', params: { min_krw: 0, days: d.n } }; days = null; }
  }

  // '위험 알림'은 알림을 통틀어 부르는 말이기도 해서 등급만 골라 답하면 빠뜨린 것이 된다. 등급별로 나눠 보여 준다
  const general = /위험 ?알림/.test(text) ? hits.find((h) => h.kind === 'value' && h.key === 'severity' && h.values[0].value === 4) : undefined;
  if (general) { hits.splice(hits.indexOf(general), 1); if (countWord && !by.length) by.push(['severity']); plan.notes.push("모든 등급의 알림을 보았습니다. 가장 높은 등급만 보려면 '위험 등급 알림'이라고 물어봐 주세요."); }

  // 미지급 송장처럼 측정값과 조건이 같은 뜻이면 하나만 둔다
  if (measures[0] === 'overdue_ar') conds = conds.filter((c) => c.key !== 'overdue' || c.not);
  if (measures[0] === 'late_inspection') conds = conds.filter((c) => c.key !== 'overdue' && c.key !== 'open_alert');
  if (measures[0] === 'unsettled') conds = conds.filter((c) => c.key !== 'unsettled' || c.not);

  const useNames: { say: string; at: number; dims: { dim: NameUse['dim']; names: string[] }[] }[] = [...named, ...parts];
  const unknown: string[] = barred;
  const soft: string[] = [];
  // 앞에서 지운 자리와 이어진 글자를 다시 보지 않도록 남은 말만 이름에서 찾는다
  let comparing = '';
  for (const { w } of leftovers(t.s)) {
    if (/^(대비|비교|견주|견줘|vs$)/.test(w)) { comparing = w; continue; }
    if (/^(합계|이유|때문)/.test(w)) continue;
    if (/^(?:등록|체결)(?:한|된)$/.test(w)) { if (stray) { reason = stray.why; refused.push(stray.say); } continue; }
    // '안 했어요'의 부정을 흘리면 거꾸로 답하게 된다
    if (DENIAL.test(w)) refused.push(new RegExp(`(?:[가-힣a-z0-9]+ )?${w}(?: ?[한된할될는은]+)?(?![가-힣])`).exec(text)?.[0] ?? w);
    else if (isVerb(w)) soft.push(w); else unknown.push(w);
  }

  // ───── 표 고르기 ─────
  if (!rule && !measures.length && within) measures = [within];
  // '적자 난 법인'은 이익이 0보다 작은 곳이다
  const red = t.s !== text && lossWord ? lossWord : null;
  if (red && !measures.length) measures = ['operating_profit'];
  // 계정과목을 말했으면 전표를 본다
  if (accounts.length && !measures.length) measures = ['entry_amount'];
  // 폐업한 거래처를 물으면서 거래나 지급, 송장을 함께 말했으면 대장이 아니라 그 거래처와의 거래를 본다
  const shut = conds.some((c) => c.key === 'closed_vendor') || hits.some((h) => h.kind === 'value' && h.values.some((v) => v.dim === 'status' && v.on.vendors));
  if (shut && !rule && !measures.length && !alerts && /거래(?!처| ?중지)/.test(text)) { measures = ['purchase']; dealt = true; }
  if (rule) plan.base = `rule:${rule}`;
  else if (measures.length) plan.base = MEASURES[measures[0]].base;
  else if (implied.length) plan.base = implied[0];
  // '다음 주에 점검해야 하는 곳'은 자료 이름을 말하지 않았어도 할 일의 이름으로 안다
  else if (byDue && !follows && /점검/.test(text)) plan.base = 'safety_inspections';
  else if (byDue && !follows && /회수|수금|받(?:아야|을)/.test(text)) plan.base = 'ar_invoices';
  else if (byDue && !follows && /지급|납부|갚|[줘내]야/.test(text)) plan.base = 'ap_invoices';
  else if (alerts) plan.base = 'risk_alerts';
  else if (!follows && useNames.length) { measures = [NAME_BASE[useNames[0].dims[0].dim]]; plan.base = MEASURES[measures[0]].base; }
  else if (!follows && headNoun.length) {
    const d = headNoun.map((h) => h.key.split(',').find((k) => MASTER[k as DimKey]) as DimKey | undefined).filter(Boolean).pop();
    if (d) plan.base = MASTER[d] as string;
  }
  // '휴가 유형별 건수'처럼 기준만 말했어도 그 기준을 가진 자료가 하나뿐이면 그 자료다
  if (!plan.base && !follows && by.length) {
    const only = Object.keys(BASES).filter((b) => by.every((ks) => ks.some((k) => BASES[b].dims[k])));
    if (only.length === 1) plan.base = only[0];
  }

  // '올해 등록한 거래처의 매출'에서 거래처는 고객이다
  conds = conds.map((c) => { const b = follows && prev && !measures.length ? prev.base : plan.base; const other = c.key === 'vendor_made' ? 'customer_made' : 'vendor_made'; return c.span && /^(?:vendor|customer)_made$/.test(c.key) && b && !COND[c.key].on[b] && COND[other].on[b] ? { ...c, key: other } : c; });

  // '차장급 이상 몇 명'은 다른 자료를 말하지 않았으면 직원 명부에서 센다
  if (!plan.base && !follows && hits.some((h) => h.kind === 'value' && h.key === 'position')) plan.base = 'employees';
  // 입사와 퇴사는 재는 날이 달라 한 번에 보면 올해 들어와 올해 나간 사람만 남는다
  if ([...conds.map((c) => c.key), ...measures].filter((k) => ['hired', 'hire_count', 'resigned', 'resign_count'].includes(k)).map((k) => k.slice(0, 3)).some((k, i, all) => k !== all[0])) { reason = '입사와 퇴사는 날짜를 따로 재기 때문에 한 번에 함께 보지 못합니다. 하나씩 나누어 물어봐 주세요.'; refused.push('입사와 퇴사'); }
  // 휴가 중인지는 오늘로 본다. 말한 기간이 오늘이면 같은 말이고, 다른 때면 답할 수 없다
  if (plan.period && conds.some((c) => c.key === 'on_leave' || c.key === 'parental_now')) { if (plan.period.from === env.today) plan.period = null; else refused.push(plan.period.say); }

  if (follows && prev) return merge(redo && (conds.length || hits.some((h) => h.kind === 'value')) ? { ...prev, conds: [], values: [] } : prev, plan);

  if (!plan.base) return { type: 'unknown', words: own(unknown), plan: null, near: hits.map((h) => (h.kind === 'value' ? h.values[0].implies : h.kind === 'cond' ? COND[h.key].implies : MEASURES[h.key]?.base)).find(Boolean) };

  // 매출을 영업이익과 나란히 물으면 같은 월별 재무의 매출로 본다. 거래별 매출과는 결산 조정만큼 달라 한 표에 섞으면 이익률이 맞지 않는다
  if (measures.includes('sales') && measures.some((k) => MEASURES[k].base === 'monthly_financials') && !conds.length && !useNames.length && !hits.some((h) => h.kind === 'value') && by.every((ks) => ks.some((k) => BASES.monthly_financials.dims[k]))) {
    measures = measures.map((k) => (k === 'sales' ? 'fin_sales' : k));
    plan.base = MEASURES[measures[0]].base;
  }

  // 이 표에 없는 기준이나 조건이면 가까운 자료로 바꿔 본다
  const fits = (base: string): boolean => {
    const b = BASES[base];
    return !!b && by.every((ks) => ks.some((k) => b.dims[k])) && conds.every((c) => COND[c.key].on[base]) && hits.every((h) => h.kind !== 'value' || h.values.some((v) => v.on[base])) && useNames.every((n) => n.dims.some((d) => b.dims[d.dim]));
  };
  if (!rule && measures.length === 1 && !fits(plan.base) && NEAR[measures[0]] && fits(MEASURES[NEAR[measures[0]]].base)) {
    const from = MEASURES[measures[0]].label;
    measures = [NEAR[measures[0]]];
    plan.base = MEASURES[measures[0]].base;
    plan.notes.push(`${josa(from, '은', '는')} 이 조건으로 나눌 수 없어 ${josa(MEASURES[measures[0]].label, '으로', '로')} 보았습니다.`);
  } else if (!measures.length && !rule && !fits(plan.base)) {
    const other = implied.find((b) => fits(b));
    if (other) plan.base = other;
  }

  if (dealt) plan.notes.push('거래는 그 거래처가 보낸 송장으로 보았습니다. 지급한 돈은 따로 물어봐 주세요.');
  if (red) plan.notes.push(`${josa(MEASURES[measures[0]].label, '이', '가')} 0보다 ${red === '적자' ? '작은' : '큰'} 것을 ${red}로 보았습니다.`);
  // 입사자는 입사한 날로 본다. 기간을 말하지 않으면 온 직원이 되므로 최근 것만 본다
  if (plan.base === 'employees' && (!measures.length || measures[0] === 'headcount') && conds.some((c) => c.key === 'hired' && !c.not)) { measures = ['hire_count']; conds = conds.filter((c) => c.key !== 'hired'); }
  // 알림을 새로 찾은 때와 끝낸 때, 전표를 입력한 때를 물으면 거래한 날이 아니라 그날로 거른다
  if (plan.period && plan.base === 'risk_alerts') plan.by = fresh ? 'found' : /발생|일어난/.test(text) ? undefined : conds.some((c) => c.key === 'closed_alert' && !c.not) || hits.some((h) => h.kind === 'value' && h.key === 'verdict') ? 'closed' : undefined;
  if (plan.base === 'journal_entries' && /입력(?:한|된|일|했)/.test(text) && !/손으로/.test(text)) plan.by = 'entered';
  // 퇴사자는 퇴사한 날로 본다. 재직자를 세는 직원 수나 입사한 날로 거르면 한 명도 남지 않는다
  if (plan.base === 'employees' && (!measures.length || measures[0] === 'headcount') && conds.some((c) => c.key === 'resigned' && !c.not)) { measures = ['resign_count']; conds = conds.filter((c) => c.key !== 'resigned'); }
  if (measures.length > 1 && fits(plan.base)) { for (const k of measures.filter((x) => !fits(MEASURES[x].base))) missed.set(MEASURES[k].label, undefined); measures = measures.filter((k) => fits(MEASURES[k].base)); }

  // 기한을 물으면서 기간을 말했으면 그 기간에 기한이 드는 것을 찾는다. 앞으로 올 날까지 본다
  const timed = by.some((ks) => ks.some(isTime));
  if (byDue && !plan.period && timed && !compare && DUE[plan.base]) {
    const from = monthStart(monthOf(env.today));
    const to = endOf(addMonths(monthOf(env.today), 11));
    plan.period = past ? recentMonths(12, env.today) : { from, to, end: to, unit: 'range', say: '앞으로 12개월' };
    plan.assumed = true;
  }
  if (byDue && plan.period && !compare && DUE[plan.base]) {
    // 이미 끝난 것을 물었으면 오늘까지만, 끝날 것을 물었으면 그 기간의 마지막 날까지 본다
    plan.due = past || plan.period.end < env.today ? 'past' : 'next';
    if (plan.due === 'next' && plan.period.unit !== 'range') plan.period = { ...plan.period, to: plan.period.end };
    if (plan.due === 'next' && plan.period.from === env.today && /까지$|안에$/.test(plan.period.say) && plan.base !== 'contracts') plan.notes.push('기한이 이미 지난 것은 빼고 보았습니다.');
    const soon = conds.some((c) => c.key === 'due_in') || (!conds.length && !MEASURES[measures[0]]?.now);
    conds = conds.filter((c) => c.key !== 'expiring' && c.key !== 'due_in' && c.key !== 'ended');
    if (plan.base === 'contracts') { if (!conds.some((c) => c.key === 'ends')) conds.push({ key: 'ends' }); } else if (soon) conds.push({ key: 'due_open' });
  }

  fill(plan);
  if (days) unknown.push(`${days.n}일`);
  const no = refusal(plan);
  if (no) return no;
  if (soft.length) plan.notes.push(`${soft.map((w) => `'${w}'`).join(', ')}라는 말은 빼고 보았습니다.`);
  return { type: 'plan', plan, followed: false };

  /** 표가 정해진 뒤 나머지 칸을 채운다 */
  function fill(p: Plan): void {
    const id = p.base.startsWith('rule:') ? p.base.slice(5) : null;
    const base = id ? ruleBase(id) : baseOf(p);
    if (id) {
      p.rule = { id, params: ruleParams(id, ruleDays, cash?.r ?? null, every) };
      // 지표가 이미 보고 있는 조건을 한 번 더 말한 것은 그냥 지나간다('퇴사자 계정 중 활성인 것')
      conds = conds.filter((c) => !RULE_HAS[id]?.includes(c.key));
    }
    readSlots(p, base);

    // 기준: '별'이 붙은 말, 순위를 물은 이름, 견주려고 나란히 적은 이름
    for (const ks of by) { const k = pickDim(ks, base); if (!p.dims.includes(k)) p.dims.push(k); }
    pairUp(p, base);
    // '로그인을 실패한 계정'처럼 기준의 이름으로 끝나면 그 이름별로 묻는 것이다
    const last = headNoun.some((h) => new RegExp(`${h.text.trim()}(?:들)?(?:은|는|이|가)?(?: ?(?:보여|알려|뽑아|찾아|누구|어디|뭐|조회)[가-힣 ]*)?$`).test(text));
    const rankedBy = ranked || top !== null || asks !== null || delta !== undefined || (last && measures.length > 0);
    const one = asksWho && !by.length && (top === null || top.unit === '건') && BIGGEST.test(text) && (!!base.dims.assignee || base.list.some((x) => x.includes('emp_name'))) || undefined;
    p.who = one;
    const groupLimit = [[cash, cashAhead], [pct, pctAhead], [hours, hoursAhead], [times, timesAhead]].some(([r, ahead]) => r && GROUP_NOUN.test(ahead as string));
    // '영업팀과 구매팀 중 어디가'의 어디는 견주는 둘을 가리키지 나눌 기준이 아니다
    const paired = (versus.split || versus.order) && !by.length && !headNoun.length && !asksWho;
    if (!one && !paired && !p.dims.some((d) => !isTime(d)) && (rankedBy || groupLimit || lap) && !(list0 && !groupLimit && !lap)) {
      const bare = headNoun.map((h) => h.key.split(',') as DimKey[]).filter((ks) => base.dims[pickDim(ks, base)]);
      const named2 = [...bare].reverse().find((ks) => !(ks.includes('entity') && bare.length > 1));
      const unit = top?.unit && UNIT_DIMS[top.unit] ? top.unit : unitNoun ? (unitNoun === '데' || unitNoun === '업체' ? '곳' : unitNoun) : asks;
      const cd = conds.map((c) => COND[c.key].dim).find((d) => d && base.dims[d]);
      const isRecordAsk = !ASKS_GROUP.test(text) && /(?:높은|큰|많은|넘은|넘는|낮은) ?(?:건|거래(?!처)|내역|송장|전표|판매|지급)/.test(text) && top?.unit !== '곳' && top?.unit !== '명';
      const person = whoDim(base);
      if (person) { if (!id || ranked || countWord) p.dims.push(person); }
      else if (named2 && !isRecordAsk && top?.unit !== '건') p.dims.push(pickDim(named2, base));
      // '금액 큰 이상거래 10개'의 열 개는 지표가 아니라 거래를 센 말이다
      else if (unit && !(unit === '개' && /금액|액수/.test(text))) { const d = (cd && UNIT_DIMS[unit].includes(cd) ? cd : UNIT_DIMS[unit].find((k) => base.dims[k] && !base.dims[k]?.quiet)); if (d) p.dims.push(d); }
    }
    // '가장 많은 비용, 어떤 비용이 늘었어'는 계정을 견주는 물음이다
    if (measures[0] === 'expense' && measures.length === 1 && !p.dims.length && (rankedBy || /어떤|무슨|어느|뭐|무엇/.test(text)) && !(list0 && !delta)) p.dims.push('account');
    // 적자는 법인마다, 단가는 품목마다 보아야 뜻이 있다
    if (red && !p.dims.length && env.codes.length > 1 && p.entities.length !== 1) p.dims.push('entity');
    else if (red && !p.dims.length) p.dims.push('month');
    if (measures[0] === 'unit_price' && !p.dims.includes('item') && !p.names.some((n) => n.dim === 'item' && !n.not)) p.dims.push('item');
    if (eachWord && !p.dims.some((d) => !isTime(d))) {
      if (p.entities.length > 1) p.dims.push('entity');
      else { const v = p.values.find((x, i) => p.values.some((y, j) => j !== i && y.dim === x.dim)); if (v && base.dims[v.dim]) p.dims.push(v.dim); else { const n = p.names.find((x, i) => x.names.length > 1 || p.names.some((y, j) => j !== i && y.dim === x.dim)); if (n && base.dims[n.dim]) p.dims.push(n.dim); } }
      // 무엇끼리 견줄지 말하지 않았으면 법인끼리 견준다
      if (!p.dims.length && measures.length < 2 && p.entities.length !== 1 && env.codes.length > 1) p.dims.push('entity');
    }
    if (p.entities.length > 1 && !versus.split && !p.dims.includes('entity') && !where.family && /[와과랑,]|하고|및/.test(text) && !p.dims.some((d) => !isTime(d)) && !list0) p.dims.push('entity');
    // 고객을 고객별로 묶으면 한 줄씩이라 뜻이 없다. 한도가 큰 고객을 물었으면 고객 목록을 큰 것부터 보여 준다
    const self = MASTER_DIM[p.base];
    const own = !!self && !!measures[0] && !!MEASURES[measures[0]]?.row && p.dims.length === 1 && p.dims[0] === self;
    if (own) p.dims = [];
    if (trend && !p.dims.some(isTime)) p.dims.unshift(timeUnit(p, base.dateType === 'month'));
    p.dims.sort((a, b) => Number(isTime(b)) - Number(isTime(a)));
    for (const d of p.dims.slice(2)) p.notes.push(`${DIMS[d].label}별로는 함께 나누지 못했습니다. 따로 물어봐 주세요.`);
    p.dims = p.dims.slice(0, 2);
    // 때마다 모은 값에 기준을 걸었으면 때와 대상으로 묶는다. 카드는 말하지 않아도 사람마다 센다
    if (lap && base.dims[lap] && !(base.dateType === 'month' && lap === 'month')) {
      const who = p.dims.filter((d) => !isTime(d)).slice(0, 1);
      if (!who.length && p.base === 'card_transactions') who.push('emp');
      p.dims = [lap, ...who];
      if (!cash && !times && !hours) { p.top ??= 10; p.lap = lap; }
      if (measures.length > 1) { reason ??= `${lapSay}씩 모아 보는 기준은 한 가지 값에만 걸 수 있습니다. 하나씩 나누어 물어봐 주세요.`; refused.push(lapSay); }
    }
    if (p.dims.length === 2 && isTime(p.dims[0]) && !isTime(p.dims[1]) && !compare && p.limits.some((l) => l.on === 'group' || l.on === 'count')) p.lap = p.dims[0] as PerUnit;
    const always = p.lap && /매달|매월|매일|매주|다달이|날마다|달마다|주마다/.exec(question)?.[0];
    if (always) p.notes.push(`${always} 빠짐없이 넘은 것만 고르지는 않았습니다. 기준을 넘은 때가 한 번이라도 있으면 들어 있습니다.`);

    // 목록인지 합계인지
    const m0 = measures[0];
    const picky = p.limits.some((l) => l.on === 'row' || l.on === 'value') || p.conds.length > 0 || p.values.length > 0 || (p.names.length > 0 && (!(m0 && MEASURES[m0].format === 'krw') || PAPER.test(text)));
    p.share = shareWord || undefined;
    p.compare = compare;
    if (p.dims.length || p.share || compare) p.kind = 'agg';
    else if (own || oldest) p.kind = 'list';
    else if (countWord || per || avgWord || byOne || (measures.length > 1 && !list0)) p.kind = 'agg';
    else if (id) p.kind = totalWord || avgWord ? 'agg' : 'list';
    else if (list0 && !(strong.length && MEASURES[m0].ratio && !MEASURES[m0].row)) p.kind = 'list';
    else if (p.limits.some((l) => l.on === 'value')) p.kind = 'list';
    else if (!isLoose) p.kind = p.limits.length && !totalWord ? 'list' : top && !totalWord ? 'list' : 'agg';
    else if (totalWord || avgWord) p.kind = 'agg';
    else if (!measures.length) p.kind = 'list';
    else p.kind = picky || top || recent || ranked ? 'list' : 'agg';
    // 묶을 기준 없이 큰 것을 물으면 한 건씩 큰 것부터 보여 준다
    if (p.kind === 'agg' && rankText && !p.dims.length && !p.share && !compare && !countWord && !totalWord && !per && !avgWord && !byOne && measures.length < 2 && (base.amount || (m0 && MEASURES[m0].row)) && !(m0 && MEASURES[m0].ratio && !MEASURES[m0].row)) p.kind = 'list';
    if (p.kind === 'list' && ['monthly_financials', 'kri_values', 'risk_scores'].includes(p.base)) p.kind = 'agg';
    if (versus.on) p.kind = 'agg';

    p.measures = pickMeasures(p, base);
    settleVersus(p);
    settle(p);
  }

  /** 'A가 B보다', 'A와 B 중 어느 쪽', 'A와 B의 차이'를 읽어 무엇끼리 견줄지 정한다. '전월보다, 1억보다, 계약 단가보다'는 앞에서 이미 읽었다 */
  function readVersus(): Versus {
    const out: Versus = {};
    const no = (why: string, word = '보다'): Versus => { reason ??= why; refused.push(word); return out; };
    // '타래온보다'처럼 이름의 일부에 붙은 것
    for (const x of leftovers(t.s)) {
      const m = /^(.{2,}?)(?:쪽)?보다(?:는|도)?$/.exec(x.w);
      const p = m && names.partial(m[1], cards);
      if (!m || !p) continue;
      named.push({ say: m[1], at: x.at, dims: p.dims });
      t.eat(x.at, x.at + m[1].length);
    }
    const parties: Party[] = [
      ...where.spans.filter((s) => !s.not).map((s) => ({ at: s.at, end: s.end, codes: s.codes })), ...named.map((n) => ({ at: n.at, end: n.at + n.say.length, name: n })), ...hits.map((h) => ({ at: h.at, end: h.end, hit: h })),
    ].sort((a, b) => a.at - b.at);
    let avg = t.take(AVERAGE) !== null;
    for (const x of parties) if (eatThan(t, x.end)) x.than = true;
    const dated = dateEnds.some((end) => end > 0 && eatThan(t, end));
    const than = parties.filter((x) => x.than);
    const heads = hits.filter((h) => h.kind === 'dim').map((h) => h.key.split(',') as DimKey[]);
    const noun = than.length || avg || dated ? t.take(WHEN) : null;
    if (noun) by.push([TIME_WORD[noun[1]]]);
    const groups = [...by, ...heads];
    const timed = groups.some((ks) => ks.some(isTime));
    const others = groups.filter((ks) => !ks.includes('entity') && !ks.some(isTime));
    const ranks = new RegExp(`${BIG}|${SMALL}|어디|누가|누구|더(?= )`).test(t.s);
    const among = parties.some((x) => (x.codes || x.name || x.hit?.kind === 'value' || x.hit?.kind === 'cond' || x.hit?.kind === 'measure' || x.hit?.kind === 'loose') && isAmong(t, x.end));
    const gap = GAP.test(t.s);
    const which = WHICH.test(t.s);
    const pair = than.length > 0 || gap || which || !!plan.times || (among && ranks);
    const done = (): Versus => { t.take(GAP); t.take(WHICH); out.on = true; if (than.length) out.over = true; return out; };
    const ents = parties.filter((x) => x.codes);
    const values = parties.filter((x) => x.hit && (x.hit.kind === 'value' || x.hit.kind === 'cond'));
    const said1 = parties.filter((x) => x.hit && (x.hit.kind === 'measure' || x.hit.kind === 'loose'));

    if (than.length > 1) return no("'보다'가 여러 번 나와 무엇을 기준으로 견줄지 정하지 못했습니다. 한 번에 하나씩 견주어 물어봐 주세요.");
    // ── 평균보다 ──
    if (!avg && than[0] && said1.includes(than[0])) { const m = /평균(?:적인)? ?$/.exec(t.s.slice(0, than[0].at)); if (m) { t.eat(m.index, m.index + m[0].length); avg = true; } }
    if (avg) {
      if (compare || dated || groups.length > 1) return no("무엇의 평균과 견줄지 정하지 못했습니다. '평균보다 카드 사용액이 많은 부서'처럼 견줄 것을 하나만 적어 주세요.", '평균');
      if (timed) return no("때마다의 값을 평균과 견주는 일은 아직 하지 못합니다. '월별 매출'과 '월평균 매출'을 나누어 물어봐 주세요.", '평균');
      if (ents.length === 1 && !groups.length) return no("어느 법인이 평균보다 큰지는 '평균보다 매출이 큰 법인'처럼 물어봐 주세요.", '평균');
      out.than = { avg: true };
      return done();
    }
    // ── 때보다 ──
    if (dated) {
      if (compare) return done();
      const m = plan.period?.unit === 'month' && timed && !than.length ? monthOf(plan.period.from) : null;
      if (!m || m < monthOf(recentMonths(12, env.today).from)) return no("무엇과 견줄지 알지 못했습니다. '3월과 5월 매출 비교'나 '3월보다 매출이 큰 달'처럼 적어 주세요.");
      plan.period = null;
      out.than = { dim: 'month', value: m };
      return done();
    }
    // ── 법인끼리 ──
    if (ents.length > 1 && pair && ents.every((x) => x.codes?.length === 1) && !(said1.length && than[0] && said1.includes(than[0]) && new Set(said1.map((x) => x.hit?.key)).size > 1)) {
      if (others.length) return than.length || gap ? no(`법인끼리 견주면서 ${DIMS[others[0][0]].label}별로도 나누어 볼 수는 없습니다. 둘 가운데 하나만 적어 주세요.`, gap ? '차이' : '보다') : out;
      if (timed) {
        if (ents.length > 2) return no('때마다 견주는 것은 두 법인까지만 할 수 있습니다. 두 곳만 적어 다시 물어봐 주세요.', gap ? '차이' : '보다');
        const at = Math.max(0, ents.findIndex((x) => x.than || x === ents[1]));
        const order = ents[0].than ? [ents[1], ents[0]] : ents[at] ? [ents[0], ents[1]] : ents;
        out.split = order.map((x) => { const c = (x.codes as string[])[0]; return sideOf('entity', c, env.entities.find((e) => e.entity_code === c)?.short_name ?? c) as string; });
        if (than.length) out.than = {};
        out.gap = true;
        return done();
      }
      if (!groups.length) by.push(['entity']);
      return done();
    }
    // '해외 법인 중 매출이 가장 큰 곳'의 곳은 고객이 아니라 법인이다
    if (!than.length && !groups.length && ranks && /(?:법인|회사|계열사|자회사|지사)(?:들)? ?(?:중|가운데)(?:에서?)?(?![가-힣])/.test(text) && !where.codes.length) by.push(['entity']);
    // '법인별 수의계약과 경쟁입찰 건수'는 둘을 더하지 않고 나란히 보인다. 합계를 달라고 하면 더한다
    const coupled = values.length === 2 && values.every((x) => x.hit?.kind === 'value') && values[0].hit?.values[0].dim === values[1].hit?.values[0].dim && new RegExp('^ ?(?:와|과|이랑|랑|하고|및) ?$').test(t.s.slice(values[0].end, values[1].at))
      && (groups.length > 0 || COUNTING.test(text) || /금액|사용액|얼마/.test(text)) && !/합계|합쳐|합친|합해|합한|더한|더해|더하|모두|총|빼고|제외|말고|내역|목록|명단/.test(text);
    if (!pair && !coupled && !(/비교|각각|견줘|견주/.test(text) && groups.length)) return out;

    if (than.length) {
      let ref = than[0];
      const measured = said1.includes(ref);
      const rival = said1.find((x) => x.hit?.key !== ref.hit?.key);
      // '케미칼 매출보다 매출이 큰 법인'은 케미칼이 기준이고, '연차 건수보다 병가 건수가'는 연차가 기준이다
      if (measured && !rival) { const near = parties[parties.indexOf(ref) - 1]; if (near && /^[\u0001 의]*$/.test(t.s.slice(near.end, ref.at)) && !said1.includes(near)) ref = near; }
      if (measured && ref === than[0]) {
        if (!rival) return no("무엇과 견줄지 알지 못했습니다. '매입이 매출보다 큰 법인'처럼 두 값을 나란히 적어 주세요.");
        return twoMeasures(rival.hit as Hit, ref.hit as Hit, true);
      }
      if (ref.codes) {
        const code = ref.codes[0];
        const who = env.entities.find((e) => e.entity_code === code)?.short_name ?? code;
        if (ref.codes.length !== 1 || ents.length > 1) return no('견줄 법인을 하나로 정하지 못했습니다. 법인 하나만 적어 다시 물어봐 주세요.');
        if (others.length || timed) return no(`${josa(`'${who}'`, '은', '는')} 법인이라 ${DIMS[(others[0] ?? groups.find((ks) => ks.some(isTime)) ?? ['entity'])[0]].label}별 값과 견줄 수 없습니다. '${who}보다 매출이 큰 법인'처럼 법인끼리 견주거나, 기준이 되는 금액을 적어 주세요.`);
        if (!env.codes.includes(code) || env.codes.length < 2) return no(`지금 고른 범위에는 ${josa(who, '과', '와')} 견줄 다른 법인이 없습니다. 화면 위쪽에서 범위를 넓힌 뒤 다시 물어봐 주세요.`);
        if (!groups.length) by.push(['entity']);
        plan.entities = [];
        out.than = { dim: 'entity', value: code };
        return done();
      }
      if (ref.name) {
        const mates = named.filter((n) => n !== ref.name && n.dims.some((d) => ref.name?.dims.some((x) => x.dim === d.dim)));
        if (mates.length > 1 && groups.length) return no('이름을 셋 이상 나란히 견주면서 다른 기준으로도 나눌 수는 없습니다. 하나씩 나누어 물어봐 주세요.');
        if (mates.length) { out.mates = [mates[0], ref.name]; return done(); }
        if (timed || others.length > 1) return no('이름 하나와 견줄 때는 때나 다른 기준으로 함께 나눌 수 없습니다. 견줄 것을 하나만 적어 주세요.');
        out.ref = ref.name;
        named.splice(named.indexOf(ref.name), 1);
        if (!groups.length) by.push(ref.name.dims.map((d) => d.dim as DimKey));
        return done();
      }
      if (ref.hit?.kind === 'value' || ref.hit?.kind === 'cond') return twoSides(ref);
      return no(`${josa(`'${ref.hit?.text.trim() ?? ''}보다'`, '이', '가')} 무엇을 기준으로 견주라는 말인지 알지 못했습니다. '전자보다 매출이 큰 법인'이나 '매입이 매출보다 큰 법인'처럼 적어 주세요.`);
    }
    if (values.length > 1) { const s = twoSides(null); if (s.on || reason) return s; }
    const two = said1.filter((x, i) => said1.findIndex((y) => y.hit?.key === x.hit?.key) === i);
    if (two.length === 2 && (gap || which || plan.times) && !compare) return twoMeasures(two[0].hit as Hit, two[1].hit as Hit, false);
    const [one, other] = [...named].sort((a, b) => a.at - b.at);
    if (!compare && named.length === 2 && (gap || which || (among && ranks)) && one.dims.some((d) => other.dims.some((x) => x.dim === d.dim))) { out.mates = [one, other]; return done(); }
    if (compare || named.length > 1) { if (gap || which) return done(); }
    if (gap) return no("무엇과 무엇의 차이인지 알지 못했습니다. '매출과 매입액의 차이'나 '전자와 케미칼의 매출 차이'처럼 둘을 함께 적어 주세요.", '차이');
    return out;

    /** 측정값 둘을 견준다. 나눌 기준이 있으면 줄마다, 없으면 전체끼리 견준다 */
    function twoMeasures(a: Hit, b: Hit, over: boolean): Versus {
      const [x, y] = [MEASURES[a.key], MEASURES[b.key]];
      if (x.format !== y.format) return no(`${josa(x.label, '과', '와')} ${josa(y.label, '은', '는')} 재는 단위가 달라 견줄 수 없습니다. 금액은 금액끼리, 건수는 건수끼리 적어 주세요.`, over ? '보다' : '차이');
      out.order = [a.key, b.key];
      if (!groups.length && /(?<=[가-힣\u0001] )(?:곳|데|회사)(?:은|는|이|가|을|를|도)?(?: |$)|어디(?!서)/.test(t.s)) by.push([(['vendor', 'customer', 'entity'] as DimKey[]).find((d) => BASES[x.base].dims[d] && BASES[y.base].dims[d]) ?? 'entity']);
      if (over && by.length + heads.length) out.than = {};
      out.gap = true;
      return done();
    }
    /** 같은 기준의 두 값이나 두 조건을 견준다: 연차와 병가, 수의계약과 경쟁입찰, 주말과 평일 */
    function twoSides(ref: Party | null): Versus {
      const key = ref ? values.indexOf(ref) : 1;
      const rest = values.filter((_, i) => i !== key);
      const b = values[key];
      const as = (h: Hit): ValueWord[] => (h.kind === 'value' ? h.values : AS_VALUE[h.key] ? VALUES.filter((v) => v.dim === AS_VALUE[h.key][0]).slice(0, 1).map((v) => ({ ...v, value: AS_VALUE[h.key][1] })) : []);
      const mate = rest.map((x) => ({ x, v: as(x.hit as Hit).flatMap((v) => as(b.hit as Hit).filter((w) => w.dim === v.dim && w.value !== v.value).map((w) => [v, w] as const))[0] })).filter((x) => x.v);
      if (mate.length === 1) {
        const { x, v } = mate[0];
        for (const [p, w] of [[x, v[0]], [b, v[1]]] as [Party, ValueWord][]) if (p.hit && p.hit.kind === 'cond') { p.hit.kind = 'value'; p.hit.key = w.dim; p.hit.values = [w]; }
        if (!groups.length) { by.push([v[0].dim]); out.tally = true; return done(); }
        const sides = [[x, v[0]], [b, v[1]]] as [Party, ValueWord][];
        out.split = sides.map(([p, w]) => sideOf(w.dim, w.value, (p.hit as Hit).text.trim().replace(/(에서|으로|인|의)$/, ''))).filter((s): s is string => !!s);
        for (const [p] of sides) (p.hit as Hit).side = true;
      } else if (!mate.length && rest.length === 1 && b.hit?.kind === 'cond' && rest[0].hit?.kind === 'cond') {
        out.split = [rest[0], b].map((p) => sideOf(`#${(p.hit as Hit).key}`, '', BEFORE[(p.hit as Hit).key] ?? condSay({ key: (p.hit as Hit).key }))).filter((s): s is string => !!s);
        for (const p of [rest[0], b]) (p.hit as Hit).side = true;
      } else return ref ? no(`${josa(`'${b.hit?.text.trim() ?? ''}보다'`, '이', '가')} 무엇과 견주라는 말인지 알지 못했습니다. '연차보다 병가가 많은 직원'처럼 같은 종류의 두 가지를 적어 주세요.`) : out;
      if (out.split.length !== 2) return no('두 가지를 나란히 견주지 못했습니다. 하나씩 나누어 물어봐 주세요.');
      if (ref && groups.length) out.than = {};
      out.gap = true;
      out.tally = true;
      return done();
    }
  }
  /** 자료가 정해진 뒤 견줄 기준을 어느 칸으로 볼지 정한다 */
  function pairUp(p: Plan, base: ReturnType<typeof baseOf>): void {
    if (versus.mates) {
      const [a, b] = versus.mates;
      const d = a.dims.find((x) => base.dims[x.dim] && b.dims.some((y) => y.dim === x.dim));
      const of = (n: Mate): string[] => n.dims.find((x) => x.dim === d?.dim)?.names ?? [];
      const heads = headNoun.map((h) => pickDim(h.key.split(',') as DimKey[], base)).filter((k) => base.dims[k]);
      if (!d) { reason ??= `${josa(`'${a.say}'`, '과', '와')} '${b.say}'의 값이 이 자료에 함께 들어 있지 않아 견줄 수 없습니다. 하나씩 나누어 물어봐 주세요.`; refused.push(a.say); return; }
      if (p.dims.includes(d.dim)) return;
      const split1 = p.dims.length > 0 || heads.some((k) => k !== d.dim);
      const sides = [...of(a), ...of(b)];
      // '영업팀과 구매팀'처럼 여러 법인에 있는 이름은 법인을 가리지 않고 이름끼리 더해 견준다. 나눌 기준을 말했으면 줄마다 견준다
      if (sides.length === 2 && (split1 || sides.some((n) => names.homes(d.dim, n) > 1))) {
        const split = sides.map((n) => sideOf(d.dim, n, n)).filter((s): s is string => !!s);
        if (split.length === 2) {
          p.names = p.names.filter((n) => n.dim !== d.dim);
          versus.split = split; versus.gap = true;
          if (versus.over && split1) versus.than = {};
          if (!split1 && sides.some((n) => names.homes(d.dim, n) > 1)) p.notes.push(`같은 이름의 ${josa(DIMS[d.dim].label, '이', '가')} 여러 법인에 있어 모두 더해 견주었습니다. 법인마다 보시려면 '법인별'이라고 함께 적어 주세요.`);
          return;
        }
      }
      if (!split1) p.dims.push(d.dim);
      return;
    }
    if (!versus.ref) return;
    const { say, dims } = versus.ref;
    const mine = dims.find((d) => p.dims.length ? d.dim === p.dims[0] : base.dims[d.dim]) ?? (headNoun.length ? dims.find((d) => pickDim(headNoun[0].key.split(',') as DimKey[], base) === d.dim) : undefined);
    if (!mine) { reason ??= `${josa(`'${say}'`, '은', '는')} ${dims.map((d) => DIMS[d.dim].label).join('이나 ')} 이름이라 물으신 것과 견줄 수 없습니다. 같은 종류끼리 견주어 물어봐 주세요.`; refused.push(say); return; }
    if (mine.names.length > 1 || names.homes(mine.dim, mine.names[0]) > 1) { reason ??= `'${say}'에 맞는 ${josa(DIMS[mine.dim].label, '이', '가')} 여럿이라 누구를 기준으로 삼을지 정하지 못했습니다. 이름을 온전히 적거나 기준이 되는 금액을 적어 주세요.`; refused.push(say); return; }
    p.dims = [mine.dim];
    versus.than = { dim: mine.dim, value: mine.names[0] };
  }
  /** 견주는 뜻을 계획에 넣는다. 함께 할 수 없는 말이 있으면 알린다 */
  function settleVersus(p: Plan): void {
    if (!versus.on) return;
    if (versus.split && p.measures.length) p.measures = versus.split.map((s) => `${s}:${p.measures[0]}`);
    if (versus.gap && p.measures.length === 2) p.gap = true;
    if (!versus.than) return;
    if (p.dims.length !== 1 || p.share || p.compare || p.topPct) {
      reason ??= p.dims.length ? '견주어 고르면서 다른 기준으로 더 나누거나 비중, 증감까지 함께 볼 수는 없습니다. 하나씩 나누어 물어봐 주세요.' : "무엇을 견주어 고를지 알지 못했습니다. '평균보다 카드 사용액이 많은 부서'처럼 고를 것을 함께 적어 주세요.";
      refused.push(versus.than.avg ? '평균' : '보다');
      return;
    }
    p.than = versus.than;
    if (small) p.sort = 'asc'; else p.sort = 'desc';
  }

  /** '누가'가 묻는 사람. 이 자료에 그 사람이 없으면 비운다 */
  function whoDim(base: ReturnType<typeof baseOf>): DimKey | null {
    if (!asksWho) return null;
    if (approves) return base.dims.approver ? 'approver' : null;
    // '승인자가 누구'처럼 사람을 가리키는 말이 있으면 그 말을 따른다
    if (headNoun.some((h) => h.key.split(',').some((k) => base.dims[k as DimKey] && k !== 'system')) && !/누가/.test(text)) return null;
    return (['emp', 'assignee'] as DimKey[]).find((k) => base.dims[k] && !base.dims[k]?.quiet) ?? null;
  }

  /** 알아들은 말이 모두 계획에 들어갔는지 마지막으로 본다. 답을 바꾸는 말이 빠졌으면 답하지 않는다 */
  function refusal(p: Plan): Extract<Parsed, { type: 'unknown' }> | null {
    const m = p.measures[0] ? measureOf(p.measures[0], p.base) : undefined;
    const base = baseOf(p, m);
    const groups = p.dims.filter((d) => !isTime(d));
    if (running && p.dims.some(isTime)) { reason ??= "때마다 쌓아 올린 누적 값은 아직 만들지 못합니다. '올해 월별 매출 추이'처럼 때마다의 값을 보거나 '올해 매출'처럼 한 번에 더한 값을 물어봐 주세요."; refused.push('누적'); }
    if (noCancel) { if (/'취소'/.test(BASES[p.base]?.where ?? '') || p.base === 'card_transactions') p.notes.push(`취소된 ${josa(p.base === 'card_transactions' ? '결제' : base.noun, '은', '는')} 처음부터 빼고 봅니다.`); else refused.push(noCancel[0].trim()); }
    if (approves && !p.dims.includes('approver') && p.kind === 'agg' && !base.dims.approver) refused.push('누가 승인');
    else if (asksWho && !approves && !whoDim(base) && !headNoun.length) refused.push('누가');
    if (per && !p.measures[0]?.startsWith('per:')) refused.push(perWord?.[0].trim() ?? '평균');
    if (byOne?.say && !p.measures.some((k) => /(?:^|:)each:|^per_person$|^overtime_avg$|^avg:/.test(k)) && !byOne.keys.some((k) => p.dims.includes(k))) refused.push(byOne.say);
    if (avgWord && !per && !byOne && !(p.measures.length === 1 && (p.measures[0].startsWith('avg:') || m?.ratio))) refused.push('평균');
    if (shareWord && !(p.share && m && /^(?:SUM\(|COUNT\(\*\))/.test(m.sql) && !m.ratio && (groups.length || p.conds.length || p.values.length)) && !(m?.ratio && m.format === 'pct')) refused.push('비중');
    if (rankText && p.kind === 'agg' && !p.dims.length && !p.compare && !p.limits.length && !p.gap) refused.push(rankText.trim());
    if (LEFT.test(t.s)) { reason ??= "'보다'가 무엇을 기준으로 견주라는 말인지 알지 못했습니다. '전자보다 매출이 큰 법인'이나 '매입이 매출보다 큰 법인'처럼 견줄 것을 나란히 적어 주세요."; refused.push('보다'); }
    if (top?.pct) {
      const said = `${top.asc ? '하위' : '상위'} ${top.pct}%`;
      // 묶을 것을 말하지 않았으면 무엇의 몇 %인지 알 수 없다. '금액 상위 5% 지급 건'처럼 건을 말했으면 한 건씩 센다
      if (!p.dims.length && !(p.kind === 'list' && /(?:건|거래(?!처)|내역|송장|전표|계약|발주|지급|이체|알림|판매|수주)[가-힣]{0,2}(?: ?(?:보여|알려|뽑아|찾아|조회)[가-힣 ]*)?$/.test(text))) { reason = `무엇의 ${said}인지 알지 못했습니다. '카드 사용액 ${said} 직원'처럼 나누어 볼 대상을 함께 적어 주세요.`; refused.push(said); }
      else if (p.dims.some(isTime) && groups.length) { reason = `때로 나누면서 ${said}만 고르지는 못합니다. 기간을 하나로 적거나 '상위 5곳'처럼 수로 말씀해 주세요.`; refused.push(said); }
    } else if (top && p.kind === 'agg' && !p.dims.length) refused.push(`${top.n}${top.unit ?? ''}`);
    if ((comparing || /비교|견줘|견주/.test(text)) && !p.compare && !p.dims.length && p.measures.length < 2) refused.push(comparing || '비교');
    if (trend && !p.dims.some(isTime) && !p.compare) refused.push('추이');
    // 대장은 한 줄이 한 곳이라 그 이름으로 묶어 세면 모두 1이다
    const self = MASTER_DIM[p.base];
    if (self && p.kind === 'agg' && p.dims.includes(self) && (p.measures[0] ?? '').replace(/^count:/, '') === base.count) {
      reason = `${DIMS[self].label} 대장은 한 줄이 하나라서 세어도 순위가 나오지 않습니다. ${self === 'vendor' ? '매입액이나 지급액' : self === 'customer' ? '매출이나 미수금' : '카드 사용액이나 연장근로 시간'}처럼 견줄 값을 함께 적어 주세요.`;
      refused.push(DIMS[self].label);
    }
    const words = own([...refused, ...unknown]);
    if (!words.length && !reason) {
      // '로그인 실패가 많은 계정'의 계정은 나누어 볼 기준으로 이미 썼다
      const left = [...missed].filter(([, d]) => !d?.split(',').some((k) => p.dims.includes(k as DimKey))).map(([label]) => label);
      if (left.length) p.notes.push(`${josa(left.join(', '), '은', '는')} 함께 보지 못했습니다. 따로 물어봐 주세요.`);
      return null;
    }
    const quoted = own(refused).slice(0, 3).map((w) => `'${w}'`).join(', ');
    return { type: 'unknown', words, near: p.base, plan: unknown.length || !p.base ? p : null, reason: reason ?? (refused.length ? `${josa(quoted, '이라는', '라는')} 말을 이 질문에서 어떻게 보아야 할지 알지 못했습니다. 말을 바꾸거나 나누어 다시 물어봐 주세요.` : undefined) };
  }

  /** 다듬으면서 바꾼 말은 물은 사람이 적은 낱말로 되돌려 알린다 */
  function own(list: string[]): string[] {
    const raw = question.trim().split(/\s+/);
    return [...new Set(list.map((w) => (question.toLowerCase().includes(w) ? w : raw.find((x) => normalize(x).includes(w))?.replace(/[?!.,]+$/, '') ?? w)))];
  }

  /** 이름, 값, 금액 기준을 이 표에 맞는 칸에 넣는다 */
  function readSlots(p: Plan, base: ReturnType<typeof baseOf>): void {
    p.conds = conds;
    const put = (v: ValueUse): void => { if (!p.values.some((x) => x.dim === v.dim && x.value === v.value && x.not === v.not)) p.values.push(v); };
    for (const h of hits) if (h.kind === 'value' && !h.side) {
      const v = h.values.find((x) => x.on[p.base]) ?? h.values.find((x) => base.dims[x.dim]) ?? h.values[0];
      if (v.as && p.base === v.implies) p.notes.push(`${josa(h.text.trim(), '은', '는')} ${josa(v.as, '으로', '로')} 보았습니다.`);
      put({ ...(dropped(h.at) ? { not: true as const } : {}), dim: v.dim, value: v.value, say: v.dim === 'grade' ? `${v.value}등급` : v.dim === 'role' ? `${v.value} 권한` : v.dim === 'country' ? (p.base === 'card_transactions' ? `${COUNTRIES[v.value][0]}에서 쓴` : p.base === 'business_trips' ? `${josa(COUNTRIES[v.value][0], '으로', '로')} 간` : COUNTRIES[v.value][0]) : v.dim === 'weekday' ? h.text.trim().slice(0, 3) : v.dim === 'currency' ? MONEY_NAME[String(v.value)] ?? String(v.value) : v.dim === 'reason' && v.on.vendor_changes ? `${String(v.value).replace('번호', '')} 변경` : h.text.replace(/(에서|으로|인|의)$/, '') });
    }
    // 전표를 물었으면 접대비는 카드의 사용 목적이 아니라 계정과목이다
    if (p.base === 'journal_entries') for (const v of p.values.filter((x) => x.dim === 'purpose')) { p.values.splice(p.values.indexOf(v), 1); p.names.push({ ...(v.not ? { not: v.not } : {}), dim: 'account', names: [String(v.value)], say: String(v.value) }); }
    for (const n of useNames) {
      const d = n.dims.find((x) => base.dims[x.dim]) ?? n.dims[0];
      const not = dropped(n.at);
      const same = p.names.find((x) => x.dim === d.dim && x.not === not);
      if (same) { same.names.push(...d.names.filter((x) => !same.names.includes(x))); same.say += `, ${n.say}`; } else p.names.push({ ...(not ? { not } : {}), dim: d.dim, names: d.names.slice(0, 30), say: n.say });
    }
    // 급여처럼 달마다 한 줄인 자료의 한 달은 그 한 줄이다
    // '로그인을 5번 이상 실패한 계정'의 계정은 셀 값이 아니라 나눌 기준이다
    if (measures.length > 1 && (cash || times || ranked) && measures[measures.length - 1] === 'account_count' && base.dims.account) measures = measures.slice(0, -1);
    const lapped = lap && !(base.dateType === 'month' && lap === 'month') ? lap : null;
    if (lapped && (p.base.startsWith('rule:') || !base.dims[lapped] || (base.dateType === 'month' && lapped !== 'quarter' && lapped !== 'year'))) { reason ??= p.base.startsWith('rule:') ? `지표로 찾은 건은 ${lapSay}씩 모아 세지 못합니다. '월별 건수'처럼 나누어 물어봐 주세요.` : `${josa(base.noun, '은', '는')} ${lapSay}씩 모아 볼 수 있는 자료가 아닙니다. 다른 기준으로 물어봐 주세요.`; refused.push(lapSay); }
    const m = measures[0] ? MEASURES[measures[0]] : undefined;
    const group = (ahead: string): boolean => GROUP_NOUN.test(ahead);
    const add = (r: Range, on: Limit['on'], kind: Limit['kind']): void => { p.limits.push({ ...r, on, kind }); };
    if (cash) {
      const inRule = p.rule && 'min_krw' in p.rule.params && cash.r.max == null;
      // '직원당 카드 사용액이 500만 원 넘는'의 500만 원은 한 건이 아니라 나눈 값을 견주는 말이다
      const quotient = byOne && !/건당|한 ?건에/.test(text) && hits.some((h) => (h.kind === 'measure' || h.kind === 'loose') && h.at < cash.at);
      if (quotient && !p.dims.length && !by.length && !group(cashAhead)) { reason ??= `'${byOne?.say || '하나당'}' 값이 그 금액을 넘는지 무엇마다 볼지 알지 못했습니다. '직원당 카드 사용액이 500만 원 넘는 부서'처럼 고를 것을 함께 적어 주세요.`; refused.push(byOne?.say ?? ''); }
      // '거래처별 매입액 100억 원 이상', '매출 합계가 1억 넘는'의 금액은 한 건이 아니라 모은 값이다
      const said = t.s.slice(0, cash.from ?? 0);
      const summed = /(?:합계|합산|총액|총계|누계)(?:가|이|로|은|는|의)? ?$/.test(text.length === t.s.length ? text.slice(0, cash.from ?? 0) : said);
      const gathered = by.length > 0 && hits.some((h) => (h.kind === 'measure' || h.kind === 'loose') && h.end <= (cash.from ?? 0) && /^(?:가|이|은|는|\u0001)* ?$/.test(t.s.slice(h.end, cash.from ?? 0)));
      // '500만 원 이상 쓴 직원'은 쓴 돈을 모두 더해 본다. 한 건씩 보려면 '한 번에'라고 한다
      const spent = p.base === 'card_transactions' && /^[\s\u0001]*(?:카드(?:를|로)? ?)?쓴 ?(?:직원|사람|임직원|사원|부서|팀|법인)/.test(text.length === t.s.length ? text.slice(cash.at) : cashAhead);
      if (spent && !lapped && !/건당|한 ?건에/.test(text)) p.notes.push(`쓴 돈을 모두 더해 견주었습니다. 한 건의 금액으로 보려면 '한 번에 ${won(cash.r.min ?? 0)} 이상 쓴 직원'처럼 물어봐 주세요.`);
      if (!inRule) add(cash.r, quotient || lapped ? 'group' : /건당|한 ?건에/.test(text) ? 'row' : summed || gathered || spent ? 'group' : group(cashAhead) && !m?.now || (group(cashAhead) && !!m && !isMasterOf(m.base)) ? 'group' : m?.row && m.format === 'krw' ? 'value' : 'row', 'krw');
    }
    if (pct) { if (m?.format === 'pct' || m?.key === 'discount') add(pct.r, m.row && !group(pctAhead) && (!by.length || /^[\s\u0001]*(?:인 |의 )?(?:수주|판매|주문|건|거래(?!처))/.test(text.length === t.s.length ? text.slice(pct.at) : pctAhead)) ? 'value' : 'group', 'pct'); else unknown.push(text.match(/\d+(?:\.\d+)? ?(?:%|퍼센트|프로)/)?.[0] ?? '%'); }
    const hm = m ?? (follows && prev?.measures[0] ? measureOf(prev.measures[0], prev.base) : undefined);
    if (hours) { if (hm?.format === 'hours') add(hours.r, hm.row && !hm.ratio && !(hm !== m && prev?.dims.length) ? 'value' : 'group', 'hours'); else unknown.push('시간'); }
    if (red) { if (m && m.format === 'krw' && p.base === 'monthly_financials') add(red === '적자' ? { max: 0, maxStrict: true } : { min: 0, minStrict: true }, 'group', 'krw'); else refused.push(red); }
    if (score) { if (m?.key === 'risk_score') add(score.r, 'group', 'num'); else unknown.push('점'); }
    if (times) { if (/^(SUM|AVG)/.test(m?.sql ?? '') || !m || m.sql === 'COUNT(*)') add(times.r, 'count', 'int'); else refused.push(/\d+ ?(?:번|회|건|차례)[가-힣 ]{0,4}/.exec(text)?.[0].trim() ?? '횟수'); }
  }

  /** 합계를 나눌 대상을 정하고 측정값 앞에 적는다. 나눌 수 없으면 까닭을 남기고 그대로 둔다 */
  function perOne(p: Plan, base: ReturnType<typeof baseOf>, ks: string[]): string[] {
    if (!byOne || p.kind === 'list' || !ks.length) return ks;
    const d = pickDim(byOne.keys, base);
    const label = DIMS[d].label;
    const all = ks.map((k) => measureOf(k, p.base));
    const [m] = all;
    // 급여는 사람마다 달마다 한 줄이라, 한 사람의 한 달 값은 줄의 평균이다
    if (d === 'emp' && ks.length === 1 && ks[0] === 'overtime') { per = null; return ['overtime_avg']; }
    if (d === 'emp' && ks.length === 1 && p.base === 'payroll' && per === 'month' && /^SUM\(/.test(m.sql)) { per = null; return [`avg:${ks[0]}`]; }
    const like = (w: string): string => `'${w}'${josa(w, '으로', '로').slice(w.length)} 물어봐 주세요.`;
    const why = p.base.startsWith('rule:') ? `지표로 찾은 건은 ${label} 수로 나누어 보여 드리지 않습니다. ${like(`${label}별 건수`)}`
      : all.some((x) => x.ratio || !/^(?:SUM\(|COUNT\(\*\))/.test(x.sql)) ? `${josa(m.label, '은', '는')} 이미 나누어 낸 값이라 ${label} 수로 다시 나눌 수 없습니다. ${like(`${label}별 ${m.label}`)}`
        : d === 'emp' && !byOne.doer && base.dims.emp && !PERSONAL.has(p.base) || !base.dims[d] ? `${josa(m.label, '은', '는')} ${label}마다 나누어 적힌 값이 아니라서 ${label} 수로 나눌 수 없습니다. ${d === 'emp' ? `'법인별 ${josa(m.label, '과', '와')} 직원 수'처럼 두 값을 나란히` : '다른 기준으로 바꾸어'} 물어봐 주세요.`
          : all.some((x) => x.once || x.rule) ? `${josa(m.label, '은', '는')} 같은 거래를 한 번만 세느라 ${label} 수로 나누어 보여 드리지 않습니다. ${like(`${label}별 ${m.label}`)}` : null;
    if (why) { if (byOne.say) { reason ??= why; refused.push(byOne.say); } return ks; }
    return ks.map((k) => `each:${d}:${k}`);
  }
  function pickMeasures(p: Plan, base: ReturnType<typeof baseOf>): string[] {
    const ks = perOne(p, base, plainMeasures(p, base));
    if (!per || p.kind === 'list' || ks.length !== 1) return ks;
    const m = measureOf(ks[0], p.base);
    return (ks[0].startsWith('each:') || (/^(?:SUM\(|COUNT\(\*\))/.test(m.sql) && !m.ratio)) && !m.latest && !m.now && !m.once && !m.rule && !p.base.startsWith('rule:') && base.date ? [`per:${per}:1:${ks[0]}`] : ks;
  }
  function plainMeasures(p: Plan, base: ReturnType<typeof baseOf>): string[] {
    const rows = base.count;
    if (p.kind === 'list') return measures.slice(0, 1);
    if (p.base.startsWith('rule:')) return [countWord || !base.sum || !(totalWord || /금액|액/.test(text)) ? 'rule_count' : 'rule_amount'];
    // '수의계약이 경쟁입찰보다 많아?'는 건수를 묻는 말이지만 금액이 거꾸로일 수도 있어 함께 보인다
    if (versus.tally && (!measures.length || isLoose) && !countWord && !totalWord && base.sum && rows !== base.sum && /많|적|잦|자주/.test(text) && !/금액|액(?=[가-힣]{0,2}(?: |$))/.test(text)) return versus.split ? [rows] : [rows, base.sum];
    if (!measures.length) return [countWord || !base.sum ? rows : base.sum];
    const m0 = MEASURES[measures[0]];
    const counts = m0.sql === 'COUNT(*)' || /COUNT\(DISTINCT/.test(m0.sql);
    // 미지급이나 연체처럼 조건이 든 말이면 그 조건을 지킨 채 센다
    // 이체를 세면서 입금까지 세지 않게 한다
    const many = counts ? m0.key : m0.where && (m0.key !== base.sum || m0.key === 'bank_out') && rows !== m0.key ? `count:${m0.key}` : rows;
    // '발주 금액과 건수', '지급 건수와 금액'은 둘 다 보려는 말이다. 먼저 말한 것을 앞에 둔다
    if (measures.length === 1 && BOTH.test(text)) {
      const sum = !counts ? (m0.format === 'krw' && !m0.ratio ? m0.key : null) : base.sum && MEASURES[base.sum].format === 'krw' && !MEASURES[base.sum].ratio ? base.sum : p.base === 'risk_alerts' ? 'alert_amount' : null;
      if (sum) return text.search(/금액|액수|얼마|(?<=[가-힣])액/) < text.search(COUNTING) ? [sum, many] : [many, sum];
    }
    // '할인율 15% 넘는 판매가 많은 고객'은 그런 판매가 몇 건인지를 견주는 말이다
    if (!countWord && (isLoose || m0.ratio) && p.dims.some((d) => !isTime(d)) && p.limits.some((l) => l.on === 'row' || l.on === 'value') && /(?:이|가) ?(?:가장 ?|제일 ?)?(?:많|잦|자주)/.test(text)) return [p.limits.some((l) => l.on === 'value') ? `count:${m0.key}` : many];
    if (countWord) return counts ? measures : [...(isLoose && /금액|액수|얼마/.test(text) ? measures : []), many];
    if (avgWord && !per && !byOne && measures.length === 1 && /^SUM\(/.test(MEASURES[measures[0]].sql)) return [`avg:${measures[0]}`];
    for (const k of measures.slice(4)) missed.set(MEASURES[k].label, undefined);
    return measures.slice(0, 4);
  }

  /** 말하지 않은 것을 정한다 */
  function settle(p: Plan): void {
    if (p.entities.length && p.without) {
      p.entities = p.entities.filter((c) => !p.without?.includes(c));
      p.without = undefined;
    }
    reason = finish(p, env, { delta, rate, small, ranked: ranked || !!rankText, recent, compareUnit, unitTop: top?.unit ?? null, oldest, newest }) ?? reason;
  }

  /** 앞 질문의 해석을 이어받아 바꾼다 */
  function merge(before: Plan, now: Plan): Parsed {
    const next: Plan = structuredClone(before);
    next.notes = [];
    // 입사와 퇴사는 바꾸어 보는 말이다. 앞의 것을 남겨 두면 들어왔다가 나간 사람만 남는다
    const moved = conds.find((c) => (c.key === 'hired' || c.key === 'resigned') && !c.not);
    if (moved && before.base === 'employees' && !measures.length && (/^(hire|resign)_count$/.test(before.measures[0] ?? '') || before.conds.some((c) => (c.key === 'hired' || c.key === 'resigned') && c.key !== moved.key))) { measures = [moved.key === 'hired' ? 'hire_count' : 'resign_count']; conds = conds.filter((c) => c !== moved); }
    if (/^(hire|resign)_count$/.test(measures[0] ?? '')) next.conds = next.conds.filter((c) => c.key !== 'hired' && c.key !== 'resigned');
    const switched = measures.length > 0 || rule !== null;
    if (rule) { next.base = `rule:${rule}`; next.rule = { id: rule, params: ruleParams(rule, ruleDays, cash?.r ?? null, every) }; } else if (measures.length) {
      next.base = MEASURES[measures[0]].base;
      if (next.base !== before.base) next.rule = plan.rule;
    }
    const id = next.base.startsWith('rule:') ? next.base.slice(5) : null;
    const base = id ? ruleBase(id) : baseOf(next);
    // 견주는 말은 새로 견주거나 볼 값, 나눌 기준, 법인을 바꾸면 이어 쓰지 않는다
    const versusBefore = before.than || before.gap;
    const unpair = (): void => { next.than = undefined; next.gap = undefined; next.measures = next.measures.slice(0, 1).map((k) => k.replace(ONLY, '')); };
    const alone = '앞 질문에서 견준 기준은 빼고 보았습니다.';
    if (versusBefore && (versus.on || switched || compare || list0 || (now.entities.length && (before.than?.dim || /^only:entity=/.test(before.measures[0]))))) {
      unpair();
      if (!versus.on && !switched) next.notes.push(alone);
    }
    if (next.compare === 'with' && now.period) { next.compare = undefined; next.against = undefined; }
    if (now.against) next.against = now.against;
    const extra = emptyPlan();
    extra.base = next.base;
    if (id && next.rule) { next.rule.params = { ...next.rule.params, ...ruleParams(id, ruleDays ?? days?.n ?? null, cash?.r ?? null, every && (free || !before.entities.length)) }; extra.rule = next.rule; days = null; }
    readSlots(extra, base);
    // '지난달 매출' 뒤의 '작년에는?'은 한 해로도, 작년 같은 달로도 읽힌다. 한 해로 답하고 다른 쪽을 묻는 법을 알린다
    if (now.period?.unit === 'year' && before.period && !before.assumed && !measures.length && /^(?:month|quarter)$/.test(before.period.unit)) {
      const [y, m] = [now.period.from.slice(0, 4), +before.period.from.slice(5, 7)];
      next.notes.push(`${now.period.say} 한 해를 모두 보았습니다. 앞에서 본 때와 견주려면 '${y}년 ${before.period.unit === 'month' ? `${m}월` : `${Math.ceil(m / 3)}분기`}은?'이라고 물어봐 주세요.`.replace('분기은', '분기는').replace("분기는?'이라고", "분기는?'이라고"));
    }
    if (now.period) { next.period = next.due && now.period.end >= env.today && now.period.unit !== 'range' ? { ...now.period, to: now.period.end } : now.period; next.assumed = undefined; if (next.due) next.due = now.period.end < env.today ? 'past' : 'next'; }
    if (fresh && next.base === 'risk_alerts' && next.period && !next.assumed) next.by = 'found';
    if (now.entities.length) { next.entities = now.entities; next.etype = undefined; next.without = now.without; }
    if (now.etype) { next.etype = now.etype; next.entities = []; next.without = now.without; }
    if (now.without && !now.entities.length && !now.etype) {
      next.without = [...new Set([...(next.without ?? []), ...now.without])];
      if (next.entities.length) {
        next.entities = next.entities.filter((c) => !next.without?.includes(c));
        if (!next.entities.length) refused.push(`${now.without.map((c) => env.entities.find((e) => e.entity_code === c)?.short_name ?? c).join(', ')} 빼고`);
        next.without = undefined;
      }
    }
    if (now.entities.length === 1) next.dims = next.dims.filter((d) => d !== 'entity');
    // 새로 말한 조건은 더하고, 같은 기준의 값은 바꾼다
    next.conds = [...next.conds.filter((c) => !extra.conds.some((x) => x.key === c.key || RIVALS.some((g) => g.includes(x.key) && g.includes(c.key))) && !(extra.conds.some((x) => x.key.startsWith('overdue')) && c.key.startsWith('overdue')) && !(c.key === 'unsettled' && extra.conds.some((x) => x.key === 'unsettled_n'))), ...extra.conds];
    next.values = [...next.values.filter((v) => !extra.values.some((x) => x.dim === v.dim)), ...extra.values];
    next.names = [...next.names.filter((v) => !extra.names.some((x) => x.dim === v.dim)), ...extra.names];
    // 한 가지만 골랐으면 그 기준으로 나눈 표는 한 줄뿐이다
    next.dims = next.dims.filter((d) => !extra.values.some((v) => v.dim === d && !v.not) || extra.values.filter((v) => v.dim === d).length > 1);
    // 이번에 말한 조건을 이 자료에 걸 수 없으면 앞 질문의 조건처럼 버리지 않고 알린다
    if (!id) for (const w of [...extra.conds.filter((c) => !COND[c.key].on[next.base]).map((c) => c.say ?? condSay(c)), ...extra.values.filter((v) => !base.dims[v.dim] && !VALUES.some((x) => x.dim === v.dim && x.value === v.value && x.on[next.base])).map((v) => v.say), ...extra.names.filter((n) => !base.dims[n.dim]).map((n) => n.say)]) refused.push(w);
    if (extra.limits.length) next.limits = [...next.limits.filter((l) => !extra.limits.some((x) => x.kind === l.kind)), ...extra.limits];
    if (switched && next.base !== before.base) {
      // 새 자료에 없는 조건은 버리고 그렇다고 알린다
      const lost: string[] = [];
      next.conds = next.conds.filter((c) => COND[c.key].on[next.base] || (lost.push(condSay(c)), false));
      next.values = next.values.filter((v) => VALUES.some((w) => w.dim === v.dim && w.value === v.value && w.on[next.base]) || (lost.push(v.say), false));
      next.names = next.names.filter((n) => base.dims[n.dim] || (lost.push(n.say), false));
      next.dims = next.dims.filter((d) => base.dims[d]);
      next.limits = extra.limits;
      if (lost.length) next.notes.push(`앞 질문의 '${lost.join("', '")}' 조건은 이 자료에 걸 수 없어 뺐습니다.`);
    }
    // 기준: 시간 기준끼리, 그 밖의 기준끼리 바꾼다
    const asked = by.map((ks) => pickDim(ks, base));
    const person = whoDim(base);
    if (person && !asked.length) asked.push(person);
    const unit = top?.unit && UNIT_DIMS[top.unit] ? UNIT_DIMS[top.unit].find((k) => base.dims[k] && !base.dims[k]?.quiet) : undefined;
    if (!asked.length && (ranked || asks) && headNoun.length) { const h = headNoun.map((x) => x.key.split(',') as DimKey[]).reverse().find((ks) => ks.some((k) => base.dims[k])); if (h) asked.push(pickDim(h, base)); }
    if (!asked.length && unit && next.kind === 'agg' && !next.dims.length) asked.push(unit);
    if (!asked.length && asks) { const d = UNIT_DIMS[asks].find((k) => base.dims[k] && !base.dims[k]?.quiet); if (d) asked.push(d); }
    if (asked.length) {
      const oldTime = next.dims.filter(isTime); const oldOther = next.dims.filter((d) => !isTime(d));
      const time = asked.filter(isTime); const other = asked.filter((d) => !isTime(d));
      // '한 달에 200만 원 넘게 쓴 직원' 뒤의 '부서별로'도 한 달씩 모아 본다
      if (!time.length && other.length && next.lap) time.push(next.lap);
      const keepOther = !other.length && (oldTime.length > 0 || next.entities.length > 1) && oldOther.length > 0;
      next.dims = [...time, ...(other.length ? other : keepOther ? oldOther : [])].slice(0, 2);
      if (next.kind === 'list') next.kind = 'agg';
      if (!top) { next.top = undefined; next.topPct = undefined; }
      if (!ranked) next.sort = undefined;
      if (next.share && !next.dims.some((d) => !isTime(d))) next.share = undefined;
    } else if (trend && !next.dims.some(isTime)) { next.dims = [timeUnit(next, base.dateType === 'month'), ...next.dims.filter((d) => next.entities.length > 1 && d === 'entity')]; next.kind = 'agg'; next.top = undefined; next.topPct = undefined; next.sort = undefined; }
    if (lap && base.dims[lap] && base.dateType !== 'month') { const who = next.dims.filter((d) => !isTime(d)).slice(0, 1); if (!who.length && next.base === 'card_transactions') who.push('emp'); next.dims = [lap, ...who]; next.kind = 'agg'; next.compare = undefined; next.share = undefined; next.top = undefined; next.topPct = undefined; next.lap = who.length ? lap : undefined; }
    // 견줄 기준을 가진 것과 다른 것으로 나누면 그 기준은 더 쓸 수 없다. 두 값의 차이는 무엇으로 나누어도 볼 수 있다
    if (next.than && !versus.on && (next.dims.length !== 1 || (next.than.dim && next.dims[0] !== next.than.dim) || (isTime(next.dims[0]) && !before.dims.some(isTime)))) { next.than = undefined; if (!next.gap) next.notes.push(alone); }
    if (next.compare === 'with' && next.period && next.against && !now.period && (trend || asked.some(isTime))) {
      next.period = { from: next.against.from, to: next.period.to, end: next.period.end, unit: 'range', say: `${next.against.say}부터 ${next.period.say}까지` };
      next.compare = undefined; next.against = undefined;
      next.notes.push('두 기간 사이도 함께 보았습니다.');
    }
    // 한 달만 보던 질문을 월별로 나누면 한 줄뿐이라 기간을 넓힌다
    if (asked.some((d) => d === 'month' || d === 'quarter') && !now.period && next.period && (next.period.unit === 'month' || next.period.unit === 'day' || next.period.unit === 'week')) { next.period = null; next.assumed = undefined; }
    if (top) { next.top = top.pct ? undefined : top.n; next.topPct = top.pct; if (top.asc) next.sort = 'asc'; else if (next.kind === 'agg' && next.sort !== 'asc') next.sort = 'desc'; }
    if ((ranked || rankText) && next.sort !== 'delta_up' && next.sort !== 'delta_down') next.sort = small ? 'asc' : 'desc';
    if (shareWord) next.share = next.dims.some((d) => !isTime(d)) ? 'each' : true;
    if (compare) { next.compare = compare; next.kind = 'agg'; next.dims = next.dims.filter((d) => !isTime(d)); }
    if ((list0 || (top?.unit === '건' && rankText && base.amount && next.kind === 'agg')) && !asked.length) { next.kind = 'list'; next.dims = []; next.share = undefined; next.compare = undefined; next.limits = next.limits.filter((l) => l.on === 'row' || l.on === 'value'); }
    else if (extra.conds.length + extra.values.length + extra.names.length + extra.limits.length === 0 && (countWord || totalWord) && next.kind === 'list') next.kind = 'agg';

    if (totalWord && !asked.length && !trend) next.dims = [];
    const sides = next.gap && !switched ? next.measures.map((k) => ONLY.exec(k)?.[0] ?? '') : [];
    if (sides.length && !/금액(?:으로|별|순)|액수/.test(text)) { /* '몇 명이야'는 앞에서 견준 것을 그대로 두고 센 수를 다시 말하면 된다 */ } else if (switched || countWord || totalWord || avgWord || per || byOne || (next.kind === 'agg' && before.kind === 'list') || /금액(?:으로|별|순)|액수/.test(text)) {
      if (!measures.length && !rule) measures = before.measures.length ? before.measures.map((k) => plainKey(k.replace(ONLY, '')).replace(/^rule_.*/, '')).filter(Boolean) : [];
      if (!measures.length && base.sum && !next.base.startsWith('rule:')) measures = [base.sum];
      if (/금액/.test(text) && base.sum && measures[0] === base.count) measures = [base.sum];
      // '법인당 매출' 뒤의 '매입은?'은 법인당 매입액을 묻는 말이다. 같은 셈을 할 수 없는 값이면 그 값만 보인다
      const kept = bareTopic && switched && !rule && !byOne && !per && !avgWord && !countWord && !totalWord ? before.measures[0] ?? '' : '';
      const d = /(?:^|:)each:(\w+):/.exec(kept)?.[1] as DimKey | undefined;
      if (d) byOne = { keys: [d], say: '' };
      per = (/^per:(\w+):/.exec(kept)?.[1] as PerUnit | undefined) ?? per;
      next.measures = pickMeasures(next, base);
      if (kept && per && !next.measures[0]?.startsWith('per:')) per = null;
      if (kept.startsWith('avg:') && next.measures.length === 1 && /^SUM\(/.test(MEASURES[next.measures[0]]?.sql ?? '')) next.measures = [`avg:${next.measures[0]}`];
      if (sides[0] && sides[1]) next.measures = sides.map((s) => `${s}${next.measures[0]}`);
    } else if (next.kind === 'list') next.measures = next.measures.slice(0, 1);
    if (versus.on) {
      if (versus.ref || versus.mates) { extra.dims = by.length ? [pickDim(by[0], base)] : []; pairUp(extra, base); if (extra.dims.length) next.dims = extra.dims; next.names = extra.names.length ? next.names : next.names.filter((n) => n.dim !== next.dims[0]); }
      if (versus.than?.dim === 'entity') { next.dims = ['entity']; next.entities = []; next.kind = 'agg'; }
      if (versus.split && next.measures.length > 1) next.measures = next.measures.slice(0, 1);
      settleVersus(next);
    }
    reason = finish(next, env, { delta, rate, small, ranked: ranked || !!rankText, recent, compareUnit, unitTop: top?.unit ?? null, oldest, newest, keep: true }) ?? reason;

    const changed = JSON.stringify({ ...next, notes: [] }) !== JSON.stringify({ ...before, notes: [] });
    if (days) unknown.push(`${days.n}일`);
    const no = refusal(next);
    if (no) return { ...no, plan: changed ? no.plan : null };
    const heard = hits.length || by.length || now.period || now.entities.length || top || countWord || totalWord || useNames.length || ranked || shareWord || trend || /다시|그래프|차트|표로|보여/.test(text);
    if (!changed && !heard) return { type: 'unknown', words: [], plan: next };
    if (!changed && !/다시|그래프|차트|표로|보여/.test(text)) next.notes.push('앞 질문과 같은 답입니다. 바꾸어 볼 기간이나 법인, 나눌 기준을 말씀해 주세요.');
    return { type: 'plan', plan: next, followed: true };
  }
}

interface Mate { say: string; at: number; dims: { dim: NameUse['dim']; names: string[] }[] }
/** 견줄 수 있는 말이 적힌 자리. than이면 뒤에 '보다'가 붙었다 */
interface Party { at: number; end: number; codes?: string[]; name?: Mate; hit?: Hit; than?: true }
interface Versus {
  /** 견주는 말을 읽었다 */
  on?: true;
  /** 한 줄에 나란히 놓을 두 쪽. 측정값 앞에 붙인다 */
  split?: string[];
  /** 견줄 측정값 둘 */
  order?: [string, string];
  than?: Plan['than'];
  gap?: true;
  /** 견줄 기준이 된 이름. 자료가 정해져야 거래처인지 가맹점인지 안다 */
  ref?: Mate;
  /** 서로 견줄 이름 둘. 뒤의 것이 기준이다 */
  mates?: [Mate, Mate];
  /** 'A가 B보다'라고 해서 A가 큰 줄만 고른다 */
  over?: true;
  /** 금액을 말하지 않고 많고 적음을 물었다 */
  tally?: true;
}
/** 견줄 한쪽만 본다는 표시 */
const ONLY = /^only:[^:]*:/;
const TIME_WORD: Record<string, DimKey> = { 달: 'month', 분기: 'quarter', 해: 'year', 날: 'day', 주: 'week', 요일: 'weekday', 시간대: 'hour' };
/** 두 글에서 마지막으로 달라진 자리의 끝 */
const lastChange = (a: string, b: string): number => { for (let i = Math.min(a.length, b.length) - 1; i >= 0; i -= 1) if (a[i] !== b[i]) return i + 1; return 0; };

/** 건수를 묻는 말과, 금액과 건수를 나란히 적은 말 */
const COUNTING = /건수|횟수|몇 ?건/;
const BOTH = new RegExp(`(?:금액|액수|얼마|(?<=[가-힣])액)(?:이|을|를|은|는)? ?${JOIN}? ?(?:그리고 ?)?(?:${COUNTING.source})|(?:${COUNTING.source})(?:이|을|를|은|는)? ?${JOIN} ?(?:그리고 ?)?(?:[가-힣]{1,6} ?)?(?:금액|액수|얼마|(?<=[가-힣]{2})액)`);
/** 기준의 이름에 든 자료 이름: '반품 사유별'의 반품, '휴가 종류별'의 휴가 */
function topicOf(text: string, keys: DimKey[]): string | null {
  for (const m of Object.values(MEASURES)) for (const w of m.loose ?? []) if (new RegExp(`^(?:${wordRegex(w).source}) `).test(text) && keys.some((k) => BASES[m.base]?.dims[k])) return m.key;
  return null;
}
/** '오전', '오후'만 말한 것 */
const halfDay = (t: Reading): [number, number] | null => { const m = t.take(/(?<![가-힣])(오전|오후)(?: ?(?:시간대?|중))?(?:에|의)?(?= |$|\u0001)/); return m && (m[1] === '오전' ? [0, 12] : [12, 24]); };
const isMasterOf = (base: string): boolean => ['vendors', 'customers', 'employees'].includes(base);
/** '바른결 송장'처럼 서류 이름으로 끝나면 합계가 아니라 그 서류들을 보자는 말이다 */
const PAPER = /(?:송장|전표|발주서?|수주|계약서?|이체|거래) ?(?:들|을|를|은|는|만|좀)* ?(?:보여|찾아|조회|알려)?[가-힣 ]*[?.]?$/;
/** 지표의 뜻에 이미 들어 있는 조건 */
const RULE_HAS: Record<string, string[]> = {
  'ITG-01': ['active_account', 'resigned'], 'ITG-02': ['active_account'], 'ITG-03': ['active_account', 'unused_account'], 'HRM-01': ['resigned'], 'CRD-11': ['resigned'], 'P2P-06': ['self_approved'], 'R2R-04': ['self_approved', 'no_approval', 'manual'],
  'O2C-04': ['no_approval'], 'P2P-09': ['new_vendor'], 'P2P-10': ['closed_vendor'], 'CMP-01': ['subcontract', 'overdue'], 'CMP-03': ['related'], 'CRD-08': ['unsettled', 'no_receipt'], 'CTR-02': ['expiring'],
};
/** 대장 자료에서 한 줄이 뜻하는 것 */
const MASTER_DIM: Record<string, DimKey> = { vendors: 'vendor', customers: 'customer', employees: 'emp' };
/** 매출에서 '거래처'라고 하면 고객을, 매입에서 '고객'이라고 하면 거래처를 뜻한다 */
const SWAP: Partial<Record<DimKey, DimKey>> = { vendor: 'customer', customer: 'vendor' };
const pickDim = (ks: DimKey[], base: ReturnType<typeof baseOf>): DimKey => ks.find((k) => base.dims[k]) ?? ks.map((k) => SWAP[k]).find((k): k is DimKey => !!k && !!base.dims[k]) ?? ks[0];
/** 함께 걸면 남는 것이 없는 조건들. 이어 물을 때 한쪽을 말하면 다른 쪽을 바꾼다 */
const RIVALS = [['abroad', 'domestic'], ['workday', 'weekend', 'holiday', 'public_holiday']];
/** 추이를 어떤 간격으로 볼지 */
function timeUnit(p: Plan, monthly: boolean): DimKey {
  if (monthly || !p.period) return 'month';
  const n = diffDays(p.period.from, p.period.to) + 1;
  return n <= 35 ? 'day' : n <= 62 ? 'week' : 'month';
}

/** '한 달에 200만 원 넘게 쓴 직원'의 한 달처럼, 보는 기간이 아니라 값을 모으는 단위. 뒤에 넘겨야 할 값이 있을 때만 그렇게 읽는다 */
const LAP_BAR = '[^\\d\\u0001]{0,16}?\\d[\\d,.]*(?:만|억|천|백|조)*(?: ?\\d+ ?만)? ?(?:원|번|회|건|차례|시간) ?(?:이상|넘|초과|을 ?넘|를 ?넘|이하|미만|쓴|한|결제|사용|지급|긁)';
const LAP = new RegExp(`(?<![가-힣0-9])(?<!(?:이번|지난|저번|최근|직전|전|올|첫|마지막|월) ?)(?:(하루|한 ?달|한 ?주|일주일|한 ?분기|한 ?해)(?! ?(?:이상|넘|이내|안(?!에)|지난|지나|전|뒤|만에|초과|늦|연체|평균))|(1 ?일|1 ?개월|1 ?달|1 ?주일?|1 ?분기|1 ?년)(?=에|동안))(?:에만?|동안(?:에)?|안에|사이에?|치|간)?(?![가-힣])(?= ?(?:${LAP_BAR}|[^\\d\\u0001]{0,16}?(?:가장|제일) ?(?:많|큰|크)))|(?<![가-힣0-9])월 ?(?=\\d[\\d,.]*(?:만|억|천|백)+ ?원 ?(?:이상|넘|초과|을 ?넘))`);
const lapUnit = (w: string): PerUnit => (/주/.test(w) ? 'week' : /달|월/.test(w) ? 'month' : /분기/.test(w) ? 'quarter' : /해|년/.test(w) ? 'year' : 'day');

interface Hints { oldest?: boolean; newest?: boolean; delta: Plan['sort']; rate?: boolean; small: boolean; ranked: boolean; recent: boolean; compareUnit: Period['unit'] | null; unitTop: string | null; keep?: boolean }
/** 기간, 순서처럼 말하지 않은 것을 정한다. 정한 것은 답에 밝힌다 */
function finish(p: Plan, env: ParseEnv, h: Hints): string | undefined {
  const m = p.measures[0] ? measureOf(p.measures[0], p.base) : undefined;
  const base = baseOf(p, m);
  const { today } = env;
  if (p.kind === 'list') { p.dims = []; p.share = undefined; p.compare = undefined; p.than = undefined; p.gap = undefined; p.measures = p.measures.map((k) => k.replace(ONLY, '')); }
  if (p.compare !== 'with') p.against = undefined;
  // 법인별로 나눈 줄에서 법인 수로 다시 나누면 그 법인의 합계다. 부서나 거래처도 법인마다 따로 있어 한 줄이 한 법인이다
  p.measures = p.measures.map((k) => { const d = /(?:^|:)each:(\w+):/.exec(k)?.[1] as DimKey | undefined; return d && (p.kind === 'list' || p.dims.includes(d) || (d === 'entity' && p.dims.some((x) => DIMS[x].local))) ? k.replace(`each:${d}:`, '') : k; });
  if (p.compare && p.dims.some(isTime)) p.notes.push(`기간끼리 견준 값이라 ${DIMS[p.dims.find(isTime) as DimKey].label}별로는 나누지 못했습니다.`);
  if (p.compare && p.dims.some(isTime)) p.dims = p.dims.filter((d) => !isTime(d));
  // 월말 잔액은 분기나 연으로 더할 수 없다
  if (m?.latest && p.dims.some((d) => d === 'quarter' || d === 'year')) { p.dims = p.dims.map((d) => (d === 'quarter' || d === 'year' ? 'month' : d)); p.notes.push(`${josa(m.label, '은', '는')} 월말 값이라 달마다 보았습니다.`); }
  if (m?.perEntity && !p.dims.includes('entity') && p.entities.length !== 1) { p.dims = [...p.dims.slice(0, 1), 'entity']; p.notes.push('법인끼리 더하거나 평균 낼 수 없는 값이라 법인별로 보았습니다.'); }

  // '올해 등록한 거래처 수'는 거래한 때를 따로 말하지 않았으면 등록한 날이 곧 기간이다
  const born = p.conds.find((c) => c.span && !c.not && MADE[c.key as MadeKey]?.master === p.base);
  if (born?.span?.from && p.base !== 'employees' && (!p.period || p.assumed || (p.period.from === born.span.from && p.period.to === born.span.to))) {
    p.period = born.span;
    p.assumed = undefined;
    if (p.base === 'contracts') p.by = 'signed';
    p.conds = p.base === 'contracts' ? p.conds.filter((c) => c !== born) : p.conds.map((c) => (c === born ? { key: 'fresh' } : c));
  }

  // 이름만 적은 기간의 모든 자료를 볼지, 지금 상태를 볼지
  // 직원 수와 매출처럼 지금을 세는 값과 기간에 쌓이는 값을 함께 물었으면 쌓이는 값에는 기간이 있어야 한다
  const all = p.measures.map((k) => measureOf(k, p.base));
  const flows = all.length > 1 && all.some((x) => !x.now && !x.latest);
  // 달마다 센 직원 수에는 볼 기간이 있어야 한다
  const each = p.dims.some(isTime) && all.some((x) => standing(x, p));
  const now = !p.due && !each && (p.conds.some((c) => COND[c.key].now) || p.base.startsWith('rule:') || (p.base === 'contracts' && p.conds.length > 0) || contractState(p) || (!flows && (!!m?.now || isMasterOf(p.base) || p.base === 'user_accounts' || p.base === 'user_roles'))) && m?.key !== 'hire_count';
  if (p.compare) {
    if (!p.period || p.assumed) {
      const cur = monthOf(today);
      const u = h.compareUnit ?? 'month';
      const last = base.dateType === 'month' ? lastMonth(env, base.table, base.date as string) : null;
      p.period = last && u !== 'year' ? monthPeriod(last, today) : u === 'quarter' ? quarterOf(today) : u === 'year' ? { from: `${today.slice(0, 4)}-01-01`, to: last ? endOf(last) : today, end: last ? endOf(last) : `${today.slice(0, 4)}-12-31`, unit: last ? 'range' : 'year', say: '올해' } : u === 'week' ? readPeriod(new Reading('이번 주'), today) : u === 'day' ? readPeriod(new Reading('어제'), today) : monthPeriod(cur, today, '이번 달');
      p.assumed = undefined;
    }
  } else if (!p.period && base.date && !now && !(m?.latest && !p.dims.some(isTime))) { p.period = recentMonths(12, today); p.assumed = true; }
  else if (p.assumed && now) { p.period = null; p.assumed = undefined; }
  // 분기로 볼 때 앞 분기가 잘리지 않게
  if (p.assumed && p.period && p.dims.includes('quarter')) p.period = p.due === 'next' ? comingQuarters(p.period) : p.due ? p.period : recentQuarters(today);
  else if (p.assumed && p.period && !p.due && !p.dims.includes('quarter') && p.period.say !== '최근 12개월') p.period = recentMonths(12, today);
  // '올해 신규 거래처'는 올해 등록한 거래처다. 최근 180일이라는 기본값을 함께 걸면 상반기에 등록한 곳이 빠진다
  if (p.period && !p.assumed && ['vendors', 'customers'].includes(p.base)) p.conds = p.conds.map((c) => (c.key === 'new_vendor' || c.key === 'new_customer' ? { key: 'fresh' } : c));

  if (p.period && !p.assumed && base.date && !p.base.startsWith('rule:')) {
    const first = firstDate(env, base.table, base.date);
    const from = p.compare ? rivalOf(p).from : p.period.from;
    if (first && monthOf(from) < monthOf(first)) {
      const back = p.compare !== 'with' && (p.compare === 'yoy' || p.period.unit === 'year') ? 12 : 0;
      const start = back ? monthStart(addMonths(monthOf(first), back)) : null;
      if (start && start <= p.period.to) {
        // 한쪽은 한 해, 다른 쪽은 석 달 치면 몇 배로 늘어난 것처럼 보인다. 두 쪽 모두 자료가 있는 달만 견준다
        p.compare = 'yoy';
        p.period = { ...p.period, from: start, end: p.period.to, unit: 'range', say: `${monthKo(start)}부터 ${dateKo(p.period.to, start)}까지` };
        p.lead = `자료가 ${monthKo(first)}부터 있어, 두 해 모두 자료가 있는 기간으로 맞춰 비교했습니다.`;
      } else if (p.compare) {
        const before = rivalOf(p);
        p.lead = before.to < first ? `자료가 ${monthKo(first)}부터 있어 ${josa(periodText(before, today), '과', '와')}는 비교할 수 없습니다.` : `자료가 ${monthKo(first)}부터 있어 비교할 기간은 일부만 들어 있습니다. 늘고 준 값을 그대로 읽으시면 안 됩니다.`;
      }
      else p.notes.push(`자료가 ${monthKo(first)}부터 있어 그 앞의 값은 들어 있지 않거나 일부만 들어 있습니다.`);
    }
  }

  // 나간 사람의 기록이 없는 때의 직원 수는 지금 남아 있는 사람만 센 것이다
  if (p.period && p.measures.includes('headcount') && standing(measureOf('headcount', p.base), p)) {
    const first = firstDate(env, 'employees', 'u.resign_date', "resign_date <> ''");
    const from = p.compare ? rivalOf(p).to : p.dims.some(isTime) ? p.period.from : p.period.to;
    if (first && monthOf(from) < monthOf(first)) p.notes.push(`퇴사한 기록이 ${monthKo(first)}부터 있어, 그 앞의 직원 수는 실제보다 적을 수 있습니다.`);
  }
  p.newest = h.newest && p.kind === 'list' ? true : undefined;
  if (h.oldest && p.kind === 'list') p.sort = 'oldest';
  else if (h.delta && p.compare) { p.sort = h.delta; p.rate = h.rate || undefined; }
  else if (!h.keep || !p.sort) {
    const late = p.conds.some((c) => c.key.startsWith('overdue'));
    const big = p.limits.some((l) => l.on !== 'count');
    if (h.small) p.sort = 'asc';
    else if (p.sort !== 'asc') p.sort = h.ranked || ((p.top || p.topPct) && (h.unitTop !== '건' || p.kind === 'agg') && !h.recent) ? 'desc' : p.kind === 'list' ? (h.recent || !(big || late || m?.now) ? 'recent' : 'desc') : big ? 'desc' : undefined;
  }
  if (p.kind === 'list' && isMasterOf(p.base) && p.sort === 'recent' && !h.recent) p.sort = undefined;
  p.per = undefined;
  return p.measures[0]?.startsWith('per:') ? cutPer(p, env) : undefined;
}

/** '하루', '월'처럼 평균을 낼 때 나눌 단위 */
const perUnit = (w: string): PerUnit => (/^(하루|일일?)$/.test(w) ? 'day' : /주/.test(w) ? 'week' : /분기/.test(w) ? 'quarter' : /연|해/.test(w) ? 'year' : 'month');
const PER_NAME: Record<PerUnit, [count: string, say: string]> = { day: ['일', '하루 평균'], week: ['주', '주 평균'], month: ['개월', '월평균'], quarter: ['개 분기', '분기 평균'], year: ['개년', '연평균'] };
/** 평균을 낼 기간을 온전히 끝난 단위로 맞춘다. 진행 중인 달을 넣으면 평균이 작아진다. 낼 수 없으면 까닭을 돌려준다 */
function cutPer(p: Plan, env: ParseEnv): string | undefined {
  const [, u, , ...rest] = p.measures[0].split(':');
  const unit = u as PerUnit;
  const [count, name] = PER_NAME[unit];
  const base = baseOf(p, measureOf(rest.join(':'), p.base));
  if (p.dims.some(isTime) || p.compare) return `${josa(name, '은', '는')} 때로 나누거나 앞 기간과 견주어 보여 드릴 수 없습니다. 법인이나 부서로 나누거나 기간만 적어 다시 물어봐 주세요.`;
  if (unit === 'day' && p.conds.some((c) => ['weekend', 'holiday', 'public_holiday'].includes(c.key))) return '주말이나 휴일만 골라 하루 평균을 내는 일은 아직 하지 못합니다. 합계나 건수로 물어봐 주세요.';
  if (base.dateType === 'month' && (unit === 'day' || unit === 'week')) return `${josa(base.noun, '은', '는')} 달마다 한 번 들어오는 자료라 ${josa(name, '을', '를')} 낼 수 없습니다. 월평균으로 물어봐 주세요.`;
  const first = firstDate(env, base.table, base.date as string);
  const last = base.dateType === 'month' ? lastMonth(env, base.table, base.date as string) : null;
  const q = (d: string): number => Math.floor((+d.slice(5, 7) - 1) / 3) * 3 + 1;
  const startOf = (d: string): string => (unit === 'day' ? d : unit === 'week' ? weekStart(d) : unit === 'month' ? monthStart(d) : unit === 'quarter' ? `${d.slice(0, 4)}-${String(q(d)).padStart(2, '0')}-01` : `${d.slice(0, 4)}-01-01`);
  const endOfUnit = (s: string): string => (unit === 'day' ? s : unit === 'week' ? addDays(s, 6) : monthEnd(addMonths(s, unit === 'month' ? 0 : unit === 'quarter' ? 2 : 11)));
  let from = p.period?.from ?? first?.slice(0, 10) ?? env.today;
  // 자료가 달의 첫 며칠 뒤에 시작해도 그 달은 온전한 달로 본다
  if (first && first.slice(0, 10) > from) from = unit !== 'day' && diffDays(startOf(first.length === 7 ? monthStart(first) : first.slice(0, 10)), first.length === 7 ? monthStart(first) : first.slice(0, 10)) <= 5 ? startOf(first.length === 7 ? monthStart(first) : first.slice(0, 10)) : first.length === 7 ? monthStart(first) : first.slice(0, 10);
  const until = [p.period?.to ?? env.today, last ? monthEnd(last) : addDays(env.today, -1)].sort()[0];
  let s = startOf(from) === from ? from : addDays(endOfUnit(startOf(from)), 1);
  const start = s;
  let n = 0;
  for (; endOfUnit(s) <= until; s = addDays(endOfUnit(s), 1)) n += 1;
  if (!n) return `물으신 기간에는 온전히 끝난 ${{ day: '날', week: '주', month: '달', quarter: '분기', year: '해' }[unit]}가 없어 ${josa(name, '을', '를')} 낼 수 없습니다. 기간을 넓혀 다시 물어봐 주세요.`.replace(/(날|달)가/, '$1이');
  const to = addDays(s, -1);
  const say = `${dateKo(start)}부터 ${dateKo(to, start)}까지`;
  p.measures = [`per:${unit}:${n}:${rest.join(':')}`];
  p.per = { unit, n, period: { from: start, to, end: to, unit: 'range', say } };
  p.notes.push(`${n}${josa(count, '으로', '로')} 나눈 ${name}입니다.`);
  return undefined;
}
/** 앞에서 본 기간의 바로 앞('그 전달', '그 전은?'). 앞 기간이 없거나 단위가 다르면 읽은 말만 돌려준다 */
function readBack(t: Reading, prev: Plan | null, today: string): { period?: Period; word?: string } {
  const m = t.take(/(?<![가-힣])그 ?(?:바로 ?)?(전|앞|이전|다음) ?(달|분기|반기|해|년도?|연도|주|날|기간)(?=(?:의|은|는|에|엔|에는|이|도|과|와|보다)*(?: |$))|(?<![가-힣])그 ?(전|앞|이전)(?=(?:은|는|엔|에는|에)?(?: |$))/);
  if (!m) return {};
  const p = prev?.period;
  const unit = m[2] ? ({ 달: 'month', 분기: 'quarter', 반기: 'half', 주: 'week', 날: 'day', 기간: p?.unit } as Record<string, string | undefined>)[m[2]] ?? 'year' : p?.unit;
  if (!p || prev?.assumed || m[1] === '다음' || unit !== p.unit) return { word: m[0].trim() };
  const e = earlier({ ...p, to: p.end > today && p.unit === 'range' ? p.to : p.end }, 'prev');
  // 다시 물었을 때도 같은 날로 읽히는 말로 적는다
  return { period: { ...e, to: e.end, say: ['month', 'quarter', 'year'].includes(e.unit) ? e.say : e.unit === 'half' ? `${e.from.slice(0, 4)}년 ${e.from.slice(5, 7) === '01' ? '상' : '하'}반기` : e.from === e.to ? dateKo(e.from) : `${dateKo(e.from)}부터 ${dateKo(e.end, e.from)}까지` } };
}
/** 우리말로 부르는 명절과 기념일. 뒤의 이름은 휴일표에 적힌 것이다 */
const FEAST: [string, string][] = [['추석|한가위', '추석 연휴'], ['설날|구정|설(?= ?(?:연휴|명절))', '설 연휴'], ['크리스마스|성탄절', '성탄절'], ['삼일절|3\\.?1절', '삼일절'], ['어린이날', '어린이날'], ['부처님 ?오신 ?날|석가 ?탄신일', '부처님오신날'], ['현충일', '현충일'], ['광복절', '광복절'], ['개천절', '개천절'], ['한글날', '한글날'], ['신정|새해 ?첫 ?날', '신정']];
/** '추석 연휴', '작년 크리스마스'를 휴일표의 날짜로 바꾼다. 연휴는 앞뒤로 이어진 주말과 대체공휴일까지 본다 */
function readFeast(t: Reading, env: ParseEnv): { period: Period; word: string } | { why: string; word: string } | null {
  for (const [words, name] of FEAST) {
    const m = t.take(new RegExp(`(?:((?:20)?\\d{2} ?년|재작년|작년|지난 ?해|올해|금년|지난) ?(?:의 ?)?)?(?<![가-힣])(${words})( ?(?:연휴|명절))?(?: ?(?:기간|당일|때|날|휴일))?(?: ?(?:동안|중에?))?(?:에는|에도|에|의|은|는|과|와|이랑|랑|하고|보다)?(?= |$|\u0001)`));
    if (!m) continue;
    const y = +env.today.slice(0, 4);
    const year = !m[1] || m[1] === '지난' ? null : /재작년/.test(m[1]) ? y - 2 : /작년|지난/.test(m[1]) ? y - 1 : /올해|금년/.test(m[1]) ? y : +(/\d+/.exec(m[1]) as RegExpExecArray)[0].padStart(4, '20');
    const word = `${m[2]}${m[3] ?? ''}`;
    const all = env.mart.all<{ d: string; n: string }>("SELECT holiday_date AS d, holiday_name AS n FROM holidays WHERE country = 'KR' ORDER BY 1");
    const days = all.filter((x) => x.n === name && (year ? x.d.startsWith(String(year)) : x.d <= env.today)).map((x) => x.d);
    const from0 = year ? days[0] : days.length ? days.filter((d) => diffDays(d, days[days.length - 1]) < 10)[0] : undefined;
    if (!from0) return { word, why: `${year ? `${year}년 ` : ''}${josa(word, '이', '가')} 며칠인지 휴일표에서 찾지 못했습니다. 날짜를 직접 적어 물어봐 주세요.` };
    if (from0 > env.today) return { word, why: `${year}년 ${josa(word, '은', '는')} 아직 오지 않았습니다. 지난 때로 바꾸어 물어봐 주세요.` };
    let [a, b] = [from0, all.filter((x) => x.n === name && x.d >= from0 && diffDays(from0, x.d) < 10).at(-1)?.d ?? from0];
    if (m[3] || / 연휴$/.test(name)) {
      const off = (d: string): boolean => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()) || all.some((x) => x.d === d);
      while (off(addDays(a, -1))) a = addDays(a, -1);
      while (off(addDays(b, 1))) b = addDays(b, 1);
    }
    return { word, period: { from: a, to: b > env.today ? env.today : b, end: b, unit: a === b ? 'day' : 'range', say: `${a.slice(0, 4)}년 ${word}`, feast: word } };
  }
  return null;
}
const firstDate = (env: ParseEnv, table: string, date: string, only = '1 = 1'): string | null => env.mart.get<{ m: string | null }>(`SELECT min(${date.split('.')[1]}) AS m FROM ${table} WHERE entity_code IN (SELECT value FROM json_each(:codes)) AND ${only}`, { codes: JSON.stringify(env.codes) })?.m ?? null;
const endOf = (m: string): string => { const n = addMonths(m, 1); return new Date(Date.UTC(+n.slice(0, 4), +n.slice(5, 7) - 1, 0)).toISOString().slice(0, 10); };
const quarterOf = (today: string): Period => readPeriod(new Reading('이번 분기'), today) as Period;
/** 앞으로 끝나는 것을 분기로 볼 때 마지막 분기가 잘리지 않게 그 분기 끝까지 본다 */
const comingQuarters = (p: Period): Period => {
  const at = (d: string) => +d.slice(0, 4) * 4 + Math.floor((+d.slice(5, 7) - 1) / 3);
  const to = monthEnd(`${p.to.slice(0, 4)}-${String(Math.ceil(+p.to.slice(5, 7) / 3) * 3).padStart(2, '0')}`);
  return { ...p, to, end: to, say: `앞으로 ${at(to) - at(p.from) + 1}개 분기` };
};
const recentQuarters = (today: string): Period => { const n = (+today.slice(5, 7) - 1) % 3; const p = recentMonths(n + 10, today); return { ...p, say: '최근 4개 분기' }; };
const lastMonth = (env: ParseEnv, table: string, col: string): string | null => env.mart.get<{ m: string | null }>(`SELECT max(${col.split('.')[1]}) AS m FROM ${table} WHERE entity_code IN (SELECT value FROM json_each(:codes))`, { codes: JSON.stringify(env.codes) })?.m ?? null;

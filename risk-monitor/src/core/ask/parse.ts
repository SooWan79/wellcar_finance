// 우리말 질문을 풀어 계획(Plan)으로 바꾸는 내장 해석기.
// 숫자, 기간, 이름, 지표, 뜻 사전의 낱말 순으로 알아들은 부분을 지워 가고, 남은 말이 있으면 답하지 않고 되묻는다.
import type { Db } from '../db/types.ts';
import type { EntityNode } from '../api/contract.ts';
import { INDICATOR } from '../detect/catalog.ts';
import { addMonths, diffDays, monthEnd, monthOf, monthStart } from '../time.ts';
import { dateKo, josa, monthKo } from '../format.ts';
import { MONEY_NAME, BASES, CONDS, COND, DIMS, MEASURES, VALUES } from './semantic.ts';
import type { DimKey, ValueWord } from './semantic.ts';
import { DUE, baseOf, measureOf } from './compile.ts';
import { emptyPlan, isTime } from './plan.ts';
import type { CondUse, Limit, NameUse, Plan, ValueUse } from './plan.ts';
import { earlier, monthPeriod, periodText, readPeriod, recentDays, recentMonths } from './period.ts';
import type { Period } from './period.ts';
import { readDays, readHours, readMoney, readPct, readScore, readTimes, readTop } from './numbers.ts';
import type { Range } from './numbers.ts';
import { RULE_WORDS, ruleBase } from './rules.ts';
import { Reading, endsWell, isVerb, leftovers, normalize, wordRegex } from './text.ts';
import { Names } from './names.ts';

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
  | { type: 'unknown'; words: string[]; /** 알아들은 데까지 */ plan: Plan | null; reason?: string };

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
    return [{ re: wordRegex(`${w}(?:들)?(?: ?(?:별|마다|단위)(?:로|의|에|로는)?${time}| ?기준(?:으로)?)`), key: key as DimKey }, { re: wordRegex(`(?:각|매) ?${w}(?:의|별)?`), key: key as DimKey }];
  });
  return splits;
}

interface Hit { kind: Entry['kind']; key: string; values: ValueWord[]; /** 같은 말이 기준의 이름이기도 할 때 */ dim?: string; at: number; end: number; text: string }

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
function ruleParams(id: string, days: number | null, money: Range | null): Record<string, number> {
  const out: Record<string, number> = {};
  const ps = INDICATOR[id].params;
  if (days != null && ps.some((p) => p.key === 'days')) out.days = days;
  if (money?.min != null && ps.some((p) => p.key === 'min_krw')) out.min_krw = money.min;
  return out;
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
function readEntities(t: Reading, entities: EntityNode[]): { codes: string[]; family: boolean } {
  const codes: string[] = [];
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
      for (const c of a.codes) if (!codes.includes(c)) codes.push(c);
      const fam = /^[\u0001 ]*(?:과|와|및)? ?(?:그 ?)?(?:하위|아래|산하|해외|자회사|계열)(?: ?(?:법인|회사|계열사|자회사))?(?:까지|들|를|을|의)*(?: ?(?:포함해서|포함한|포함해|포함|전체|모두|합쳐서|합쳐))?/.exec(t.s.slice(stop));
      if (fam && fam[0].replace(/[\u0001 ]/g, '')) {
        t.eat(stop, stop + fam[0].length);
        family = true;
        const kids = entities.filter((e) => a.codes.some((c) => e.path.includes(c) && e.entity_code !== c));
        for (const e of kids) if (!codes.includes(e.entity_code)) codes.push(e.entity_code);
        if (/해외/.test(fam[0]) && !/포함|까지/.test(fam[0])) for (const c of a.codes) codes.splice(codes.indexOf(c), 1);
      }
    }
  }
  return { codes: entities.map((e) => e.entity_code).filter((c) => codes.includes(c)), family };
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

/** 이름만 말했을 때 볼 자료 */
const NAME_BASE: Record<NameUse['dim'], string> = { vendor: 'purchase', customer: 'sales', emp: 'card', merchant: 'card', item: 'order_amount', dept: 'card', project: 'unbilled', site: 'incident_count', warehouse: 'stock', indicator: 'alert_count', account: 'log_count' };
/** 조건을 걸 수 없을 때 대신 볼 수 있는 가까운 자료 */
const NEAR: Record<string, string> = { sales: 'so_amount', purchase: 'order_amount', sales_count: 'so_count', invoice_count: 'order_count', order_amount: 'purchase', order_count: 'invoice_count' };
const MASTER: Partial<Record<DimKey, string>> = { vendor: 'vendors', customer: 'customers', emp: 'employees', project: 'project_monthly', account: 'user_accounts' };
/** '10곳', '5명'이 무엇을 세는 말인지. 표마다 앞에 있는 것부터 */
const UNIT_DIMS: Record<string, DimKey[]> = { 곳: ['vendor', 'customer', 'merchant', 'site', 'warehouse', 'project', 'entity'], 명: ['emp', 'assignee', 'approver'], 사람: ['emp', 'assignee', 'approver'], 개: ['item', 'indicator', 'category'], 군데: ['vendor', 'customer', 'merchant', 'site', 'entity'] };
const GROUP_NOUN = /^[\s\u0001]*(?:인 |의 |되는 |하는 )?(?:법인|회사|거래처|협력사|업체|고객|직원|사람|부서|팀|가맹점|품목|제품|곳|계정|지표|계열사|업종|창고|담당자|승인자|라인|사업장|공장|요일|시간대|달|월)(?![가-힣]*(?: ?계좌))/;
const WORST = '(?:가장|제일|최고로?|젤|매우|특히|유독)';
const BIG = '(?:높은|많은|큰|비싼|긴|많이|크게|높게|높았|많았|컸|높아|많아|커|위험한|심한|잦은|자주|최다|최대|최고|오래)';
const SMALL = '(?:낮은|적은|작은|짧은|적게|낮게|낮았|적었|작았|낮아|적어|최저|최소|(?<!비)싼)';

export function parse(question: string, env: ParseEnv, prev: Plan | null = null): Parsed {
  const text = normalize(question);
  const t = new Reading(text);
  const plan = emptyPlan();
  const alerts = /알림|이상 ?거래|이상 ?징후|위험도|위험 ?점수|위험한|리스크|오탐|정탐|예외 ?승인|미해결|종결/.test(text) && !/^(?!.*알림).*(사고|클레임)/.test(text) && !/리스크 ?pool/.test(text);

  // ───── 뜻을 묻는 말 ─────
  const asksMeaning = /^[가-힣a-z ]{2,14}(이|가|은|는|란|이란) ?(뭐|무엇|뭔)[가-힣]{0,4}$/.test(text) && !new RegExp(`${BIG}|${SMALL}|상위`).test(text) || /(뜻|의미|정의|개념)[가-힣]{0,3}( |$)|(이|)란 ?(뭐|무엇|무슨)|무슨 ?(말|뜻)|어떻게 ?(계산|구)/.test(text);

  // ───── 견줄 기간 ─────
  let compare: Plan['compare'];
  let compareUnit: Period['unit'] | null = null;
  const cmp = t.take(/(전월|지난 ?달|저번 ?달|전달|전 ?분기|지난 ?분기|직전 ?(?:달|분기)?|전기|전주|지난 ?주|전일)(?:과|와|이랑|랑)? ?(?:대비|비교해서?|비교하면|비교|비해서?|에 ?비해|보다)(?:로)?/);
  if (cmp) { compare = 'prev'; compareUnit = /분기/.test(cmp[1]) ? 'quarter' : /주/.test(cmp[1]) ? 'week' : /일/.test(cmp[1]) ? 'day' : 'month'; }
  const yoy = !cmp ? t.take(/(전년|작년|지난 ?해) ?(?:(동기|동월|같은 ?(?:기간|달|월|분기))(?:과|와|이랑|랑)?)? ?(?:대비|비교해서?|비교하면|비교|비해서?|에 ?비해|보다)(?:로)?|(?:yoy)/) : null;
  if (yoy) { compare = 'yoy'; compareUnit = /동월|달|월/.test(yoy[2] ?? '') ? 'month' : 'year'; }
  let delta: Plan['sort'];
  const grew = '(?<![가-힣])(?:증가|급증|늘어|늘었|늘은|늘고|늘(?= )|불어|불었|올라|올랐|오른|상승|뛰었|뛴|커진|커졌|많아진|많아졌)';
  const fell = '(?<![가-힣])(?:감소|급감|줄어|줄었|줄은|줄고|떨어|내려간|내려갔|내린|하락|작아진|작아졌|적어진|적어졌)';
  // '로그인 실패 급증'처럼 지표 이름에 든 말은 견주라는 뜻이 아니다
  const inName = Object.values(INDICATOR).some((i) => /급[증등감변]/.test(i.name) && text.includes(normalize(i.name)));
  if (cmp || yoy || !inName && new RegExp(`${grew}[가-힣]*|${fell}[가-힣]*`).test(text)) {
    const up = t.take(new RegExp(`(?:가장 ?|제일 ?)?(?:많이 ?|크게 ?)?${grew}(?!인)[가-힣]{0,3}(?: ?순(?:서)?(?:대로|으로)?)?`));
    const down = up ? null : t.take(new RegExp(`(?:가장 ?|제일 ?)?(?:많이 ?|크게 ?)?${fell}[가-힣]{0,3}(?: ?순(?:서)?(?:대로|으로)?)?`));
    if (up) delta = 'delta_up'; else if (down) delta = 'delta_down';
    if (delta && !compare) { compare = 'prev'; compareUnit = null; }
  }

  // ───── 기간과 숫자 ─────
  // '이번 달에 끝나는 계약'의 이번 달은 시작한 달이 아니라 끝나는 달이다
  const past = /(?:끝난|만료된|만료 ?계약|종료된|지난|넘은|넘긴) ?(?:계약|송장|채권|점검|알림)/.test(text);
  const byDue = !/매출 ?(?:로|을|를)? ?잡|발행|올린/.test(text) && /끝나는|끝날|끝난 ?계약|만료|만기|종료(?:되는|될|된| ?예정)|(?:기일|기한)(?:이|인|일이)? ?(?:돌아|다가|도래|되는|임박|가까|얼마|이번|다음|오늘|내일|올해|내년|\d)|(?:기일|기한)인|(?:지급|납부|회수|수금|점검|처리)(?:할|해야)|(?:지난 ?주|지난 ?달|이번 ?주|이번 ?달|어제|오늘|올해|작년|\d ?월)(?:에|의|중에?)? ?(?:지급 ?|회수 ?|처리 ?)?(?:기한|기일)(?:이|을)? ?(?:지난|넘은|넘긴|넘어간)|(?:지급|회수|수금|점검) ?예정|(?:줘|내|갚아|받아|마쳐|끝내|답해)야 ?(?:할|하는)|갚을 ?(?:돈|금액)|받을 ?(?:돈|금액)/.test(text);
  const ahead = (byDue || !!prev?.due) && !past;
  plan.period = readPeriod(t, env.today, ahead);
  const second = plan.period ? readPeriod(t, env.today, ahead) : null;
  if (plan.period && second) {
    const [a, b] = plan.period.from > second.from ? [plan.period, second] : [second, plan.period];
    if (earlier(a, 'prev').from === b.from && a.unit === b.unit) { plan.period = a; compare = 'prev'; }
    else if (earlier(a, 'yoy').from === b.from && a.unit === b.unit) { plan.period = a; compare = 'yoy'; }
    else { plan.period = { from: b.from, to: a.to, end: a.end, unit: 'range', say: `${b.say}부터 ${a.say}까지` }; if (!plan.dims.length && a.unit === b.unit && a.unit !== 'range') plan.dims.push(a.unit === 'half' ? 'quarter' : a.unit); plan.notes.push('두 기간 사이도 함께 보았습니다.'); }
  }
  const pct = readPct(t);
  const cash = readMoney(t);
  const cashAhead = cash ? t.s.slice(cash.at) : '';
  const pctAhead = pct ? t.s.slice(pct.at) : '';
  const hours = readHours(t);
  const hoursAhead = hours ? t.s.slice(hours.at) : '';
  const score = readScore(t);

  // ───── 지표와 이어진 말 ─────
  const names = new Names(env.mart, env.codes, env.entities);
  const where = readEntities(t, env.entities);
  plan.entities = where.codes;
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
  const times = readTimes(t);
  const timesAhead = times ? t.s.slice(times.at) : '';
  const top = readTop(t);
  if (top) { plan.top = top.n; if (top.asc) plan.sort = 'asc'; }

  // ───── 이름 ─────
  const named = names.take(t, alerts);

  // ───── 본사, 국내, 해외 ─────
  if (t.take(/(?:그룹|전사|전 ?법인|모든 ?법인|전체 ?법인|모든 ?계열사|전 ?계열사)(?: ?전체)?(?:의|에서)?(?![가-힣])/)) plan.entities = [];
  if (t.take(/해외 ?(?:법인|자회사|지사|계열사)(?:들)?(?:만|의|에서|은|는)?(?! ?별|마다)/)) plan.etype = 'OVERSEAS';
  else if (t.take(/국내 ?(?:법인|자회사|계열사|회사)(?:들)?(?:만|의|에서|은|는)?(?! ?별|마다)/)) plan.etype = 'KR';

  // ───── 나눠 볼 기준 ─────
  const by: DimKey[][] = [];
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
    if (best.length) { by.push(best.map((b) => b.key)); t.eat(best[0].at, best[0].end); again = true; }
  }
  const trend = t.take(/추이|추세|흐름|변화|변동(?! ?폭)|동향|트렌드|시계열/) !== null;

  // ───── 뜻 사전 ─────
  const share0 = /비중|비율|구성비|점유율|차지|몇 ?(?:%|퍼센트|프로)/.test(t.s);
  const hits = readWords(t, (e) => {
    if (e.kind === 'measure' || e.kind === 'loose') return alerts ? ALERT_BASES.has(MEASURES[e.key].base) : !ALERT_BASES.has(MEASURES[e.key].base) || e.kind === 'measure';
    if (e.kind === 'value') return alerts ? !!e.value?.on.risk_alerts : !e.value?.on.risk_alerts || Object.keys(e.value.on).length > 2;
    if (e.kind === 'cond') return !alerts || !!COND[e.key].on.risk_alerts;
    return true;
  });
  const shareWord = share0 && t.take(/(?:비중|비율|구성비|점유율|차지(?:하는)?|몇 ?(?:%|퍼센트|프로))[가-힣]{0,3}/) !== null;
  if (shareWord) t.take(/차지[가-힣]{0,4}|비중[가-힣]{0,2}|비율[가-힣]{0,2}/);
  const list0 = /내역|목록|리스트|명단|어떤 ?건|건들|상세/.test(t.s) || /이력/.test(text);
  const countWord = t.take(/몇 ?(?:건|번|회|명|곳|개|군데|사람)|건수|횟수|갯수|개수|몇이나/);
  const totalWord = /합계|총액|총 ?얼마|얼마|합산|총합|전부 ?얼마|금액은|금액이 ?얼마/.test(t.s);
  const avgWord = t.take(/평균(?: ?금액)?(?:은|이|의)?/);
  const eachWord = /비교|각각|견줘|견주/.test(text);
  const asks = /누가|누구/.test(t.s) ? '명' : /어디(?!서)|어느 ?곳/.test(t.s) ? '곳' : null;
  // '가장 최근'의 '가장'은 금액이 아니라 날짜의 순서다
  const newest = t.take(/(?:가장|제일|맨) ?(?:최근|최신|마지막)(?:에|의|으로)?|(?<![가-힣])마지막(?:에|으로)? ?(?=\u0001|(?:나간 |들어온 |올린 |낸 )?(?:지급|송장|전표|발주|이체|입금|알림|계약|거래))/) !== null;
  const recent = newest || /최근|최신|새로/.test(t.s);
  // '새로 만든 계정', '새로 맺은 계약'은 기간을 말하지 않았어도 최근 한 달을 뜻한다. 알림은 최근 것부터 보여 주면 된다
  if (t.take(/(?<![가-힣])새로(?= |$|\u0001|[가-힣])/) !== null && !alerts && !plan.period) plan.period = recentDays(30, env.today, '최근 한 달');
  const oldest = !recent && t.take(/(?:(?:가장|제일|맨) ?)?(?:오래 ?된|묵은|맨 ?처음|먼저 ?(?:생긴|발생한|잡힌|나간))(?: ?순(?:서)?(?:대로|으로)?)?/) !== null;
  const ranked = new RegExp(`${WORST} ?[가-힣]{0,3} ?|${BIG}|${SMALL}|순위|랭킹|상위|하위|순(?:서)?(?:대로|으로)|순(?= |$)`).test(t.s);
  const small = new RegExp(`${SMALL}(?! ?순서)|하위|오름차순`).test(t.s);
  const unitNoun = new RegExp(`(?:${BIG}|${SMALL}) ?(곳|데|사람|업체)(?=[은는이가 \u0001]|$)`).exec(t.s)?.[1];
  t.s = t.s.replace(new RegExp(`${WORST}|${BIG}(?:지|가|나|고)?|${SMALL}(?:지|가|나|고)?|순위|랭킹|상위|하위|오름차순|내림차순|비싼|건당|한 ?건당`, 'g'), (m) => '\u0001'.repeat(m.length));

  const strong = hits.filter((h) => h.kind === 'measure');
  const loose = hits.filter((h) => h.kind === 'loose');
  if (asksMeaning && (strong.length || loose.length) && !hits.some((h) => h.kind !== 'measure' && h.kind !== 'loose')) return { type: 'define', key: (strong[0] ?? loose[0]).key };

  // ───── 앞 질문을 이어받는지 ─────
  const pointer = /^(?:그럼 ?|그러면 ?)?(?:그 ?중|이 ?중|거기|여기|그걸|이걸|그거|이거|그것|이것|위 ?|방금|아까|앞의)|그중에?서?/.test(text);
  const implied = [...hits.filter((h) => h.kind === 'cond').map((h) => COND[h.key].implies), ...hits.flatMap((h) => (h.kind === 'value' ? [h.values[0].implies] : []))].filter(Boolean) as string[];
  const ownSubject = rule !== null || strong.length > 0 || loose.length > 0;
  const headNoun: Hit[] = hits.flatMap((h) => (h.kind === 'dim' ? [h] : h.dim && strong.length ? [{ ...h, kind: 'dim' as const, key: h.dim }] : []));
  const bareTopic = !!prev && !rule && text.length <= 14 && /(은|는)$/.test(text) && strong.length + loose.length > 0 && !by.length && !plan.period && !hits.some((h) => h.kind === 'cond' || h.kind === 'value');
  const follows = !!prev && (pointer || bareTopic || (!ownSubject && (!implied.length || implied.includes(prev.base))
    && !(headNoun.length && !by.length && !ranked && !top && !named.length && !plan.period && !plan.entities.length && MASTER[headNoun[0].key.split(',')[0] as DimKey] && !implied.length && text.length > 12)));

  // ───── 측정값과 표 ─────
  let measures: string[] = [];
  if (!rule) {
    const linked = (a: Hit, b: Hit): boolean => /^[와과랑하고및대비, \u0001]*$/.test(text.length === t.s.length ? text.slice(a.end, b.at) : '') || eachWord;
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
        if (MEASURES[l.key].base !== MEASURES[measures[0]].base && near && /[와과랑,]|및|하고|대비/.test(text.slice(Math.min(l.end, strong[0].end) - 1, Math.max(l.at, strong[0].at)))) { if (l.at < strong[0].at) measures.unshift(l.key); else measures.push(l.key); }
      }
      // 조건의 뜻이 이미 든 말(전표, 카드)이 함께 나오면 하나로 본다
      if (measures.length > 1 && measures.some((k) => MEASURES[k].now && MEASURES[k].where) && !eachWord) { const bases = new Set(measures.map((k) => MEASURES[k].base)); if (bases.size === 1 && !strong.length) measures = [measures.find((k) => MEASURES[k].where) ?? measures[0]]; }
    }
  }
  const isLoose = !strong.length;

  // ───── 조건과 값 ─────
  let conds: CondUse[] = hits.filter((h) => h.kind === 'cond').map((h) => ({ key: h.key, ...(COND[h.key].n != null ? { n: COND[h.key].n } : {}) }));
  conds = conds.filter((c, i) => conds.findIndex((x) => x.key === c.key) === i);
  if (conds.some((c) => c.key === 'holiday')) conds = conds.filter((c) => c.key !== 'weekend');
  if (days) {
    const d = days;
    const late = conds.find((c) => c.key === 'overdue') ?? (measures[0] === 'overdue_ar' || measures[0] === 'late_inspection' ? { key: 'overdue' } : null);
    const slot = conds.find((c) => COND[c.key].n != null);
    if (late) {
      conds = [...conds.filter((c) => c !== late), { key: 'overdue_n', n: d.n }];
      if (measures[0] === 'overdue_ar') measures[0] = 'receivable';
      if (measures[0] === 'late_inspection') measures[0] = 'inspection_count';
      days = null;
    } else if (slot) { slot.n = d.n; days = null; } else if (measures[0] === 'slow_stock') { plan.rule = { id: 'INV-01', params: { min_krw: 0, days: d.n } }; days = null; }
  }

  // '위험 알림'은 알림을 통틀어 부르는 말이기도 해서 등급만 골라 답하면 빠뜨린 것이 된다. 등급별로 나눠 보여 준다
  const general = /위험 ?알림/.test(text) ? hits.find((h) => h.kind === 'value' && h.key === 'severity' && h.values[0].value === 4) : undefined;
  if (general) { hits.splice(hits.indexOf(general), 1); if (countWord && !by.length) by.push(['severity']); plan.notes.push("모든 등급의 알림을 보았습니다. 가장 높은 등급만 보려면 '위험 등급 알림'이라고 물어봐 주세요."); }

  // 미지급 송장처럼 측정값과 조건이 같은 뜻이면 하나만 둔다
  if (measures[0] === 'overdue_ar') conds = conds.filter((c) => c.key !== 'overdue');
  if (measures[0] === 'late_inspection') conds = conds.filter((c) => c.key !== 'overdue' && c.key !== 'open_alert');
  if (measures[0] === 'unsettled') conds = conds.filter((c) => c.key !== 'unsettled');

  const useNames: { say: string; dims: { dim: NameUse['dim']; names: string[] }[] }[] = [...named];
  const unknown: string[] = barred;
  const soft: string[] = [];
  // 앞에서 지운 자리와 이어진 글자를 다시 보지 않도록 남은 말만 이름에서 찾는다
  for (const w of leftovers(t.s)) {
    if (/^(대비|비교|건당|평균|합계|이유|때문)/.test(w)) continue;
    const p = w.length >= 2 && !isVerb(w) ? names.partial(w) : null;
    if (p) useNames.push(p); else if (isVerb(w)) soft.push(w); else unknown.push(w);
  }

  // ───── 표 고르기 ─────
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

  if (follows && prev) return merge(prev, plan);

  if (!plan.base) return { type: 'unknown', words: unknown.length ? unknown : [], plan: null };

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
  const bad = unknown.filter((w) => w.length > 1 || /[a-z0-9]/.test(w));
  if (days) bad.push(`${days.n}일`);
  if (bad.length) return { type: 'unknown', words: bad, plan };
  if (soft.length) plan.notes.push(`${soft.map((w) => `'${w}'`).join(', ')}라는 말은 빼고 보았습니다.`);
  return { type: 'plan', plan, followed: false };

  /** 표가 정해진 뒤 나머지 칸을 채운다 */
  function fill(p: Plan): void {
    const id = p.base.startsWith('rule:') ? p.base.slice(5) : null;
    const base = id ? ruleBase(id) : baseOf(p);
    if (id) {
      p.rule = { id, params: ruleParams(id, ruleDays, cash?.r ?? null) };
      // 지표가 이미 보고 있는 조건을 한 번 더 말한 것은 그냥 지나간다('퇴사자 계정 중 활성인 것')
      conds = conds.filter((c) => !RULE_HAS[id]?.includes(c.key));
    }
    readSlots(p, base);

    // 기준: '별'이 붙은 말, 순위를 물은 이름, 견주려고 나란히 적은 이름
    for (const ks of by) { const k = pickDim(ks, base); if (!p.dims.includes(k)) p.dims.push(k); }
    // '로그인을 실패한 계정'처럼 기준의 이름으로 끝나면 그 이름별로 묻는 것이다
    const last = headNoun.some((h) => new RegExp(`${h.text.trim()}(?:들)?(?:은|는|이|가)?(?: ?(?:보여|알려|뽑아|찾아|누구|어디|뭐|조회)[가-힣 ]*)?$`).test(text));
    const rankedBy = ranked || top !== null || asks !== null || delta !== undefined || (last && measures.length > 0);
    const groupLimit = [[cash, cashAhead], [pct, pctAhead], [hours, hoursAhead], [times, timesAhead]].some(([r, ahead]) => r && GROUP_NOUN.test(ahead as string));
    if (!p.dims.some((d) => !isTime(d)) && (rankedBy || groupLimit) && !(list0 && !groupLimit)) {
      const bare = headNoun.map((h) => h.key.split(',') as DimKey[]).filter((ks) => base.dims[pickDim(ks, base)]);
      const named2 = [...bare].reverse().find((ks) => !(ks.includes('entity') && bare.length > 1));
      const unit = top?.unit && UNIT_DIMS[top.unit] ? top.unit : unitNoun ? (unitNoun === '데' || unitNoun === '업체' ? '곳' : unitNoun) : asks;
      const cd = conds.map((c) => COND[c.key].dim).find((d) => d && base.dims[d]);
      const isRecordAsk = /(?:높은|큰|많은|넘은|넘는|낮은) ?(?:건|거래(?!처)|내역|송장|전표|판매|지급)/.test(text) && top?.unit !== '곳' && top?.unit !== '명';
      if (named2 && !isRecordAsk && top?.unit !== '건') p.dims.push(pickDim(named2, base));
      else if (unit) { const d = (cd && UNIT_DIMS[unit].includes(cd) ? cd : UNIT_DIMS[unit].find((k) => base.dims[k])); if (d) p.dims.push(d); }
    }
    if (eachWord && !p.dims.some((d) => !isTime(d))) {
      if (p.entities.length > 1) p.dims.push('entity');
      else { const v = p.values.find((x, i) => p.values.some((y, j) => j !== i && y.dim === x.dim)); if (v && base.dims[v.dim]) p.dims.push(v.dim); else { const n = p.names.find((x, i) => x.names.length > 1 || p.names.some((y, j) => j !== i && y.dim === x.dim)); if (n && base.dims[n.dim]) p.dims.push(n.dim); } }
    }
    if (p.entities.length > 1 && !p.dims.includes('entity') && !where.family && /[와과랑,]|하고|및/.test(text) && !p.dims.some((d) => !isTime(d)) && !list0) p.dims.push('entity');
    // 고객을 고객별로 묶으면 한 줄씩이라 뜻이 없다. 한도가 큰 고객을 물었으면 고객 목록을 큰 것부터 보여 준다
    const self = MASTER_DIM[p.base];
    const own = !!self && !!measures[0] && !!MEASURES[measures[0]]?.row && p.dims.length === 1 && p.dims[0] === self;
    if (own) p.dims = [];
    if (trend && !p.dims.some(isTime)) p.dims.unshift(timeUnit(p, base.dateType === 'month'));
    p.dims.sort((a, b) => Number(isTime(b)) - Number(isTime(a)));
    p.dims = p.dims.slice(0, 2);

    // 목록인지 합계인지
    const m0 = measures[0];
    const picky = p.limits.some((l) => l.on === 'row' || l.on === 'value') || p.conds.length > 0 || p.values.length > 0 || (p.names.length > 0 && (!(m0 && MEASURES[m0].format === 'krw') || PAPER.test(text)));
    p.share = shareWord || undefined;
    p.compare = compare;
    if (p.dims.length || p.share || compare) p.kind = 'agg';
    else if (own || oldest) p.kind = 'list';
    else if (countWord) p.kind = 'agg';
    else if (id) p.kind = totalWord || avgWord ? 'agg' : 'list';
    else if (list0 && !(strong.length && MEASURES[m0].ratio && !MEASURES[m0].row)) p.kind = 'list';
    else if (p.limits.some((l) => l.on === 'value')) p.kind = 'list';
    else if (!isLoose) p.kind = p.limits.length && !totalWord ? 'list' : top && !totalWord ? 'list' : 'agg';
    else if (totalWord || avgWord) p.kind = 'agg';
    else if (!measures.length) p.kind = 'list';
    else p.kind = picky || top || recent || ranked ? 'list' : 'agg';
    if (p.kind === 'list' && ['monthly_financials', 'kri_values', 'risk_scores'].includes(p.base)) p.kind = 'agg';

    p.measures = pickMeasures(p, base);
    settle(p);
  }

  /** 이름, 값, 금액 기준을 이 표에 맞는 칸에 넣는다 */
  function readSlots(p: Plan, base: ReturnType<typeof baseOf>): void {
    p.conds = conds;
    const put = (v: ValueUse): void => { if (!p.values.some((x) => x.dim === v.dim && x.value === v.value)) p.values.push(v); };
    for (const h of hits) if (h.kind === 'value') {
      const v = h.values.find((x) => x.on[p.base]) ?? h.values.find((x) => base.dims[x.dim]) ?? h.values[0];
      put({ dim: v.dim, value: v.value, say: v.dim === 'grade' ? `${v.value}등급` : v.dim === 'currency' ? MONEY_NAME[String(v.value)] ?? String(v.value) : v.on.vendor_changes ? `${String(v.value).replace('번호', '')} 변경` : h.text.replace(/(에서|으로|인|의)$/, '') });
    }
    for (const n of useNames) {
      const d = n.dims.find((x) => base.dims[x.dim]) ?? n.dims[0];
      const same = p.names.find((x) => x.dim === d.dim);
      if (same) { same.names.push(...d.names.filter((x) => !same.names.includes(x))); same.say += `, ${n.say}`; } else p.names.push({ dim: d.dim, names: d.names.slice(0, 30), say: n.say });
    }
    const m = measures[0] ? MEASURES[measures[0]] : undefined;
    const group = (ahead: string): boolean => GROUP_NOUN.test(ahead);
    const add = (r: Range, on: Limit['on'], kind: Limit['kind']): void => { p.limits.push({ ...r, on, kind }); };
    if (cash) {
      const inRule = p.rule && 'min_krw' in p.rule.params && cash.r.max == null;
      if (!inRule) add(cash.r, /건당|한 ?건에/.test(text) ? 'row' : group(cashAhead) && !m?.now || (group(cashAhead) && !!m && !isMasterOf(m.base)) ? 'group' : m?.row && m.format === 'krw' ? 'value' : 'row', 'krw');
    }
    if (pct) { if (m?.format === 'pct' || m?.key === 'discount') add(pct.r, m.row && !group(pctAhead) && !by.length ? 'value' : 'group', 'pct'); else unknown.push(text.match(/\d+(?:\.\d+)? ?(?:%|퍼센트|프로)/)?.[0] ?? '%'); }
    if (hours) { if (m?.format === 'hours') add(hours.r, m.row && !m.ratio ? 'value' : 'group', 'hours'); else unknown.push('시간'); }
    if (score) { if (m?.key === 'risk_score') add(score.r, 'group', 'num'); else unknown.push('점'); }
    if (times) { if (/^(SUM|AVG)/.test(m?.sql ?? '') || !m || m.sql === 'COUNT(*)') add(times.r, 'count', 'int'); }
  }

  function pickMeasures(p: Plan, base: ReturnType<typeof baseOf>): string[] {
    const rows = base.count;
    if (p.kind === 'list') return measures.slice(0, 1);
    if (p.base.startsWith('rule:')) return [countWord || !base.sum || !(totalWord || /금액|액/.test(text)) ? 'rule_count' : 'rule_amount'];
    if (!measures.length) return [countWord || !base.sum ? rows : base.sum];
    if (countWord) {
      const m = MEASURES[measures[0]];
      if (m.sql === 'COUNT(*)' || /COUNT\(DISTINCT/.test(m.sql)) return measures;
      const money = isLoose && /금액|액수|얼마/.test(text) ? measures : [];
      // 미지급이나 연체처럼 조건이 든 말이면 그 조건을 지킨 채 센다
      if (m.where && m.key !== base.sum && rows !== m.key) return [...money, `count:${m.key}`];
      return [...money, rows];
    }
    if (avgWord && measures.length === 1 && /^SUM\(/.test(MEASURES[measures[0]].sql)) return [`avg:${measures[0]}`];
    return measures.slice(0, 4);
  }

  /** 말하지 않은 것을 정한다 */
  function settle(p: Plan): void { finish(p, env, { delta, small, ranked, recent, compareUnit, unitTop: top?.unit ?? null, oldest, newest }); }

  /** 앞 질문의 해석을 이어받아 바꾼다 */
  function merge(before: Plan, now: Plan): Parsed {
    const next: Plan = structuredClone(before);
    next.notes = [];
    const switched = measures.length > 0 || rule !== null;
    if (rule) { next.base = `rule:${rule}`; next.rule = { id: rule, params: ruleParams(rule, ruleDays, cash?.r ?? null) }; } else if (measures.length) {
      next.base = MEASURES[measures[0]].base;
      if (next.base !== before.base) next.rule = plan.rule;
    }
    const id = next.base.startsWith('rule:') ? next.base.slice(5) : null;
    const base = id ? ruleBase(id) : baseOf(next);
    const extra = emptyPlan();
    extra.base = next.base;
    if (id && next.rule) { next.rule.params = { ...next.rule.params, ...ruleParams(id, ruleDays ?? days?.n ?? null, cash?.r ?? null) }; extra.rule = next.rule; days = null; }
    readSlots(extra, base);
    if (now.period) { next.period = next.due && now.period.end >= env.today && now.period.unit !== 'range' ? { ...now.period, to: now.period.end } : now.period; next.assumed = undefined; if (next.due) next.due = now.period.end < env.today ? 'past' : 'next'; }
    if (now.entities.length) { next.entities = now.entities; next.etype = undefined; }
    if (now.etype) { next.etype = now.etype; next.entities = []; }
    // 새로 말한 조건은 더하고, 같은 기준의 값은 바꾼다
    next.conds = [...next.conds.filter((c) => !extra.conds.some((x) => x.key === c.key) && !(extra.conds.some((x) => x.key.startsWith('overdue')) && c.key.startsWith('overdue'))), ...extra.conds];
    next.values = [...next.values.filter((v) => !extra.values.some((x) => x.dim === v.dim)), ...extra.values];
    next.names = [...next.names.filter((v) => !extra.names.some((x) => x.dim === v.dim)), ...extra.names];
    if (extra.limits.length) next.limits = [...next.limits.filter((l) => !extra.limits.some((x) => x.kind === l.kind)), ...extra.limits];
    if (switched && next.base !== before.base) {
      // 새 자료에 없는 조건은 버리고 그렇다고 알린다
      const lost: string[] = [];
      next.conds = next.conds.filter((c) => COND[c.key].on[next.base] || (lost.push(COND[c.key].label.replace('{n}', String(c.n ?? COND[c.key].n ?? ''))), false));
      next.values = next.values.filter((v) => VALUES.some((w) => w.dim === v.dim && w.value === v.value && w.on[next.base]) || (lost.push(v.say), false));
      next.names = next.names.filter((n) => base.dims[n.dim] || (lost.push(n.say), false));
      next.dims = next.dims.filter((d) => base.dims[d]);
      next.limits = extra.limits;
      if (lost.length) next.notes.push(`앞 질문의 '${lost.join("', '")}' 조건은 이 자료에 걸 수 없어 뺐습니다.`);
    }
    // 기준: 시간 기준끼리, 그 밖의 기준끼리 바꾼다
    const asked = by.map((ks) => pickDim(ks, base));
    const unit = top?.unit && UNIT_DIMS[top.unit] ? UNIT_DIMS[top.unit].find((k) => base.dims[k]) : undefined;
    if (!asked.length && (ranked || asks) && headNoun.length) { const h = headNoun.map((x) => x.key.split(',') as DimKey[]).reverse().find((ks) => ks.some((k) => base.dims[k])); if (h) asked.push(pickDim(h, base)); }
    if (!asked.length && unit && next.kind === 'agg' && !next.dims.length) asked.push(unit);
    if (!asked.length && asks) { const d = UNIT_DIMS[asks].find((k) => base.dims[k]); if (d) asked.push(d); }
    if (asked.length) {
      const oldTime = next.dims.filter(isTime); const oldOther = next.dims.filter((d) => !isTime(d));
      const time = asked.filter(isTime); const other = asked.filter((d) => !isTime(d));
      const keepOther = !other.length && (oldTime.length > 0 || next.entities.length > 1) && oldOther.length > 0;
      next.dims = [...time, ...(other.length ? other : keepOther ? oldOther : [])].slice(0, 2);
      if (next.kind === 'list') { next.kind = 'agg'; next.top = undefined; }
      if (!top) next.top = undefined;
      if (!ranked) next.sort = undefined;
      if (next.share && !next.dims.some((d) => !isTime(d))) next.share = undefined;
    } else if (trend && !next.dims.some(isTime)) { next.dims = [timeUnit(next, base.dateType === 'month'), ...next.dims.filter((d) => next.entities.length > 1 && d === 'entity')]; next.kind = 'agg'; next.top = undefined; next.sort = undefined; }
    // 한 달만 보던 질문을 월별로 나누면 한 줄뿐이라 기간을 넓힌다
    if (asked.some((d) => d === 'month' || d === 'quarter') && !now.period && next.period && (next.period.unit === 'month' || next.period.unit === 'day' || next.period.unit === 'week')) { next.period = null; next.assumed = undefined; }
    if (top) { next.top = top.n; if (top.asc) next.sort = 'asc'; else if (next.kind === 'agg' && next.sort !== 'asc') next.sort = 'desc'; }
    if (ranked && next.sort !== 'delta_up' && next.sort !== 'delta_down') next.sort = small ? 'asc' : 'desc';
    if (shareWord) next.share = next.dims.some((d) => !isTime(d)) ? 'each' : true;
    if (compare) { next.compare = compare; next.kind = 'agg'; next.dims = next.dims.filter((d) => !isTime(d)); }
    if (list0 && !asked.length) { next.kind = 'list'; next.dims = []; next.share = undefined; next.compare = undefined; next.limits = next.limits.filter((l) => l.on === 'row' || l.on === 'value'); }
    else if (extra.conds.length + extra.values.length + extra.names.length + extra.limits.length === 0 && (countWord || totalWord) && next.kind === 'list') next.kind = 'agg';

    if (totalWord && !asked.length && !trend) next.dims = [];
    if (switched || countWord || totalWord || avgWord || (next.kind === 'agg' && before.kind === 'list') || /금액(?:으로|별|순)|액수/.test(text)) {
      if (!measures.length && !rule) measures = before.measures.length ? before.measures.map((k) => k.replace(/^(avg|count):/, '')) : [];
      if (!measures.length && base.sum && !next.base.startsWith('rule:')) measures = [base.sum];
      if (/금액/.test(text) && base.sum && measures[0] === base.count) measures = [base.sum];
      next.measures = pickMeasures(next, base);
    } else if (next.kind === 'list') next.measures = next.measures.slice(0, 1);
    finish(next, env, { delta, small, ranked, recent, compareUnit, unitTop: top?.unit ?? null, oldest, newest, keep: true });

    const changed = JSON.stringify({ ...next, notes: [] }) !== JSON.stringify({ ...before, notes: [] });
    const bad = unknown.filter((w) => w.length > 1);
    if (days) bad.push(`${days.n}일`);
    if (bad.length) return { type: 'unknown', words: bad, plan: changed ? next : null };
    const heard = hits.length || by.length || now.period || now.entities.length || top || countWord || totalWord || useNames.length || ranked || shareWord || trend || /다시|그래프|차트|표로|보여/.test(text);
    if (!changed && !heard) return { type: 'unknown', words: [], plan: next };
    return { type: 'plan', plan: next, followed: true };
  }
}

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
/** 추이를 어떤 간격으로 볼지 */
function timeUnit(p: Plan, monthly: boolean): DimKey {
  if (monthly || !p.period) return 'month';
  const n = diffDays(p.period.from, p.period.to) + 1;
  return n <= 35 ? 'day' : n <= 62 ? 'week' : 'month';
}

interface Hints { oldest?: boolean; newest?: boolean; delta: Plan['sort']; small: boolean; ranked: boolean; recent: boolean; compareUnit: Period['unit'] | null; unitTop: string | null; keep?: boolean }
/** 기간, 순서처럼 말하지 않은 것을 정한다. 정한 것은 답에 밝힌다 */
function finish(p: Plan, env: ParseEnv, h: Hints): void {
  const m = p.measures[0] ? measureOf(p.measures[0], p.base) : undefined;
  const base = baseOf(p, m);
  const { today } = env;
  if (p.kind === 'list') { p.dims = []; p.share = undefined; p.compare = undefined; }
  if (p.compare && p.dims.some(isTime)) p.dims = p.dims.filter((d) => !isTime(d));
  // 월말 잔액은 분기나 연으로 더할 수 없다
  if (m?.latest && p.dims.some((d) => d === 'quarter' || d === 'year')) { p.dims = p.dims.map((d) => (d === 'quarter' || d === 'year' ? 'month' : d)); p.notes.push(`${josa(m.label, '은', '는')} 월말 값이라 달마다 보았습니다.`); }
  if (m?.perEntity && !p.dims.includes('entity') && p.entities.length !== 1) { p.dims = [...p.dims.slice(0, 1), 'entity']; p.notes.push('법인끼리 더하거나 평균 낼 수 없는 값이라 법인별로 보았습니다.'); }

  // 이름만 적은 기간의 모든 자료를 볼지, 지금 상태를 볼지
  const now = !p.due && (!!m?.now || p.conds.some((c) => COND[c.key].now) || isMasterOf(p.base) || p.base === 'user_accounts' || p.base.startsWith('rule:') || (p.base === 'contracts' && p.conds.length > 0));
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
    const from = p.compare ? earlier(p.period, p.compare).from : p.period.from;
    if (first && monthOf(from) < monthOf(first)) {
      const back = p.compare === 'yoy' || p.period.unit === 'year' ? 12 : 0;
      const start = back ? monthStart(addMonths(monthOf(first), back)) : null;
      if (start && start <= p.period.to) {
        // 한쪽은 한 해, 다른 쪽은 석 달 치면 몇 배로 늘어난 것처럼 보인다. 두 쪽 모두 자료가 있는 달만 견준다
        p.compare = 'yoy';
        p.period = { ...p.period, from: start, end: p.period.to, unit: 'range', say: `${monthKo(start)}부터 ${dateKo(p.period.to, start)}까지` };
        p.lead = `자료가 ${monthKo(first)}부터 있어, 두 해 모두 자료가 있는 기간으로 맞춰 비교했습니다.`;
      } else if (p.compare) {
        const before = earlier(p.period, p.compare);
        p.lead = before.to < first ? `자료가 ${monthKo(first)}부터 있어 ${josa(periodText(before, today), '과', '와')}는 비교할 수 없습니다.` : `자료가 ${monthKo(first)}부터 있어 비교할 기간은 일부만 들어 있습니다. 늘고 준 값을 그대로 읽으시면 안 됩니다.`;
      }
      else p.notes.push(`자료가 ${monthKo(first)}부터 있어 그 앞의 값은 들어 있지 않거나 일부만 들어 있습니다.`);
    }
  }

  if (p.period && base.dateType === 'month' && !p.compare) {
    const last = lastMonth(env, base.table, base.date as string);
    if (last && last < monthOf(p.period.to) && last >= monthOf(p.period.from)) p.notes.push(`${monthKo(last)}까지 마감한 자료입니다.`);
  }

  p.newest = h.newest && p.kind === 'list' ? true : undefined;
  if (h.oldest && p.kind === 'list') p.sort = 'oldest';
  else if (h.delta && p.compare) p.sort = h.delta;
  else if (!h.keep || !p.sort) {
    const late = p.conds.some((c) => c.key.startsWith('overdue'));
    const big = p.limits.some((l) => l.on !== 'count');
    if (h.small) p.sort = 'asc';
    else if (p.sort !== 'asc') p.sort = h.ranked || (p.top && (h.unitTop !== '건' || p.kind === 'agg') && !h.recent) ? 'desc' : p.kind === 'list' ? (h.recent || !(big || late || m?.now) ? 'recent' : 'desc') : big ? 'desc' : undefined;
  }
  if (p.kind === 'list' && isMasterOf(p.base) && p.sort === 'recent' && !h.recent) p.sort = undefined;
}
const firstDate = (env: ParseEnv, table: string, date: string): string | null => env.mart.get<{ m: string | null }>(`SELECT min(${date.split('.')[1]}) AS m FROM ${table} WHERE entity_code IN (SELECT value FROM json_each(:codes))`, { codes: JSON.stringify(env.codes) })?.m ?? null;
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

// 여러 회사의 자료가 섞인 원천에서 이 법인의 행만 읽게 한다. 맞추기, 확인, 미리 보기, 수집이 모두 여기의 규칙만 쓴다.
import { TABLE, hasEntity } from '../dict/tables.ts';
import { josa } from '../format.ts';
import { saysTotal, toText } from './parse.ts';
import { TRADE } from './trade.ts';
import type { Lookup, RowFilter, SourceColumn, SourceConnection, SourceFilter, TableMapping } from './types.ts';

/** 이름만 봐도 회사 코드인 열 */
const SURE = /^(z{0,2}bukrs(_vf)?|cd_company|co_?cd|company_?(code|cd|id|seq)?|comp_?(code|cd)|entity_?(code|cd|id)|corp_?(code|cd)|회사(코드)?|법인(코드)?)$/i;
/**
 * 회사를 적는 열일 수 있는 이름. '회사명'은 거래처의 이름일 때도 있고 '사업장'은 한 회사 안의 공장일 때도 있다.
 * 그래서 이름만으로는 정하지 않고, 적은 회사 코드나 이 법인의 이름이 그 열에 있을 때만 회사 열로 본다.
 */
const MAYBE = /^(소속)?(회사|법인|계열사|계열회사|관계사|관계회사|자회사|지사|지점|사업장|사업부|소속)(명|명칭|이름|구분|번호|코드|id)?$|^(cd|nm|no|tp|gb)_?(firm|corp|company|comp|co|entity|bizarea)$|^(firm|corp|corporation|company|comp|co|entity|legal_?entity|subsidiary|affiliate|bu|biz_?unit|business_?unit|business_?area|plant|site|branch|division)(_?(name|nm|no|num|number|cd|code|id|seq|type|tp|gb))?$/i;

/** 위에 없는 이름이라도 회사를 뜻하는 말이 있으면('법인(회사)명', '회원사') 회사 열일 수 있다. 이 법인이 실제로 적혀 있을 때만 믿는다 */
const LOOSE = /회사|법인|계열|회원사|관계사|그룹사|company|corp|entity|subsidiary|affiliate/i;
/** 회사를 뜻하는 말이 있어도 거래의 상대나 카드를 적는 열 */
const THEIRS = /카드|계좌|은행|거래|상대|공급|가맹|업체|지급|수취|예금|고객|매입|매출|보험|card|bank|vendor|customer|merchant|supplier|payee|partner/i;

const says = (c: SourceColumn, re: RegExp): boolean => [c.name, c.label ?? ''].some((x) => re.test(x.replace(/\s/g, '')));
/** 회사 열일 수 있는 이름인지. 분명한 이름은 따로 본다 */
const maySay = (c: SourceColumn): boolean => says(c, MAYBE) || (says(c, LOOSE) && !says(c, THEIRS));
/** 회사 이름을 견줄 때 '(주)'와 띄어쓰기는 보지 않는다 */
const plain = (s: string): string => s.replace(/\(주\)|㈜|주식회사|\s/g, '').toLowerCase();
/** 엑셀은 회사 코드 0100을 100으로, 1000을 1000.0으로 바꿔 놓기도 한다. 대소문자와 함께 같은 것으로 본다 */
const bare = (s: string): string => { const t = plain(s); return /^\d+(\.0+)?$/.test(t) ? t.replace(/\.0+$/, '').replace(/^0+(?=\d)/, '') : t; };
export const sameCompany = (a: string, b: string): boolean => bare(a) === bare(b);

// ───────────── 이름에 회사가 적힌 시트 ─────────────

const spaced = (s: string): string => s.normalize('NFC').replace(/\(주\)|㈜|주식회사/g, '').toLowerCase().trim();
/** 이름이 적힌 자리. '전자'나 '건설'처럼 짧은 이름과 회사 코드는 다른 말의 일부일 때가 많아 따로 떨어져 있을 때만 본다 */
function placeOf(text: string, name: string): [number, number] | null {
  const part = '[가-힣a-z0-9]';
  const word = [...spaced(name)].filter((c) => c.trim()).map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*');
  if (!word) return null;
  const hit = new RegExp(plain(name).length < 4 || /^[\w.-]+$/.test(plain(name)) ? `(?<!${part})${word}(?!${part})` : word).exec(text);
  return hit && [hit.index, hit.index + hit[0].length];
}
/** 시트나 파일의 이름에 적힌 회사. '누리'와 '누리유통'이 모두 맞으면 긴 쪽이다 */
function namedIn(sheet: string, { code, names = [], rivals = [] }: Company): { own: boolean; name: string; at: [number, number]; text: string } | null {
  const text = spaced(sheet);
  const list = [...names.map((name) => ({ own: true, name })), ...(code ? [{ own: true, name: code }] : []), ...rivals.map((name) => ({ own: false, name }))].sort((a, b) => plain(b.name).length - plain(a.name).length);
  for (const x of list) { const at = placeOf(text, x.name); if (at) return { ...x, at, text }; }
  return null;
}
/** 글자의 모양. 'KR10'과 'KR20'은 같다 */
const shape = (s: string): string => s.replace(/\d/g, '9').replace(/[a-z]/g, 'a');
const digits = (s: string): string => s.replace(/\d+/g, '#');
/** 회사가 아니라 때나 차례를 적은 말 */
const WHEN = /^[\s_()\-.~]*((#|년|월|일|분기|상반기|하반기|전반기|후반기|상|하|말|초|sheet|시트|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|q)[\s_()\-.~]*)+$/;

/**
 * 열이 같은 시트들 가운데 다른 회사의 것. 이름에 이 법인이 적힌 시트가 있으면, 그 자리에 다른 말이 적힌 시트는 다른 회사의 것이다
 * ('지급내역_누리상사_11월' 옆의 '지급내역_누리유통_11월'). 이 법인이 적힌 것이 없으면 등록해 둔 다른 법인의 이름만 가려내고, 모두 다른 법인의 이름이면 그대로 둔다
 */
export function othersSheets(sheets: string[], who: Company): Set<string> {
  const said = sheets.map((sheet) => ({ sheet, hit: namedIn(sheet, who) }));
  const mine = said.filter((x) => x.hit?.own);
  const out = new Set(said.filter((x) => x.hit && !x.hit.own).map((x) => x.sheet));
  if (!mine.length) return out.size < sheets.length ? out : new Set();
  for (const { sheet, hit } of said) {
    if (hit) continue;
    const text = spaced(sheet);
    if (mine.some(({ hit: h }) => {
      const [a, b] = [h!.text.slice(0, h!.at[0]), h!.text.slice(h!.at[1])];
      for (let from = 0; from <= text.length; from += 1) {
        if (digits(text.slice(0, from)) !== digits(a)) continue;
        for (let to = text.length; to > from; to -= 1) {
          if (digits(text.slice(to)) !== digits(b)) continue;
          const other = text.slice(from, to).trim();
          return h!.name === who.code ? shape(other) === shape(spaced(who.code)) : !!other && !WHEN.test(digits(other));
        }
      }
      return false;
    })) out.add(sheet);
  }
  return out;
}

/** 시트 이름과 그 열 이름들을 주면, 열이 같은 것끼리 견주어 다른 회사의 시트를 고른다 */
export function awaySheets(sheets: { name: string; head: string }[], who: Company): Set<string> {
  const groups = new Map<string, string[]>();
  for (const x of sheets) groups.set(x.head, [...(groups.get(x.head) ?? []), x.name]);
  return new Set([...groups.values()].flatMap((names) => [...othersSheets([...new Set(names)], who)]));
}

/** 이미 다른 열에 분명하게 이은 원천 열. 거래처 이름으로 이은 '회사명'을 회사 열로 보지 않게 한다 */
const takenBy = (m: TableMapping): Set<string> => new Set(Object.entries(m.columns).flatMap(([k, x]) => (k !== 'entity_code' && (x.confidence ?? 100) >= 80 ? x.from ?? [] : [])));

export interface Company { /** 한 원천에 여러 회사가 있을 때 읽을 회사 코드 */ code?: string; /** 이 법인의 이름들 */ names?: string[]; /** 등록해 둔 다른 법인의 이름들 */ rivals?: string[] }

/**
 * 이름과 값 표본으로 회사 열을 고른다. 적은 코드가 보이는 열이 먼저고, 없으면 이름이 분명한 열이다.
 * 코드를 적지 않았으면 이름이 분명한 열이나, 이 법인의 이름이 적힌 열을 돌려준다. 여러 회사가 섞였는지 살펴보기 위해서다.
 */
export function companyColumn(columns: SourceColumn[], { code, names = [] }: Company = {}, taken: Set<string> = new Set()): string | undefined {
  // 이름이 흔한 모양이 아닌 열은 맨 나중에 본다
  const [sure, maybe] = [columns.filter((c) => says(c, SURE)), columns.filter((c) => maySay(c) && !taken.has(c.name)).sort((a, b) => Number(says(b, MAYBE)) - Number(says(a, MAYBE)))];
  const has = (c: SourceColumn): boolean => (code ? !!c.sample?.includes(code) : !!c.sample?.some((v) => names.some((n) => plain(n) === plain(v))));
  const near = (c: SourceColumn): boolean => !!c.sample?.some((v) => sameCompany(v, code!));
  return (code ? sure.find(has) ?? maybe.find(has) ?? sure.find(near) ?? maybe.find(near) ?? sure[0] : sure[0] ?? maybe.find(has))?.name;
}

/** 회사 열과 이 법인을 적은 값으로 거르는 조건 */
export const companyFilter = (m: TableMapping): RowFilter | undefined => { const c = m.columns.entity_code?.from?.[0]; return c ? m.filter?.find((f) => f.column === c) : undefined; };
/** 회사가 함께 읽는 표에만 적혀 있을 때 그 표와 열. 전표 줄에는 없고 전표 머리에만 있는 자료가 그렇다 */
export function joinedCompany(m: TableMapping): { lookup: Lookup; column: string } | undefined {
  const c = m.columns.entity_code?.from?.[0];
  const lookup = c ? m.lookups?.find((l) => c.startsWith(`${l.as ?? l.source}.`)) : undefined;
  return lookup && { lookup, column: c!.slice((lookup.as ?? lookup.source).length + 1) };
}
/** 이 법인을 적은 값으로 고른 것. 회사 열이 어느 표에 있든 같다 */
export function companyValues(m: TableMapping): string[] {
  const j = joinedCompany(m);
  return (j ? (j.lookup.required ? j.lookup.filter?.find((f) => f.column === j.column) : undefined) : companyFilter(m))?.values ?? [];
}

/** 회사 열을 잇고, 값을 주면 그 값인 행만 읽게 한다. 열을 비우면 회사로 거르지 않는다. 저절로 맞출 때와 사람이 고를 때 함께 쓴다. skip은 읽지 않기로 사람이 확인한 값이다 */
export function filterBy(m: TableMapping, column: string | null, values: string[] = [], skip?: string[]): TableMapping {
  const j = joinedCompany(m);
  if (j) {
    // 함께 읽는 표에서 거르면, 그 표에 짝이 없는 줄은 다른 회사의 것이라 읽지 않는다
    const here = column === m.columns.entity_code!.from![0];
    const only = here && values.length ? [{ column: j.column, values }] : [];
    const { filter: was = [], required, ...base } = j.lookup;
    const kept = [...was.filter((f) => f.column !== j.column), ...only];
    const lookups = m.lookups!.map((l) => (l === j.lookup ? { ...base, ...(kept.length ? { filter: kept } : {}), ...(only.length || (required && kept.length) ? { required: true } : {}) } : l));
    const { whole: _, ...same } = m;
    if (here) return { ...same, lookups };
    m = { ...m, lookups };
  }
  const { whole: _, filter, ...rest } = m;
  const was = m.columns.entity_code?.from?.[0];
  const list = [...(filter ?? []).filter((f) => f.column !== was && f.column !== column), ...(column && values.length ? [{ column, values, ...(skip ? { skip } : {}) }] : [])];
  return {
    ...rest, ...(list.length ? { filter: list } : {}),
    columns: {
      ...(column && hasEntity(TABLE[m.target]) ? { entity_code: { from: [column], transform: 'trim' as const, confidence: 90 } } : {}),
      // 회사 열이 '구분' 같은 말 때문에 다른 열에 어설프게 이어져 있으면 뺀다
      ...Object.fromEntries(Object.entries(m.columns).filter(([k, x]) => k !== 'entity_code' && !((x.confidence ?? 100) < 80 && x.from?.length === 1 && x.from[0] === column))),
    },
  };
}

/** 이 열에 적은 그대로의 코드가 없고 0100을 100으로 적은 것처럼 모양만 다른 값이 있으면 그 값도 함께 고른다 */
const spelled = (code: string, seen: Iterable<string>): string[] => { const all = [...new Set(seen)]; return [code, ...(all.includes(code) ? [] : all.filter((v) => sameCompany(v, code)))]; };

/** 연결 설정의 회사 코드를 바꾸면 그 코드로 거르던 조건도 함께 바꾼다. 코드를 지우면 조건도 뺀다. 이름으로 거르던 표는 사람이 고른 것이라 그대로 둔다 */
export function recode(m: TableMapping, was: string | undefined, code: string | undefined): TableMapping {
  if (!was) return m;
  const swap = <T extends { filter?: RowFilter[] }>(x: T): T => {
    if (!x.filter?.some((f) => f.values.some((v) => sameCompany(v, was)))) return x;
    const filter = x.filter.flatMap((f): RowFilter[] => (!f.values.some((v) => sameCompany(v, was)) ? [f] : code ? [{ column: f.column, values: [code] }] : []));
    return { ...x, filter: filter.length ? filter : undefined };
  };
  const own = companyFilter(m);
  const next = own ? { ...m, ...swap({ filter: [own] }) } : m;
  const others = (m.filter ?? []).filter((f) => f !== own);
  const all = own ? [...others, ...(next.filter ?? [])] : others;
  return { ...m, filter: all.length ? all : undefined, ...(m.lookups ? { lookups: m.lookups.map((l) => { const to = swap(l); return to === l || to.filter ? to : { ...to, required: undefined }; }) } : {}) };
}

/**
 * 파일마다, 때로는 한 파일 안에서도 0100과 100, '(주)누리상사'와 '누리상사'가 섞여 있다. 모양만 다른 것도 모두 읽게 한다.
 * 새 파일이 늘 들어오므로 맞춘 표에는 적어 두지 않고 읽을 때마다 찾는다. DB에는 한 가지 모양으로 적혀 있다고 본다
 */
export async function respell(source: SourceConnection, m: TableMapping, code?: string): Promise<TableMapping> {
  if (!source.local) return m;
  const widen = async (files: string[], f: RowFilter): Promise<RowFilter> => {
    const more = new Set<string>();
    for (const name of files) for await (const rows of source.read(name, { columns: [f.column], batch: LOOK })) for (const r of rows) {
      const v = toText(r[f.column]);
      if (v != null && !f.values.includes(v) && !more.has(v) && f.values.some((x) => sameCompany(x, v))) more.add(v);
    }
    return more.size ? { ...f, values: [...f.values, ...more] } : f;
  };
  const own = companyFilter(m);
  const out = own ? { ...m, filter: await Promise.all(m.filter!.map((f) => (f === own ? widen([m.source, ...(m.more ?? [])], f) : f))) } : m;
  const j = joinedCompany(m);
  const ours = (l: Lookup, f: RowFilter): boolean => (!!code && f.values.includes(code)) || (l === j?.lookup && f.column === j.column);
  if (!m.lookups?.some((l) => l.filter?.some((f) => ours(l, f)))) return out;
  return { ...out, lookups: await Promise.all(m.lookups.map(async (l) => ({ ...l, ...(l.filter ? { filter: await Promise.all(l.filter.map((f) => (ours(l, f) ? widen([l.source, ...(l.more ?? [])], f) : f))) } : {}) }))) };
}

/** 함께 읽을 표에서 이 법인의 행만 고르는 조건. 회사 열이 없으면 없음 */
export function companyRows(columns: SourceColumn[], code: string): { column: string; values: string[] } | undefined {
  const column = companyColumn(columns, { code });
  return column ? { column, values: spelled(code, columns.find((c) => c.name === column)!.sample ?? []) } : undefined;
}

/** 저절로 맞출 때 회사 열을 찾아 잇는다 */
export function ofCompany(m: TableMapping, columns: SourceColumn[], who: Company = {}): TableMapping {
  const name = companyColumn(columns, who, takenBy(m));
  return name ? filterBy(m, name, who.code ? spelled(who.code, columns.find((c) => c.name === name)!.sample ?? []) : []) : m;
}

// ───────────── 여러 표에 한 번만 묻기 ─────────────

/** 표마다 회사 열에 적힌 값. 많이 적힌 것부터 */
type Written = Record<string, string[]>;
/** 회사 열은 이었지만 어느 값이 이 법인인지 정하지 않아, 이대로면 수집이 멈추는 표 */
export const mixedIn = (list: TableMapping[], seen: Written): TableMapping[] => list.filter((m) => m.enabled && !m.whole && m.columns.entity_code?.from?.length && !companyValues(m).length && (seen[m.target]?.length ?? 0) > 1);
/** 고른 값만 읽게 한다. 다른 회사의 자료만 있는 표도 거른다. 0100과 100처럼 적은 모양이 다르면 그 표에 적힌 대로 고른다 */
export const onlyOurs = (list: TableMapping[], seen: Written, picked: string[]): TableMapping[] => list.map((m) => {
  const [column, all] = [m.columns.entity_code?.from?.[0], seen[m.target] ?? []];
  if (!m.enabled || m.whole || !column || !all.length || companyValues(m).length) return m;
  const own = all.filter((v) => picked.some((p) => sameCompany(p, v)));
  return filterBy(m, column, own.length ? own : picked);
});

const LOOK = 5000;
/** 회사 차례로 적힌 자료는 앞쪽만 보면 한 회사만 있는 것 같다. 올린 파일은 끝까지 보고, 큰 DB는 앞쪽만 본다 */
const upTo = (source: SourceConnection): { batch: number; limit?: number } => ({ batch: LOOK, ...(source.local ? {} : { limit: LOOK }) });
/** 회사를 적은 열은 몇 가지 값만 되풀이된다 */
const KINDS = 30;
const numeric = (v: string): boolean => /^[\d.,\s/:-]+$/.test(v);
/** 표준 ERP의 짝은 회사 열이 없는 표(거래처 기본, 품목 기본)를 이미 알고 만든 것이다 */
const standard = (m: TableMapping): boolean => / 표준$/.test(m.origin ?? '');

/** 이름과 표본으로 알 수 없을 때, 앞의 행을 읽어 적은 회사 코드가 실제로 들어 있는 열을 찾는다 */
export async function seekCompany(source: SourceConnection, m: TableMapping, columns: SourceColumn[], code: string): Promise<TableMapping> {
  const now = companyFilter(m)?.column;
  if (!hasEntity(TABLE[m.target]) || (standard(m) && !now) || (now && columns.find((c) => c.name === now)?.sample?.includes(code))) return m;
  const taken = takenBy(m);
  const rank = (c: SourceColumn): number => (says(c, SURE) ? 0 : taken.has(c.name) ? 9 : maySay(c) ? 1 : c.sample?.length && c.sample.every(numeric) ? 9 : 2);
  // '회사코드' 열이 있는데 적은 코드가 거기 없으면 코드를 잘못 적은 것이다. 부서나 공장에 같은 글자가 있어도 그 열로 거르지 않는다
  const top = now && says(columns.find((c) => c.name === now)!, SURE) ? 1 : 2;
  const list = columns.filter((c) => !standard(m) || c.name === now).map((c) => ({ name: c.name, rank: rank(c), hit: 0, near: 0, kinds: new Set<string>() })).filter((c) => c.rank <= top).sort((a, b) => a.rank - b.rank).slice(0, 60);
  if (!list.length) return m;
  for (const name of [m.source, ...(m.more ?? [])]) {
    for await (const rows of source.read(name, { columns: list.map((c) => c.name), batch: LOOK, limit: LOOK })) {
      for (const r of rows) for (const c of list) {
        const v = toText(r[c.name]);
        if (v == null) continue;
        if (v === code) c.hit += 1; else if (sameCompany(v, code)) c.near += 1;
        if (c.kinds.size <= KINDS) c.kinds.add(v);
      }
    }
  }
  const best = (by: 'hit' | 'near', to: number) => list.filter((c) => c[by] && c.rank <= to && (c.rank < 2 || c.kinds.size <= KINDS)).sort((a, b) => a.rank - b.rank || b[by] - a[by])[0];
  let found = best('hit', 2)?.name;
  // 회사 차례로 적힌 큰 표는 이 법인의 행이 한참 뒤에 나온다. 이름이 회사 같은 열은 표 전체에 물어본다
  const within = async (name: string): Promise<boolean> => !!(await source.count(m.source, [{ column: name, op: 'in', value: [code] }]));
  if (now && found && found !== now && await within(now)) found = now;
  if (!now && !found) for (const c of list.filter((x) => x.rank === 1).slice(0, 5)) if (await within(c.name)) { found = c.name; break; }
  const near = found ? undefined : best('near', 1);
  if (near) return filterBy(m, near.name, spelled(code, near.kinds));
  return found && found !== now ? filterBy(m, found, [code]) : m;
}

/** 거르지 않으면 회사 열에 어떤 값이 적혀 있는지. 많이 적힌 것부터 적고, 모양만 다른 것은 하나로 본다. 적은 코드의 자료가 하나도 없을 때와 사람이 이 법인의 값을 고를 때 보인다 */
export async function companiesIn(source: SourceConnection, m: TableMapping): Promise<string[]> {
  const j = joinedCompany(m);
  const column = j?.column ?? m.columns.entity_code?.from?.[0];
  if (!column) return [];
  const seen = new Map<string, number>();
  const at = j?.lookup ?? m;
  const where: SourceFilter[] = (at.filter ?? []).filter((f) => f.column !== column).map((f) => ({ column: f.column, op: 'in', value: f.values }));
  for (const name of [at.source, ...(at.more ?? [])]) {
    for await (const rows of source.read(name, { columns: [column], where, ...upTo(source) })) for (const r of rows) { const v = toText(r[column]); if (v && !saysTotal(v)) seen.set(v, (seen.get(v) ?? 0) + 1); }
  }
  const out: string[] = [];
  for (const [v] of [...seen].sort((a, b) => b[1] - a[1])) if (!out.some((x) => sameCompany(x, v))) out.push(v);
  return out;
}

/** 이 법인의 행만 읽고 있는지. 붙인 표로 거르는 것도 본다 */
const readsOnly = (m: TableMapping, code: string): boolean => !!companyValues(m).length || [...(m.filter ?? []), ...(m.lookups ?? []).flatMap((l) => (l.required ? l.filter ?? [] : []))].some((f) => f.values.includes(code));

/** 공장이나 지점은 한 회사 안에도 여럿이라 뺀다 */
const NAMES_COMPANY = /회사|법인|계열|관계사|회원사|그룹사|firm|corp|company|entity/i;
/** 회사를 뜻하는 말이 있어도 회사의 이름이나 코드를 적는 열이 아니다 */
const ABOUT = /번호|등록|설립|주소|여부|유형|일자|날짜|date|type|address|(?<![a-z])(no|num|number)$/i;
/** 누구의 것인지 적지 않은 사업자번호. 카드사가 그룹에 주는 자료에서는 가맹점이 아니라 카드를 쓴 회사의 번호다 */
const BIZ_NO = /^(법인)?사업자(등록)?번호$|^(biz|business)_?(reg_?)?(no|num|number)$|^tax_?id$/i;
/** 거래의 상대를 적는 열 */
const WHOM = ['merchant_name', 'counterparty_name'];
/** 계열사는 몇 곳이 여러 번 되풀이된다. 가짓수가 이보다 많으면 거래처를 적은 것이다 */
const FEW = 12;
const often = (kinds: number, rows: number): boolean => kinds <= FEW && kinds * 4 <= rows;

/** 상대는 여럿인데 몇 가지만 되풀이되는 사업자번호 열과 그 값들. 상대의 번호가 아니라 우리 쪽 회사의 번호다 */
export async function ourNumbers(source: SourceConnection, m: TableMapping): Promise<{ column: string; seen: string[] } | null> {
  if (TRADE[m.target] || m.pair || m.target === 'journal_entries') return null;
  const c = (await source.columns(m.source)).find((x) => says(x, BIZ_NO));
  const whom = WHOM.map((k) => m.columns[k]?.from).find((f) => f?.length === 1)?.[0];
  if (!c || !whom) return null;
  const [seen, them] = [new Set<string>(), new Set<string>()];
  let n = 0;
  for (const name of [m.source, ...(m.more ?? [])]) for await (const rows of source.read(name, { columns: [c.name, whom], ...upTo(source) })) for (const r of rows) {
    const [v, w] = [toText(r[c.name]), toText(r[whom])];
    if (v && !saysTotal(v)) { n += 1; if (seen.size <= FEW) seen.add(v); }
    if (w && them.size <= FEW * 3) them.add(w);
  }
  return seen.size && often(seen.size, n) && them.size >= seen.size * 3 ? { column: c.name, seen: [...seen] } : null;
}
/**
 * 회사를 적은 것으로 보이는데 잇지 않은 열과, 거기 함께 적힌 이름들.
 * 지급 목록의 '회사명'은 거래처일 때가 많다. 계열사는 몇 곳이 여러 번 되풀이되므로 가짓수가 적을 때만 본다
 */
async function othersIn(source: SourceConnection, m: TableMapping): Promise<{ column: string; seen: string[] } | null> {
  const taken = new Set(Object.values(m.columns).flatMap((x) => x.from ?? []));
  const list = (await source.columns(m.source)).filter((c) => says(c, NAMES_COMPANY) && (says(c, MAYBE) || (maySay(c) && !says(c, ABOUT))) && !taken.has(c.name));
  const number = await ourNumbers(source, m);
  if (number && number.seen.length > 1) return number;
  if (!list.length) return null;
  const seen = new Map(list.map((c) => [c.name, [] as string[]]));
  let n = 0;
  for (const name of [m.source, ...(m.more ?? [])]) {
    for await (const rows of source.read(name, { columns: list.map((c) => c.name), ...upTo(source) })) for (const r of rows) {
      n += 1;
      for (const [c, all] of seen) { const v = toText(r[c]); if (v && !saysTotal(v) && all.length <= FEW && !all.some((x) => sameCompany(x, v))) all.push(v); }
    }
  }
  const [hit] = [...seen].filter(([, all]) => all.length > 1 && often(all.length, n));
  return hit ? { column: hit[0], seen: hit[1] } : null;
}

const quote = (list: string[]): string => list.slice(0, 3).map((v) => `'${v.slice(0, 30)}'`).join(', ');
/** '1000'은 회사 코드이기도 하고 공장 코드이기도 하다. 회사라고 적히지 않은 열에서 코드로 골랐으면 같은 회사의 다른 공장이 빠질 수 있다 */
async function plantNote(source: SourceConnection, m: TableMapping): Promise<string | null> {
  const f = companyFilter(m);
  if (!f?.values.length || f.values.some((v) => /[가-힣]/.test(v))) return null;
  const c = (await source.columns(m.source)).find((x) => x.name === f.column);
  if (!c || says(c, SURE) || says(c, NAMES_COMPANY)) return null;
  const rest = (await companiesIn(source, m)).filter((v) => ![...f.values, ...(f.skip ?? [])].some((x) => sameCompany(x, v)));
  return rest.length ? `${f.column} 열의 값이 ${quote(f.values)}인 줄만 읽고 ${rest.length > 3 ? `${quote(rest)} 등 ${rest.length}가지는` : josa(quote(rest), '은', '는')} 읽지 않습니다. 이 열이 한 회사 안의 공장이나 부서를 적은 것이면 '받는 방식과 함께 읽는 표'에서 '모두 이 법인의 자료'를 골라 주세요. 고른 값이 맞으면 그 아래 '고른 값만 읽기'를 눌러 주세요.` : null;
}

/** 저장하기 전에 하는 말. 회사 열을 이어 놓고 이 법인의 값을 고르지 않은 것까지 본다. 그대로 두면 적재 점검이 멈춘다 */
export async function askCompany(source: SourceConnection, m: TableMapping, who: Company): Promise<string | null> {
  const note = await companyNote(source, m, who);
  if (note || m.whole || companyValues(m).length) return note;
  const list = await companiesIn(source, m);
  return list.length > 1 ? `${m.columns.entity_code.from![0]} 열에 ${list.length > 3 ? `${quote(list)} 등 ${list.length}가지가` : josa(quote(list), '이', '가')} 함께 적혀 있습니다. '받는 방식과 함께 읽는 표'에서 이 법인을 적은 값에 표시해 주세요. 정하지 않으면 수집이 멈춥니다. 모두 이 법인의 자료면 그렇다고 골라 주세요.` : null;
}

/** 이 표를 한 회사로 거르지 않아 다른 회사의 자료가 섞일 수 있거나, 이 회사의 자료가 빠질 수 있으면 하는 말. 맞추기, 미리 보기, 적재 점검이 함께 쓴다 */
export async function companyNote(source: SourceConnection, m: TableMapping, who: Company): Promise<string | null> {
  const { code } = who;
  if (m.whole || !hasEntity(TABLE[m.target])) return null;
  // 파일 이름에 다른 법인이 적혀 있다. 회사 열로 거르고 있으면 그 열이 말해 준다
  if (!companyValues(m).length) {
    const files = [m.source, ...(m.more ?? [])].map((sheet) => ({ sheet, hit: namedIn(sheet, who) }));
    const rival = files.find((x) => x.hit && !x.hit.own);
    if (rival && !files.some((x) => x.hit?.own)) return `'${rival.sheet}'에는 다른 법인의 이름(${rival.hit!.name})이 적혀 있습니다. 이 법인의 자료가 맞으면 '받는 방식과 함께 읽는 표'에서 '모두 이 법인의 자료'를 골라 주세요.`;
  }
  if (!code) {
    // 회사 열로 이은 열에 여러 회사가 있으면 적재 점검이 멈추므로, 여기서는 잇지 않은 열만 본다
    const mixed = m.columns.entity_code?.from?.length || m.filter?.length ? null : await othersIn(source, m);
    if (!mixed) return null;
    const names = mixed.seen.slice(0, 3).map((v) => `'${v.slice(0, 30)}'`).join(', ');
    return `${mixed.column} 열에 ${mixed.seen.length > 3 ? `${names} 등 ${mixed.seen.length}가지가` : josa(names, '이', '가')} 함께 적혀 있습니다. 여러 회사의 자료면 '받는 방식과 함께 읽는 표'에서 이 열을 고르고 이 법인을 적은 값에 표시해 주세요. 모두 이 법인의 자료면 그렇다고 골라 주세요.`;
  }
  if (readsOnly(m, code)) return plantNote(source, m);
  const name = m.columns.entity_code?.from?.[0] ?? companyColumn(await source.columns(m.source), { code }, takenBy(m));
  if (name) return `회사가 적힌 열(${name})로 거르지 않아 다른 회사의 자료도 함께 들어올 수 있습니다. '받는 방식과 함께 읽는 표'에서 회사가 적힌 열을 고르면 ${code}의 자료만 읽습니다.`;
  // 파일 이름이 모두 이 법인의 것이라고 말해 준다
  const named = source.local && [m.source, ...(m.more ?? [])].every((sheet) => namedIn(sheet, who)?.own);
  return standard(m) || named ? null : `회사 코드 ${josa(code, '이', '가')} 적힌 열을 찾지 못해 표 전체를 이 법인의 자료로 읽습니다. 다른 회사가 섞여 있으면 '받는 방식과 함께 읽는 표'에서 회사가 적힌 열을 고르고, 모두 이 법인의 자료면 그렇다고 골라 주세요.`;
}

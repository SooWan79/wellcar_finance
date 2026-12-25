// 여러 회사의 자료가 섞인 원천에서 이 법인의 행만 읽게 한다. 맞추기, 확인, 미리 보기, 수집이 모두 여기의 규칙만 쓴다.
import { TABLE, hasEntity } from '../dict/tables.ts';
import { josa } from '../format.ts';
import { saysTotal, toText } from './parse.ts';
import type { SourceColumn, SourceConnection, SourceFilter, TableMapping } from './types.ts';

/** 이름만 봐도 회사 코드인 열 */
const SURE = /^(z{0,2}bukrs(_vf)?|cd_company|co_?cd|company_?(code|cd|id|seq)?|comp_?(code|cd)|entity_?(code|cd|id)|corp_?(code|cd)|회사(코드)?|법인(코드)?)$/i;
/**
 * 회사를 적는 열일 수 있는 이름. '회사명'은 거래처의 이름일 때도 있고 '사업장'은 한 회사 안의 공장일 때도 있다.
 * 그래서 이름만으로는 정하지 않고, 적은 회사 코드나 이 법인의 이름이 그 열에 있을 때만 회사 열로 본다.
 */
const MAYBE = /^(소속)?(회사|법인|계열사|계열회사|관계사|관계회사|자회사|지사|지점|사업장|사업부|소속)(명|명칭|이름|구분|번호|코드|id)?$|^(cd|nm|no|tp|gb)_?(firm|corp|company|comp|co|entity|bizarea)$|^(firm|corp|corporation|company|comp|co|entity|legal_?entity|subsidiary|affiliate|bu|biz_?unit|business_?unit|business_?area|plant|site|branch|division)(_?(name|nm|no|num|number|cd|code|id|seq|type|tp|gb))?$/i;

const says = (c: SourceColumn, re: RegExp): boolean => [c.name, c.label ?? ''].some((x) => re.test(x.replace(/\s/g, '')));
/** 회사 이름을 견줄 때 '(주)'와 띄어쓰기는 보지 않는다 */
const plain = (s: string): string => s.replace(/\(주\)|㈜|주식회사|\s/g, '').toLowerCase();
/** 엑셀은 회사 코드 0100을 100으로, 1000을 1000.0으로 바꿔 놓기도 한다. 대소문자와 함께 같은 것으로 본다 */
const bare = (s: string): string => { const t = plain(s); return /^\d+(\.0+)?$/.test(t) ? t.replace(/\.0+$/, '').replace(/^0+(?=\d)/, '') : t; };
export const sameCompany = (a: string, b: string): boolean => bare(a) === bare(b);

/** 이미 다른 열에 분명하게 이은 원천 열. 거래처 이름으로 이은 '회사명'을 회사 열로 보지 않게 한다 */
const takenBy = (m: TableMapping): Set<string> => new Set(Object.entries(m.columns).flatMap(([k, x]) => (k !== 'entity_code' && (x.confidence ?? 100) >= 80 ? x.from ?? [] : [])));

export interface Company { /** 한 원천에 여러 회사가 있을 때 읽을 회사 코드 */ code?: string; /** 이 법인의 이름들 */ names?: string[] }

/**
 * 이름과 값 표본으로 회사 열을 고른다. 적은 코드가 보이는 열이 먼저고, 없으면 이름이 분명한 열이다.
 * 코드를 적지 않았으면 이름이 분명한 열이나, 이 법인의 이름이 적힌 열을 돌려준다. 여러 회사가 섞였는지 살펴보기 위해서다.
 */
export function companyColumn(columns: SourceColumn[], { code, names = [] }: Company = {}, taken: Set<string> = new Set()): string | undefined {
  const [sure, maybe] = [columns.filter((c) => says(c, SURE)), columns.filter((c) => says(c, MAYBE) && !taken.has(c.name))];
  const has = (c: SourceColumn): boolean => (code ? !!c.sample?.includes(code) : !!c.sample?.some((v) => names.some((n) => plain(n) === plain(v))));
  const near = (c: SourceColumn): boolean => !!c.sample?.some((v) => sameCompany(v, code!));
  return (code ? sure.find(has) ?? maybe.find(has) ?? sure.find(near) ?? maybe.find(near) ?? sure[0] : sure[0] ?? maybe.find(has))?.name;
}

/** 회사 열과 이 법인을 적은 값으로 거르는 조건 */
export const companyFilter = (m: TableMapping): { column: string; values: string[] } | undefined => { const c = m.columns.entity_code?.from?.[0]; return c ? m.filter?.find((f) => f.column === c) : undefined; };

/** 회사 열을 잇고, 값을 주면 그 값인 행만 읽게 한다. 열을 비우면 회사로 거르지 않는다. 저절로 맞출 때와 사람이 고를 때 함께 쓴다 */
export function filterBy(m: TableMapping, column: string | null, values: string[] = []): TableMapping {
  const { whole: _, filter, ...rest } = m;
  const was = m.columns.entity_code?.from?.[0];
  const list = [...(filter ?? []).filter((f) => f.column !== was && f.column !== column), ...(column && values.length ? [{ column, values }] : [])];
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

const LOOK = 5000;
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
  const rank = (c: SourceColumn): number => (says(c, SURE) ? 0 : taken.has(c.name) ? 9 : says(c, MAYBE) ? 1 : c.sample?.length && c.sample.every(numeric) ? 9 : 2);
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

/** 거르지 않으면 회사 열에 어떤 값이 적혀 있는지. 많이 적힌 것부터. 적은 코드의 자료가 하나도 없을 때와 사람이 이 법인의 값을 고를 때 보인다 */
export async function companiesIn(source: SourceConnection, m: TableMapping): Promise<string[]> {
  const column = m.columns.entity_code?.from?.[0];
  if (!column || (m.lookups ?? []).some((l) => column.startsWith(`${l.as ?? l.source}.`))) return [];
  const seen = new Map<string, number>();
  const where: SourceFilter[] = (m.filter ?? []).filter((f) => f.column !== column).map((f) => ({ column: f.column, op: 'in', value: f.values }));
  for (const name of [m.source, ...(m.more ?? [])]) {
    for await (const rows of source.read(name, { columns: [column], where, batch: LOOK, limit: LOOK })) for (const r of rows) { const v = toText(r[column]); if (v && !saysTotal(v)) seen.set(v, (seen.get(v) ?? 0) + 1); }
  }
  return [...seen].sort((a, b) => b[1] - a[1]).map(([v]) => v);
}

/** 이 법인의 행만 읽고 있는지. 붙인 표로 거르는 것도 본다 */
const readsOnly = (m: TableMapping, code: string): boolean => !!companyFilter(m)?.values.length || [...(m.filter ?? []), ...(m.lookups ?? []).flatMap((l) => (l.required ? l.filter ?? [] : []))].some((f) => f.values.includes(code));

/** 공장이나 지점은 한 회사 안에도 여럿이라 뺀다 */
const NAMES_COMPANY = /회사|법인|계열|관계사|firm|corp|company|entity/i;
/**
 * 회사를 적은 것으로 보이는데 잇지 않은 열과, 거기 함께 적힌 이름들.
 * 지급 목록의 '회사명'은 거래처일 때가 많다. 계열사는 몇 곳이 여러 번 되풀이되므로 가짓수가 적을 때만 본다
 */
async function othersIn(source: SourceConnection, m: TableMapping): Promise<{ column: string; seen: string[] } | null> {
  const taken = new Set(Object.values(m.columns).flatMap((x) => x.from ?? []));
  const list = (await source.columns(m.source)).filter((c) => says(c, MAYBE) && says(c, NAMES_COMPANY) && !taken.has(c.name));
  if (!list.length) return null;
  const seen = new Map(list.map((c) => [c.name, [] as string[]]));
  let n = 0;
  for (const name of [m.source, ...(m.more ?? [])]) {
    for await (const rows of source.read(name, { columns: list.map((c) => c.name), batch: LOOK, limit: LOOK })) for (const r of rows) {
      n += 1;
      for (const [c, all] of seen) { const v = toText(r[c]); if (v && !saysTotal(v) && all.length <= 12 && !all.some((x) => sameCompany(x, v))) all.push(v); }
    }
  }
  const [hit] = [...seen].filter(([, all]) => all.length > 1 && all.length <= 12 && all.length * 4 <= n);
  return hit ? { column: hit[0], seen: hit[1] } : null;
}

/** 이 표를 한 회사로 거르지 않아 다른 회사의 자료가 섞일 수 있으면 하는 말. 맞추기, 미리 보기, 적재 점검이 함께 쓴다 */
export async function companyNote(source: SourceConnection, m: TableMapping, code: string | undefined): Promise<string | null> {
  if (m.whole || !hasEntity(TABLE[m.target])) return null;
  if (!code) {
    // 회사 열로 이은 열에 여러 회사가 있으면 적재 점검이 멈추므로, 여기서는 잇지 않은 열만 본다
    const mixed = m.columns.entity_code?.from?.length || m.filter?.length ? null : await othersIn(source, m);
    if (!mixed) return null;
    const names = mixed.seen.slice(0, 3).map((v) => `'${v.slice(0, 30)}'`).join(', ');
    return `${mixed.column} 열에 ${mixed.seen.length > 3 ? `${names} 등 ${mixed.seen.length}가지가` : josa(names, '이', '가')} 함께 적혀 있습니다. 여러 회사의 자료면 '받는 방식과 함께 읽는 표'에서 이 열을 고르고 이 법인을 적은 값에 표시해 주세요. 모두 이 법인의 자료면 그렇다고 골라 주세요.`;
  }
  if (readsOnly(m, code)) return null;
  const name = m.columns.entity_code?.from?.[0] ?? companyColumn(await source.columns(m.source), { code }, takenBy(m));
  if (name) return `회사가 적힌 열(${name})로 거르지 않아 다른 회사의 자료도 함께 들어올 수 있습니다. '받는 방식과 함께 읽는 표'에서 회사가 적힌 열을 고르면 ${code}의 자료만 읽습니다.`;
  return standard(m) ? null : `회사 코드 ${josa(code, '이', '가')} 적힌 열을 찾지 못해 표 전체를 이 법인의 자료로 읽습니다. 다른 회사가 섞여 있으면 '받는 방식과 함께 읽는 표'에서 회사가 적힌 열을 고르고, 모두 이 법인의 자료면 그렇다고 골라 주세요.`;
}

// 조회 결과를 읽기 전에 채워 둘 것: 거래가 없어 빠진 달, 아직 마감하지 않은 달.
import type { Db } from '../db/types.ts';
import type { EntityNode } from '../api/contract.ts';
import type { ResultSet } from '../types.ts';
import { TABLE } from '../dict/tables.ts';
import { REFS } from '../detect/refs.ts';
import { int, josa, monthKo } from '../format.ts';
import { addDays, addMonths, monthOf, monthStart, weekStart } from '../time.ts';
import { DIMS } from './semantic.ts';
import type { DimKey, Measure } from './semantic.ts';
import { baseOf, measuresOf } from './compile.ts';
import type { Compiled } from './compile.ts';
import { earlier } from './period.ts';
import { isTime, seen } from './plan.ts';
import type { Plan } from './plan.ts';

interface Env { mart: Db; codes: string[]; entities: EntityNode[] }
/** 이 질문이 본 법인 */
const codesOf = (p: Plan, env: Env): string => JSON.stringify(env.codes.filter((c) => {
  const e = env.entities.find((x) => x.entity_code === c);
  return (!p.entities.length || p.entities.includes(c)) && !p.without?.includes(c) && (!p.etype || (p.etype === 'KR' ? e?.country === 'KR' : e?.entity_type === p.etype));
}));
const edge = (env: Env, codes: string, how: 'min' | 'max', table: string, col: string): string | null =>
  env.mart.get<{ d: string | null }>(`SELECT ${how}(${col}) AS d FROM ${table} WHERE entity_code IN (SELECT value FROM json_each(:codes)) AND ${col} <> ''`, { codes })?.d ?? null;

/** 시간 기준의 열쇠와 다음 열쇠 */
const keyOf = (d: DimKey, day: string): string => (d === 'month' ? monthOf(day) : d === 'week' ? weekStart(day) : d === 'quarter' ? `${day.slice(0, 4)}년 ${Math.ceil(+day.slice(5, 7) / 3)}분기` : d === 'year' ? `${day.slice(0, 4)}년` : day);
const next = (d: DimKey, day: string): string => (d === 'day' ? addDays(day, 1) : d === 'week' ? addDays(weekStart(day), 7) : monthStart(addMonths(monthOf(day), d === 'month' ? 1 : d === 'quarter' ? 3 - ((+day.slice(5, 7) - 1) % 3) : 13 - +day.slice(5, 7))));
/** 열쇠가 가리키는 때의 첫날 */
const dayOf = (d: DimKey, k: string): string => (d === 'month' ? monthStart(k) : d === 'quarter' ? `${k.slice(0, 4)}-${String(Number(k.slice(6, 7)) * 3 - 2).padStart(2, '0')}-01` : d === 'year' ? `${k.slice(0, 4)}-01-01` : k);

/** 거래가 없어 결과에서 빠진 달을 넣는다. 더할 수 있는 값은 0, 비율과 평균은 빈칸이다. 자료가 시작되기 전은 채우지 않는다 */
export function fillTimes(asked: Plan, c: Compiled, r: ResultSet, env: Env): { result: ResultSet; note: string[] } {
  const p = seen(asked);
  const same = { result: r, note: [] };
  const time = p.dims.find(isTime);
  const ms = measuresOf(p);
  if (p.kind === 'list' || !time || p.top || p.dims.filter(isTime).length > 1 || !r.rows.length || r.truncated || ms.some((m) => m.latest) || p.limits.some((l) => l.on === 'group' || l.on === 'count')) return same;
  const ti = r.columns.indexOf(DIMS[time].label);
  const had = r.rows.map((x) => x[ti]).filter((v): v is string => typeof v === 'string' && !!v).sort();
  if (ti < 0 || !had.length) return same;
  let [from, to] = [dayOf(time, had[0]), dayOf(time, had[had.length - 1])];
  const m = ms[0] as Measure | undefined;
  const base = baseOf(p, m);
  if (p.period) {
    const id = p.base.startsWith('rule:') ? p.base.slice(5) : null;
    const [table, col] = id ? [REFS[id].table, TABLE[REFS[id].table]?.dateColumn] : [base.table, /^\w+\.(\w+)$/.exec(base.date ?? '')?.[1]];
    if (!table || !col) return same;
    const codes = codesOf(p, env);
    const first = edge(env, codes, 'min', table, col)?.slice(0, 10);
    if (!first) return same;
    const start = first.length === 7 ? monthStart(first) : first;
    from = [p.period.from > start ? p.period.from : start, from].sort()[0];
    const last = base.dateType === 'month' ? edge(env, codes, 'max', table, col) : null;
    const until = last && monthStart(last) < p.period.to ? monthStart(last) : p.period.to;
    to = [until, to].sort()[1];
  }
  const keys: string[] = [];
  for (let d = from; keyOf(time, d) <= keyOf(time, to) && keys.length <= 500; d = next(time, d)) keys.push(keyOf(time, d));
  const others = c.dims.map((d) => r.columns.indexOf(d.name)).filter((i) => i >= 0 && i !== ti);
  const groups = [...new Map(r.rows.map((x) => [JSON.stringify(others.map((i) => x[i])), x])).values()];
  if (keys.length * groups.length > 500) return same;
  const idOf = (k: unknown, x: unknown[]): string => JSON.stringify([k, ...others.map((i) => x[i])]);
  const have = new Set(r.rows.map((x) => idOf(x[ti], x)));
  const zero = new Set(c.measures.filter((x) => x.role !== 'share' && x.format !== 'pct' && !(x.role === 'main' && ms.find((y) => y.key === x.key)?.ratio)).map((x) => x.name));
  const added = keys.flatMap((k) => groups.filter((g) => !have.has(idOf(k, g))).map((g) => r.columns.map((name, i) => (i === ti ? k : others.includes(i) ? g[i] : zero.has(name) ? 0 : null))));
  if (!added.length) return same;
  const rows = [...r.rows, ...added].sort((a, b) => (String(a[ti] ?? '') < String(b[ti] ?? '') ? -1 : a[ti] === b[ti] ? 0 : 1));
  const word = { month: '달', week: '주', day: '날', quarter: '분기', year: '해' }[time as 'month'];
  return { result: { ...r, rows }, note: [zero.has(c.measures.find((x) => x.role === 'main')?.name ?? '') ? `자료가 없는 ${josa(word, '은', '는')} 0으로 채웠습니다.` : `자료가 없는 ${josa(word, '은', '는')} 비워 두었습니다.`] };
}

/** 달마다 쌓는 자료가 언제까지 있고 어디까지 마감되었는지. 마감 전의 값은 바뀔 수 있으므로 밝힌다 */
export function monthNotes(asked: Plan, env: Env): string[] {
  const p = seen(asked);
  if (p.kind !== 'agg' && p.kind !== 'list') return [];
  const out: string[] = [];
  const codes = codesOf(p, env);
  const ms = measuresOf(p);
  const byTime = p.dims.some(isTime);
  const told = new Set<string>();
  for (const m of ms.length ? ms : [undefined]) {
    const base = baseOf(m && !p.base.startsWith('rule:') ? { ...p, base: m.base } : p, m);
    const col = /^\w+\.(\w+)$/.exec(base.date ?? '')?.[1];
    if (base.dateType !== 'month' || !col || base.table.startsWith('rule:')) continue;
    const label = ms.length > 1 && m ? m.label : '';
    const range = p.period ? [monthOf((p.compare ? earlier(p.period, p.compare) : p.period).from), monthOf(p.period.to)] : ['', '9999-12'];
    const latest = !!m?.latest && !byTime;
    const last = env.mart.get<{ d: string | null }>(`SELECT max(${col}) AS d FROM ${base.table} WHERE entity_code IN (SELECT value FROM json_each(:codes)) AND ${col} BETWEEN :a AND :b`, { codes, a: range[0], b: range[1] })?.d;
    if (!last) {
      const all = p.period && edge(env, codes, 'max', base.table, col);
      if (all) out.push(`${label ? `${josa(label, '은', '는')} ` : ''}${monthKo(all)}까지의 자료가 있습니다.`);
      continue;
    }
    const key = `${base.table} ${latest}`;
    if (told.has(key)) continue;
    told.add(key);
    const short = !!p.period && last < range[1];
    if (latest) out.push(`${label ? `${josa(label, '은', '는')} ` : ''}가장 최근인 ${monthKo(last)} 말의 값입니다.`);
    if (base.table !== 'monthly_financials') { if (short && !latest) out.push(`${label ? `${josa(label, '은', '는')} ` : ''}${monthKo(last)}까지의 자료입니다.`); continue; }
    const months = env.mart.all<{ month: string; n: number; open: number }>(`SELECT month, count(*) AS n, sum(coalesce(closed_date, '') = '') AS open FROM monthly_financials f WHERE entity_code IN (SELECT value FROM json_each(:codes)) AND month BETWEEN :a AND :b${latest ? ' AND month = (SELECT max(z.month) FROM monthly_financials z WHERE z.entity_code = f.entity_code AND z.month BETWEEN :a AND :b)' : ''} GROUP BY month ORDER BY month`, { codes, a: range[0], b: range[1] });
    const open = months.filter((x) => x.open);
    if (!open.length) { if (short && !latest) out.push(`${label ? `${josa(label, '은', '는')} ` : ''}${monthKo(last)}까지 마감한 자료입니다.`); continue; }
    if (short && !latest) out.push(`${label ? `${josa(label, '은', '는')} ` : ''}${monthKo(last)}까지의 자료입니다.`);
    if (open.length > 2) out.push(`${monthKo(open[0].month)}부터 ${monthKo(open[open.length - 1].month)}까지는 아직 마감하지 않은 법인이 있어 바뀔 수 있습니다.`);
    else for (const x of open) out.push(`${josa(monthKo(x.month), '은', '는')} ${x.open === x.n ? '아직' : `법인 ${int(x.n)}곳 가운데 ${int(x.open)}곳이 아직`} 마감 전이라 바뀔 수 있습니다.`);
  }
  return out;
}

// 지표와 탐지기가 어떤 표의 어떤 열을 보고 판단하는지. 손으로 적으면 규칙이 바뀔 때 어긋나므로 실제로 돌리는 SQL에서 뽑는다.
import type { Db } from '../db/types.ts';
import { TABLE } from '../dict/tables.ts';
import { DETECTOR, INDICATOR } from '../detect/catalog.ts';
import { DETECTOR_IMPLS } from '../detect/ai/index.ts';
import type { DetectorImpl } from '../detect/ai/types.ts';
import { ALL_RULES } from '../detect/rules/index.ts';
import { tokenize } from '../ask/sqlguard.ts';
import type { Token } from '../ask/sqlguard.ts';

export interface Need { id: string; name: string }
/** 표 → 열 → 그 열이 비면 제대로 점검하지 못하는 지표와 탐지기 */
export type Needs = Record<string, Record<string, Need[]>>;

const is = (t: Token | undefined, s: string): boolean => t?.kind !== 'string' && t?.text.toUpperCase() === s;
const word = (t: Token | undefined): t is Token => t?.kind === 'word' || t?.kind === 'quoted';
const STOP = new Set(['ON', 'WHERE', 'GROUP', 'ORDER', 'LEFT', 'INNER', 'CROSS', 'JOIN', 'HAVING', 'LIMIT', 'UNION', 'WINDOW', 'USING', 'NATURAL', 'EXCEPT', 'INTERSECT', 'FULL', 'RIGHT', 'OUTER', 'SET']);

/** SQL 하나가 조건이나 계산에 쓰는 열을 '표.열'로 돌려준다. 보여 주려고 그대로 옮기기만 하는 열은 뺀다. whole이면 마지막 결과의 목록도 쓰는 것으로 센다 */
export function usedColumns(sql: string, whole = false): Set<string> {
  const t = tokenize(sql.replace(/\{scope:(\w+)\}/g, "$1.entity_code = ''").replace(/\{voucher:(\w+)\}/g, '$1.amount_krw'));
  // 괄호 깊이와, 지금 있는 SELECT 목록의 깊이
  const depth: number[] = [];
  let d = 0;
  for (const x of t) { if (x.kind === 'punct' && x.text === ')') d -= 1; depth.push(d); if (x.kind === 'punct' && x.text === '(') d += 1; }
  // WITH로 이름 붙인 결과가 읽는 표
  const parts = new Map<string, [number, number]>();
  for (let i = 0; i < t.length; i += 1) if (word(t[i]) && is(t[i + 1], 'AS') && is(t[i + 2], '(') && (is(t[i - 1], 'WITH') || is(t[i - 1], 'RECURSIVE') || is(t[i - 1], ','))) { let e = i + 3; while (e < t.length && depth[e] > depth[i + 2]) e += 1; parts.set(t[i].text, [i + 3, e]); }
  // 별명이 가리키는 표. 같은 별명을 여러 곳에서 쓰면 모두 담는다
  const alias = new Map<string, Set<string>>();
  const put = (a: string, name: string) => alias.set(a, (alias.get(a) ?? new Set()).add(name));
  const from: [number, string][] = [];
  for (let i = 0; i < t.length; i += 1) {
    if (!(is(t[i], 'FROM') || is(t[i], 'JOIN') || (is(t[i], ',') && word(t[i + 1]) && (TABLE[t[i + 1].text] || parts.has(t[i + 1].text)) && word(t[i + 2]))) || !word(t[i + 1])) continue;
    const name = t[i + 1].text;
    if (!TABLE[name] && !parts.has(name)) continue;
    from.push([i + 1, name]);
    const next = is(t[i + 2], 'AS') ? t[i + 3] : t[i + 2];
    put(name, name);
    if (word(next) && !STOP.has(next.text.toUpperCase())) put(next.text, name);
  }
  // 괄호로 묶은 부질의의 별명은 그 안에서 읽는 표를 가리킨다
  for (let i = 0; i < t.length; i += 1) {
    if (!is(t[i], ')') || !word(t[i + 1]) || STOP.has(t[i + 1].text.toUpperCase()) || is(t[i + 1], 'AS') || is(t[i + 1], 'AND') || is(t[i + 1], 'OR')) continue;
    let s = i - 1; while (s >= 0 && depth[s] > depth[i]) s -= 1;
    if (is(t[s + 1], 'SELECT')) for (const [at, name] of from) if (at > s && at < i) put(t[i + 1].text, name);
  }
  const base = (name: string, seen = new Set<string>()): string[] => {
    if (seen.has(name)) return [];
    seen.add(name);
    const p = parts.get(name);
    return p ? from.filter(([at]) => at >= p[0] && at < p[1]).flatMap(([, n]) => base(n, seen)) : [name];
  };
  const out = new Set<string>();
  const hit = (names: Iterable<string>, col: string): void => {
    const list = [...names];
    const direct = list.filter((n) => !parts.has(n) && TABLE[n].columns.some((c) => c.name === col));
    for (const n of direct.length ? direct : list.flatMap((x) => base(x)).filter((x) => TABLE[x]?.columns.some((c) => c.name === col))) out.add(`${n}.${col}`);
  };
  const all = new Set(from.map(([, n]) => n));
  // SELECT 목록 안에서 열 이름만 적은 자리는 옮기기만 하는 것이다. 마지막 결과의 목록은 통째로 화면에 보일 값이라 보지 않는다
  const list: { depth: number; final: boolean }[] = [];
  const lastSelect = t.reduce((m, x, i) => (is(x, 'SELECT') && depth[i] === 0 ? i : m), -1);
  for (let i = 0; i < t.length; i += 1) {
    while (list.length && depth[i] < list.at(-1)!.depth) list.pop();
    if (is(t[i], 'SELECT')) { list.push({ depth: depth[i], final: i === lastSelect }); continue; }
    if (is(t[i], 'FROM') && list.at(-1)?.depth === depth[i]) { list.pop(); continue; }
    if (!word(t[i]) || is(t[i - 1], '.') || is(t[i + 1], '(')) continue;
    const dotted = is(t[i + 1], '.') && word(t[i + 2]);
    if (!dotted && (is(t[i - 1], 'AS') || !/^[a-z_]+$/.test(t[i].text))) continue;
    const end = dotted ? i + 3 : i + 1;
    const now = list.at(-1);
    if (now?.final && !whole) continue;
    const plain = now && !now.final && depth[i] === now.depth && (is(t[i - 1], 'SELECT') || is(t[i - 1], 'DISTINCT') || is(t[i - 1], ',')) && (is(t[end], ',') || is(t[end], 'FROM') || is(t[end], 'AS'));
    if (plain) continue;
    if (dotted) { const to = alias.get(t[i].text); if (to) hit(to, t[i + 2].text); } else hit([...all].filter((n) => !parts.has(n)), t[i].text);
  }
  return out;
}

/** 탐지기가 부르는 SQL을 빈 자료로 돌려 받아 적는다 */
function sqlOf(run: DetectorImpl['run']): string[] {
  const seen: string[] = [];
  const db = { all: (sql: string) => { seen.push(sql); return []; }, get: (sql: string) => { seen.push(sql); return undefined; } } as unknown as Db;
  try { run({ db, today: '2026-01-31', alertFrom: '2026-01-01', entities: [], params: () => ({}) }); } catch { /* 자료가 없어 멈춰도 그때까지 부른 SQL은 남는다 */ }
  return seen;
}

let known: Needs | null = null;
export function columnNeeds(): Needs {
  if (known) return known;
  const out: Needs = {};
  const add = (n: Need, tables: string[], sqls: string[], whole = false): void => {
    for (const x of new Set(sqls.flatMap((s) => [...usedColumns(s, whole)]))) {
      const [table, col] = x.split('.');
      if (col === 'entity_code' || !tables.includes(table)) continue;
      const cols = (out[table] ??= {});
      const list = (cols[col] ??= []);
      if (!list.some((y) => y.id === n.id)) list.push(n);
    }
  };
  for (const r of ALL_RULES) add({ id: r.id, name: INDICATOR[r.id].name }, INDICATOR[r.id].tables, [r.sql]);
  for (const d of DETECTOR_IMPLS) add({ id: d.id, name: DETECTOR[d.id].name }, DETECTOR[d.id].tables, sqlOf((c) => d.run(c)), true);
  known = out;
  return out;
}

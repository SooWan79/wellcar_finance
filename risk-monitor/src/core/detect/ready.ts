// 지표가 읽는 원장 자료가 그 법인에 들어와 있는지 본다. 자료가 없어서 0건인 것을 '정상'이라고, 받지 않은 열을 '비어 있다'고 말하지 않기 위해서다.
// 한 법인의 표를 연결 여럿이 함께 채울 수 있어, 어떤 열을 받았는지는 연결마다 본다. 그 열을 준 적이 없는 연결의 행은 그 열이 필요한 지표에서만 뺀다.
import type { Db, Row } from '../db/types.ts';
import type { TableMapping } from '../connect/types.ts';
import type { IndicatorMeta } from '../types.ts';
import type { EntityNode, LeftOut } from '../api/contract.ts';
import { OWNER_COLUMN, VERSION } from '../dict/ddl.ts';
import { TABLE, hasEntity } from '../dict/tables.ts';
import { josa } from '../format.ts';
import { guardSql } from '../ask/sqlguard.ts';

/** 이 표에서 한 법인의 행을 고르는 조건. e는 entities */
export const ownRows = (table: string): string => (hasEntity(TABLE[table]) ? 't.entity_code = e.entity_code' : table === 'holidays' ? 't.country = e.country' : '1 = 1');

/** 지표가 점검하려면 있어야 하는 표와 열 */
export type Inputs = Pick<IndicatorMeta, 'tables' | 'needs' | 'partly' | 'whole'>;
const tableOf = (input: string): string => input.split('.')[0];

/**
 * 해당하는 행이 없으면 비어 있는 것이 맞는 열과, 채워져 있어야 하는 행의 조건. 퇴직자가 한 명도 없는 회사의 퇴사일이 그렇다.
 * 그런 행이 없는 동안은 원천의 열을 이어 둔 것만으로 받은 것으로 본다.
 */
const DUE: Record<string, string> = {
  'employees.resign_date': "status = '퇴직'",
  'ar_invoices.collected_date': "status = '완납' OR collected_krw > 0",
  'fixed_assets.disposed_date': "disposal_price_krw <> '' OR disposed_to <> ''",
  'fixed_assets.disposal_price_krw': "disposed_date <> ''",
};

/** 한 연결이 한 법인의 표에 넣은 행. 연결이 넣지 않은 행은 src가 ''다. filled에는 값이 한 건이라도 있는 열을 담고, 시각까지 있으면 '열@time', 채워져 있어야 할 행이 있으면 '열?'도 담는다 */
interface Part { src: string; rows: number; filled: Set<string> }

/** 표 하나를 읽은 것. rev와 sql이 그대로면 rows도 그대로다. owners의 열쇠는 법인코드이고, 휴일은 국가코드, 그룹이 함께 쓰는 표는 ''다 */
interface Scan { rev: string; sql: string; rows: Row[]; owners: Map<string, Part[]> }

/** 표를 한 번 읽어 누가 무엇을 채웠는지 본다. 앞서 읽어 남겨 둔 것(kept)이 있으면 그것을 쓴다 */
function scan(mart: Db, table: string, rev: string): Scan {
  const t = TABLE[table];
  const marks = t.columns.flatMap(({ name, type }): [string, string][] => {
    const due = DUE[`${table}.${name}`];
    return [[name, `${name} <> ''`], ...(type === 'datetime' ? [[`${name}@time`, `substr(${name}, 12) > '00:00:00'`] as [string, string]] : []), ...(due ? [[`${name}?`, due] as [string, string]] : [])];
  });
  const owner = hasEntity(t) ? 'entity_code' : table === 'holidays' ? 'country' : "''";
  const sql = `SELECT ${owner} AS owner, ${table === 'entities' ? "''" : `coalesce(${OWNER_COLUMN}, '')`} AS src, count(*) AS n, ${marks.map(([, mark], i) => `max(${mark}) AS m${i}`).join(', ')} FROM main.${table} GROUP BY 1, 2`;
  const kept = JSON.parse(mart.get<{ value: string }>('SELECT value FROM mart_meta WHERE key = :key', { key: SCAN + table })?.value ?? '{}') as Partial<Scan>;
  const rows = kept.rows && kept.rev === rev && kept.sql === sql ? kept.rows : mart.all(sql);
  const owners = new Map<string, Part[]>();
  for (const r of rows) {
    const part = { src: String(r.src), rows: Number(r.n), filled: new Set(marks.flatMap(([name], i) => (r[`m${i}`] ? [name] : []))) };
    owners.set(String(r.owner), [...(owners.get(String(r.owner)) ?? []), part]);
  }
  return { rev, sql, rows, owners };
}

const SCAN = 'scan:';
const known = new WeakMap<Db, Map<string, Scan>>();
/** 통째로 빈 열은 표를 끝까지 읽어야 알 수 있어, 그 표가 그대로인 동안은 읽어 둔 것을 다시 쓴다 */
function scansIn(mart: Db): (table: string) => Map<string, Part[]> {
  const seen = known.get(mart) ?? new Map<string, Scan>();
  known.set(mart, seen);
  const revs = new Map(mart.all<{ key: string; value: string }>(`SELECT key, value FROM mart_meta WHERE key LIKE '${VERSION}%'`).map((r) => [r.key, r.value]));
  const now = new Map<string, Scan>();
  return (table) => {
    const rev = revs.get(VERSION + table) ?? '';
    const had = seen.get(table);
    const got = now.get(table) ?? (rev && had?.rev === rev ? had : scan(mart, table, rev));
    now.set(table, got); seen.set(table, got);
    return got.owners;
  };
}
/** 읽어 둔 것을 원장에 남긴다. 자료를 받으면 점검이 뒤따르므로, 화면을 여는 프로세스는 큰 표를 다시 읽지 않고 이것을 쓴다 */
export function keepScans(mart: Db): void {
  for (const [table, { rev, sql, rows }] of known.get(mart) ?? []) if (rev) mart.run('INSERT INTO mart_meta (key, value) VALUES (:key, :value) ON CONFLICT (key) DO UPDATE SET value = excluded.value', { key: SCAN + table, value: JSON.stringify({ rev, sql, rows }) });
}

/** 그 법인의 자료가 들어와 있는지. 표는 행이 하나라도, 열은 값이 한 건이라도 있으면 들어온 것이다 */
export type Ready = (input: string, entity: string) => boolean;
/** 지표에 꼭 필요한 열(needs)을 한 번도 준 적이 없는 연결의 행. 그 지표에서만 뺀다 */
export interface Gap { entity: string; src: string; table: string; needs: string[]; rows: number }
/** 한 법인에서 지표를 점검할 수 있는지. missing은 아직 없는 자료이고, gaps는 빼고 점검하는 행이다. runs는 꼭 필요한 열은 있다는 뜻이다. 표나 partly의 열만 빠졌으면 있는 자료로 점검한다 */
export interface Fit { ready: boolean; runs: boolean; missing: string[]; gaps: Gap[] }
export interface Sources {
  ready: Ready;
  fit(m: Inputs, entity: string): Fit;
  /** 다른 연결은 주는 열을 준 적이 없는 연결의 행을 화면에 적을 말로. 누구도 주지 않은 열은 missing에 있다 */
  leftOut(m: Inputs, entity: string): LeftOut[];
}

export function sourcesIn({ mart, sys }: { mart: Db; sys: Db }): Sources {
  const scans = scansIn(mart);
  const nation = new Map(mart.all<{ e: string; c: string | null }>('SELECT entity_code AS e, country AS c FROM entities').map((r) => [r.e, r.c ?? '']));
  const partsOf = (table: string, entity: string): Part[] => scans(table).get(hasEntity(TABLE[table]) ? entity : table === 'holidays' ? nation.get(entity) ?? '' : '') ?? [];
  const synced = new Set<string>();
  const linked = new Map<string, TableMapping['columns']>();
  const names = new Map([['', '']]);
  for (const r of sys.all<{ src: string; name: string; entity: string; mapping: string; done: number }>(`SELECT c.id AS src, c.name, c.entity_code AS entity, m.mapping, c.last_sync_at IS NOT NULL AND m.updated_at <= c.last_sync_at AS done
    FROM connector_mappings m JOIN connectors c ON c.id = m.connector_id`)) {
    const { target, enabled, columns } = JSON.parse(r.mapping) as TableMapping;
    names.set(r.src, r.name);
    linked.set(`${target}|${r.src}`, columns);
    if (enabled && r.done) synced.add(`${target}|${r.entity}`);
  }
  const has = (p: Part, x: string): boolean => {
    const [table, column] = x.split('.');
    if (!column || p.filled.has(column)) return true;
    const from = linked.get(`${table}|${p.src}`);
    return x in DUE && !p.filled.has(`${column}?`) && (!from || !!from[column]);
  };
  /** 하나만 있어도 되는 열은 자료가 있는 표의 것만 본다. 사고가 없었던 법인의 사고 표처럼, 수집을 마쳤는데 해당하는 행이 없을 수도 있다 */
  const ready: Ready = (input, entity) => {
    const options = input.split('|');
    const held = options.filter((x) => partsOf(tableOf(x), entity).length);
    return held.length ? held.some((x) => partsOf(tableOf(x), entity).some((p) => has(p, x))) : options.some((x) => synced.has(`${tableOf(x)}|${entity}`));
  };
  /** 그 연결이 이 열을 준 적이 있는지. 그 표를 주지 않는 연결이면 누가 준 것이든 본다 */
  const gives = (column: string, entity: string, src: string): boolean => {
    const all = partsOf(tableOf(column), entity);
    const own = all.filter((p) => p.src === src);
    return (own.length ? own : all).some((p) => has(p, column));
  };
  const gapsOf = (needs: string[], entity: string): Gap[] => {
    const out = new Map<string, Gap>();
    for (const need of needs) for (const table of new Set(need.split('|').map(tableOf))) for (const { src, rows } of partsOf(table, entity)) {
      if (need.split('|').some((x) => gives(x, entity, src))) continue;
      const key = `${table}|${src}`;
      const gap = out.get(key) ?? { entity, src, table, needs: [], rows };
      out.set(key, { ...gap, needs: [...gap.needs, need] });
    }
    return [...out.values()];
  };
  const fit: Sources['fit'] = (m, entity) => {
    const gaps = gapsOf(m.needs ?? [], entity);
    // 줄 수 있는 연결이 하나도 남지 않거나, 일부만으로는 답할 수 없는 표가 비었으면 점검하지 않는다
    const lost = gaps.filter((g) => m.whole?.includes(g.table) || gaps.filter((x) => x.table === g.table).length === partsOf(g.table, entity).length);
    const missing = [...new Set([...[...m.tables, ...(m.needs ?? [])].filter((x) => !ready(x, entity)), ...lost.flatMap((g) => g.needs)])];
    const runs = !missing.some((x) => x.includes('.'));
    if (runs) missing.push(...(m.partly ?? []).filter((x) => !ready(x, entity)));
    return { ready: !missing.length, runs, missing, gaps };
  };
  const leftOut: Sources['leftOut'] = (m, entity) => fit(m, entity).gaps.flatMap((g) => {
    const columns = g.needs.filter((x) => ready(x, entity)).flatMap(labelsOf).filter((x) => x.table === g.table).map((x) => x.label);
    return columns.length ? [{ source: names.get(g.src) ?? '지운 연결', table: TABLE[g.table].label, columns, rows: g.rows }] : [];
  });
  return { ready, fit, leftOut };
}

const text = (s: string): string => `'${s.replaceAll("'", "''")}'`;
/**
 * 이 행들을 가리고 계산한다. 원장 표와 이름이 같은 임시 뷰가 먼저 읽히므로 지표의 SQL은 그대로다.
 * 그동안은 다른 조회에서도 가려지므로 도중에 쉬지 않는 계산만 넘긴다.
 */
export function without<T>(mart: Db, gaps: Gap[], run: () => T): T {
  const tables = [...new Set(gaps.map((g) => g.table))];
  const rowsOf = (g: Gap): string => `${hasEntity(TABLE[g.table]) ? `entity_code = ${text(g.entity)} AND ` : ''}coalesce(${OWNER_COLUMN}, '') = ${text(g.src)}`;
  try {
    for (const t of tables) mart.exec(`CREATE TEMP VIEW ${t} AS SELECT * FROM main.${t} WHERE NOT (${gaps.filter((g) => g.table === t).map(rowsOf).join(' OR ')})`);
    return run();
  } finally { for (const t of tables) mart.exec(`DROP VIEW IF EXISTS temp.${t}`); }
}

/** '|'로 이은 열마다의 이름 */
const labelsOf = (input: string): { table: string; label: string }[] => input.split('|').map((x) => {
  const [table, column, time] = x.split(/[.@]/);
  const { label } = TABLE[table].columns.find((c) => c.name === column)!;
  // '여신 한도(원)을 받지 않아'처럼 읽히지 않게 단위는 뺀다. 거래 통화와 현지 통화는 다른 열이라는 뜻이므로 남긴다
  const bare = label.replace(/\((원|일)\)$/, '');
  return { table, label: time ? bare.replace('일시', '시각') : bare };
});
/** 자료의 이름. 표가 없으면 표만 적고, 표는 있는데 열이 통째로 비었으면 '매입 송장의 발주번호'처럼 적는다. 같은 표의 열이 이어지면 표 이름은 한 번만 적는다 */
export function namesOf(inputs: string[], ready: Ready, entity: string): { tables: string[]; columns: string[] } {
  const columns = inputs.filter((x) => x.includes('.')).map((x) => x.split('|').filter((one) => ready(tableOf(one), entity))).filter((x) => x.length);
  const name = (list: string[], nth: number): string => list.flatMap(labelsOf).map(({ table, label }, i) =>
    ((i ? list[i - 1] : columns[nth - 1]?.at(-1))?.startsWith(`${table}.`) ? label : `${TABLE[table].label}의 ${label}`)).reduce((a, b) => `${josa(a, '이나', '나')} ${b}`);
  return {
    tables: inputs.filter((x) => !x.includes('.')).map((t) => TABLE[t].label),
    columns: columns.map(name),
  };
}
/** 아직 없는 자료의 이름 */
export const lacking = (inputs: string[], ready: Ready, entity: string): ReturnType<typeof namesOf> => namesOf([...new Set(inputs)].filter((x) => !ready(x, entity)), ready, entity);

/** 살펴보는 법인과, 그 법인이 무엇을 받았는지 */
export interface Held { ready: Ready; entities: EntityNode[] }
/** 그 자료를 받은 적이 없는 법인. 표나 '표.열'로 묻는다. 모델이 0행이나 빈 값을 '없다'로 읽지 않게 도구의 답에 붙인다 */
export function lostIn({ ready, entities }: Held, input: string): { not_received?: string } {
  const [table, column] = input.split('.');
  if (TABLE[table].group === 'RESULT') return {};
  const own = column ? entities.filter((e) => ready(table, e.entity_code)) : entities;
  const who = own.filter((e) => !ready(input, e.entity_code));
  return who.length ? { not_received: who.length === own.length ? '모든 법인' : who.map((e) => e.short_name).join(', ') } : {};
}

/** 직접 만든 지표의 SQL이 읽는 원장 표. 표를 알 수 없으면 빈 목록이라 자료 점검만 건너뛴다 */
export function sqlTables(sql: string): string[] {
  try { return guardSql(sql, { codes: [], pii: false }).tables.filter((t) => TABLE[t]?.group !== 'RESULT'); } catch { return []; }
}

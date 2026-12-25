// 지표가 읽는 원장 자료가 그 법인에 들어와 있는지 본다. 자료가 없어서 0건인 것을 '정상'이라고, 받지 않은 열을 '비어 있다'고 말하지 않기 위해서다.
import type { Db } from '../db/types.ts';
import { TABLE, hasEntity } from '../dict/tables.ts';
import { josa } from '../format.ts';
import { guardSql } from '../ask/sqlguard.ts';

/** 이 표에서 한 법인의 행을 고르는 조건. e는 entities */
export const ownRows = (table: string): string => (hasEntity(TABLE[table]) ? 't.entity_code = e.entity_code' : table === 'holidays' ? 't.country = e.country' : '1 = 1');

/** 지표가 점검하려면 있어야 하는 자료. '표'이거나 '표.열'이고, 날짜만으로는 점검할 수 없는 열은 '표.열@time'이다 */
export const inputsOf = (m: { tables: string[]; needs?: string[] }): string[] => [...m.tables, ...(m.needs ?? [])];

export type Ready = (input: string, entity: string) => boolean;

const known = new WeakMap<Db, { version: string; owners: Map<string, string[]> }>();
/** 그 자료를 받은 법인들. 통째로 빈 열은 표를 끝까지 읽어야 알 수 있어, 원장이 그대로인 동안은 찾은 답을 다시 쓴다 */
function ownersIn(mart: Db): (input: string) => string[] {
  const version = Object.values(mart.get('SELECT data_version, total_changes() FROM pragma_data_version')!).join();
  let k = known.get(mart);
  if (k?.version !== version) known.set(mart, (k = { version, owners: new Map() }));
  const { owners } = k;
  return (input) => {
    const [t, column, time] = input.split(/[.@]/);
    const has = time ? ` AND substr(t.${column}, 12) > '00:00:00'` : column ? ` AND t.${column} <> ''` : '';
    if (!owners.has(input)) owners.set(input, mart.all<{ c: string }>(`SELECT e.entity_code AS c FROM entities e WHERE EXISTS (SELECT 1 FROM ${t} t WHERE ${ownRows(t)}${has})`).map((r) => r.c));
    return owners.get(input)!;
  };
}

/** 그 법인의 자료가 들어와 있는지. 표는 행이 하나라도, 열은 값이 한 건이라도 있으면 들어온 것이다 */
export function readyIn({ mart, sys }: { mart: Db; sys: Db }, inputs: Iterable<string>): Ready {
  const owners = ownersIn(mart);
  const each = [...inputs].flatMap((x) => x.split('|'));
  const filled = new Set([...new Set(each.flatMap((x) => [x.split('.')[0], x]))].flatMap((one) => owners(one).map((c) => `${one}|${c}`)));
  // 사고가 없었던 법인의 사고 표처럼, 수집을 마쳤는데 해당하는 행이 없을 수도 있다
  const synced = new Set(sys.all<{ k: string }>(`SELECT m.target || '|' || c.entity_code AS k FROM connector_mappings m JOIN connectors c ON c.id = m.connector_id
    WHERE c.last_sync_at IS NOT NULL AND m.updated_at <= c.last_sync_at AND json_extract(m.mapping, '$.enabled') = 1`).map((r) => r.k));
  return (input, entity) => input.split('|').some((one) => {
    const table = `${one.split('.')[0]}|${entity}`;
    return filled.has(`${one}|${entity}`) || (synced.has(table) && !filled.has(table));
  });
}

/** 아직 없는 자료의 이름. 표가 없으면 표만 적고, 표는 있는데 열이 통째로 비었으면 '매입 송장의 발주번호'처럼 적는다. 같은 표의 열이 이어지면 표 이름은 한 번만 적는다 */
export function lacking(inputs: string[], ready: Ready, entity: string): { tables: string[]; columns: string[] } {
  const none = [...new Set(inputs)].filter((x) => !ready(x, entity));
  const columns = none.filter((x) => x.includes('.')).map((x) => x.split('|').filter((one) => ready(one.split('.')[0], entity))).filter((x) => x.length);
  const name = (list: string[], nth: number): string => list.map((x, i) => {
    const [t, c, time] = x.split(/[.@]/);
    const { label } = TABLE[t].columns.find((k) => k.name === c)!;
    const part = time ? label.replace('일시', '시각') : label;
    return (i ? list[i - 1] : columns[nth - 1]?.at(-1))?.startsWith(`${t}.`) ? part : `${TABLE[t].label}의 ${part}`;
  }).reduce((a, b) => `${josa(a, '이나', '나')} ${b}`);
  return {
    tables: none.filter((x) => !x.includes('.')).map((t) => TABLE[t].label),
    columns: columns.map(name),
  };
}

/** 직접 만든 지표의 SQL이 읽는 원장 표. 표를 알 수 없으면 빈 목록이라 자료 점검만 건너뛴다 */
export function sqlTables(sql: string): string[] {
  try { return guardSql(sql, { codes: [], pii: false }).tables.filter((t) => TABLE[t]?.group !== 'RESULT'); } catch { return []; }
}

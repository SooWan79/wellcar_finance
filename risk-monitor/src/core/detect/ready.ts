// 지표가 읽는 원장 자료가 그 법인에 들어와 있는지 본다. 자료가 없어서 0건인 것을 '정상'이라고 말하지 않기 위해서다.
import type { Db } from '../db/types.ts';
import { TABLE, hasEntity } from '../dict/tables.ts';
import { guardSql } from '../ask/sqlguard.ts';

/** 이 표에서 한 법인의 행을 고르는 조건. e는 entities */
export const ownRows = (table: string): string => (hasEntity(TABLE[table]) ? 't.entity_code = e.entity_code' : table === 'holidays' ? 't.country = e.country' : '1 = 1');

export type Ready = (table: string, entity: string) => boolean;

/** 그 법인의 자료가 들어와 있는 표인지 */
export function readyIn({ mart, sys }: { mart: Db; sys: Db }, tables: Iterable<string>, codes: string[]): Ready {
  const filled = new Set<string>();
  for (const t of new Set(tables)) {
    for (const r of mart.all<{ c: string }>(`SELECT e.entity_code AS c FROM entities e WHERE e.entity_code IN (SELECT value FROM json_each(:codes)) AND EXISTS (SELECT 1 FROM ${t} t WHERE ${ownRows(t)})`, { codes: JSON.stringify(codes) })) filled.add(`${t}|${r.c}`);
  }
  // 사고가 없었던 법인의 사고 표처럼, 수집을 마쳤는데 해당하는 행이 없을 수도 있다
  for (const r of sys.all<{ target: string; c: string }>(`SELECT m.target, c.entity_code AS c FROM connector_mappings m JOIN connectors c ON c.id = m.connector_id
    WHERE c.last_sync_at IS NOT NULL AND m.updated_at <= c.last_sync_at AND json_extract(m.mapping, '$.enabled') = 1`)) filled.add(`${r.target}|${r.c}`);
  return (table, entity) => filled.has(`${table}|${entity}`);
}

/** 직접 만든 지표의 SQL이 읽는 원장 표. 표를 알 수 없으면 빈 목록이라 자료 점검만 건너뛴다 */
export function sqlTables(sql: string): string[] {
  try { return guardSql(sql, { codes: [], pii: false }).tables.filter((t) => TABLE[t]?.group !== 'RESULT'); } catch { return []; }
}

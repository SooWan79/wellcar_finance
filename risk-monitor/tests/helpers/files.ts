// 지어낸 CSV를 실제 회사의 파일처럼 올려 맞추고 받아 보는 시험 도구
import { automap } from '../../src/core/connect/automap.ts';
import { readFiles } from '../../src/core/connect/files.ts';
import { memorySource } from '../../src/core/connect/memory.ts';
import { syncAll } from '../../src/core/connect/sync.ts';
import type { Watermark } from '../../src/core/connect/sync.ts';
import type { TableMapping } from '../../src/core/connect/types.ts';
import { TODAY } from './fixture.ts';
import type { Fixture } from './fixture.ts';

export const KR = { entity_code: 'KR10', currency: 'KRW', timezone: 'Asia/Seoul', country: 'KR' };

export interface FeedOptions { company?: string; names?: string[]; country?: string; mappings?: TableMapping[]; watermarks?: Map<string, Watermark>; today?: string }

/** 파일 이름마다 CSV 글을 주면 저절로 맞추고 수집까지 한다. 칸 앞뒤의 빈칸은 뺀다 */
export async function feed(f: Fixture, files: Record<string, string>, o: FeedOptions = {}) {
  const tables = await readFiles(Object.entries(files).map(([name, text]) => ({ name: `${name}.csv`, data: Buffer.from(text.trim().split('\n').map((l) => l.trim()).join('\n')) })));
  const source = memorySource({ version: '시험', tables: async () => tables });
  const entity = { ...KR, country: o.country ?? 'KR' };
  const mappings = o.mappings ?? await automap(source, { entity: { ...entity, names: o.names }, company: o.company });
  const out = await syncAll({ mart: f.mart, runId: 'R1', entity, source, mappings, watermarks: o.watermarks ?? new Map(), today: o.today ?? TODAY, send: () => {}, company: o.company });
  const of = (target: string) => mappings.find((m) => m.target === target);
  return {
    source, mappings, out, of,
    /** 표준 열 → 원천 열 */
    cols: (target: string): Record<string, string> => Object.fromEntries(Object.entries(of(target)?.columns ?? {}).filter(([, x]) => x.from?.length).map(([k, x]) => [k, x.from!.join('+')])),
    /** 이름이 같은 적재 점검의 [상태, 글] */
    said: (name: string) => out.checks.filter((c) => c.name === name).map((c) => [c.status, c.detail]),
    /** 통과하지 않은 점검 */
    wrong: out.checks.filter((c) => c.status !== '통과').map((c) => `${c.status} ${c.name}: ${c.detail}`),
    all: <T = Record<string, unknown>>(sql: string): T[] => f.mart.all<T & object>(sql).map((r) => ({ ...r }) as T),
  };
}

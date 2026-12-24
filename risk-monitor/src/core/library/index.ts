// 리스크 Pool 라이브러리. 기본 항목은 risks/*.ts, 사용자가 만든 항목은 시스템 DB에 있다.
import type { Db } from '../db/types.ts';
import type { LibraryRisk } from '../types.ts';
import { RISKS as OPERATIONS } from './risks/operations.ts';
import { RISKS as FINANCE } from './risks/finance.ts';
import { RISKS as PEOPLE } from './risks/people.ts';

export const BASE_RISKS: LibraryRisk[] = [...OPERATIONS, ...FINANCE, ...PEOPLE];

export function customRisks(sys: Db): LibraryRisk[] {
  return sys.all<{ data: string }>('SELECT data FROM custom_risks ORDER BY created_at').map((r) => ({ ...(JSON.parse(r.data) as LibraryRisk), custom: true }));
}
export function allRisks(sys: Db): LibraryRisk[] {
  return [...BASE_RISKS, ...customRisks(sys)];
}
export function riskMap(sys: Db): Map<string, LibraryRisk> {
  return new Map(allRisks(sys).map((r) => [r.id, r]));
}
/** 지표나 탐지기 id → 연결된 리스크 */
export function risksByIndicator(risks: LibraryRisk[]): Map<string, LibraryRisk[]> {
  const m = new Map<string, LibraryRisk[]>();
  for (const r of risks) for (const id of [...r.indicators, ...r.detectors]) m.set(id, [...(m.get(id) ?? []), r]);
  return m;
}

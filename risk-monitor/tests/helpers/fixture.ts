// 규칙·탐지기·API 시험에 쓰는 작은 DB. 필요한 행만 넣고 결과를 확인한다.
import { openNodeDb } from '../../src/core/db/node.ts';
import type { Db, SqlValue } from '../../src/core/db/types.ts';
import { createMartSchema } from '../../src/core/dict/ddl.ts';
import { TABLE } from '../../src/core/dict/tables.ts';
import { createSystemSchema } from '../../src/core/sys/schema.ts';
import { INDICATOR } from '../../src/core/detect/catalog.ts';
import { defaults, levelOf } from '../../src/core/detect/config.ts';
import { prepareTemp, runRule } from '../../src/core/detect/engine.ts';
import { RULE } from '../../src/core/detect/rules/index.ts';
import { REFS, parseRef } from '../../src/core/detect/refs.ts';
import type { ParamValues, RuleHit, RuleRow } from '../../src/core/detect/rules/types.ts';
import type { EngineEnv } from '../../src/core/detect/engine.ts';

type Rec = Record<string, SqlValue>;
export const TODAY = '2026-12-24';

export interface Fixture {
  mart: Db;
  sys: Db;
  env: EngineEnv;
  /** 표에 행을 넣는다. 적지 않은 열은 NULL. entity_code를 빼면 KR10 */
  add(table: string, ...rows: Rec[]): void;
  /** 지표를 돌려 원래 행과 알림 내용을 함께 돌려준다. 예외형은 ref_id 순 */
  run(id: string, params?: ParamValues, codes?: string[]): { row: RuleRow; hit: RuleHit }[];
  /** 예외형 지표가 잡은 ref_id 목록 */
  refs(id: string, params?: ParamValues, codes?: string[]): string[];
}

/** 법인 HQ01(본사) › KR10(전자, 국내) › VN11(베트남), KR30(건설). 전결 한도 5천만 원 */
export function fixture(today = TODAY): Fixture {
  const mart = openNodeDb(':memory:');
  const sys = openNodeDb(':memory:');
  createMartSchema(mart);
  createSystemSchema(sys);
  let n = 0;
  const add = (table: string, ...rows: Rec[]) => {
    const t = TABLE[table];
    if (!t) throw new Error(`없는 표: ${table}`);
    const cols = t.columns.map((c) => c.name);
    for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) throw new Error(`${table}에 없는 열: ${k}`);
    mart.insertMany(table, cols, rows.map((r) => cols.map((c) => r[c] ?? (c === 'entity_code' && table !== 'entities' ? 'KR10' : null))));
  };
  const ent = (entity_code: string, entity_name: string, short_name: string, entity_type: string, parent_code: string | null, country: string, country_name: string, currency: string, industry: string) =>
    ({ entity_code, entity_name, short_name, entity_type, parent_code, country, country_name, currency, industry, ownership_pct: 100, timezone: 'Asia/Seoul', approval_limit_krw: 50_000_000, materiality_krw: 300_000_000, status: '운영' });
  add('entities', ent('HQ01', '누리벨홀딩스', '홀딩스', 'HQ', null, 'KR', '대한민국', 'KRW', 'HOLD'), ent('KR10', '누리벨전자', '전자', 'DOMESTIC', 'HQ01', 'KR', '대한민국', 'KRW', 'MFG'),
    ent('KR30', '누리벨건설', '건설', 'DOMESTIC', 'HQ01', 'KR', '대한민국', 'KRW', 'CONST'), ent('VN11', '누리벨전자 베트남', '전자 베트남', 'OVERSEAS', 'KR10', 'VN', '베트남', 'VND', 'MFG'));
  add('holidays', { country: 'KR', holiday_date: '2026-10-09', holiday_name: '한글날' }, { country: 'KR', holiday_date: '2026-12-25', holiday_name: '성탄절' }, { country: 'VN', holiday_date: '2026-09-02', holiday_name: '국경일' });
  prepareTemp(mart, today);

  const all = ['HQ01', 'KR10', 'KR30', 'VN11'];
  const run: Fixture['run'] = (id, params = {}, codes = all) => {
    const rule = RULE.get(id);
    if (!rule) throw new Error(`규칙이 없습니다: ${id}`);
    const p = { ...defaults(INDICATOR[id].params), ...params };
    const rows = runRule(mart, rule, codes, p, today);
    const keys = new Set<string>();
    return rows.map((row) => {
      if (rule.kind === 'exception') {
        for (const k of ['entity_code', 'ref_type', 'ref_id', 'event_date']) if (row[k] == null) throw new Error(`${id}: ${k}가 비어 있습니다`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(row.event_date))) throw new Error(`${id}: event_date 형식 ${row.event_date}`);
        if (row.ref_type !== REFS[id].table && !(id === 'CMP-02' && row.ref_type === 'customers')) throw new Error(`${id}: ref_type은 ${REFS[id].table}이어야 합니다(${row.ref_type})`);
        if (!parseRef(String(row.ref_type), String(row.ref_id))) throw new Error(`${id}: ref_id 형식이 표의 열쇠와 다릅니다(${row.ref_id})`);
        const k = `${row.entity_code}|${row.ref_type}|${row.ref_id}`;
        if (keys.has(k)) throw new Error(`${id}: 같은 건이 두 번 나왔습니다 ${k}`);
        keys.add(k);
        return { row, hit: rule.hit(row, p) };
      }
      return { row, hit: rule.hit(row, p, levelOf(Number(row.value), INDICATOR[id].thresholds, INDICATOR[id].direction)) };
    }).sort((a, b) => String(a.row.ref_id ?? a.row.month).localeCompare(String(b.row.ref_id ?? b.row.month)));
  };
  const env: EngineEnv = { mart, sys, now: () => `${today} 09:00:00`, today: () => today, newId: (p) => { n += 1; return `${p}-${n}`; } };
  return { mart, sys, env, add, run, refs: (id, params, codes) => run(id, params, codes).map((x) => String(x.row.ref_id)) };
}

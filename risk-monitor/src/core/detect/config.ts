// 지표와 탐지기의 법인별 설정. 기본값 ← 그룹 공통('*') ← 상위 법인 ← 해당 법인 순으로 덮어쓴다.
import type { Db } from '../db/types.ts';
import type { EntityNode } from '../api/contract.ts';
import type { IndicatorMeta, IndicatorParam, Severity, Thresholds } from '../types.ts';
import { DETECTOR, INDICATOR } from './catalog.ts';
import type { ParamValues } from './rules/types.ts';
import { risksByIndicator, allRisks } from '../library/index.ts';
import { dec, won } from '../format.ts';

export interface EffectiveConfig { enabled: boolean; params: ParamValues; thresholds: Thresholds; severity: Severity; /** 이 법인에 직접 저장한 설정이 있는지 */ overridden: boolean }
export interface CustomIndicator { id: string; name: string; process: string; logic: string; why: string; sql: string; severity: Severity; entities: string[]; question: string | null }

interface Row { indicator_id: string; entity_code: string; enabled: number | null; params: string | null; thresholds: string | null; severity: number | null }

export const defaults = (params: IndicatorParam[]): ParamValues => Object.fromEntries(params.map((p) => [p.key, p.default]));
const NO_LIMIT: Thresholds = { warn: 1, alert: 3, critical: 6 };

export function customIndicators(sys: Db): CustomIndicator[] {
  return sys.all<{ id: string; name: string; process: string; logic: string; why: string; sql: string; severity: number; entities: string; question: string | null }>('SELECT * FROM custom_indicators ORDER BY id')
    .map((r) => ({ ...r, severity: r.severity as Severity, entities: JSON.parse(r.entities) as string[] }));
}

export class DetectConfig {
  private rows = new Map<string, Row>();
  private pool = new Map<string, Set<string>>();
  private tree: Map<string, EntityNode>;
  readonly customs: CustomIndicator[];

  constructor(sys: Db, tree: EntityNode[]) {
    this.tree = new Map(tree.map((e) => [e.entity_code, e]));
    for (const r of sys.all<Row>('SELECT indicator_id, entity_code, enabled, params, thresholds, severity FROM indicator_config')) this.rows.set(`${r.indicator_id}|${r.entity_code}`, r);
    this.customs = customIndicators(sys);
    const linked = new Map<string, string[]>();
    for (const [id, risks] of risksByIndicator(allRisks(sys))) for (const r of risks) linked.set(r.id, [...(linked.get(r.id) ?? []), id]);
    for (const p of sys.all<{ entity_code: string; risk_id: string }>("SELECT entity_code, risk_id FROM pool_items WHERE status = '적용'")) {
      const set = this.pool.get(p.entity_code) ?? new Set<string>();
      for (const id of linked.get(p.risk_id) ?? []) set.add(id);
      this.pool.set(p.entity_code, set);
    }
    for (const c of this.customs) {
      for (const e of tree) {
        if (!c.entities.includes('*') && !c.entities.includes(e.entity_code)) continue;
        const set = this.pool.get(e.entity_code) ?? new Set<string>();
        set.add(c.id);
        this.pool.set(e.entity_code, set);
      }
    }
  }

  /** 그 법인의 리스크 Pool에 이 지표와 연결된 리스크가 있는지 */
  inPool(id: string, entity: string): boolean { return this.pool.get(entity)?.has(id) ?? false; }

  get(id: string, entity: string): EffectiveConfig {
    const meta: IndicatorMeta | undefined = INDICATOR[id];
    const custom = this.customs.find((c) => c.id === id);
    const params = defaults(meta?.params ?? DETECTOR[id]?.params ?? []);
    let thresholds = { ...(meta?.thresholds ?? NO_LIMIT) };
    let severity: Severity = meta?.severity ?? custom?.severity ?? 2;
    let enabled = true;
    const chain = ['*', ...(this.tree.get(entity)?.path ?? (entity === '*' ? [] : [entity]))];
    let overridden = false;
    for (const code of chain) {
      const r = this.rows.get(`${id}|${code}`);
      if (!r) continue;
      if (code === entity) overridden = true;
      if (r.enabled != null) enabled = r.enabled === 1;
      if (r.params) Object.assign(params, JSON.parse(r.params));
      if (r.thresholds) thresholds = { ...thresholds, ...(JSON.parse(r.thresholds) as Partial<Thresholds>) };
      if (r.severity != null) severity = r.severity as Severity;
    }
    return { enabled, params, thresholds, severity, overridden };
  }

  /** Pool에 있고 꺼 두지 않은 지표만 돈다 */
  active(id: string, entity: string): boolean { return this.inPool(id, entity) && this.get(id, entity).enabled; }
}

export const levelOf = (value: number, t: Thresholds, direction: 'high' | 'low'): 0 | 1 | 2 | 3 => {
  const over = (limit: number) => (direction === 'high' ? value >= limit : value <= limit);
  return over(t.critical) ? 3 : over(t.alert) ? 2 : over(t.warn) ? 1 : 0;
};

/** 기준값을 글자로. 문장 안에 넣을 때는 단위를 빼고, 목록에 보일 때는 단위를 붙인다 */
export function paramText(p: IndicatorParam, v: number | string[] | undefined, unit = false): string {
  const x = v ?? p.default;
  if (Array.isArray(x)) return x.join(', ');
  if (p.type === 'krw') return won(x);
  if (p.type === 'pct') return `${dec(x)}%`;
  return unit && p.unit ? `${dec(x)}${p.unit}` : dec(x);
}

/** 논리 설명의 {이름} 자리를 실제 기준값으로 채운다 */
export function fillLogic(logic: string, params: IndicatorParam[], values: ParamValues): string {
  return logic.replace(/\{(\w+)\}/g, (m, k: string) => {
    const p = params.find((x) => x.key === k);
    return p ? paramText(p, values[k]) : m;
  });
}

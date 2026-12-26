// 탐지기들이 함께 쓰는 잔손질: 법인 목록, 이유 정리, 드묾 점수
import type { Db, SqlValue } from '../../db/types.ts';
import type { Factor } from '../../types.ts';
import { won } from '../../format.ts';
import { ascending, curve, quantile, tailFit } from './ml.ts';
import type { AiContext } from './types.ts';

export const codesOf = (ctx: AiContext): string => JSON.stringify(ctx.entities.map((e) => e.entity_code));

/**
 * 운영 중인 모든 법인. 법인끼리 견주는 탐지기는 이 목록으로 배운다.
 * 한 법인만 다시 돌려도 견줄 상대가 줄지 않아야 점수가 그대로 나온다.
 */
export function groupCodes(db: Db): string {
  return JSON.stringify(db.all<{ c: string }>("SELECT entity_code AS c FROM entities WHERE status = '운영' ORDER BY entity_code").map((r) => r.c));
}

export function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = out.get(k);
    if (list) list.push(r); else out.set(k, [r]);
  }
  return out;
}
export const add = (m: Map<string, number>, k: string, n = 1): void => { m.set(k, (m.get(k) ?? 0) + n); };

/** 사번으로 이름을 찾는다. 이름이 없으면 사번을 그대로 쓴다 */
export function employeeNames(db: Db, codes: string): (entity: string, id: SqlValue) => string {
  const m = new Map(db.all<{ k: string; n: string | null }>("SELECT entity_code || '|' || emp_id AS k, emp_name AS n FROM employees WHERE entity_code IN (SELECT value FROM json_each(:codes))", { codes }).map((r) => [r.k, r.n]));
  return (entity, id) => (id == null || id === '' ? '없음' : m.get(`${entity}|${id}`) ?? String(id));
}

/** 이상하다고 본 이유 하나. size가 클수록 큰 이유다 */
export interface Reason { key: string; label: string; value: string; normal: string; size: number }

/** 이유로 적을 것만 큰 것부터 5개까지 고른다. 몫이 5%가 안 되는 것은 평소와 다를 바 없어 이유로 적지 않는다 */
export function mainReasons(reasons: Reason[]): Reason[] {
  const all = reasons.reduce((s, x) => s + Math.max(0, x.size), 0);
  return [...reasons].sort((a, b) => b.size - a.size).filter((r, i) => i === 0 || (i < 5 && r.size > 0.05 * all));
}
/** 이유마다 비중의 합이 1이 되게 맞춘다 */
export function toFactors(reasons: Reason[]): Factor[] {
  const top = mainReasons(reasons);
  const sizes = top.map((r) => Math.max(r.size, 0.01));
  const total = sizes.reduce((s, x) => s + x, 0);
  const cents = sizes.map((s) => Math.max(1, Math.round((100 * s) / total)));
  cents[0] += 100 - cents.reduce((s, x) => s + x, 0);
  cents.sort((a, b) => b - a); // 반올림을 맞추느라 뺀 1이 순서를 뒤집지 않게 한다
  return top.map((r, i) => ({ label: r.label, value: r.value, normal: r.normal, weight: cents[i] / 100 }));
}

/** 금액들의 흔한 범위: '2,000만 원~3,500만 원'. 폭이 거의 없으면 한 금액만 적는다 */
export function wonRange(values: number[]): string {
  const s = ascending(values);
  const [lo, hi] = [won(quantile(s, 0.1)), won(quantile(s, 0.9))];
  return lo === hi ? lo : `${lo}~${hi}`;
}

/**
 * 근거의 크기를 점수로 바꾼다. 두 조건을 모두 채워야 높은 점수가 나온다.
 * - 근거 자체가 충분히 크다(lo에서 40점, cut에서 80점).
 * - 그 법인 안에서 90일에 0.5건도 나오지 않을 만큼 드물다.
 */
export function evidenceScores(evidence: number[], days: number, lo: number, cut: number): number[] {
  const tail = tailFit(evidence.filter((e) => e > 0), lo, (cut - lo) / 2);
  const per90 = (evidence.filter((e) => e > 0).length * 90) / Math.max(days, 90);
  return evidence.map((e) => (e <= 0 ? 0 : Math.min(curve(e, lo, cut), curve(Math.log10(10 / (tail(e) * per90)), 0.52, 1.3))));
}

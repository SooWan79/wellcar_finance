// 탐지 성능. 가상 자료는 심어 둔 정답과, 실제 자료는 담당자가 종결한 결과와 견준다.
import type { AppContext } from '../context.ts';
import type { EntityNode, Performance, PerformanceRow } from '../api/contract.ts';
import { DETECTOR, DETECTORS, INDICATOR, INDICATORS } from '../detect/catalog.ts';
import { isState } from '../detect/refs.ts';
import { addDays } from '../time.ts';
import { int } from '../format.ts';

const DAYS = 90;
const ORDER = new Map([...INDICATORS, ...DETECTORS].map((x, i) => [x.id, i]));
const IN_SCOPE = 'IN (SELECT value FROM json_each(:codes))';
/** 지금도 이어지는 상태를 보는 지표. 날짜가 오래됐어도 아직 끝나지 않은 일이다 */
const STATES = JSON.stringify([...ORDER.keys()].filter(isState));
/** 직접 넣어 본 새 거래(demo/live.ts)는 정답 목록에 없으므로 어느 쪽으로도 세지 않는다 */
const NOT_LIVE = "a.ref_id NOT LIKE '%-LIVE-%'";
/** 다시 계산했을 때 조건에 맞지 않아 닫힌 알림은 찾은 것으로 보지 않는다 */
const CAUGHT = "a.source IN ('RULE', 'AI') AND coalesce(a.verdict, '') <> '조건해소'";

class Table {
  private rows = new Map<string, PerformanceRow>();
  at(id: string, name?: string): PerformanceRow {
    let r = this.rows.get(id);
    if (!r) { r = { id, name: INDICATOR[id]?.name ?? DETECTOR[id]?.name ?? name ?? id, kind: DETECTOR[id] ? 'AI' : 'RULE', planted: 0, found: 0, extra: 0, related: 0 }; this.rows.set(id, r); }
    return r;
  }
  list(): PerformanceRow[] { return [...this.rows.values()].sort((a, b) => (ORDER.get(a.id) ?? 999) - (ORDER.get(b.id) ?? 999) || a.id.localeCompare(b.id)); }
}

export function performanceOf(ctx: AppContext, tree: EntityNode[], codes: string[]): Performance {
  const p = { codes: JSON.stringify(codes), from: addDays(ctx.today(), -DAYS) };
  const v = ctx.mart.get<{ good: number | null; bad: number | null }>(`SELECT sum(verdict = '정탐') AS good, sum(verdict = '오탐') AS bad FROM risk_alerts WHERE status = '종결' AND source IN ('RULE', 'AI') AND closed_at >= :from AND entity_code ${IN_SCOPE}`, p);
  const judged = { confirmed: Number(v?.good ?? 0), dismissed: Number(v?.bad ?? 0) };
  const names = new Map(tree.map((e) => [e.entity_code, e.short_name]));
  return { ...(ctx.demoData ? againstTruth(ctx, p, names) : againstVerdicts(ctx, p, names)), ...judged };
}
type Measured = Omit<Performance, 'confirmed' | 'dismissed'>;
type Binds = { codes: string; from: string };

function againstTruth(ctx: AppContext, p: Binds, names: Map<string, string>): Measured {
  // 이야기 'H00'은 추이 그래프용으로 석 달보다 앞에 심은 거래라 알림이 될 수 없다
  const truth = ctx.mart.all<{ entity_code: string; indicator_id: string; label: string; ai_only: number; found: number }>(`
    SELECT t.entity_code, t.indicator_id, t.label, t.ai_only, EXISTS (SELECT 1 FROM risk_alerts a WHERE a.dedupe_key = t.indicator_id || '|' || t.entity_code || '|' || t.ref_type || '|' || t.ref_id AND ${CAUGHT}) AS found
    FROM _truth t WHERE t.scenario_id <> 'H00' AND t.entity_code ${IN_SCOPE} ORDER BY t.entity_code, t.indicator_id, t.ref_id`, p);
  const extra = ctx.mart.all<{ indicator_id: string; name: string; n: number; related: number }>(`
    SELECT a.indicator_id, max(a.indicator_name) AS name, count(*) AS n, sum(EXISTS (SELECT 1 FROM _truth t WHERE t.entity_code = a.entity_code AND t.ref_type = a.ref_type AND t.ref_id = a.ref_id)) AS related
    FROM risk_alerts a WHERE ${CAUGHT} AND ${NOT_LIVE} AND a.entity_code ${IN_SCOPE} AND (a.event_date >= :from OR a.indicator_id IN (SELECT value FROM json_each(:states)))
      AND NOT EXISTS (SELECT 1 FROM _truth t WHERE t.entity_code = a.entity_code AND t.indicator_id = a.indicator_id AND t.ref_type = a.ref_type AND t.ref_id = a.ref_id)
    GROUP BY a.indicator_id`, { ...p, states: STATES });
  const table = new Table();
  for (const t of truth) { const r = table.at(t.indicator_id); r.planted += 1; r.found += t.found; }
  for (const e of extra) { const r = table.at(e.indicator_id, e.name); r.extra = e.n; r.related = e.related; }
  const rows = table.list();
  const sum = (f: 'planted' | 'found' | 'extra' | 'related', kind?: 'AI' | 'RULE'): number => rows.filter((r) => !kind || r.kind === kind).reduce((s, r) => s + (r[f] ?? 0), 0);
  const ai = truth.filter((t) => t.ai_only);
  const more = sum('extra');
  return {
    basis: 'truth', planted: truth.length, found: sum('found'), aiOnlyPlanted: ai.length, aiOnlyFound: ai.filter((t) => t.found).length, rows,
    missed: truth.filter((t) => !t.found).map((t) => ({ entity_code: t.entity_code, short_name: names.get(t.entity_code) ?? t.entity_code, indicator_id: t.indicator_id, name: table.at(t.indicator_id).name, label: t.label })),
    method: [
      `가상 자료를 만들 때 확인이 필요한 거래와 상태를 ${int(truth.length)}건 넣고 정답 목록에 적어 두었습니다. 탐지는 이 목록을 보지 않습니다.`,
      '정답에 적힌 지표가 정답에 적힌 바로 그 거래로 알림을 만들었을 때만 찾은 것으로 셌습니다.',
      ...(ai.length ? [`AI로만 찾을 수 있는 건은 어떤 Rule 지표의 기준에도 걸리지 않게 넣은 ${int(ai.length)}건입니다.`] : []),
      ...(more ? [`그 밖에 찾은 ${int(more)}건은 정답 목록에 없는 알림입니다.${sum('related') ? ` 이 가운데 ${int(sum('related'))}건은 다른 지표의 정답과 같은 거래입니다.` : ''} 평소 거래에서도 확인할 만한 건이 나오므로 모두 잘못 찾은 것은 아닙니다.`] : []),
      `최근 ${DAYS}일의 거래와 지금도 이어지는 상태만 셌습니다. 그보다 오래된 거래와 화면에서 직접 넣어 본 새 거래는 뺐습니다.`,
      '지표가 찾는 유형에 맞춰 만든 자료라, 실제 회사의 자료에서는 찾는 비율이 이보다 낮을 수 있습니다.',
    ],
  };
}

function againstVerdicts(ctx: AppContext, p: Binds, names: Map<string, string>): Measured {
  const closed = ctx.mart.all<{ indicator_id: string; name: string; source: string; good: number; ai_only: number }>(`
    SELECT a.indicator_id, a.indicator_name AS name, a.source, a.verdict = '정탐' AS good,
      a.source = 'AI' AND NOT EXISTS (SELECT 1 FROM risk_alerts o WHERE o.ref_type = a.ref_type AND o.ref_id = a.ref_id AND o.entity_code = a.entity_code AND o.source = 'RULE' AND coalesce(o.verdict, '') <> '조건해소') AS ai_only
    FROM risk_alerts a WHERE a.status = '종결' AND a.verdict IN ('정탐', '오탐') AND a.source IN ('RULE', 'AI') AND a.closed_at >= :from AND a.entity_code ${IN_SCOPE}`, p);
  // 사람이나 증빙 대사가 먼저 찾아 문제로 확인했는데 지표에는 걸리지 않은 건
  const missed = ctx.mart.all<{ entity_code: string; indicator_id: string; name: string; label: string }>(`
    SELECT a.entity_code, a.indicator_id, a.indicator_name AS name, a.title AS label FROM risk_alerts a
    WHERE a.status = '종결' AND a.verdict = '정탐' AND a.source IN ('DOC', 'MANUAL') AND a.closed_at >= :from AND a.entity_code ${IN_SCOPE}
      AND NOT EXISTS (SELECT 1 FROM risk_alerts o WHERE o.ref_type = a.ref_type AND o.ref_id = a.ref_id AND o.entity_code = a.entity_code AND o.source IN ('RULE', 'AI') AND coalesce(o.verdict, '') <> '조건해소')
    ORDER BY a.entity_code, a.closed_at DESC`, p);
  const table = new Table();
  for (const c of closed) { const r = table.at(c.indicator_id, c.name); if (c.good) { r.planted += 1; r.found += 1; } else r.extra += 1; }
  const found = closed.filter((c) => c.good).length;
  const ai = closed.filter((c) => c.good && c.ai_only).length;
  return {
    basis: 'verdict', planted: found + missed.length, found, aiOnlyPlanted: ai, aiOnlyFound: ai, rows: table.list(),
    missed: missed.map((m) => ({ ...m, short_name: names.get(m.entity_code) ?? m.entity_code })),
    method: [
      `최근 ${DAYS}일 동안 담당자가 처리를 끝낸 알림으로 쟀습니다. 정탐으로 닫은 건은 맞게 찾은 것으로, 오탐으로 닫은 건은 잘못 찾은 것으로 셌습니다.`,
      '놓친 건은 사람이 직접 등록했거나 증빙을 비교하다 찾아 정탐으로 닫았는데 지표에는 걸리지 않았던 건입니다. 아무도 찾지 못한 건은 알 수 없습니다.',
      '예외로 승인한 건과 아직 처리하지 않은 알림은 세지 않았습니다.',
    ],
  };
}

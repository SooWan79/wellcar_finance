// AI 탐지기의 상태와 설정, 탐지 실행
import type { AppContext } from '../context.ts';
import { badRequest, conflict, notFound } from '../context.ts';
import type { DetectorCard, EntityNode, RunEvent, RunSummary } from '../api/contract.ts';
import type { DetectorMeta, User } from '../types.ts';
import { can } from '../auth/permissions.ts';
import { DETECTOR, DETECTORS } from '../detect/catalog.ts';
import { DetectConfig } from '../detect/config.ts';
import { int, josa } from '../format.ts';
import { entityTree } from '../scope.ts';
import { addDays } from '../time.ts';
import { getSetting } from '../sys/schema.ts';
import { inheritedSetting, listIndicators, saveSetting, seesAll } from './indicators.ts';
import type { SettingPatch, Target } from './indicators.ts';

export const targetOf = (m: DetectorMeta): Target => ({ id: m.id, kind: 'ai', params: m.params, thresholds: { warn: 1, alert: 3, critical: 6 }, severity: 2, direction: 'high', unit: '건' });

export function findDetector(id: string): DetectorMeta {
  if (!Object.hasOwn(DETECTOR, id)) throw notFound('찾는 탐지기가 없습니다.');
  return DETECTOR[id];
}

/** 탐지기마다 그룹 전체를 마지막으로 돌린 때와 그때 점수를 매긴 건수. 일부 법인만 돌린 기록은 건수가 적어 쓰지 않는다 */
function lastRuns(ctx: AppContext): Map<string, { at: string; scored: number }> {
  const runs = ctx.sys.all<{ at: string; stats: string }>("SELECT coalesce(finished_at, started_at) AS at, stats FROM detect_runs WHERE status = '완료' AND scope = '[\"*\"]' AND stats LIKE '%\"scored\"%' ORDER BY started_at DESC, rowid DESC LIMIT 50");
  const out = new Map<string, { at: string; scored: number }>();
  for (const r of runs) for (const [id, scored] of Object.entries((JSON.parse(r.stats) as { scored: Record<string, number> }).scored)) if (!out.has(id)) out.set(id, { at: r.at, scored });
  return out;
}

export function listDetectors(ctx: AppContext, tree: EntityNode[], user: User, codes: string[], only?: string): DetectorCard[] {
  const nodes = tree.filter((e) => codes.includes(e.entity_code));
  const live = nodes.filter((e) => e.status === '운영');
  const cfg = new DetectConfig(ctx.sys, tree);
  const p = { codes: JSON.stringify(codes) };
  const runs = lastRuns(ctx);
  // 다시 계산해 사라진 건은 빼고 센다
  const alerts = new Map(ctx.mart.all<{ k: string; flagged: number; open: number }>(`SELECT indicator_id || '|' || entity_code AS k, sum(event_date >= :from AND coalesce(verdict, '') <> '조건해소') AS flagged, sum(status <> '종결') AS open
    FROM risk_alerts WHERE source = 'AI' AND entity_code IN (SELECT value FROM json_each(:codes)) GROUP BY indicator_id, entity_code`, { ...p, from: addDays(ctx.today(), -getSetting(ctx.sys, 'alertWindowDays', 90)) }).map((r) => [r.k, r]));
  // 다시 열었다 닫은 알림은 한 번만 센다
  const judged = new Map(ctx.sys.all<{ k: string; good: number; bad: number }>(`SELECT detector_id || '|' || entity_code AS k, count(DISTINCT CASE WHEN verdict = '정탐' THEN coalesce(alert_id, id) END) AS good, count(DISTINCT CASE WHEN verdict = '오탐' THEN coalesce(alert_id, id) END) AS bad
    FROM detector_feedback WHERE entity_code IN (SELECT value FROM json_each(:codes)) GROUP BY detector_id, entity_code`, p).map((r) => [r.k, r]));
  // 엔진은 오탐마다 20점을 빼고 정탐마다 8점을 더한다. 합이 0보다 작으면 점수를 낮춘 유형이다
  const muted = new Map(ctx.sys.all<{ id: string; n: number }>(`SELECT id, count(*) AS n FROM (SELECT detector_id AS id FROM detector_feedback WHERE entity_code IN (SELECT value FROM json_each(:codes)) GROUP BY detector_id, entity_code, pattern
    HAVING sum(CASE WHEN verdict = '정탐' THEN 8 ELSE -20 END) < 0) GROUP BY id`, p).map((r) => [r.id, r.n]));
  const basis = codes.length === tree.length ? '*' : nodes[0]?.entity_code ?? '*';

  return DETECTORS.filter((m) => !only || m.id === only).map((meta) => {
    const entities = nodes.map((e) => {
      const k = `${meta.id}|${e.entity_code}`;
      const c = cfg.get(meta.id, e.entity_code);
      return {
        entity_code: e.entity_code, short_name: e.short_name, status: e.status, enabled: c.enabled, inPool: cfg.inPool(meta.id, e.entity_code), overridden: c.overridden, params: c.params,
        inherited: inheritedSetting(cfg, tree, targetOf(meta), e.entity_code).params, open: alerts.get(k)?.open ?? 0, confirmed: judged.get(k)?.good ?? 0, dismissed: judged.get(k)?.bad ?? 0,
      };
    });
    const sum = (f: 'open' | 'confirmed' | 'dismissed'): number => entities.reduce((s, e) => s + e[f], 0);
    const run = runs.get(meta.id);
    const common = cfg.get(meta.id, '*');
    const canEdit = can(user.role, 'indicator.edit');
    return {
      meta, enabled: live.filter((e) => cfg.active(meta.id, e.entity_code)).length, total: live.length, params: cfg.get(meta.id, basis).params, basis,
      scored: run?.scored ?? 0, flagged: nodes.reduce((s, e) => s + (alerts.get(`${meta.id}|${e.entity_code}`)?.flagged ?? 0), 0),
      open: sum('open'), confirmed: sum('confirmed'), dismissed: sum('dismissed'), muted: muted.get(meta.id) ?? 0, lastRunAt: run?.at ?? null, entities, canEdit,
      common: { enabled: common.enabled, params: common.params, overridden: common.overridden, canEdit: canEdit && seesAll(tree, user) },
    };
  });
}

export function saveDetector(ctx: AppContext, tree: EntityNode[], user: User, id: string, entity: string, patch: SettingPatch): { name: string; changes: string[] } {
  const meta = findDetector(id);
  return { name: meta.name, changes: saveSetting(ctx, tree, targetOf(meta), entity, patch, user.id) };
}

// ───────────── 탐지 실행 ─────────────

/** 실행을 맡겼지만 아직 기록이 생기지 않은 사이에 또 누르는 것을 막는다. 점검이 시작될 때 적고 끝나면 지운다 */
const starting = new WeakSet<AppContext>();

/** 지금 도는 탐지가 있으면 시작한 때. 한 시간 넘게 끝나지 않은 기록은 도중에 멈춘 것으로 본다 */
export function runningSince(ctx: AppContext): string | null {
  const now = ctx.now();
  const limit = new Date(Date.parse(`${now.replace(' ', 'T')}Z`) - 3_600_000).toISOString().slice(0, 19).replace('T', ' ');
  return ctx.sys.get<{ at: string }>("SELECT max(started_at) AS at FROM detect_runs WHERE status = '실행중' AND started_at >= :limit", { limit })?.at ?? null;
}

/** 점검하던 프로그램이 죽어 '실행중'으로 남은 기록을 실패로 바꾼다. 남겨 두면 다시 점검할 수 없다. 점검은 한 번에 하나씩만 도므로 남아 있는 것은 모두 멈춘 것이다. 나중에 다시 고칠 때는 before를 주어 그사이 시작한 점검을 건드리지 않는다 */
export function closeRuns(ctx: Pick<AppContext, 'sys' | 'now'>, error: string, before: string | null = null): void {
  ctx.sys.run("UPDATE detect_runs SET status = '실패', finished_at = coalesce(:before, :now), error = :error WHERE status = '실행중' AND (:before IS NULL OR started_at <= :before)", { before, now: ctx.now(), error });
}

/** 고른 범위에 점검할 법인이 하나도 없는 까닭과 할 일 */
function idleText(nodes: EntityNode[]): string {
  if (!nodes.length) return '점검할 법인이 없습니다. 법인 관리에서 회사를 먼저 등록해 주세요.';
  const [ready, stopped] = [nodes.filter((e) => e.status === '준비'), nodes.filter((e) => e.status === '중단')];
  const who = (list: EntityNode[]): string => (list.length > 2 ? `${list[0].short_name} 등 ${int(list.length)}곳` : list.map((e) => e.short_name).join(', '));
  return ready.length ? `점검할 법인이 없습니다. ${josa(who(ready), '은', '는')} 아직 준비 중입니다. 법인 관리에서 법인을 골라 '운영 시작'을 눌러 주세요.`
    : `점검할 법인이 없습니다. ${josa(who(stopped), '은', '는')} 점검을 중단한 상태입니다. 법인 관리에서 상태를 운영으로 바꿔 주세요.`;
}

/** 운영 중인 법인이 하나도 없으면 돌리지 않고 이 결과를 돌려준다. 0곳을 돌고도 점검했다는 기록이 남으면 자료에 문제가 없는 줄 안다 */
export function nothingToRun(ctx: Pick<AppContext, 'mart' | 'now'>, o: { trigger: string; codes?: string[] }): RunSummary | null {
  if (entityTree(ctx.mart).some((e) => e.status === '운영' && (!o.codes || o.codes.includes(e.entity_code)))) return null;
  const at = ctx.now();
  return { id: '', started_at: at, finished_at: at, trigger: o.trigger, by_name: null, status: '완료', error: null, indicators: 0, detectors: 0, idle: { indicators: 0, detectors: 0 }, created: 0, reopened: 0, resolved: 0, lost: 0, open: 0, ms: 0 };
}

/**
 * 다음 자동 점검이 언제인지. 예약은 서버(server/scheduler.ts)가 돌리고 여기서는 그 기록을 읽어 말해 줄 뿐이다.
 * 점검할 법인이 없으면 null, 자동 점검을 꺼 두었거나 예약이 없는 곳(브라우저 데모)이면 undefined다.
 */
export function nextDetect(ctx: AppContext): string | null | undefined {
  const at = getSetting<string | null>(ctx.sys, 'detectAt', '06:30');
  if (!at || ctx.mode !== 'server') return undefined;
  if (nothingToRun(ctx, { trigger: '예약' })) return null;
  const now = ctx.now();
  const slot = `${now.slice(0, 10)} ${at}`;
  if (getSetting(ctx.sys, 'job:detect', '') >= slot) return `${addDays(now, 1)} ${at}`;
  const t = getSetting<{ at: string; failed: boolean } | null>(ctx.sys, 'job:detect:try', null);
  // 실패했으면 한 시간 뒤에 다시 한다. 때가 지났는데 아직이면 곧 시작한다
  if (t?.failed && t.at >= slot) return new Date(Date.parse(`${t.at.replace(' ', 'T')}Z`) + 3_600_000).toISOString().slice(0, 19).replace('T', ' ');
  return slot > now ? slot : now;
}

/** 겹쳐 돌리지 않게 확인한다. 돌려준 함수를 부르면 탐지가 시작된다 */
export function reserveRun(ctx: AppContext, tree: EntityNode[], user: User, codes: string[], only?: string[]): (onEvent: (e: RunEvent) => void) => Promise<void> {
  const live = tree.filter((e) => e.status === '운영' && codes.includes(e.entity_code)).map((e) => e.entity_code);
  if (!live.length) throw badRequest(idleText(tree.filter((e) => codes.includes(e.entity_code))));
  const known = new Set([...DETECTORS.map((d) => d.id), ...(only?.length ? listIndicators(ctx, tree, user, codes).map((i) => i.id) : [])]);
  if (only?.some((id) => !known.has(id))) throw notFound('찾는 지표가 없습니다.');
  const free = (): void => {
    const since = runningSince(ctx);
    if (since || starting.has(ctx)) throw conflict(`탐지가 이미 돌고 있습니다.${since ? ` ${since.slice(11, 16)}에 시작했습니다.` : ''} 끝난 뒤에 다시 실행해 주세요.`);
  };
  free();
  return async (onEvent) => {
    free();
    starting.add(ctx);
    try {
      await ctx.detect({ trigger: '직접 실행', codes: live.length === tree.filter((e) => e.status === '운영').length ? undefined : live, only: only?.length ? only : undefined, by: user, onEvent });
    } finally { starting.delete(ctx); }
  };
}

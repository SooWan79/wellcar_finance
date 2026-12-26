// 화면이 처음 열릴 때 필요한 정보
import { BUILTIN, activeLlm } from '../llm/use.ts';
import type { AppContext } from '../context.ts';
import type { EntityNode, RunSummary, Session } from '../api/contract.ts';
import type { User } from '../types.ts';
import { ROLE_LABEL } from '../types.ts';
import { int } from '../format.ts';
import { allowedCodes, entityTree } from '../scope.ts';
import { getSetting } from '../sys/schema.ts';
import { listUsers } from './users.ts';

export function runSummaries(ctx: AppContext, tree: EntityNode[], user: User, limit = 30): RunSummary[] {
  const mine = new Set(allowedCodes(tree, user));
  const nameOf = new Map(tree.filter((e) => mine.has(e.entity_code)).map((e) => [e.entity_code, e.short_name]));
  const whereOf = (codes: string[]): string | undefined => {
    if (codes.includes('*')) return undefined;
    const names = codes.map((c) => nameOf.get(c));
    // 볼 수 없는 법인이 섞였으면 이름 대신 몇 곳인지만 말한다
    if (names.includes(undefined)) return `${names.some(Boolean) ? '' : '다른 '}법인 ${int(codes.length)}곳`;
    return names.slice(0, 3).join(', ') + (names.length > 3 ? ` 외 ${int(names.length - 3)}곳` : '');
  };
  return ctx.sys.all<{ id: string; started_at: string; finished_at: string | null; trigger: string; scope: string; status: string; stats: string | null; error: string | null }>('SELECT * FROM detect_runs ORDER BY started_at DESC, rowid DESC LIMIT :limit', { limit })
    .map((r) => {
      const s = r.stats ? (JSON.parse(r.stats) as Partial<RunSummary>) : {};
      return { id: r.id, started_at: r.started_at, finished_at: r.finished_at, trigger: r.trigger, by_name: s.by_name ?? null, status: r.status as RunSummary['status'], error: r.error, indicators: s.indicators ?? 0, detectors: s.detectors ?? 0, idle: s.idle ?? { indicators: 0, detectors: 0 }, where: whereOf(JSON.parse(r.scope) as string[]), created: s.created ?? 0, reopened: s.reopened ?? 0, resolved: s.resolved ?? 0, lost: s.lost ?? 0, open: s.open ?? 0, ms: s.ms ?? 0 };
    });
}

export function scopeText(ctx: AppContext, u: User): string {
  if (u.role === 'admin' || u.scope.includes('*')) return '모든 법인';
  const tree = entityTree(ctx.mart);
  return u.scope.map((c) => tree.find((e) => e.entity_code === c)?.short_name ?? c).join(', ');
}

export function buildSession(ctx: AppContext, user: User | null): Session {
  const tree = entityTree(ctx.mart);
  const allowed = user ? new Set(allowedCodes(tree, user)) : new Set<string>();
  const codes = JSON.stringify([...allowed]);
  const llm = activeLlm(ctx);
  return {
    mode: ctx.mode, demoData: ctx.demoData, user, needsSetup: !ctx.demoData && !Number(ctx.sys.get<{ n: number }>('SELECT count(*) AS n FROM users')?.n ?? 0),
    demoUsers: ctx.demoData ? listUsers(ctx.sys).filter((u) => u.active).map((u) => ({ id: u.id, name: u.name, title: u.title ?? ROLE_LABEL[u.role], role: u.role, scopeLabel: scopeText(ctx, u) })) : [],
    groupName: getSetting(ctx.sys, 'groupName', '우리 그룹'), today: ctx.today(), asOf: user ? getSetting<string | null>(ctx.sys, 'asOf', null) : null,
    entities: tree.filter((e) => allowed.has(e.entity_code)),
    llm: { ready: !!llm, label: llm?.label ?? BUILTIN },
    unread: user ? Number(ctx.sys.get<{ n: number }>('SELECT count(*) AS n FROM notifications WHERE user_id = :u AND read_at IS NULL', { u: user.id })?.n ?? 0) : 0,
    openAlerts: Object.fromEntries(ctx.mart.all<{ e: string; n: number }>("SELECT entity_code AS e, count(*) AS n FROM risk_alerts WHERE status <> '종결' AND entity_code IN (SELECT value FROM json_each(:codes)) GROUP BY entity_code", { codes }).map((r) => [r.e, r.n])),
    lastRun: user ? runSummaries(ctx, tree, user, 1)[0] ?? null : null,
  };
}

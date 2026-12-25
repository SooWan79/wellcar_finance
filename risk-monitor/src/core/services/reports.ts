// 심층 분석 보고서. 만든 때의 법인 범위를 함께 남기고, 그 범위를 모두 볼 수 있는 사람에게만 보인다.
import type { AppContext } from '../context.ts';
import type { AgentReport, AgentReportItem, EntityNode, Playbook } from '../api/contract.ts';
import type { User } from '../types.ts';
import type { Db } from '../db/types.ts';
import { forbidden, notFound } from '../context.ts';
import { activeLlm, llmSetting, withLlm } from '../llm/use.ts';
import { allowedCodes } from '../scope.ts';
import { BOOKS, prepare, runBook } from '../agent/run.ts';
import type { Request } from '../agent/run.ts';
import { runModel } from '../agent/model.ts';

export const playbooks = (): Playbook[] => BOOKS.map(({ id, title, desc, goal, minutes }) => ({ id, title, desc, goal, minutes }));

export interface Made { report: AgentReport; codes: string[] }

/** 모델이 있으면 모델이 조사하고, 없거나 도중에 멈추면 내장 절차가 이어서 끝낸다 */
export async function investigate(ctx: AppContext, r: Omit<Request, 'env'>): Promise<Made> {
  const job = prepare({ ...r, env: ctx });
  const codes = job.q.codes;
  // 조사는 조회 결과를 모델에 보내야만 할 수 있다
  if (activeLlm(ctx) && !llmSetting(ctx).sendRows) return { report: await runBook(job, '조회 결과를 언어 모델에 보내지 않도록 정해 두어 내장 절차로 분석했습니다.'), codes };
  const report = await withLlm(ctx, (llm) => runModel(job, llm), (notice) => runBook(job, notice ? `${notice} 그래서 내장 절차로 이어서 마쳤습니다.` : null));
  return { report, codes };
}

export function saveReport(sys: Db, userId: string, m: Made): void {
  const r = m.report;
  sys.run('INSERT INTO agent_reports (id, user_id, title, goal, scope, payload, created_at) VALUES (:id, :user, :title, :goal, :scope, :payload, :at)', { id: r.id, user: userId, title: r.title, goal: r.goal, scope: JSON.stringify(m.codes), payload: JSON.stringify(r), at: r.created_at });
}

const GONE = '찾는 보고서가 없습니다.';

/** 지워진 법인은 볼 수 있는 사람이 없으므로 전체를 보는 사람에게만 남긴다 */
function visible(scope: string, tree: EntityNode[], user: User): boolean {
  const mine = new Set(allowedCodes(tree, user));
  const all = mine.size === tree.length;
  return (JSON.parse(scope) as string[]).every((c) => mine.has(c) || (all && !tree.some((e) => e.entity_code === c)));
}

export function listReports(ctx: AppContext, tree: EntityNode[], user: User): AgentReportItem[] {
  return ctx.sys.all<{ id: string; scope: string; title: string; goal: string; headline: string; scope_label: string; created_at: string; engine: string; author: string }>(`SELECT id, scope, title, goal, created_at, json_extract(payload, '$.headline') AS headline, json_extract(payload, '$.scope_label') AS scope_label, json_extract(payload, '$.engine') AS engine, json_extract(payload, '$.author') AS author
    FROM agent_reports ORDER BY created_at DESC, rowid DESC LIMIT 500`).filter((r) => visible(r.scope, tree, user)).slice(0, 200).map(({ scope: _, ...r }) => r);
}

function find(ctx: AppContext, tree: EntityNode[], user: User, id: string): { user_id: string; payload: string } {
  const r = ctx.sys.get<{ user_id: string; scope: string; payload: string }>('SELECT user_id, scope, payload FROM agent_reports WHERE id = :id', { id });
  if (!r || !visible(r.scope, tree, user)) throw notFound(GONE);
  return r;
}
const owns = (r: { user_id: string }, user: User): boolean => r.user_id === user.id || user.role === 'admin';
export function readReport(ctx: AppContext, tree: EntityNode[], user: User, id: string): AgentReport {
  const r = find(ctx, tree, user, id);
  return { ...JSON.parse(r.payload) as AgentReport, mine: owns(r, user) };
}

export function removeReport(ctx: AppContext, tree: EntityNode[], user: User, id: string): AgentReport {
  const r = find(ctx, tree, user, id);
  if (!owns(r, user)) throw forbidden('보고서는 만든 사람과 관리자만 지울 수 있습니다.');
  ctx.sys.run('DELETE FROM agent_reports WHERE id = :id', { id });
  return JSON.parse(r.payload) as AgentReport;
}

// 질문하기의 흐름: 앞 대화를 잇고, 모델이나 내장 엔진으로 답하고, 기록을 남긴다.
import type { AppContext } from '../context.ts';
import { notFound } from '../context.ts';
import type { Db } from '../db/types.ts';
import type { User } from '../types.ts';
import type { AskEvent, AskThread, AskTurn, CatalogTable, EntityNode, SqlResult } from '../api/contract.ts';
import { VISIBLE_TABLES, hasEntity } from '../dict/tables.ts';
import { PROCESS_NAME } from '../library/axes.ts';
import { josa } from '../format.ts';
import { DetectConfig } from '../detect/config.ts';
import { sourcesIn } from '../detect/ready.ts';
import type { Ready } from '../detect/ready.ts';
import { BUILTIN, llmSetting, withLlm } from '../llm/use.ts';
import { getSetting } from '../sys/schema.ts';
import { allowedCodes, scopeLabel } from '../scope.ts';
import { answer, answerable, followupsOf, refusal } from '../ask/engine.ts';
import type { Answer, EngineEnv, Progress } from '../ask/engine.ts';
import { answerWithModel } from '../ask/model.ts';
import type { Plan } from '../ask/plan.ts';
import { suggestions } from '../ask/suggest.ts';
import { seesPii } from './pii.ts';
import { userNames } from './users.ts';

/** 대화 기록에 함께 두는 것. 답할 때의 범위를 적어 두어 권한이 줄면 다시 보이지 않게 한다 */
interface Saved { turn: AskTurn; plan: Plan | null; codes: string[]; pii: boolean }
interface Row { id: string; seq: number; question: string; payload: string }
export interface AskInput { question: string; threadId?: string | null; scope?: string | null }

/** 기록에 남기는 줄 수. 다시 물으면 전부 볼 수 있다 */
const KEPT_ROWS = 200;

export function engineEnv(h: { mart: Db; sys: Db; today: string }, tree: EntityNode[], user: User, codes: string[], scope: string | null | undefined, query: EngineEnv['query']): EngineEnv {
  const mine = new Set(allowedCodes(tree, user));
  let cfg: DetectConfig | null = null;
  let paired: boolean | null = null;
  let ready: Ready | null = null;
  return {
    mart: h.mart, today: h.today, codes, entities: tree.filter((e) => mine.has(e.entity_code)), hidden: tree.filter((e) => !mine.has(e.entity_code)),
    scope: scopeName(h.sys, tree, user, scope), users: userNames(h.sys), cfg: () => { cfg ??= new DetectConfig(h.sys, tree); return cfg; }, ready: () => (ready ??= sourcesIn(h).ready), paired: () => (paired ??= !!h.mart.get("SELECT 1 AS x FROM journal_entries WHERE je_no LIKE '%]' LIMIT 1")), query,
  };
}

/** 답 문장은 법인을 짧은 이름으로 부르므로 고른 범위도 그렇게 부른다 */
function scopeName(sys: Db, tree: EntityNode[], user: User, scope: string | null | undefined): string {
  const e = scope && scope !== 'ALL' ? tree.find((x) => x.entity_code === scope) : undefined;
  if (e) return e.children.length ? `${josa(e.short_name, '과', '와')} 하위 법인` : e.short_name;
  return scopeLabel(tree, user, null, getSetting(sys, 'groupName', '우리 그룹'));
}

const ownThread = (sys: Db, user: User, id: string): AskThread => {
  const t = sys.get<{ id: string; title: string; updated_at: string }>('SELECT id, title, updated_at FROM ask_threads WHERE id = :id AND user_id = :uid', { id, uid: user.id });
  if (!t) throw notFound('찾는 대화가 없습니다.');
  return { ...t };
};
const messages = (sys: Db, id: string, last?: number): Row[] => sys.all<Row>(`SELECT id, seq, question, payload FROM ask_messages WHERE thread_id = :id ORDER BY seq DESC${last ? ` LIMIT ${last}` : ''}`, { id }).reverse();

/** 답을 대화에 더한다. 새 대화면 첫 질문이 제목이 된다 */
export function saveTurn(h: Pick<AppContext, 'sys' | 'newId'>, user: User, threadId: string | null, turn: AskTurn, plan: Plan | null, codes: string[], pii: boolean): string {
  const at = turn.at;
  const id = threadId ?? h.newId('ask');
  const short: SqlResult | null = turn.data && turn.data.result.rows.length > KEPT_ROWS ? { ...turn.data, result: { ...turn.data.result, rows: turn.data.result.rows.slice(0, KEPT_ROWS), truncated: true } } : turn.data;
  h.sys.tx(() => {
    if (threadId) h.sys.run('UPDATE ask_threads SET updated_at = :at WHERE id = :id', { at, id });
    else h.sys.run('INSERT INTO ask_threads (id, user_id, title, created_at, updated_at) VALUES (:id, :uid, :title, :at, :at)', { id, uid: user.id, title: turn.question.length > 60 ? `${turn.question.slice(0, 59)}…` : turn.question, at });
    const saved: Saved = { turn: { ...turn, data: short }, plan, codes, pii };
    h.sys.run('INSERT INTO ask_messages (id, thread_id, seq, question, payload, at) SELECT :mid, :id, coalesce(max(seq), 0) + 1, :q, :payload, :at FROM ask_messages WHERE thread_id = :id', { mid: turn.id, id, q: turn.question, payload: JSON.stringify(saved), at });
  });
  return id;
}

export async function ask(ctx: AppContext, tree: EntityNode[], user: User, codes: string[], input: AskInput, send: (e: AskEvent) => void, signal?: AbortSignal): Promise<void> {
  const threadId = input.threadId ? ownThread(ctx.sys, user, input.threadId).id : null;
  const past = threadId ? messages(ctx.sys, threadId, 3).map((r) => JSON.parse(r.payload) as Saved) : [];
  const prev = past.at(-1)?.plan ?? null;
  const pii = seesPii(ctx, user);
  const env = engineEnv({ mart: ctx.mart, sys: ctx.sys, today: ctx.today() }, tree, user, codes, input.scope, (sql, maxRows) => ctx.query(sql, { codes, pii, maxRows }));
  const q = input.question;
  let engine = BUILTIN;
  const on: Progress = { status: (text) => send({ t: 'status', text }), sql: (sql) => send({ t: 'sql', sql, engine }), data: (data) => send({ t: 'data', data }) };
  on.status('질문을 읽고 있습니다');

  const refused = refusal(q, env, prev);
  const a: Answer = refused ?? await withLlm(ctx, async (llm) => {
    engine = llm.label;
    const r = await answerWithModel(llm, q, past.map((x) => ({ question: x.turn.question, sql: x.turn.sql })), env,
      llmSetting(ctx).sendRows ? (sql, maxRows) => ctx.query(sql, { codes, pii: false, maxRows }) : null, on, signal);
    // 다음 질문을 내장 엔진이 이어받을 수 있게 해석도 함께 남긴다
    const plan = r.sql ? answerable(q, env, prev) : prev;
    return { ...r, plan, followups: r.sql ? followupsOf(plan, env, r.suggested) : [] };
  }, async (notice) => {
    engine = BUILTIN;
    if (notice) on.status(`${notice.replace(/\.?$/, '.')} 내장 분석 엔진으로 이어서 답합니다.`);
    return answer(q, prev, env, on);
  });

  for (const delta of a.text.match(/.+?(?:다\.|요\.|$) ?/gs) ?? [a.text]) send({ t: 'text', delta });
  const turn: AskTurn = { id: ctx.newId('turn'), question: q, at: ctx.now(), engine, sql: a.sql, data: a.data, answer: a.text, followups: a.followups, error: a.error ?? null, ...(a.options?.length ? { options: a.options } : {}) };
  send({ t: 'done', threadId: saveTurn(ctx, user, threadId, turn, a.plan, codes, pii), turn });
}

export const listThreads = (ctx: AppContext, user: User): AskThread[] => ctx.sys.all<AskThread & Record<string, never>>('SELECT id, title, updated_at FROM ask_threads WHERE user_id = :uid ORDER BY updated_at DESC, rowid DESC LIMIT 100', { uid: user.id }).map((r) => ({ ...r }));

export function readThread(ctx: AppContext, user: User, mine: string[], id: string): { thread: AskThread; turns: AskTurn[] } {
  const thread = ownThread(ctx.sys, user, id);
  const allowed = new Set(mine);
  const pii = seesPii(ctx, user);
  const turns = messages(ctx.sys, id).map((r) => {
    const s = JSON.parse(r.payload) as Saved;
    if (!s.turn.data || (s.codes.every((c) => allowed.has(c)) && (pii || !s.pii))) return s.turn;
    return { ...s.turn, sql: null, data: null, answer: '이 답을 받은 뒤 볼 수 있는 범위가 바뀌어 내용을 보여 드리지 않습니다. 다시 물어보시면 지금 권한으로 답해 드립니다.', followups: [] };
  });
  return { thread, turns };
}
export function deleteThread(ctx: AppContext, user: User, id: string): AskThread {
  const t = ownThread(ctx.sys, user, id);
  ctx.sys.tx(() => { ctx.sys.run('DELETE FROM ask_messages WHERE thread_id = :id', { id }); ctx.sys.run('DELETE FROM ask_threads WHERE id = :id', { id }); });
  return t;
}

/** 처음 화면에 권하는 질문. 표가 있어도 묻는 열을 받지 않았으면 답할 수 없으므로 뺀다 */
export function askSuggestions(ctx: AppContext, tree: EntityNode[], user: User, codes: string[]): { group: string; items: string[] }[] {
  const env = engineEnv({ mart: ctx.mart, sys: ctx.sys, today: ctx.today() }, tree, user, codes, null, () => { throw new Error('권할 질문을 고를 때는 조회하지 않습니다.'); });
  return suggestions({ mart: ctx.mart, codes }).map((g) => ({ ...g, items: g.items.filter((q) => answerable(q, env)) })).filter((g) => g.items.length);
}

/** 볼 수 있는 표의 사전. 행 수는 이 사용자가 볼 수 있는 법인의 것만 센다 */
export function catalog(ctx: AppContext, codes: string[]): CatalogTable[] {
  const p = { codes: JSON.stringify(codes) };
  return VISIBLE_TABLES.map((t) => ({
    name: t.name, label: t.label, group: t.group, group_label: t.group === 'MASTER' ? '기준정보' : t.group === 'RESULT' ? '탐지 결과' : PROCESS_NAME[t.group], desc: t.desc,
    rows: ctx.mart.get<{ n: number }>(`SELECT count(*) AS n FROM ${t.name}${hasEntity(t) ? ' WHERE entity_code IN (SELECT value FROM json_each(:codes))' : ''}`, hasEntity(t) ? p : {})?.n ?? 0,
    columns: t.columns.map((c) => ({ name: c.name, label: c.label, type: c.type, ...(c.desc ? { desc: c.desc } : {}), ...(c.enum ? { enum: c.enum } : {}), ...(c.ref ? { ref: c.ref } : {}), ...(c.pii ? { pii: true } : {}) })),
  }));
}

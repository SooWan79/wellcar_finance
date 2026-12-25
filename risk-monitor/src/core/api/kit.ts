// API 경로를 쓸 때 함께 쓰는 도구
import { Hono } from 'hono';
import type { Context, MiddlewareHandler } from 'hono';
import { stream } from 'hono/streaming';
import type { z } from 'zod';
import type { AppContext } from '../context.ts';
import { ApiError, badRequest, forbidden } from '../context.ts';
import type { User } from '../types.ts';
import type { EntityNode } from './contract.ts';
import { can } from '../auth/permissions.ts';
import type { Action } from '../auth/permissions.ts';
import { allowedCodes, entityTree, resolveScope } from '../scope.ts';
import { LlmError } from '../llm/types.ts';
import { GuardError } from '../ask/sqlguard.ts';
import { DISK_FULL, diskFull } from '../db/full.ts';

export interface Env { Variables: { ctx: AppContext; user: User; tree: EntityNode[]; ip: string } }
export type Ctx = Context<Env>;

export const router = () => new Hono<Env>();

/** 요청의 ?scope를 볼 수 있는 법인 코드로 바꾼다 */
export const scopeCodes = (c: Ctx, scope?: string | null): string[] => resolveScope(c.get('tree'), c.get('user'), scope ?? c.req.query('scope'));
/** 내가 볼 수 있는 모든 법인 */
export const myCodes = (c: Ctx): string[] => allowedCodes(c.get('tree'), c.get('user'));
/** 이 법인을 볼 수 없으면 막는다 */
export function assertEntity(c: Ctx, code: string): EntityNode {
  const e = c.get('tree').find((x) => x.entity_code === code);
  if (!e || !myCodes(c).includes(code)) throw forbidden('이 법인의 자료를 볼 권한이 없습니다.');
  return e;
}
/** json_each(:codes)에 넣을 글자 */
export const codesParam = (codes: string[]): string => JSON.stringify(codes);

export function allow(action: Action): MiddlewareHandler<Env> {
  return async (c, next) => {
    if (!can(c.get('user').role, action)) throw forbidden();
    await next();
  };
}

/** 요청 본문을 읽고 모양을 확인한다 */
export async function readBody<T>(c: Ctx, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try { raw = await c.req.json(); } catch { throw badRequest('요청 내용을 읽지 못했습니다.'); }
  const r = schema.safeParse(raw);
  if (!r.success) throw badRequest(reason(r.error.issues[0]));
  return r.data;
}
/** 입력값이 맞지 않는 까닭. 규칙에 우리말 안내를 적어 뒀으면 그대로 쓰고, 없으면 여기서 만든다 */
function reason(i: z.core.$ZodIssue): string {
  if (/[가-힣]/.test(i.message)) return i.message;
  const name = i.path.length ? `${i.path.join('.')} 값` : '보낸 내용';
  const unit = (kind: string): string => (kind === 'string' ? '자' : kind === 'array' ? '개' : '');
  if (i.code === 'too_small') return `${name}은 ${i.minimum}${unit(i.origin)} 이상이어야 합니다.`;
  if (i.code === 'too_big') return `${name}은 ${i.maximum}${unit(i.origin)} 이하여야 합니다.`;
  if (i.code === 'invalid_value') return `${name}은 ${i.values.join(', ')} 가운데 하나여야 합니다.`;
  if (i.code === 'unrecognized_keys') return `쓰지 않는 항목이 들어 있습니다: ${i.keys.join(', ')}`;
  return i.message.includes('received undefined') ? `${name}이 빠졌습니다.` : `${name}의 형식이 맞지 않습니다.`;
}

export const intQuery = (c: Ctx, key: string, def: number, min: number, max: number): number => {
  const n = Number(c.req.query(key));
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : def;
};
/** ?status=a,b → ['a','b'] */
export const listQuery = (c: Ctx, key: string): string[] => (c.req.query(key) ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/** 누가 무엇을 바꿨는지 남긴다 */
export function audit(c: Ctx, action: string, target?: string | null, detail?: unknown): void {
  const u = c.get('user');
  writeAudit(c.get('ctx'), u, c.get('ip'), action, target, detail);
}
export function writeAudit(ctx: AppContext, u: Pick<User, 'id' | 'name'> | null, ip: string | null, action: string, target?: string | null, detail?: unknown): void {
  ctx.sys.run('INSERT INTO audit_log (at, user_id, user_name, action, target, detail, ip) VALUES (:at, :uid, :name, :action, :target, :detail, :ip)', {
    at: ctx.now(), uid: u?.id ?? null, name: u?.name ?? '-', action, target: target ?? null, detail: detail == null ? null : typeof detail === 'string' ? detail : JSON.stringify(detail), ip,
  });
}

/** 오류를 화면에 보여 줄 문장으로 바꾼다. 예상하지 못한 오류는 자세한 내용을 감춘다 */
export function publicError(e: unknown): { status: number; code: string; message: string } {
  if (e instanceof ApiError) return { status: e.status, code: e.code, message: e.message };
  if (e instanceof GuardError) return { status: 400, code: 'sql', message: e.message };
  if (e instanceof LlmError) return { status: e.code === 'rate_limited' ? 429 : e.code === 'cancelled' ? 499 : 502, code: `llm_${e.code}`, message: e.message };
  if (diskFull(e)) return { status: 507, code: 'disk_full', message: DISK_FULL };
  return { status: 500, code: 'internal', message: '처리하는 중에 문제가 생겼습니다. 잠시 뒤 다시 해 보시고, 계속되면 관리자에게 알려 주세요.' };
}

/** 서버 기록에 남길 오류인지. 사용자가 고칠 수 있는 잘못은 남기지 않는다 */
export const worthLogging = (p: { code: string }): boolean => p.code === 'internal' || p.code === 'disk_full';

/** 진행 상황을 한 줄에 하나씩 JSON으로 흘려보낸다. 도중 오류는 {t:'error'} 한 줄로 끝난다 */
export function ndjson<E extends { t: string }>(c: Ctx, run: (send: (e: E) => void, signal: AbortSignal) => Promise<void>): Response {
  c.header('Content-Type', 'application/x-ndjson; charset=utf-8');
  c.header('Cache-Control', 'no-store');
  c.header('X-Accel-Buffering', 'no');
  return stream(c, async (s) => {
    const ac = new AbortController();
    s.onAbort(() => ac.abort());
    let chain: Promise<unknown> = Promise.resolve();
    const send = (e: E) => { chain = chain.then(() => s.write(`${JSON.stringify(e)}\n`)).catch(() => {}); };
    try { await run(send, ac.signal); } catch (e) {
      const p = publicError(e);
      if (worthLogging(p)) console.error(e);
      send({ t: 'error', message: p.message } as unknown as E);
    }
    await chain;
  });
}

export const treeOf = (ctx: AppContext): EntityNode[] => entityTree(ctx.mart);

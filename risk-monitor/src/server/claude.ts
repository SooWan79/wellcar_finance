// Claude API 연결. 나머지 코드는 core/llm/types.ts의 약속만 본다.
import Anthropic from '@anthropic-ai/sdk';
import { loadConfig } from '@anthropic-ai/sdk/core/credentials';
import { transformJSONSchema } from '@anthropic-ai/sdk/lib/transform-json-schema';
import { checkSchema } from '../core/llm/schema.ts';
import { LlmError } from '../core/llm/types.ts';
import type { LlmProvider, LlmRequest } from '../core/llm/types.ts';

type Beta = Anthropic.Beta.Messages.BetaMessage;
type Params = Parameters<Anthropic['beta']['messages']['stream']>[0];

const DEFAULT_MODEL = 'claude-opus-5-6';
const REFUSED = 'Claude의 안전 기준 때문에 답하지 못했습니다. 질문을 바꿔서 다시 해 주세요.';
const CUT = '답이 너무 길어 끊겼습니다. 범위를 좁혀 다시 해 주세요.';

/** 환경 변수나 로그인 정보가 있으면 연결한다. 없으면 null이고 내장 엔진이 맡는다 */
export async function connectClaude(env: NodeJS.ProcessEnv = process.env): Promise<LlmProvider | null> {
  if (env.RM_CLAUDE === '0') return null;
  try {
    if (!env.ANTHROPIC_API_KEY && !env.ANTHROPIC_AUTH_TOKEN && !(await loadConfig())) return null;
  } catch (e) { console.warn(`Claude 로그인 정보를 읽지 못해 내장 엔진으로 돌립니다. (${e instanceof Error ? e.message : e})`); return null; }
  return claudeProvider(new Anthropic(), env.RM_CLAUDE_MODEL || DEFAULT_MODEL, !env.ANTHROPIC_BASE_URL);
}

function toLlmError(e: unknown): Error {
  if (e instanceof LlmError) return e;
  if (e instanceof Anthropic.APIUserAbortError) return new LlmError('cancelled', '중단했습니다.');
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError || e instanceof Anthropic.CredentialsError) return new LlmError('unavailable', 'Claude 인증에 실패했습니다. 관리자에게 API 키나 로그인 상태를 확인해 달라고 알려 주세요.');
  if (e instanceof Anthropic.RateLimitError || e instanceof Anthropic.OverloadedError) return new LlmError('rate_limited', 'Claude 사용량이 몰려 잠시 답할 수 없습니다. 조금 뒤에 다시 해 주세요.');
  if (e instanceof Anthropic.ContentTooLargeError) return new LlmError('too_large', '보낸 파일이나 자료가 너무 큽니다. 나눠서 다시 해 주세요.');
  if (e instanceof Anthropic.APIConnectionError) return new LlmError('unavailable', 'Claude에 접속하지 못했습니다. 서버의 인터넷 연결을 확인해 주세요.');
  if (e instanceof Anthropic.APIError) { console.error('Claude API 오류', e.status, e.message); return new LlmError(e.status === 400 ? 'invalid' : 'unavailable', `Claude가 요청을 처리하지 못했습니다. (오류 ${e.status ?? '-'})`); }
  return e instanceof Error ? e : new Error(String(e));
}

const textOf = (m: Beta): string => m.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim();
const b64 = (u: Uint8Array): string => Buffer.from(u.buffer, u.byteOffset, u.byteLength).toString('base64');

/** direct는 중간에 다른 관문 없이 API에 바로 붙는지. 관문은 새 필드를 모르고 거절할 수 있다 */
export function claudeProvider(client: Anthropic, model: string, direct = true): LlmProvider {
  const base = (req: LlmRequest) => ({
    model,
    // 안전 분류기가 잘못 막으면 서버가 정한 다른 모델이 이어서 답한다
    ...(direct ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    system: [{ type: 'text' as const, text: req.system, cache_control: { type: 'ephemeral' as const } }],
    output_config: { effort: req.effort ?? ('medium' as const) },
  });
  const first = (req: LlmRequest): Anthropic.Beta.BetaMessageParam => ({
    role: 'user',
    content: [
      ...(req.files ?? []).map((f) => (f.mime === 'application/pdf'
        ? { type: 'document' as const, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data: b64(f.data) } }
        : { type: 'image' as const, source: { type: 'base64' as const, media_type: f.mime as 'image/png', data: b64(f.data) } })),
      { type: 'text' as const, text: req.prompt },
    ],
  });
  const run = async (params: Params, req: LlmRequest, on?: { text?: (d: string) => void; note?: (t: string) => void }): Promise<Beta> => {
    const s = client.beta.messages.stream(params, { signal: req.signal });
    if (on?.text) s.on('text', on.text);
    if (on?.note) s.on('contentBlock', (b) => { if (b.type === 'thinking' && b.thinking.trim()) on.note?.(b.thinking.trim()); });
    return s.finalMessage();
  };

  return {
    kind: 'claude', label: 'Claude', pdf: true, images: true,

    async json<T>(req: LlmRequest & { schema: Record<string, unknown> }): Promise<T> {
      const p = base(req);
      const params: Params = { ...p, max_tokens: 32_000, output_config: { ...p.output_config, format: { type: 'json_schema', schema: transformJSONSchema(req.schema) } }, messages: [first(req)] };
      for (let left = 1; ; left -= 1) {
        let m: Beta;
        try { m = await run(params, req); } catch (e) { throw toLlmError(e); }
        if (m.stop_reason === 'refusal') throw new LlmError('refused', REFUSED);
        if (m.stop_reason === 'max_tokens') throw new LlmError('too_large', CUT);
        if (m.stop_reason === 'end_turn') {
          const last = m.content.findLast((b) => b.type === 'text');
          try { const v: unknown = JSON.parse(last?.type === 'text' ? last.text : ''); if (!checkSchema(req.schema, v)) return v as T; } catch { /* 아래에서 한 번 더 묻는다 */ }
        }
        if (left <= 0) throw new LlmError('invalid', 'Claude의 답이 약속한 형식과 달랐습니다. 다시 시도해 주세요.');
      }
    },

    async text(req) {
      try {
        const m = await run({ ...base(req), max_tokens: 16_000, messages: [first(req)] }, req, { text: req.onText });
        if (m.stop_reason === 'refusal') throw new LlmError('refused', REFUSED);
        return textOf(m);
      } catch (e) { throw toLlmError(e); }
    },

    async agent({ tools, maxSteps, onText, onNote, ...req }) {
      const p = base(req);
      const params: Params = {
        ...p, max_tokens: 32_000, cache_control: { type: 'ephemeral' },
        ...(direct ? { betas: [...(p.betas ?? []), 'thinking-display-updates-2026-08-18'], thinking: { type: 'adaptive' as const, display: 'updates' as const } } : {}),
        tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: transformJSONSchema(t.input) as Anthropic.Beta.BetaTool.InputSchema, strict: true, ...(direct ? { eager_input_streaming: true } : {}) })),
        messages: [],
      };
      // 이미 보낸 기록은 고치지 않고 뒤에 붙이기만 한다
      const messages: Anthropic.Beta.BetaMessageParam[] = [first(req)];
      let used = 0;
      let failures = 0;
      for (let turn = 0; turn < maxSteps + 6; turn += 1) {
        let m: Beta;
        try { m = await run({ ...params, messages }, req, { text: onText, note: onNote }); } catch (e) {
          // 도구 입력을 읽지 못했거나 도중에 끊긴 경우만 같은 차례를 다시 묻는다
          failures += 1;
          if (e instanceof Anthropic.APIError || failures > 2 || req.signal?.aborted) throw toLlmError(e);
          continue;
        }
        if (m.stop_reason === 'refusal') throw new LlmError('refused', REFUSED);
        if (m.stop_reason === 'schema_enforcement_failed') { failures += 1; if (failures > 2) throw new LlmError('invalid', 'Claude의 답이 약속한 형식과 달랐습니다. 다시 시도해 주세요.'); continue; }
        if (m.stop_reason === 'max_tokens') throw new LlmError('too_large', CUT);
        messages.push({ role: 'assistant', content: m.content });
        if (m.stop_reason === 'pause_turn') continue;
        if (m.stop_reason !== 'tool_use') return textOf(m);
        failures = 0;
        const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
        let finished = false;
        for (const b of m.content) {
          if (b.type !== 'tool_use') continue;
          const tool = tools.find((t) => t.name === b.name);
          const reply = (content: string, is_error = false) => results.push({ type: 'tool_result', tool_use_id: b.id, content, ...(is_error ? { is_error } : {}) });
          if (!tool) { reply(`${b.name} 도구는 없습니다.`, true); continue; }
          const bad = checkSchema(tool.input, b.input, '입력');
          if (bad) { reply(JSON.stringify({ INVALID_INPUT: bad }), true); continue; }
          if (used >= maxSteps && !tool.final) { reply('조회할 수 있는 횟수를 다 썼습니다. 지금까지 확인한 것으로 마무리해 주세요.', true); continue; }
          used += 1;
          try { reply(await tool.run(b.input as Record<string, unknown>, req.signal)); if (tool.final) finished = true; } catch (e) { reply(e instanceof Error ? e.message : String(e), true); }
          if (req.signal?.aborted) throw new LlmError('cancelled', '중단했습니다.');
        }
        if (finished) return textOf(m);
        messages.push({ role: 'user', content: results });
      }
      throw new LlmError('invalid', '분석이 끝나지 않아 멈췄습니다. 목표를 더 좁혀 다시 해 주세요.');
    },
  };
}

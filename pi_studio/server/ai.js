// Claude API 연결. 지시문을 보내고 글자가 오는 대로 넘겨주는 일만 합니다.
import Anthropic from '@anthropic-ai/sdk';

export const DEFAULT_MODEL = 'claude-opus-5-6';
const QUIET = 300000; // 이만큼 아무 소식이 없으면 끊긴 것으로 봅니다
const TRIES = 2;      // 답이 오다가 끊기면 한 번 더

// final: 키나 잔액처럼, 다시 불러도 같은 까닭으로 실패할 문제
export class AiError extends Error { constructor(message, cause) { super(message, { cause }); this.name = 'AiError'; this.code = 'ai'; this.final = [401, 402, 403, 404].includes(cause?.status) || cause instanceof Anthropic.CredentialsError || /credit balance|retention/i.test(cause?.message || ''); } }

// 화면에 보일 말로 바꿉니다. 자세한 원인은 서버 기록에만 남깁니다.
export function explain(e, model) {
  if (e instanceof AiError) return e.message;
  if (e instanceof Anthropic.CredentialsError || e instanceof Anthropic.AuthenticationError) return 'Claude API 키가 없거나 올바르지 않습니다.';
  if (/credit balance/i.test(e.message) || e.status === 402) return 'Claude API의 사용 잔액이 부족합니다.';
  if (/retention/i.test(e.message)) return `이 API 계정의 데이터 보관 설정으로는 ${model} 모델을 쓸 수 없습니다.`;
  if (e instanceof Anthropic.PermissionDeniedError || e instanceof Anthropic.NotFoundError) return `이 API 계정으로는 ${model} 모델을 쓸 수 없습니다.`;
  if (e instanceof Anthropic.RateLimitError) return 'AI 요청이 몰려 잠시 쉬어야 합니다. 1분쯤 뒤에 다시 시도하세요.';
  if (e instanceof Anthropic.APIConnectionError) return 'Claude API(api.anthropic.com)에 연결하지 못했습니다. 인터넷 연결이나 회사 방화벽을 확인하세요.';
  if (e instanceof Anthropic.BadRequestError) return 'AI가 요청을 받아들이지 않았습니다.';
  return 'Claude 서비스가 잠시 응답하지 않습니다. 조금 뒤에 다시 시도하세요.';
}

const worthRetry = (e) => e instanceof Anthropic.APIConnectionError || e?.status >= 500 || /overloaded|api_error/i.test(String(e?.error?.error?.type || e?.message || ''));

export function claudeAi({ client = new Anthropic({ maxRetries: 2 }), model = DEFAULT_MODEL, onUsage = () => {}, log = () => {} } = {}) {
  async function once({ system, prompt, effort, maxTokens, schema, signal, onText }) {
    const ctrl = new AbortController(), stop = () => ctrl.abort();
    if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
    let quiet = null, silent = false;
    const beat = () => { clearTimeout(quiet); quiet = setTimeout(() => { silent = true; stop(); }, QUIET); quiet.unref?.(); };
    beat();
    try {
      const stream = client.beta.messages.stream({
        model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: prompt }],
        output_config: { effort, ...(schema ? { format: { type: 'json_schema', schema } } : {}) },
        // 안전 장치가 업무 내용을 잘못 막았을 때, 정해진 다른 모델이 이어서 답하게 합니다.
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      }, { signal: ctrl.signal });
      stream.on('streamEvent', beat);
      if (onText) stream.on('text', onText);
      return await stream.finalMessage();
    } catch (e) {
      if (silent) throw new AiError('AI의 답이 오지 않아 멈췄습니다. 다시 시도하세요.', e);
      throw e;
    } finally { clearTimeout(quiet); signal?.removeEventListener('abort', stop); }
  }

  return {
    model,
    async run(req) {
      for (let n = 1; ; n++) {
        let started = false;
        try {
          const m = await once({ ...req, onText: req.onText && ((t) => { started = true; req.onText(t); }) });
          onUsage({ input: (m.usage?.input_tokens || 0) + (m.usage?.cache_read_input_tokens || 0) + (m.usage?.cache_creation_input_tokens || 0), output: m.usage?.output_tokens || 0 });
          const text = m.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
          const stop = m.stop_reason === 'end_turn' || m.stop_reason === 'stop_sequence' ? 'end' : m.stop_reason === 'refusal' ? 'refusal' : m.stop_reason === 'schema_enforcement_failed' ? 'unreadable' : 'length';
          return { text, stop };
        } catch (e) {
          if (req.signal?.aborted) throw new DOMException('멈춤', 'AbortError');
          log(`AI 요청 실패(${n}번째): ${e.status || ''} ${e.constructor?.name || ''} ${String(e.message).slice(0, 300)}`);
          if (n >= TRIES || !started || !worthRetry(e)) throw new AiError(explain(e, model), e); // 시작 전 실패는 SDK가 이미 되풀이했습니다
          req.onRestart?.();
        }
      }
    },
    // 켤 때 한 번 확인합니다. 답을 만들지 않으므로 비용이 들지 않습니다.
    async probe() {
      try {
        const info = await client.models.retrieve(model, {}, { timeout: 8000, maxRetries: 0 });
        return { ok: true, state: 'ok', text: `${info.display_name || model} 연결됨` };
      } catch (e) {
        const state = e instanceof Anthropic.CredentialsError || e instanceof Anthropic.AuthenticationError ? 'no-key' : e instanceof Anthropic.PermissionDeniedError || e instanceof Anthropic.NotFoundError ? 'no-access' : 'offline';
        return { ok: false, state, text: explain(e, model) };
      }
    },
  };
}

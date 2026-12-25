// 데모의 AI. API 키 없이, 데모를 보는 분의 Claude에게 묻습니다(claude.ai가 페이지에 내주는 기능).
// 서버의 server/ai.js와 같은 약속을 지킵니다: run({ system, prompt, signal, onText, onRestart }) → { text, stop }
const HELP = 'AI 없이도 준비된 질문으로 인터뷰하고, 텍스트로 업무를 넣고, 확인·승인하고, 산출물을 받을 수 있습니다.';
const OFF = '이 화면에서는 Claude를 부를 수 없습니다. claude.ai에 로그인해서 열면 AI 인터뷰와 업무 나누기까지 해 볼 수 있습니다.';
const GONE = {
  not_granted: 'Claude 쓰기를 허락하지 않으셨습니다. 화면을 새로 고치면 다시 물어봅니다.',
  sampling_disabled: '이 계정이나 조직에서는 페이지가 Claude를 부를 수 없게 되어 있습니다.',
  capability_disabled: '이 계정이나 조직에서는 페이지가 Claude를 부를 수 없게 되어 있습니다.',
  capability_removed: OFF,
  not_declared: OFF,
};
const say = (e) => {
  if (e?.code === 'rate_limited') return e.reason === 'usage_limit' ? 'Claude 사용 한도를 다 썼습니다. 한도가 풀린 뒤에 다시 시도하세요.' : 'Claude 요청이 몰렸습니다. 1분쯤 뒤에 다시 시도하세요.';
  if (e?.code === 'session_expired') return 'claude.ai 로그인이 끝났습니다. 화면을 새로 고쳐 다시 로그인하세요.';
  if (e?.code === 'prompt_too_large') return '인터뷰 내용이 너무 길어 한 번에 읽힐 수 없습니다. 참고 자료를 줄여 보세요.';
  return 'Claude가 답을 끝내지 못했습니다. 다시 시도하세요.';
};

export class ViewerClaude {
  constructor() { this.sample = null; this.state = { ok: false, state: 'wait', text: '보는 분의 Claude와 연결하는 중입니다.', help: HELP }; this.changed = () => {}; }

  set(ok, state, text) { this.state = { ok, state, text, help: HELP }; this.changed(this.state); }

  // 쓸 수 있는지 알아봅니다. 답이 오기까지 오래 걸릴 수 있어 화면은 기다리지 않습니다.
  async find(use = globalThis.claude?.use) {
    try { this.sample = (await use?.('sample')) || null; } catch { this.sample = null; }
    if (this.sample) this.set(true, 'ok', '보는 분의 Claude'); else this.set(false, 'off', OFF);
  }

  async run({ system, prompt, signal, onText, onRestart }) {
    const stopped = () => new DOMException('멈춤', 'AbortError');
    if (signal?.aborted) throw stopped();
    if (!this.sample) throw Object.assign(new Error(this.state.text), { code: 'no-ai', final: true });
    const ctrl = new AbortController(), stop = () => ctrl.abort();
    signal?.addEventListener('abort', stop, { once: true });
    // 올 때마다 지금까지의 글 전체가 오므로, 새로 늘어난 만큼만 넘깁니다.
    let got = '';
    const grow = (text) => {
      if (typeof text !== 'string' || text === got) return;
      if (text.startsWith(got)) { const more = text.slice(got.length); got = text; onText?.(more); return; }
      got = text; onRestart?.(); onText?.(text);
    };
    try {
      const r = await this.sample(`${system}\n\n---\n\n${prompt}`, { onText: (e) => grow(e?.text), signal: ctrl.signal, cache: false, modelTier: 'default' });
      if (signal?.aborted) throw stopped();
      grow(r.text);
      return { text: r.text, stop: r.truncated ? 'length' : 'end' };
    } catch (e) {
      if (signal?.aborted || e?.code === 'cancelled' || e?.name === 'AbortError') throw stopped();
      if (e?.code === 'refused') return { text: '', stop: 'refusal' };
      if (GONE[e?.code]) { this.sample = null; this.set(false, 'off', GONE[e.code]); throw Object.assign(new Error(GONE[e.code]), { code: 'no-ai', final: true }); }
      const part = typeof e?.text === 'string' && e.text.startsWith(got) ? e.text : got;
      if (part) { grow(part); return { text: part, stop: 'length' }; } // 받은 데까지는 살립니다
      throw Object.assign(new Error(say(e)), { code: 'ai', final: e?.code === 'rate_limited' || e?.code === 'session_expired' });
    } finally { signal?.removeEventListener('abort', stop); }
  }
}

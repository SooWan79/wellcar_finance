// 화면이 API를 부르는 한 가지 길. 데모는 setTransport로 브라우저 안의 앱에 바로 잇는다.
import type { ErrorBody } from '../../core/api/contract.ts';

export type Transport = (path: string, init?: RequestInit) => Promise<Response>;
let transport: Transport = (path, init) => fetch(path, { credentials: 'same-origin', ...init });
export const setTransport = (t: Transport): void => { transport = t; };

export class ApiFail extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) { super(message); this.name = 'ApiFail'; this.status = status; this.code = code; }
}

/** 로그인이 끊기면 부른다(세션 화면이 듣는다) */
let onUnauthorized = (): void => {};
export const whenUnauthorized = (f: () => void): void => { onUnauthorized = f; };

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  let r: Response;
  try {
    r = await transport(path, { ...init, headers: { 'X-Requested-With': 'risk-monitor', ...(init.body ? { 'Content-Type': 'application/json' } : {}) } });
  } catch (e) {
    if (init.signal?.aborted) throw e;
    throw new ApiFail(0, 'network', '서버에 닿지 않습니다. 인터넷 연결을 확인하고 다시 해 주세요.');
  }
  if (r.ok) return r;
  const body = await r.json().catch(() => null) as ErrorBody | null;
  const f = new ApiFail(r.status, body?.error?.code ?? 'http', body?.error?.message ?? `요청을 처리하지 못했습니다. (${r.status})`);
  if (r.status === 401 && f.code === 'unauthorized') onUnauthorized();
  throw f;
}

export const api = {
  get: async <T,>(path: string, signal?: AbortSignal): Promise<T> => (await request(path, { signal })).json() as Promise<T>,
  send: async <T,>(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> => (await request(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json() as Promise<T>,
  post: <T,>(path: string, body?: unknown): Promise<T> => api.send<T>('POST', path, body),
  put: <T,>(path: string, body?: unknown): Promise<T> => api.send<T>('PUT', path, body),
  del: <T,>(path: string, body?: unknown): Promise<T> => api.send<T>('DELETE', path, body),
  blob: async (path: string): Promise<Blob> => (await request(path)).blob(),

  /** 한 줄에 하나씩 오는 진행 상황을 받는다. {t:'error'}도 onEvent로 간다. signal로 멈추면 오류 없이 끝난다 */
  stream: async <E extends { t: string }>(path: string, body: unknown, onEvent: (e: E) => void, signal?: AbortSignal): Promise<void> => {
    const r = await request(path, { method: 'POST', body: JSON.stringify(body ?? {}), signal }).catch((e: unknown) => { if (signal?.aborted) return null; throw e; });
    const reader = r?.body?.getReader();
    if (!reader) return;
    // 데모에서는 요청을 끊어도 응답이 스스로 멈추지 않아 읽는 쪽에서 닫는다
    signal?.addEventListener('abort', () => { void reader.cancel().catch(() => {}); }, { once: true });
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read().catch((e: unknown) => { if (signal?.aborted) return { done: true, value: undefined }; throw e; });
      if (signal?.aborted) return;
      buf += done ? dec.decode() : dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const l of lines) if (l.trim()) onEvent(JSON.parse(l) as E);
      if (done) { if (buf.trim()) onEvent(JSON.parse(buf) as E); return; }
    }
  },
};

/** 값이 있는 것만 붙여 주소를 만든다 */
export function url(path: string, q: Record<string, string | number | boolean | null | undefined | string[]>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) { const s = Array.isArray(v) ? v.join(',') : v; if (s != null && s !== '' && s !== false) p.set(k, String(s)); }
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

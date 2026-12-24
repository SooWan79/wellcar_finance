// 주소 뒤 #으로 화면을 고른다. #alerts?severity=4, #alert-A-1234 (첫 '-' 뒤가 번호)
import { useSyncExternalStore } from 'react';

export interface Route { page: string; id: string | null; q: URLSearchParams; raw: string }
type Params = Record<string, string | number | null | undefined>;

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, '');
  const [head, query = ''] = raw.split('?');
  const dash = head.indexOf('-');
  const id = dash > 0 ? head.slice(dash + 1) : null;
  let safe = id;
  try { safe = id && decodeURIComponent(id); } catch { /* 깨진 주소는 그대로 둔다 */ }
  return { page: (dash > 0 ? head.slice(0, dash) : head) || 'board', id: safe, q: new URLSearchParams(query), raw };
}
export function href(page: string, params?: Params, id?: string): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v != null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return `#${page}${id != null ? `-${encodeURIComponent(id)}` : ''}${s ? `?${s}` : ''}`;
}

const subs = new Set<() => void>();
let current = parseHash(typeof location === 'undefined' ? '' : location.hash);
const sync = (): void => { if (location.hash.replace(/^#/, '') !== current.raw) { current = parseHash(location.hash); subs.forEach((f) => f()); } };
if (typeof window !== 'undefined') window.addEventListener('hashchange', sync);

export function goTo(to: string, o: { replace?: boolean } = {}): void {
  if (o.replace) history.replaceState(history.state, '', to); else location.hash = to;
  sync();
}
export const go = (page: string, params?: Params, id?: string): void => goTo(href(page, params, id));
/** 지금 화면의 조건만 바꾼다(뒤로 가기 기록을 늘리지 않는다) */
export function patchQuery(patch: Params): void {
  const next = Object.fromEntries(current.q) as Params;
  Object.assign(next, patch);
  goTo(href(current.page, next, current.id ?? undefined), { replace: true });
}
export const useRoute = (): Route => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => current);
export const currentRoute = (): Route => current;

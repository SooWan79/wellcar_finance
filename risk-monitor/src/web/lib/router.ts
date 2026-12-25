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

/** 기록을 바꿀 수 없는 틀 안에서도 화면은 돌아야 한다 */
const swap = (to: string, state: unknown = history.state): void => { try { history.replaceState(state, '', to); } catch { location.hash = to; } };

export function goTo(to: string, o: { replace?: boolean } = {}): void {
  if (o.replace) swap(to);
  else if (going) { next = () => goTo(to); return; }
  else if (!spare) location.hash = to;
  // 창에서 다른 화면으로 갈 때는 창이 쓰던 빈 칸을 그 화면으로 채운다. 창에서 조건을 바꿨으면 그것부터 앞 칸에 옮긴다
  else if (to.replace(/^#/, '') === current.raw) return;
  else if (location.hash !== base) { giveUp(() => goTo(to)); return; }
  else { spare = false; swap(to, null); settle(); }
  sync();
}
export const go = (page: string, params?: Params, id?: string): void => goTo(href(page, params, id));
/** 지금 화면의 조건만 바꾼다(뒤로 가기 기록을 늘리지 않는다) */
export function patchQuery(patch: Params): void {
  const next = Object.fromEntries(current.q) as Params;
  Object.assign(next, patch);
  goTo(href(current.page, next, current.id ?? undefined), { replace: true });
}

// ───────────── 창과 뒤로 가기 ─────────────
// 창이 열려 있는 동안 같은 주소로 빈 칸을 하나 더 쌓는다. 뒤로 가면 빈 칸만 사라지고, 그때 맨 위의 창을 닫기 단추와 같은 길로 닫는다.
// 단추로 닫으면 빈 칸을 거둔다. 창이 몇 겹이어도 빈 칸은 하나다.
const MARK = 'rmSpare';
const layers: (() => void)[] = [];
/** 지금 빈 칸에 있는지, 빈 칸을 쌓을 때의 주소 */
let spare = false;
let base = '';
/** 빈 칸을 거두러 가는 중인지, 거둔 다음 할 일 */
let going = false;
let next: (() => void) | null = null;
let late = 0;
let soon = 0;
const marked = (): boolean => { try { return !!(history.state as Record<string, unknown> | null)?.[MARK]; } catch { return false; } };
/** 돌아간 칸의 예전 자리로 화면이 튀지 않게 한다 */
const keepPlace = (v: ScrollRestoration): void => { try { history.scrollRestoration = v; } catch { /* 못 쓰는 틀 */ } };
/** 창이 열려 있는 동안 바뀐 조건을 앞 칸의 주소에도 적는다 */
const carry = (): void => { if (location.hash.replace(/^#/, '') !== current.raw) swap(`#${current.raw}`); };
/** 창을 닫자마자 다른 창을 열거나 화면을 옮기는 일이 잦아, 한 번에 일어난 일이 끝난 뒤에 맞춘다 */
function settle(): void {
  clearTimeout(soon);
  soon = window.setTimeout(() => {
    if (going) return;
    if (!layers.length) { if (spare) giveUp(); return; }
    if (spare) return;
    keepPlace('manual');
    try { history.pushState({ [MARK]: true }, ''); } catch { /* 기록을 못 쓰면 뒤로 가기는 예전처럼 화면을 떠난다 */ }
    spare = marked();
    base = location.hash;
  }, 0);
}
function giveUp(then?: () => void): void {
  going = true;
  next = then ?? null;
  // 기록이 움직이지 않는 틀에서 멈춰 있지 않게 한다
  late = window.setTimeout(landed, 800);
  try { history.back(); } catch { landed(); }
}
function landed(): void {
  clearTimeout(late);
  going = spare = false;
  carry();
  keepPlace('auto');
  const run = next;
  next = null;
  run?.();
  settle();
}
function popped(): void {
  if (going) return landed();
  const was = spare;
  spare = marked();
  if (was && !spare && location.hash === base) { carry(); layers.at(-1)?.(); }
  // 새로 고치거나 앞으로 가서 창 없는 빈 칸에 왔으면 settle이 거둔다
  if (was || spare) settle();
}
/** 창을 뒤로 가기로도 닫히게 한다. 돌려준 함수로 푼다 */
export function onBack(close: () => void): () => void {
  layers.push(close);
  settle();
  return () => { layers.splice(layers.indexOf(close), 1); settle(); };
}
/** 창 안에서 누른 링크도 빈 칸을 남기지 않게 goTo로 보낸다. data-here 안에서 같은 화면을 가리키는 링크는 기록을 늘리지 않고 주소만 바꾼다 */
function clicked(e: MouseEvent): void {
  const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href^="#"]') : null;
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const to = a.getAttribute('href')!;
  const here = !!a.closest('[data-here]') && parseHash(to).page === current.page;
  if (!here && !spare && !going) return;
  e.preventDefault();
  goTo(to, { replace: here });
}
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', popped);
  window.addEventListener('click', clicked);
  if (marked()) { spare = true; base = location.hash; settle(); }
}
export const useRoute = (): Route => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => current);
export const currentRoute = (): Route => current;

// 작은 전역 상태: 저장되는 값, 알림 띠, 자료 읽기와 새로 고침
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';
import { ApiFail, api } from './api.ts';

/** 화면을 옮겨도 이어지게 화면 밖에 둔 것을 비우는 일. 가상 자료를 되돌린 뒤에 남으면 지워진 알림이나 대화를 가리킨다 */
const clears: (() => void)[] = [];
export const onStartOver = (clear: () => void): void => { clears.push(clear); };

export interface Store<T> { get(): T; set(v: T): void; use(): T }
/** keep은 처음부터 다시 시작해도 남길 값 */
export function store<T>(initial: T, keep = false): Store<T> {
  let value = initial;
  const subs = new Set<() => void>();
  const get = () => value;
  const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
  const set = (v: T) => { if (!Object.is(v, value)) { value = v; subs.forEach((f) => f()); } };
  if (!keep) onStartOver(() => set(initial));
  return { get, set, use: () => useSyncExternalStore(sub, get) };
}

/** 브라우저에 남겨 두는 값. 저장소를 못 쓰는 곳에서도 화면은 돌아야 한다 */
export function saved(key: string, fallback: string): Store<string> {
  let first = fallback;
  try { first = localStorage.getItem(`rm:${key}`) ?? fallback; } catch { /* 저장소 없음 */ }
  const s = store(first, true);
  return { ...s, set: (v) => { s.set(v); try { localStorage.setItem(`rm:${key}`, v); } catch { /* 저장소 없음 */ } } };
}

/** 지금 보고 있는 법인. 'ALL'이면 볼 수 있는 전체 */
export const scopeStore = saved('scope', 'ALL');
export const themeStore = saved('theme', 'auto');

// ───────────── 알림 띠 ─────────────
export interface Toast { id: number; text: string; tone: 'ok' | 'bad' | 'info'; action?: { label: string; run: () => void } }
export const toasts = store<Toast[]>([]);
let seq = 0;
export function toast(text: string, tone: Toast['tone'] = 'ok', action?: Toast['action']): void {
  const id = ++seq;
  toasts.set([...toasts.get().slice(-2), { id, text, tone, action }]);
  setTimeout(() => closeToast(id), action || tone === 'bad' ? 9000 : 4500);
}
export const closeToast = (id: number): void => toasts.set(toasts.get().filter((t) => t.id !== id));
export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

// ───────────── 자료 읽기 ─────────────
export interface Query<T> {
  data: T | undefined;
  error: ApiFail | null;
  /** 새 자료를 받는 중. data가 있으면 그대로 두고 흐리게 보인다 */
  loading: boolean;
  reload(): void;
  /** 서버가 돌려준 새 값으로 바로 바꾼다 */
  set(v: T): void;
}
const cache = new Map<string, unknown>();
const version = store(0, true);
/** 자료가 바뀌었으니 열려 있는 화면이 모두 다시 읽게 한다 */
export const refreshAll = (): void => { cache.clear(); version.set(version.get() + 1); };

/** 몇 번째 시작인지. 바뀌면 틀이 화면을 새로 그려 펼친 판과 고른 줄도 처음으로 돌아간다 */
export const rounds = store(0, true);
/** 자료를 처음 상태로 되돌렸거나 로그아웃했을 때 앞에서 하던 것을 모두 비운다. 밝기와 보던 법인은 남긴다 */
export const startOver = (): void => { clears.forEach((f) => f()); refreshAll(); rounds.set(rounds.get() + 1); };
let owner: string | null = null;
/** 지금 쓰는 사람을 알린다. 앞 사람과 다르면 적던 글과 고른 줄을 모두 비운다. 로그인이 풀렸다가 같은 사람이 다시 들어오면 그대로 둔다 */
export function ownedBy(id: string): void {
  if (owner && owner !== id) startOver();
  owner = id;
}

/** path가 null이면 읽지 않는다. 주소가 바뀌면 앞 자료를 흐리게 두고 새로 읽는다 */
export function useApi<T>(path: string | null): Query<T> {
  const v = version.use();
  const [n, setN] = useState(0);
  // of는 data가 어느 주소의 것인지. 새 조건으로 읽다가 실패하면 앞 조건의 자료를 그 조건의 것처럼 두지 않는다
  const [st, setSt] = useState<{ of: string | null; data: T | undefined; error: ApiFail | null; loading: boolean }>(() => ({ of: path, data: path ? cache.get(path) as T | undefined : undefined, error: null, loading: !!path }));
  const alive = useRef(0);
  useEffect(() => {
    if (!path) { setSt({ of: path, data: undefined, error: null, loading: false }); return; }
    const my = ++alive.current;
    const ac = new AbortController();
    setSt((s) => (cache.has(path) ? { of: path, data: cache.get(path) as T, error: null, loading: true } : { ...s, error: null, loading: true }));
    api.get<T>(path, ac.signal).then(
      (data) => { if (my === alive.current) { if (cache.size > 80) cache.clear(); cache.set(path, data); setSt({ of: path, data, error: null, loading: false }); } },
      (e) => { if (my === alive.current && !ac.signal.aborted) setSt((s) => ({ of: path, data: s.of === path ? s.data : undefined, error: e instanceof ApiFail ? e : new ApiFail(0, 'x', messageOf(e)), loading: false })); },
    );
    return () => ac.abort();
  }, [path, v, n]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  const set = useCallback((data: T) => { alive.current += 1; if (path) cache.set(path, data); setSt({ of: path, data, error: null, loading: false }); }, [path]);
  return { data: st.data, error: st.error, loading: st.loading, reload, set };
}

/** 버튼으로 하는 일. 도는 동안 두 번 눌리지 않고, 실패하면 이유를 알림 띠로 보인다 */
export function useAction<A extends unknown[]>(run: (...a: A) => Promise<unknown>): [(...a: A) => Promise<boolean>, boolean] {
  const [busy, setBusy] = useState(false);
  const ref = useRef(run);
  ref.current = run;
  const lock = useRef(false);
  const call = useCallback(async (...a: A) => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    try { await ref.current(...a); return true; } catch (e) { toast(messageOf(e), 'bad'); return false; } finally { lock.current = false; setBusy(false); }
  }, []);
  return [call, busy];
}

/** 화면 폭 조건. CSS의 760px·1080px와 같은 기준을 쓴다 */
export function useMedia(query: string): boolean {
  return useSyncExternalStore((f) => { const m = matchMedia(query); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, () => matchMedia(query).matches);
}
export const usePhone = (): boolean => useMedia('(max-width: 760px)');

/** 옆으로 더 있으면 그쪽 끝을 흐리게 표시한다(ui.css의 data-more). 표가 잘린 줄 모르고 지나치지 않게 한다 */
export function useEdges<T extends HTMLElement>(ref: RefObject<T | null>, on: unknown = true): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      // 밀리지 않는 상자(휴대폰의 카드 목록)는 넘쳐도 잘리지 않는다
      const rest = getComputedStyle(el).overflowX === 'visible' ? 0 : el.scrollWidth - el.clientWidth;
      const more = rest < 3 ? '' : `${el.scrollLeft > 2 ? 'l' : ''}${el.scrollLeft < rest - 2 ? 'r' : ''}`;
      if (more) el.dataset.more = more; else delete el.dataset.more;
    };
    read();
    const o = new ResizeObserver(read);
    o.observe(el);
    if (el.firstElementChild) o.observe(el.firstElementChild);
    el.addEventListener('scroll', read, { passive: true });
    return () => { o.disconnect(); el.removeEventListener('scroll', read); };
  }, [ref, on]);
}

/** 입력이 멈춘 뒤의 값 */
export function useSettled<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

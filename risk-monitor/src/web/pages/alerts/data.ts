// 알림 목록의 조건, 전체 자료 받기, 상세에서 앞뒤로 넘길 순서
import { useEffect, useRef, useState } from 'react';
import type { AlertItem, AlertList } from '../../../core/api/contract.ts';
import { api, url } from '../../lib/api.ts';
import { usePage } from '../../lib/pages.ts';
import { patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { store, useSettled } from '../../lib/store.ts';

export const SIZE = 30;
/** 한 요청에 받을 수 있는 건수의 끝 */
const CHUNK = 200;

export type Key = 'status' | 'severity' | 'process' | 'source' | 'entity' | 'indicator' | 'assignee' | 'party' | 'related' | 'q' | 'from' | 'to';
/** 여러 개를 고를 수 있는 조건 */
export type ListKey = 'severity' | 'source' | 'process' | 'entity' | 'indicator';
const KEYS: Key[] = ['status', 'severity', 'process', 'source', 'entity', 'indicator', 'assignee', 'party', 'related', 'q', 'from', 'to'];
/** 처리 상태 말고 고른 조건이 있는지 */
export const isNarrowed = (c: Conditions): boolean => KEYS.some((k) => k !== 'status' && c.get(k));
export type Params = Record<string, string | null>;

export interface Conditions {
  get(k: Key): string | null;
  list(k: ListKey): string[];
  /** 주소에 없으면 '진행 중'이다. 'all'은 종결까지 모두 */
  status: string;
  sort: string;
  page: number;
  /** API에 보낼 조건(쪽과 쪽 크기는 뺀 것) */
  params: Params;
}
export function useConditions(): Conditions {
  const { q } = useRoute();
  const { scope } = useSession();
  const page = usePage();
  const get = (k: Key) => q.get(k) || null;
  const status = get('status') ?? 'open';
  const sort = ['recent', 'amount'].includes(q.get('sort') ?? '') ? q.get('sort')! : 'priority';
  const params: Params = { scope, ...Object.fromEntries(KEYS.map((k) => [k, get(k)])), status: status === 'all' ? null : status, sort };
  return { get, list: (k) => (get(k) ?? '').split(',').filter(Boolean), status, sort, page, params };
}
/** 조건을 바꾸고 첫 쪽으로 돌아간다 */
export const narrow = (p: Partial<Record<Key | 'sort', string | null>>): void => patchQuery({ ...p, page: null });
export const clearAll = (): void => narrow(Object.fromEntries(KEYS.filter((k) => k !== 'status').map((k) => [k, null])));

/** 찾기 칸. 입력이 멈추면 주소에 넣고, 밖에서 조건을 지우면 칸도 비운다 */
export function useSearch(): [string, (v: string) => void] {
  const inUrl = useRoute().q.get('q') ?? '';
  const [text, setText] = useState(inUrl);
  const settled = useSettled(text, 350);
  const mine = useRef(inUrl);
  useEffect(() => { const v = settled.trim(); if (v !== mine.current) { mine.current = v; narrow({ q: v || null }); } }, [settled]);
  useEffect(() => { if (inUrl !== mine.current) { mine.current = inUrl; setText(inUrl); } }, [inUrl]);
  return [text, setText];
}

/** 조건에 맞는 건을 나눠 받아 하나로 잇는다 */
export async function fetchAll(params: Params, most = 5000): Promise<{ rows: AlertItem[]; total: number }> {
  const seen = new Map<string, AlertItem>();
  for (let page = 1; ; page += 1) {
    const r = await api.get<AlertList>(url('/api/alerts', { ...params, page, size: CHUNK }));
    for (const a of r.rows) seen.set(a.alert_id, a);
    if (r.rows.length < CHUNK || seen.size >= most) return { rows: [...seen.values()].slice(0, most), total: r.total };
  }
}

// ───────────── 목록에서 상세로 이어지는 순서 ─────────────

export interface Trail { hash: string; ids: string[]; /** 목록이나 앞뒤 버튼으로 열어 본 건. 다른 화면에서 온 건에는 앞뒤 버튼을 보이지 않는다 */ entered: Set<string>; last: string | null }
export const trail = store<Trail | null>(null);
export function enter(id: string): void {
  const t = trail.get();
  if (t) trail.set({ ...t, entered: new Set(t.entered).add(id), last: id });
}

/** 지금 조건의 모든 건. 첫 문장의 기한 지난 수, 모두 고르기, 앞뒤로 넘기기에 쓴다. 너무 많으면 null로 둔다 */
export function useWhole(list: AlertList | undefined, params: Params, hash: string): AlertItem[] | null {
  const key = JSON.stringify(params);
  const [whole, setWhole] = useState<{ key: string; rows: AlertItem[] } | null>(null);
  const now = useRef({ key, params, hash });
  now.current = { key, params, hash };
  useEffect(() => {
    if (!list) return;
    const at = now.current;
    const mark = (rows: AlertItem[]) => {
      const t = trail.get();
      const same = t?.hash === now.current.hash;
      trail.set({ hash: now.current.hash, ids: rows.map((a) => a.alert_id), entered: same ? t.entered : new Set(), last: t?.last ?? null });
    };
    const put = (rows: AlertItem[]) => { if (now.current.key === at.key) { setWhole({ key: at.key, rows }); mark(rows); } };
    if (list.total <= list.rows.length) { put(list.rows); return; }
    mark(list.rows); // 나머지를 받는 사이에 눌러도 이 쪽 안에서는 넘길 수 있게
    if (list.total <= CHUNK * 5) fetchAll(at.params).then((r) => put(r.rows), () => { /* 없어도 목록은 쓸 수 있다 */ });
    else setWhole(null);
  }, [list]);
  return whole?.key === key ? whole.rows : null;
}

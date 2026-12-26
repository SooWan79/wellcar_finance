// 서버가 쪽으로 나눠 주는 목록. 몇 쪽인지는 주소(page)에 있다
import { useEffect, useRef } from 'react';
import { patchQuery, useRoute } from './router.ts';
import type { Query } from './store.ts';

export const usePage = (): number => Math.max(1, Number(useRoute().q.get('page')) || 1);
export const toPage = (page: number): void => patchQuery({ page: page > 1 ? page : null });

/** 보던 쪽이 건수가 줄어 없어졌으면 옮겨 갈 쪽. 그대로면 null */
export function movedPage({ page, size, total }: { page: number; size: number; total: number }): number | null {
  const last = Math.max(1, Math.ceil(total / size));
  return page > last ? last : null;
}
/** 처리하거나 법인을 바꿔 보던 쪽이 없어지면 남은 것의 마지막 쪽으로 옮긴다. 옮기는 동안은 앞에서 보던 것을 흐리게 두어, 남은 것이 있는데 비었다고 하지 않는다 */
export function useInPage<T extends { page: number; size: number; total: number }>(q: Query<T>): Query<T> {
  const to = q.data ? movedPage(q.data) : null;
  const seen = useRef<T | undefined>(undefined);
  if (to == null) seen.current = q.data;
  useEffect(() => { if (to != null) toPage(to); }, [to]);
  return to == null ? q : { ...q, data: seen.current, loading: true };
}

// 로그인한 사용자와 볼 수 있는 법인
import { createContext, useContext, useMemo } from 'react';
import type { ReactNode } from 'react';
import type { EntityNode, Session } from '../../core/api/contract.ts';
import { can } from '../../core/auth/permissions.ts';
import type { Action } from '../../core/auth/permissions.ts';
import { patchQuery } from './router.ts';
import { scopeStore, useApi } from './store.ts';
import type { Query } from './store.ts';
import { url } from './api.ts';

export interface SessionValue {
  session: Session;
  reload(): void;
  replace(s: Session): void;
  can(a: Action): boolean;
  entity(code: string | null | undefined): EntityNode | undefined;
  /** 짧은 법인 이름. 모르면 코드 그대로 */
  nameOf(code: string | null | undefined): string;
  scope: string;
  setScope(code: string): void;
  /** 그룹의 모든 법인을 볼 수 있는 사람인지 */
  whole: boolean;
  /** 볼 수 있는 법인 모두를 부르는 말. '누리벨그룹 전체' 또는 '담당 법인 전체' */
  allLabel: string;
  /** 지금 고른 범위. allLabel 또는 법인 이름 */
  scopeLabel: string;
  /** 지금 고른 범위에서 진행 중인 알림 수. 알림 화면의 '진행 중'과 같다 */
  openAlerts: number;
}
const Ctx = createContext<SessionValue | null>(null);
export function useSession(): SessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('SessionProvider 안에서만 쓸 수 있습니다.');
  return v;
}

export function SessionProvider({ q, children }: { q: Query<Session> & { data: Session }; children: ReactNode }) {
  const wanted = scopeStore.use();
  const value = useMemo<SessionValue>(() => {
    const s = q.data;
    const byCode = new Map(s.entities.map((e) => [e.entity_code, e]));
    // 볼 수 있는 법인이 하나뿐이면 늘 그 법인이다. 저장해 둔 법인을 더는 볼 수 없으면 전체로 돌린다
    const scope = s.entities.length === 1 ? s.entities[0].entity_code : byCode.has(wanted) ? wanted : 'ALL';
    const whole = s.user?.role === 'admin' || !!s.user?.scope.includes('*');
    const allLabel = whole ? `${s.groupName} 전체` : '담당 법인 전체';
    return {
      session: s, reload: q.reload, replace: q.set,
      can: (a) => can(s.user?.role, a),
      entity: (c) => (c ? byCode.get(c) : undefined),
      nameOf: (c) => (c ? byCode.get(c)?.short_name ?? c : '-'),
      // 다른 법인의 목록은 첫 쪽부터 보고, 한 알림에 딸린 조건(related)은 푼다
      scope, setScope: (code) => { scopeStore.set(code); patchQuery({ page: null, related: null }); },
      whole, allLabel, scopeLabel: scope === 'ALL' ? allLabel : byCode.get(scope)?.entity_name ?? scope,
      openAlerts: s.entities.filter((e) => scope === 'ALL' || e.path.includes(scope)).reduce((n, e) => n + (s.openAlerts[e.entity_code] ?? 0), 0),
    };
  }, [q.data, q.reload, q.set, wanted]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** 지금 고른 법인을 붙여 읽는다 */
export function useScoped<T>(path: string | null, params: Parameters<typeof url>[1] = {}): Query<T> {
  const { scope } = useSession();
  return useApi<T>(path && url(path, { scope, ...params }));
}

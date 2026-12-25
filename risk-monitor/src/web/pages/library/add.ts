// 고른 리스크를 회사 Pool에 담는다
import type { PoolView } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { useSession } from '../../lib/session.tsx';
import { useAction } from '../../lib/store.ts';
import { tellChange } from '../pool/shared.tsx';

/** 담을 수 있는 회사. 운영을 멈춘 법인은 뺀다 */
export function useTargets(): { value: string; label: string }[] {
  const { session } = useSession();
  return session.entities.filter((e) => e.status !== '중단').map((e) => ({ value: e.entity_code, label: e.entity_name }));
}
export function useAdd(): [(code: string, ids: string[]) => Promise<boolean>, boolean] {
  const { nameOf } = useSession();
  return useAction(async (code: string, ids: string[]) => {
    const view = await api.post<PoolView>(`/api/pool/${encodeURIComponent(code)}/add`, { riskIds: ids, source: '직접' });
    const n = (view.change?.added ?? 0) + (view.change?.updated ?? 0);
    tellChange(view, `${nameOf(code)} Pool에 리스크 ${int(n)}개를 담았습니다`);
  });
}

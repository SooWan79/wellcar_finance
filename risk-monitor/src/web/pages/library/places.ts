// 리스크마다 어느 회사 Pool에 들어 있는지. 한 번에 주는 API가 없어 회사별 Pool을 모아 만든다.
import { useEffect, useState } from 'react';
import type { PoolSummary, PoolView } from '../../../core/api/contract.ts';
import { api } from '../../lib/api.ts';
import { useApi } from '../../lib/store.ts';

export type Places = Map<string, { on: string[]; off: string[] }>;
let kept: { key: string; places: Places } | null = null;

export function usePlaces(): { places: Places | undefined; failed: boolean } {
  const sum = useApi<PoolSummary[]>('/api/pool');
  const [st, setSt] = useState<{ places: Places | undefined; failed: boolean }>({ places: undefined, failed: false });
  useEffect(() => {
    if (sum.error) setSt((s) => ({ ...s, failed: true }));
    if (!sum.data || sum.loading) return;
    let alive = true;
    // 담거나 뺀 때가 그대로면 앞에서 모은 것을 쓴다
    const key = JSON.stringify(sum.data.map((s) => [s.entity_code, s.total, s.updated_at]));
    if (kept?.key === key) { setSt({ places: kept.places, failed: false }); return; }
    const used = sum.data.filter((s) => s.total || s.updated_at);
    Promise.all(used.map((s) => api.get<PoolView>(`/api/pool/${encodeURIComponent(s.entity_code)}`))).then((views) => {
      const places: Places = new Map();
      for (const v of views) for (const x of v.items) {
        const at = places.get(x.risk.id) ?? { on: [], off: [] };
        (x.status === '적용' ? at.on : at.off).push(v.entity.entity_code);
        places.set(x.risk.id, at);
      }
      kept = { key, places };
      if (alive) setSt({ places, failed: false });
    }, () => { if (alive) setSt((s) => ({ ...s, failed: true })); });
    return () => { alive = false; };
  }, [sum.data, sum.loading, sum.error]);
  return st;
}

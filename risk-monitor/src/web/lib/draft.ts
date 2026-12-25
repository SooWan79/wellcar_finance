// 적던 것을 화면 밖에 둔다. 다른 화면에 다녀와도 이어서 쓰고, 새로 고치면 사라진다.
import { useCallback, useEffect, useState } from 'react';
import { goTo } from './router.ts';
import { useSession } from './session.tsx';
import { toast } from './store.ts';

const kept = new Map<string, unknown>();
export interface Draft<T> {
  value: T;
  put(v: T): void;
  clear(): void;
  /** 저장하지 않은 것이 있는지 */
  dirty: boolean;
  /** 전에 적다 만 것을 이어서 보이는 중인지. 저장하지 않았다고 알릴 때 쓴다 */
  back: boolean;
}
/** left를 넣으면 적던 채로 화면을 떠날 때 남아 있다고 알린다. first와 같아지면 남기지 않는다 */
export function useDraft<T>(key: string, first: T, left?: string): Draft<T> {
  const id = `${useSession().session.user?.id} ${key}`;
  const [value, set] = useState<T>(() => (kept.get(id) as T | undefined) ?? first);
  const [back, setBack] = useState(() => kept.has(id));
  const put = (v: T) => { if (JSON.stringify(v) === JSON.stringify(first)) kept.delete(id); else kept.set(id, v); set(v); };
  const clear = () => { kept.delete(id); set(first); setBack(false); };
  const leave = useCallback((at: string) => { if (left && kept.has(id) && location.hash !== at) toast(left, 'info', { label: '돌아가기', run: () => goTo(at) }); }, [id, left]);
  useEffect(() => { const at = location.hash; return () => leave(at); }, [leave]);
  return { value, put, clear, dirty: kept.has(id), back: back && kept.has(id) };
}

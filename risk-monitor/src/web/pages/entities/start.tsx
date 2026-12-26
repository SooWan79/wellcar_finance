// 준비 중인 법인의 다음 할 일과 운영 시작 단추. 여러 화면이 함께 쓴다.
import type { EntityRow } from '../../../core/api/contract.ts';
import { josa } from '../../../core/format.ts';
import type { Entity } from '../../../core/types.ts';
import { api } from '../../lib/api.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, toast, useAction, useApi } from '../../lib/store.ts';
import { Btn, ask } from '../../ui/index.ts';
import type { BtnProps } from '../../ui/index.ts';
import { offerRun } from '../../views/run.tsx';
import { nextOf } from './data.ts';
import type { Next } from './data.ts';

/** 이 가운데 준비 중인 법인의 지금 상태. 읽는 동안에는 비어 있다 */
export function useWaiting(codes: string[]): EntityRow[] {
  const { entity } = useSession();
  const waiting = codes.filter((c) => entity(c)?.status === '준비');
  const all = useApi<EntityRow[]>(waiting.length ? '/api/entities?scope=ALL' : null).data;
  return all?.filter((e) => waiting.includes(e.entity_code)) ?? [];
}
export function useNext(code: string): Next | undefined {
  const { can } = useSession();
  const [e] = useWaiting([code]);
  return e && nextOf(e, can);
}

/** 준비 중인 법인은 이 단추를 눌러야 점검을 시작한다. left는 아직 끝나지 않은 준비의 이름. 있으면 무엇이 빠졌는지 묻고 시작한다 */
export function StartButton({ e, left = [], kind = 'primary', size }: { e: Pick<Entity, 'entity_code' | 'short_name'>; left?: string[]; kind?: BtnProps['kind']; size?: BtnProps['size'] }) {
  const { can } = useSession();
  const [start, busy] = useAction(async () => {
    if (left.length && !(await ask({ title: '이대로 운영을 시작할까요?', text: `${josa(left.join(', '), '이', '가')} 아직 끝나지 않았습니다. 시작하면 지금 들어온 자료와 담은 리스크만으로 점검합니다.`, ok: '운영 시작' }))) return;
    await api.put(`/api/entities/${e.entity_code}`, { status: '운영' });
    refreshAll();
    const done = `${e.short_name}의 운영을 시작했습니다`;
    if (can('run') && !left.length) offerRun([e.entity_code], done, '지금 점검하면 들어온 자료에서 확인할 거래를 바로 볼 수 있습니다. 나중에 해도 날마다 정한 시각에 점검합니다.');
    else toast(`${done}. 날마다 정한 시각에 점검합니다.`);
  });
  return can('entity.edit') ? <Btn kind={kind} size={size} busy={busy} onClick={() => void start()}>운영 시작</Btn> : null;
}

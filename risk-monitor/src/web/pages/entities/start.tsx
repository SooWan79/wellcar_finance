// 운영 시작. 준비 중인 법인은 이 단추를 눌러야 점검을 시작하므로 법인, Pool, 상황판에서 함께 쓴다.
import { josa } from '../../../core/format.ts';
import type { Entity } from '../../../core/types.ts';
import { api } from '../../lib/api.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, toast, useAction } from '../../lib/store.ts';
import { Btn, ask } from '../../ui/index.ts';
import type { BtnProps } from '../../ui/index.ts';

/** left는 아직 끝나지 않은 준비의 이름. 있으면 무엇이 빠졌는지 묻고 시작한다 */
export function StartButton({ e, left = [], kind = 'primary', size }: { e: Pick<Entity, 'entity_code' | 'short_name'>; left?: string[]; kind?: BtnProps['kind']; size?: BtnProps['size'] }) {
  const { can } = useSession();
  const [start, busy] = useAction(async () => {
    if (left.length && !(await ask({ title: '이대로 운영을 시작할까요?', text: `${josa(left.join(', '), '이', '가')} 아직 끝나지 않았습니다. 시작하면 지금 들어온 자료와 담은 리스크만으로 점검합니다.`, ok: '운영 시작' }))) return;
    await api.put(`/api/entities/${e.entity_code}`, { status: '운영' });
    refreshAll();
    toast(`${e.short_name}의 운영을 시작했습니다. ${can('run') ? "'지금 점검'을 누르면 바로 점검하고, 누르지 않아도 " : ''}날마다 정한 시각에 점검합니다.`);
  });
  return can('entity.edit') ? <Btn kind={kind} size={size} busy={busy} onClick={() => void start()}>운영 시작</Btn> : null;
}

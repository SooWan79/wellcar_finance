// 고치는 중인 대시보드와 만드는 중인 대시보드. 다른 화면에 다녀와도 남아 있게 화면 밖에 둔다.
import type { Board, SqlResult, Widget } from '../../../core/api/contract.ts';
import { api } from '../../lib/api.ts';
import { currentRoute, go } from '../../lib/router.ts';
import { refreshAll, store, toast } from '../../lib/store.ts';
import { runner } from '../agent/job.ts';

export const MAX_WIDGETS = 12;
export const MAX_NAME = 60;
export type Data = Record<string, SqlResult | { error: string }>;

export interface Draft { id: string; user: string; name: string; shared: boolean; widgets: Widget[] }
export const draftStore = store<Draft | null>(null);
/** 아직 저장하지 않은 위젯의 번호. 저장할 때는 비워 보내 서버가 새로 붙이게 한다 */
export const NEW = 'new-';
let seq = 0;
export const newId = (): string => `${NEW}${++seq}`;

export const buildText = store('');
export const buildJob = runner<Board>('/api/boards/build', {
  result: (e) => (e.t === 'board' ? e.board : null),
  finish: (b) => {
    buildText.set('');
    refreshAll();
    if (currentRoute().page === 'boards' && !currentRoute().id) go('boards', { made: 1 }, b.id);
    else toast('대시보드를 만들었습니다.', 'ok', { label: '대시보드 보기', run: () => go('boards', { made: 1 }, b.id) });
  },
  discard: async (b) => { await api.del(`/api/boards/${b.id}`); refreshAll(); },
  cut: '만드는 도중에 끊겼습니다. 다시 만들어 주세요.',
});

// 고치는 중인 대시보드와 만드는 중인 대시보드. 다른 화면에 다녀와도 남아 있게 화면 밖에 둔다.
import type { Board, SqlResult, Widget } from '../../../core/api/contract.ts';
import { api } from '../../lib/api.ts';
import { currentRoute, go } from '../../lib/router.ts';
import { refreshAll, store, toast } from '../../lib/store.ts';
import { runner } from '../agent/job.ts';

export const MAX_WIDGETS = 12;
export const MAX_NAME = 60;
export type Data = Record<string, SqlResult | { error: string }>;

/** 아직 저장하지 않은 위젯의 번호. 저장할 때는 비워 보내 서버가 새로 붙이게 한다 */
export const NEW = 'new-';
let seq = 0;
export const newId = (): string => `${NEW}${++seq}`;

/** seen은 마지막으로 고칠 때 저장돼 있던 위젯의 번호 */
export interface Draft extends Pick<Board, 'name' | 'shared' | 'widgets'> { seen: string[] }
/** 하나를 고치다 다른 것을 고쳐도 남게 대시보드의 번호마다 따로 둔다 */
export const draftStore = store<Record<string, Draft>>({});
/** null을 넣으면 버린다 */
export function putDraft(id: string, d: Draft | null): void {
  const { [id]: _, ...rest } = draftStore.get();
  draftStore.set(d ? { ...rest, [id]: d } : rest);
}
/** 고칠 내용. 고치다 만 것이 있으면 이어서 쓰되, 그사이 질문하기에서 담은 위젯은 뒤에 붙이고 뺀 위젯은 뺀다. 그러지 않으면 저장할 때 사라지거나 되살아난다 */
export function draftOf(b: Board, kept: Draft | undefined): Draft {
  const seen = b.widgets.map((w) => w.id);
  if (!kept) return { name: b.name, shared: b.shared, widgets: b.widgets, seen };
  return { ...kept, seen, widgets: [...kept.widgets.filter((w) => w.id.startsWith(NEW) || seen.includes(w.id)), ...b.widgets.filter((w) => !kept.seen.includes(w.id))] };
}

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

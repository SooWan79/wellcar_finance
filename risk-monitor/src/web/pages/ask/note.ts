// 열어 둔 노트 하나와 지금 받고 있는 답. 다른 화면에 다녀와도 이어지도록 화면 밖에 둔다.
import type { AskEvent, AskTurn, SqlResult } from '../../../core/api/contract.ts';
import { ApiFail, api } from '../../lib/api.ts';
import { currentRoute, go, patchQuery } from '../../lib/router.ts';
import { messageOf, store, toast } from '../../lib/store.ts';

export const MAX_QUESTION = 500;

export interface Entry {
  key: string;
  question: string;
  state: 'running' | 'done' | 'stopped' | 'error';
  /** 지금 하는 일 */
  status: string;
  text: string;
  data: SqlResult | null;
  /** 끝난 답. 받는 중이거나 끝나지 못했으면 null */
  turn: AskTurn | null;
  error: string | null;
  /** SQL을 고쳐 다시 조회한 결과 */
  edited: SqlResult | null;
}
/** id가 null이면 첫 답이 아직 저장되지 않은 새 노트 */
export interface Note { user: string; id: string | null; title: string; entries: Entry[]; /** 방금 물은 것 */ asked: string | null }
export interface Who { user: string; scope: string }

export const noteStore = store<Note | null>(null);
/** 적던 질문. 데이터 사전에서 고른 이름도 여기에 들어간다 */
export const draftStore = store('');

let ac: AbortController | null = null;
let seq = 0;
const blank = (question: string): Entry => ({ key: `new-${++seq}`, question, state: 'running', status: '질문을 보내고 있습니다', text: '', data: null, turn: null, error: null, edited: null });
export const patchEntry = (key: string, p: Partial<Entry>): void => {
  const n = noteStore.get();
  if (n) noteStore.set({ ...n, entries: n.entries.map((e) => (e.key === key ? { ...e, ...p } : e)) });
};
const running = (): Entry | undefined => noteStore.get()?.entries.find((e) => e.state === 'running');

export function openNote(user: string, id: string, title: string, turns: AskTurn[]): void {
  ac?.abort();
  noteStore.set({ user, id, title, asked: null, entries: turns.map((t) => ({ ...blank(t.question), state: 'done', status: '', text: t.answer, data: t.data, turn: t })) });
}
export function closeNote(): void { ac?.abort(); noteStore.set(null); }
export function stop(): void {
  const e = running();
  ac?.abort();
  if (e) patchEntry(e.key, { state: 'stopped' });
}

export async function askNow(question: string, who: Who, fresh = false): Promise<void> {
  const text = question.trim();
  const now = noteStore.get();
  const keep = !fresh && now?.user === who.user ? now : null;
  if (!text || (keep && running())) return;
  ac?.abort();
  const my = ac = new AbortController();
  const e = blank(text);
  noteStore.set({ user: who.user, id: keep?.id ?? null, title: keep?.title ?? text, entries: [...keep?.entries ?? [], e], asked: e.key });
  const fail = (message: string, gone = false): void => {
    if (my.signal.aborted) return;
    patchEntry(e.key, { state: 'error', error: message });
    // 지워진 대화에 이어 물었으면 다음 물음은 새 노트로 시작하게 한다
    const n = noteStore.get();
    if (gone && n) noteStore.set({ ...n, id: null });
  };
  let answer = '';
  let over = false;
  try {
    await api.stream<AskEvent>('/api/ask', { question: text, threadId: keep?.id ?? undefined, scope: who.scope }, (ev) => {
      if (my.signal.aborted) return;
      if (ev.t === 'status') patchEntry(e.key, { status: ev.text });
      else if (ev.t === 'data') patchEntry(e.key, { data: ev.data, status: '답을 쓰고 있습니다' });
      else if (ev.t === 'text') { answer += ev.delta; patchEntry(e.key, { text: answer }); }
      else if (ev.t === 'error') { over = true; fail(ev.message); }
      else if (ev.t === 'done') { over = true; finish(e.key, ev.threadId, ev.turn); }
    }, my.signal);
    if (!over) fail('답을 받는 도중에 끊겼습니다. 다시 물어봐 주세요.');
  } catch (x) { fail(messageOf(x), x instanceof ApiFail && x.status === 404); }
}

function finish(key: string, id: string, turn: AskTurn): void {
  const n = noteStore.get();
  if (!n) return;
  noteStore.set({ ...n, id, entries: n.entries.map((e) => (e.key === key ? { ...e, state: 'done', text: turn.answer, data: turn.data, turn } : e)) });
  // 새 노트면 주소에 번호를 붙인다. 이어 묻고서 다른 곳을 보고 있으면 데려가지 않고 알린다
  const at = currentRoute();
  const t = at.q.get('t');
  if (at.page === 'ask' && (t === id || (!t && !n.id))) patchQuery({ t: id });
  else toast('질문에 답했습니다.', 'ok', { label: '답 보기', run: () => go('ask', { t: id }) });
}
/** 끝나지 못한 물음을 지우고 같은 말로 다시 묻는다 */
export function askAgain(e: Entry, who: Who): void {
  const n = noteStore.get();
  if (n) noteStore.set({ ...n, entries: n.entries.filter((x) => x.key !== e.key) });
  void askNow(e.question, who);
}

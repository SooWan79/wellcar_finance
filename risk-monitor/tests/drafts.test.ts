// 화면에서 적던 것: 무엇을 남기고 언제 비우는지
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Board, Widget } from '../src/core/api/contract.ts';
import { ownedBy, rounds, toasts } from '../src/web/lib/store.ts';
import { draftStore as question } from '../src/web/pages/ask/note.ts';
import { draftOf, draftStore, newId, putDraft } from '../src/web/pages/boards/store.ts';

const w = (id: string, title = id): Widget => ({ id, title, sql: 'SELECT 1 AS n', chart: { type: 'number' }, size: 's' });
const board = (id: string, ...ids: string[]): Board => ({ id, name: `${id} 대시보드`, owner: '서민영', mine: true, shared: false, widgets: ids.map((x) => w(x)), updated_at: '2026-12-24T09:00:00' });
const ids = (b: Board): string[] => draftOf(b, draftStore.get()[b.id]).widgets.map((x) => x.id);

test('대시보드 하나를 고치다 다른 것을 고쳐도 앞에서 고치던 것이 남고, 버리면 그것만 버린다', () => {
  const [a, b] = [board('가', 'w1'), board('나', 'w2')];
  putDraft(a.id, { ...draftOf(a, undefined), name: '가를 고친 이름' });
  putDraft(b.id, { ...draftOf(b, undefined), name: '나를 고친 이름', shared: true });
  const name = (x: Board) => draftOf(x, draftStore.get()[x.id]).name;
  assert.deepEqual([name(a), name(b)], ['가를 고친 이름', '나를 고친 이름']);
  putDraft(b.id, null);
  assert.deepEqual([name(a), name(b)], ['가를 고친 이름', '나 대시보드']);
  putDraft(a.id, null);
  assert.deepEqual(draftStore.get(), {});
});

test('고치다 만 사이에 담은 위젯은 이어서 고칠 때 보이고, 뺀 위젯은 되살아나지 않는다', () => {
  const was = board('다', 'w1', 'w2', 'w3');
  // 순서를 바꾸고, 하나를 빼고, 아직 저장하지 않은 하나를 더했다
  const mine = w(newId(), '새 위젯');
  putDraft(was.id, { ...draftOf(was, undefined), widgets: [was.widgets[2], was.widgets[0], mine] });
  assert.deepEqual(ids(was), ['w3', 'w1', mine.id]);
  // 질문하기에서 w4를 담고, 다른 화면에서 w3을 뺐다
  const now = board('다', 'w1', 'w2', 'w4');
  assert.deepEqual(ids(now), ['w1', mine.id, 'w4']);
  // 이어서 고치며 w4를 빼면 다시 붙지 않는다
  const d = draftOf(now, draftStore.get()[now.id]);
  putDraft(now.id, { ...d, widgets: d.widgets.filter((x) => x.id !== 'w4') });
  assert.deepEqual(ids(now), ['w1', mine.id]);
  putDraft(now.id, null);
});

test('쓰는 사람이 바뀌면 앞 사람이 적던 것을 비우고, 로그인이 풀렸다가 같은 사람이 돌아오면 남긴다', () => {
  ownedBy('admin');
  question.set('적던 질문');
  toasts.set([{ id: 1, text: '의견을 남겼습니다.', tone: 'ok' }]);
  const round = rounds.get();
  ownedBy('admin');
  assert.deepEqual([question.get(), rounds.get()], ['적던 질문', round]);
  ownedBy('audit');
  assert.deepEqual([question.get(), toasts.get(), rounds.get()], ['', [], round + 1]);
});

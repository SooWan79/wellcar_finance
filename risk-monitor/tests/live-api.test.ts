// 실시간 재생과 초기화
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { AlertItem, Dashboard, DocDetail, LiveItem } from '../src/core/api/contract.ts';
import { bootDemo } from '../src/core/demo/boot.ts';
import { rounds, scopeStore, startOver, themeStore, toasts } from '../src/web/lib/store.ts';
import { draftStore as question, noteStore, openNote } from '../src/web/pages/ask/note.ts';
import { draftStore as boardDraft, buildText } from '../src/web/pages/boards/store.ts';
import { fresh, job, pictures } from '../src/web/pages/docs/job.ts';
import { testApp } from './helpers/app.ts';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';

const EXPECT = [['L1', 'KR10', 'P2P-07'], ['L2', 'KR40', 'CRD-03'], ['L3', 'KR20', 'P2P-01'], ['L4', 'KR60', 'TRY-01'], ['L5', 'KR50', 'ITG-04'], ['L6', 'CN12', 'INV-02']] as const;

test('실제 자료로 쓰는 시스템에는 이 경로가 없다', async () => {
  const a = testApp();
  for (const [m, p] of [['GET', 'live'], ['POST', 'live'], ['POST', 'reset']] as const) assert.equal((await a.call('admin', m, `/api/demo/${p}`, m === 'POST' ? { id: 'L1' } : undefined)).status, 404, `${m} ${p}`);
});

describe('새 거래 넣기', () => {
  let a: DemoApp;
  before(async () => { a = await demoApp(); });
  after(() => a.close());
  const put = (user: string, id: unknown) => a.call<{ alerts: AlertItem[] }>(user, 'POST', '/api/demo/live', { id });

  test('볼 수 있는 법인의 거래만 보인다', async () => {
    assert.deepEqual((await a.call<LiveItem[]>('admin', 'GET', '/api/demo/live')).json.map((x) => [x.id, x.done]), EXPECT.map(([id]) => [id, false]));
    assert.deepEqual((await a.call<LiveItem[]>('kr40', 'GET', '/api/demo/live')).json.map((x) => x.id), ['L2']);
    assert.deepEqual((await a.call<LiveItem[]>('vn11', 'GET', '/api/demo/live')).json, []);
  });

  test('권한 밖이거나 없는 거래, 잘못된 입력은 넣지 않는다', async () => {
    const [hidden, missing] = [await put('kr40', 'L1'), await put('admin', 'L99')];
    assert.deepEqual([hidden.status, hidden.json], [404, missing.json]);
    assert.equal((await put('audit', 'L1')).status, 403);
    assert.equal((await put('admin', 1)).status, 400);
    assert.equal((await put('admin', 'x'.repeat(1000))).status, 400);
    assert.equal((await a.call<LiveItem[]>('admin', 'GET', '/api/demo/live')).json.filter((x) => x.done).length, 0);
  });

  for (const [id, entity, indicator] of EXPECT) test(`${id}을 넣으면 ${indicator} 알림이 나온다`, async () => {
    const before = new Set(a.mart.all<{ i: string }>('SELECT alert_id AS i FROM risk_alerts').map((r) => r.i));
    const r = await put('admin', id);
    assert.equal(r.status, 200);
    assert.equal(r.json.alerts[0].indicator_id, indicator);
    assert.ok(r.json.alerts.every((x) => x.entity_code === entity && x.status === '신규'));
    const made = a.mart.all<{ i: string }>('SELECT alert_id AS i FROM risk_alerts').map((x) => x.i).filter((x) => !before.has(x));
    assert.deepEqual(r.json.alerts.map((x) => x.alert_id).sort(), made.sort());
    assert.equal((await put('admin', id)).status, 409);
    assert.equal(a.mart.all('SELECT 1 FROM risk_alerts').length, before.size + made.length);
    assert.equal(a.sys.get<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE action = '데모 거래 넣기' AND target = :id", { id })?.n, 1);
    // 같은 지급을 AI도 찾지만, 첫 줄은 까닭이 뚜렷한 규칙의 문장으로 적는다
    if (id === 'L1') assert.match((await a.call<Dashboard>('admin', 'GET', '/api/dashboard')).json.headline.before, /^전자에서 바뀐 계좌로/);
  });

  test('모두 넣으면 모두 끝난 것으로 나온다', async () => {
    assert.ok((await a.call<LiveItem[]>('admin', 'GET', '/api/demo/live')).json.every((x) => x.done));
  });
});

test('휴일에 다시 나간 지급은 이어서 확인할 일에 휴일이 아니라 다시 나간 것으로 적는다', async () => {
  const a = await demoApp({ today: '2026-12-25' });
  await a.call('admin', 'POST', '/api/demo/live', { id: 'L1' });   // 첫 줄은 금액이 더 큰 이 건이 차지한다
  // AI도 같은 지급을 찾으면 규칙 하나만 순위가 올라간다. 두 규칙의 순위가 같을 때를 보려고 꺼 둔다
  assert.equal((await a.call('admin', 'PUT', '/api/detectors/AI-PAY/config', { entity_code: 'KR20', enabled: false })).status, 200);
  const made = (await a.call<{ alerts: AlertItem[] }>('admin', 'POST', '/api/demo/live', { id: 'L3' })).json.alerts;
  assert.deepEqual(made.map((x) => [x.indicator_id, x.priority]).sort(), [['P2P-01', made[0].priority], ['TRY-02', made[0].priority]]);
  const ids = new Set(made.map((x) => x.alert_id));
  assert.deepEqual((await a.call<Dashboard>('admin', 'GET', '/api/dashboard')).json.todo.filter((t) => ids.has(t.alert_id)).map((t) => t.indicator_id), ['P2P-01']);
  a.close();
});

describe('겹쳐 누르기와 초기화', () => {
  let a: DemoApp;
  before(async () => { a = await demoApp(); });
  after(() => a.close());

  test('같은 거래를 동시에 눌러도 한 번만 들어가고, 점검 중에는 초기화하지 않는다', async () => {
    const real = a.ctx.detect;
    a.ctx.resetDemo = async () => { throw new Error('돌면 안 된다'); };
    a.ctx.detect = async (o) => {
      assert.equal((await a.call('admin', 'POST', '/api/demo/reset')).status, 409);
      return real(o);
    };
    const r = await Promise.all([1, 2, 3].map(() => a.call('admin', 'POST', '/api/demo/live', { id: 'L2' })));
    assert.deepEqual(r.map((x) => x.status).sort(), [200, 409, 409]);
    a.ctx.detect = async () => { throw new Error('탐지 실패'); };
    const quiet = console.error; console.error = () => {};
    const failed = await a.call('admin', 'POST', '/api/demo/live', { id: 'L4' });
    console.error = quiet;
    assert.equal(failed.status, 500);
    assert.match(failed.json.error?.message ?? failed.json.message, /거래는 넣었지만/);
    a.ctx.detect = real;
  });

  test('초기화는 관리자만 하고, 도는 동안 다른 요청을 막고, 끝나면 풀린다', async () => {
    let calls = 0;
    let inside: number[] = [];
    a.ctx.resetDemo = async (on) => {
      calls += 1;
      on?.({ done: 10, total: 100, label: '거래처' });
      inside = [(await a.call('admin', 'POST', '/api/demo/reset')).status, (await a.call('admin', 'POST', '/api/demo/live', { id: 'L3' })).status];
      a.sys.run('DELETE FROM audit_log');
    };
    assert.equal((await a.call('risk', 'POST', '/api/demo/reset')).status, 403);
    const r = await a.lines('admin', 'POST', '/api/demo/reset');
    assert.deepEqual(r.events, [{ t: 'progress', done: 10, total: 100, label: '거래처' }, { t: 'done' }]);
    assert.deepEqual([calls, inside], [1, [409, 409]]);
    assert.equal(a.sys.get<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE action = '데모 자료 초기화'")?.n, 1);
    a.ctx.resetDemo = async () => { throw new Error('속사정'); };
    const quiet = console.error; console.error = () => {};
    const bad = await a.lines('admin', 'POST', '/api/demo/reset');
    console.error = quiet;
    assert.equal(bad.events[0].t, 'error');
    assert.doesNotMatch(bad.events[0].message, /속사정/);
    assert.equal((await a.call('admin', 'POST', '/api/demo/live', { id: 'L3' })).status, 200);
  });

  test('되돌리면 앞서 넣은 거래와 알림이 없어지고 여섯 가지를 모두 다시 넣을 수 있다', async () => {
    const { mart, sys, now, today, newId, seal } = a.ctx;
    a.ctx.resetDemo = () => bootDemo({ mart, sys, now, today: today(), newId, seal, hash: async (s) => s, password: null });
    const put = (id: string) => a.call<{ alerts: AlertItem[] }>('admin', 'POST', '/api/demo/live', { id });
    const items = async () => (await a.call<LiveItem[]>('admin', 'GET', '/api/demo/live')).json;
    const [old] = (await put('L1')).json.alerts;
    assert.ok((await items()).some((x) => x.done));
    assert.deepEqual((await a.lines('admin', 'POST', '/api/demo/reset')).events.at(-1), { t: 'done' });
    assert.deepEqual((await items()).map((x) => x.done), EXPECT.map(() => false));
    assert.equal((await a.call('admin', 'GET', `/api/alerts/${old.alert_id}`)).status, 404);
    for (const [id, , indicator] of EXPECT) assert.equal((await put(id)).json.alerts[0].indicator_id, indicator, id);
    assert.ok((await items()).every((x) => x.done));
  });
});

test('처음부터 다시 시작하면 화면 밖에 둔 대화, 적던 글, 올린 문서를 비우고, 밝기와 보던 법인은 남긴다', () => {
  const kept = () => [noteStore, question, boardDraft, buildText, job, toasts].map((s) => s.get());
  const first = kept();
  const round = rounds.get();
  openNote('admin', 'T1', '이번 달 지급액', []);
  question.set('적던 질문');
  boardDraft.set({ id: 'B1', user: 'admin', name: '고치던 대시보드', shared: false, widgets: [] });
  buildText.set('만들어 달라던 대시보드');
  job.set({ name: '영수증.jpg', at: 1, of: 1, picture: null, stages: [], error: null, hidden: false });
  toasts.set([{ id: 1, text: '질문에 답했습니다.', tone: 'ok' }]);
  fresh.set('D1', { id: 'D1' } as DocDetail);
  pictures.set('D1', 'blob:1');
  themeStore.set('dark');
  scopeStore.set('VN11');
  startOver();
  assert.deepEqual(kept(), first);
  assert.deepEqual([fresh.size, pictures.size], [0, 0]);
  assert.deepEqual([themeStore.get(), scopeStore.get()], ['dark', 'VN11']);
  assert.equal(rounds.get(), round + 1, '틀이 화면을 새로 그려 펼친 판과 고른 줄도 처음으로 돌아간다');
});

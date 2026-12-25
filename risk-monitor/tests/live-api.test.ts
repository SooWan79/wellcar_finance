// 실시간 재생과 초기화
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { AlertItem, Dashboard, LiveItem } from '../src/core/api/contract.ts';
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
});

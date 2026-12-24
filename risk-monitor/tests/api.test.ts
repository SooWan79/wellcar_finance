import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testApp } from './helpers/app.ts';
import type { Session } from '../src/core/api/contract.ts';

test('세션은 로그인 전에도 열리고, 볼 수 있는 법인만 준다', async () => {
  const a = testApp();
  const none = await a.call<Session>(null, 'GET', '/api/session');
  assert.equal(none.status, 200);
  assert.equal(none.json.user, null);
  assert.deepEqual(none.json.entities, []);
  const kr = await a.call<Session>('kr10', 'GET', '/api/session');
  assert.deepEqual(kr.json.entities.map((e) => e.entity_code), ['KR10', 'VN11']);
  assert.equal(kr.headers.get('cache-control'), 'no-store');
});

test('로그인하지 않으면 401, 출처 헤더가 없으면 403, 없는 주소는 404', async () => {
  const a = testApp();
  assert.equal((await a.call(null, 'GET', '/api/alerts')).status, 401);
  assert.equal((await a.call('admin', 'GET', '/api/nope')).status, 404);
  const { createApp } = await import('../src/core/api/app.ts');
  const app = createApp(a.ctx, { current: async () => null, mount: () => {} });
  assert.equal((await app.request('/api/alerts', { method: 'POST' })).status, 403);
});

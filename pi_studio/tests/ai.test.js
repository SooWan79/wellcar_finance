import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import Anthropic from '@anthropic-ai/sdk';
import { claudeAi, DEFAULT_MODEL } from '../server/ai.js';

// Claude Messages API를 흉내 낸 서버. 주고받는 모양(SSE 이벤트)은 공개 문서와 같습니다.
let seen = [], plan = [], server, client;
const sse = (res, type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
function speak(res, { pieces = [], stop = 'end_turn', cut = false, swap = false, error = null }) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  sse(res, 'message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: DEFAULT_MODEL, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 20, cache_creation_input_tokens: 0 } } });
  let i = 0;
  sse(res, 'content_block_start', { index: i, content_block: { type: 'thinking', thinking: '', signature: '' } });
  sse(res, 'content_block_delta', { index: i, delta: { type: 'signature_delta', signature: 'abc' } });
  sse(res, 'content_block_stop', { index: i++ });
  const text = (list) => { sse(res, 'content_block_start', { index: i, content_block: { type: 'text', text: '' } }); for (const t of list) sse(res, 'content_block_delta', { index: i, delta: { type: 'text_delta', text: t } }); sse(res, 'content_block_stop', { index: i++ }); };
  if (swap) { text(pieces.slice(0, 1)); sse(res, 'content_block_start', { index: i, content_block: { type: 'fallback', from: { model: DEFAULT_MODEL }, to: { model: 'claude-opus-4-8' } } }); sse(res, 'content_block_stop', { index: i++ }); text(pieces.slice(1)); } else text(pieces);
  if (error) { sse(res, 'error', { error }); res.end(); return; }
  if (cut) { setTimeout(() => res.destroy(), 20); return; }
  sse(res, 'message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 42 } });
  sse(res, 'message_stop', {});
  res.end();
}
const refuse = (res, status, type, message) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ type: 'error', error: { type, message } })); };

before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (b) => { body += b; });
    req.on('end', () => { seen.push({ method: req.method, url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null }); const next = plan.shift(); if (next) next(res); else refuse(res, 500, 'api_error', 'no plan'); });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  client = new Anthropic({ apiKey: 'test-key', baseURL: `http://127.0.0.1:${server.address().port}`, maxRetries: 0 });
});
after(() => { server.closeAllConnections(); server.close(); });

const make = (more = {}) => { const used = [], logs = []; return { used, logs, ai: claudeAi({ client, onUsage: (u) => used.push(u), log: (m) => logs.push(m), ...more }) }; };
const ask = { system: '지시', prompt: '질문', effort: 'medium', maxTokens: 64000 };
const start = (...steps) => { seen = []; plan = steps; };

test('요청에 필요한 값만 담고, 글자가 오는 대로 넘긴다', async () => {
  start((res) => speak(res, { pieces: ['{"a":', '1}'] }));
  const { ai, used } = make(), got = [];
  const schema = { type: 'object', properties: { a: { type: 'integer' } }, required: ['a'], additionalProperties: false };
  assert.deepEqual(await ai.run({ ...ask, schema, onText: (t) => got.push(t) }), { text: '{"a":1}', stop: 'end' });
  assert.deepEqual(got, ['{"a":', '1}']);
  const { body, url, headers } = seen[0];
  assert.match(url, /^\/v1\/messages(\?|$)/);
  assert.match(headers['anthropic-beta'], /server-side-fallback-2026-07-01/);
  assert.deepEqual(body, { model: 'claude-opus-5-6', max_tokens: 64000, system: '지시', messages: [{ role: 'user', content: '질문' }], output_config: { effort: 'medium', format: { type: 'json_schema', schema } }, fallbacks: 'default', stream: true });
  assert.deepEqual(used, [{ input: 120, output: 42 }]);
});

test('멈춘 까닭을 구별한다', async () => {
  const { ai } = make();
  for (const [reason, want] of [['max_tokens', 'length'], ['refusal', 'refusal'], ['schema_enforcement_failed', 'unreadable'], ['model_context_window_exceeded', 'length']]) {
    start((res) => speak(res, { pieces: ['반쯤'], stop: reason }));
    assert.deepEqual(await ai.run(ask), { text: '반쯤', stop: want }, reason);
  }
});

test('다른 모델이 이어 답해도 글이 끊기지 않는다', async () => {
  start((res) => speak(res, { pieces: ['앞', '뒤'], swap: true }));
  const got = [];
  assert.deepEqual(await make().ai.run({ ...ask, onText: (t) => got.push(t) }), { text: '앞뒤', stop: 'end' });
  assert.deepEqual(got, ['앞', '뒤']);
});

test('답이 오다가 끊기면 처음부터 한 번 더 한다', async () => {
  for (const broken of [{ pieces: ['반쪽'], cut: true }, { pieces: ['반쪽'], error: { type: 'overloaded_error', message: 'Overloaded' } }]) {
    start((res) => speak(res, broken), (res) => speak(res, { pieces: ['온전한 답'] }));
    let text = '', again = 0;
    const out = await make().ai.run({ ...ask, onText: (t) => { text += t; }, onRestart: () => { again++; text = ''; } });
    assert.deepEqual([out.text, text, again, seen.length], ['온전한 답', '온전한 답', 1, 2]);
  }
});

test('오류를 쓰는 사람이 알 수 있는 말로 바꾼다', async () => {
  for (const [status, type, message, want] of [
    [401, 'authentication_error', 'invalid x-api-key', /키가 없거나/],
    [400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.', /잔액/],
    [400, 'invalid_request_error', 'This model requires a 30-day data retention configuration', /보관 설정/],
    [404, 'not_found_error', 'model: claude-x', /모델을 쓸 수 없습니다/],
    [429, 'rate_limit_error', 'rate limited', /1분쯤/],
    [529, 'overloaded_error', 'Overloaded', /잠시 응답하지/],
  ]) {
    start((res) => refuse(res, status, type, message));
    const { ai, logs } = make();
    await assert.rejects(ai.run(ask), (e) => { assert.match(e.message, want); assert.ok(e.message.endsWith('.')); assert.ok(!/api-key|test-key/.test(e.message)); return true; });
    assert.equal(logs.length, 1, '서버 기록에는 원래 까닭이 남는다');
    assert.equal(seen.length, 1);
  }
  const off = claudeAi({ client: new Anthropic({ apiKey: 'k', baseURL: 'http://127.0.0.1:9', maxRetries: 0 }) });
  await assert.rejects(off.run(ask), /연결하지 못했습니다/);
});

test('멈추면 바로 끊는다', async () => {
  start((res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); sse(res, 'message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } }); });
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), 30);
  await assert.rejects(make().ai.run({ ...ask, signal: ctrl.signal }), { name: 'AbortError' });
});

test('연결 확인: 됨, 키 없음, 권한 없음, 끊김', async () => {
  start((res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: DEFAULT_MODEL, type: 'model', display_name: 'Claude Opus', created_at: '2026-01-01T00:00:00Z' })); });
  assert.deepEqual(await make().ai.probe(), { ok: true, state: 'ok', text: 'Claude Opus 연결됨' });
  assert.equal(seen[0].url, `/v1/models/${DEFAULT_MODEL}`);
  start((res) => refuse(res, 401, 'authentication_error', 'bad'));
  assert.equal((await make().ai.probe()).state, 'no-key');
  start((res) => refuse(res, 404, 'not_found_error', 'none'));
  assert.equal((await make().ai.probe()).state, 'no-access');
  start((res) => res.destroy());
  assert.equal((await make().ai.probe()).state, 'offline');
});

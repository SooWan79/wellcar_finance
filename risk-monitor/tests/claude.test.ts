// 실제 Claude를 부르지 않고, API가 보내는 이벤트를 흉내 내 연결부를 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import { claudeProvider, connectClaude } from '../src/server/claude.ts';
import { LlmError } from '../src/core/llm/types.ts';

type Block = { text: string } | { note: string } | { tool: string; input: unknown };
type Turn = { blocks?: Block[]; stop?: string; status?: number };

function sse({ blocks = [], stop = 'end_turn' }: Turn): string {
  const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  let out = ev('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  blocks.forEach((b, index) => {
    if ('text' in b) { out += ev('content_block_start', { index, content_block: { type: 'text', text: '', citations: null } }); for (const part of b.text.match(/[\s\S]{1,7}/g) ?? []) out += ev('content_block_delta', { index, delta: { type: 'text_delta', text: part } }); }
    else if ('note' in b) { out += ev('content_block_start', { index, content_block: { type: 'thinking', thinking: '', signature: '' } }); out += ev('content_block_delta', { index, delta: { type: 'thinking_delta', thinking: b.note } }); out += ev('content_block_delta', { index, delta: { type: 'signature_delta', signature: 's' } }); }
    else { out += ev('content_block_start', { index, content_block: { type: 'tool_use', id: `tu_${index}`, name: b.tool, input: {} } }); out += ev('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } }); }
    out += ev('content_block_stop', { index });
  });
  return out + ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } }) + ev('message_stop', {});
}
function fake(turns: Turn[]) {
  const sent: any[] = [];
  const client = new Anthropic({
    apiKey: 'test', maxRetries: 0,
    fetch: async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)));
      const t = turns[sent.length - 1] ?? turns.at(-1)!;
      if (t.status) return new Response(JSON.stringify({ type: 'error', error: { type: 'x', message: 'no' } }), { status: t.status, headers: { 'content-type': 'application/json' } });
      return new Response(sse(t), { headers: { 'content-type': 'text/event-stream' } });
    },
  });
  return { llm: claudeProvider(client, 'model-x'), sent };
}
const schema = { type: 'object', properties: { sql: { type: 'string' }, n: { type: ['integer', 'null'], minimum: 1 } }, required: ['sql', 'n'], additionalProperties: false };

test('json: 약속한 모양이면 돌려주고, 아니면 한 번 더 묻는다', async () => {
  const ok = fake([{ blocks: [{ text: '{"sql":"SELECT 1","n":null}' }] }]);
  assert.deepEqual(await ok.llm.json({ system: 's', prompt: 'p', schema }), { sql: 'SELECT 1', n: null });
  const body = ok.sent[0];
  assert.equal(body.output_config.effort, 'medium');
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.equal(body.output_config.format.schema.properties.n.minimum, undefined, 'API가 받지 않는 조건은 빼고 보낸다');
  assert.equal(body.temperature, undefined);
  assert.equal(body.tool_choice, undefined);

  const second = fake([{ stop: 'schema_enforcement_failed' }, { blocks: [{ text: '{"sql":"x","n":2}' }] }]);
  assert.deepEqual(await second.llm.json({ system: 's', prompt: 'p', schema }), { sql: 'x', n: 2 });
  const never = fake([{ blocks: [{ text: '{"sql":1}' }] }]);
  await assert.rejects(never.llm.json({ system: 's', prompt: 'p', schema }), (e: LlmError) => e.code === 'invalid');
  assert.equal(never.sent.length, 2);
});

test('오류는 사람이 읽을 말로 바뀐다', async () => {
  for (const [turn, code] of [[{ status: 401 }, 'unavailable'], [{ status: 429 }, 'rate_limited'], [{ status: 529 }, 'rate_limited'], [{ status: 400 }, 'invalid'], [{ stop: 'refusal' }, 'refused']] as [Turn, string][]) {
    await assert.rejects(fake([turn]).llm.text({ system: 's', prompt: 'p' }), (e: unknown) => e instanceof LlmError && e.code === code && /[가-힣]/.test(e.message), `${JSON.stringify(turn)}`);
  }
  const ac = new AbortController(); ac.abort();
  await assert.rejects(fake([{}]).llm.text({ system: 's', prompt: 'p', signal: ac.signal }), (e: LlmError) => e.code === 'cancelled');
});

test('agent: 도구를 부르고, 잘못된 입력은 돌려보내고, 마무리 도구에서 끝난다', async () => {
  const calls: unknown[] = [];
  const notes: string[] = [];
  const { llm, sent } = fake([
    { blocks: [{ note: '지급 내역부터 보겠습니다' }, { tool: 'run', input: { sql: 1 } }], stop: 'tool_use' },
    { blocks: [{ tool: 'run', input: { sql: 'a' } }, { tool: 'run', input: { sql: 'boom' } }], stop: 'tool_use' },
    { blocks: [{ tool: 'run', input: { sql: 'too many' } }], stop: 'tool_use' },
    { blocks: [{ text: '끝' }, { tool: 'write', input: { title: '보고' } }], stop: 'tool_use' },
  ]);
  const out = await llm.agent({
    system: 's', prompt: 'p', maxSteps: 2, onNote: (t) => notes.push(t),
    tools: [
      { name: 'run', description: 'd', input: { type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'], additionalProperties: false }, run: async (i) => { calls.push(i.sql); if (i.sql === 'boom') throw new Error('표가 없습니다'); return 'ok'; } },
      { name: 'write', description: 'd', final: true, input: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'], additionalProperties: false }, run: async (i) => { calls.push(i.title); return 'saved'; } },
    ],
  });
  assert.equal(out, '끝');
  assert.deepEqual(notes, ['지급 내역부터 보겠습니다']);
  assert.deepEqual(calls, ['a', 'boom', '보고']);
  const last = sent[3].messages;
  assert.equal(last[2].content[0].is_error, true);
  assert.match(last[2].content[0].content, /INVALID_INPUT/);
  assert.equal(last[4].content.length, 2, '여러 도구의 결과는 한 메시지에 모은다');
  assert.equal(last[4].content[1].is_error, true);
  assert.match(last[6].content[0].content, /횟수를 다 썼습니다/);
  // 앞의 기록은 그대로 두고 뒤에만 붙인다
  for (let i = 1; i < sent.length; i += 1) assert.deepEqual(sent[i].messages.slice(0, sent[i - 1].messages.length), sent[i - 1].messages);
  assert.equal(last[1].content[0].type, 'thinking');
  assert.equal(sent[0].tools[0].strict, true);
});

test('로그인 정보가 없으면 연결하지 않는다', async () => {
  assert.equal(await connectClaude({ RM_CLAUDE: '0', ANTHROPIC_API_KEY: 'x' }), null);
  assert.equal((await connectClaude({ ANTHROPIC_API_KEY: 'x' }))?.label, 'Claude');
});

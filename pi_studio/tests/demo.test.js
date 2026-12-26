// 데모의 창구(demo/host.js)와 보는 분의 Claude 연결(demo/claude.js). 화면 없이 확인합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DemoHost, SAMPLE } from '../demo/host.js';
import { memoryShelf } from '../demo/shelf.js';
import { ViewerClaude } from '../demo/claude.js';
import { Graph } from '../core/graph.js';
import { pack } from '../core/port.js';
import { levelCounts, underIds, findByName } from '../core/views.js';
import { answersOf, pendingOf } from '../core/interview.js';
import { demoLog } from '../demo/seed/index.js';
import { fakeAi } from './fake_ai.js';

// claude.ai가 페이지에 주는 sample을 흉내 냅니다. 글은 조각이 아니라 '지금까지의 전부'가 거듭 옵니다.
const sampleOf = (reply) => Object.assign(async (input, { onText, signal } = {}) => {
  const out = await reply(input);
  if (out?.code) throw out;
  const { text, steps = [text], truncated = false } = typeof out === 'string' ? { text: out } : out;
  for (const s of steps) { if (signal?.aborted) throw { code: 'cancelled' }; onText?.({ text: s }); await null; }
  return { text, truncated };
});
const scripted = () => { const ai = fakeAi({ pause: 0 }); return sampleOf(async (input) => (await ai.run({ system: input, prompt: input })).text); };
async function linked(sample) { const c = new ViewerClaude(); await c.find(async () => sample); return c; }
async function opened({ shelf = memoryShelf(), sample = null, seed } = {}) { return new DemoHost({ shelf, claude: await linked(sample), seed }).ready(); }
const graphOf = async (host, pid) => Graph.from((await host.open(pid)).graph);
const SME = { id: 'x', login: '', name: '박담당', dept: '총무팀', role: 'sme' };

// 답이 끝날 때까지 정해 둔 답으로 인터뷰합니다.
async function talk(host, pid, person = '박담당') {
  const { result } = await host.act(pid, 'cmd', { name: 'interview.add', args: { path: ['경영지원', '구매 관리', '구매 요청 처리'], person, dept: '총무팀', mode: 'ai' } });
  await host.act(pid, 'ask', { interview: result.id });
  for (const body of ['물건을 신청하면 사서 검수까지 합니다.', '총무팀이 접수하고 구매팀이 발주합니다.', '업체 견적서를 메일로 받습니다.']) {
    const [next] = pendingOf(await graphOf(host, pid), result.id);
    await host.act(pid, 'answer', { interview: result.id, answerId: next.id, body });
  }
  return result;
}

test('처음 열면 예시가 있고, 컨설턴트와 답한 분들의 화면을 고를 수 있다', async () => {
  const host = await opened(), { projects } = await host.projects();
  assert.equal(projects.length, 1);
  assert.equal(projects[0].id, SAMPLE);
  assert.equal(projects[0].name, 'A사 업무 재설계 (예시)');
  assert.ok(projects[0].summary.total > 300);
  const { graph } = await host.open(SAMPLE);
  assert.deepEqual(host.people({ p: { g: Graph.from(graph) } }).map((u) => [u.name, u.role]), [['이컨설턴트', 'consultant'], ['사업계획 담당', 'sme'], ['부문계획 담당', 'sme'], ['손익 담당', 'sme'], ['리스크 센싱 담당', 'sme'], ['ESG 데이터 담당', 'sme']]);
  assert.equal(host.cypher, null); // 엔진 없이 연 데모
  await host.ready();
  assert.equal((await host.projects()).projects.length, 1); // 다시 열어도 늘지 않는다
});

test('고른 사람의 이름과 권한으로 일한다', async () => {
  const host = await opened();
  await assert.rejects(host.act(SAMPLE, 'cmd', { name: '없는 명령', args: {} }));
  host.be({ id: 'v2', login: '', name: '리스크 센싱 담당', dept: '리스크관리팀', role: 'sme' });
  const g = await graphOf(host, SAMPLE), draft = underIds(g, await host.unitOf('리스크 센싱·조기경보')).find((id) => g.node(id).status === 'draft');
  await host.act(SAMPLE, 'cmd', { name: 'review.check', args: { ids: [draft] } });
  assert.equal((await graphOf(host, SAMPLE)).node(draft).checkedBy, '리스크 센싱 담당(리스크관리팀)');
  await assert.rejects(host.act(SAMPLE, 'cmd', { name: 'review.approve', args: { ids: [draft] } }), /컨설턴트/);
});

test('화면이 받은 것을 고쳐도 창구의 그래프와 이력은 그대로다', async () => {
  const host = await opened(), seen = await host.open(SAMPLE), before = JSON.stringify((await host.open(SAMPLE)).graph);
  seen.graph.nodes.forEach((n) => { n.name = '망가짐'; });
  const r = await host.act(SAMPLE, 'cmd', { name: 'unit.set', args: { id: await host.unitOf('연간 사업계획 수립'), props: { effort: '2일' } } }, { since: seen.seq }).catch((e) => e);
  if (r instanceof Error) assert.match(r.message, /승인/); // 승인된 단위라면 막힌다
  else for (const c of r.changes) for (const o of c.ops) o.v = null;
  const now = JSON.stringify((await host.open(SAMPLE)).graph);
  if (r instanceof Error) assert.equal(now, before); else assert.ok(!now.includes('망가짐'));
  assert.ok((await host.history(SAMPLE, { limit: 1 })).changes[0].ops.every((o) => o.v !== null));
});

test('프로젝트를 만들고, 파일로 옮기고, 보관하고, 지운다', async () => {
  const host = await opened();
  const { id } = await host.addProject({ name: '구매 업무', client: '가상 회사', goal: 'automation' });
  assert.equal((await graphOf(host, id)).node('project').goal, 'automation');
  await assert.rejects(host.addProject({ name: ' ', goal: 'redesign' }));
  assert.equal((await host.projects()).projects.length, 2, '실패하면 반쯤 만든 프로젝트를 남기지 않는다');

  const moved = await host.importProject(JSON.parse(JSON.stringify(pack(await graphOf(host, SAMPLE)))));
  assert.deepEqual(levelCounts(await graphOf(host, moved.id)), levelCounts(await graphOf(host, SAMPLE)));
  await assert.rejects(host.importProject({ format: '다른 것' }), /프로젝트 파일이 아닙니다/);

  await host.archive(id, true);
  await assert.rejects(host.act(id, 'cmd', { name: 'project.set', args: { props: { name: 'x' } } }), /보관/);
  await host.archive(id, false);
  await assert.rejects(host.removeProject(id, '틀린 이름'), /맞지 않아/);
  await host.removeProject(id, '구매 업무');
  await assert.rejects(host.open(id), (e) => e.code === 'gone');

  assert.notEqual((await host.addProject({ demo: true })).id, SAMPLE, '예시가 있으면 새 번호로 하나 더');
  await host.reset();
  assert.deepEqual((await host.projects()).projects.map((p) => p.id), [SAMPLE]);
});

test('저장해 둔 것은 다시 열어도 같고, 두 창에서 함께 고치면 늦은 쪽을 막는다', async () => {
  const shelf = memoryShelf(), a = await opened({ shelf }), b = await opened({ shelf });
  await b.open(SAMPLE);
  await a.act(SAMPLE, 'cmd', { name: 'project.set', args: { props: { client: '첫 창' } } });
  await assert.rejects(b.act(SAMPLE, 'cmd', { name: 'project.set', args: { props: { client: '둘째 창' } } }), (e) => e.code === 'conflict' && /다른 창/.test(e.message));
  assert.equal((await graphOf(await opened({ shelf }), SAMPLE)).node('project').client, '첫 창');
  assert.notEqual((await graphOf(b, SAMPLE)).node('project').client, '둘째 창');
});

test('예시가 새로 나오면, 손댄 적 없는 예시만 새것으로 바꾼다', async () => {
  const shelf = memoryShelf(), sample = async () => (await shelf.list()).find((p) => p.id === SAMPLE), size = async () => (await shelf.log(SAMPLE)).length, full = demoLog().length;
  // 예시의 판을 적지 않던 예전 데모가 남긴 것
  const old = demoLog().slice(0, 9).map((c, i) => ({ seq: i + 1, undoOf: 0, ...c }));
  await shelf.make({ id: SAMPLE, name: '예시 프로젝트', createdAt: new Date().toISOString(), archived: false }, old);
  await shelf.make({ id: 'mine', name: '내 것', createdAt: new Date().toISOString(), archived: false }, old);
  await opened({ shelf, seed: 'b' });
  assert.deepEqual([await size(), (await sample()).seed, (await shelf.log('mine')).length], [full, 'b', 9], '예시만 바뀌고 내가 만든 것은 그대로다');

  const { createdAt } = await sample(), host = await opened({ shelf, seed: 'b' });
  assert.equal((await sample()).createdAt, createdAt, '같은 예시면 다시 만들지 않는다');
  await host.act(SAMPLE, 'cmd', { name: 'project.set', args: { props: { client: '내가 고침' } } });
  const next = await opened({ shelf, seed: 'c' });
  assert.deepEqual([(await graphOf(next, SAMPLE)).node('project').client, await size()], ['내가 고침', full + 1], '손댄 예시는 지킨다');
  await next.reset();
  assert.deepEqual([(await sample()).seed, await size()], ['c', full], '되돌리면 새 예시가 된다');
});

test('예시의 업무를 이름으로 찾는다', async () => {
  const host = await opened(), g = await graphOf(host, SAMPLE);
  for (const name of ['연간 사업계획 수립', '리스크 센싱·조기경보', 'ESG 데이터 수집·검증·공시']) assert.equal(g.node(await host.unitOf(name)).level, 3);
  assert.equal(await host.unitOf('없는 업무'), null);
  await host.removeProject(SAMPLE, 'A사 업무 재설계 (예시)');
  assert.equal(await host.unitOf('연간 사업계획 수립'), null, '예시를 지웠어도 오류 없이 없다고 한다');
});

test('보는 분의 Claude로 인터뷰하고 L7까지 나눈다', async () => {
  const host = await opened({ sample: scripted() });
  const { id } = await host.addProject({ id: 'mine', name: '연습', goal: 'redesign' });
  assert.equal((await host.addProject({ id: 'mine', name: '연습', goal: 'redesign' })).id, id, '연습 프로젝트는 하나만');
  const iv = await talk(host, id), seen = [];
  const r = await host.act(id, 'split', { unit: iv.unit }, { on: (e) => seen.push(e.type) });
  assert.equal(r.result.failed?.length || 0, 0);
  const counts = levelCounts(await graphOf(host, id));
  for (const lv of [4, 5, 6, 7]) assert.ok(counts[lv] >= 3, `L${lv} ${counts[lv]}개`);
  assert.ok(seen.includes('parts') && seen.includes('commit'));
  assert.ok(host.people({ p: { g: await graphOf(host, id) } }).some((u) => u.name === SME.name && u.dept === SME.dept));
});

test('Claude 연결 전이나 쓸 수 없을 때도 준비된 질문으로 인터뷰한다', async () => {
  const host = await opened();
  assert.deepEqual([host.claude.state.ok, host.claude.state.state], [false, 'off']);
  const { id } = await host.addProject({ name: '연습', goal: 'redesign' }), iv = await talk(host, id);
  assert.equal(answersOf(await graphOf(host, id), iv.id).filter((a) => a.answeredAt).length, 3);
  await assert.rejects(host.act(id, 'split', { unit: iv.unit }), /AI/);
  assert.equal(new ViewerClaude().state.state, 'wait');
});

test('지금까지의 글 전체로 오는 답을 늘어난 만큼만 넘긴다', async () => {
  const run = async (reply, more = {}) => { const got = []; const c = await linked(sampleOf(async () => reply)); const r = await c.run({ system: '가', prompt: '나', onText: (t) => got.push(t), onRestart: () => got.push('[다시]'), ...more }); return { ...r, got }; };
  assert.deepEqual(await run({ text: '하나둘셋', steps: ['하나', '하나둘', '하나둘'] }), { text: '하나둘셋', stop: 'end', got: ['하나', '둘', '셋'] });
  assert.deepEqual(await run({ text: '새 답', steps: ['처음 답', '새'] }), { text: '새 답', stop: 'end', got: ['처음 답', '[다시]', '새', ' 답'] });
  assert.deepEqual(await run({ text: '끊긴', truncated: true }), { text: '끊긴', stop: 'length', got: ['끊긴'] });
  assert.deepEqual(await run({ code: 'refused' }), { text: '', stop: 'refusal', got: [] });
  assert.deepEqual(await run({ code: 'upstream', text: '받은 데까지' }), { text: '받은 데까지', stop: 'length', got: ['받은 데까지'] });
});

test('Claude의 오류는 까닭을 알리고, 되풀이될 오류면 더 부르지 않게 표시한다', async () => {
  const fail = async (err) => { const c = await linked(sampleOf(async () => err)); const e = await c.run({ system: '', prompt: '' }).catch((x) => x); return { e, c }; };
  const limit = await fail({ code: 'rate_limited', reason: 'usage_limit' });
  assert.match(limit.e.message, /사용 한도/); assert.equal(limit.e.final, true); assert.equal(limit.c.state.ok, true);
  const no = await fail({ code: 'not_granted' });
  assert.match(no.e.message, /허락하지/); assert.deepEqual([no.e.final, no.c.state.ok, no.c.state.state], [true, false, 'off']);
  const odd = await fail({ code: 'upstream' });
  assert.match(odd.e.message, /다시 시도/); assert.equal(odd.e.final, false);

  const ctrl = new AbortController(), c = await linked(sampleOf(async () => { ctrl.abort(); return '답'; }));
  await assert.rejects(c.run({ system: '', prompt: '', signal: ctrl.signal }), (e) => e.name === 'AbortError');
  await assert.rejects(c.run({ system: '', prompt: '', signal: ctrl.signal }), (e) => e.name === 'AbortError');
});

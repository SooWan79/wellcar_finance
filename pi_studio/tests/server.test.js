import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp, exposed } from '../server/app.js';
import { memoryBackend } from '../server/store/memory.js';
import { Graph } from '../core/graph.js';
import { kidsOf, ancestorsOf } from '../core/views.js';
import { pack } from '../core/port.js';

// 정해 둔 답을 돌려주는 가짜 AI. gate가 있으면 풀어 줄 때까지 기다립니다.
let reply = () => '', gate = null;
const ai = {
  async run({ system, prompt, onText, signal, schema }) {
    if (gate) await Promise.race([gate, new Promise((_, no) => signal.addEventListener('abort', () => no(new DOMException('멈춤', 'AbortError')), { once: true }))]);
    const text = reply({ system, prompt, schema });
    onText?.(text);
    return { text, stop: 'end' };
  },
};
const lines = (...rows) => rows.map((r) => JSON.stringify(r)).join('\n');

let app, base, dir;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-srv-'));
  app = await createApp({ dataDir: dir, backend: memoryBackend(), ai, log: () => {} });
  await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });

// 브라우저 하나
class Browser {
  constructor() { this.cookie = ''; }
  async call(method, at, body, headers = {}) {
    const res = await fetch(base + at, { method, headers: { ...(this.cookie && { cookie: this.cookie }), ...(method === 'POST' && { 'x-pi': '1', 'content-type': 'application/json' }), ...headers }, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) { this.setCookie = set; this.cookie = set.split(';')[0]; }
    const text = await res.text();
    return { status: res.status, headers: res.headers, data: text.startsWith('{') ? JSON.parse(text.includes('\n{') ? '{}' : text) : text, text };
  }
  get(at) { return this.call('GET', at); }
  post(at, body, headers) { return this.call('POST', at, body, headers); }
  async stream(at, body) { const { text } = await this.post(at, body); return text.trim().split('\n').map((l) => JSON.parse(l)); }
}
const admin = new Browser(), lead = new Browser(), other = new Browser(), sme = new Browser(), guest = new Browser();
let pid, l3, iv, link;

test('처음에는 서버 창의 코드로만 관리자를 만들 수 있다', async () => {
  assert.deepEqual((await guest.get('/api/me')).data, { user: null, setup: true });
  assert.equal((await guest.post('/api/setup', { code: '00000000', login: 'boss', name: '관리자', password: 'long-enough-1' })).status, 401);
  assert.equal((await admin.post('/api/setup', { code: app.setupCode, login: 'boss', name: '관리자', password: 'short' })).status, 400);
  const r = await admin.post('/api/setup', { code: ` ${app.setupCode.toUpperCase()} `, login: 'Boss', name: '관리자', password: 'long-enough-1' });
  assert.deepEqual([r.status, r.data.user.role, r.data.user.login], [200, 'admin', 'boss']);
  assert.match(admin.setCookie, /HttpOnly; SameSite=Strict/);
  assert.equal((await guest.post('/api/setup', { code: app.setupCode, login: 'x11', name: '남', password: 'long-enough-1' })).status, 409, '두 번째 관리자는 이 길로 만들 수 없다');
  const file = fs.readFileSync(path.join(dir, 'system.json'), 'utf8');
  assert.ok(!file.includes('long-enough-1'), '비밀번호가 그대로 남지 않는다');
  assert.equal(fs.statSync(path.join(dir, 'system.json')).mode & 0o077, 0, '다른 사용자가 읽을 수 없다');
});

test('계정을 만들고 로그인한다. 되풀이해 틀리면 잠시 막는다', async () => {
  for (const [login, name] of [['kim', '김컨설턴트'], ['lee', '이컨설턴트']]) assert.equal((await admin.post('/api/users', { login, name, password: `${login}-pass-1`, role: 'consultant' })).status, 200);
  assert.equal((await admin.post('/api/users', { login: 'kim', name: '또', password: 'kim-pass-2', role: 'consultant' })).status, 409);
  assert.equal((await lead.post('/api/login', { login: 'kim', password: 'kim-pass-1' })).data.user.name, '김컨설턴트');
  assert.equal((await other.post('/api/login', { login: 'lee', password: 'lee-pass-1' })).status, 200);
  assert.equal((await lead.post('/api/users', { login: 'bad', name: '남', password: 'bad-pass-1' })).status, 403);
  for (let i = 0; i < 8; i++) assert.equal((await guest.post('/api/login', { login: 'nobody', password: 'x' })).status, 401);
  assert.equal((await guest.post('/api/login', { login: 'nobody', password: 'x' })).status, 429);
});

test('로그인하지 않았거나 다른 사이트에서 온 요청은 막는다', async () => {
  for (const at of ['/api/projects', '/api/users', '/api/p/none']) assert.equal((await new Browser().get(at)).status, 401, at);
  assert.equal((await lead.post('/api/projects', { name: '몰래' }, { 'x-pi': '' })).status, 403);
  assert.equal((await lead.post('/api/projects', { name: '몰래' }, { 'content-type': 'text/plain' })).status, 400);
  const fake = new Browser(); fake.cookie = lead.cookie.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
  assert.equal((await fake.get('/api/projects')).status, 401, '고친 쿠키');
  const big = await lead.post('/api/projects', { name: 'x'.repeat(3 * 1024 * 1024) });
  assert.equal(big.status, 413);
});

test('프로젝트는 만든 사람과 구성원에게만 보인다', async () => {
  const bad = await lead.post('/api/projects', { name: '새 일', goal: 'none' });
  assert.equal(bad.status, 400);
  assert.equal(app.sys.d.projects.length, 0, '만들다 실패하면 남지 않는다');
  const r = await lead.post('/api/projects', { name: '프로세스 혁신', client: 'A사', goal: 'redesign' });
  pid = r.data.id;
  assert.deepEqual((await lead.get('/api/projects')).data.projects.map((p) => [p.name, p.client, p.summary.goal]), [['프로세스 혁신', 'A사', 'redesign']]);
  assert.deepEqual((await other.get('/api/projects')).data.projects, []);
  assert.equal((await other.get(`/api/p/${pid}`)).status, 404);
  assert.equal((await admin.get('/api/projects')).data.projects.length, 1, '관리자는 모두 본다');
  const uid = (await lead.get('/api/users')).data.users.find((u) => u.login === 'lee').id;
  await lead.post(`/api/p/${pid}/members`, { user: uid, on: true });
  assert.equal((await other.get(`/api/p/${pid}`)).status, 200);
  await lead.post(`/api/p/${pid}/members`, { user: uid, on: false });
  assert.equal((await other.get(`/api/p/${pid}`)).status, 404);
});

test('명령의 결과로 달라진 것만 받아 화면을 맞춘다', async () => {
  const snap = (await lead.get(`/api/p/${pid}`)).data, mine = Graph.from(snap.graph);
  const r = await lead.post(`/api/p/${pid}/do/cmd`, { since: snap.seq, name: 'interview.add', args: { path: ['경영관리', '리스크관리', '리스크 센싱'], person: '한담당', dept: '리스크관리팀' } });
  assert.equal(r.data.changes.length, 1);
  for (const c of r.data.changes) mine.apply(c.ops);
  ({ id: iv, unit: l3 } = r.data.result);
  assert.deepEqual([...ancestorsOf(mine, l3), mine.node(l3)].map((u) => u.name), ['경영관리', '리스크관리', '리스크 센싱']);
  const poll = (await admin.get(`/api/p/${pid}/changes?since=${snap.seq}`)).data;
  assert.deepEqual([poll.changes.length, poll.jobs], [1, []]);
  assert.equal((await admin.get(`/api/p/${pid}/changes?since=99999`)).data.reload, true);
  const bad = await lead.post(`/api/p/${pid}/do/cmd`, { name: 'unit.add', args: { parent: l3, name: '' } });
  assert.deepEqual([bad.status, typeof bad.data.error.message], [400, 'string']);
  assert.equal((await lead.post(`/api/p/${pid}/do/split`, {})).status, 404, 'AI 작업은 다른 길로만');
});

test('초대 링크로 들어온 현업은 그 프로젝트만 보고, 컨설턴트 일은 못 한다', async () => {
  const made = (await lead.post(`/api/p/${pid}/invites`, { name: '한담당', dept: '리스크관리팀', days: 7 })).data;
  link = made;
  assert.ok(!fs.readFileSync(path.join(dir, 'system.json'), 'utf8').includes(made.token), '링크 자체는 저장하지 않는다');
  const r = await sme.post('/api/join', { token: made.token });
  assert.deepEqual([r.data.project, r.data.user.role, r.data.user.name], [pid, 'sme', '한담당']);
  assert.deepEqual((await sme.get('/api/projects')).data.projects.map((p) => [p.id, p.usage]), [[pid, undefined]]);
  assert.equal((await sme.get(`/api/p/${pid}/people`)).status, 403);
  assert.equal((await sme.post('/api/projects', { name: '몰래' })).status, 403);
  assert.equal((await sme.post(`/api/p/${pid}/do/cmd`, { name: 'project.set', args: { props: { name: '바꿈' } } })).status, 403);
  assert.equal((await sme.post(`/api/p/${pid}/cypher`, { query: 'MATCH (n) RETURN n' })).status, 403);
  assert.equal((await new Browser().post('/api/join', { token: 'wrong' })).status, 404);
  // 화면에 단추가 없는 일은 주소를 직접 불러도 안 된다
  for (const kind of ['followUps', 'doc']) { const r = await sme.post(`/api/p/${pid}/do/${kind}`, { interview: iv, title: '자료', body: '내용' }); assert.deepEqual([kind, r.status, r.data.error.code], [kind, 403, 'denied']); }
  for (const kind of ['split', 'patch', 'sample']) { const ev = await sme.stream(`/api/p/${pid}/ai/${kind}`, { unit: l3, interview: iv }); assert.deepEqual([kind, ev.at(-1).type, ev.at(-1).code], [kind, 'error', 'denied']); }
  assert.deepEqual((await sme.get(`/api/p/${pid}`)).data.jobs, []);
});

test('앞단 서버를 믿도록 켠 채 밖에서 바로 들어올 수 있으면 켤 때 알린다', () => {
  for (const [env, warn] of [[{ PI_TRUST_PROXY: '1', PI_HOST: '0.0.0.0' }, true], [{ PI_TRUST_PROXY: '1', PI_HOST: '192.168.0.5' }, true], [{ PI_TRUST_PROXY: '1' }, false], [{ PI_TRUST_PROXY: '1', PI_HOST: '::1' }, false], [{ PI_HOST: '0.0.0.0' }, false], [{}, false]]) assert.equal(!!exposed(env), warn, JSON.stringify(env));
});

test('인터뷰: 답하면 AI의 다음 질문이 이어진다', async () => {
  let ev = await sme.stream(`/api/p/${pid}/ai/ask`, { interview: iv, since: 0 });
  assert.deepEqual([ev[0].type, ev.at(-1).type, ev.at(-1).result.asked], ['job', 'done', true]);
  const at = async () => { const g = Graph.from((await sme.get(`/api/p/${pid}`)).data.graph); return { g, a: g.to(iv, 'ASKED').at(-1) }; };
  const first = await at();
  reply = () => JSON.stringify({ ack: '매주 신호를 모으시는군요.', slot: 'trigger', question: '언제 시작하나요?', why: '', hints: ['월요일 아침'], coverage: [{ slot: 'purpose', state: 'full', note: '주간 보고서' }], enough: false });
  ev = await sme.stream(`/api/p/${pid}/ai/answer`, { interview: iv, answerId: first.a.id, body: '밖의 신호를 모아 주간 보고서를 냅니다.' });
  assert.ok(ev.some((e) => e.type === 'draft' && e.question === '언제 시작하나요?'), '질문이 오는 대로 보인다');
  const now = await at();
  assert.deepEqual([now.a.question, now.g.node(first.a.id).author], ['언제 시작하나요?', '한담당(리스크관리팀)']);
});

test('AI 작업은 화면을 닫아도 끝까지 가고, 다른 화면에서 보이고 멈출 수 있다', async () => {
  let free;
  gate = new Promise((r) => { free = r; });
  reply = ({ prompt }) => (prompt.includes('맡은 부분') ? '' : lines({ t: 'unit', k: '1', name: '신호 수집', org: '리스크관리팀', ev: [1] }, { t: 'unit', k: '1.1', name: '뉴스 신호 내려받기', org: '리스크관리팀', ev: [1] }));
  assert.match((await sme.stream(`/api/p/${pid}/ai/split`, { unit: l3 })).at(-1).message, /컨설턴트/);
  const ctrl = new AbortController();
  const res = await fetch(`${base}/api/p/${pid}/ai/split`, { method: 'POST', signal: ctrl.signal, headers: { cookie: lead.cookie, 'x-pi': '1', 'content-type': 'application/json' }, body: JSON.stringify({ unit: l3 }) });
  const reader = res.body.getReader();
  await reader.read();
  const jobs = async () => (await sme.get(`/api/p/${pid}/changes?since=0`)).data.jobs;
  assert.deepEqual((await jobs()).map((j) => [j.kind, j.by, j.unit]), [['split', '김컨설턴트', l3]]);
  assert.equal((await lead.stream(`/api/p/${pid}/ai/split`, { unit: l3 })).at(-1).code, 'busy', '같은 업무에 겹치지 않는다');
  ctrl.abort();
  free(); gate = null;
  for (let i = 0; i < 50 && (await jobs()).length; i++) await new Promise((r) => { setTimeout(r, 20); });
  const g = Graph.from((await sme.get(`/api/p/${pid}`)).data.graph);
  assert.deepEqual(kidsOf(g, l3).map((u) => u.name), ['신호 수집'], '끊긴 뒤에도 반영됐다');

  gate = new Promise(() => {});
  const running = lead.stream(`/api/p/${pid}/ai/split`, { unit: g.to(kidsOf(g, l3)[0].id, 'HAS')[0].id });
  let job;
  for (let i = 0; i < 50 && !job; i++) { [job] = await jobs(); if (!job) await new Promise((r) => { setTimeout(r, 20); }); }
  assert.equal((await sme.post(`/api/p/${pid}/cancel`, { job: job.id })).status, 403, '현업은 남의 작업을 멈출 수 없다');
  assert.equal((await admin.post(`/api/p/${pid}/cancel`, { job: job.id })).data.stopped, true);
  assert.deepEqual((await running).at(-1).code, 'stopped');
  gate = null;
});

test('이력을 보고 되돌린다. 현업은 자기가 고친 것만', async () => {
  const r = await sme.post(`/api/p/${pid}/do/cmd`, { name: 'unit.add', args: { parent: l3, name: '신호 평가' } });
  assert.equal(r.status, 200);
  const { changes } = (await sme.get(`/api/p/${pid}/history?limit=5`)).data;
  assert.equal(changes[0].author, '한담당(리스크관리팀)');
  assert.equal((await sme.post(`/api/p/${pid}/do/undo`, { seq: changes.find((c) => c.author === 'AI').seq })).status, 403);
  assert.equal((await sme.post(`/api/p/${pid}/do/undo`, { seq: changes[0].seq })).status, 200);
});

test('초대를 끊으면 이미 열린 화면도 바로 막힌다', async () => {
  const [v] = (await lead.get(`/api/p/${pid}/people`)).data.invites;
  assert.ok(v.usedAt);
  await lead.post(`/api/p/${pid}/invites/${v.id}`, { off: true });
  assert.equal((await sme.get(`/api/p/${pid}`)).status, 401);
  assert.equal((await new Browser().post('/api/join', { token: link.token })).status, 404);
  const next = (await lead.post(`/api/p/${pid}/invites/${v.id}`, { days: 3 })).data;
  assert.equal((await sme.post('/api/join', { token: next.token })).data.user.name, '한담당', '새 링크로 다시 들어온다');
  app.sys.d.invites[0].expiresAt = Date.now() - 1000;
  assert.equal((await sme.get(`/api/p/${pid}`)).status, 401, '기간이 지남');
  assert.match((await sme.post('/api/join', { token: next.token })).data.error.message, /기간/);
});

test('비밀번호를 바꾸거나 사용을 중지하면 다른 기기의 로그인이 끊긴다', async () => {
  const phone = new Browser();
  await phone.post('/api/login', { login: 'kim', password: 'kim-pass-1' });
  assert.equal((await lead.post('/api/password', { old: '틀림', password: 'kim-pass-22' })).status, 400);
  assert.equal((await lead.post('/api/password', { old: 'kim-pass-1', password: 'kim-pass-22' })).status, 200);
  assert.deepEqual([(await phone.get('/api/projects')).status, (await lead.get('/api/projects')).status], [401, 200]);
  const users = (await admin.get('/api/users')).data.users, idOf = (l) => users.find((u) => u.login === l).id;
  await admin.post(`/api/users/${idOf('lee')}`, { off: true });
  assert.equal((await other.get('/api/projects')).status, 401);
  assert.equal((await other.post('/api/login', { login: 'lee', password: 'lee-pass-1' })).status, 401);
  assert.match((await admin.post(`/api/users/${idOf('boss')}`, { role: 'consultant' })).data.error.message, /관리자가 한 명도/);
});

test('프로젝트 파일로 옮기기, 보관, 지우기', async () => {
  const g = Graph.from((await lead.get(`/api/p/${pid}`)).data.graph), file = pack(g);
  file.nodes.push({ t: '이상한 것', id: 'x' }, { t: 'Unit', id: '../x', name: 'y' });
  file.edges.push({ t: 'HAS', from: 'x', to: 'y' }, { t: 'INPUT', from: l3, to: l3 });
  const r = await lead.post('/api/projects/import', { data: file });
  assert.equal(r.status, 200);
  const copy = Graph.from((await lead.get(`/api/p/${r.data.id}`)).data.graph);
  const flat = (x) => { const { nodes, edges } = x.toJSON(); return [nodes.map((n) => JSON.stringify(n)).sort(), edges.map((e) => JSON.stringify(e)).sort()]; };
  assert.deepEqual(flat(copy), flat(g));
  assert.equal((await lead.post('/api/projects/import', { data: { nodes: [] } })).status, 400);

  await lead.post(`/api/p/${pid}/archive`, { on: true });
  assert.equal((await lead.post(`/api/p/${pid}/do/cmd`, { name: 'unit.add', args: { parent: l3, name: '더' } })).status, 409);
  assert.equal((await lead.get(`/api/p/${pid}`)).status, 200, '보기는 된다');
  assert.equal((await lead.post(`/api/p/${pid}/delete`, { name: '다른 이름' })).status, 400);
  assert.equal((await lead.post(`/api/p/${pid}/delete`, { name: '프로세스 혁신' })).status, 200);
  assert.equal((await lead.get(`/api/p/${pid}`)).status, 404);
  assert.ok(!app.sys.d.users.some((u) => !u.login), '초대받은 사람의 계정도 함께 지운다');
});

test('화면 파일만 내보내고, 폴더 밖은 볼 수 없다', async () => {
  const get = (at) => new Promise((done) => { import('node:http').then(({ get: g }) => g({ host: '127.0.0.1', port: app.server.address().port, path: at }, (r) => { r.resume(); done(r); })); }); // fetch는 ..를 미리 접어 버리므로 직접 보냅니다
  const ok = await get('/core/graph.js');
  assert.deepEqual([ok.statusCode, ok.headers['content-type']], [200, 'text/javascript; charset=utf-8']);
  assert.match(ok.headers['content-security-policy'], /script-src 'self'/);
  for (const at of ['/core/../server/app.js', '/core/%2e%2e/server/app.js', '/..%2fpackage.json', '/core/..%5cserver%5capp.js', '/%00', '/.gitignore', '/%', '/core/', '//etc/passwd']) { const r = await get(at); assert.ok([400, 404].includes(r.statusCode), `${at} → ${r.statusCode}`); }
});

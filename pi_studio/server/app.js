// HTTP 서버. 로그인과 권한을 확인하고, 업무 내용에 관한 일은 모두 창구(core/desk.js)에 넘깁니다.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { gzip } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { GraphError } from '../core/graph.js';
import { Studio } from '../core/studio.js';
import { Desk, isLong, isQuick } from '../core/desk.js';
import { summaryOf } from '../core/todo.js';
import { unpack } from '../core/port.js';
import { signOf } from '../core/words.js';
import { System } from './system.js';
import { checkPassword, seal, unseal, cookieOf, Limiter } from './auth.js';
import { claudeAi, DEFAULT_MODEL } from './ai.js';
import { openBackend } from './store/index.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const COOKIE = 'pi_session', STAY = 7 * 86400000, IDLE = 30 * 60000, SMALL = 2 * 1024 * 1024, LARGE = 40 * 1024 * 1024;
const STATUS = { bad: 400, login: 401, denied: 403, gone: 404, 'too-many': 429, large: 413, ai: 502, 'no-ai': 503 }; // 나머지는 409(지금 상태와 맞지 않음)
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

const fail = (message, code = 'bad') => { throw new GraphError(message, code); };
const isLead = (u) => u.role === 'admin' || u.role === 'consultant';
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

// 앞단 서버가 적어 주는 주소(X-Forwarded-For)를 믿도록 켰는데 누구나 이 서버로 바로 들어올 수 있으면, 주소를 지어내 로그인 시도 제한을 피할 수 있습니다.
export function exposed(env) {
  const host = env.PI_HOST || '127.0.0.1';
  if (env.PI_TRUST_PROXY !== '1' || /^(127\.|localhost$|::1$)/.test(host)) return '';
  return `주의: PI_TRUST_PROXY=1은 앞단 서버를 거친 접속만 들어올 때 쓰는 설정입니다. 지금은 이 서버(${host})로 바로 들어올 수도 있어 로그인 시도 제한을 피해 갈 수 있습니다. 앞단 서버가 이 컴퓨터에 있으면 PI_HOST를 지우고, 다른 컴퓨터에 있으면 방화벽에서 그 컴퓨터만 들어오게 하세요.`;
}

export async function createApp({ dataDir, env = {}, backend, ai: givenAi, log = () => {} }) {
  const sys = new System(dataDir), store = backend || await openBackend(env, dataDir);
  const model = env.PI_MODEL || DEFAULT_MODEL, proxied = env.PI_TRUST_PROXY === '1';
  const misses = new Limiter(8), missesByIp = new Limiter(40);
  const setupCode = sys.empty ? randomBytes(4).toString('hex') : '';

  // ── AI 상태 ──
  let ai = null, aiState = { ok: false, state: 'off', text: 'AI를 쓰지 않도록 설정되어 있습니다.' };
  const forProject = (pid) => (givenAi !== undefined ? givenAi : claudeAi({ model, log, onUsage: (u) => count(pid, u) }));
  const count = (pid, u) => { const p = sys.project(pid); if (!p) return; p.usage = { calls: (p.usage?.calls || 0) + 1, input: (p.usage?.input || 0) + u.input, output: (p.usage?.output || 0) + u.output }; later(pid); };
  async function checkAi() {
    if (givenAi !== undefined) aiState = givenAi ? { ok: true, state: 'ok', text: '시험용 AI' } : { ok: false, state: 'no-key', text: 'AI가 연결되어 있지 않습니다.' };
    else if (env.PI_AI === 'off') return aiState;
    else aiState = { ...(await claudeAi({ model, log }).probe()), model };
    ai = aiState.state === 'ok' || aiState.state === 'offline'; // 잠깐 끊긴 것이면 쓸 때 다시 시도합니다
    for (const [pid, e] of live) e.desk.then((d) => { d.studio.ai = ai ? forProject(pid) : null; }, () => {});
    return aiState;
  }

  // ── 열어 둔 프로젝트 ──
  const live = new Map(); // pid → { desk, busy, used, closing }
  async function withDesk(pid, work) {
    let e = live.get(pid);
    if (e?.closing) { await e.closing; e = live.get(pid); }
    if (!e) {
      e = { busy: 0, used: 0, closing: null };
      e.desk = (async () => { const d = new Desk(await Studio.open(await store.open(pid), { ai: ai ? forProject(pid) : null, parallel: Number(env.PI_PARALLEL) || 3 })); d.after = () => later(pid); return d; })();
      live.set(pid, e);
      e.desk.catch(() => { if (live.get(pid) === e) live.delete(pid); });
    }
    e.busy++;
    try { return await work(await e.desk); } finally { e.busy--; e.used = Date.now(); }
  }
  async function shut(pid) {
    const e = live.get(pid);
    if (!e) return;
    e.closing ||= e.desk.then((d) => { for (const j of d.jobs.values()) j.ctrl.abort(); return d.studio.queue.then(() => d.studio.store.close()); }).catch((err) => log(`프로젝트 닫기 실패: ${err.message}`)).finally(() => { if (live.get(pid) === e) live.delete(pid); });
    await e.closing;
  }
  const sweeper = setInterval(() => { for (const [pid, e] of live) if (!e.busy && e.used && Date.now() - e.used > IDLE) shut(pid); }, 60000);
  sweeper.unref();

  // 목록에 보일 요약은 바뀐 뒤 잠깐 모아서 한 번에 적습니다.
  const waiting = new Map();
  const later = (pid) => { if (!waiting.has(pid)) waiting.set(pid, setTimeout(() => sum(pid), 2000)); };
  async function sum(pid) {
    clearTimeout(waiting.get(pid));
    waiting.delete(pid);
    const p = sys.project(pid), d = p && live.get(pid) && await live.get(pid).desk.catch(() => null);
    if (d) {
      const g = d.studio.g, meta = g.node('project');
      Object.assign(p, { name: meta?.name || p.name, client: meta?.client ?? p.client });
      p.summary = { ...summaryOf(g), seq: d.studio.seq, at: new Date().toISOString() };
    }
    sys.save();
  }

  async function addProject(user, props, fill) {
    const p = sys.addProject({ name: props.name || '새 프로젝트', client: props.client, by: user });
    try {
      await withDesk(p.id, async (d) => { await fill(d, whoOf(user)); });
      await sum(p.id);
    } catch (e) { await shut(p.id); await store.remove(p.id); sys.dropProject(p.id); throw e; }
    return { id: p.id, name: p.name };
  }
  const demoProject = (user) => addProject(user, { name: '예시 프로젝트' }, async (d) => { const { demoLog } = await import('../demo/seed/index.js'); await d.studio.replay(demoLog()); });

  // ── 로그인 ──
  const whoOf = (u) => ({ id: u.id, name: signOf(u), role: u.role });
  const face = (u) => ({ id: u.id, login: u.login, name: u.name, dept: u.dept, role: u.role });
  function userOf(req) {
    const s = unseal(sys.d.secret, cookieOf(req.headers.cookie, COOKIE)), u = s && sys.user(s.u);
    if (!u || u.off || u.sv !== s.v || !(s.x > Date.now()) || sys.untilOf(u) < Date.now()) return { user: null };
    return { user: u, renew: u.login && s.x - Date.now() < STAY / 2 };
  }
  function letIn(c, u, until = Date.now() + STAY) {
    const secure = proxied && /https/.test(String(c.req.headers['x-forwarded-proto'] || ''));
    c.res.setHeader('Set-Cookie', `${COOKIE}=${u ? seal(sys.d.secret, { u: u.id, v: u.sv, x: until }) : ''}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${u ? Math.max(1, Math.floor((until - Date.now()) / 1000)) : 0}${secure ? '; Secure' : ''}`);
  }
  // 비밀번호·코드·초대 링크 확인. 되풀이해 틀리면 10분 동안 막습니다.
  async function guess(c, name, check) {
    const key = `${c.ip}|${name}`;
    if (misses.blocked(key) || missesByIp.blocked(c.ip)) fail('여러 번 틀려서 잠시 막았습니다. 10분 뒤에 다시 시도하세요.', 'too-many');
    try { const out = await check(); misses.clear(key); return out; } catch (e) { misses.miss(key); missesByIp.miss(c.ip); throw e; }
  }
  const state = (u) => ({ user: u ? face(u) : null, setup: !u && sys.empty, ...(u && { ai: aiState, store: { name: store.name, label: store.label, shared: !!store.sharedDb }, url: env.PI_URL || '' }) });

  // ── 길 ── [권한, 하는 일]. 권한: open 누구나, user 로그인한 사람, lead 컨설턴트·관리자, admin 관리자
  const ROUTES = {
    'GET /api/me': ['open', (c) => state(c.user)],
    'POST /api/setup': ['open', async (c) => {
      if (!sys.empty || !setupCode) fail('이미 처음 설정을 마쳤습니다.', 'conflict');
      await guess(c, 'setup', () => same(String(c.body.code || '').trim().toLowerCase(), setupCode) || fail('설정 코드가 맞지 않습니다. 서버를 켠 창에 적힌 코드를 넣어 주세요.', 'login'));
      const u = await sys.addUser({ ...c.body, role: 'admin' });
      letIn(c, u);
      return state(u);
    }],
    'POST /api/login': ['open', (c) => guess(c, String(c.body.login || '').toLowerCase().slice(0, 60), async () => {
      const u = sys.byLogin(c.body.login), ok = await checkPassword(u, c.body.password);
      if (!ok || u.off) fail('아이디나 비밀번호가 맞지 않습니다.', 'login');
      letIn(c, u);
      return state(u);
    })],
    'POST /api/join': ['open', (c) => guess(c, 'join', () => { const { user, project, expiresAt } = sys.join(String(c.body.token || '')); letIn(c, user, expiresAt); return { ...state(user), project: project.id }; })],
    'POST /api/logout': ['open', (c) => { letIn(c, null); return {}; }],
    'POST /api/password': ['user', async (c) => {
      await guess(c, c.user.id, async () => await checkPassword(c.user, c.body.old) || fail('지금 비밀번호가 맞지 않습니다.'));
      letIn(c, await sys.setPassword(c.user.id, c.body.password));
      return {};
    }],
    'POST /api/ai-check': ['lead', async () => ({ ai: await checkAi() })],

    'GET /api/users': ['lead', (c) => ({ users: sys.d.users.filter((u) => u.login).map((u) => ({ ...face(u), off: u.off, ...(c.user.role === 'admin' && { createdAt: u.createdAt }) })) })],
    'POST /api/users': ['admin', async (c) => ({ user: face(await sys.addUser(c.body)) })],
    'POST /api/users/:id': ['admin', async (c) => { const { name, dept, role, off, password } = c.body; const u = sys.setUser(c.params.id, { name, dept, role, off }); if (password) await sys.setPassword(u.id, password); if (u.id === c.user.id) letIn(c, u); return { user: { ...face(u), off: u.off } }; }],

    'GET /api/projects': ['user', (c) => ({ projects: sys.projectsOf(c.user).map((p) => ({ id: p.id, name: p.name, client: p.client, createdAt: p.createdAt, archived: p.archived, summary: p.summary, usage: isLead(c.user) ? p.usage : undefined, mine: c.user.role === 'admin' || p.createdBy === c.user.id })) })],
    'POST /api/projects': ['lead', (c) => (c.body.demo ? demoProject(c.user) : addProject(c.user, c.body, (d, who) => d.studio.exec(who, 'project.set', { props: { name: c.body.name, client: String(c.body.client || ''), goal: c.body.goal, scope: String(c.body.scope || '') } })))],
    'POST /api/projects/import': ['lead', (c) => addProject(c.user, { name: c.body.data?.nodes?.find?.((n) => n?.t === 'Meta')?.name || '불러온 프로젝트' }, (d, who) => d.studio.commit(who, (g) => unpack(g, c.body.data))), LARGE],

    'GET /api/p/:pid': ['user', (c) => withDesk(c.project.id, (d) => ({ ...d.snapshot(), project: { id: c.project.id, name: c.project.name, archived: c.project.archived, usage: isLead(c.user) ? c.project.usage : undefined } }))],
    'GET /api/p/:pid/changes': ['user', (c) => withDesk(c.project.id, (d) => d.since(Number(c.query.get('since')) || 0))],
    'GET /api/p/:pid/history': ['user', (c) => withDesk(c.project.id, async (d) => ({ changes: await d.studio.history({ limit: Math.min(200, Number(c.query.get('limit')) || 50), before: Number(c.query.get('before')) || undefined }) }))],
    'POST /api/p/:pid/do/:kind': ['user', (c) => { if (!isQuick(c.params.kind)) fail('알 수 없는 일입니다.', 'gone'); open(c); return withDesk(c.project.id, (d) => d.act(whoOf(c.user), c.params.kind, c.body, { since: sinceOf(c) })); }],
    'POST /api/p/:pid/ai/:kind': ['user', (c) => { if (!isLong(c.params.kind)) fail('알 수 없는 일입니다.', 'gone'); open(c); return withDesk(c.project.id, (d) => pour(c, (on) => d.act(whoOf(c.user), c.params.kind, c.body, { on, since: sinceOf(c) }))); }],
    'POST /api/p/:pid/cancel': ['user', (c) => withDesk(c.project.id, (d) => ({ stopped: d.cancel(whoOf(c.user), String(c.body.job || '')) }))],
    'POST /api/p/:pid/cypher': ['lead', (c) => {
      if (store.sharedDb && c.user.role !== 'admin') fail('여러 프로젝트가 한 DB에 있어, 직접 질의는 관리자만 쓸 수 있습니다.', 'denied');
      return withDesk(c.project.id, async (d) => { try { return await d.studio.store.cypher(String(c.body.query || ''), { limit: 500 }); } catch (e) { return fail(String(e.message).split('\n').slice(0, 6).join('\n').slice(0, 800)); } });
    }],

    'GET /api/p/:pid/people': ['lead', (c) => ({ members: sys.membersOf(c.project).filter((u) => u.login).map(face), invites: sys.invitesOf(c.project) })],
    'POST /api/p/:pid/members': ['lead', (c) => { sys.setMember(c.project, String(c.body.user || ''), !!c.body.on); return {}; }],
    'POST /api/p/:pid/invites': ['lead', (c) => { open(c); const { invite, token } = sys.invite(c.project, c.body, c.user); return { id: invite.id, token, expiresAt: invite.expiresAt }; }],
    'POST /api/p/:pid/invites/:id': ['lead', (c) => { const { invite, token } = sys.setInvite(c.project, c.params.id, c.body); return { id: invite.id, token, expiresAt: invite.expiresAt }; }],
    'POST /api/p/:pid/archive': ['lead', (c) => { c.project.archived = !!c.body.on; sys.save(); return {}; }],
    'POST /api/p/:pid/delete': ['lead', async (c) => {
      if (c.user.role !== 'admin' && c.project.createdBy !== c.user.id) fail('만든 사람이나 관리자만 지울 수 있습니다.', 'denied');
      if (String(c.body.name || '').trim() !== c.project.name) fail('프로젝트 이름이 맞지 않아 지우지 않았습니다.');
      await shut(c.project.id);
      await store.remove(c.project.id);
      sys.dropProject(c.project.id);
      return {};
    }],
  };
  const open = (c) => { if (c.project.archived) fail('보관한 프로젝트입니다. 고치려면 먼저 보관을 풀어 주세요.', 'locked'); };
  const sinceOf = (c) => { const n = Number(c.body.since); return c.body.since == null || !Number.isFinite(n) ? null : n; };
  const table = Object.entries(ROUTES).map(([key, [need, run, limit]]) => { const [method, at] = key.split(' '); return { method, parts: at.split('/'), need, run, limit: limit || SMALL }; });
  const find = (method, at) => {
    const parts = at.split('/');
    for (const r of table) if (r.method === method && r.parts.length === parts.length && r.parts.every((p, i) => p.startsWith(':') || p === parts[i])) return { ...r, params: Object.fromEntries(r.parts.flatMap((p, i) => (p.startsWith(':') ? [[p.slice(1), decodeURIComponent(parts[i])]] : []))) };
    return null;
  };

  // AI 작업은 한 줄에 하나씩 흘려보냅니다. 받던 화면이 닫혀도 작업은 창구에서 이어집니다.
  async function pour(c, work) {
    c.res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    const send = (e) => { if (!c.res.destroyed && !c.res.writableEnded) c.res.write(`${JSON.stringify(e)}\n`); };
    const beat = setInterval(() => send({ type: 'beat' }), 15000);
    try { send({ type: 'done', ...await work(send) }); } catch (e) { send({ type: 'error', ...tell(e) }); } finally { clearInterval(beat); c.res.end(); }
  }

  const tell = (e) => {
    if (e instanceof GraphError || e?.name === 'AiError') return { code: e.code || 'bad', message: e.message };
    log(`처리 중 오류: ${e?.stack || e}`);
    return { code: 'broken', message: '서버에서 문제가 생겼습니다. 다시 시도해도 같으면 서버 창의 기록을 확인하세요.' };
  };

  function body(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (b) => { size += b.length; if (size <= limit) chunks.push(b); else { chunks.length = 0; reject(new GraphError('보낸 내용이 너무 큽니다.', 'large')); } });
      req.on('error', reject);
      req.on('end', () => {
        const s = Buffer.concat(chunks).toString('utf8');
        try { const o = s ? JSON.parse(s) : {}; if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error(); resolve(o); } catch { reject(new GraphError('보낸 내용을 읽을 수 없습니다.')); }
      });
    });
  }

  function reply(req, res, status, data) {
    const raw = Buffer.from(JSON.stringify(data));
    const send = (buf, extra) => { if (res.destroyed) return; res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': buf.length, ...extra }); res.end(buf); };
    if (raw.length > 2048 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) gzip(raw, (e, z) => (e ? send(raw) : send(z, { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }))); else send(raw);
  }

  async function api(req, res, url) {
    const r = find(req.method, url.pathname);
    if (!r) fail('없는 주소입니다.', 'gone');
    if (req.method !== 'GET') { // 다른 사이트가 몰래 보내는 요청을 막습니다
      if (req.headers['x-pi'] !== '1') fail('화면을 새로 고친 뒤 다시 시도하세요.', 'denied');
      if (!/^application\/json/.test(String(req.headers['content-type'] || ''))) fail('보낸 내용을 읽을 수 없습니다.');
    }
    const { user, renew } = userOf(req);
    if (r.need !== 'open' && !user) fail('로그인이 필요합니다.', 'login');
    if ((r.need === 'lead' && !isLead(user)) || (r.need === 'admin' && user.role !== 'admin')) fail('이 일을 할 권한이 없습니다.', 'denied');
    const project = r.params.pid ? sys.project(r.params.pid) : null;
    if (r.params.pid && (!project || !sys.canSee(user, project) || (project.archived && user.role === 'sme'))) fail('프로젝트를 찾을 수 없습니다.', 'gone');
    const ip = (proxied && String(req.headers['x-forwarded-for'] || '').split(',').at(-1).trim()) || req.socket.remoteAddress || '';
    const c = { req, res, user, project, params: r.params, query: url.searchParams, ip, body: req.method === 'GET' ? {} : await body(req, r.limit) };
    if (renew) letIn(c, user);
    const out = await r.run(c);
    if (!res.headersSent) reply(req, res, 200, out ?? {});
  }

  // 화면 파일. web/과, 화면이 함께 쓰는 core/만 내보냅니다.
  function file(req, res, url) {
    let at;
    try { at = decodeURIComponent(url.pathname); } catch { at = ''; }
    const [base, rel] = at.startsWith('/core/') ? [path.join(ROOT, 'core'), at.slice(6)] : [path.join(ROOT, 'web'), at === '/' ? 'index.html' : at.slice(1)];
    const full = path.resolve(base, rel), type = TYPES[path.extname(full)];
    const inside = full.startsWith(base + path.sep) && !rel.includes('\0') && !rel.split(/[\\/]/).some((s) => s.startsWith('.'));
    const info = inside && type ? fs.statSync(full, { throwIfNoEntry: false }) : null;
    if (!info?.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('찾을 수 없습니다.'); return; }
    const tag = `"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`, head = { ETag: tag, 'Cache-Control': type === TYPES['.woff2'] ? 'max-age=604800' : 'no-cache' };
    if (req.headers['if-none-match'] === tag) { res.writeHead(304, head); res.end(); return; }
    res.writeHead(200, { ...head, 'Content-Type': type, 'Content-Length': info.size });
    if (req.method === 'HEAD') res.end(); else fs.createReadStream(full).on('error', () => res.destroy()).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
    try {
      const url = new URL(req.url, 'http://local');
      if (url.pathname.startsWith('/api/')) await api(req, res, url);
      else if (req.method === 'GET' || req.method === 'HEAD') file(req, res, url);
      else { res.writeHead(405); res.end(); }
    } catch (e) {
      const error = e?.code === 'ERR_INVALID_URL' || e instanceof URIError ? { code: 'bad', message: '주소가 올바르지 않습니다.' } : tell(e);
      if (!res.headersSent) reply(req, res, error.code === 'broken' ? 500 : STATUS[error.code] || 409, { error }); else res.end();
    }
  });
  server.headersTimeout = 30000;

  await checkAi();
  return {
    server, sys, store, setupCode, checkAi, demoProject,
    aiState: () => aiState,
    async close() {
      clearInterval(sweeper);
      server.close();
      for (const pid of [...waiting.keys()]) await sum(pid);
      await Promise.all([...live.keys()].map(shut));
      server.closeAllConnections?.();
      await store.close();
    },
  };
}

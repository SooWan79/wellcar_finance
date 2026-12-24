// 서버와 주고받기. 데모는 이 파일 대신 demo/host.js가 같은 일을 브라우저 안에서 합니다.
export class HostError extends Error { constructor({ code = 'broken', message = '알 수 없는 문제가 생겼습니다.', current } = {}) { super(message); this.code = code; this.current = current; } }

const lost = () => new HostError({ code: 'offline', message: '서버에 연결하지 못했습니다. 서버가 켜져 있는지, 네트워크가 이어져 있는지 확인하세요.' });

async function call(method, at, body, { signal } = {}) {
  let res;
  try {
    res = await fetch(at, { method, signal, headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-PI': '1' }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
  } catch (e) { if (e.name === 'AbortError') throw e; throw lost(); }
  let data = null;
  try { data = await res.json(); } catch { /* 아래에서 처리 */ }
  if (!res.ok || !data) throw new HostError(data?.error || {});
  return data;
}
const get = (at) => call('GET', at), post = (at, body) => call('POST', at, body);

// AI 작업은 진행 상황을 한 줄에 하나씩 받습니다.
async function pour(at, body, on) {
  let res;
  try { res = await fetch(at, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-PI': '1' }, body: JSON.stringify(body) }); } catch { throw lost(); }
  if (!res.ok) { let data = null; try { data = await res.json(); } catch { /* 빈 답 */ } throw new HostError(data?.error || {}); }
  const reader = res.body.getReader(), decode = new TextDecoder();
  let rest = '';
  for (;;) {
    let part;
    try { part = await reader.read(); } catch { throw new HostError({ code: 'cut', message: '서버와 연결이 끊겼습니다. 하던 작업은 서버에서 이어지고 있을 수 있습니다.' }); }
    rest += part.value ? decode.decode(part.value, { stream: true }) : '';
    const rows = rest.split('\n');
    rest = rows.pop();
    for (const row of rows) {
      if (!row) continue;
      const e = JSON.parse(row);
      if (e.type === 'done') return e;
      if (e.type === 'error') throw new HostError(e);
      if (e.type !== 'beat') on(e);
    }
    if (part.done) throw new HostError({ code: 'cut', message: '서버와 연결이 끊겼습니다. 하던 작업은 서버에서 이어지고 있을 수 있습니다.' });
  }
}

const LONG = new Set(['ask', 'answer', 'sample', 'split', 'patch']);
const p = (pid, rest = '') => `/api/p/${encodeURIComponent(pid)}${rest}`;

export const serverHost = {
  demo: false,
  me: () => get('/api/me'),
  setup: (b) => post('/api/setup', b),
  login: (b) => post('/api/login', b),
  join: (token) => post('/api/join', { token }),
  logout: () => post('/api/logout'),
  password: (b) => post('/api/password', b),
  aiCheck: () => post('/api/ai-check'),
  users: () => get('/api/users'),
  addUser: (b) => post('/api/users', b),
  setUser: (id, b) => post(`/api/users/${id}`, b),
  projects: () => get('/api/projects'),
  addProject: (b) => post('/api/projects', b),
  importProject: (data) => post('/api/projects/import', { data }),
  open: (pid) => get(p(pid)),
  changes: (pid, since) => get(p(pid, `/changes?since=${since}`)),
  history: (pid, { limit = 50, before } = {}) => get(p(pid, `/history?limit=${limit}${before ? `&before=${before}` : ''}`)),
  act: (pid, kind, body, { since, on = () => {} } = {}) => (LONG.has(kind) ? pour(p(pid, `/ai/${kind}`), { ...body, since }, on) : post(p(pid, `/do/${kind}`), { ...body, since })),
  cancel: (pid, job) => post(p(pid, '/cancel'), { job }),
  cypher: (pid, query) => post(p(pid, '/cypher'), { query }),
  people: (pid) => get(p(pid, '/people')),
  member: (pid, user, on) => post(p(pid, '/members'), { user, on }),
  invite: (pid, b) => post(p(pid, '/invites'), b),
  setInvite: (pid, id, b) => post(p(pid, `/invites/${id}`), b),
  archive: (pid, on) => post(p(pid, '/archive'), { on }),
  removeProject: (pid, name) => post(p(pid, '/delete'), { name }),
  save(name, blob) {
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  },
};

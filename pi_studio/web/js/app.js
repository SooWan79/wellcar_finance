// 앱 뼈대: 주소에 따라 화면 고르기, 열린 프로젝트 관리, 일 시키기, 대화상자와 알림
import { h, draw, cx } from './lib/dom.js';
import { Btn, icon, Empty, Busy } from './parts/bits.js';
import { Graph } from '../core/graph.js';
import { ROLES } from '../core/schema.js';
import { search as find, pathOf, codeOf } from '../core/views.js';
import { todoOf } from '../core/todo.js';
import { say, signOf } from '../core/words.js';
import { Door, Projects, Users, Password } from './screens/door.js';
import { Home } from './screens/home.js';
import { Talk } from './screens/talk.js';
import { Process } from './screens/process.js';
import { DataScreen } from './screens/data.js';
import { Analyze } from './screens/analyze.js';
import { Review } from './screens/review.js';
import { Files } from './screens/files.js';
import { People } from './screens/people.js';

const SCREENS = [
  { id: 'home', name: '개요', icon: 'home', view: Home },
  { id: 'talk', name: '인터뷰', icon: 'say', view: Talk },
  { id: 'map', name: '프로세스', icon: 'flow', view: Process },
  { id: 'data', name: '데이터', icon: 'cloud', view: DataScreen },
  { id: 'graph', name: '그래프 분석', icon: 'link', view: Analyze },
  { id: 'review', name: '검토', icon: 'check', view: Review },
  { id: 'files', name: '산출물', icon: 'save', view: Files, lead: true },
];
const PHONE = ['home', 'talk', 'map', 'review'];

export class App {
  constructor({ host, root }) {
    Object.assign(this, { host, root, me: null, setup: false, ai: null, store: null, p: null, editing: null, dialog: null, toasts: [], ready: false, loadError: '' });
    this.memory = new Map(); // 화면마다 기억할 것(펼친 가지, 고른 단계 등)
    this.phone = matchMedia('(max-width: 760px)');
    this.phone.addEventListener('change', () => this.draw());
    addEventListener('hashchange', () => { this.editing = null; this.menu = ''; this.sync(); });
    addEventListener('keydown', (e) => this.key(e));
    addEventListener('pointerdown', (e) => { if (this.menu && !e.target.closest?.('.menu')) { this.menu = ''; this.draw(); } });
  }

  get sign() { return signOf(this.me); }
  get lead() { return !!this.me && this.me.role !== 'sme'; }
  get small() { return this.phone.matches; }
  get locked() { return !!this.p?.info.archived; }
  get g() { return this.p.g; }

  // 화면이 기억할 것을 담는 그릇
  keep(key, init) { if (!this.memory.has(key)) this.memory.set(key, typeof init === 'function' ? init() : init); return this.memory.get(key); }

  draw() {
    if (this.due) return;
    this.due = true;
    queueMicrotask(() => { this.due = false; draw(this.view(), this.root); });
  }

  // ── 주소 ── #/p/<프로젝트>/<화면>/<대상>?조건
  get route() {
    const [at, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
    return { at: at.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } }), q: Object.fromEntries(new URLSearchParams(query)) };
  }
  link(screen, id = '', q = {}) {
    const query = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();
    return `#/p/${this.p?.id}/${screen}${id ? `/${encodeURIComponent(id)}` : ''}${query ? `?${query}` : ''}`;
  }
  go(screen, id, q) { this.jump(this.link(screen, id, q)); }
  jump(hash, replace = false) { if (location.hash === hash) this.sync(); else if (replace) { history.replaceState(null, '', hash); this.sync(); } else location.hash = hash; }

  async start() {
    this.theme(this.read('theme') || '');
    this.draw();
    try { Object.assign(this, await this.host.me().then(({ user, ...rest }) => ({ me: user, ...rest }))); } catch (e) { this.loadError = e.message; }
    this.ready = true;
    await this.sync();
    if (!this.host.demo) setInterval(() => this.pull(true), 4000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.pull(true); });
  }

  // 주소가 가리키는 것을 준비합니다.
  async sync() {
    const { at, q } = this.route;
    if (at[0] === 'join' && at[1]) {
      const r = await this.try(() => this.host.join(at[1]));
      if (r) { const { user, project, ...rest } = r; Object.assign(this, { me: user, ...rest, p: null }); this.jump(`#/p/${project}/home`, true); return; }
      this.joinFailed = true;
      this.jump('#/', true);
      return;
    }
    const pid = this.me && at[0] === 'p' ? at[1] : '';
    if (pid && this.p?.id !== pid) await this.open(pid);
    else if (!pid && at[0] !== 'p') this.p = null;
    const spot = [at[1], at[2], ...(['review', 'talk'].includes(at[2]) ? [at[3], q.top, q.tab] : [])].join('/'); // 검토표와 인터뷰는 장이 바뀌면 다른 화면으로 봅니다
    if (this.spot !== spot) { this.spot = spot; this.spotNo = (this.spotNo || 0) + 1; this.toasts = this.toasts.filter((t) => !t.bad); scrollTo(0, 0); } // 화면이 바뀔 때마다 번호가 늘어, 목록 화면이 새로 받을 때를 압니다
    this.sheet = null;
    this.draw();
  }

  async open(pid) {
    const p = { id: pid, g: null, seq: 0, jobs: [], runs: new Map(), info: { name: '' }, error: '' };
    this.p = p;
    this.draw();
    try {
      const { graph, seq, jobs, project } = await this.host.open(pid);
      Object.assign(p, { g: Graph.from(graph), seq, jobs, info: project });
    } catch (e) { p.error = e.message; if (e.code === 'login') this.me = null; }
    this.draw();
  }

  // ── 일 시키기 ──
  take(p, r) {
    if (!r) return;
    p.jobs = r.jobs || p.jobs;
    if (r.reload) { p.stale = true; this.reload(p); return; }
    for (const c of r.changes || []) {
      if (c.seq <= p.seq) continue;
      if (c.seq !== p.seq + 1) { this.reload(p); return; }
      p.g.apply(c.ops);
      p.seq = c.seq;
      p.last = c;
    }
  }
  async reload(p) {
    if (p.reloading) return;
    p.reloading = true;
    try { const { graph, seq, jobs, project } = await this.host.open(p.id); Object.assign(p, { g: Graph.from(graph), seq, jobs, info: project }); } catch { /* 다음 확인 때 다시 */ } finally { p.reloading = false; this.draw(); }
  }
  async pull(quiet = false) {
    const p = this.p;
    if (!p?.g || p.pulling || (quiet && document.hidden)) return;
    p.pulling = true;
    try {
      const before = p.seq, busy = JSON.stringify(p.jobs);
      this.take(p, await this.host.changes(p.id, p.seq));
      this.offline = false;
      if (p.seq !== before || busy !== JSON.stringify(p.jobs)) this.draw();
    } catch (e) {
      if (e.code === 'login') { this.me = null; this.draw(); } else if (e.code === 'gone') { p.error = e.message; p.g = null; this.draw(); } else if (!this.offline) { this.offline = true; this.draw(); }
    } finally { p.pulling = false; }
  }

  async try(work) { try { return (await work()) ?? {}; } catch (e) { this.fail(e); return null; } }
  fail(e) {
    if (e.code === 'login' && this.me && !this.host.demo && !/비밀번호/.test(e.message)) { this.me = null; }
    if (e.name === 'AbortError') return;
    if (!e.code) console.error(e);
    this.toast(e.message, { bad: true });
    if (e.code === 'conflict' || e.code === 'gone') this.pull();
    this.draw();
  }

  // 바로 끝나는 일. 실패하면 알림을 띄우고 null을 돌려줍니다.
  async act(kind, body, { quiet = false, on } = {}) {
    const p = this.p;
    try {
      const r = await this.host.act(p.id, kind, body, { since: p.seq, on });
      this.take(p, r);
      if (!quiet && r.label) this.toast(r.label, r.did && kind !== 'undo' ? { act: '되돌리기', run: () => this.act('undo', { seq: r.did }) } : {});
      this.draw();
      return r;
    } catch (e) { this.fail(e); return null; }
  }
  cmd(name, args, options) { return this.act('cmd', { name, args }, options); }

  // AI가 하는 긴 일. 진행 상황을 p.runs에 적어 두면 화면이 가져다 보여 줍니다.
  async run(key, kind, body) {
    const p = this.p;
    if (p.runs.get(key)?.busy) return null;
    const run = { key, kind, busy: true, text: '', lines: [], done: 0, total: 0, notes: [], draft: null, out: '' };
    p.runs.set(key, run);
    this.draw();
    const on = (e) => {
      if (e.type === 'job') run.job = e.id;
      else if (e.type === 'stage') run.text = e.text;
      else if (e.type === 'draft') run.draft = e;
      else if (e.type === 'line') run.lines.push(e.line);
      else if (e.type === 'restart') run.lines = [];
      else if (e.type === 'parts') Object.assign(run, { done: e.done, total: e.total });
      else if (e.type === 'note') run.notes.push(e.text);
      else if (e.type === 'text') run.out += e.text;
      else if (e.type === 'commit') { run.lines = []; this.pull(); }
      this.draw();
    };
    try {
      const r = await this.host.act(p.id, kind, body, { since: p.seq, on });
      this.take(p, r);
      run.result = r.result;
      if (r.result?.note) this.toast(r.result.note, { bad: true });
      return r;
    } catch (e) { run.error = e.message; if (e.code === 'cut') this.pull(); this.fail(e); return null; } finally { run.busy = false; p.runs.delete(key); this.draw(); }
  }
  async stop(job) { if (job) await this.try(() => this.host.cancel(this.p.id, job)); }

  // ── 알림과 대화상자 ──
  toast(text, { act, run, bad = false } = {}) {
    if (!text) return;
    const t = { id: Math.random(), text: say(text), act, run, bad };
    this.toasts = [t]; // 화면을 가리지 않게 최근 것 하나만. 일이 되면 앞의 오류도 지워집니다
    setTimeout(() => this.hush(t), bad ? 9000 : 6000);
    this.draw();
  }
  hush(t) { this.toasts = this.toasts.filter((x) => x !== t); this.draw(); }

  // 물음 하나짜리 창과 입력 창. 그만두면 null, 아니면 적은 값을 돌려줍니다.
  form({ title, text = '', fields = [], ok = '저장', danger = false, wide = false, body = null, check = null }) {
    const back = this.mark();
    return new Promise((resolve) => {
      const value = Object.fromEntries(fields.map((f) => [f.id, f.value ?? (f.type === 'check' ? false : '')]));
      const d = { title: say(title), text: say(text), fields, ok, danger, wide, value, body, check, close: (v) => { this.dialog = null; this.draw(); resolve(v); back(); } };
      this.dialog = d;
      this.draw();
    });
  }
  // 창이나 메뉴를 열기 전에 커서가 있던 곳. 돌려받은 함수를 부르면, 갈 곳을 잃은 커서가 그 자리로 돌아갑니다.
  mark() {
    const now = document.activeElement, home = now?.closest?.('.menu')?.querySelector('.menu-open') || now;
    return () => setTimeout(() => { if (home?.isConnected && document.activeElement === document.body) home.focus({ preventScroll: true }); });
  }
  async sure(title, text, ok = '지우기') { return !!(await this.form({ title, text, ok, danger: true })); }

  // ── 이 기기에만 남기는 설정 ──
  read(k) { try { return localStorage.getItem(`pi:${k}`); } catch { return null; } }
  write(k, v) { try { localStorage.setItem(`pi:${k}`, v); } catch { /* 저장할 수 없으면 이번만 */ } }
  theme(t) { this.look = t; if (this.host.demo) return; if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; }

  key(e) {
    if (e.key === 'Escape' && this.menu) { const opener = document.querySelector('.menu-open[aria-expanded="true"]'); this.menu = ''; this.draw(); opener?.focus(); return; }
    if (e.key === '/' && this.p?.g && !this.dialog && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) && !e.ctrlKey && !e.metaKey) { e.preventDefault(); this.openSearch(); }
  }

  // 다른 곳을 누르면 닫히는 메뉴
  Menu({ id, label, title, cls }, ...items) {
    const on = this.menu === id;
    return h('div', { class: cx('menu', cls), onfocusout: (e) => { if (on && !e.currentTarget.contains(e.relatedTarget)) { this.menu = ''; this.draw(); } } },
      h('button', { type: 'button', class: 'menu-open', 'aria-expanded': String(on), 'aria-label': title, title, onclick: () => { this.menu = on ? '' : id; this.draw(); } }, label),
      on && h('div', { class: 'menu-list', tabindex: '-1', onclick: () => { this.menu = ''; this.draw(); } }, items));
  }

  // ── 찾기 ──
  openSearch() { this.finding = { text: '', at: 0, back: this.mark() }; this.draw(); }
  searchBox() {
    const f = this.finding, close = () => { this.finding = null; this.draw(); f.back(); };
    const hits = f.text ? find(this.g, f.text, 20) : [];
    const to = (n) => (n.t === 'Unit' ? this.link('map', n.id) : n.t === 'Data' ? this.link('data', n.id) : this.link('graph', '', { kind: 'around', of: n.id }));
    const KIND = { Unit: '업무', Data: '데이터', Org: '부서', System: '시스템' }, open = (n) => { this.jump(to(n)); close(); };
    const keys = (e) => {
      if (e.isComposing) return;
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (e.key === 'Escape') { e.preventDefault(); close(); } else if (e.key === 'Enter' && hits[f.at]) { e.preventDefault(); open(hits[f.at]); } else if (step && hits.length) { e.preventDefault(); f.at = (f.at + step + hits.length) % hits.length; this.draw(); }
    };
    return h('dialog', { class: 'finder', made: (el) => el.showModal(), oncancel: (e) => { e.preventDefault(); close(); }, onclick: (e) => { if (e.target === e.currentTarget) close(); } },
      h('div', { class: 'finder-in' },
        h('div', { class: 'finder-box' }, icon('search'), h('input', { class: 'field', type: 'search', placeholder: '업무, 데이터, 부서, 시스템 이름', 'aria-label': '찾을 이름', role: 'combobox', 'aria-expanded': String(!!hits.length), 'aria-controls': 'hits', 'aria-activedescendant': hits[f.at] ? `hit-${hits[f.at].id}` : undefined, autofocus: true, value: f.text, oninput: (e) => { f.text = e.target.value; f.at = 0; this.draw(); }, onkeydown: keys })),
        f.text && !hits.length && h('p', { class: 'dim pad', role: 'status' }, '맞는 이름이 없습니다.'),
        h('ul', { class: 'hits', id: 'hits', role: 'listbox', 'aria-label': '찾은 것' }, hits.map((n, i) => h('li', { key: n.id, id: `hit-${n.id}`, role: 'option', 'aria-selected': String(i === f.at), drawn: (el) => { if (i === f.at) el.scrollIntoView({ block: 'nearest' }); } }, h('a', { href: to(n), tabindex: -1, class: cx(i === f.at && 'on'), onclick: close }, h('span', { class: 'tag' }, n.t === 'Unit' ? `L${n.level}` : KIND[n.t]), h('b', null, n.name), n.t === 'Unit' && h('small', null, `${codeOf(this.g, n.id)} ${pathOf(this.g, n.id)}`)))))));
  }

  // ── 그리기 ──
  view() {
    let page;
    try { page = this.page(); } catch (e) {
      console.error(e);
      page = h('main', { class: 'plain' }, Empty({ title: '화면을 그리다 문제가 생겼습니다.' }, h('p', null, String(e.message)), Btn({ onclick: () => location.reload() }, '새로 고치기')));
    }
    return h('div', { class: cx('app', this.small && 'small') }, this.p?.g && h('a', { key: 'skip', class: 'skip', href: '#', onclick: (e) => { e.preventDefault(); const to = document.querySelector('.canvas, .script, .analyze-main, .split-main, .sheet-area, main'); to?.setAttribute('tabindex', '-1'); to?.focus(); } }, '본문으로 건너뛰기'), page,
      this.finding && this.p?.g && this.searchBox(),
      this.dialog && Dialog(this, this.dialog),
      h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite', drawn: (el) => el.style.setProperty('--lift', `${document.querySelector('.sheet-bar')?.offsetHeight || 0}px`) }, this.toasts.map((t) => h('div', { key: t.id, class: cx('toast', t.bad && 'bad') }, h('span', null, t.text), t.act && h('button', { type: 'button', onclick: () => { this.hush(t); t.run(); } }, t.act), h('button', { type: 'button', class: 'x', 'aria-label': '알림 닫기', onclick: () => this.hush(t) }, icon('close', 13))))));
  }

  page() {
    if (!this.ready) return h('main', { class: 'plain' }, Busy('불러오는 중'));
    if (this.loadError) return h('main', { class: 'plain' }, Empty({ title: this.loadError }, Btn({ kind: 'main', onclick: () => location.reload() }, '다시 시도')));
    const { at } = this.route;
    if (!this.me) return Door(this);
    if (at[0] !== 'p') return h('div', { class: 'stack' }, this.head(), at[0] === 'users' && this.me.role === 'admin' ? Users(this) : at[0] === 'password' ? Password(this) : Projects(this));
    const p = this.p;
    if (!p) return h('main', { class: 'plain' }, Busy('불러오는 중'));
    if (p.error) return h('div', { class: 'stack' }, this.head(), h('main', { class: 'plain' }, Empty({ title: p.error }, h('p', null, h('a', { href: '#/' }, '프로젝트 목록으로')))));
    if (!p.g) return h('div', { class: 'stack' }, this.head(), h('main', { class: 'plain' }, Busy('프로젝트를 여는 중')));
    const screen = at[2] === 'people' && this.lead ? { id: 'people', view: People } : SCREENS.find((s) => s.id === at[2] && (!s.lead || this.lead)) || SCREENS[0];
    return h('div', { class: cx('stack', `at-${screen.id}`) }, this.head(screen.id),
      this.locked && h('div', { class: 'banner' }, '보관한 프로젝트입니다. 보기만 할 수 있습니다.'),
      this.offline && h('div', { class: 'banner bad' }, '서버와 연결이 끊겼습니다. 다시 이어지면 자동으로 최신 내용을 가져옵니다.'),
      screen.view(this, at[3] || '', this.route.q),
      this.small && this.bottomNav(screen.id));
  }

  tabs(on) {
    const todo = todoOf(this.g, this.me), count = { talk: todo.filter((t) => t.to[0] === 'talk').length, review: todo.filter((t) => t.to[0] === 'review').length };
    return SCREENS.filter((s) => !s.lead || this.lead).map((s) => ({ ...s, on: s.id === on, count: count[s.id] || 0 }));
  }

  head(on) {
    const p = this.p, jobs = p?.jobs?.filter((j) => j.kind !== 'sample') || [];
    return h('header', { class: 'head' },
      h('a', { class: 'brand', href: '#/', 'aria-label': 'PI 프로세스 스튜디오, 프로젝트 목록으로' }, Logo(), h('span', null, 'PI 스튜디오')),
      p?.g && h('div', { class: 'where' }, h('a', { href: this.link('home') }, this.g.node('project')?.name || p.info.name)),
      p?.g && !this.small && h('nav', { class: 'nav', 'aria-label': '화면' }, this.tabs(on).map((t) => h('a', { key: t.id, href: this.link(t.id), class: cx(t.on && 'on'), 'aria-current': t.on ? 'page' : undefined }, t.name, t.count ? h('b', { class: 'count', title: '할 일' }, t.count) : null))),
      h('div', { class: 'head-end' },
        jobs.length ? h('span', { class: 'job', role: 'status', title: jobs.map((j) => `${j.by}: ${j.name}${j.text ? ` (${j.text})` : ''}`).join('\n') }, h('i', { class: 'spin' }), h('span', null, `AI ${jobs[0].name} 중`)) : null,
        p?.g && Btn({ kind: 'bare', icon: 'search', label: '찾기', title: '찾기 ( / )', onclick: () => this.openSearch() }),
        this.host.demo ? this.host.Who?.(this) : this.me && this.Menu({ id: 'me', title: '내 메뉴', label: [icon('user'), h('span', { class: 'me-name' }, this.me.name)] },
          h('div', { class: 'menu-head' }, h('b', null, this.me.name), h('small', null, `${ROLES[this.me.role]}${this.me.dept ? `, ${this.me.dept}` : ''}`)),
          h('a', { href: '#/' }, '프로젝트 목록'),
          p?.g && this.lead && h('a', { href: this.link('people') }, '구성원과 초대'),
          this.me.role === 'admin' && h('a', { href: '#/users' }, '계정 관리'),
          h('button', { type: 'button', onclick: () => { const next = { '': 'light', light: 'dark', dark: '' }[this.look || '']; this.write('theme', next); this.theme(next); this.draw(); } }, `화면 밝기: ${{ '': '기기 설정', light: '밝게', dark: '어둡게' }[this.look || '']}`),
          this.me.login && h('a', { href: '#/password' }, '비밀번호 바꾸기'),
          h('button', { type: 'button', onclick: async () => { await this.try(() => this.host.logout()); this.me = null; this.p = null; this.jump('#/'); this.draw(); } }, '로그아웃'))));
  }

  bottomNav(on) {
    const tabs = this.tabs(on), main = tabs.filter((t) => PHONE.includes(t.id)), rest = tabs.filter((t) => !PHONE.includes(t.id));
    return h('nav', { class: 'bottom', 'aria-label': '화면' },
      main.map((t) => h('a', { key: t.id, href: this.link(t.id), class: cx(t.on && 'on'), 'aria-current': t.on ? 'page' : undefined }, icon(t.icon, 20), h('span', null, t.name), t.count ? h('b', { class: 'count' }, t.count) : null)),
      this.Menu({ id: 'more', cls: cx('up', rest.some((t) => t.on) && 'on'), title: '다른 화면', label: [icon('menu', 20), h('span', null, '더보기')] },
        rest.map((t) => h('a', { key: t.id, href: this.link(t.id) }, icon(t.icon), t.name)), this.lead && !this.host.demo && h('a', { href: this.link('people') }, icon('user'), '구성원과 초대')));
  }
}

// 한 덩어리가 단계로 나뉘는 모양
const Logo = () => h('svg', { class: 'logo', viewBox: '0 0 24 24', width: 24, height: 24, 'aria-hidden': 'true' },
  h('path', { class: 'a', d: 'M2 3h20v4H2z' }), h('path', { class: 'b', d: 'M2 9.5h9v4H2zM13 9.5h9v4h-9z' }), h('path', { class: 'c', d: 'M2 16h4v4.5H2zM7.4 16h4v4.5h-4zM12.8 16h4v4.5h-4zM18.2 16H22v4.5h-3.8z' }));

function Dialog(app, d) {
  const send = async (e) => {
    e?.preventDefault();
    if (d.busy) return;
    const miss = d.fields.find((f) => f.need && !String(d.value[f.id] ?? '').trim());
    if (miss) { d.error = `‘${miss.label}’ 칸을 채워 주세요.`; app.draw(); return; }
    if (d.check) {
      d.busy = true; d.error = ''; app.draw();
      try { const out = await d.check(d.value); d.close(out ?? d.value); } catch (err) { d.error = err.message; d.busy = false; app.draw(); }
      return;
    }
    d.close(d.value);
  };
  const cancel = () => { if (!d.busy) d.close(null); };
  return h('dialog', { class: cx('dialog', d.wide && 'wide'), 'aria-labelledby': 'dialog-title', made: (el) => el.showModal(), oncancel: (e) => { e.preventDefault(); cancel(); } },
    h('form', { method: 'dialog', novalidate: true, onsubmit: send },
      h('h2', { id: 'dialog-title' }, d.title),
      d.text && h('p', { class: 'dialog-text' }, d.text),
      d.fields.map((f, i) => Field(app, f, d.value, i === 0)),
      d.body?.(d, () => app.draw()),
      d.error && h('p', { class: 'form-error', role: 'alert' }, d.error),
      h('div', { class: 'dialog-end' }, Btn({ onclick: cancel, disabled: d.busy }, d.ok ? '그만두기' : '닫기'), d.ok && h('button', { type: 'submit', class: cx('btn', d.danger ? 'warn' : 'main'), disabled: d.busy }, d.busy ? '처리하는 중' : d.ok))));
}

// 입력 칸 하나. type: text(기본), area, pick, check, password, days, file
export function Field(app, f, value, first = false) {
  const id = `f-${f.id}`, set = (v) => { value[f.id] = v; f.on?.(v, value); app.draw(); };
  if (f.show && !f.show(value)) return null;
  if (f.type === 'check') return h('label', { key: f.id, class: 'tick' }, h('input', { type: 'checkbox', checked: value[f.id], onchange: (e) => set(e.target.checked) }), h('span', null, f.label, f.hint && h('small', null, f.hint)));
  const common = { id, class: 'field', 'aria-describedby': f.hint ? `${id}-hint` : undefined, autofocus: first, value: value[f.id], disabled: f.off };
  const box = f.type === 'area' ? h('textarea', { ...common, rows: f.rows || 5, placeholder: f.place, oninput: (e) => set(e.target.value) })
    : f.type === 'pick' ? h('select', { ...common, onchange: (e) => set(e.target.value) }, f.options.map(([v, name]) => h('option', { key: v, value: v }, name)))
      : f.type === 'file' ? h('input', { id, class: 'field', type: 'file', accept: f.accept, onchange: (e) => { value[f.id] = e.target.files[0] || null; f.on?.(value[f.id], value); } })
        : h('input', { ...common, type: f.type || 'text', placeholder: f.place, autocomplete: f.auto || 'off', inputmode: f.mode, list: f.list ? `${id}-list` : undefined, oninput: (e) => set(e.target.value) });
  return h('div', { key: f.id, class: 'row' }, h('label', { for: id }, f.label), box, f.list && h('datalist', { id: `${id}-list` }, f.list.map((x) => h('option', { key: x, value: x }))), f.hint && h('small', { id: `${id}-hint` }, f.hint));
}

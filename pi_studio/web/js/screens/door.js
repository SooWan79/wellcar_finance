// 들어오는 곳: 로그인, 처음 설정, 프로젝트 목록, 계정 관리
import { h, cx } from '../lib/dom.js';
import { Btn, Empty, Busy, Progress, Note, day, num, icon } from '../parts/bits.js';
import { Field } from '../app.js';
import { GOALS, ROLES } from '../../core/schema.js';

// 제출하면 하나씩 확인하고, 틀리면 칸 아래에 까닭을 보여 주는 입력 모음
function Form(app, key, { fields, ok, send, init = {} }) {
  const s = app.keep(key, () => ({ value: { ...Object.fromEntries(fields.map((f) => [f.id, f.value || ''])), ...init }, error: '', busy: false }));
  return h('form', { class: 'form', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    if (s.busy) return;
    s.busy = true; s.error = ''; app.draw();
    try { await send(s.value); app.memory.delete(key); } catch (err) { s.error = err.message; }
    s.busy = false; app.draw();
  } }, fields.map((f, i) => Field(app, f, s.value, i === 0)), s.error && h('p', { class: 'form-error', role: 'alert' }, s.error), h('button', { type: 'submit', class: 'btn main', disabled: s.busy }, s.busy ? '확인하는 중' : ok));
}

export function Door(app) {
  const enter = (r) => { const { user, ...rest } = r; Object.assign(app, { me: user, ...rest }); app.sync(); };
  const box = app.setup
    ? [h('h1', null, '처음 사용 설정'), h('p', { class: 'dim' }, '서버를 켠 창에 적힌 설정 코드를 넣고 관리자 계정을 만드세요.'),
      Form(app, 'setup', { ok: '관리자 계정 만들기', send: async (v) => { if (v.password !== v.again) throw new Error('비밀번호 두 칸이 서로 다릅니다.'); enter(await app.host.setup(v)); }, fields: [
        { id: 'code', label: '설정 코드', auto: 'one-time-code' }, { id: 'name', label: '이름' }, { id: 'login', label: '아이디', auto: 'username', hint: '영문 소문자나 숫자로 시작하는 3자 이상' },
        { id: 'password', label: '비밀번호', type: 'password', auto: 'new-password', hint: '8자 이상' }, { id: 'again', label: '비밀번호 한 번 더', type: 'password', auto: 'new-password' }] })]
    : [h('h1', null, '로그인'), app.joinFailed && Note({ kind: 'bad' }, '쓸 수 없거나 기간이 지난 초대 링크입니다. 컨설턴트에게 새 링크를 받으세요.'),
      Form(app, 'login', { ok: '로그인', send: async (v) => enter(await app.host.login(v)), fields: [{ id: 'login', label: '아이디', auto: 'username' }, { id: 'password', label: '비밀번호', type: 'password', auto: 'current-password' }] }),
      h('p', { class: 'dim small' }, '현업은 컨설턴트가 보낸 초대 링크를 누르면 아이디 없이 들어옵니다.')];
  return h('main', { class: 'door' }, h('section', { class: 'door-say' },
    h('p', { class: 'door-brand' }, 'PI 프로세스 스튜디오'), h('p', { class: 'door-line' }, '현업에게 묻고, 답을 L7까지 나눠 As-Is로 그리고, 함께 고쳐 확정합니다.'),
    h('ol', { class: 'door-steps' },
      h('li', null, h('span', { class: 'name draft' }, '취합 파일 만들기'), h('small', null, '인터뷰를 AI가 L7까지 나눈 초안')),
      h('li', null, h('span', { class: 'name fix' }, '취합 파일 만들기'), h('small', null, '현업이 틀린 곳에 남긴 수정 요청')),
      h('li', null, h('span', { class: 'name' }, '취합 파일 만들기'), h('span', { class: 'mark checked' }, icon('check', 16)), h('small', null, '고친 뒤 현업이 확인')),
      h('li', null, h('span', { class: 'name' }, '취합 파일 만들기'), h('span', { class: 'mark approved' }, '승인'), h('small', null, '컨설턴트가 승인한 As-Is')))),
  h('section', { class: 'door-box' }, box));
}

// ── 프로젝트 목록 ──
export function Projects(app) {
  const s = app.keep('projects', () => ({ list: null, old: false }));
  const load = async () => { try { s.list = (await app.host.projects()).projects; s.error = ''; } catch (e) { s.error = e.message; if (e.code === 'login') app.me = null; } app.draw(); };
  if (s.at !== app.spotNo) { s.at = app.spotNo; load(); }
  const list = s.list?.filter((p) => s.old || !p.archived) || [], hidden = (s.list || []).filter((p) => p.archived).length;
  const wait = async (text, work) => { s.wait = text; app.draw(); const r = await app.try(work); s.wait = ''; app.draw(); return r; };
  const demo = async () => { const r = await wait('예시 프로젝트를 만드는 중', () => app.host.addProject({ demo: true })); if (r) app.jump(`#/p/${r.id}/home`); };
  const add = async () => {
    const r = await app.form({ title: '새 프로젝트', ok: '만들기', fields: projectFields(), check: (v) => app.host.addProject(v) });
    if (r) app.jump(`#/p/${r.id}/home`);
  };
  const load_ = async () => {
    const r = await app.form({ title: '프로젝트 파일 불러오기', text: '산출물 화면에서 ‘프로젝트 파일’로 받아 둔 JSON 파일을 고르세요. 새 프로젝트로 들어옵니다.', ok: '불러오기', fields: [{ id: 'file', label: '파일', type: 'file', accept: '.json,application/json' }], check: async (v) => {
      if (!v.file) throw new Error('파일을 고르세요.');
      let data;
      try { data = JSON.parse(await v.file.text()); } catch { throw new Error('읽을 수 없는 파일입니다. JSON 파일인지 확인하세요.'); }
      return app.host.importProject(data);
    } });
    if (r) app.jump(`#/p/${r.id}/home`);
  };
  return h('main', { class: 'page' },
    h('div', { class: 'page-head' }, h('h1', null, '프로젝트'), app.lead && h('div', { class: 'acts' }, Btn({ icon: 'load', onclick: load_ }, '파일 불러오기'), list.length ? Btn({ onclick: demo, disabled: !!s.wait }, '예시 만들기') : null, Btn({ kind: 'main', icon: 'plus', onclick: add }, '새 프로젝트'))),
    app.lead && app.ai && !app.ai.ok && app.ai.state !== 'wait' && AiNote(app),
    s.error && Note({ kind: 'bad' }, s.error),
    s.wait && Busy(s.wait),
    !s.list && !s.error ? Busy('불러오는 중') : !list.length && !s.wait ? Empty({ title: app.lead ? '아직 프로젝트가 없습니다.' : '초대받은 프로젝트가 없습니다.' }, app.lead && h('p', null, '새 프로젝트를 만들거나, 가상의 제조회사 업무 3건이 든 예시를 먼저 둘러보세요.'), app.lead && Btn({ kind: 'main', onclick: demo }, '예시 만들기'))
      : h('ul', { class: 'projects' }, list.map((p) => ProjectRow(app, p, load))),
    hidden ? h('p', null, Btn({ kind: 'bare', onclick: () => { s.old = !s.old; app.draw(); } }, s.old ? '보관한 프로젝트 숨기기' : `보관한 프로젝트 ${hidden}개 보기`)) : null);
}

export const projectFields = (v = {}) => [
  { id: 'name', label: '프로젝트 이름', need: true, value: v.name },
  { id: 'client', label: '고객사', value: v.client, hint: '비워 두어도 됩니다.' },
  { id: 'goal', label: '목적', type: 'pick', value: v.goal || 'redesign', options: Object.entries(GOALS).map(([k, g]) => [k, g.name]), hint: '목적에 따라 AI가 더 캐묻는 것과 꼭 채워야 하는 칸이 달라집니다.' },
  { id: 'scope', label: '범위와 배경', type: 'area', rows: 3, value: v.scope, hint: 'AI가 질문을 고를 때 참고합니다. 비워 두어도 됩니다.' },
];

const AiNote = (app) => Note({}, h('p', null, app.ai.text), h('p', { class: 'dim' }, app.ai.help || 'AI가 없어도 준비된 질문으로 인터뷰하고, 텍스트로 업무를 넣고, 검토와 산출물 받기를 할 수 있습니다. 연결 방법은 README의 ‘AI 연결’에 있습니다.'),
  app.ai.state !== 'off' && Btn({ onclick: async () => { const r = await app.try(() => app.host.aiCheck()); if (r) { app.ai = r.ai; app.toast(r.ai.text, { bad: !r.ai.ok }); } } }, '다시 확인'));

function ProjectRow(app, p, load) {
  const m = p.summary, act = async (work) => { if (await app.try(work)) load(); };
  const remove = async () => { if (await app.form({ title: '프로젝트 지우기', text: `‘${p.name}’의 업무, 데이터, 인터뷰, 이력이 모두 지워지고 되살릴 수 없습니다. 지우려면 프로젝트 이름을 그대로 적으세요.`, ok: '지우기', danger: true, fields: [{ id: 'name', label: '프로젝트 이름' }], check: (v) => app.host.removeProject(p.id, v.name) })) load(); };
  return h('li', { key: p.id, class: cx('project', p.archived && 'old') },
    h('div', { class: 'project-main' }, h('a', { class: 'project-name', href: `#/p/${p.id}/home` }, p.name), h('p', { class: 'dim' }, [p.client, m?.goal && GOALS[m.goal]?.name, p.archived && '보관함'].filter(Boolean).join(', ') || '목적을 정하지 않음')),
    h('div', { class: 'project-side' }, m ? Progress({ count: m }) : h('span', { class: 'dim' }, '요약을 만드는 중'), m?.levels && h('p', { class: 'dim small' }, `L3 업무 ${m.levels[3]}개, L4~L7 ${num(m.levels.slice(4).reduce((a, b) => a + b, 0))}개, 데이터 ${num(m.data)}개${m.errors ? `, 오류 ${m.errors}건` : ''}`)),
    app.lead ? app.Menu({ id: `p-${p.id}`, title: `${p.name} 메뉴`, label: icon('more') }, h('small', { class: 'menu-note' }, `${day(p.createdAt)} 만듦`), h('button', { type: 'button', onclick: () => act(() => app.host.archive(p.id, !p.archived)) }, p.archived ? '보관 풀기' : '보관하기'), p.mine && h('button', { type: 'button', class: 'bad', onclick: remove }, '지우기')) : null);
}

// ── 계정 관리(관리자) ──
export function Users(app) {
  const s = app.keep('users', () => ({ list: null }));
  const load = async () => { const r = await app.try(() => app.host.users()); if (r) s.list = r.users; app.draw(); };
  if (s.at !== app.spotNo) { s.at = app.spotNo; load(); }
  const roles = Object.entries(ROLES);
  const add = async () => { if (await app.form({ title: '계정 만들기', ok: '만들기', fields: [{ id: 'name', label: '이름', need: true }, { id: 'login', label: '아이디', need: true, hint: '영문 소문자나 숫자로 시작하는 3자 이상' }, { id: 'password', label: '처음 비밀번호', type: 'password', auto: 'new-password', need: true, hint: '8자 이상. 본인에게 알려 주고 바꾸게 하세요.' }, { id: 'role', label: '권한', type: 'pick', value: 'consultant', options: roles }, { id: 'dept', label: '부서' }], check: (v) => app.host.addUser(v) })) load(); };
  const edit = async (u) => {
    if (await app.form({ title: `${u.name} 계정`, fields: [{ id: 'name', label: '이름', value: u.name, need: true }, { id: 'dept', label: '부서', value: u.dept }, { id: 'role', label: '권한', type: 'pick', value: u.role, options: roles }, { id: 'password', label: '새 비밀번호', type: 'password', auto: 'new-password', hint: '바꿀 때만 적으세요. 바꾸면 다른 기기에서 로그아웃됩니다.' }, { id: 'off', label: '사용 중지', type: 'check', value: u.off }], check: (v) => app.host.setUser(u.id, v) })) load();
  };
  return h('main', { class: 'page' }, h('div', { class: 'page-head' }, h('h1', null, '계정 관리'), h('div', { class: 'acts' }, Btn({ kind: 'main', icon: 'plus', onclick: add }, '계정 만들기'))),
    h('p', { class: 'dim' }, '컨설턴트 계정을 여기서 만듭니다. 현업은 프로젝트마다 초대 링크로 들어오게 하는 편이 간단합니다.'),
    !s.list ? Busy('불러오는 중') : h('div', { class: 'tablebox' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ['이름', '아이디', '권한', '부서', '상태', ''].map((t) => h('th', null, t)))),
      h('tbody', null, s.list.map((u) => h('tr', { key: u.id, class: cx(u.off && 'off') }, h('td', null, u.name), h('td', null, u.login), h('td', null, ROLES[u.role]), h('td', null, u.dept), h('td', null, u.off ? '중지' : '사용 중'), h('td', { class: 'end' }, Btn({ kind: 'bare', onclick: () => edit(u) }, '고치기'))))))));
}

export function Password(app) {
  return h('main', { class: 'page narrow' }, h('h1', null, '비밀번호 바꾸기'), Form(app, 'password', { ok: '바꾸기', send: async (v) => { if (v.password !== v.again) throw new Error('새 비밀번호 두 칸이 서로 다릅니다.'); await app.host.password(v); app.toast('비밀번호를 바꿨습니다. 다른 기기에서는 로그아웃됩니다.'); app.jump('#/'); }, fields: [
    { id: 'old', label: '지금 비밀번호', type: 'password', auto: 'current-password' }, { id: 'password', label: '새 비밀번호', type: 'password', auto: 'new-password', hint: '8자 이상' }, { id: 'again', label: '새 비밀번호 한 번 더', type: 'password', auto: 'new-password' }] }));
}

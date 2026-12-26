// 데모의 시작점. 서버 앱과 같은 화면(web/js)에 브라우저 안의 창구(host.js)를 끼웁니다.
// 게시본에서는 web/의 내용이 맨 위 폴더로 옮겨지므로 화면 파일을 ../js에서 부릅니다(demo/build.js).
import { App } from '../js/app.js';
import { h, cx } from '../js/lib/dom.js';
import { Btn, icon } from '../js/parts/bits.js';
import { findByName } from '../core/views.js';
import { DemoHost, SAMPLE } from './host.js';
import { openShelf } from './shelf.js';
import { ViewerClaude } from './claude.js';
import { Engine } from './engine.js';
import { ENGINE, SEED } from './parts.js';

const HOME = `#/p/${SAMPLE}/home`;
// 예시의 업무 3건. 앞의 이름은 주소 끝에 붙여 바로 여는 데에도 씁니다. 예) …#plan
const WORK = { plan: '연간 사업계획 수립', risk: '리스크 센싱·조기경보', esg: 'ESG 데이터 수집·검증·공시' };

// ── 파일 받기 ── 페이지가 직접 내려받을 수 없어, 보는 분에게 저장할지 묻는 기능을 씁니다.
async function save(name, blob) {
  const downloads = await globalThis.claude?.use?.('downloads').catch(() => null);
  if (!downloads) throw Object.assign(new Error('이 화면에서는 파일을 받을 수 없습니다. claude.ai에 로그인해서 열면 받을 수 있습니다.'), { code: 'off' });
  try { await downloads.save({ filename: name.replace(/\.cypher$/, '.cypher.txt'), data: blob }); return true; } catch (e) {
    if (e?.code === 'declined' || e?.code === 'cancelled') return false;
    throw Object.assign(new Error('파일을 저장하지 못했습니다. 다시 시도하세요.'), { code: 'save' });
  }
}

// ── 사람 바꾸기 ──
function Who(app) {
  const { host, me } = app, be = (u) => { app.me = host.be(u); app.toast(`이제 ${u.name}${u.role === 'sme' ? '(현업)' : '(컨설턴트)'}의 화면입니다.`); };
  const reset = async () => {
    if (!await app.sure('처음 상태로 되돌리기', '이 브라우저에서 만들고 고친 프로젝트를 모두 지우고, 처음의 예시만 남깁니다.', '되돌리기')) return;
    if (await app.try(() => host.reset())) { app.memory.clear(); app.me = host.user; app.p = null; app.jump(HOME); app.toast('처음 상태로 되돌렸습니다.'); }
  };
  return [
    app.Menu({ id: 'me', cls: 'who', title: '누구의 화면으로 볼지 고르기', label: [icon('user'), h('span', null, me.role === 'sme' ? '현업' : '컨설턴트')] },
      h('div', { class: 'menu-head' }, h('b', null, '누구의 화면으로 볼까요?'), h('small', null, '고른 사람 이름으로 답과 확인이 남습니다.')),
      host.people(app).map((u) => h('button', { key: u.id, type: 'button', class: cx('who-one', u.id === me.id && 'on'), 'aria-pressed': String(u.id === me.id), onclick: () => be(u) }, h('b', null, u.name), h('small', null, u.role === 'sme' ? ['현업', u.dept].filter(Boolean).join(', ') : '컨설턴트'))),
      h('a', { class: 'split', href: '#/' }, '프로젝트 목록'),
      h('button', { type: 'button', onclick: reset }, '처음 상태로 되돌리기'),
      h('small', { class: 'menu-note' }, host.shelf.kept ? '바꾼 내용은 이 브라우저에만 저장됩니다.' : '이 브라우저에는 저장할 수 없어, 창을 닫으면 바꾼 내용이 사라집니다.')),
    h('claude-comment'), h('claude-share'),
  ];
}

// ── 둘러보기 ── 예시 프로젝트의 개요 맨 위에 한 번 보여 줍니다.
function Tour(app) {
  const { host } = app, unit = (name) => findByName(app.g, 'Unit', name)?.id;
  if (app.p.id !== SAMPLE || app.toured || app.read('tour') === 'off') return null;
  const close = () => { app.toured = true; app.write('tour', 'off'); app.draw(); };
  const asSme = () => { const u = host.people(app).find((x) => x.dept === '리스크관리팀'); if (u) app.me = host.be(u); app.go('review', unit(WORK.risk)); };
  const own = async () => { const p = await app.try(() => host.addProject({ id: 'mine', name: '내 업무 연습', goal: 'redesign' })); if (p) app.jump(`#/p/${p.id}/talk`); };
  const step = (name, line, onclick) => h('li', { key: name }, h('button', { type: 'button', class: 'linky', onclick }, name), h('small', null, line));
  return h('aside', { key: 'tour', class: 'tour', 'aria-label': '둘러보기' },
    h('p', null, '가상의 제조회사 A사의 업무 3건을 인터뷰해 정리한 예시입니다. 마음대로 고쳐도 됩니다.'),
    h('ul', null,
      step('As-Is 흐름도 보기', '승인까지 끝난 사업계획 업무를 L4에서 L7까지 봅니다.', () => app.go('map', unit(WORK.plan))),
      step('현업이 되어 확인하기', '리스크 센싱 담당의 화면으로 바꿔 맞는 것은 확인하고 틀린 곳은 고쳐 달라고 합니다.', asSme),
      step('내 업무로 AI 인터뷰 해 보기', '업무 하나를 적으면 보는 분의 Claude가 묻고, 답을 L7까지 나눕니다.', own)),
    Btn({ kind: 'bare', icon: 'close', label: '안내 닫기', onclick: close }));
}

// ── 시작 ──
async function start(was = {}) {
  const claude = new ViewerClaude(), engine = ENGINE && new Engine({ base: new URL('../lbug/', import.meta.url).href, bytes: ENGINE.bytes });
  const host = await new DemoHost({ shelf: await openShelf(), claude, engine, seed: SEED }).ready();
  Object.assign(host, { Who, Tour });
  if (was.user) host.be(was.user);
  // 이름으로 온 주소를 진짜 주소로 바꿉니다. 화면은 그 이름을 모르므로, 화면보다 먼저 듣고 바꾼 뒤에 알립니다.
  const enter = async (e) => {
    const name = location.hash.slice(1);
    if (!Object.hasOwn(WORK, name)) return;
    e?.stopImmediatePropagation();
    const id = await host.unitOf(WORK[name]);
    history.replaceState(null, '', id ? `#/p/${SAMPLE}/map/${id}` : HOME);
    if (e) dispatchEvent(new HashChangeEvent('hashchange'));
  };
  addEventListener('hashchange', enter);
  if (was.hash) history.replaceState(null, '', was.hash); else await enter();
  if (!location.hash) history.replaceState(null, '', HOME);
  const app = new App({ host, root: document.getElementById('app') });
  host.save = async (name, blob) => { if (await save(name, blob)) app.toast('파일을 저장했습니다.'); }; // 저장 창 없이 바로 저장되기도 합니다
  for (const [key, text] of Object.entries(was.says || {})) app.memory.set(key, { text });
  document.getElementById('wait').hidden = true;
  await app.start();
  claude.changed = (state) => { app.ai = state; app.draw(); };
  claude.find();
  // 새 버전이 올라와 화면이 바뀔 때, 보던 곳과 적던 답을 이어 줍니다.
  globalThis.claude?.hot?.snapshot(() => ({ hash: location.hash, user: host.user, says: Object.fromEntries([...app.memory].filter(([k, v]) => k.startsWith('say:') && v?.text).map(([k, v]) => [k, v.text])) }));
}
const go = (was) => start(was || {}).catch((e) => { console.error(e); document.getElementById('wait').textContent = '데모를 열지 못했습니다. 화면을 새로 고쳐 보세요.'; });
const hot = globalThis.claude?.hot;
if (hot?.ready) hot.ready(go); else go(hot?.data);

// 구성원과 초대: 컨설턴트를 붙이고, 현업에게 초대 링크를 보냅니다.
import { h, cx } from '../lib/dom.js';
import { Btn, Busy, Empty, Note, day, when } from '../parts/bits.js';
import { ROLES } from '../../core/schema.js';

export function People(app) {
  const s = app.keep(`people:${app.p.id}`, () => ({ data: null }));
  const load = async () => { const [r, u] = await Promise.all([app.try(() => app.host.people(app.p.id)), app.try(() => app.host.users())]); if (r) Object.assign(s, { data: r, users: u?.users || [] }); app.draw(); };
  if (s.at !== app.spotNo) { s.at = app.spotNo; load(); }
  const base = (app.url || location.origin).replace(/\/$/, ''), link = (token) => `${base}/#/join/${token}`;
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); app.toast('초대 링크를 복사했습니다. 메일이나 메신저로 보내세요.'); } catch { app.toast('자동으로 복사하지 못했습니다. 링크를 길게 누르거나 끌어서 복사하세요.', { bad: true }); } };
  const show = (name, token) => app.form({ title: `${name} 님 초대 링크`, wide: true, ok: '', text: '이 링크를 가진 사람은 아이디 없이 들어와 이 프로젝트를 보고, 답하고, 확인할 수 있습니다. 본인에게만 보내세요. 이 창을 닫으면 링크를 다시 볼 수 없고, 새로 만들어야 합니다.', body: () => h('div', { class: 'invite-link' }, h('input', { class: 'field', readonly: true, value: link(token), 'aria-label': '초대 링크', onfocus: (e) => e.target.select() }), Btn({ kind: 'main', icon: 'link', onclick: () => copy(link(token)) }, '복사')) });
  const invite = async () => {
    let made;
    const v = await app.form({ title: '현업 초대', ok: '링크 만들기', fields: [{ id: 'name', label: '이름', need: true, hint: '답변과 확인 기록에 이 이름이 남습니다.' }, { id: 'dept', label: '부서', list: app.g.all('Org').map((o) => o.name) }, { id: 'days', label: '링크 기간', type: 'pick', value: '14', options: [['7', '7일'], ['14', '14일'], ['30', '30일'], ['90', '90일']] }], check: async (x) => { made = await app.host.invite(app.p.id, { name: x.name, dept: x.dept, days: Number(x.days) }); return x; } });
    if (v) { load(); show(v.name, made.token); }
  };
  const again = async (i) => { const r = await app.try(() => app.host.setInvite(app.p.id, i.id, { days: 14 })); if (r) { load(); show(i.name, r.token); } };
  const stop = async (i) => { if (await app.sure('초대 거두기', `${i.name} 님은 이 링크로 더 들어올 수 없습니다. 남긴 답변과 기록은 그대로 있습니다.`, '거두기') && await app.try(() => app.host.setInvite(app.p.id, i.id, { off: true }))) load(); };
  const members = s.data?.members || [], other = (s.users || []).filter((u) => !u.off && !members.some((m) => m.id === u.id));
  const addMember = async () => { const v = await app.form({ title: '구성원 추가', ok: '추가', fields: [{ id: 'user', label: '계정', type: 'pick', value: other[0].id, options: other.map((u) => [u.id, `${u.name} (${ROLES[u.role]})`]) }] }); if (v && await app.try(() => app.host.member(app.p.id, v.user, true))) load(); };
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(base).hostname);
  return h('main', { class: 'page' }, h('h1', null, '구성원과 초대'), !s.data ? Busy('불러오는 중') : [
    h('section', { key: 'i' }, h('div', { class: 'page-head' }, h('h2', null, '현업 초대'), !app.locked && Btn({ kind: 'main', icon: 'plus', onclick: invite }, '현업 초대')), local && Note({}, '지금 서버 주소가 이 컴퓨터 전용(localhost)이라, 다른 사람은 링크를 열 수 없습니다. README의 ‘다른 사람과 함께 쓰기’를 보세요.'),
      s.data.invites.length ? h('div', { class: 'tablebox' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ['이름', '부서', '상태', '처음 들어온 때', ''].map((t, i) => h('th', { key: i }, t)))), h('tbody', null, s.data.invites.map((i) => { const dead = i.off || new Date(i.expiresAt) < new Date(); return h('tr', { key: i.id, class: cx(dead && 'off') }, h('td', null, i.name), h('td', null, i.dept), h('td', null, i.off ? '거둠' : dead ? '기간 지남' : `${day(i.expiresAt)}까지`), h('td', null, i.usedAt ? when(i.usedAt) : '아직 없음'), h('td', { class: 'end' }, !app.locked && [Btn({ key: 'a', kind: 'bare', onclick: () => again(i) }, '새 링크'), !dead && Btn({ key: 's', kind: 'bare', onclick: () => stop(i) }, '거두기')])); })))) : Empty({ title: '아직 초대한 현업이 없습니다.' }, h('p', null, '초대 링크를 받은 분은 아이디 없이 들어와 인터뷰에 답하고 초안을 확인합니다.'))),
    h('section', { key: 'm' }, h('div', { class: 'page-head' }, h('h2', null, '계정으로 들어오는 구성원'), other.length ? Btn({ icon: 'plus', onclick: addMember }, '구성원 추가') : null), !members.length ? h('p', { class: 'dim' }, '따로 추가한 구성원이 없습니다. 관리자는 추가하지 않아도 모든 프로젝트를 봅니다.') : h('div', { class: 'tablebox' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ['이름', '권한', '부서', ''].map((t, i) => h('th', { key: i }, t)))), h('tbody', null, members.map((m) => h('tr', { key: m.id }, h('td', null, m.name), h('td', null, ROLES[m.role]), h('td', null, m.dept), h('td', { class: 'end' }, m.id !== app.me.id && Btn({ kind: 'bare', onclick: async () => { if (await app.try(() => app.host.member(app.p.id, m.id, false))) load(); } }, '빼기')))))))),
  ]);
}

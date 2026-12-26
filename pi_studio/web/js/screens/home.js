// 개요: 지금 할 일, 업무마다의 진행 상황, 업무끼리 주고받는 데이터, 최근 변경
import { h, cx } from '../lib/dom.js';
import { Btn, Go, Empty, Progress, Name, when, num } from '../parts/bits.js';
import { projectFields } from './door.js';
import { tidyNames } from '../parts/names.js';
import { newInterview } from './talk.js';
import { GOALS } from '../../core/schema.js';
import { ancestorsOf, progressOf, levelCounts, kidIds, levelNames } from '../../core/views.js';
import { openFindings } from '../../core/validate.js';
import { processLinks } from '../../core/analyze.js';
import { todoOf, processesOf, interviewsOf } from '../../core/todo.js';
import { coverageRate, readCoverage } from '../../core/interview.js';

export function Home(app) {
  const g = app.g, meta = g.node('project') || {}, goal = GOALS[meta.goal], todo = todoOf(g, app.me), list = processesOf(g);
  return h('main', { class: 'page home' },
    app.host.Tour?.(app),
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, meta.name || app.p.info.name), h('p', { class: 'lead' }, [meta.client, goal && `${goal.name}: ${goal.line}`].filter(Boolean).join('. ')), meta.scope && h('p', { class: 'dim' }, meta.scope)),
      app.lead && !app.locked && h('div', { class: 'acts' }, Btn({ icon: 'pen', onclick: () => editProject(app) }, '프로젝트 정보'), g.all('Org').length + g.all('System').length ? Btn({ onclick: () => tidyNames(app) }, '부서·시스템 이름') : null, Btn({ kind: list.length ? 'line' : 'main', icon: 'plus', onclick: () => newInterview(app) }, '업무와 인터뷰 추가'))),
    list.length ? [
      Todo(app, todo),
      h('section', { key: 'work' }, h('h2', null, '업무'), h('ul', { class: 'works' }, list.map((u) => WorkRow(app, u)))),
      h('div', { key: 'two', class: 'two' }, Links(app), Recent(app)),
    ] : Empty({ title: '아직 다룰 업무가 없습니다.' }, h('p', null, app.lead ? '인터뷰할 업무(L3)를 하나 정하면, AI가 담당자에게 순서대로 물어보고 답을 L7까지 나눕니다.' : '컨설턴트가 인터뷰를 만들면 여기에 할 일이 나타납니다.'), app.lead && !app.locked && Btn({ kind: 'main', onclick: () => newInterview(app) }, '첫 업무와 인터뷰 만들기')));
}

async function editProject(app) {
  const m = app.g.node('project'), names = levelNames(app.g), was = { name: m.name, client: m.client, goal: m.goal, scope: m.scope, levelNames: m.levelNames };
  const v = await app.form({ title: '프로젝트 정보', wide: true, fields: [...projectFields(m), ...names.map((n, i) => ({ id: `l${i}`, label: `L${i + 1} 이름`, value: n }))].map((f) => (f.id[0] === 'l' && /^l\d$/.test(f.id) ? { ...f, half: true } : f)) });
  if (!v) return;
  await app.cmd('project.set', { was, props: { name: v.name, client: v.client, goal: v.goal, scope: v.scope, levelNames: JSON.stringify(names.map((n, i) => v[`l${i}`].trim() || n)) } });
}

function Todo(app, todo) {
  return h('section', { key: 'todo', class: 'todo' }, h('h2', null, '지금 할 일'),
    todo.length ? h('ul', null, todo.slice(0, 8).map((t) => h('li', { key: t.key }, h('span', null, t.text), t.kind === 'new' ? Btn({ onclick: () => newInterview(app, t.unit) }, t.act) : Go({ cls: 'btn line', href: app.link(...t.to) }, t.act))))
      : h('p', { class: 'dim' }, app.lead ? '남은 일이 없습니다. 산출물 화면에서 업무 정의서와 흐름도를 받을 수 있습니다.' : '지금은 확인하거나 답할 것이 없습니다.'));
}

function WorkRow(app, u) {
  const g = app.g, up = ancestorsOf(g, u.id).map((x) => x.name).join(' › '), split = kidIds(g, u.id).length > 0, c = levelCounts(g, u.id), found = openFindings(g, u.id);
  const bad = found.filter((f) => f.level === 'error').length, warn = found.filter((f) => f.level === 'warn').length, talks = interviewsOf(g, u.id);
  const rate = talks.length ? Math.round(Math.max(...talks.map((v) => coverageRate(g.node('project')?.goal, readCoverage(v)))) * 100) : 0;
  return h('li', { key: u.id, class: 'work' },
    h('div', { class: 'work-name' }, h('small', null, up), h('a', { href: app.link('map', u.id) }, h('b', null, u.name)), h('p', { class: 'dim' }, talks.length ? `인터뷰 ${rate}% 파악${talks[0].person ? `, ${talks.map((v) => v.person).filter(Boolean).join(', ')}` : ''}` : '인터뷰 없음')),
    h('div', { class: 'work-size' }, split ? [4, 5, 6, 7].map((l) => h('span', { key: l }, h('i', null, `L${l}`), h('b', null, num(c[l])))) : h('span', { class: 'dim' }, '아직 나누지 않음')),
    h('div', { class: 'work-progress' }, split ? Progress({ count: progressOf(g, u.id) }) : null),
    h('div', { class: 'work-found' }, app.lead && split && (bad + warn ? h('a', { href: app.link('review', u.id, { tab: 'check' }), class: cx(bad && 'bad') }, [bad && `오류 ${bad}`, warn && `확인 필요 ${warn}`].filter(Boolean).join(', ')) : h('span', { class: 'dim' }, '검증 문제 없음'))),
    h('div', { class: 'work-acts' }, split ? Go({ cls: 'btn line', href: app.link('map', u.id) }, '흐름도') : talks[0] ? Go({ cls: 'btn line', href: app.link('talk', talks[0].id) }, '인터뷰') : null));
}

function Links(app) {
  const g = app.g, rows = new Map();
  for (const l of processLinks(g)) { const k = `${l.from}>${l.to}`; if (!rows.has(k)) rows.set(k, { from: l.from, to: l.to, data: [] }); rows.get(k).data.push(l.data); }
  return h('section', { key: 'links' }, h('h2', null, '업무끼리 주고받는 데이터'),
    rows.size ? h('ul', { class: 'flows' }, [...rows.values()].map((r) => h('li', { key: `${r.from}${r.to}` }, h('span', { class: 'flow-from' }, g.node(r.from).name), h('span', { class: 'flow-data' }, r.data.map((d) => h('a', { key: d, href: app.link('data', d) }, Name({ g, node: g.node(d) })))), h('span', { class: 'flow-to' }, g.node(r.to).name))))
      : h('p', { class: 'dim' }, '한 업무의 Output이 다른 업무의 Input으로 이어지면 여기에 나타납니다.'));
}

// 최근 변경. 화면을 열 때와 내용이 바뀔 때마다 다시 받습니다.
export function useHistory(app, key, limit) {
  const p = app.p, s = app.keep(`${p.id}:${key}`, () => ({ list: null, seq: -1, end: false }));
  if (s.seq !== p.seq && !s.busy) {
    s.busy = true;
    app.host.history(p.id, { limit }).then((r) => { s.list = r.changes; s.end = r.changes.length < limit; s.seq = p.seq; }, () => { s.list ||= []; s.seq = p.seq; }).finally(() => { s.busy = false; app.draw(); });
  }
  s.more = async () => {
    if (s.busy || s.end || !s.list?.length) return;
    s.busy = true;
    const r = await app.try(() => app.host.history(p.id, { limit, before: s.list.at(-1).seq }));
    if (r) { s.list = [...s.list, ...r.changes]; s.end = r.changes.length < limit; }
    s.busy = false; app.draw();
  };
  return s;
}

function Recent(app) {
  const s = useHistory(app, 'recent', 7);
  return h('section', { key: 'recent' }, h('h2', null, '최근 변경'), h('ul', { class: 'recent' }, (s.list || []).slice(0, 7).map((c) => h('li', { key: c.seq }, h('span', null, c.label), h('small', null, `${c.author}, ${when(c.at)}`)))), h('p', null, h('a', { href: app.link('review', '', { tab: 'history' }) }, '수정 이력 모두 보기')));
}

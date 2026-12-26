// 프로세스: 왼쪽 업무 구조, 가운데 흐름도·연결도·정의표, 오른쪽 정의
import { h, cx } from '../lib/dom.js';
import { Btn, Code, Empty, Mark, Name, Progress, Tabs, Lv, icon } from '../parts/bits.js';
import { Tree } from '../parts/tree.js';
import { MapView, StepList, ContextView, Legend } from '../parts/mapview.js';
import { UnitPanel } from '../parts/unit.js';
import { newInterview, addOutline, StartHere } from './talk.js';
import { savePicture } from './files.js';
import { mapOf } from '../../core/map.js';
import { contextOf } from '../../core/context.js';
import { ancestorsOf, kidIds, kidsOf, underIds, orgOf, systemsOf, statusOf, levelNames, progressOf, atLevel } from '../../core/views.js';
import { ioOf } from '../../core/links.js';
import { processesOf } from '../../core/todo.js';
import { interviewsOf } from '../../core/interview.js';

const VIEWS = [{ id: 'flow', name: '흐름도' }, { id: 'link', name: '연결·데이터' }, { id: 'table', name: '정의표' }];

export function Process(app, id, q) {
  const g = app.g, list = processesOf(g), kept = app.keep(`map:${app.p.id}`, () => ({ root: '', data: false, level: {}, shut: innerWidth < 1240 }));
  if (!g.all('Unit').length) return h('main', { class: 'page' }, h('h1', null, '프로세스'), Empty({ title: '아직 업무가 없습니다.' }, h('p', null, app.lead ? '업무를 하나 정해 인터뷰를 시작하세요.' : '컨설턴트가 업무를 추가하면 여기에 나타납니다.'), StartHere(app)));
  if (id && !g.is(id, 'Unit')) return h('main', { class: 'page' }, Empty({ title: '지워졌거나 없는 업무입니다.' }, h('p', null, h('a', { href: app.link('map') }, '프로세스 화면으로'))));

  // 주소의 업무에 하위가 있으면 그 안을 펼치고, 없으면 그 업무가 든 묶음을 펼쳐 보여 줍니다.
  const start = id || (g.is(kept.root, 'Unit') ? kept.root : (list.find((u) => kidIds(g, u.id).length) || list[0] || g.all('Unit')[0]).id);
  const root = kidIds(g, start).length || g.node(start).level < 4 ? start : ancestorsOf(g, start).at(-1).id;
  kept.root = root;
  const top = g.node(root), view = q.view || 'flow', sel = q.sel && g.is(q.sel, 'Unit') ? q.sel : start !== root ? start : '';
  const shown = sel || root, deepest = Math.max(top.level, ...underIds(g, root).map((x) => g.node(x).level));
  const levels = [4, 5, 6, 7].filter((l) => l > top.level && l <= deepest), level = levels.includes(kept.level[root]) ? kept.level[root] : top.level === 3 && levels.includes(5) ? 5 : levels[0];
  const to = (more) => app.link('map', root, { view: view === 'flow' ? '' : view, sel, ...more });
  const pick = (x) => { if (x) kept.shut = false; app.jump(to({ sel: x }), true); }, enter = (x) => { if (kidIds(g, x).length) app.jump(app.link('map', x, { view: view === 'flow' ? '' : view })); };
  const names = levelNames(g), up = ancestorsOf(g, root);

  const wide = !app.small && !sel && (view === 'table' || kept.shut), shut = () => { kept.shut = true; if (sel) pick(''); else app.draw(); };
  const open = wide && view !== 'table' ? Btn({ key: 'open', cls: 'open-def', icon: 'doc', onclick: () => { kept.shut = false; app.draw(); } }, '정의 보기') : null;
  const tools = view === 'flow' && levels.length ? h('div', { key: 'tools', class: 'canvas-tools' },
    Tabs({ cls: 'small', label: '펼칠 단계', list: levels.map((l) => ({ id: l, name: `L${l}`, title: names[l - 1] })), on: level, pick: (l) => { kept.level[root] = l; app.draw(); } }),
    h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: kept.data, onchange: (e) => { kept.data = e.target.checked; app.draw(); } }), h('span', null, '데이터 표시')),
    app.small ? h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: !!kept.draw, onchange: (e) => { kept.draw = e.target.checked; app.draw(); } }), h('span', null, '그림으로')) : null,
    !app.small && app.Menu({ id: 'save-map', title: '이 그림 받기', label: [icon('save'), '받기'] }, h('button', { type: 'button', onclick: () => savePicture(app, 'png', mapOf(g, root, level, { data: kept.data })) }, 'PNG 그림'), h('button', { type: 'button', onclick: () => savePicture(app, 'svg', mapOf(g, root, level, { data: kept.data })) }, 'SVG 그림(파워포인트에서 편집 가능)'))) : null;

  const canvas = !kidIds(g, root).length ? Blank(app, top)
    : top.level < 3 ? Group(app, top)
      : view === 'link' ? h('div', { key: 'link', class: 'canvas-body scroll' }, ContextView(app, { model: contextOf(g, shown), pick: (b) => (b.kind === 'data' ? app.go('data', b.id) : b.kind === 'unit' ? app.jump(app.link('map', b.id, { view: 'link' })) : null) }), contextOf(g, shown).empty && h('p', { class: 'dim pad' }, '아직 적힌 데이터가 없습니다. 오른쪽 정의에서 Input과 Output을 추가하세요.'))
        : view === 'table' ? h('div', { key: 'table', class: 'canvas-body scroll' }, DefTable(app, root, sel, pick))
          : flowOr(app, { g, root, level, kept, sel, pick, enter });

  return h('main', { class: cx('process', app.small && q.sel && 'has-panel', wide && 'wide', kept.tree && 'tree-open') },
    !app.small && h('aside', { class: 'side-tree' }, Btn({ kind: 'bare', cls: 'tree-close', icon: 'close', onclick: () => { kept.tree = false; app.draw(); } }, '업무 구조 접기'), Tree(app, { sel: shown, link: (u) => app.link('map', u.id, { view: view === 'flow' ? '' : view }) }), app.lead && !app.locked && h('div', { class: 'side-end' }, Btn({ kind: 'bare', icon: 'plus', onclick: () => newInterview(app) }, '업무와 인터뷰 추가'))),
    h('section', { class: 'canvas' },
      h('div', { class: 'canvas-head' },
        !app.small && Btn({ kind: 'bare', cls: 'tree-btn', icon: 'menu', onclick: () => { kept.tree = true; app.draw(); } }, '업무 구조'),
        app.small ? h('select', { class: 'field', 'aria-label': '업무 고르기', value: root, onchange: (e) => app.jump(app.link('map', e.target.value)) }, optionsOf(g).map(([v, name]) => h('option', { key: v, value: v }, name)))
          : h('nav', { class: 'crumbs', 'aria-label': '위치' }, up.map((u) => [h('a', { key: u.id, href: app.link('map', u.id, { view: view === 'flow' ? '' : view }) }, u.name), h('i', { key: `${u.id}i` }, '›')]), h('b', null, Lv(top.level), ' ', top.name)),
        h('div', { class: 'canvas-bar' }, top.level >= 3 && kidIds(g, root).length ? Tabs({ label: '보기', list: VIEWS, on: view, pick: (v) => app.jump(to({ view: v === 'flow' ? '' : v })) }) : null, tools, open)),
      canvas, view === 'flow' && levels.length && !app.small && top.level >= 3 ? Legend({ map: mapOf(g, root, level, { data: kept.data }), data: kept.data }) : null),
    app.small ? q.sel && h('aside', { class: 'side-panel sheet' }, UnitPanel(app, sel, { close: () => pick('') })) : !wide && h('aside', { class: 'side-panel' }, UnitPanel(app, shown, { close: shut })),
    app.small && !q.sel && h('div', { class: 'phone-def' }, Btn({ onclick: () => pick(root) }, `‘${top.name}’ 정의 보기`)));
}

function flowOr(app, { g, root, level, kept, sel, pick, enter }) {
  const box = sel && (atLevel(g, sel, level) || g.node(sel)), map = mapOf(g, root, level, { data: kept.data });
  if (!map) return h('div', { key: 'none', class: 'canvas-body' }, Empty({ title: `L${level}까지 나눈 업무가 없습니다.` }));
  const on = map.boxes.some((b) => b.id === sel) ? sel : box && map.boxes.some((b) => b.id === box.id) ? box.id : '';
  if (app.small && !kept.draw) return h('div', { key: 'list', class: 'canvas-body' }, StepList(app, { map, sel: on, pick, g }));
  return h('div', { key: 'map', class: 'canvas-body' }, MapView(app, { map, sel: on, pick, enter, pickData: (d) => app.go('data', d) }));
}

function optionsOf(g) {
  const out = [];
  const walk = (u) => { if (u.level <= 6 && (kidIds(g, u.id).length || u.level < 4)) { out.push([u.id, `${'  '.repeat(u.level - 1)}${u.name}`]); if (u.level < 5) kidsOf(g, u.id).forEach(walk); } };
  g.all('Unit').filter((u) => u.level === 1).forEach(walk);
  return out;
}

// 아직 나누지 않은 업무
function Blank(app, u) {
  const talk = u.level === 3 ? interviewsOf(app.g, u.id)[0] : null, can = !app.locked && (app.lead || u.level >= 4);
  return h('div', { key: 'blank', class: 'canvas-body' }, Empty({ title: `‘${u.name}’은(는) 아직 나누지 않았습니다.` },
    h('p', null, talk ? '인터뷰를 마치면 AI가 답변을 근거로 L7까지 나눕니다. 직접 넣을 수도 있습니다.' : '인터뷰를 하거나, 이미 정리된 목록이 있으면 텍스트로 넣을 수 있습니다.'),
    h('div', { class: 'acts' }, talk ? h('a', { class: 'btn main', href: app.link('talk', talk.id) }, '인터뷰로 가기') : u.level === 3 && app.lead && can && Btn({ kind: 'main', onclick: () => newInterview(app, u.id) }, '인터뷰 만들기'), can && Btn({ onclick: () => addOutline(app, u.id) }, '텍스트로 넣기'))));
}

// L1·L2: 안에 든 업무 목록
function Group(app, u) {
  const g = app.g, rows = underIds(g, u.id).map((x) => g.node(x)).filter((x) => x.level === 3);
  return h('div', { key: 'group', class: 'canvas-body scroll pad' }, h('ul', { class: 'group-list' }, rows.map((p) => h('li', { key: p.id }, h('a', { href: app.link('map', p.id) }, Code(g, p.id), ' ', h('b', null, p.name)), h('p', { class: 'dim small' }, ancestorsOf(g, p.id).map((x) => x.name).join(' › ')), Progress({ count: progressOf(g, p.id) })))));
}

// 정의표: 산출물의 업무 정의서와 같은 모양
export function DefTable(app, root, sel, pick, { limit = 400 } = {}) {
  const g = app.g, names = levelNames(g), ids = underIds(g, root).filter((x) => x !== root), show = ids.slice(0, limit), base = g.node(root).level;
  const datas = (list) => h('ul', { class: 'cells' }, list.map((d) => h('li', { key: d.id }, h('a', { href: app.link('data', d.id), onclick: (e) => e.stopPropagation() }, d.name))));
  return h('div', null, h('table', { class: 'table def-table' }, h('thead', null, h('tr', null, ['번호', '업무', '담당', '시스템', 'Input', '공유', 'Output', '시간'].map((t) => h('th', { key: t }, t)))),
    h('tbody', null, show.map((x) => {
      const u = g.node(x), leaf = !kidIds(g, x).length, io = leaf || u.level === 6 ? ioOf(g, x) : null, shared = new Set(io?.shared.map((r) => r.data.id)), org = orgOf(g, x);
      return h('tr', { key: x, class: cx(`l${u.level}`, x === sel && 'on'), onclick: () => pick(x) },
        h('td', { class: 'code' }, Code(g, x)), h('td', { class: 'what', style: { 'padding-left': `${8 + (u.level - base - 1) * 16}px` } }, h('button', { type: 'button', class: 'plain', onclick: (e) => { e.stopPropagation(); pick(x); } }, Name({ g, node: u })), u.kind === 'decision' && h('small', null, ' 판단'), ' ', Mark({ status: statusOf(g, x) })),
        h('td', { class: cx(org?.via !== 'own' && 'dim') }, org?.node.name || h('span', { class: 'bad' }, '미정')), h('td', null, systemsOf(g, x, u.level >= 6).map((s) => s.name).join(', ')),
        h('td', null, io && datas(io.input.filter((r) => !shared.has(r.data.id)).map((r) => r.data))), h('td', null, io && datas(io.shared.map((r) => r.data))), h('td', null, io && datas(io.output.filter((r) => !shared.has(r.data.id)).map((r) => r.data))), h('td', null, u.effort, u.wait && h('small', { class: 'block' }, `대기 ${u.wait}`)));
    }))), ids.length > limit && h('p', { class: 'dim pad' }, `${ids.length}개 가운데 ${limit}개까지 보여 줍니다. 단계를 하나 골라 들어가면 모두 볼 수 있습니다.`), h('p', { class: 'dim small pad' }, `L${base + 1} ${names[base]}부터 차례대로입니다. 데이터는 태스크(L6)와 스텝(L7)에 적힌 것입니다.`));
}

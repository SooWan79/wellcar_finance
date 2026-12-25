// 그래프 분석: 영향 범위, 두 항목 사이의 길, 공유 데이터, 부서 간 인계, 되돌이, 수작업 구간, 직접 질의
import { h, cx } from '../lib/dom.js';
import { Btn, Code, Empty, Busy, num } from '../parts/bits.js';
import { Shape } from '../parts/mapview.js';
import { reachOf, pathBetween, processLinks, sharedRank, handoffs, loops, manualSpans, issueSpots, systemUse, around, CYPHER, EXAMPLES } from '../../core/analyze.js';
import { processOf, orgOf, codeOf, pathOf, shortCode, systemsOf } from '../../core/views.js';
import { textWidth, clip } from '../../core/text.js';
import { josa } from '../../core/words.js';

const KINDS = [
  { id: 'ahead', group: '따라가기', name: '바뀌면 영향받는 곳', line: '고른 업무나 데이터가 바뀌거나 늦어지면 어디까지 번지는지, 데이터가 흐르는 방향으로 따라갑니다.', pick: 1 },
  { id: 'back', group: '따라가기', name: '거슬러 올라가기', line: '고른 업무나 데이터가 무엇을 바탕으로 만들어졌는지 거꾸로 따라갑니다.', pick: 1 },
  { id: 'path', group: '따라가기', name: '두 항목 사이의 길', line: '두 업무나 데이터가 무엇을 거쳐 이어지는지 가장 짧은 길을 찾습니다.', pick: 2 },
  { id: 'around', group: '따라가기', name: '바로 이어진 것', line: '부서나 시스템까지, 고른 것과 한 걸음에 이어진 모든 관계를 봅니다.', pick: 1, any: true },
  { id: 'links', group: '데이터', name: '업무 사이에 오가는 데이터', line: '한 업무(L3)에서 만들어 다른 업무(L3)가 받아 쓰는 데이터입니다. 한쪽을 바꿀 때 함께 협의할 곳입니다.' },
  { id: 'shared', group: '데이터', name: '여러 곳이 쓰는 데이터', line: '많은 부서가 만지는 데이터일수록 기준과 원본을 먼저 정해야 합니다.' },
  { id: 'hand', group: '개선 기회', name: '부서가 바뀌는 자리', line: '일이 다른 부서로 넘어가는 곳입니다. 건네는 데이터가 적혀 있지 않은 자리는 누락과 대기가 생기기 쉽습니다.' },
  { id: 'loop', group: '개선 기회', name: '되돌아가는 흐름', line: '반려나 재작업으로 앞 단계로 돌아가는 곳과, 그때 다시 거치는 업무입니다.' },
  { id: 'manual', group: '개선 기회', name: '손으로 하는 구간', line: '수작업 태스크가 이어진 구간입니다. 길게 이어질수록 자동화 효과가 큽니다.' },
  { id: 'issue', group: '개선 기회', name: '문제점이 몰린 곳', line: '인터뷰에서 나온 문제점이 많은 액티비티(L5)입니다.' },
  { id: 'system', group: '개선 기회', name: '시스템 쓰임', line: '시스템마다 쓰는 업무와 부서, 원본으로 두는 데이터입니다.' },
];

export function Analyze(app, _id, q) {
  const g = app.g, lead = app.lead && app.host.cypher && (!app.store?.shared || app.me.role === 'admin'), kind = q.kind === 'cypher' && lead ? { id: 'cypher', name: '직접 질의', line: '그래프DB에 Cypher로 직접 물어봅니다. 읽기만 할 수 있습니다.' } : KINDS.find((k) => k.id === q.kind) || KINDS[4];
  if (!g.all('Data').length) return h('main', { class: 'page' }, h('h1', null, '그래프 분석'), Empty({ title: '분석할 내용이 아직 없습니다.' }, h('p', null, '업무를 나누고 데이터가 이어지면 영향 범위와 연결을 볼 수 있습니다.')));
  const to = (more) => app.link('graph', '', { kind: kind.id, ...more }), of = g.node(q.of), by = g.node(q.by), groups = [...new Set(KINDS.map((k) => k.group))];
  const nav = app.small ? h('select', { class: 'field', 'aria-label': '분석 고르기', value: kind.id, onchange: (e) => app.jump(app.link('graph', '', { kind: e.target.value })) }, groups.map((n) => h('optgroup', { key: n, label: n }, KINDS.filter((k) => k.group === n).map((k) => h('option', { key: k.id, value: k.id }, k.name)))), lead && h('option', { value: 'cypher' }, '직접 질의'))
    : [groups.map((n) => h('div', { key: n }, h('h2', null, n), h('ul', null, KINDS.filter((k) => k.group === n).map((k) => h('li', { key: k.id }, h('a', { href: app.link('graph', '', { kind: k.id, of: k.pick && of ? q.of : '' }), class: cx(k.id === kind.id && 'on') }, k.name)))))), lead && h('div', { key: 'c' }, h('h2', null, '그래프DB'), h('ul', null, h('li', null, h('a', { href: app.link('graph', '', { kind: 'cypher' }), class: cx(kind.id === 'cypher' && 'on') }, '직접 질의'))))];
  const view = { ahead: () => Reach(app, of, 'ahead'), back: () => Reach(app, of, 'back'), path: () => Way(app, of, by), around: () => Around(app, of), links: () => Links(app), shared: () => Shared(app), hand: () => Hand(app), loop: () => Loop(app), manual: () => Manual(app), issue: () => IssueList(app), system: () => Systems(app), cypher: () => Console(app) }[kind.id];
  return h('main', { class: 'analyze' }, h('aside', { class: 'side-nav' }, nav), h('section', { class: 'analyze-main' }, h('h1', null, kind.name), h('p', { class: 'lead' }, kind.line),
    kind.pick && h('div', { class: 'filters' }, Picker(app, 'of', kind.pick === 2 ? '시작' : kind.any ? '업무, 데이터, 부서, 시스템' : '업무나 데이터', of, (n) => app.jump(to({ of: n, by: q.by })), kind.any), kind.pick === 2 && Picker(app, 'by', '도착', by, (n) => app.jump(to({ of: q.of, by: n })))),
    kind.pick && !(of && (kind.pick === 1 || by)) ? Starters(app, kind, to) : view(), kind.id !== 'cypher' && (lead || (app.lead && !app.host.cypher)) && Same(app, kind.id, of, by)));
}

// 무엇부터 볼지 모를 때 고를 만한 것. 업무 사이를 오가거나 여러 부서가 쓰는 데이터를 앞에 둡니다.
function Starters(app, kind, to) {
  const g = app.g, uniq = (list) => [...new Set(list)], cross = uniq(processLinks(g).map((r) => r.data)), shared = sharedRank(g).map((r) => r.data), finals = g.all('Data').filter((d) => d.isFinal).map((d) => d.id), name = (id) => g.node(id).name;
  const rows = kind.id === 'path' ? cross.flatMap((d) => finals.map((f) => ({ d, f, way: d !== f && pathBetween(g, d, f) }))).filter((r) => r.way?.kind === 'flow' && r.way.steps.length > 3).sort((a, b) => b.way.steps.length - a.way.steps.length).filter((r, i, all) => all.findIndex((x) => x.d === r.d) === i).slice(0, 5).map((r) => ({ key: r.d + r.f, text: `${name(r.d)}에서 ${name(r.f)}까지`, go: { of: r.d, by: r.f } }))
    : uniq(kind.id === 'back' ? [...finals, ...cross] : kind.id === 'around' ? [...shared.slice(0, 3), ...systemUse(g).slice(0, 2).map((r) => r.system), ...cross] : [...cross, ...shared]).slice(0, 7).map((id) => ({ key: id, text: name(id), go: { of: id } }));
  return h('div', { class: 'starters' }, h('p', null, kind.pick === 2 ? '시작과 도착을 고르거나, 아래에서 하나를 눌러 보세요.' : '위에서 이름을 고르거나, 아래에서 하나를 눌러 보세요.'), h('div', { class: 'hints' }, rows.map((r) => h('a', { key: r.key, class: 'hint', href: to(r.go) }, r.text))));
}

// 이름을 적어 고르는 칸
function Picker(app, key, label, now, pick, any = false) {
  const g = app.g, list = g.memo(`pick:${any}`, () => new Map([...g.all('Data').map((d) => [`${d.name} (데이터)`, d.id]), ...g.all('Unit').filter((u) => u.level >= 3).map((u) => [`${codeOf(g, u.id)} ${u.name}`, u.id]), ...(any ? [...g.all('Org').map((o) => [`${o.name} (부서)`, o.id]), ...g.all('System').map((o) => [`${o.name} (시스템)`, o.id])] : [])]));
  const name = now ? [...list].find(([, id]) => id === now.id)?.[0] || now.name : '';
  return h('div', { key, class: 'row picker' }, h('label', { for: `pick-${key}` }, label), h('input', { key: name, id: `pick-${key}`, class: 'field', list: `pick-${key}-list`, value: name, placeholder: '이름을 적어 고르세요', onfocus: (e) => e.target.select(), onchange: (e) => { const id = list.get(e.target.value.trim()); if (id) pick(id); else if (e.target.value.trim()) app.toast('목록에 있는 이름을 골라 주세요.', { bad: true }); } }), h('datalist', { id: `pick-${key}-list` }, [...list.keys()].map((n) => h('option', { key: n, value: n }))));
}
const to = (app, id) => { const n = app.g.node(id); return n.t === 'Data' ? app.link('data', id) : n.t === 'Unit' ? app.link('map', id) : app.link('graph', '', { kind: 'around', of: id }); };
const Item = (app, id, more) => { const g = app.g, n = g.node(id); return h('a', { key: id, href: to(app, id), class: cx('item', n.t.toLowerCase()) }, n.t === 'Unit' && [Code(g, id), ' '], n.name, more); };
const need = () => Empty({ title: '위에서 업무나 데이터를 하나 고르세요.' });

// 겹겹이 퍼지는 그림. 걸음 수가 같은 것끼리 한 줄(칸)에 놓습니다.
function Reach(app, of, dir) {
  const g = app.g;
  if (!of || (of.t !== 'Data' && of.t !== 'Unit')) return need();
  const rows = reachOf(g, of.id, dir), units = rows.filter((r) => g.is(r.id, 'Unit')), orgs = new Set(units.map((r) => orgOf(g, r.id)?.node.name).filter(Boolean)), procs = new Set(units.map((r) => processOf(g, r.id)?.id).filter(Boolean));
  if (!rows.length) return Empty({ title: dir === 'ahead' ? `‘${of.name}’ 뒤로 이어지는 곳이 없습니다.` : `‘${of.name}’ 앞에 이어진 것이 없습니다.` }, h('p', null, 'Input과 Output으로 이어진 것만 따라갑니다.'));
  const W = 190, H = 34, X = 236, Y = 44, cols = new Map([[0, [{ id: of.id, via: [] }]]]);
  for (const r of rows) cols.set(r.depth, [...(cols.get(r.depth) || []), r]);
  const max = Math.max(...[...cols.values()].map((c) => c.length)), at = new Map(), start = new Set([of.id]), height = max * Y + 26;
  for (const [d, list] of cols) list.forEach((r, i) => at.set(r.id, { x: d * X + 2, y: 24 + i * Y + (d ? 0 : Math.min(3, Math.floor((max - 1) / 2)) * Y) }));
  const lines = rows.flatMap((r) => r.via.map((v) => [at.get(start.has(v) || !at.has(v) ? of.id : v), at.get(r.id)])), width = (Math.max(...cols.keys()) + 1) * X - (X - W) + 6;
  const box = (id) => { const n = g.node(id), p = at.get(id), data = n.t === 'Data', head = data ? '' : `${shortCode(g, id)} `, off = head ? textWidth(head, 11) + 4 : 0;
    return h('g', { key: id, class: 'box', tabindex: 0, role: 'link', 'aria-label': n.name, onclick: () => app.jump(to(app, id)), onkeydown: (e) => { if (e.key === 'Enter') app.jump(to(app, id)); } }, h('title', null, data ? n.name : pathOf(g, id)),
      Shape(data ? { k: 'path', d: `M${p.x} ${p.y}H${p.x + W - 9}L${p.x + W} ${p.y + 9}V${p.y + H}H${p.x}ZM${p.x + W - 9} ${p.y}V${p.y + 9}H${p.x + W}`, fill: 'paper', stroke: 'ink', sw: id === of.id ? 2.6 : 1.1 } : { k: 'rect', x: p.x, y: p.y, w: W, h: H, fill: id === of.id ? 'paper' : 'lane', stroke: 'ink2', sw: id === of.id ? 2.6 : 1 }),
      head && Shape({ k: 'text', x: p.x + 9, y: p.y + 21.5, text: head, size: 11, fill: 'ink3' }), Shape({ k: 'text', x: p.x + 9 + off, y: p.y + 21.5, text: clip(n.name, W - 20 - off, 12), size: 12, weight: data ? 600 : undefined, fill: 'ink' })); };
  const steps = [...cols.keys()].sort((a, b) => a - b);
  return h('div', null, h('p', { class: 'found' }, `업무 ${units.length}개, 데이터 ${rows.length - units.length}개, 부서 ${orgs.size}곳${procs.size > 1 ? `, 업무(L3) ${procs.size}개에 걸쳐 있습니다` : ''}.`),
    h('div', { class: 'graph-scroll' }, h('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'group', 'aria-label': '이어지는 순서' }, h('defs', null, h('marker', { id: 'g-ink3', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse' }, h('path', { class: 'f-ink3', d: 'M1 1.4L9 5L1 8.6z' }))),
      steps.map((d) => h('text', { key: `d${d}`, x: d * X + 2, y: 13, 'font-size': 11.5, class: 'f-ink3' }, d ? `${d}걸음` : '고른 것')),
      lines.map(([a, b], i) => { const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2, m = (x1 + x2) / 2, d = `M${x1} ${y1}C${m} ${y1} ${m} ${y2} ${x2 - 1} ${y2}`; return h('path', { key: i, d, class: 's-ink3 f-none', 'stroke-width': 1.1, [dir === 'ahead' ? 'marker-end' : 'marker-start']: 'url(#g-ink3)' }); }), box(of.id), rows.map((r) => box(r.id)))));
}

// 앞 항목에서 뒤 항목으로 가는 관계를 짧게. 첫째는 화살표 방향, 둘째는 거꾸로 갈 때
const LINK = { INPUT: ['쓰는 업무', '받는 데이터'], OUTPUT: ['만드는 데이터', '만드는 업무'], SHARES: ['함께 쓰는 데이터', '함께 쓰는 업무'], NEXT: ['다음 업무', '앞 업무'], HAS: ['하위 업무', '상위 업무'], DONE_BY: ['맡은 부서', '맡은 업무'], USES: ['쓰는 시스템', '쓰는 업무'], STORED_IN: ['원본 위치', '원본을 두는 데이터'], OWNED_BY: ['책임 부서', '책임지는 데이터'] };
function Way(app, a, b) {
  if (!a || !b) return Empty({ title: '시작과 도착을 고르세요.' });
  const way = pathBetween(app.g, a.id, b.id);
  if (!way) return Empty({ title: `‘${a.name}’${josa(a.name, '과', '와')} ‘${b.name}’${josa(b.name, '을', '를')} 잇는 길이 없습니다.` });
  return h('div', null, h('p', { class: 'found' }, way.kind === 'flow' ? `데이터가 흐르는 방향으로 ${way.steps.length - 1}걸음에 닿습니다.` : `데이터 흐름으로는 닿지 않고, 다른 관계까지 보면 ${way.steps.length - 1}걸음입니다.`),
    h('ol', { class: 'way' }, way.steps.map((s, i) => h('li', { key: s.id }, i > 0 && h('small', null, LINK[s.t][s.back ? 1 : 0]), Item(app, s.id)))));
}
const REL = [['INPUT', 'in', '받는 데이터'], ['OUTPUT', 'out', '만드는 데이터'], ['SHARES', 'out', '함께 쓰는 데이터'], ['OUTPUT', 'in', '만드는 업무'], ['INPUT', 'out', '받아 쓰는 업무'], ['SHARES', 'in', '함께 쓰는 업무'], ['NEXT', 'in', '앞 업무'], ['NEXT', 'out', '다음 업무'], ['HAS', 'in', '상위 업무'], ['HAS', 'out', '하위 업무'], ['DONE_BY', 'out', '맡은 부서'], ['DONE_BY', 'in', '맡은 업무'], ['USES', 'out', '쓰는 시스템'], ['USES', 'in', '이 시스템을 쓰는 업무'], ['OWNED_BY', 'out', '책임 부서'], ['OWNED_BY', 'in', '책임지는 데이터'], ['STORED_IN', 'out', '원본 위치'], ['STORED_IN', 'in', '원본을 두는 데이터']];
function Around(app, n) {
  if (!n) return Empty({ title: '위에서 업무, 데이터, 부서, 시스템 가운데 하나를 고르세요.' });
  const edges = around(app.g, [n.id]), rows = REL.map(([t, dir, name]) => ({ name, key: t + dir, ids: edges.filter((e) => e.t === t && (dir === 'in' ? e.to : e.from) === n.id).map((e) => (dir === 'in' ? e.from : e.to)) })).filter((r) => r.ids.length);
  return rows.length ? h('div', { class: 'around' }, h('p', { class: 'around-mid' }, h('b', null, n.name)), h('ul', null, rows.map((r) => h('li', { key: r.key }, h('h3', null, r.name, h('small', null, r.ids.length)), h('div', null, r.ids.map((id) => Item(app, id))))))) : Empty({ title: '이어진 것이 없습니다.' });
}

const Table = (heads, rows, none) => (rows.length ? h('div', { class: 'tablebox' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, heads.map((t) => h('th', { key: t }, t)))), h('tbody', null, rows.map((r, i) => h('tr', { key: i }, r.map((c, j) => h('td', { key: j }, c))))))) : Empty({ title: none }));

function Links(app) {
  const g = app.g, rows = processLinks(g), units = [...new Set(rows.flatMap((r) => [r.from, r.to]))];
  if (!rows.length) return Empty({ title: '업무 사이에 오가는 데이터가 아직 없습니다.' });
  return h('div', null, h('p', { class: 'found' }, `업무 ${units.length}개가 데이터 ${new Set(rows.map((r) => r.data)).size}개로 이어져 있습니다.`), Table(['만드는 업무', '데이터', '받아 쓰는 업무'], rows.map((r) => [Item(app, r.from), Item(app, r.data), Item(app, r.to)]), ''));
}
function Shared(app) {
  const g = app.g, rows = sharedRank(g).slice(0, 60), max = Math.max(1, ...rows.map((r) => r.units));
  return Table(['데이터', '닿는 업무', '부서', '업무(L3)', '책임 부서', '원본 위치'], rows.map((r) => [Item(app, r.data), h('span', { class: 'meter' }, h('i', { style: { width: `${(r.units / max) * 100}px` } }), num(r.units)), num(r.orgs), num(r.processes), r.owner ? g.node(r.owner).name : h('span', { class: 'bad' }, '미정'), r.store ? g.node(r.store).name : h('span', { class: 'dim' }, '적지 않음')]), '두 곳 이상에서 쓰는 데이터가 없습니다.');
}
function Hand(app) {
  const g = app.g, rows = handoffs(g), bare = rows.filter((r) => !r.data.length && !r.back);
  return h('div', null, rows.length ? h('p', { class: 'found' }, `부서가 바뀌는 자리 ${rows.length}곳 가운데 ${bare.length}곳은 무엇을 건네는지 적혀 있지 않습니다.`) : null, Table(['업무', '건네는 쪽', '받는 쪽', '건네는 데이터'], [...rows].sort((a, b) => a.data.length - b.data.length).map((r) => [g.node(r.process).name, h('span', { class: 'two-line' }, g.node(r.fromOrg).name, Item(app, r.from)), h('span', { class: 'two-line' }, g.node(r.toOrg).name, Item(app, r.to)), r.data.length ? h('span', { class: 'many' }, r.data.map((d) => Item(app, d))) : r.back ? h('span', { class: 'dim' }, `되돌아감${r.label ? ` (${r.label})` : ''}`) : h('span', { class: 'bad' }, '적혀 있지 않음')]), '부서가 바뀌는 자리가 없습니다.'));
}
const Loop = (app) => Table(['업무', '돌아가는 곳', '조건', '다시 거치는 업무', '걸리는 부서'], loops(app.g).map((r) => [app.g.node(r.process).name, h('span', { class: 'two-line' }, Item(app, r.from), Item(app, r.to)), r.label || h('span', { class: 'bad' }, '적지 않음'), h('span', { class: 'many' }, r.again.map((x) => Item(app, x))), r.orgs.map((o) => app.g.node(o).name).join(', ')]), '되돌아가는 흐름이 없습니다.');
const Manual = (app) => Table(['업무', '이어진 태스크', '차례', '시스템'], manualSpans(app.g).slice(0, 40).map((r) => [app.g.node(r.process).name, `${r.units.length}개`, h('span', { class: 'many' }, r.units.map((x) => Item(app, x, app.g.node(x).effort && h('small', null, ` ${app.g.node(x).effort}`)))), [...new Set(r.units.flatMap((x) => systemsOf(app.g, x).map((s) => s.name)))].join(', ')]), '수작업으로 적힌 태스크가 없습니다. 정의의 ‘처리 방식’을 채우면 여기에 나타납니다.');
const IssueList = (app) => Table(['액티비티', '문제점'], issueSpots(app.g).map((r) => [h('span', { class: 'two-line' }, h('small', { class: 'dim' }, processOf(app.g, r.unit)?.name), Item(app, r.unit)), h('ul', { class: 'plainlist' }, r.issues.map((x) => { const i = app.g.node(x); return h('li', { key: x }, i.kind && h('span', { class: 'tag' }, i.kind), i.name); }))]), '적힌 문제점이 없습니다.');
const Systems = (app) => Table(['시스템', '쓰는 업무', '부서', '원본으로 두는 데이터'], systemUse(app.g).map((r) => [Item(app, r.system), num(r.units.length), r.orgs.map((o) => app.g.node(o).name).join(', '), h('span', { class: 'many' }, r.data.map((d) => Item(app, d)))]), '적힌 시스템이 없습니다.');

// 같은 뜻의 Cypher
function Same(app, kind, of, by) {
  const dialect = app.store?.name === 'neo4j' ? 'neo4j' : 'ladybug', make = { ahead: () => of && CYPHER.ahead(app.g, of.id, dialect), back: () => of && CYPHER.back(app.g, of.id, dialect), path: () => of && by && CYPHER.path(app.g, [of.id, by.id], dialect), links: CYPHER.links, shared: CYPHER.shared, manual: CYPHER.manual, issue: CYPHER.issues, system: CYPHER.systems }[kind], text = (of && of.t !== 'Data' && of.t !== 'Unit') ? '' : make?.();
  if (!text) return null;
  return h('details', { class: 'same' }, h('summary', null, '같은 뜻의 Cypher 질의'), h('pre', null, text),
    app.host.cypher ? Btn({ onclick: () => { app.keep('cypher', () => ({ text: '' })).text = text; app.jump(app.link('graph', '', { kind: 'cypher' })); } }, '질의 창에서 실행하기') : h('p', { class: 'dim' }, app.host.cypherNote));
}

function Console(app) {
  const s = app.keep('cypher', () => ({ text: '' }));
  s.text ||= EXAMPLES[0].text;
  const run = async () => { if (s.busy) return; s.busy = true; s.error = s.step = ''; app.draw(); try { s.out = await app.host.cypher(app.p.id, s.text, (t) => { s.step = t; app.draw(); }); } catch (e) { s.error = e.message; s.out = null; } s.busy = false; app.draw(); };
  const show = (v) => (v == null ? '' : Array.isArray(v) ? v.map(show).join(', ') : typeof v === 'object' ? v.name || JSON.stringify(v) : String(v));
  return h('div', { class: 'console' }, h('div', { class: 'hints' }, h('span', { class: 'dim' }, '예시'), EXAMPLES.map((x) => h('button', { key: x.name, type: 'button', class: 'hint', onclick: () => { s.text = x.text; run(); } }, x.name))),
    h('textarea', { class: 'field mono', rows: 8, spellcheck: 'false', 'aria-label': 'Cypher 질의', value: s.text, oninput: (e) => { s.text = e.target.value; }, onkeydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); } } }),
    h('div', { class: 'next-end' }, Btn({ kind: 'main', onclick: run, disabled: s.busy }, '실행'), h('small', { class: 'dim' }, app.host.cypherNote || `${app.store?.label || '그래프DB'}에서 바로 실행합니다.`)), s.busy && Busy(s.step || '실행하는 중'), s.error && h('p', { class: 'form-error', role: 'alert' }, s.error),
    s.out && !s.busy && (s.out.rows.length ? h('div', null, h('p', { class: 'found' }, `${num(s.out.rows.length)}줄${s.out.more ? ' (너무 많아 앞부분만)' : ''}`), Table(s.out.columns, s.out.rows.slice(0, 500).map((r) => (Array.isArray(r) ? r : s.out.columns.map((c) => r[c])).map(show)), '')) : Empty({ title: '결과가 없습니다.' })));
}

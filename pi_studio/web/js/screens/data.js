// 데이터: 목록과 정의, 업무×데이터 매트릭스
import { h, cx } from '../lib/dom.js';
import { Code, Empty, Guess, Mark, Name, Tabs, num } from '../parts/bits.js';
import { DataPanel } from '../parts/datum.js';
import { DATA_KINDS } from '../../core/schema.js';
import { usesOf, isShared, processOf, statusOf, norm, underIds, kidIds } from '../../core/views.js';
import { openFindings } from '../../core/validate.js';
import { processesOf } from '../../core/todo.js';
import { StartHere } from './talk.js';

export function DataScreen(app, id, q) {
  const g = app.g, s = app.keep(`data:${app.p.id}`, () => ({ text: '', kind: '', only: '', process: '' })), view = q.view || 'list', all = g.all('Data');
  if (!all.length) return h('main', { class: 'page' }, h('h1', null, '데이터'), Empty({ title: '아직 데이터가 없습니다.' }, h('p', null, '인터뷰로 업무를 나누면 Input, 공유, Output 데이터가 여기에 모입니다. 프로세스 화면의 정의에서 직접 추가할 수도 있습니다.'), StartHere(app)));
  const bad = new Set(openFindings(g).filter((f) => g.is(f.on, 'Data') && f.level !== 'info').map((f) => f.on)), procs = processesOf(g).filter((p) => kidIds(g, p.id).length);
  const homes = (d) => { const u = usesOf(g, d.id); return new Set([...u.makers, ...u.users, ...u.sharers.map((x) => x.unit)].map((x) => processOf(g, x)?.id)); };
  const ONLY = { shared: (d) => isShared(g, d.id), external: (d) => d.isExternal, final: (d) => d.isFinal, bad: (d) => bad.has(d.id), draft: (d) => statusOf(g, d.id) === 'draft' };
  const rows = all.filter((d) => (!s.text || norm(d.name).includes(norm(s.text))) && (!s.kind || d.kind === s.kind) && (!s.only || ONLY[s.only](d)) && (!s.process || homes(d).has(s.process))).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const field = (k, label, options) => h('select', { class: 'field', 'aria-label': label, value: s[k], onchange: (e) => { s[k] = e.target.value; app.draw(); } }, options.map(([v, name]) => h('option', { key: v, value: v }, name)));
  const pick = (d) => app.jump(app.link('data', d, { view: view === 'list' ? '' : view }));
  const on = g.is(id, 'Data') ? id : '';
  return h('main', { class: cx('split', on && 'has-panel') },
    h('section', { class: 'split-main' }, h('div', { class: 'page-head' }, h('h1', null, '데이터'), Tabs({ label: '보기', list: [{ id: 'list', name: '목록' }, { id: 'matrix', name: '업무×데이터' }], on: view, pick: (v) => app.jump(app.link('data', on, { view: v === 'list' ? '' : v })) })),
      h('div', { class: 'filters' }, h('input', { class: 'field', type: 'search', placeholder: '데이터 이름', 'aria-label': '데이터 이름으로 찾기', value: s.text, oninput: (e) => { s.text = e.target.value; app.draw(); } }),
        field('process', '업무', [['', '모든 업무'], ...procs.map((p) => [p.id, p.name])]), field('kind', '형태', [['', '모든 형태'], ...DATA_KINDS.map((k) => [k, k])]), field('only', '조건', [['', '조건 없음'], ['shared', '공유 데이터만'], ['external', '범위 밖에서 받는 것'], ['final', '최종 산출물'], ['bad', '검증에 걸린 것'], ['draft', '초안만']]), h('span', { class: 'dim' }, `${num(rows.length)}개`)),
      !rows.length ? Empty({ title: '조건에 맞는 데이터가 없습니다.' }) : view === 'matrix' ? Matrix(app, rows, s.process ? [g.node(s.process)] : procs, on, pick) : List(app, rows, bad, on, pick)),
    on && h('aside', { class: cx('side-panel', app.small && 'sheet') }, DataPanel(app, on, { close: () => app.jump(app.link('data', '', { view: view === 'list' ? '' : view })) })));
}

function List(app, rows, bad, on, pick) {
  const g = app.g, short = (ids) => { const names = [...new Set(ids.map((x) => g.node(x).name))]; return names.length ? `${names[0]}${names.length > 1 ? ` 외 ${names.length - 1}` : ''}` : ''; };
  if (app.small) return h('ul', { class: 'cards' }, rows.map((d) => { const u = usesOf(g, d.id); return h('li', { key: d.id }, h('button', { type: 'button', onclick: () => pick(d.id) }, h('span', { class: 'step-top' }, d.kind, isShared(g, d.id) && h('span', { class: 'tag' }, '공유'), h('span', { class: 'fill' }), Mark({ status: statusOf(g, d.id) })), h('b', null, Name({ g, node: d })), h('small', null, u.makers.length ? `만드는 업무: ${short(u.makers)}` : d.isExternal ? '분석 범위 밖에서 받음' : '출처를 모름'), h('small', null, u.users.length ? `쓰는 업무: ${short(u.users)}` : u.sharers.length ? `함께 쓰는 업무: ${short(u.sharers.map((x) => x.unit))}` : d.isFinal ? '최종 산출물' : '쓰는 곳을 모름'))); }));
  return h('div', { class: 'tablebox' }, h('table', { class: 'table data-table' }, h('thead', null, h('tr', null, ['데이터', '형태', '만드는 업무', '쓰는 업무', '책임 부서', '원본 위치', '상태'].map((t) => h('th', { key: t }, t)))),
    h('tbody', null, rows.map((d) => {
      const u = usesOf(g, d.id), owner = g.to(d.id, 'OWNED_BY')[0], store = g.to(d.id, 'STORED_IN')[0], shared = isShared(g, d.id);
      return h('tr', { key: d.id, class: cx(d.id === on && 'on'), onclick: () => pick(d.id) }, h('td', null, h('button', { type: 'button', class: 'plain', onclick: (e) => { e.stopPropagation(); pick(d.id); } }, Name({ g, node: d })), ' ', shared && h('span', { class: 'tag' }, '공유'), Guess({ node: d }), bad.has(d.id) && h('span', { class: 'tag bad' }, '확인 필요')),
        h('td', null, d.kind), h('td', null, short(u.makers) || (d.isExternal ? h('span', { class: 'dim' }, '범위 밖') : h('span', { class: 'bad' }, '모름'))), h('td', null, short(u.users) || (u.sharers.length ? h('span', { class: 'dim' }, `함께 씀 ${u.sharers.length}`) : d.isFinal ? h('span', { class: 'dim' }, '최종 산출물') : h('span', { class: 'bad' }, '모름'))),
        h('td', null, owner?.name || (shared ? h('span', { class: 'bad' }, '미정') : '')), h('td', null, store?.name), h('td', { class: 'state' }, Mark({ status: statusOf(g, d.id), text: statusOf(g, d.id) === 'draft' })));
    }))));
}

// 업무(L4)마다 어떤 데이터를 받고, 함께 쓰고, 만드는지
function Matrix(app, rows, procs, on, pick) {
  const g = app.g, cols = procs.flatMap((p) => kidIds(g, p.id).map((k) => ({ p, u: g.node(k), inside: new Set(underIds(g, k)) }))), many = procs.length > 1;
  const cell = (d, c) => { const u = usesOf(g, d.id), out = []; if (u.users.some((x) => c.inside.has(x))) out.push('받음'); if (u.sharers.some((x) => c.inside.has(x.unit))) out.push('함께'); if (u.makers.some((x) => c.inside.has(x))) out.push('만듦'); return out; };
  return h('div', { class: 'tablebox matrixbox' }, h('table', { class: 'table matrix' },
    h('thead', null, many && h('tr', { class: 'procs' }, h('th', null), procs.map((p) => h('th', { key: p.id, colspan: kidIds(g, p.id).length }, p.name))), h('tr', null, h('th', null, '데이터'), cols.map((c, i) => h('th', { key: c.u.id, class: cx(many && (i === 0 || cols[i - 1].p.id !== c.p.id) && 'first') }, h('a', { href: app.link('map', c.u.id) }, Code(g, c.u.id), h('br'), c.u.name))))),
    h('tbody', null, rows.map((d) => h('tr', { key: d.id, class: cx(d.id === on && 'on') }, h('th', { scope: 'row' }, h('button', { type: 'button', class: 'plain', onclick: () => pick(d.id) }, Name({ g, node: d }))), cols.map((c, i) => h('td', { key: c.u.id, class: cx(many && (i === 0 || cols[i - 1].p.id !== c.p.id) && 'first') }, cell(d, c).map((t) => h('span', { key: t, class: cx('use', { 받음: 'in', 함께: 'share', 만듦: 'out' }[t]) }, t)))))))));
}

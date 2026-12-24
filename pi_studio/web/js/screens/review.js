// 검토: 액티비티(L5) 한 건이 종이 한 장. 현업은 읽고 맞는지 확인하고, 컨설턴트는 고치고 승인합니다.
import { h, cx } from '../lib/dom.js';
import { Btn, Code, Dir, DIR_NAME, Edit, Empty, Guess, Mark, Name, Note, Progress, Tabs, icon, when, day } from '../parts/bits.js';
import { Comments, check, approve, askFix } from '../parts/review.js';
import { Finding, editable } from '../parts/unit.js';
import { useHistory } from './home.js';
import { COMMENT_KINDS } from '../../core/schema.js';
import { kidsOf, kidIds, underIds, dataUnder, statusOf, progressOf, atLevel, processOf, orgOf, systemsOf, ioOf, evidenceOf, commentsOf, issuesOf, ancestorsOf, hasOpenFix, dutiesOf } from '../../core/views.js';
import { checkUnder, openFindings, blockersOf, RULES } from '../../core/validate.js';
import { nearOf } from '../../core/flow.js';
import { processesOf, interviewsOf, mineFirst } from '../../core/todo.js';
import { answersOf } from '../../core/interview.js';

const ONLY = { '': '모두', open: '확인할 것', checked: '승인할 것', fix: '수정 요청' };

// 한 장에 담는 단위: L5. 더 나누지 않은 L4는 그대로 한 장입니다.
const sheetsOf = (g, l3) => kidsOf(g, l3).flatMap((s) => (kidIds(g, s.id).length ? kidsOf(g, s.id) : [s]));
const itemsOfSheet = (g, id) => [...underIds(g, id), ...dataUnder(g, id).map((d) => d.id)];

export function Review(app, id, q) {
  const g = app.g, procs = processesOf(g).filter((p) => kidIds(g, p.id).length), tab = q.tab || 'sheet';
  if (tab === 'history') return Frame(app, null, procs, tab, History(app));
  if (!procs.length) return h('main', { class: 'page' }, h('h1', null, '검토'), Empty({ title: '검토할 내용이 아직 없습니다.' }, h('p', null, 'AI가 인터뷰를 L7까지 나누면, 그 초안을 여기서 확인하고 고칩니다.')));
  const at = g.is(id, 'Unit') ? processOf(g, id) : null, proc = at && procs.includes(at) ? at : mineFirst(g, procs, app.me).find((p) => { const c = progressOf(g, p.id); return app.lead ? c.fix || c.checked : c.draft; }) || procs[0];
  if (tab === 'check') return Frame(app, proc, procs, tab, Checks(app, proc));
  if (tab === 'notes') return Frame(app, proc, procs, tab, Notes(app, proc));

  const want = (s) => { const st = itemsOfSheet(g, s.id).map((x) => statusOf(g, x)); return q.only === 'open' ? st.includes('draft') : q.only === 'checked' ? st.includes('checked') : q.only === 'fix' ? st.includes('fix') : true; };
  const all = sheetsOf(g, proc.id), list = all.filter(want), asked = g.is(id, 'Unit') ? atLevel(g, id, 5) || (g.node(id).level === 4 ? all.find((s) => s.id === id || underIds(g, id).includes(s.id)) : null) : null;
  const todo = (s) => { const st = itemsOfSheet(g, s.id).map((x) => statusOf(g, x)); return app.lead ? st.includes('fix') || st.includes('checked') : st.includes('draft'); };
  const now = asked && all.includes(asked) ? asked : list.find(todo) || list[0];
  return Frame(app, proc, procs, tab, h('div', { class: 'review' }, SheetList(app, proc, all, list, now, q), now ? Sheet(app, now, all, q) : Empty({ title: '조건에 맞는 업무가 없습니다.' }, Btn({ onclick: () => app.go('review', proc.id) }, '모두 보기'))));
}

function Frame(app, proc, procs, tab, body) {
  const g = app.g, id = proc?.id || '', found = proc ? openFindings(g, id).filter((f) => f.level !== 'info').length : 0, notes = proc ? [...underIds(g, id), ...dataUnder(g, id).map((d) => d.id)].flatMap((x) => commentsOf(g, x)).filter((c) => !c.done).length : 0;
  return h('main', { class: cx('page wide-page review-page', `tab-${tab}`) }, h('div', { class: 'page-head' }, h('div', { class: 'review-pick' }, h('h1', null, '검토'), proc && h('select', { class: 'field', 'aria-label': '업무 고르기', value: id, onchange: (e) => app.go('review', e.target.value, { tab: tab === 'sheet' ? '' : tab }) }, procs.map((p) => h('option', { key: p.id, value: p.id }, p.name)))),
    Tabs({ label: '검토 화면', list: [{ id: 'sheet', name: '검토표' }, { id: 'check', name: '검증 결과', count: found }, { id: 'notes', name: '의견·수정 요청', count: notes }, { id: 'history', name: '수정 이력' }], on: tab, pick: (t) => app.go('review', id, { tab: t === 'sheet' ? '' : t }) })), body);
}

function SheetList(app, proc, all, list, now, q) {
  const g = app.g, groups = kidsOf(g, proc.id).map((s) => ({ s, rows: list.filter((x) => x.id === s.id || underIds(g, s.id).includes(x.id)) })).filter((x) => x.rows.length), count = progressOf(g, proc.id);
  const only = h('select', { class: 'field', 'aria-label': '보여 줄 것', value: q.only || '', onchange: (e) => app.go('review', proc.id, { only: e.target.value }) }, Object.entries(ONLY).map(([v, name]) => h('option', { key: v, value: v }, name)));
  if (app.small) return h('div', { class: 'sheet-pick' }, Progress({ count }), h('div', { class: 'filters' }, only, h('select', { class: 'field', 'aria-label': '액티비티 고르기', value: now?.id, onchange: (e) => app.go('review', e.target.value, { only: q.only }) }, list.map((x) => h('option', { key: x.id, value: x.id }, x.name)))));
  return h('aside', { class: 'sheet-list' }, Progress({ count }), only, groups.map(({ s, rows }) => h('div', { key: s.id }, h('h3', null, Code(g, s.id), ' ', s.name), h('ul', null, rows.map((x) => { const ids = itemsOfSheet(g, x.id), left = ids.filter((i) => statusOf(g, i) === 'draft').length, status = ids.some((i) => statusOf(g, i) === 'fix') ? 'fix' : left ? 'draft' : ids.every((i) => statusOf(g, i) === 'approved') ? 'approved' : 'checked'; return h('li', { key: x.id }, h('a', { href: app.link('review', x.id, { only: q.only }), class: cx(x.id === now?.id && 'on') }, Code(g, x.id), h('span', { class: cx('name', status === 'draft' && 'draft', status === 'fix' && 'fix') }, x.name), h('span', { class: 'fill' }), status === 'draft' ? h('small', null, `${left}건`) : Mark({ status }))); })))));
}

// 확인한 사람과 승인한 사람의 결재란
function SignBox(app, ids) {
  const g = app.g, nodes = ids.map((x) => g.node(x)), late = (k) => nodes.filter((n) => n[k]).sort((a, b) => (a[k] < b[k] ? 1 : -1))[0];
  const seen = nodes.filter((n) => n.status !== 'draft').length, sealed = nodes.filter((n) => n.status === 'approved').length, made = nodes.filter((n) => n.updatedAt).sort((a, b) => (a.updatedAt < b.updatedAt ? -1 : 1))[0], c = late('checkedAt'), a = late('approvedAt');
  const cell = (name, mark, who, at, part) => h('div', { class: 'sign' }, h('span', null, name), h('div', null, mark || h('small', null, part)), h('small', null, who ? `${who}` : ' '), h('small', null, at ? day(at) : ' '));
  return h('div', { class: 'signbox', role: 'group', 'aria-label': '결재란' },
    cell('작성', h('b', { class: 'sign-name' }, made?.author || 'AI'), '', made?.updatedAt),
    cell('현업 확인', seen === ids.length && icon('check', 34), c?.checkedBy, c?.checkedAt, seen ? `${seen}/${ids.length}` : ''),
    cell('승인', sealed === ids.length && Stamp(a?.approvedBy || ''), sealed === ids.length ? '' : a?.approvedBy, a?.approvedAt, sealed ? `${sealed}/${ids.length}` : ''));
}
function Stamp(name) {
  const short = name.replace(/\(.*\)/, '').trim().slice(0, 5) || '승인';
  return h('svg', { class: 'seal', viewBox: '0 0 56 56', width: 52, height: 52, role: 'img', 'aria-label': `${name} 승인` }, h('g', { transform: 'rotate(-9 28 28)' }, h('circle', { cx: 28, cy: 28, r: 25, 'stroke-width': 2.4 }), h('path', { d: 'M5.5 19.5h45M5.5 36.5h45', 'stroke-width': 1.4 }), h('text', { x: 28, y: 15, 'font-size': 9 }, '승인'), h('text', { x: 28, y: 32.5, 'font-size': short.length > 3 ? 11 : 13.5, 'font-weight': 600 }, short), h('text', { x: 28, y: 46.5, 'font-size': 8 }, 'As-Is')));
}

function Sheet(app, u, all, q) {
  const g = app.g, ids = itemsOfSheet(g, u.id), datas = dataUnder(g, u.id), mine = new Set(datas.map((d) => d.id)), i = all.indexOf(u), go = (n) => app.go('review', all[n].id, { only: q.only });
  const io = ioOf(g, u.id), shared = new Set(io.shared.map((r) => r.data.id)), near = nearOf(g, u.id), org = orgOf(g, u.id), help = dutiesOf(g, u.id).filter((d) => d.role !== '주관'), issues = issuesOf(g, u.id, true), can = editable(app, u);
  const rows = { in: io.input.filter((r) => !shared.has(r.data.id)), share: io.shared, out: io.output.filter((r) => !shared.has(r.data.id)) };
  const left = ids.filter((x) => g.node(x).status === 'draft' && !hasOpenFix(g, x)).length, stop = blockersOf(g), ripe = ids.filter((x) => g.node(x).status === 'checked' && !hasOpenFix(g, x) && !stop.has(x)).length, bad = checkUnder(g, u.id).filter((f) => !f.waived && f.level !== 'info' && ids.includes(f.on) && f.rule !== 'E1');
  const quotes = [...new Map(underIds(g, u.id).flatMap((x) => evidenceOf(g, x)).map((a) => [a.id, a])).values()].filter((a) => a.kind !== 'doc').sort((a, b) => a.ord - b.ord);
  const notes = ids.filter((x) => commentsOf(g, x).some((c) => !c.done)), next = async () => { if (i < all.length - 1) go(i + 1); };
  const meta = [['담당', org ? org.node.name : h('span', { class: 'bad' }, '정해지지 않음')], ...help.map((d) => [d.role, d.org.name]), ['시스템', systemsOf(g, u.id).map((s) => s.name).join(', ') || '없음'], u.effort && ['걸리는 시간', u.effort], u.freq && ['주기·건수', u.freq], u.rule && ['기준', u.rule]].filter(Boolean);
  const tell = (list) => list.map((n) => `${n.unit.name}${n.label ? ` (${n.label})` : ''}`).join(', ');
  return h('div', { key: u.id, class: 'sheet-area' }, h('article', { class: 'paper' },
    h('header', { class: 'paper-head' }, h('div', null, h('p', { class: 'dim small' }, ancestorsOf(g, u.id).slice(2).map((x) => x.name).join(' › ')), h('h2', null, Code(g, u.id), ' ', Edit(app, { id: `s:${u.id}:name`, value: u.name, can, label: '이름', cls: cx('title', statusOf(g, u.id)), save: (v) => app.cmd('unit.set', { id: u.id, props: { name: v }, was: { name: u.name } }) }), Guess({ node: u })), u.detail && h('p', { class: 'detail' }, u.detail)), SignBox(app, ids)),
    h('dl', { class: 'paper-meta' }, meta.map(([k, v]) => h('div', { key: k }, h('dt', null, k), h('dd', null, v)))),
    near.before.length || near.after.length ? h('p', { class: 'paper-flow' }, near.before.length ? h('span', null, h('small', null, '앞 업무'), tell(near.before)) : null, near.after.length ? h('span', null, h('small', null, '다음 업무'), tell(near.after)) : null) : null,
    kidIds(g, u.id).length ? h('section', null, h('h3', null, '하는 일'), left && !app.locked ? h('p', { class: 'dim small how' }, '맞으면 네모를, 다르면 연필을 누르세요.') : null, h('ol', { class: 'tasks' }, kidsOf(g, u.id).map((t) => Line(app, t, true)))) : h('p', { class: 'dim' }, '아직 태스크로 나누지 않았습니다.'),
    h('section', null, h('h3', null, '데이터'), h('div', { class: 'paper-io' }, ['in', 'share', 'out'].map((dir) => h('div', { key: dir }, h('h4', null, Dir(dir), DIR_NAME[dir]), rows[dir].length ? h('ul', null, rows[dir].map((r) => { const d = r.data, own = mine.has(d.id), st = statusOf(g, d.id); return h('li', { key: d.id }, h('a', { href: app.link('data', d.id) }, Name({ g, node: d })), h('small', null, `${d.kind}${dir === 'in' && !r.madeOutside.length ? (d.isExternal ? ', 범위 밖에서' : ', 출처 모름') : dir === 'out' && !r.usedOutside.length ? (d.isFinal ? ', 최종 산출물' : ', 쓰는 곳 모름') : ''}`), own ? Tick(app, d.id, st) : h('small', { class: 'dim', title: '만드는 업무에서 확인합니다' }, `${g.node(r.madeOutside[0])?.name || '다른 업무'}에서 확인`)); })) : h('p', { class: 'dim small' }, '없음'))))),
    issues.length ? h('section', null, h('h3', null, '문제점'), h('ul', { class: 'paper-issues' }, issues.map(({ issue: x, unit }) => h('li', { key: x.id }, x.kind && h('span', { class: 'tag' }, x.kind), x.name, h('small', null, [x.effect && `영향: ${x.effect}`, unit.id !== u.id && `‘${unit.name}’에서`].filter(Boolean).join('. ')))))) : null,
    quotes.length ? h('section', { class: 'quotes' }, h('h3', null, '이렇게 말씀하셨습니다'), quotes.slice(0, 3).map((a) => { const v = g.from(a.id, 'ASKED')[0]; return h('blockquote', { key: a.id }, h('p', null, a.body.length > 220 ? `${a.body.slice(0, 220)}…` : a.body), h('footer', null, `${a.author || v?.person || '현업'}, `, h('a', { href: app.link('talk', v?.id, { at: a.id }) }, `인터뷰 ${a.ord}번`))); }), quotes.length > 3 && h('p', { class: 'dim small' }, `그 밖에 답변 ${quotes.length - 3}개`)) : null),
  h('aside', { class: 'margin' }, notes.map((x) => h('div', { key: x, class: 'margin-item' }, h('p', { class: 'small' }, Name({ g, node: g.node(x) })), Comments(app, x, { add: false }))), bad.length ? bad.slice(0, 6).map((f) => Finding(app, f, { on: true })) : null, !notes.length && !bad.length ? h('p', { class: 'dim small' }, '남은 수정 요청이나 검증 문제가 없습니다.') : null),
  !app.locked && h('div', { class: 'sheet-bar' }, h('div', { class: 'turn' }, Btn({ icon: 'left', disabled: i <= 0, title: '앞 액티비티', onclick: () => go(i - 1) }), h('small', null, `${i + 1} / ${all.length}`), Btn({ icon: 'right', disabled: i >= all.length - 1, title: '다음 액티비티', onclick: next })),
    Btn({ icon: 'pen', onclick: () => askFix(app, u.id) }, '고칠 것이 있습니다'),
    left ? Btn({ kind: app.lead && ripe ? 'line' : 'main', cls: 'agree', icon: 'check', onclick: async () => { const r = await check(app, [u.id], true); if (r && !app.lead && !r.result.skipped.length) next(); } }, app.lead ? `현업 확인으로 표시 (${left})` : left === 1 ? '맞습니다' : `남은 ${left}건 모두 맞습니다`) : null,
    app.lead && ripe ? Btn({ kind: 'main', cls: 'stamp', onclick: () => approve(app, [u.id], true) }, `승인 (${ripe})`) : null,
    !left && !(app.lead && ripe) ? h('span', { class: 'dim' }, ids.every((x) => g.node(x).status === 'approved') ? '모두 승인했습니다.' : app.lead ? '지금 승인할 것이 없습니다.' : '확인을 마쳤습니다.') : null));
}

// 태스크와 스텝 한 줄. 이름을 누르면 바로 고치고, 오른쪽에서 하나씩 확인합니다.
function Line(app, u, big) {
  const g = app.g, st = statusOf(g, u.id), kids = kidsOf(g, u.id), more = [u.effort, u.mode, u.freq].filter(Boolean).join(', ');
  return h('li', { key: u.id, class: cx('task', st) }, h('div', { class: 'task-row' }, Code(g, u.id), h('div', { class: 'task-main' }, u.kind === 'decision' && h('span', { class: 'tag' }, '판단'), Edit(app, { id: `s:${u.id}:name`, value: u.name, can: editable(app, u), label: '이름', cls: cx('inline', st), save: (v) => app.cmd('unit.set', { id: u.id, props: { name: v }, was: { name: u.name } }) }), Guess({ node: u }), big && (more || u.detail) ? h('small', null, [more, u.detail].filter(Boolean).join('. ')) : !big && u.detail ? h('small', null, u.detail) : null), Tick(app, u.id, st)),
    kids.length ? h('ol', { class: 'task-kids' }, kids.map((k) => Line(app, k, false))) : null);
}

function Tick(app, id, st) {
  const n = app.g.node(id);
  if (st === 'approved') return h('span', { class: 'tick-cell' }, Mark({ status: st }));
  if (app.locked) return h('span', { class: 'tick-cell' }, Mark({ status: st }));
  return h('span', { class: 'tick-cell' }, st === 'draft' ? h('button', { type: 'button', class: 'tickbox', 'aria-label': `‘${n.name}’ 맞습니다`, title: '맞습니다', onclick: () => check(app, [id], false) }, icon('check', 14)) : Mark({ status: st }), h('button', { type: 'button', class: 'askfix', 'aria-label': `‘${n.name}’ 고칠 것 남기기`, title: '고칠 것이 있습니다', onclick: () => askFix(app, id) }, icon('pen', 13)));
}

// ── 검증 결과 ──
function Checks(app, proc) {
  const g = app.g, s = app.keep('checks', () => ({ waived: false, level: '' })), all = checkUnder(g, proc.id), open = all.filter((f) => !f.waived), waived = all.length - open.length, list = all.filter((f) => (s.waived || !f.waived) && (!s.level || f.level === s.level));
  const groups = [...new Set(list.map((f) => f.rule))].map((r) => ({ rule: r, rows: list.filter((f) => f.rule === r) })), count = (l) => open.filter((f) => f.level === l).length;
  const old = new Set(interviewsOf(g, proc.id).flatMap((v) => answersOf(g, v.id).map((a) => a.slot))), talk = interviewsOf(g, proc.id)[0], asks = open.filter((f) => RULES[f.rule].ask && !old.has(f.key));
  const send = async () => { const r = await app.act('followUps', { interview: talk.id, limit: 5 }); if (r?.result?.made) app.go('talk', talk.id); };
  return h('div', { class: 'checks' }, h('div', { class: 'checks-head' }, h('p', { class: 'found' }, open.length ? `오류 ${count('error')}건, 확인 필요 ${count('warn')}건, 참고 ${count('info')}건. 오류는 풀거나 예외로 인정해야 승인할 수 있습니다.` : '남은 검증 문제가 없습니다.'),
    h('div', { class: 'acts' }, h('select', { class: 'field', 'aria-label': '심각도', value: s.level, onchange: (e) => { s.level = e.target.value; app.draw(); } }, [['', '모두'], ['error', '오류'], ['warn', '확인 필요'], ['info', '참고']].map(([v, n]) => h('option', { key: v, value: v }, n))), waived ? h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: s.waived, onchange: (e) => { s.waived = e.target.checked; app.draw(); } }), h('span', null, `예외로 인정한 것 ${waived}`)) : null, app.lead && !app.locked && talk && asks.length ? Btn({ icon: 'say', onclick: send, title: '검증에서 찾은 빈칸을 현업에게 다시 묻습니다' }, '보완 질문 만들기') : null)),
    groups.map(({ rule, rows }) => h('section', { key: rule }, h('h3', null, RULES[rule].title, h('small', null, rows.length)), h('p', { class: 'dim small' }, RULES[rule].fix), h('div', { class: 'finding-list' }, rows.map((f) => { const n = g.node(f.on), p = n.t === 'Unit' ? ancestorsOf(g, f.on).slice(3).map((x) => x.name).join(' › ') : n.kind; return h('div', { key: f.key, class: cx('finding', f.level, f.waived && 'waived') }, h('p', null, h('a', { href: n.t === 'Unit' ? app.link('map', f.on) : app.link('data', f.on) }, n.t === 'Unit' && [Code(g, f.on), ' '], n.name), p && h('small', null, p)), f.waived ? h('p', { class: 'dim small' }, `예외 인정: ${f.waived.reason} (${f.waived.author})`) : f.text && h('p', { class: 'dim small' }, f.text), app.lead && !app.locked && (f.waived ? h('button', { type: 'button', class: 'linky', onclick: () => app.cmd('waive.del', { id: f.waived.id }) }, '인정 거두기') : f.rule !== 'E2' && h('button', { type: 'button', class: 'linky', onclick: async () => { const v = await app.form({ title: '예외로 인정하기', text: `‘${n.name}’: ${RULES[f.rule].title}`, ok: '인정하기', fields: [{ id: 'reason', label: '까닭', type: 'area', rows: 3, need: true, hint: '산출물의 검증 결과에 함께 적힙니다.' }] }); if (v) app.cmd('waive.add', { on: f.on, rule: f.rule, reason: v.reason }); } }, '예외로 인정'))); })))));
}

// ── 의견과 수정 요청 ──
function Notes(app, proc) {
  const g = app.g, s = app.keep('notes', () => ({ done: false, kind: '' })), rows = [...underIds(g, proc.id), ...dataUnder(g, proc.id).map((d) => d.id)].flatMap((id) => commentsOf(g, id).map((c) => ({ c, n: g.node(id) }))).filter(({ c }) => (s.done || !c.done) && (!s.kind || c.kind === s.kind)).sort((a, b) => a.c.done - b.c.done || (a.c.kind === 'fix' ? 0 : 1) - (b.c.kind === 'fix' ? 0 : 1) || (a.c.createdAt < b.c.createdAt ? 1 : -1));
  return h('div', { class: 'notes' }, h('div', { class: 'filters' }, h('select', { class: 'field', 'aria-label': '종류', value: s.kind, onchange: (e) => { s.kind = e.target.value; app.draw(); } }, [['', '모든 종류'], ...Object.entries(COMMENT_KINDS)].map(([v, n]) => h('option', { key: v, value: v }, n))), h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: s.done, onchange: (e) => { s.done = e.target.checked; app.draw(); } }), h('span', null, '해결한 것도 보기'))),
    rows.length ? h('ul', { class: 'note-list' }, rows.map(({ c, n }) => h('li', { key: c.id, class: cx('comment', c.kind, c.done && 'done') }, h('p', { class: 'comment-head' }, h('b', null, COMMENT_KINDS[c.kind]), h('a', { href: n.t === 'Unit' ? app.link('map', n.id) : app.link('data', n.id) }, n.t === 'Unit' && [Code(g, n.id), ' '], n.name), h('small', null, `${c.author}, ${when(c.createdAt)}`)), h('p', { class: 'comment-body' }, c.body), c.done ? h('p', { class: 'dim small' }, `${c.doneBy || c.author} 해결, ${when(c.doneAt || c.createdAt)}`) : !app.locked && (app.lead || c.kind !== 'fix' || c.author === app.sign) ? h('div', { class: 'acts' }, h('a', { class: 'btn line', href: app.link(n.t === 'Unit' ? 'map' : 'data', n.id) }, c.kind === 'fix' ? '고치러 가기' : n.t === 'Unit' ? '업무 보기' : '데이터 보기'), Btn({ icon: 'check', onclick: () => app.cmd('comment.done', { id: c.id, done: true }) }, c.kind === 'fix' ? '고쳤습니다' : '해결')) : null))) : Empty({ title: '남은 의견이나 수정 요청이 없습니다.' }));
}

// ── 수정 이력 ──
function History(app) {
  const s = useHistory(app, 'history', 40), undone = new Set((s.list || []).map((c) => c.undoOf).filter(Boolean));
  return h('div', { class: 'history' }, Note({}, '누가 무엇을 바꿨는지 모두 남습니다. 뒤에 고친 것과 겹치지 않으면 하나만 골라 되돌릴 수 있습니다.'), h('ol', null, (s.list || []).map((c) => h('li', { key: c.seq, class: cx(undone.has(c.seq) && 'undone') }, h('time', null, when(c.at)), h('div', null, h('p', null, c.label), h('small', null, `${c.author}, 바뀐 곳 ${c.ops.length}`)), undone.has(c.seq) ? h('small', { class: 'dim' }, '되돌림') : !app.locked && !c.undoOf && (app.lead || c.author === app.sign) ? Btn({ kind: 'bare', icon: 'undo', onclick: () => app.act('undo', { seq: c.seq }) }, '되돌리기') : null))), !s.end && s.list?.length ? Btn({ onclick: s.more }, '더 보기') : null);
}

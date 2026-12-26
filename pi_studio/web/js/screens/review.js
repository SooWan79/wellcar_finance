// 검토: 종이 한 장씩 봅니다. 맨 앞 장은 업무 전체, 그다음은 액티비티(L5)마다 한 장입니다. 현업은 읽고 맞는지 확인하고, 컨설턴트는 고치고 승인합니다.
import { h, cx } from '../lib/dom.js';
import { Btn, Code, Dir, DIR_NAME, Edit, Empty, Guess, Mark, Name, Note, Progress, Tabs, icon, when, day } from '../parts/bits.js';
import { Comments, check, approve, askFix } from '../parts/review.js';
import { Finding, editable } from '../parts/unit.js';
import { useHistory } from './home.js';
import { StartHere } from './talk.js';
import { COMMENT_KINDS, STATUS } from '../../core/schema.js';
import { kidsOf, kidIds, underIds, dataUnder, statusOf, progressOf, atLevel, processOf, orgOf, systemsOf, ioOf, evidenceOf, commentsOf, issuesOf, ancestorsOf, hasOpenFix, dutiesOf, usesOf, sheetsOf, shortCode } from '../../core/views.js';
import { checkUnder, openFindings, blockersOf, RULES } from '../../core/validate.js';
import { nearOf } from '../../core/flow.js';
import { processesOf, interviewsOf, mineFirst } from '../../core/todo.js';
import { answersOf } from '../../core/interview.js';

const ONLY = { '': '모두', open: '확인할 것', checked: '승인할 것', fix: '수정 요청' };

const isTop = (g, s) => g.node(s.unit).level === 3;
const titleOf = (g, s) => (isTop(g, s) ? '업무 개요' : g.node(s.unit).name);
const linkTo = (app, s, q = {}) => app.link('review', s.unit, { only: q.only, top: isTop(app.g, s) ? 1 : '' });
function stateOf(g, s) {
  const st = s.items.map((x) => statusOf(g, x)), left = st.filter((x) => x === 'draft').length;
  return { st, left, status: st.includes('fix') ? 'fix' : left ? 'draft' : st.every((x) => x === 'approved') ? 'approved' : 'checked' };
}

export function Review(app, id, q) {
  const g = app.g, procs = processesOf(g).filter((p) => kidIds(g, p.id).length), tab = q.tab === 'check' && !app.lead ? 'sheet' : q.tab || 'sheet';
  if (tab === 'history') return Frame(app, null, procs, tab, History(app));
  if (!procs.length) return h('main', { class: 'page' }, h('h1', null, '검토'), Empty({ title: '검토할 내용이 아직 없습니다.' }, h('p', null, '인터뷰를 L7까지 나누거나 텍스트로 업무를 넣으면, 그 초안을 여기서 확인하고 고칩니다.'), StartHere(app)));
  const at = g.is(id, 'Unit') ? processOf(g, id) : null, proc = at && procs.includes(at) ? at : mineFirst(g, procs, app.me).find((p) => { const c = progressOf(g, p.id); return app.lead ? c.fix || c.checked : c.draft; }) || procs[0];
  if (tab === 'check') return Frame(app, proc, procs, tab, Checks(app, proc));
  if (tab === 'notes') return Frame(app, proc, procs, tab, Notes(app, proc));

  const want = (s) => { const { st } = stateOf(g, s); return q.only === 'open' ? st.includes('draft') : q.only === 'checked' ? st.includes('checked') : q.only === 'fix' ? st.includes('fix') : true; };
  const all = sheetsOf(g, proc.id), list = all.filter(want);
  const aim = !g.is(id, 'Unit') ? '' : g.node(id).level === 3 ? (q.top ? id : '') : atLevel(g, id, 5)?.id || id, asked = aim && (all.find((s) => s.unit === aim) || all.find((s) => underIds(g, aim).includes(s.unit)));
  const todo = (s) => { const { st } = stateOf(g, s); return app.lead ? st.includes('fix') || st.includes('checked') : st.includes('draft'); };
  const now = asked || list.find(todo) || list[0];
  return Frame(app, proc, procs, tab, h('div', { class: 'review' }, SheetList(app, proc, all, list, now, q), now ? Sheet(app, now, all, q) : Empty({ title: '조건에 맞는 업무가 없습니다.' }, Btn({ onclick: () => app.go('review', proc.id) }, '모두 보기'))));
}

function Frame(app, proc, procs, tab, body) {
  const g = app.g, id = proc?.id || '', found = proc ? openFindings(g, id).filter((f) => f.level !== 'info').length : 0, notes = proc ? [...underIds(g, id), ...dataUnder(g, id).map((d) => d.id)].flatMap((x) => commentsOf(g, x)).filter((c) => !c.done).length : 0;
  return h('main', { class: cx('page wide-page review-page', `tab-${tab}`) }, h('div', { class: 'page-head' }, h('div', { class: 'review-pick' }, h('h1', null, '검토'), proc && h('select', { class: 'field', 'aria-label': '업무 고르기', value: id, onchange: (e) => app.go('review', e.target.value, { tab: tab === 'sheet' ? '' : tab }) }, procs.map((p) => h('option', { key: p.id, value: p.id }, p.name)))),
    Tabs({ label: '검토 화면', list: [{ id: 'sheet', name: '검토표' }, ...(app.lead ? [{ id: 'check', name: '검증 결과', count: found }] : []), { id: 'notes', name: '의견·수정 요청', count: notes }, { id: 'history', name: '수정 이력' }], on: tab, pick: (t) => app.go('review', id, { tab: t === 'sheet' ? '' : t }) })), body);
}

function SheetList(app, proc, all, list, now, q) {
  const g = app.g, count = progressOf(g, proc.id), wait = all.filter((s) => stateOf(g, s).left).length;
  const only = h('select', { class: 'field', 'aria-label': '보여 줄 것', value: q.only || '', onchange: (e) => app.go('review', proc.id, { only: e.target.value }) }, Object.entries(ONLY).map(([v, name]) => h('option', { key: v, value: v }, name)));
  const line = h('p', { class: 'sheet-todo' }, wait ? (app.lead ? `모두 ${all.length}장 가운데 ${wait}장에 현업이 확인할 것이 남았습니다.` : `모두 ${all.length}장 가운데 ${wait}장이 남았습니다. 한 장씩 읽고 맞으면 확인해 주세요.`) : app.lead ? `${all.length}장 모두 현업 확인을 마쳤습니다.` : '모두 확인하셨습니다. 고맙습니다.');
  if (app.small) return h('div', { class: 'sheet-pick' }, line, Progress({ count }), h('div', { class: 'filters' }, app.lead && only, h('select', { class: 'field', 'aria-label': '볼 장 고르기', value: now?.unit, onchange: (e) => app.jump(linkTo(app, all.find((s) => s.unit === e.target.value), q)) }, list.map((s) => { const { left, status } = stateOf(g, s); return h('option', { key: s.unit, value: s.unit }, `${isTop(g, s) ? '' : `${shortCode(g, s.unit)} `}${titleOf(g, s)}, ${left ? `${left}건 남음` : STATUS[status].name}`); }))));
  const Row = (s) => { const { left, status } = stateOf(g, s); return h('li', { key: s.unit }, h('a', { href: linkTo(app, s, q), class: cx(s === now && 'on'), 'aria-current': s === now ? 'true' : undefined }, !isTop(g, s) && Code(g, s.unit), h('span', { class: cx('name', status === 'draft' && 'draft', status === 'fix' && 'fix') }, titleOf(g, s)), h('span', { class: 'fill' }), status === 'draft' ? h('small', null, `${left}건`) : Mark({ status }))); };
  const top = list.filter((s) => isTop(g, s)), groups = kidsOf(g, proc.id).map((k) => ({ k, rows: list.filter((s) => s.unit === k.id || (!isTop(g, s) && underIds(g, k.id).includes(s.unit))) })).filter((x) => x.rows.length);
  return h('aside', { class: 'sheet-list' }, line, Progress({ count }), only, top.length ? h('ul', { key: 'top' }, top.map(Row)) : null, groups.map(({ k, rows }) => h('div', { key: k.id }, h('h3', null, Code(g, k.id), ' ', k.name), h('ul', null, rows.map(Row)))));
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

// 업무 개요 장에서 바로 채우는 칸
const FACTS = [['trigger', '시작 계기', '언제, 무엇을 계기로 시작하는지', true], ['finish', '끝나는 조건', '무엇이 되면 끝나는지', true], ['measure', '지표·목표', '잘했는지 보는 지표나 마감', true], ['freq', '주기·건수', '예: 연 1회'], ['effort', '걸리는 시간', '처음부터 끝까지'], ['wait', '기다리는 시간', '답이나 결재를 기다리는 시간']];

function Sheet(app, s, all, q) {
  const g = app.g, u = g.node(s.unit), top = isTop(g, s), ids = s.items, mine = new Set(ids), i = all.indexOf(s), go = (n) => app.jump(linkTo(app, all[n], q));
  const io = ioOf(g, u.id), shared = new Set(io.shared.map((r) => r.data.id)), near = nearOf(g, u.id), org = orgOf(g, u.id), help = dutiesOf(g, u.id).filter((d) => d.role !== '주관'), issues = issuesOf(g, u.id, !top), can = editable(app, u), set = (k) => (v) => app.cmd('unit.set', { id: u.id, props: { [k]: v }, was: { [k]: u[k] } });
  const rows = { in: io.input.filter((r) => !shared.has(r.data.id)), share: io.shared, out: io.output.filter((r) => !shared.has(r.data.id)) };
  const left = ids.filter((x) => g.node(x).status === 'draft' && !hasOpenFix(g, x)).length, stop = blockersOf(g), ripe = ids.filter((x) => g.node(x).status === 'checked' && !hasOpenFix(g, x) && !stop.has(x)).length, bad = app.lead ? checkUnder(g, u.id).filter((f) => !f.waived && f.level !== 'info' && mine.has(f.on) && f.rule !== 'E1') : [];
  const quotes = [...new Map((top ? [u.id, ...kidIds(g, u.id)] : underIds(g, u.id)).flatMap((x) => evidenceOf(g, x)).map((a) => [a.id, a])).values()].filter((a) => a.kind !== 'doc').sort((a, b) => a.ord - b.ord);
  const notes = ids.filter((x) => commentsOf(g, x).some((c) => !c.done)), next = () => { if (i < all.length - 1) go(i + 1); };
  const meta = [['담당', org ? org.node.name : h('span', { class: 'bad' }, '정해지지 않음')], ...help.map((d) => [d.role, d.org.name]), ['시스템', systemsOf(g, u.id).map((x) => x.name).join(', ') || '없음'], ...(top ? [] : FACTS.map(([k, name]) => u[k] && [name, u[k]])), u.rule && ['기준', u.rule]].filter(Boolean);
  const tell = (list) => list.map((n) => `${n.unit.name}${n.label ? ` (${n.label})` : ''}`).join(', ');
  const elsewhere = (d) => { const x = all.find((y) => y.items.includes(d)), use = usesOf(g, d), at = x ? null : processOf(g, use.makers[0] || use.users[0] || use.sharers[0]?.unit); return `‘${x ? titleOf(g, x) : at?.name || '다른 업무'}’에서 확인`; };
  const flow = near.before.length || near.after.length ? h('p', { class: 'paper-flow' }, near.before.length ? h('span', null, h('small', null, '앞 업무'), tell(near.before)) : null, near.after.length ? h('span', null, h('small', null, '다음 업무'), tell(near.after)) : null) : null;
  const acts = [
    left ? Btn({ key: 'agree', kind: app.lead && ripe ? 'line' : 'main', cls: 'agree', icon: 'check', onclick: async () => { const r = await check(app, ids, false); if (r && !app.lead && !r.result.skipped.length) next(); } }, app.lead ? `현업 확인으로 표시 (${left})` : left === 1 ? '맞습니다' : `남은 ${left}건 모두 맞습니다`) : null,
    app.lead && ripe ? Btn({ key: 'approve', kind: 'main', cls: 'stamp', onclick: () => approve(app, ids, false) }, `승인 (${ripe})`) : null,
    !left && !(app.lead && ripe) ? h('span', { key: 'none', class: 'dim' }, ids.every((x) => g.node(x).status === 'approved') ? '이 장은 모두 승인했습니다.' : app.lead ? '지금 승인할 것이 없습니다.' : '이 장은 확인을 마쳤습니다.') : null];
  return h('div', { key: u.id, class: 'sheet-area' }, h('article', { class: 'paper' },
    h('header', { class: 'paper-head' }, h('div', null, h('p', { class: 'dim small' }, ancestorsOf(g, u.id).slice(top ? 0 : 2).map((x) => x.name).join(' › ')), h('h2', null, !top && [Code(g, u.id), ' '], Edit(app, { id: `s:${u.id}:name`, value: u.name, can, label: '이름', cls: cx('title', statusOf(g, u.id)), save: set('name') }), Guess({ node: u })), u.detail && h('p', { class: 'detail' }, u.detail)), !app.small && SignBox(app, ids)),
    left && !app.locked ? h('p', { class: 'dim small how' }, '맞으면 네모를, 다르면 말풍선을 누르세요. 이름을 누르면 바로 고칠 수 있습니다.') : null,
    h('div', { class: 'paper-own' }, h('dl', { class: 'paper-meta' }, meta.map(([k, v]) => h('div', { key: k }, h('dt', null, k), h('dd', null, v)))), Tick(app, u.id, statusOf(g, u.id)),
    top && h('dl', { class: 'paper-def' }, FACTS.filter(([k]) => can || u[k]).map(([k, name, place, area]) => h('div', { key: k }, h('dt', null, name), h('dd', null, Edit(app, { id: `s:${u.id}:${k}`, value: u[k], can, area, place, label: name, save: set(k) })))))),
    !app.small && flow,
    kidIds(g, u.id).length ? h('section', null, h('h3', null, top ? '큰 단계' : '하는 일'), h('ol', { class: cx('tasks', top && 'steps') }, kidsOf(g, u.id).map((t) => (top ? Step(app, t, mine.has(t.id) ? null : all.find((x) => x.unit === t.id), q) : Line(app, t, true))))) : h('p', { class: 'dim' }, '아직 태스크로 나누지 않았습니다.'),
    h('section', null, h('h3', null, top ? '이 업무가 받고 만드는 데이터' : '데이터'), top && !['in', 'share', 'out'].some((k) => rows[k].some((r) => mine.has(r.data.id))) ? h('p', { class: 'dim small' }, '하나하나는 그 데이터를 만들거나 쓰는 장에서 확인합니다.') : null, h('div', { class: 'paper-io' }, ['in', 'share', 'out'].map((dir) => h('div', { key: dir }, h('h4', null, Dir(dir), DIR_NAME[dir]), rows[dir].length ? h('ul', null, rows[dir].map((r) => { const d = r.data, st = statusOf(g, d.id); return h('li', { key: d.id }, h('a', { href: app.link('data', d.id) }, Name({ g, node: d })), h('small', null, `${d.kind}${dir === 'in' && !r.madeOutside.length ? (d.isExternal ? ', 범위 밖에서' : ', 출처 모름') : dir === 'out' && !r.usedOutside.length ? (d.isFinal ? ', 최종 산출물' : ', 쓰는 곳 모름') : ''}`), mine.has(d.id) ? Tick(app, d.id, st) : top ? null : h('small', { class: 'dim' }, elsewhere(d.id))); })) : h('p', { class: 'dim small' }, '없음'))))),
    issues.length ? h('section', null, h('h3', null, '문제점'), h('ul', { class: 'paper-issues' }, issues.map(({ issue: x, unit }) => h('li', { key: x.id }, x.kind && h('span', { class: 'tag' }, x.kind), x.name, h('small', null, [x.effect && `영향: ${x.effect}`, unit.id !== u.id && `‘${unit.name}’에서`].filter(Boolean).join('. ')))))) : null,
    quotes.length ? h('section', { class: 'quotes' }, h('h3', null, '이렇게 말씀하셨습니다'), quotes.slice(0, 3).map((a) => { const v = g.from(a.id, 'ASKED')[0]; return h('blockquote', { key: a.id }, h('p', null, a.body.length > 220 ? `${a.body.slice(0, 220)}…` : a.body), h('footer', null, `${a.author || v?.person || '현업'}, `, h('a', { href: app.link('talk', v?.id, { at: a.id }) }, `인터뷰 ${a.ord}번`))); }), quotes.length > 3 && h('p', { class: 'dim small' }, `그 밖에 답변 ${quotes.length - 3}개`)) : null,
    app.small && h('details', { class: 'fold paper-more' }, h('summary', null, flow ? '앞뒤 업무와 결재란' : '결재란'), flow, SignBox(app, ids)),
    app.small && !app.locked && h('div', { class: 'paper-end' }, acts)),
  h('aside', { class: 'margin' }, notes.map((x) => h('div', { key: x, class: 'margin-item' }, h('p', { class: 'small' }, Name({ g, node: g.node(x) })), Comments(app, x, { add: false }))), bad.length ? bad.slice(0, 6).map((f) => Finding(app, f, { on: true })) : null, !notes.length && !bad.length ? h('p', { class: 'dim small' }, app.lead ? '남은 수정 요청이나 검증 문제가 없습니다.' : '남은 수정 요청이 없습니다.') : null),
  !app.locked && h('div', { class: 'sheet-bar' }, h('div', { class: 'turn' }, Btn({ icon: 'left', disabled: i <= 0, title: '앞 장', onclick: () => go(i - 1) }), h('small', null, `${all.length}장 중 ${i + 1}장째`), Btn({ icon: 'right', disabled: i >= all.length - 1, title: '다음 장', onclick: next })),
    Btn({ icon: 'say', onclick: () => askFix(app, u.id) }, '고칠 것이 있습니다'), !app.small && acts));
}

// 업무 개요 장의 큰 단계 한 줄. 더 나누지 않은 단계는 따로 한 장이 있습니다.
function Step(app, u, own, q) {
  const g = app.g, st = statusOf(g, u.id), n = kidIds(g, u.id).length, org = orgOf(g, u.id);
  return h('li', { key: u.id, class: cx('task', st) }, h('div', { class: 'task-row' }, Code(g, u.id), h('div', { class: 'task-main' }, Edit(app, { id: `s:${u.id}:name`, value: u.name, can: editable(app, u), label: '이름', cls: cx('inline', st), save: (v) => app.cmd('unit.set', { id: u.id, props: { name: v }, was: { name: u.name } }) }), Guess({ node: u }),
    h('small', null, [[org?.node.name, n && `하위 업무 ${n}개`, u.freq, u.effort, u.wait && `대기 ${u.wait}`].filter(Boolean).join(', '), u.detail].filter(Boolean).join('. '))), own ? h('a', { class: 'small', href: linkTo(app, own, q) }, '따로 확인') : Tick(app, u.id, st)));
}

// 태스크와 스텝 한 줄. 이름을 누르면 바로 고치고, 오른쪽에서 하나씩 확인합니다.
function Line(app, u, big) {
  const g = app.g, st = statusOf(g, u.id), kids = kidsOf(g, u.id), more = [u.effort, u.wait && `대기 ${u.wait}`, u.mode, u.freq].filter(Boolean).join(', ');
  return h('li', { key: u.id, class: cx('task', st) }, h('div', { class: 'task-row' }, Code(g, u.id), h('div', { class: 'task-main' }, u.kind === 'decision' && h('span', { class: 'tag' }, '판단'), Edit(app, { id: `s:${u.id}:name`, value: u.name, can: editable(app, u), label: '이름', cls: cx('inline', st), save: (v) => app.cmd('unit.set', { id: u.id, props: { name: v }, was: { name: u.name } }) }), Guess({ node: u }), big && (more || u.detail) ? h('small', null, [more, u.detail].filter(Boolean).join('. ')) : !big && u.detail ? h('small', null, u.detail) : null), Tick(app, u.id, st)),
    kids.length ? h('ol', { class: 'task-kids' }, kids.map((k) => Line(app, k, false))) : null);
}

// 하나씩 확인하는 네모와 고칠 것을 남기는 말풍선. 자판으로 확인하면 다음 네모로 옮겨 갑니다.
function Tick(app, id, st) {
  const n = app.g.node(id), boxes = () => [...document.querySelectorAll('.tickbox')];
  if (st === 'approved' || app.locked) return h('span', { class: 'tick-cell' }, Mark({ status: st }));
  const agree = async (e) => { const at = boxes().indexOf(e.currentTarget); if (await check(app, [id], false)) setTimeout(() => { const list = boxes(); if (document.activeElement === document.body) list[Math.min(at, list.length - 1)]?.focus({ preventScroll: true }); }); };
  return h('span', { class: 'tick-cell' }, st === 'draft' ? h('button', { type: 'button', class: 'tickbox', 'aria-label': `‘${n.name}’ 맞습니다`, title: '맞습니다', onclick: agree }, icon('check', 14)) : Mark({ status: st }), h('button', { type: 'button', class: 'askfix', 'aria-label': `‘${n.name}’ 고칠 것 남기기`, title: '고칠 것이 있습니다', onclick: () => askFix(app, id) }, icon('say', 15)));
}

// ── 검증 결과 ──
function Checks(app, proc) {
  const g = app.g, s = app.keep('checks', () => ({ waived: false, level: '' })), all = checkUnder(g, proc.id), open = all.filter((f) => !f.waived), waived = all.length - open.length, list = all.filter((f) => (s.waived || !f.waived) && (!s.level || f.level === s.level));
  const groups = [...new Set(list.map((f) => f.rule))].map((r) => ({ rule: r, rows: list.filter((f) => f.rule === r) })), count = (l) => open.filter((f) => f.level === l).length;
  const old = new Set(interviewsOf(g, proc.id).flatMap((v) => answersOf(g, v.id).map((a) => a.slot))), talk = interviewsOf(g, proc.id)[0], asks = open.filter((f) => RULES[f.rule].ask && !old.has(f.key));
  const send = async () => { const r = await app.act('followUps', { interview: talk.id, limit: 5 }); if (r?.result?.made) app.go('talk', talk.id); };
  return h('div', { class: 'checks' }, h('div', { class: 'checks-head' }, h('p', { class: 'found' }, open.length ? `오류 ${count('error')}건, 확인 필요 ${count('warn')}건, 참고 ${count('info')}건. 오류는 풀거나 예외로 인정해야 승인할 수 있습니다.` : '남은 검증 문제가 없습니다.'),
    h('div', { class: 'acts' }, h('select', { class: 'field', 'aria-label': '심각도', value: s.level, onchange: (e) => { s.level = e.target.value; app.draw(); } }, [['', '모두'], ['error', '오류'], ['warn', '확인 필요'], ['info', '참고']].map(([v, n]) => h('option', { key: v, value: v }, n))), waived ? h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: s.waived, onchange: (e) => { s.waived = e.target.checked; app.draw(); } }), h('span', null, `예외로 인정한 것 ${waived}`)) : null, app.lead && !app.locked && talk && asks.length ? Btn({ icon: 'say', onclick: send, title: '검증에서 찾은 빈칸을 현업에게 다시 묻습니다' }, '보완 질문 만들기') : null)),
    groups.map(({ rule, rows }) => h('section', { key: rule }, h('h3', null, RULES[rule].title, h('small', null, rows.length)), h('p', { class: 'dim small' }, RULES[rule].fix), h('div', { class: 'finding-list' }, rows.map((f) => { const n = g.node(f.on), p = n.t === 'Unit' ? ancestorsOf(g, f.on).slice(3).map((x) => x.name).join(' › ') : n.kind; return h('div', { key: f.key, class: cx('finding', f.level, f.waived && 'waived') }, h('p', null, h('a', { href: n.t === 'Unit' ? app.link('map', f.on) : app.link('data', f.on) }, n.t === 'Unit' && [Code(g, f.on), ' '], n.name), p && h('small', null, p)), f.waived ? h('p', { class: 'dim small' }, `예외 인정: ${f.waived.reason} (${f.waived.author})`) : f.text && h('p', { class: 'dim small' }, f.text), app.lead && !app.locked && (f.waived ? h('button', { type: 'button', class: 'linky', onclick: () => app.cmd('waive.del', { id: f.waived.id }) }, '인정 거두기') : f.rule === 'E2' ? h('a', { class: 'linky', href: app.link('review', proc.id, { tab: 'notes' }) }, '수정 요청 보고 처리하기') : h('button', { type: 'button', class: 'linky', onclick: async () => { const v = await app.form({ title: '예외로 인정하기', text: `‘${n.name}’: ${RULES[f.rule].title}`, ok: '인정하기', fields: [{ id: 'reason', label: '까닭', type: 'area', rows: 3, need: true, hint: '산출물의 검증 결과에 함께 적힙니다.' }] }); if (v) app.cmd('waive.add', { on: f.on, rule: f.rule, reason: v.reason }); } }, '예외로 인정'))); })))));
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

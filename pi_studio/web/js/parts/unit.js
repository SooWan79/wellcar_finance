// 업무 단위의 정의: 담당, 시스템, 시간, Input·공유·Output 데이터, 연결 업무, 문제점, 근거, 의견
import { h, cx } from '../lib/dom.js';
import { Btn, Edit, Name, Lv, Code, Dir, DIR_NAME, Mark, Guess, icon } from './bits.js';
import { ReviewActs, Signed, Comments, reopen } from './review.js';
import { UNIT_KINDS, MODES, DUTY, ISSUE_KINDS, ACCESS } from '../../core/schema.js';
import { kidsOf, kidIds, parentOf, orgOf, dutiesOf, systemsOf, evidenceOf, issuesOf, statusOf, rollOf, levelNames, underIds, pathOf, processOf, isReviewed } from '../../core/views.js';
import { ioOf, nearOf, peerOf } from '../../core/links.js';
import { orderWritten } from '../../core/flow.js';
import { check as findings, RULES, LEVEL_NAME } from '../../core/validate.js';
import { addOutline } from '../screens/talk.js';

const namesOf = (g, type) => g.all(type).map((n) => n.name).sort((a, b) => a.localeCompare(b, 'ko'));
export const editable = (app, n) => !app.locked && (app.lead || n.status !== 'approved');

export function UnitPanel(app, id, { close } = {}) {
  const g = app.g, u = g.node(id);
  if (u?.t !== 'Unit') return null;
  const can = editable(app, u), kids = kidsOf(g, id), level = levelNames(g)[u.level - 1], status = kids.length ? rollOf(g, id) : statusOf(g, id);
  const set = (k) => (v) => app.cmd('unit.set', { id, props: { [k]: v }, was: { [k]: u[k] } });
  const bad = findings(g).filter((f) => f.on === id);
  return h('div', { key: id, class: 'def' },
    h('header', { class: 'def-head' }, h('p', { class: 'def-kind' }, Lv(u.level), `${level} `, Code(g, id), h('span', { class: 'fill' }), Mark({ status, text: true }), Guess({ node: u }), close && Btn({ kind: 'bare', icon: 'close', label: '닫기', title: '닫기', onclick: close })),
      h('h2', null, Edit(app, { id: `${id}:name`, value: u.name, can, label: '이름', cls: cx('title', status), save: set('name') })), Signed({ node: u }), u.level >= 4 ? ReviewActs(app, id, { deep: kids.length > 0 }) : isReviewed(g, u) && h('div', { class: 'review-acts' }, h('a', { class: 'btn line', href: app.link('review', id, { top: 1 }) }, '검토표로 가기'), app.lead && !app.locked && u.status === 'approved' && Btn({ kind: 'bare', onclick: () => reopen(app, [id], false) }, '업무 전체의 정의만 승인 취소'))),
    bad.length ? h('section', { class: 'def-found' }, bad.map((f) => Finding(app, f))) : null,
    u.level >= 3 && Basics(app, u, can, set),
    u.level >= 3 && Flows(app, u, can),
    u.level >= 3 && Near(app, u, can),
    kids.length || (can && u.level < 7) ? Kids(app, u, kids, can) : null,
    u.level >= 3 && Issues(app, u, can),
    Evidence(app, id),
    h('section', null, h('h3', null, '의견'), Comments(app, id)),
    can && Moves(app, u));
}

const Row = (name, ...kids) => h('div', { class: 'def-row' }, h('dt', null, name), h('dd', null, kids));

function Basics(app, u, can, set) {
  const g = app.g, id = u.id, org = orgOf(g, id), duty = dutiesOf(g, id), leaf = !kidIds(g, id).length, own = g.to(id, 'USES'), below = systemsOf(g, id).filter((s) => !own.includes(s));
  const orgs = namesOf(g, 'Org'), of = (role) => duty.filter((d) => d.role === role).map((d) => d.org.name).join(', ');
  const main = of('주관'), more = app.keep(`duty:${id}`, () => ({})), whole = u.level < 5 || more.whole; // 시작 계기, 끝, 지표는 L3와 L4에 늘 보이고, 그 아래는 적혀 있거나 찾을 때만 보입니다
  const Fact = (k, name, place, area = false) => (u[k] || (can && (whole || !area)) ? Row(name, Edit(app, { id: `${id}:${k}`, value: u[k], can, area, place, label: name, save: set(k) })) : null);
  return h('section', null, h('dl', null,
    Row('담당', Edit(app, { id: `${id}:org`, value: main, list: orgs, can, place: org ? `${org.node.name} (${org.via === 'up' ? '상위에서' : '하위에서'})` : '정해 주세요', label: '담당 부서', cls: !org && 'need', save: (name) => app.cmd('unit.org', { id, name, role: '주관' }) })),
    DUTY.slice(1).filter((r) => of(r) || more[r]).map((role) => Row(role, Edit(app, { id: `${id}:${role}`, value: of(role), list: orgs, can, label: `${role} 부서`, save: (name) => app.cmd('unit.org', { id, name, role }) }))),
    Row('시스템', h('span', { class: 'pills' }, own.map((s) => h('span', { key: s.id, class: 'pill' }, s.name, can && h('button', { type: 'button', 'aria-label': `${s.name} 빼기`, onclick: () => app.cmd('unit.system', { id, name: s.name, remove: true }) }, icon('close', 11)))), below.map((s) => h('span', { key: s.id, class: 'pill from-below', title: '하위 업무에서 쓰는 시스템' }, s.name)), can && Edit(app, { id: `${id}:sys`, value: '', list: namesOf(g, 'System'), place: '추가', label: '시스템 추가', save: (name) => app.cmd('unit.system', { id, name }) }))),
    Fact('trigger', '시작 계기', '언제, 무엇을 계기로 시작하는지', true), Fact('finish', '끝나는 조건', '무엇이 되면 끝나는지', true), Fact('measure', '지표·목표', '잘했는지 보는 지표나 마감', true),
    Fact('freq', '주기·건수', '예: 월 1회'), Fact('effort', '걸리는 시간', '손이 가는 시간. 예: 2일, 30분'), Fact('wait', '기다리는 시간', '답이나 결재를 기다리는 시간'),
    Row('처리 방식', Edit(app, { id: `${id}:mode`, value: u.mode, can, place: '고르기', label: '처리 방식', options: [['', '정하지 않음'], ...MODES.map((m) => [m, m])], save: set('mode') })),
    (leaf || u.kind === 'decision') && Row('종류', Edit(app, { id: `${id}:kind`, value: u.kind, can, label: '종류', options: Object.entries(UNIT_KINDS), save: set('kind') })),
    Row('기준·규칙', Edit(app, { id: `${id}:rule`, value: u.rule, can, area: true, place: '판단 기준이나 지켜야 할 규칙', label: '기준과 규칙', save: set('rule') })),
    Row('설명', Edit(app, { id: `${id}:detail`, value: u.detail, can, area: true, place: '어떻게 하는 일인지', label: '설명', save: set('detail') }))),
  can && h('p', { class: 'adds' }, DUTY.slice(1).filter((r) => !of(r) && !more[r]).map((r) => h('button', { key: r, type: 'button', class: 'linky', onclick: () => { more[r] = true; app.editing = { id: `${id}:${r}`, draft: '' }; app.draw(); } }, `${r} 부서 추가`)), !whole && h('button', { key: 'whole', type: 'button', class: 'linky', onclick: () => { more.whole = true; app.draw(); } }, '시작 계기·지표 적기')));
}

// Input, 공유 데이터, Output. 하위가 있으면 하위에 적힌 것을 모아 보여 줍니다.
function Flows(app, u, can) {
  const g = app.g, id = u.id, io = ioOf(g, id), shared = new Set(io.shared.map((r) => r.data.id)), leaf = !kidIds(g, id).length;
  const units = (list) => [...new Map(list.map((x) => peerOf(g, id, x)).filter(Boolean).map((x) => [x.id, x])).values()].map((x) => { const p = processOf(g, x.id), mine = processOf(g, id); return p && mine && p.id !== mine.id && p.id !== x.id ? `${p.name}의 ${x.name}` : x.name; }).join(', ');
  const note = {
    in: (r) => (r.from.length ? ['어디에서: ', units(r.from)] : r.data.isExternal ? '분석 범위 밖에서 받는 자료' : h('span', { class: 'bad' }, '출처를 모름')),
    out: (r) => (r.to.length ? ['어디로: ', units(r.to)] : r.data.isFinal ? '최종 산출물' : h('span', { class: 'bad' }, '쓰는 곳을 모름')),
    share: (r) => [r.access.some((a) => a.access === '수정') ? '함께 고침' : '조회', ...(g.to(r.data.id, 'OWNED_BY')[0] ? [`, 책임 ${g.to(r.data.id, 'OWNED_BY')[0].name}`] : [', ', h('span', { class: 'bad' }, '책임 부서 없음')]), g.to(r.data.id, 'STORED_IN')[0] && `, 원본 ${g.to(r.data.id, 'STORED_IN')[0].name}`],
  };
  const list = { in: io.input.filter((r) => !shared.has(r.data.id)), share: io.shared, out: io.output.filter((r) => !shared.has(r.data.id)) };
  const mine = (dir, d) => (dir === 'in' ? g.edge('INPUT', d, id) : g.edge(dir === 'out' ? 'OUTPUT' : 'SHARES', id, d));
  const add = async (dir, name) => { const r = await app.cmd('io.add', { unit: id, dir, name }); return r; };
  return h('section', { class: 'def-io' }, ['in', 'share', 'out'].map((dir) => h('div', { key: dir }, h('h3', null, Dir(dir), DIR_NAME[dir], list[dir].length ? h('small', null, list[dir].length) : null),
    h('ul', null, list[dir].map((r) => h('li', { key: r.data.id }, h('a', { href: app.link('data', r.data.id) }, Name({ g, node: r.data })), h('small', null, note[dir](r)),
      can && mine(dir, r.data.id) && h('span', { class: 'row-acts' }, dir === 'share' && Btn({ kind: 'bare', icon: 'swap', title: r.access.some((a) => a.access === '수정') ? '조회만 하는 것으로 바꾸기' : '함께 고치는 것으로 바꾸기', onclick: () => app.cmd('io.add', { unit: id, dir, data: r.data.id, access: r.access.some((a) => a.access === '수정') ? ACCESS[0] : ACCESS[1] }) }), Btn({ kind: 'bare', icon: 'close', title: `‘${r.data.name}’ 빼기`, onclick: () => app.cmd('io.del', { unit: id, dir, data: r.data.id }) }))))),
    !list[dir].length && !can && h('p', { class: 'dim small' }, '없음'),
    can && Edit(app, { id: `${id}:io:${dir}`, value: '', list: namesOf(g, 'Data'), place: `${DIR_NAME[dir]} 추가`, cls: 'adder', save: (name) => add(dir, name) }))),
  !leaf && h('p', { class: 'dim small' }, io.inner.length ? `하위 업무에 적힌 것을 모았습니다. 이 안에서 만들어 이 안에서만 쓰는 데이터 ${io.inner.length}개는 뺐습니다.` : '하위 업무에 적힌 것을 모았습니다.'));
}

function Near(app, u, can) {
  const g = app.g, id = u.id, near = nearOf(g, id), parent = parentOf(g, id), rows = (list, side) => list.map((n) => {
    const e = side === 'before' ? g.edge('NEXT', n.unit.id, id) : g.edge('NEXT', id, n.unit.id);
    return h('li', { key: n.unit.id }, h('a', { href: app.link('map', n.unit.id) }, Code(g, n.unit.id), ' ', n.unit.name), h('small', null, [n.flow && (n.back ? '되돌아감' : n.implied ? '차례로 이어짐' : '순서'), n.label && `조건 ‘${n.label}’`, n.data.length && `데이터 ${n.data.map((d) => d.name).join(', ')}`].filter(Boolean).join(', ')),
      can && e && h('span', { class: 'row-acts' }, side === 'after' && Btn({ kind: 'bare', icon: 'pen', title: '조건 고치기', onclick: async () => { const v = await app.form({ title: `‘${n.unit.name}’(으)로 가는 조건`, fields: [{ id: 'label', label: '조건', value: e.label, place: '예: 적합, 반려' }] }); if (v) app.cmd('flow.link', { from: id, to: n.unit.id, label: v.label }); } }), Btn({ kind: 'bare', icon: 'close', title: '이 순서 끊기', onclick: () => app.cmd('flow.unlink', side === 'before' ? { from: n.unit.id, to: id } : { from: id, to: n.unit.id }) })));
  });
  const join = async () => {
    const pool = underIds(g, processOf(g, id)?.id || parent.id).map((x) => g.node(x)).filter((x) => x.level === u.level && x.id !== id);
    const v = await app.form({ title: `‘${u.name}’ 다음 업무`, ok: '잇기', fields: [{ id: 'to', label: '다음에 하는 업무', type: 'pick', options: pool.map((x) => [x.id, `${pathOf(g, x.id).split(' › ').slice(3).join(' › ')}`]), value: pool[0]?.id }, { id: 'label', label: '조건', hint: '판단 뒤에 갈라질 때만 적으세요. 예: 적합, 반려' }] });
    if (v?.to) app.cmd('flow.link', { from: id, to: v.to, label: v.label });
  };
  const none = !near.before.length && !near.after.length && !near.shared.length;
  return h('section', { class: 'def-near' }, h('h3', null, '연결 업무'),
    [['before', '앞 업무'], ['after', '뒤 업무'], ['shared', '데이터를 함께 쓰는 업무']].map(([k, name]) => (near[k].length ? h('div', { key: k }, h('h4', null, name), h('ul', null, k === 'shared' ? near[k].map((n) => h('li', { key: n.unit.id }, h('a', { href: app.link('map', n.unit.id) }, Code(g, n.unit.id), ' ', n.unit.name), h('small', null, n.data.map((d) => d.name).join(', ')))) : rows(near[k], k))) : null)),
    none && h('p', { class: 'dim small' }, '이어진 업무가 없습니다.'),
    can && parent && u.level > 3 ? h('p', { class: 'adds' }, h('button', { type: 'button', class: 'linky', onclick: join }, '다음 업무 잇기'), kidIds(g, id).length > 1 && orderWritten(g, id) ? h('button', { type: 'button', class: 'linky', onclick: () => app.cmd('flow.reset', { parent: id }) }, '하위 순서를 차례대로 다시 잇기') : null) : null);
}

function Kids(app, u, kids, can) {
  const g = app.g, name = levelNames(g)[u.level];
  return h('section', { class: 'def-kids' }, h('h3', null, `L${u.level + 1} ${name}`, kids.length ? h('small', null, kids.length) : null),
    kids.length ? h('ol', null, kids.map((k) => h('li', { key: k.id }, h('a', { href: app.link('map', k.id) }, Code(g, k.id), ' ', Name({ g, node: k, roll: true })), k.kind === 'decision' && h('small', null, '판단')))) : null,
    can && h('div', { class: 'adds' }, Edit(app, { id: `${u.id}:kid`, value: '', place: `${name} 추가`, cls: 'adder', save: (v) => app.cmd('unit.add', { parent: u.id, name: v }) }), h('button', { type: 'button', class: 'linky', onclick: () => addOutline(app, u.id) }, '텍스트로 여러 개 넣기')));
}

function Issues(app, u, can) {
  const g = app.g, rows = issuesOf(g, u.id, true);
  const write = async (issue) => {
    const v = await app.form({ title: issue ? '문제점 고치기' : '문제점 적기', fields: [{ id: 'name', label: '문제점', type: 'area', rows: 2, need: true, value: issue?.name }, { id: 'kind', label: '종류', type: 'pick', value: issue?.kind || '', options: [['', '고르지 않음'], ...ISSUE_KINDS.map((k) => [k, k])] }, { id: 'effect', label: '영향', value: issue?.effect, place: '예: 취합이 이틀 늦어짐' }, { id: 'idea', label: '개선 의견', value: issue?.idea }] });
    if (!v) return;
    if (issue) app.cmd('issue.set', { id: issue.id, props: v, was: { name: issue.name, kind: issue.kind, effect: issue.effect, idea: issue.idea } }); else app.cmd('issue.add', { unit: u.id, ...v });
  };
  if (!rows.length && !can) return null;
  return h('section', { class: 'def-issues' }, h('h3', null, '문제점', rows.length ? h('small', null, rows.length) : null),
    h('ul', null, rows.map(({ issue: i, unit }) => h('li', { key: i.id }, h('p', null, i.name), h('small', null, [i.kind, i.effect && `영향: ${i.effect}`, i.idea && `의견: ${i.idea}`, unit.id !== u.id && `‘${unit.name}’에서`, i.inferred && 'AI 추정'].filter(Boolean).join('. ')), can && h('span', { class: 'row-acts' }, Btn({ kind: 'bare', icon: 'pen', title: '문제점 고치기', onclick: () => write(i) }), Btn({ kind: 'bare', icon: 'trash', title: '문제점 지우기', onclick: () => app.cmd('issue.del', { id: i.id }) }))))),
    can && h('p', { class: 'adds' }, h('button', { type: 'button', class: 'linky', onclick: () => write(null) }, '문제점 추가')));
}

// 이 내용이 나온 인터뷰 답변
export function Evidence(app, id) {
  const g = app.g, list = evidenceOf(g, id), n = g.node(id);
  if (!list.length) return n.inferred ? h('section', { class: 'def-evidence' }, h('h3', null, '근거'), h('p', { class: 'dim small' }, '인터뷰 답변에 나오지 않은 내용입니다. 앞뒤 흐름을 보고 AI가 채웠습니다.')) : null;
  return h('section', { class: 'def-evidence' }, h('h3', null, '근거가 된 답변'), list.slice(0, 4).map((a) => { const v = g.from(a.id, 'ASKED')[0], s = app.keep(`ev:${a.id}`, () => ({ open: false })), long = a.body.length > 150; return h('blockquote', { key: a.id }, h('p', { class: 'question' }, a.question), h('p', null, long && !s.open ? `${a.body.slice(0, 150)}… ` : `${a.body} `, long && h('button', { type: 'button', class: 'linky', onclick: () => { s.open = !s.open; app.draw(); } }, s.open ? '줄이기' : '더 보기')), h('footer', null, `${a.author || v?.person || '현업'}, `, h('a', { href: app.link('talk', v?.id, { at: a.id }) }, `인터뷰 ${a.ord}번`))); }), list.length > 4 && h('p', { class: 'dim small' }, `그 밖에 ${list.length - 4}개 답변`));
}

export function Finding(app, f, { on = false } = {}) {
  const g = app.g, rule = RULES[f.rule], n = g.node(f.on), to = n.t === 'Unit' ? app.link('map', f.on) : app.link('data', f.on);
  const waive = async () => { const v = await app.form({ title: '예외로 인정하기', text: `‘${n.name}’: ${rule.title}`, ok: '인정하기', fields: [{ id: 'reason', label: '까닭', type: 'area', rows: 3, need: true, hint: '산출물의 검증 결과에 함께 적힙니다.' }] }); if (v) app.cmd('waive.add', { on: f.on, rule: f.rule, reason: v.reason }); };
  return h('div', { key: f.key, class: cx('finding', f.level, f.waived && 'waived') }, h('p', null, h('b', null, f.waived ? '예외 인정' : LEVEL_NAME[f.level]), on ? h('a', { href: to }, n.name) : rule.title), h('p', { class: 'dim small' }, f.waived ? `${f.waived.reason} (${f.waived.author})` : `${f.text ? `${f.text} ` : ''}${rule.fix}`),
    app.lead && !app.locked && (f.waived ? h('button', { type: 'button', class: 'linky', onclick: () => app.cmd('waive.del', { id: f.waived.id }) }, '인정 거두기') : f.rule === 'E2' ? null : h('button', { type: 'button', class: 'linky', onclick: waive }, '예외로 인정')));
}

function Moves(app, u) {
  const g = app.g, id = u.id, parent = parentOf(g, id), kids = parent ? kidIds(g, parent.id) : [], i = kids.indexOf(id);
  if (!parent && !app.lead) return null;
  const move = async () => {
    const pool = g.all('Unit').filter((x) => x.level === u.level - 1).map((x) => [x.id, pathOf(g, x.id)]);
    const v = await app.form({ title: `‘${u.name}’ 옮기기`, ok: '옮기기', fields: [{ id: 'parent', label: `어느 L${u.level - 1} 아래로 옮길까요?`, type: 'pick', options: pool, value: parent.id }] });
    if (v && v.parent !== parent.id) app.cmd('unit.place', { id, parent: v.parent, after: kidIds(g, v.parent).at(-1) || null });
  };
  const del = async () => { const n = underIds(g, id).length - 1; if (await app.sure(`‘${u.name}’ 지우기`, n ? `하위 ${n}개와, 다른 곳에서 쓰지 않는 데이터도 함께 지워집니다. 되돌리기로 살릴 수 있습니다.` : '되돌리기로 살릴 수 있습니다.')) { const r = await app.cmd('unit.del', { id }); if (r && parent) app.go('map', parent.id); } };
  return h('section', { class: 'def-moves' }, parent && [Btn({ key: 'up', icon: 'up', disabled: i <= 0, onclick: () => app.cmd('unit.place', { id, parent: parent.id, after: kids[i - 2] || null }) }, '앞으로'), Btn({ key: 'down', icon: 'down', disabled: i < 0 || i >= kids.length - 1, onclick: () => app.cmd('unit.place', { id, parent: parent.id, after: kids[i + 1] }) }, '뒤로'), u.level > 1 && Btn({ key: 'move', icon: 'swap', onclick: move }, '다른 묶음으로'),
    Btn({ key: 'add', icon: 'plus', onclick: async () => { const v = await app.form({ title: `‘${u.name}’ 다음에 추가`, ok: '추가', fields: [{ id: 'name', label: '이름', need: true }, { id: 'kind', label: '종류', type: 'pick', options: Object.entries(UNIT_KINDS), value: 'work' }] }); if (v) app.cmd('unit.add', { parent: parent.id, after: id, name: v.name, kind: v.kind }); } }, '다음에 추가')], Btn({ key: 'del', cls: 'bad', icon: 'trash', onclick: del }, '지우기'));
}

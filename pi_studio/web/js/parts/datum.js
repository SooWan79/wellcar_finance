// 데이터 정의: 형태, 항목, 책임 부서, 원본 위치, 만드는 곳과 쓰는 곳
import { h, cx } from '../lib/dom.js';
import { Btn, Edit, Mark, Guess, Code, icon } from './bits.js';
import { ReviewActs, Signed, Comments } from './review.js';
import { editable, Evidence, Finding } from './unit.js';
import { DATA_KINDS } from '../../core/schema.js';
import { usesOf, itemsOf, statusOf, isShared, orgOf, processOf } from '../../core/views.js';
import { check as findings, likeness } from '../../core/validate.js';

export function DataPanel(app, id, { close } = {}) {
  const g = app.g, d = g.node(id);
  if (d?.t !== 'Data') return null;
  const can = editable(app, d), status = statusOf(g, id), set = (k) => (v) => app.cmd('data.set', { id, props: { [k]: v }, was: { [k]: d[k] } }), bad = findings(g).filter((f) => f.on === id);
  const owner = g.to(id, 'OWNED_BY')[0], store = g.to(id, 'STORED_IN')[0], { makers, users, sharers } = usesOf(g, id), names = (t) => g.all(t).map((n) => n.name).sort((a, b) => a.localeCompare(b, 'ko'));
  const Row = (name, ...kids) => h('div', { class: 'def-row' }, h('dt', null, name), h('dd', null, kids));
  const place = (list, more = () => null) => h('ul', null, list.map((x) => { const u = g.node(x), p = processOf(g, x); return h('li', { key: x }, h('a', { href: app.link('map', x) }, Code(g, x), ' ', u.name), h('small', null, [p && p.id !== x && p.name, orgOf(g, x)?.node.name, more(x)].filter(Boolean).join(', '))); }));
  const merge = async () => {
    const pool = g.all('Data').filter((x) => x.id !== id).sort((a, b) => likeness(d.name, b.name) - likeness(d.name, a.name));
    const v = await app.form({ title: `‘${d.name}’을(를) 다른 데이터에 합치기`, ok: '합치기', text: '고른 데이터만 남고, 만드는 곳, 쓰는 곳, 항목이 그쪽으로 옮겨 갑니다. 되돌리기로 나눌 수 있습니다.', fields: [{ id: 'to', label: '남길 데이터', type: 'pick', options: pool.map((x) => [x.id, x.name]), value: pool[0]?.id }] });
    if (v?.to) { const r = await app.cmd('data.merge', { from: id, to: v.to }); if (r) app.go('data', v.to); }
  };
  return h('div', { key: id, class: 'def' },
    h('header', { class: 'def-head' }, h('p', { class: 'def-kind' }, h('span', { class: 'lv' }, '데이터'), isShared(g, id) && h('span', { class: 'tag' }, '공유'), h('span', { class: 'fill' }), Mark({ status, text: true }), Guess({ node: d }), close && Btn({ kind: 'bare', icon: 'close', title: '닫기', onclick: close })),
      h('h2', null, Edit(app, { id: `${id}:name`, value: d.name, can, label: '이름', cls: cx('title', status), save: set('name') })), Signed({ node: d }), ReviewActs(app, id)),
    bad.length ? h('section', { class: 'def-found' }, bad.map((f) => Finding(app, f))) : null,
    h('section', null, h('dl', null,
      Row('형태', Edit(app, { id: `${id}:kind`, value: d.kind, can, label: '형태', options: DATA_KINDS.map((k) => [k, k]), save: set('kind') })),
      Row('책임 부서', Edit(app, { id: `${id}:owner`, value: owner?.name || '', list: names('Org'), can, place: '정해 주세요', label: '책임 부서', cls: !owner && isShared(g, id) && 'need', save: (name) => app.cmd('data.owner', { id, name }) })),
      Row('원본 위치', Edit(app, { id: `${id}:store`, value: store?.name || '', list: names('System'), can, place: '시스템이나 폴더', label: '원본 위치', save: (name) => app.cmd('data.store', { id, name }) })),
      Row('출처와 쓰임', h('span', { class: 'ticks' }, [['isExternal', '이 분석 범위 밖에서 받음'], ['isFinal', '최종 산출물']].map(([k, name]) => h('label', { key: k, class: 'tick' }, h('input', { type: 'checkbox', checked: d[k], disabled: !can, onchange: (e) => set(k)(e.target.checked) }), h('span', null, name))))),
      Row('설명', Edit(app, { id: `${id}:detail`, value: d.detail, can, area: true, place: '무엇을 담은 자료인지', label: '설명', save: set('detail') })))),
    Items(app, d, can),
    h('section', { class: 'def-near' }, h('h3', null, '만드는 곳과 쓰는 곳'),
      h('div', null, h('h4', null, '만드는 업무'), makers.length ? place(makers) : h('p', { class: cx('small', d.isExternal ? 'dim' : 'bad') }, d.isExternal ? '분석 범위 밖(외부 기관이나 다루지 않는 업무)에서 받는 자료입니다.' : '적혀 있지 않습니다.')),
      h('div', null, h('h4', null, '받아 쓰는 업무'), users.length ? place(users) : h('p', { class: cx('small', d.isFinal || sharers.length ? 'dim' : 'bad') }, d.isFinal ? '최종 산출물입니다.' : sharers.length ? '함께 쓰는 업무만 있습니다.' : '적혀 있지 않습니다.')),
      sharers.length ? h('div', null, h('h4', null, '함께 쓰는 업무'), place(sharers.map((s) => s.unit), (x) => sharers.find((s) => s.unit === x).access)) : null,
      h('p', { class: 'adds' }, h('a', { href: app.link('graph', '', { kind: 'ahead', of: id }) }, '이 데이터가 바뀌면 영향을 받는 곳'))),
    Evidence(app, id),
    h('section', null, h('h3', null, '의견'), Comments(app, id)),
    can && h('section', { class: 'def-moves' }, app.lead && Btn({ icon: 'swap', onclick: merge }, '다른 데이터에 합치기'), Btn({ cls: 'bad', icon: 'trash', onclick: async () => { if (await app.sure(`‘${d.name}’ 지우기`, '이 데이터를 쓰는 업무의 Input, Output에서도 빠집니다. 되돌리기로 살릴 수 있습니다.') && await app.cmd('data.del', { id })) app.go('data'); } }, '지우기')));
}

function Items(app, d, can) {
  const items = itemsOf(d), save = (list) => app.cmd('data.set', { id: d.id, props: { items: JSON.stringify(list) }, was: { items: d.items } });
  const edit = async () => { const v = await app.form({ title: `‘${d.name}’의 항목`, wide: true, text: '한 줄에 하나씩 적습니다. 설명이 있으면 쌍점(:) 뒤에 적으세요.', fields: [{ id: 'text', label: '항목', type: 'area', rows: 12, value: items.map((i) => (i.note ? `${i.name}: ${i.note}` : i.name)).join('\n'), place: '본부명\n계정과목: 비용 계정 5자리\n금액: 백만 원 단위' }] }); if (v) save(v.text.split('\n').map((t) => { const at = t.search(/[:：]/); return at > 0 ? { name: t.slice(0, at).trim(), note: t.slice(at + 1).trim() } : { name: t.trim() }; }).filter((i) => i.name)); };
  return h('section', { class: 'def-items' }, h('h3', null, '항목', items.length ? h('small', null, items.length) : null), items.length ? h('ul', null, items.map((i) => h('li', { key: i.name }, i.name, i.note && h('small', null, i.note)))) : h('p', { class: 'dim small' }, '안에 든 칸(필드)을 적어 두면 데이터 정의서에 들어갑니다.'), can && h('p', { class: 'adds' }, h('button', { type: 'button', class: 'linky', onclick: edit }, items.length ? '항목 고치기' : '항목 적기')));
}

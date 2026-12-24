// 분해 구조 나무. 펼친 가지는 기억해 두고, 고른 항목까지는 저절로 펼칩니다.
import { h, cx } from '../lib/dom.js';
import { Code, Mark, icon } from './bits.js';
import { rootsOf, kidsOf, kidIds, ancestorsOf, rollOf } from '../../core/views.js';

export function Tree(app, { sel, link, upto = 7 }) {
  const g = app.g, s = app.keep(`tree:${app.p.id}`, () => ({ open: new Set(g.all('Unit').filter((u) => u.level <= 2).map((u) => u.id)), at: '' }));
  if (sel && s.at !== sel) { s.at = sel; for (const u of ancestorsOf(g, sel)) s.open.add(u.id); if (g.node(sel)?.level <= 4) s.open.add(sel); }
  const row = (u) => {
    const kids = u.level < upto ? kidIds(g, u.id) : [], open = s.open.has(u.id), status = u.level >= 3 ? rollOf(g, u.id) : '';
    return h('li', { key: u.id, role: 'treeitem', 'aria-expanded': kids.length ? String(open) : undefined, 'aria-selected': String(u.id === sel) },
      h('div', { class: cx('tree-row', `l${u.level}`, u.id === sel && 'on'), drawn: (el) => { if (u.id === sel && el._on_ !== sel) { el._on_ = sel; el.scrollIntoView({ block: 'nearest' }); } else if (u.id !== sel) el._on_ = ''; } },
        kids.length ? h('button', { type: 'button', class: cx('twist', open && 'open'), 'aria-label': `${u.name} ${open ? '접기' : '펼치기'}`, onclick: () => { if (open) s.open.delete(u.id); else s.open.add(u.id); app.draw(); } }, icon('right', 12)) : h('i', { class: 'twist' }),
        h('a', { href: link(u) }, Code(g, u.id), h('span', { class: cx('name', status === 'fix' && 'fix', status === 'draft' && 'draft', u.inferred && u.status === 'draft' && 'guess') }, u.name)), kidIds(g, u.id).length || u.level >= 4 ? status !== 'draft' && Mark({ status: status === 'fix' ? '' : status || 'draft' }) : null),
      open && kids.length ? h('ul', { role: 'group' }, kidsOf(g, u.id).map(row)) : null);
  };
  return h('ul', { class: 'tree', role: 'tree', 'aria-label': '업무 구조' }, rootsOf(g).map(row));
}

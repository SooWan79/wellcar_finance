// 부서와 시스템 이름 정리: 같은 곳을 다르게 적은 것은 하나로 합치고, 부서인지 회의체인지 바깥 기관인지 바로잡습니다.
import { h } from '../lib/dom.js';
import { Edit } from './bits.js';
import { ORG_KINDS } from '../../core/schema.js';

export function tidyNames(app) {
  const g = app.g, set = (n, k) => (v) => (k === 'name' && !v.trim() ? null : app.cmd('name.set', { id: n.id, [k]: v })), by = (a, b) => a.name.localeCompare(b.name, 'ko'), can = !app.locked;
  const Table = (type, title, more, rows) => (rows.length ? h('div', { key: type, class: 'tablebox' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, [title, ...more].map((t) => h('th', { key: t }, t)))),
    h('tbody', null, rows.map((n) => h('tr', { key: n.id }, h('td', null, Edit(app, { id: `nm:${n.id}`, value: n.name, can, label: `${title} 이름`, save: set(n, 'name') })),
      type === 'Org' && h('td', null, Edit(app, { id: `nk:${n.id}`, value: n.kind, can, label: `${n.name}의 종류`, options: ORG_KINDS.map((k) => [k, k]), save: set(n, 'kind') })),
      h('td', { class: 'dim' }, new Set(g.from(n.id, type === 'Org' ? 'DONE_BY' : 'USES').map((x) => x.id)).size)))))) : null);
  return app.form({ title: '부서와 시스템 이름', wide: true, ok: '', text: '이름을 누르면 고칩니다. 목록에 있는 다른 이름으로 고치면 하나로 합쳐집니다. 회의체와 외부 기관은 화면 조작까지 나누지 않아도 검증에 걸리지 않습니다.',
    body: () => h('div', { class: 'names' }, Table('Org', '부서', ['종류', '맡은 업무'], [...g.all('Org')].sort(by)), Table('System', '시스템·파일', ['쓰는 업무'], [...g.all('System')].sort(by))) });
}

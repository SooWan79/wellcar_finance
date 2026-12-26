// 여러 화면이 함께 쓰는 작은 조각: 아이콘, 상태 표시, 버튼, 고쳐 쓰는 칸
import { h, cx } from '../lib/dom.js';
import { STATUS } from '../../core/schema.js';
import { statusOf, rollOf, shortCode, codeOf } from '../../core/views.js';
import { say } from '../../core/words.js';

const PATHS = {
  search: 'M7 2.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 0 1 0-9M10.4 10.4L14 14', plus: 'M8 3v10M3 8h10', close: 'M3.5 3.5l9 9M12.5 3.5l-9 9',
  right: 'M6 3l5 5l-5 5', down: 'M3 6l5 5l5-5', left: 'M10 3L5 8l5 5', up: 'M3 10l5-5l5 5', check: 'M2.5 8.5l3.8 3.8L13.5 4',
  undo: 'M5.5 3L2.5 6l3 3M3 6h6.5a3.5 3.5 0 0 1 0 7H6', pen: 'M3 13l.7-3L10.8 2.9l2.3 2.3L6 12.3zM9.3 4.4l2.3 2.3', trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M6.8 7v3.5M9.2 7v3.5',
  save: 'M8 2.5v7.5M4.8 7L8 10.2L11.2 7M3 13h10', load: 'M8 10.5V3M4.8 6L8 2.8L11.2 6M3 13h10', more: 'M3.5 8h.01M8 8h.01M12.5 8h.01', menu: 'M2.5 4.5h11M2.5 8h11M2.5 11.5h11',
  say: 'M2.5 3.5h11v7.5H8.2L5 13.5V11H2.5z', warn: 'M8 2.8L14 13H2zM8 6.8v3M8 11.4v.01', info: 'M8 2.5a5.5 5.5 0 1 1 0 11a5.5 5.5 0 0 1 0-11M8 7.2v3.6M8 5.2v.01',
  split: 'M3 2.5v11M3 5h4M3 11h4M7 3.5h6.5v3H7zM7 9.5h6.5v3H7z', send: 'M2.5 8h10M8.5 4l4 4l-4 4', fit: 'M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3', minus: 'M3 8h10',
  link: 'M6.5 9.5l3-3M7 4.8l1.6-1.6a2.8 2.8 0 0 1 4 4L11 8.8M9 11.2l-1.6 1.6a2.8 2.8 0 0 1-4-4L5 7.2', user: 'M8 2.5a2.6 2.6 0 1 1 0 5.2a2.6 2.6 0 0 1 0-5.2M3 13.5c.4-2.8 2.3-4.2 5-4.2s4.6 1.4 5 4.2', doc: 'M4 2.5h5.5L12 5v8.5H4zM6 7h4M6 9.5h4',
  stop: 'M4 4h8v8H4z', swap: 'M3 5.5h9.5M10 3l2.5 2.5M13 10.5H3.5M6 13l-2.5-2.5', home: 'M2.5 7.5L8 3l5.5 4.5M4 6.5v7h8v-7', flow: 'M2.5 5h4v4h-4zM9.5 7h4v4h-4zM6.5 7h1.5v2h1.5', cloud: 'M2.5 4h11v3h-11zM2.5 9.5h11v3h-11z',
};
export const icon = (name, size = 16) => h('svg', { class: 'icon', viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': 'true' }, h('path', { d: PATHS[name] || PATHS.more }));

// 버튼. kind: main 가장 중요한 일, line 보통, bare 테두리 없음, warn 되돌리기 어려운 일
export function Btn({ kind = 'line', icon: name, label, cls, ...rest }, ...kids) {
  return h('button', { type: 'button', ...rest, class: cx('btn', kind, cls, !kids.length && 'only'), 'aria-label': label || (kids.length ? undefined : rest.title) }, name && icon(name), kids.length ? h('span', null, kids) : null);
}
export const Go = ({ href, cls, ...rest }, ...kids) => h('a', { href, class: cx('go', cls), ...rest }, kids);

export const Lv = (level) => h('span', { class: 'lv' }, `L${level}`);
export const Code = (g, id, full = false) => h('span', { class: 'code' }, full ? codeOf(g, id) : shortCode(g, id));

// 눈에는 보이지 않고 화면 읽기 프로그램만 읽는 말
export const Say = (text) => h('span', { class: 'sr' }, text);

// 검토 표시. 초안은 이름에 형광펜, 현업 확인은 파란 체크, 승인은 도장, 수정 요청은 빨간 물결입니다.
export function Mark({ status, text = false }) {
  if (status === 'draft') return text ? h('span', { class: 'mark draft' }, '초안') : null;
  if (status === 'checked') return h('span', { class: 'mark checked', title: '현업 확인' }, icon('check', 14), text ? '현업 확인' : Say('현업 확인'));
  if (status === 'approved') return h('span', { class: 'mark approved' }, '승인');
  return h('span', { class: 'mark fix' }, '수정 요청');
}
// 이름에 상태를 입힙니다. roll이면 하위까지 묶은 상태입니다.
export function Name({ g, node, roll = false, cls }) {
  const status = node.t === 'Unit' && roll ? rollOf(g, node.id) : node.status === undefined ? '' : statusOf(g, node.id);
  return h('span', { class: cx('name', status, node.inferred && node.status === 'draft' && 'guess', cls) }, node.name, ['draft', 'fix'].includes(status) && Say(` (${STATUS[status].name})`));
}
export const Guess = ({ node }) => (node.inferred && node.status === 'draft' ? h('span', { class: 'tag guess', title: '인터뷰 답변에 나오지 않아 AI가 추정한 내용입니다' }, '추정') : null);

// 검토 진행 막대. 승인, 현업 확인, 초안, 수정 요청 차례입니다.
export function Progress({ count, words = true }) {
  const parts = ['approved', 'checked', 'draft', 'fix'].filter((s) => count[s]);
  if (!count.total) return h('span', { class: 'dim' }, '아직 나누지 않음');
  return h('div', { class: 'progress' },
    h('div', { class: 'bar', role: 'img', 'aria-label': parts.map((s) => `${STATUS[s].name} ${count[s]}`).join(', ') }, parts.map((s) => h('i', { key: s, class: s, style: { 'flex-grow': count[s] } }))),
    words && h('div', { class: 'words' }, parts.map((s) => h('span', { key: s }, `${STATUS[s].name} `, h('b', null, count[s])))));
}

// 데이터 방향: 받음, 함께 씀, 만듦
const DIR = { in: 'M1 8h9m-3-3l3 3l-3 3M13.5 3.5v9', out: 'M2.5 3.5v9M6 8h9m-3-3l3 3l-3 3', share: 'M2 5.5h11.5m-3-2.7l3 2.7M14 10.5H2.5m3 2.7l-3-2.7' };
export const DIR_NAME = { in: 'Input', share: '공유 데이터', out: 'Output' };
export const Dir = (dir) => h('svg', { class: 'icon dir', viewBox: '0 0 16 16', width: 16, height: 16, role: 'img', 'aria-label': DIR_NAME[dir] }, h('path', { d: DIR[dir] }));

export function Tabs({ list, on, pick, cls, label }) {
  return h('div', { class: cx('tabs', cls), role: 'group', 'aria-label': label }, list.map((t) => h('button', { key: t.id, type: 'button', class: cx(t.id === on && 'on'), 'aria-pressed': String(t.id === on), disabled: t.off, title: t.title, onclick: () => pick(t.id) }, t.name, t.count ? h('b', { class: 'count' }, t.count) : null)));
}

export const Empty = ({ title }, ...kids) => h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, say(title)), kids);
export const Note = ({ kind = 'info' }, ...kids) => h('div', { class: cx('tip', kind), role: kind === 'bad' ? 'alert' : undefined }, icon(kind === 'info' ? 'info' : 'warn'), h('div', null, kids));
export const Busy = (text) => h('div', { class: 'busy', role: 'status' }, h('i', { class: 'spin' }), text);

// 누르면 바로 고칠 수 있는 칸. 다른 곳을 누르거나 Enter를 치면 저장하고 Esc면 그만둡니다.
export function Edit(app, { id, value = '', place = '적기', area = false, options, list, save, can = true, cls, label }) {
  const e = app.editing;
  if (e?.id !== id) {
    const shown = options ? options.find(([v]) => v === value)?.[1] ?? value : value;
    if (!can) return h('span', { class: cx('read', !shown && 'dim', cls) }, shown || '적지 않음');
    const back = app.refocus === id; // 자판으로 저장하거나 그만두면 커서가 이 칸으로 돌아옵니다
    if (back) app.refocus = '';
    return h('button', { type: 'button', class: cx('edit', !shown && 'blank', cls), autofocus: back, 'aria-label': `${label || place} 고치기: ${shown || '비어 있음'}`, onclick: () => { app.editing = { id, draft: value }; app.draw(); } }, h('span', null, shown || place), icon('pen', 13));
  }
  const close = () => { if (app.editing === e) app.editing = null; app.draw(); };
  const done = async (next) => {
    if (e.busy || app.editing !== e) return;
    if (next === value) { close(); return; }
    e.busy = true; app.draw();
    const ok = await save(next);
    e.busy = false;
    if (ok === null) app.draw(); else close();
  };
  const keys = (ev) => {
    if (ev.isComposing) return;
    if (ev.key === 'Escape') { ev.stopPropagation(); ev.preventDefault(); e.busy = true; app.refocus = id; close(); } else if (ev.key === 'Enter' && (!area || ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); app.refocus = id; done(e.draft); }
  };
  if (options) return h('select', { class: cx('field', cls), 'aria-label': label || place, value: e.draft, autofocus: true, disabled: e.busy, onkeydown: keys, onblur: close, onchange: (ev) => { e.draft = ev.target.value; done(e.draft); } }, options.map(([v, name]) => h('option', { key: v, value: v }, name)));
  const props = { class: cx('field', cls), 'aria-label': label || place, value: e.draft, autofocus: 'all', disabled: e.busy, onkeydown: keys, onblur: () => done(e.draft), oninput: (ev) => { e.draft = ev.target.value; if (area) grow(ev.target); } };
  if (area) return h('textarea', { ...props, rows: 2, made: grow });
  return h('span', { class: 'withlist' }, h('input', { ...props, list: list ? `${id}-list` : undefined }), list && h('datalist', { id: `${id}-list` }, list.map((x) => h('option', { key: x, value: x }))));
}
export const grow = (el) => { el.style.setProperty('height', 'auto'); el.style.setProperty('height', `${Math.min(420, el.scrollHeight + 2)}px`); };

// ── 날짜와 시간 ──
const two = (n) => String(n).padStart(2, '0');
export const day = (iso) => { const d = new Date(iso); return iso && !Number.isNaN(+d) ? `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` : ''; };
export function when(iso) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(+d)) return '';
  const gap = (Date.now() - d) / 1000, clock = `${two(d.getHours())}:${two(d.getMinutes())}`;
  if (gap >= 0 && gap < 60) return '방금';
  if (gap >= 0 && gap < 3600) return `${Math.floor(gap / 60)}분 전`;
  if (day(iso) === day(new Date())) return `오늘 ${clock}`;
  return `${d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}년 `}${d.getMonth() + 1}월 ${d.getDate()}일 ${clock}`;
}
export const num = (n) => Number(n || 0).toLocaleString('ko-KR');

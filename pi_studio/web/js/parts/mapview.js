// 흐름도와 연결도를 화면에 그리고 움직이는 부분: 확대, 끌어서 옮기기, 고르기, 휴대폰의 차례 목록
import { h, cx } from '../lib/dom.js';
import { Btn, Code, Dir, Mark, icon } from './bits.js';
import { boxShapes, lineShapes, labelShapes, plate } from '../../core/map.js';
import { contextShapes, contextLine, contextHeads } from '../../core/context.js';
import { wrap } from '../../core/text.js';
import { STATUS } from '../../core/schema.js';

const r1 = (v) => Math.round(v * 10) / 10;
const paint = (s) => ({ class: cx(`f-${s.fill || 'none'}`, s.stroke && `s-${s.stroke}`, s.soft && 'soft'), 'stroke-width': s.stroke ? s.sw : undefined, 'stroke-dasharray': s.dash || undefined });

export function Shape(s) {
  if (s.k === 'rect') return h('rect', { x: r1(s.x), y: r1(s.y), width: r1(s.w), height: r1(s.h), rx: s.r, ...paint(s) });
  if (s.k === 'circle') return h('circle', { cx: r1(s.x), cy: r1(s.y), r: r1(s.r), ...paint(s) });
  if (s.k === 'poly') return h('polygon', { points: s.points.map((p) => p.map(r1).join(',')).join(' '), ...paint(s) });
  if (s.k === 'path') return h('path', { d: s.d, ...paint(s), 'stroke-linecap': s.round ? 'round' : undefined, 'stroke-linejoin': s.round ? 'round' : undefined, 'marker-end': s.arrow ? `url(#a-${s.stroke})` : undefined, 'marker-start': s.both ? `url(#a-${s.stroke})` : undefined });
  return h('text', { x: r1(s.x), y: r1(s.y), 'font-size': s.size, 'font-weight': s.weight, 'text-anchor': s.anchor, class: `f-${s.fill || 'ink'}`, 'data-d': s.data }, s.text);
}
const Arrows = () => h('defs', null, ['ink', 'ink2', 'ink3'].map((k) => h('marker', { id: `a-${k}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, h('path', { class: `f-${k}`, d: 'M1 1.4L9 5L1 8.6z' }))));

// 그림은 그래프가 바뀔 때만 다시 만들고, 고르기나 확대에는 그대로 씁니다.
const drawn = new WeakMap();
function body(map) {
  const lane = new Map(map.lanes.map((l) => [l.id, l.name]));
  if (!drawn.has(map)) drawn.set(map, h('g', { key: 'body' },
    map.lanes.map((l, i) => h('rect', { x: 0, y: l.y, width: map.width, height: l.h, class: i % 2 ? 'f-lane' : 'f-paper' })),
    [...map.lanes.slice(1).map((l) => l.y), map.height].map((y) => h('path', { d: `M0 ${r1(y)}H${map.width}`, class: 's-rule f-none' })),
    map.lines.flatMap(lineShapes).map(Shape), map.lines.flatMap(labelShapes).map(Shape),
    map.boxes.map((b) => h('g', b.kind === 'start' || b.kind === 'end' ? { key: b.id } : { key: b.id, class: cx('box', b.kind), 'data-id': b.unit || b.id, role: 'button', 'aria-label': b.unit ? `이어지는 업무 ${b.name}` : [`${b.code} ${b.name}`, b.kind === 'decision' && '판단', lane.get(b.lane) || '담당 미정', STATUS[b.status]?.name].filter(Boolean).join(', ') }, boxShapes(b).map(Shape)))));
  return drawn.get(map);
}

const BAND = 30;
export function MapView(app, { map, sel, pick, enter, pickData }) {
  const s = app.keep(`map:${map.root}:${map.level}`, () => ({ z: 0 })), far = s.z && s.z < 0.75 ? 1 / s.z : 1, band = map.phases.length ? BAND * far : 0, W = map.width + 12, H = map.height + band + 8, z = s.z || 1;
  const chosen = map.boxes.find((b) => b.id === sel), near = chosen ? map.lines.filter((l) => l.from === sel || l.to === sel) : [];
  const zoom = (next, at) => {
    const el = s.el;
    if (!el) return;
    const to = Math.min(2, Math.max(0.3, next)), px = at?.x ?? el.clientWidth / 2, py = at?.y ?? el.clientHeight / 2, x = (el.scrollLeft + px) / s.z, y = (el.scrollTop + py) / s.z;
    s.z = to; app.draw();
    queueMicrotask(() => { el.scrollLeft = x * to - px; el.scrollTop = y * to - py; });
  };
  const fit = () => zoom(Math.min(1.1, (s.el.clientWidth - 4) / W));
  const show = (el) => { // 고른 상자가 화면 밖이면 보이게 옮깁니다
    s.el = el;
    if (!s.z) { // 처음에는 부서 줄이 되도록 다 들어오게, 그러나 글은 읽을 수 있는 크기로
      s.z = Math.min(1, Math.max(0.72, (el.clientHeight - 14) / H, (el.clientWidth - 4) / W));
      if (s.z !== 1) { app.draw(); return; }
    }
    if (!chosen || el._shown === sel) return;
    el._shown = sel;
    const panel = el.closest('.process')?.querySelector(':scope > .side-panel'), cover = panel ? Math.max(0, el.getBoundingClientRect().right - panel.getBoundingClientRect().left) : 0, room = el.clientWidth - cover; // 정의가 그림 위에 겹쳐 뜨면 그만큼 빼고 봅니다
    const lane = map.laneWidth * s.z, x = chosen.x * s.z, y = (chosen.y + band) * s.z, w = chosen.w * s.z, t = chosen.h * s.z;
    if (x - lane < el.scrollLeft || x + w > el.scrollLeft + room) el.scrollLeft = x - lane - (room - lane - w) / 2;
    if (y < el.scrollTop + band || y + t > el.scrollTop + el.clientHeight) el.scrollTop = y - (el.clientHeight - t) / 2;
  };
  const down = (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const el = e.currentTarget, from = { x: e.clientX, y: e.clientY, l: el.scrollLeft, t: el.scrollTop };
    s.moved = false;
    const move = (m) => { if (!s.moved && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 5) return; s.moved = true; el.classList.add('grab'); el.scrollLeft = from.l - (m.clientX - from.x); el.scrollTop = from.t - (m.clientY - from.y); };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); el.classList.remove('grab'); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };
  const keys = (e) => {
    const step = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key], list = map.boxes.filter((b) => b.kind === 'work' || b.kind === 'decision');
    if (step) {
      e.preventDefault();
      if (!chosen) { pick(list[0].id); return; }
      const far = (b) => { const dx = b.cx - chosen.cx, dy = b.cy - chosen.cy, along = dx * step[0] + dy * step[1], off = Math.abs(dx * step[1]) + Math.abs(dy * step[0]); return along > 10 ? along + off * 2.2 : Infinity; };
      const best = list.filter((b) => b.id !== sel).sort((a, b) => far(a) - far(b))[0];
      if (best && far(best) < Infinity) pick(best.id);
    } else if (e.key === 'Enter' && chosen) { e.preventDefault(); enter(sel); } else if ((e.key === '+' || e.key === '=') && !e.ctrlKey) zoom(s.z * 1.2); else if (e.key === '-' && !e.ctrlKey) zoom(s.z / 1.2);
  };
  const pinch = (e) => {
    if (e.touches.length !== 2) { s.pinch = null; return; }
    e.preventDefault();
    const [a, b] = e.touches, gap = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), box = e.currentTarget.getBoundingClientRect();
    if (s.pinch) zoom(s.z * (gap / s.pinch), { x: (a.clientX + b.clientX) / 2 - box.left, y: (a.clientY + b.clientY) / 2 - box.top });
    s.pinch = gap;
  };
  const names = map.lanes.map((l, i) => h('g', { key: l.id }, h('rect', { x: 0, y: l.y + band, width: map.laneWidth - 12, height: l.h, class: 'f-lane' }), i > 0 && h('path', { d: `M0 ${r1(l.y + band)}H${map.laneWidth - 12}`, class: 's-rule f-none' }), h('path', { d: `M${map.laneWidth - 12} ${r1(l.y + band)}v${r1(l.h)}`, class: 's-rule f-none' }),
    wrap(l.name, map.laneWidth - 22, 12.5, 4).map((t, j, all) => h('text', { x: (map.laneWidth - 12) / 2, y: r1(l.y + band + l.h / 2 + 4 + (j - (all.length - 1) / 2) * 16), 'font-size': 12.5, 'font-weight': 600, 'text-anchor': 'middle', class: l.id ? 'f-ink' : 'f-red' }, t))));
  return h('div', { class: 'map' },
    h('div', { key: `${map.root}:${map.level}`, class: 'map-scroll', tabindex: 0, role: 'group', 'aria-label': `${map.title} 흐름도. 화살표 키로 업무를 옮겨 고르고 Enter로 안을 봅니다.`, made: show, drawn: show, onpointerdown: down, onkeydown: keys, ontouchmove: pinch, ontouchend: () => { s.pinch = null; },
      onwheel: (e) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const box = e.currentTarget.getBoundingClientRect(); zoom(s.z * Math.exp(-e.deltaY * 0.0022), { x: e.clientX - box.left, y: e.clientY - box.top }); },
      onclick: (e) => { if (s.moved) return; const d = e.target.getAttribute?.('data-d'), b = e.target.closest?.('[data-id]'); if (d) pickData(d); else if (b) pick(b.getAttribute('data-id')); else pick(''); },
      ondblclick: (e) => { const b = e.target.closest?.('[data-id]'); if (b) enter(b.getAttribute('data-id')); } },
    h('div', { class: 'map-sheet', style: { width: `${r1(W * z)}px`, height: `${r1(H * z)}px` } },
      h('svg', { class: 'map-svg', viewBox: `0 0 ${W} ${H}`, width: r1(W * z), height: r1(H * z) }, Arrows(),
        h('g', { transform: `translate(0 ${band})` }, body(map), h('g', { key: 'over', class: 'over' }, near.map((l) => h('path', { d: l.d, class: 's-ink f-none', 'stroke-width': 2.6, 'marker-end': 'url(#a-ink)' })), chosen && (chosen.kind === 'decision'
          ? h('polygon', { points: [[chosen.cx, chosen.y - 5], [chosen.x + chosen.w + 8, chosen.cy], [chosen.cx, chosen.y + chosen.h + 5], [chosen.x - 8, chosen.cy]].map((p) => p.map(r1).join(',')).join(' '), class: 's-ink f-none', 'stroke-width': 3 })
          : h('rect', { x: r1(chosen.x - 4), y: r1(chosen.y - 4), width: r1(chosen.w + 8), height: r1(chosen.h + 8), class: 's-ink f-none', 'stroke-width': 3 }))))),
      h('svg', { class: 'map-names', viewBox: `0 0 ${map.laneWidth - 11} ${H}`, width: r1((map.laneWidth - 11) * z), height: r1(H * z), 'aria-hidden': 'true' }, names),
      band ? h('svg', { class: 'map-band', viewBox: `0 0 ${W} ${band}`, width: r1(W * z), height: r1(band * z) }, h('rect', { width: W, height: band, class: 'f-paper' }), map.phases.map((p) => h('g', { key: p.id, class: 'phase', onclick: (e) => { e.stopPropagation(); enter(p.id); } }, h('title', null, `${p.code} ${p.name}`), h('rect', { x: r1(p.x + 1.5), y: 2 * far, width: r1(p.w - 3), height: r1(band - 8 * far), class: 'f-ink' }), h('text', { x: r1(p.x + 9 * far), y: r1(17.5 * far), 'font-size': r1(12 * far), 'font-weight': 600, class: 'f-paper' }, wrap(`${p.code} ${p.name}`, p.w - 20 * far, 12 * far, 1)[0] || '')))) : null)),
    band && z < 0.5 ? h('p', { class: 'map-hint' }, '검은 단계 이름을 누르면 그 안만 크게 봅니다') : null,
    h('div', { class: 'map-tools' }, Btn({ kind: 'bare', icon: 'minus', title: '작게', onclick: () => zoom(s.z / 1.2) }), h('button', { type: 'button', class: 'btn bare', title: '원래 크기로', onclick: () => zoom(1) }, `${Math.round(z * 100)}%`), Btn({ kind: 'bare', icon: 'plus', title: '크게', onclick: () => zoom(s.z * 1.2) }), Btn({ kind: 'bare', icon: 'fit', title: '폭에 맞추기', onclick: fit })));
}

// 흐름도에 쓰는 표시 설명
const key = (shape) => h('svg', { width: 24, height: 12, viewBox: '0 0 24 12', 'aria-hidden': 'true' }, Shape(shape));
export const Legend = ({ map, data }) => h('div', { class: 'legend' }, h('span', null, h('span', { class: 'name draft' }, '초안')), h('span', null, Mark({ status: 'checked', text: true })), h('span', null, Mark({ status: 'approved' })), h('span', null, h('span', { class: 'name fix' }, '수정 요청')), h('span', null, h('i', { class: 'dash' }), 'AI 추정'),
  map?.lines.some((l) => l.back) && h('span', { key: 'b' }, key({ k: 'path', d: 'M0 6h24', stroke: 'ink', sw: 1.3, dash: '5 4' }), '되돌아감'), map?.boxes.some((b) => b.kind === 'away') && h('span', { key: 'a' }, key(plate(1, 0.6, 22, 10.8)), '이어지는 업무'), data && [h('span', { key: 'i' }, Dir('in'), 'Input'), h('span', { key: 's' }, Dir('share'), '공유'), h('span', { key: 'o' }, Dir('out'), 'Output')]);

// 휴대폰: 같은 흐름을 위에서 아래로 읽는 목록
export function StepList(app, { map, sel, pick, g }) {
  const lane = new Map(map.lanes.map((l) => [l.id, l.name])), steps = map.boxes.filter((b) => b.kind === 'work' || b.kind === 'decision').sort((a, b) => a.col - b.col || a.cy - b.cy), at = new Map(steps.map((b, i) => [b.id, i])), tags = new Map(map.boxes.filter((b) => b.kind === 'away').map((b) => [b.id, b]));
  let phase = '';
  return h('ol', { class: 'steps-list' }, steps.map((b, i) => {
    const p = map.phases.find((x) => b.cx >= x.x && b.cx < x.x + x.w), head = p && p.id !== phase ? p : null;
    if (p) phase = p.id;
    // 바로 다음 줄로 이어지지 않는 것만 글로 적습니다.
    const name = (id) => (tags.has(id) ? tags.get(id).name : `${steps[at.get(id)].code} ${steps[at.get(id)].name}`), outs = map.lines.filter((l) => l.from === b.id && (tags.has(l.to) || (at.has(l.to) && (l.label || l.back || at.get(l.to) !== i + 1))));
    const came = map.lines.filter((l) => l.to === b.id && tags.has(l.from)).map((l) => [l.from, `${l.back ? '되돌아온 곳' : '앞 업무'}: ${name(l.from)}${l.label ? ` (${l.label})` : ''}`]), goes = outs.map((l) => [l.to, `${l.label || (l.back ? '' : '다음 업무')}${l.label || !l.back ? ': ' : ''}${l.back ? '되돌아감, ' : ''}${name(l.to)}`]);
    const lines = (list) => (list.length ? h('ul', { class: 'outs' }, list.map(([k, t]) => h('li', { key: k }, t))) : null);
    return [head && h('li', { key: `h${head.id}`, class: 'phase-head' }, `${head.code} ${head.name}`),
      h('li', { key: b.id, class: cx('step', b.kind === 'decision' && 'decision', b.status, b.id === sel && 'on') }, lines(came), h('button', { type: 'button', onclick: () => pick(b.id) },
        h('span', { class: 'step-top' }, Code(g, b.id), b.kind === 'decision' && h('span', { class: 'tag' }, '판단'), h('span', { class: cx(!lane.get(b.lane) && 'bad') }, lane.get(b.lane) || '담당 미정'), h('span', { class: 'fill' }), Mark({ status: b.status })),
        h('b', { class: cx('name', b.status, b.inferred && 'guess') }, b.name), (b.systems.length || b.effort) && h('small', null, [b.systems.join(', '), b.effort].filter(Boolean).join(', ')),
        b.chips.length ? h('span', { class: 'chips' }, b.chips.map((c, k) => h('span', { key: k }, c.dir !== 'more' && Dir(c.dir), c.name))) : null),
      lines(goes))];
  }));
}

// ── 연결도 ──
export function ContextView(app, { model, pick }) {
  return h('div', { class: 'context' }, h('svg', { viewBox: `-4 -2 ${model.width + 8} ${model.height + 4}`, style: { 'max-width': `${Math.round((model.width + 8) * 1.1)}px` }, role: 'img', 'aria-label': `${model.title}의 연결 업무와 데이터` }, Arrows(), contextHeads(model).map(Shape), model.lines.flatMap(contextLine).map(Shape),
    model.boxes.map((b, i) => h('g', { key: `${b.kind}${b.id}${i}`, class: b.kind === 'none' || b.kind === 'center' ? undefined : 'box', tabindex: b.kind === 'none' || b.kind === 'center' ? undefined : 0, role: b.kind === 'none' || b.kind === 'center' ? undefined : 'button', 'aria-label': b.name, onclick: () => pick(b), onkeydown: (e) => { if (e.key === 'Enter') pick(b); } }, contextShapes(b).map(Shape)))));
}

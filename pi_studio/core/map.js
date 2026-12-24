// 흐름도 한 장. 그래프에서 상자·부서 줄·화살표를 모아 배치하고, 화면·SVG·PPT가 함께 쓰는 모델을 만듭니다.
import { flowOf, siblingLinks } from './flow.js';
import { layout, pathOfLine } from './layout.js';
import { orgOf, shortCode, codeOf, rollOf, systemsOf, ioOf, issuesOf, parentOf, atLevel, kidIds } from './views.js';
import { wrap, clip, textWidth } from './text.js';

export const NO_ORG = '담당 미정';
const CHIP = 19, CHIPS = 5;

// 상자 하나가 주고받는 데이터. 함께 쓴다고 적은 데이터는 공유로만 보여 줍니다.
export function chipsOf(g, id) {
  const io = ioOf(g, id), shared = new Set(io.shared.map((r) => r.data.id));
  const row = (dir) => (r) => ({ dir, id: r.data.id, name: r.data.name });
  return [
    ...io.input.filter((r) => !shared.has(r.data.id)).map(row('in')),
    ...io.shared.map(row('share')),
    ...io.output.filter((r) => !shared.has(r.data.id)).map(row('out')),
  ];
}

// root를 level까지 펼친 흐름도. 업무(L3)의 일부만 그릴 때는 앞뒤 업무 이름을 시작·끝에 적습니다.
export function mapOf(g, root, level, { data = false } = {}) {
  return g.memo(`map:${root}:${level}:${data}`, () => {
    const flow = flowOf(g, root, level), top = g.node(root);
    if (!flow.cells.length) return null;
    const laneOf = (id) => orgOf(g, id)?.node.id || '';
    const cells = flow.cells.map((id) => {
      const u = g.node(id), all = data ? chipsOf(g, id) : [], chips = all.length > CHIPS ? [...all.slice(0, CHIPS - 1), { dir: 'more', name: `외 ${all.length - CHIPS + 1}개` }] : all;
      return {
        id, kind: u.kind === 'decision' ? 'decision' : 'work', lane: laneOf(id), chips, below: chips.length ? chips.length * CHIP + 8 : 0,
        name: u.name, code: shortCode(g, id), level: u.level, status: rollOf(g, id), inferred: u.inferred && u.status === 'draft',
        effort: u.effort, systems: systemsOf(g, id).map((s) => s.name), mode: u.mode, issues: issuesOf(g, id, true).length,
      };
    });
    const { before, after } = neighbours(g, root, top);
    const edges = [...flow.edges];
    const room = (name) => Math.max(...wrap(name, 92, 10.5, 3).map((t) => textWidth(t, 10.5)));
    if (flow.starts.length) { cells.push({ id: 'start', kind: 'start', lane: laneOf(flow.starts[0]), name: before, status: '', room: room(before) }); for (const c of flow.starts) edges.push({ from: 'start', to: c, label: '', implied: true }); }
    if (flow.ends.length) { cells.push({ id: 'end', kind: 'end', lane: laneOf(flow.ends.at(-1)), name: after, status: '', room: room(after) }); for (const c of flow.ends) edges.push({ from: c, to: 'end', label: '', implied: true }); }
    if (level - top.level > 1) {
      const rank = new Map(kidIds(g, root).map((k, i) => [k, i])), phase = (id) => rank.get(atLevel(g, id, top.level + 1)?.id) ?? 0;
      for (const c of cells) c.phase = c.kind === 'start' ? phase(flow.starts[0]) : c.kind === 'end' ? phase(flow.ends.at(-1)) : phase(c.id);
    }
    const order = [cells.find((c) => c.kind === 'start'), ...cells.filter((c) => c.kind !== 'start' && c.kind !== 'end'), cells.find((c) => c.kind === 'end')].filter(Boolean);
    const L = layout({ cells: order, edges, lanes: [...new Set(cells.filter((c) => c.kind !== 'start' && c.kind !== 'end').map((c) => c.lane))] });
    const info = new Map(cells.map((c) => [c.id, c]));
    const boxes = L.boxes.map((b) => ({ ...info.get(b.id), ...b }));
    return {
      root, level, title: top.name, code: codeOf(g, root), width: L.width, height: L.height, laneWidth: L.laneWidth, boxes,
      lines: L.lines.map((l) => ({ ...l, d: pathOfLine(l.points) })),
      lanes: L.lanes.map((l) => ({ ...l, name: l.id ? g.node(l.id).name : NO_ORG })),
      phases: phasesOf(g, top, level, boxes, L.columns),
    };
  });
}

// 앞뒤 업무: 같은 묶음의 형제끼리 이어진 순서를 봅니다.
function neighbours(g, root, top) {
  const parent = top.level > 3 && parentOf(g, root);
  if (!parent) return { before: '시작', after: '끝' };
  const links = siblingLinks(g, parent.id), name = (list, end) => (list.length ? `${g.node(list[0]).name}${list.length > 1 ? ` 외 ${list.length - 1}` : ''}` : end);
  return { before: name(links.filter((l) => l.b === root && l.ahead).map((l) => l.a), '시작'), after: name(links.filter((l) => l.a === root && l.ahead).map((l) => l.b), '끝') };
}

// 위쪽 띠: 상자들이 어느 상위 묶음에 드는지. 묶음끼리 칸이 겹치면 그리지 않습니다.
function phasesOf(g, top, level, boxes, columns) {
  if (level - top.level < 2) return [];
  const spans = new Map();
  for (const b of boxes) {
    if (b.kind === 'start' || b.kind === 'end') continue;
    const p = atLevel(g, b.id, top.level + 1)?.id || b.id, s = spans.get(p) || { id: p, lo: b.col, hi: b.col };
    s.lo = Math.min(s.lo, b.col); s.hi = Math.max(s.hi, b.col);
    spans.set(p, s);
  }
  const list = [...spans.values()].sort((a, b) => a.lo - b.lo);
  if (list.length < 2 || list.some((s, i) => i && s.lo <= list[i - 1].hi)) return [];
  const mid = (i) => (columns[i - 1].x + columns[i - 1].w + columns[i].x) / 2;
  return list.map((s) => {
    const x = s.lo ? mid(s.lo) : columns[0].x - 8, end = s.hi + 1 < columns.length ? mid(s.hi + 1) : columns[s.hi].x + columns[s.hi].w + 8;
    return { id: s.id, code: shortCode(g, s.id), name: g.node(s.id).name, x, w: end - x };
  });
}

// ── 그림 조각 ─────────────────────────────────────────────
// 색은 이름으로만 적습니다. 화면은 CSS 변수로, 파일은 아래 INK의 값으로 바꿔 칠합니다.
export const INK = { ink: '#101418', ink2: '#4a5460', ink3: '#74808c', paper: '#ffffff', lane: '#f4f6f8', rule: '#d3dae0', hl: '#ffe36b', blue: '#1747c9', red: '#d12c1f' };

const text = (x, y, value, more = {}) => ({ k: 'text', x, y, text: value, size: 12, fill: 'ink', ...more });
const path = (d, more = {}) => ({ k: 'path', d, stroke: 'ink', sw: 1.3, ...more });
const rect = (x, y, w, h, more = {}) => ({ k: 'rect', x, y, w, h, ...more });

// 상태 표시: 파란 체크(현업 확인), 도장(승인), 빨간펜(수정 요청). 초안은 이름에 형광펜을 칩니다.
export function markShapes(status, right, top) {
  if (status === 'checked') return [path(`M${right - 13} ${top + 7}l4 4.5l8 -10`, { stroke: 'blue', sw: 2.4, round: true })];
  if (status === 'approved') return [rect(right - 28, top, 28, 15, { fill: 'ink', r: 2 }), text(right - 14, top + 11.2, '승인', { size: 10, weight: 600, fill: 'paper', anchor: 'middle' })];
  if (status === 'fix') return [text(right, top + 11, '수정 요청', { size: 10.5, weight: 600, fill: 'red', anchor: 'end' })];
  return [];
}

const wave = (x, y, w) => { let d = `M${x} ${y}`; for (let i = 0; i < w / 6; i++) d += `q1.5 ${i % 2 ? 3 : -3} 3 0t3 0`; return d; };

// 이름 줄. 초안이면 형광펜, 수정 요청이면 물결 밑줄이 붙습니다.
function nameShapes(lines, x, y, { size, gap, status, anchor = 'start' }) {
  const out = [];
  lines.forEach((t, i) => {
    const w = textWidth(t, size, 600), left = anchor === 'middle' ? x - w / 2 : x, base = y + i * gap;
    if (status === 'draft') out.push(rect(left - 2, base - size * 0.68, w + 4, size * 0.86, { fill: 'hl' }));
    if (status === 'fix' && i === lines.length - 1) out.push(path(wave(left, base + 4.5, w), { stroke: 'red', sw: 1.4 }));
    out.push(text(x, base, t, { size, weight: 600, anchor }));
  });
  return out;
}

// 데이터 표시: 받음 →|, 만듦 |→, 함께 씀 ⇄
export function dirShapes(dir, x, y) {
  if (dir === 'in') return [path(`M${x} ${y}h8m-3 -3l3 3l-3 3M${x + 11} ${y - 5}v10`, { sw: 1.3 })];
  if (dir === 'out') return [path(`M${x} ${y - 5}v10M${x + 3} ${y}h8m-3 -3l3 3l-3 3`, { sw: 1.3 })];
  if (dir === 'share') return [path(`M${x} ${y - 2.5}h11m-3 -2.6l3 2.6M${x + 11} ${y + 2.5}h-11m3 2.6l-3 -2.6`, { sw: 1.3 })];
  return [];
}

export function boxShapes(b) {
  const { x, y, w, h, cx } = b, dash = b.inferred ? '4 3' : '';
  if (b.kind === 'start' || b.kind === 'end') {
    const lines = wrap(b.name, 92, 10.5, 3);
    return [{ k: 'circle', x: cx, y: b.cy, r: w / 2 - 1, fill: 'paper', stroke: 'ink', sw: b.kind === 'end' ? 3.4 : 1.3 }, ...lines.map((t, i) => text(cx, y + h + 13 + i * 13, t, { size: 10.5, fill: 'ink2', anchor: 'middle' }))];
  }
  const edge = b.status === 'fix' ? 'red' : 'ink', out = [];
  if (b.kind === 'decision') {
    const lines = wrap(b.name, 104, 12.5, 3), mid = b.cy + 6;
    out.push({ k: 'poly', points: [[cx, y], [x + w, b.cy], [cx, y + h], [x, b.cy]], fill: 'paper', stroke: edge, sw: 1.3, dash });
    out.push(text(cx, y + 23, b.code, { size: 10.5, fill: 'ink3', anchor: 'middle' }));
    out.push(...nameShapes(lines, cx, mid - (lines.length - 1) * 7.5 + 2, { size: 12.5, gap: 15, status: b.status, anchor: 'middle' }));
    out.push(...markShapes(b.status, x + w - (b.status === 'fix' ? -6 : 14), y + 8));
  } else {
    const lines = wrap(b.name, w - 20, 13.5, 2);
    out.push(rect(x, y, w, h, { fill: 'paper', stroke: edge, sw: 1.3, dash }));
    out.push(text(x + 10, y + 17, b.code, { size: 11, fill: 'ink3' }));
    out.push(...nameShapes(lines, x + 10, y + (lines.length > 1 ? 35 : 42), { size: 13.5, gap: 16.5, status: b.status }));
    const time = b.effort ? clip(b.effort, 60, 10.5) : '', room = w - 24 - (time ? textWidth(time, 10.5) + 8 : 0);
    if (b.systems.length) out.push(text(x + 10, y + h - 8, clip(b.systems.join(', '), room, 10.5), { size: 10.5, fill: 'ink3' }));
    if (time) out.push(text(x + w - 10, y + h - 8, time, { size: 10.5, fill: 'ink2', anchor: 'end' }));
    out.push(...markShapes(b.status, x + w - 8, y + 6));
  }
  if (b.issues) { const t = `문제점 ${b.issues}`, tw = textWidth(t, 10) + 10, left = b.kind === 'decision' ? x + 14 : x + 18 + textWidth(b.code, 11); out.push(rect(left, y - (b.kind === 'decision' ? -8 : 8), tw, 15, { fill: 'paper', stroke: 'ink', sw: 1, r: 2 }), text(left + 5, y + (b.kind === 'decision' ? 19 : 3), t, { size: 10 })); }
  b.chips.forEach((c, i) => {
    const cy = y + h + 15 + i * CHIP;
    out.push(...dirShapes(c.dir, x + 24, cy - 3.5), text(x + (c.dir === 'more' ? 24 : 41), cy, clip(c.name, w - 44, 11), { size: 11, fill: c.dir === 'more' ? 'ink3' : 'ink2', data: c.id }));
  });
  return out;
}

export function lineShapes(l) {
  const look = l.back ? { stroke: 'ink', dash: '5 4' } : { stroke: l.implied ? 'ink3' : 'ink2' };
  return [path(l.d, { ...look, sw: 1.3, arrow: true, fill: 'none' })];
}
// 갈래 이름은 다른 선에 가리지 않게 선을 모두 그린 뒤에 얹습니다.
export function labelShapes(l) {
  if (!l.label || !l.labelAt) return [];
  const { x, y } = l.labelAt;
  return [rect(x - 2, y - 11, textWidth(l.label, 11.5) + 4, 14, { fill: 'paper', soft: true }), text(x, y, l.label, { size: 11.5 })];
}

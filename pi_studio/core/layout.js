// 스윔레인 흐름도 배치. 상자는 부서(줄) × 순서(칸)의 격자에 놓고,
// 화살표는 상자 사이의 빈 통로로만 다니게 해서 상자를 지나거나 서로 겹치지 않게 합니다.
//
// 통로는 두 가지입니다. 칸 사이의 세로 통로(V)와, 줄 사이의 가로 통로(H).
// 같은 통로를 함께 쓰는 선은 서로 다른 차선에 놓고, 차선 수만큼 통로를 넓힙니다.
import { columnsOf } from './flow.js';
import { textWidth } from './text.js';

export const SIZE = {
  boxW: 178, boxH: 74, diamondW: 178, diamondH: 100, marker: 24, awayW: 124, awayH: 40,
  lane: 108,       // 부서 이름 칸
  gap: 36,         // 칸 사이 최소 간격
  row: 16,         // 줄 사이 최소 간격
  track: 10,       // 차선 간격
  pad: 14,         // 통로 양끝 여백
};

const POSITIVE = /^(적합|정상|통과|승인|예|네|y|yes|ok|완료|확정|해당|이상 ?없음|충족)$/i;

// cells: [{ id, lane, kind: 'work'|'decision'|'start'|'end'|'away', below, phase }]
// below: 상자 아래에 붙일 데이터 표시의 높이
// phase: 큰 단계의 차례 번호. 적어 두면 단계끼리 칸이 겹치지 않게 벌립니다.
// edges: [{ from, to, label, back }]
// lanes: 부서 순서(없으면 나온 차례대로)
export function layout({ cells, edges, lanes }, size = SIZE) {
  if (!cells.length) return { width: 0, height: 0, boxes: [], lines: [], lanes: [], columns: [] };
  const S = { ...SIZE, ...size };
  const byId = new Map(cells.map((c, i) => [c.id, { ...c, i }]));
  const all = [...byId.values()];
  const links = edges.filter((e) => byId.has(e.from) && byId.has(e.to) && e.from !== e.to);

  // 1) 칸: 가장 긴 길 기준. 앞이 없는 상자는 바로 다음 상자 앞까지 당깁니다.
  const col = columnsOf(all.map((c) => c.id), links);
  const ahead = links.filter((e) => !e.back);
  for (const c of [...all].reverse()) {
    if (ahead.some((e) => e.to === c.id)) continue;
    const next = ahead.filter((e) => e.from === c.id).map((e) => col.get(e.to));
    if (next.length) col.set(c.id, Math.min(...next) - 1);
  }
  spread(all, col, ahead, byId);
  const low = Math.min(...col.values());
  for (const c of all) c.col = col.get(c.id) - low;
  const cols = Math.max(...all.map((c) => c.col)) + 1;

  // 2) 줄: 부서마다 한 띠, 같은 칸에 겹치면 띠 안에서 아래 줄로
  const seq = [...all].sort((a, b) => a.col - b.col || a.i - b.i);
  const laneIds = [...new Set([...(lanes || []).filter((l) => all.some((c) => c.lane === l)), ...seq.map((c) => c.lane)])];
  const taken = new Map(laneIds.map((l) => [l, []])); // 부서 → 줄마다 쓰인 칸
  for (const c of seq) {
    const rows = taken.get(c.lane);
    const free = (r, from, to) => { for (let x = from; x <= to; x++) if (rows[r]?.has(x)) return false; return true; };
    const before = ahead.filter((e) => e.to === c.id).map((e) => byId.get(e.from)).filter((p) => p.lane === c.lane && p.row != null).sort((a, b) => b.col - a.col);
    let row = before.map((p) => p.row).find((r, k) => free(r, before[k].col + 1, c.col));
    if (row == null) { row = 0; while (!free(row, c.col, c.col)) row++; }
    c.row = row;
    (rows[row] ||= new Set()).add(c.col);
  }

  // 3) 격자의 위아래 차례: 부서마다 [통로, 줄, 통로, 줄, …, 통로]
  const hBase = [], rowBase = [];
  let h = 0, rowsTotal = 0;
  laneIds.forEach((l, i) => { hBase[i] = h; rowBase[i] = rowsTotal; h += taken.get(l).length + 1; rowsTotal += taken.get(l).length; });
  const laneNo = new Map(laneIds.map((l, i) => [l, i]));
  for (const c of all) {
    const L = laneNo.get(c.lane);
    c.above = hBase[L] + c.row; c.under = c.above + 1; // 위·아래 가로 통로 번호
    c.r = rowBase[L] + c.row;
    c.yo = 2 * c.above + 1; // 세로 차례(통로는 짝수, 줄은 홀수)
  }
  const grid = new Set(all.map((c) => `${c.r}:${c.col}`));
  const clear = (r, from, to) => { for (let x = from; x <= to; x++) if (grid.has(`${r}:${x}`)) return false; return true; };

  // 4) 화살표마다 어느 통로를 지날지 정합니다.
  const branch = new Map(); // 판단 상자에서 오른쪽으로 곧게 나가는 갈래
  for (const c of all) {
    if (c.kind !== 'decision') continue;
    const outs = ahead.filter((e) => e.from === c.id);
    const straight = outs.find((e) => byId.get(e.to).r === c.r && clear(c.r, c.col + 1, byId.get(e.to).col - 1));
    branch.set(c.id, straight && (POSITIVE.test(straight.label) || !outs.some((e) => POSITIVE.test(e.label))) ? straight : outs.find((e) => POSITIVE.test(e.label)) || straight || outs[0]);
  }
  const sideUse = new Map(); // 판단 상자의 위·아래 꼭짓점을 나눠 쓰기
  const sideCount = (id, s) => sideUse.get(`${id}${s}`) || 0;
  const routes = links.map((e) => {
    const a = byId.get(e.from), b = byId.get(e.to);
    const plain = !e.back && (a.kind !== 'decision' || branch.get(a.id) === e);
    if (plain) return { e, a, b, ...forward(a, b, clear) };
    const options = [];
    for (const out of ['T', 'B']) {
      const h1 = out === 'T' ? a.above : a.under;
      const penalty = sideCount(a.id, out) * 40;
      if (!e.back) options.push({ out, in: 'L', path: [['H', h1], ['V', b.col]], cost: penalty + Math.abs(2 * h1 - b.yo) * 3 + (out === 'T' ? 0.5 : 0) });
      else for (const into of ['T', 'B']) {
        const h2 = into === 'T' ? b.above : b.under;
        const same = h1 === h2;
        options.push({ out, in: into, path: same ? [['H', h1]] : [['H', h1], ['V', b.col], ['H', h2]], cost: penalty + (same ? 0 : 12) + Math.abs(h1 - h2) * 6 + (into === 'B' && b.below ? 3 : 0) + (out === 'B' && a.below ? 2 : 0) });
      }
    }
    const best = options.sort((x, y) => x.cost - y.cost)[0];
    sideUse.set(`${a.id}${best.out}`, sideCount(a.id, best.out) + 1);
    return { e, a, b, ...best };
  });

  // 5) 통로마다 차선을 나눕니다.
  const V = Array.from({ length: cols + 1 }, () => []), H = Array.from({ length: h }, () => []);
  for (const r of routes) {
    r.segs = [];
    if (r.straight) continue;
    // 통로 번호의 차례값(칸과 줄은 홀수, 통로는 짝수)
    const at = (step) => 2 * step[1];
    r.path.forEach((step, i) => {
      const prev = r.path[i - 1], next = r.path[i + 1];
      const seg = { r, type: step[0], no: step[1], pins: [] };
      if (step[0] === 'V') {
        const p = prev ? at(prev) : r.a.yo, q = next ? at(next) : r.b.yo;
        seg.lo = Math.min(p, q); seg.hi = Math.max(p, q);
        if (!prev) seg.pins.push({ at: r.a.yo, side: 0 }); // 왼쪽 상자에서 들어옴
        if (!next) seg.pins.push({ at: r.b.yo, side: 1 }); // 오른쪽 상자로 나감
        V[step[1]].push(seg);
      } else {
        const xa = 2 * r.a.col + 1, xb = 2 * r.b.col + 1;
        const p = prev ? at(prev) : xa, q = next ? at(next) : xb;
        seg.lo = Math.min(p, q); seg.hi = Math.max(p, q);
        if (!prev) seg.pins.push({ at: xa, side: r.out === 'B' ? 0 : 1 }); // 위쪽 상자에서 내려옴 / 아래쪽 상자에서 올라옴
        if (!next) seg.pins.push({ at: xb, side: r.in === 'B' ? 0 : 1 });
        H[step[1]].push(seg);
      }
      r.segs.push(seg);
    });
  }
  const vLanes = V.map(assignTracks), hLanes = H.map(assignTracks);

  // 6) 실제 좌표
  const wide = (c) => ({ decision: S.diamondW, work: S.boxW, away: S.awayW }[c.kind] || S.marker);
  const tall = (c) => ({ decision: S.diamondH, work: S.boxH, away: S.awayH }[c.kind] || S.marker);
  const colW = Array.from({ length: cols }, (_, x) => Math.max(S.marker, ...all.filter((c) => c.col === x).map(wide)));
  const vW = vLanes.map((n, x) => {
    const roomy = x > 0 && x < cols ? S.gap : 0;
    const label = Math.max(0, ...routes.filter((r) => r.out === 'R' && r.e.label && r.a.col + 1 === x).map((r) => textWidth(r.e.label) + 16 + (r.straight ? 0 : n * S.track)));
    return Math.max(roomy, n ? 2 * S.pad + (n - 1) * S.track : 0, label, x === 0 ? 14 : 0, x === cols ? 14 : 0);
  });
  const rowH = Array.from({ length: rowsTotal }, (_, r) => { const inRow = all.filter((c) => c.r === r); return Math.max(...inRow.map((c) => tall(c))) + Math.max(...inRow.map((c) => c.below || 0)); });
  const rowTop = [], midOf = []; // 줄마다 위 끝과, 상자들이 가운데를 맞추는 높이
  const labelsIn = (gutter) => routes.some((r) => r.e.label && ((r.out === 'T' && r.a.above === gutter) || (r.out === 'B' && r.a.under === gutter)));
  const hH = hLanes.map((n, g) => Math.max(S.row, n ? 2 * S.pad - 4 + (n - 1) * S.track : 0, labelsIn(g) ? 26 + (n - 1) * S.track : 0));
  const colX = [], vX = [], hY = [];
  let x = S.lane;
  for (let c = 0; c <= cols; c++) { vX[c] = x; x += vW[c]; if (c < cols) { colX[c] = x; x += colW[c]; } }
  const width = x;
  let y = 0;
  const bands = laneIds.map((l, L) => {
    const top = y, n = taken.get(l).length;
    for (let i = 0; i <= n; i++) {
      hY[hBase[L] + i] = y; y += hH[hBase[L] + i];
      if (i < n) { const r = rowBase[L] + i; rowTop[r] = y; midOf[r] = y + Math.max(...all.filter((c) => c.r === r).map(tall)) / 2; y += rowH[r]; }
    }
    return { id: l, y: top, h: y - top };
  });
  const height = y;

  const boxes = all.map((c) => {
    const w = wide(c), hgt = tall(c), bx = colX[c.col] + (colW[c.col] - w) / 2, by = midOf[c.r] - hgt / 2;
    Object.assign(c, { x: bx, y: by, w, h: hgt, cx: bx + w / 2, cy: midOf[c.r] });
    return { id: c.id, kind: c.kind, lane: c.lane, col: c.col, x: bx, y: by, w, h: hgt, cx: c.cx, cy: c.cy, below: c.below || 0 };
  });

  const vPos = (seg) => vX[seg.no] + (vW[seg.no] - (vLanes[seg.no] - 1) * S.track) / 2 + seg.track * S.track;
  const hPos = (seg) => hY[seg.no] + (hH[seg.no] - (hLanes[seg.no] - 1) * S.track) / 2 + seg.track * S.track;
  // 위·아래로 드나드는 자리. 나가는 선과 들어오는 선이 포개지지 않게 조금 떼어 놓습니다.
  // 판단은 꼭짓점으로 나가고 비스듬한 변으로 들어옵니다.
  const anchor = (c, side, leaving) => {
    const edge = side === 'T' ? c.y : c.y + c.h;
    if (c.kind === 'decision') { // 아래에 데이터 표시가 있으면 그 왼쪽으로 드나듭니다
      const dx = side === 'B' && c.below ? (leaving ? -44 : -60) : leaving ? 0 : 24, dy = (c.h / 2) * (Math.abs(dx) / (c.w / 2));
      return [c.cx + dx, side === 'T' ? edge + dy : edge - dy];
    }
    if (c.kind !== 'work') return [c.cx, edge];
    if (side === 'B' && c.below) return [c.x + (leaving ? 7 : 16), edge];
    return [c.cx + (leaving ? -18 : 18), edge];
  };
  // 나가는 선과 들어오는 선이 한 통로에서 서로 물려 같은 높이에 포개질 때는, 들어오는 끝을 조금 내려 붙입니다.
  const lower = (r) => {
    const s = r.segs.at(-1), b = r.b;
    if (r.in !== 'L' || !s || !V[s.no].some((o) => o.track > s.track && o.r.a !== r.a && o.r.b !== b && o.pins.some((p) => p.side === 0 && p.at === b.yo))) return [b.x, b.cy];
    const half = b.h / 2, dy = Math.min(9, half * 0.6);
    return [b.kind === 'work' || b.kind === 'away' ? b.x : b.kind === 'decision' ? b.x + (dy / half) * (b.w / 2) : b.cx - Math.sqrt(half ** 2 - dy ** 2), b.cy + dy];
  };
  const lines = routes.map((r) => {
    const pts = [];
    const { a, b } = r;
    pts.push(r.out === 'R' ? [a.x + a.w, a.cy] : anchor(a, r.out, true));
    for (const seg of r.segs) {
      const [px, py] = pts.at(-1);
      if (seg.type === 'V') { const vx = vPos(seg); pts.push([vx, py]); } else { const hy = hPos(seg); pts.push([px, hy]); }
    }
    const end = r.in === 'L' ? lower(r) : anchor(b, r.in, false);
    const [px, py] = pts.at(-1);
    if (!r.straight) pts.push(r.in === 'L' ? [px, end[1]] : [end[0], py]);
    pts.push(end);
    return { from: a.id, to: b.id, label: r.e.label || '', back: !!r.e.back, implied: !!r.e.implied, points: tidy(pts), labelAt: null };
  });
  placeLabels(lines, boxes, { left: S.lane, width, height });

  return { width, height, laneWidth: S.lane, boxes, lines, lanes: bands, columns: colX.map((cx, i) => ({ x: cx, w: colW[i] })) };
}

// 앞 단계의 상자가 모두 끝난 다음 칸부터 다음 단계를 놓습니다. 단계를 거슬러 가는 순서가 있으면 그대로 둡니다.
function spread(cells, col, ahead, byId) {
  if (cells.some((c) => c.phase == null) || ahead.some((e) => byId.get(e.from).phase > byId.get(e.to).phase)) return;
  let shift = 0, edge = -Infinity;
  for (const p of [...new Set(cells.map((c) => c.phase))].sort((a, b) => a - b)) {
    const mine = cells.filter((c) => c.phase === p), first = Math.min(...mine.map((c) => col.get(c.id))) + shift;
    if (first <= edge) shift += edge + 1 - first;
    for (const c of mine) col.set(c.id, col.get(c.id) + shift);
    edge = Math.max(edge, ...mine.map((c) => col.get(c.id)));
  }
}

function forward(a, b, clear) {
  if (a.r === b.r && clear(a.r, a.col + 1, b.col - 1)) return { out: 'R', in: 'L', straight: true, path: [] };
  const c1 = a.col + 1, c2 = b.col;
  if (c1 === c2) return { out: 'R', in: 'L', path: [['V', c1]] };
  const pick = [a.above, a.under, b.above, b.under]
    .map((h, i) => ({ h, cost: Math.abs(2 * h - a.yo) + Math.abs(2 * h - b.yo) + i * 0.01 }))
    .sort((p, q) => p.cost - q.cost)[0];
  return { out: 'R', in: 'L', path: [['V', c1], ['H', pick.h], ['V', c2]] };
}

// 한 통로 안의 선들에 차선을 줍니다. 겹치는 구간끼리는 다른 차선이고,
// 같은 높이에서 왼쪽 상자가 내보낸 선은 오른쪽 상자로 들어가는 선보다 왼쪽 차선에 둡니다(선끼리 포개지지 않게).
function assignTracks(segs) {
  if (!segs.length) return 0;
  const before = new Map(segs.map((s) => [s, new Set()]));
  for (const a of segs) for (const b of segs) {
    if (a === b) continue;
    if (a.pins.some((p) => p.side === 0 && b.pins.some((q) => q.side === 1 && q.at === p.at))) before.get(b).add(a);
  }
  const done = [], waiting = new Set([...segs].sort((a, b) => a.lo - b.lo || (b.hi - b.lo) - (a.hi - a.lo)));
  let tracks = 0;
  while (waiting.size) {
    let next = [...waiting].find((s) => ![...before.get(s)].some((p) => waiting.has(p)));
    if (!next) next = [...waiting][0]; // 서로 물고 물리는 경우: 겹치지만 않게 놓습니다
    waiting.delete(next);
    let t = Math.max(0, ...[...before.get(next)].filter((p) => p.track != null).map((p) => p.track + 1));
    while (done.some((s) => s.track === t && s.lo <= next.hi && next.lo <= s.hi)) t++;
    next.track = t;
    done.push(next);
    tracks = Math.max(tracks, t + 1);
  }
  return tracks;
}

// 갈래 이름의 자리. 선을 따라 놓을 수 있는 곳을 모두 견주어, 상자·데이터 표시·다른 이름·선을 가장 덜 가리는 곳을 고릅니다.
// 나가는 쪽에 가까울수록 좋게 봅니다(갈래는 나가는 곳에서 읽히므로).
function placeLabels(lines, boxes, { left, width, height }) {
  const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, put = [];
  const solid = boxes.flatMap((b) => [{ x: b.x, y: b.y, w: b.w, h: b.h + (b.below || 0) }, ...(b.kind === 'work' ? [{ x: b.x, y: b.y - 11, w: 70, h: 11 }] : [])]); // 상자 왼쪽 위에는 문제점 표시가 걸칩니다
  const wires = lines.flatMap((l) => l.points.slice(1).map((q, i) => { const p = l.points[i]; return { x: Math.min(p[0], q[0]) - 0.5, y: Math.min(p[1], q[1]) - 0.5, w: Math.abs(p[0] - q[0]) + 1, h: Math.abs(p[1] - q[1]) + 1 }; }));
  for (const l of lines) {
    if (!l.label) continue;
    const w = textWidth(l.label), spots = [];
    l.points.slice(1).forEach(([x2, y2], i) => {
      const [x1, y1] = l.points[i], flat = Math.abs(y1 - y2) < 0.5, on = flat ? Math.sign(x2 - x1) : Math.sign(y2 - y1);
      if (flat) for (const x of [on > 0 ? x1 + 6 : x1 - 6 - w, (x1 + x2 - w) / 2, on > 0 ? x2 - 12 - w : x2 + 12]) spots.push({ i, x, y: y1 - 6 }, { i, x, y: y1 + 14 });
      else for (const y of [on > 0 ? y1 + 14 : y1 - 7, (y1 + y2) / 2 + 4, on > 0 ? y2 - 12 : y2 + 20]) spots.push({ i, x: x1 + 6, y }, { i, x: x1 - 6 - w, y });
    });
    const cost = (s, k) => {
      const r = { x: s.x - 2, y: s.y - 11, w: w + 4, h: 14 }, out = r.x < left || r.y < 0 || r.x + r.w > width || r.y + r.h > height;
      return s.i * 3 + k * 0.1 + (out ? 200 : 0) + solid.filter((b) => hit(r, b)).length * 60 + put.filter((b) => hit(r, b)).length * 60 + wires.filter((b) => hit(r, b)).length * 14;
    };
    const best = spots.map((s, k) => ({ s, c: cost(s, k) })).sort((a, b) => a.c - b.c)[0].s;
    const r = { x: best.x - 2, y: best.y - 11, w: w + 4, h: 14 };
    l.labelAt = { x: best.x, y: best.y, anchor: 'start', over: wires.some((b) => hit(r, b)) }; // over: 선 위에 놓여 바탕이 필요한지
    put.push(r);
  }
}

// 같은 점과 한 줄로 이어지는 점을 덜어 냅니다.
function tidy(points) {
  const out = [];
  for (const p of points) {
    const q = out.at(-1);
    if (q && Math.abs(q[0] - p[0]) < 0.01 && Math.abs(q[1] - p[1]) < 0.01) continue;
    const o = out.at(-2);
    if (o && ((o[0] === q[0] && q[0] === p[0]) || (o[1] === q[1] && q[1] === p[1]))) out.pop();
    out.push(p);
  }
  return out;
}

// 꺾이는 곳을 둥글게 다듬은 SVG 경로
export function pathOfLine(points, radius = 6) {
  let d = `M${points[0].map(fix).join(' ')}`;
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i], [px, py] = points[i - 1], next = points[i + 1];
    if (!next) { d += `L${fix(x)} ${fix(y)}`; break; }
    const r = Math.min(radius, Math.hypot(x - px, y - py) / 2, Math.hypot(next[0] - x, next[1] - y) / 2);
    const ax = x - Math.sign(x - px) * r, ay = y - Math.sign(y - py) * r;
    const bx = x + Math.sign(next[0] - x) * r, by = y + Math.sign(next[1] - y) * r;
    d += `L${fix(ax)} ${fix(ay)}Q${fix(x)} ${fix(y)} ${fix(bx)} ${fix(by)}`;
  }
  return d;
}
const fix = (v) => Math.round(v * 10) / 10;

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layout, pathOfLine } from '../core/layout.js';
import { markReturns } from '../core/flow.js';

// 같은 씨앗이면 늘 같은 그림이 나오는 난수
const random = (seed) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };

function randomFlow(seed) {
  const rnd = random(seed), n = 2 + Math.floor(rnd() * 22), lanes = 1 + Math.floor(rnd() * 6);
  const cells = Array.from({ length: n }, (_, i) => ({ id: `c${i}`, lane: `L${Math.floor(rnd() * lanes)}`, kind: rnd() < 0.22 ? 'decision' : 'work', below: rnd() < 0.3 ? 18 * (1 + Math.floor(rnd() * 3)) : 0 }));
  const edges = [], seen = new Set();
  const put = (a, b, label = '') => { if (a !== b && !seen.has(`${a}>${b}`)) { seen.add(`${a}>${b}`); edges.push({ from: `c${a}`, to: `c${b}`, label }); } };
  for (let i = 1; i < n; i++) if (rnd() < 0.9) put(i - 1, i, rnd() < 0.2 ? '적합' : '');
  for (let k = 0; k < n / 2; k++) put(Math.floor(rnd() * n), Math.floor(rnd() * n), rnd() < 0.5 ? '부적합' : '');
  markReturns(cells.map((c) => c.id), edges);
  return { cells, edges };
}

const segments = (line) => line.points.slice(1).map((p, i) => ({ x1: Math.min(p[0], line.points[i][0]), x2: Math.max(p[0], line.points[i][0]), y1: Math.min(p[1], line.points[i][1]), y2: Math.max(p[1], line.points[i][1]) }));

// 선이 마름모 안쪽으로 들어간 깊이(0이면 변에 닿기만 함)
const deep = (b, s) => { let most = 0; for (let k = 0; k <= 40; k++) most = Math.max(most, 1 - Math.abs(s.x1 + ((s.x2 - s.x1) * k) / 40 - b.cx) / (b.w / 2) - Math.abs(s.y1 + ((s.y2 - s.y1) * k) / 40 - b.cy) / (b.h / 2)); return most; };

function problems(flow, out) {
  const bad = [], box = new Map(out.boxes.map((b) => [b.id, b]));
  for (const b of out.boxes) {
    const lane = out.lanes.find((l) => l.id === b.lane);
    if (b.y < lane.y - 0.01 || b.y + b.h + b.below > lane.y + lane.h + 0.01) bad.push(`${b.id}가 부서 띠를 벗어남`);
    for (const c of out.boxes) if (b.id < c.id && b.x < c.x + c.w && c.x < b.x + b.w && b.y < c.y + c.h + c.below && c.y < b.y + b.h + b.below) bad.push(`${b.id}와 ${c.id}가 겹침`);
  }
  for (const line of out.lines) {
    for (const s of segments(line)) {
      if (s.x1 !== s.x2 && s.y1 !== s.y2) bad.push(`${line.from}>${line.to} 비스듬한 선`);
      for (const b of out.boxes) { // 상자 안쪽을 지나면 안 된다. 판단(마름모)으로 드나드는 선은 비스듬한 변에 닿기만 해야 한다
        if (b.kind === 'decision' && (b.id === line.from || b.id === line.to)) { if (deep(b, s) > 0.02) bad.push(`${line.from}>${line.to}가 마름모 ${b.id}를 지남`); continue; }
        if (s.x1 < b.x + b.w - 0.5 && s.x2 > b.x + 0.5 && s.y1 < b.y + b.h - 0.5 && s.y2 > b.y + 0.5) bad.push(`${line.from}>${line.to}가 ${b.id}를 지남`);
      }
      if (s.x1 < 0 || s.x2 > out.width || s.y1 < 0 || s.y2 > out.height) bad.push(`${line.from}>${line.to}가 그림 밖`);
    }
    const a = box.get(line.from), b = box.get(line.to), [p, q] = [line.points[0], line.points.at(-1)];
    const touch = (pt, r) => pt[0] >= r.x - 0.5 && pt[0] <= r.x + r.w + 0.5 && pt[1] >= r.y - 0.5 && pt[1] <= r.y + r.h + 0.5;
    if (!touch(p, a) || !touch(q, b)) bad.push(`${line.from}>${line.to} 끝이 상자에 닿지 않음`);
  }
  return bad;
}

// 서로 다른 화살표가 한 줄로 포개진 길이. 같은 상자에서 나가거나 같은 상자로 들어가는 선은 뺀다.
function overlap(out) {
  let total = 0;
  for (let i = 0; i < out.lines.length; i++) for (let j = i + 1; j < out.lines.length; j++) {
    const a = out.lines[i], b = out.lines[j];
    if (a.from === b.from || a.to === b.to) continue;
    for (const s of segments(a)) for (const t of segments(b)) {
      if (s.y1 === s.y2 && t.y1 === t.y2 && Math.abs(s.y1 - t.y1) < 0.5) total += Math.max(0, Math.min(s.x2, t.x2) - Math.max(s.x1, t.x1));
      if (s.x1 === s.x2 && t.x1 === t.x2 && Math.abs(s.x1 - t.x1) < 0.5) total += Math.max(0, Math.min(s.y2, t.y2) - Math.max(s.y1, t.y1));
    }
  }
  return total;
}

test('무작위 흐름 600개: 상자 겹침, 상자를 지나는 선, 비스듬한 선이 없다', () => {
  const fails = [];
  for (let seed = 1; seed <= 600; seed++) {
    const flow = randomFlow(seed), out = layout(flow), bad = problems(flow, out);
    if (bad.length) fails.push(`${seed}: ${bad.slice(0, 2).join(' / ')}`);
  }
  assert.deepEqual(fails.slice(0, 5), []);
});

test('무작위 흐름에서 서로 다른 선이 포개지지 않는다', () => {
  const dirty = [];
  for (let seed = 1; seed <= 600; seed++) { const o = overlap(layout(randomFlow(seed))); if (o > 1) dirty.push(`${seed}: ${Math.round(o)}px`); }
  assert.deepEqual(dirty, []);
});

test('한 줄로 이어지는 업무는 곧은 화살표로 그린다', () => {
  const cells = ['a', 'b', 'c'].map((id) => ({ id, lane: '기획팀', kind: 'work' }));
  const out = layout({ cells, edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }] });
  assert.ok(out.lines.every((l) => l.points.length === 2));
  assert.equal(out.lanes.length, 1);
});

test('판단: 통과 갈래는 오른쪽, 반려는 위나 아래로 돌아간다', () => {
  const cells = [{ id: 'a', lane: '현업', kind: 'work' }, { id: 'b', lane: '기획', kind: 'decision' }, { id: 'c', lane: '기획', kind: 'work' }];
  const edges = markReturns(['a', 'b', 'c'], [{ from: 'a', to: 'b' }, { from: 'b', to: 'a', label: '반려' }, { from: 'b', to: 'c', label: '적합' }]);
  const out = layout({ cells, edges }), b = out.boxes.find((x) => x.id === 'b');
  const back = out.lines.find((l) => l.back), ok = out.lines.find((l) => l.label === '적합');
  assert.equal(ok.points[0][0], b.x + b.w);
  assert.equal(back.points[0][0], b.cx);
  assert.ok(back.labelAt && ok.labelAt);
});

test('빈 그림과 상자 하나짜리 그림도 처리한다', () => {
  assert.equal(layout({ cells: [], edges: [] }).width, 0);
  const one = layout({ cells: [{ id: 'a', lane: '', kind: 'work' }], edges: [] });
  assert.ok(one.width > 200 && one.height > 60);
  assert.match(pathOfLine([[0, 0], [10, 0], [10, 20]]), /^M0 0L.*Q10 0/);
});

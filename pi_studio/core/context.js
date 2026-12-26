// 연결도 한 장. 고른 업무를 가운데 두고 왼쪽에 받는 데이터와 그것을 넘겨주는 업무, 오른쪽에 만든 데이터와 그것을 받아 가는 업무,
// 아래에 다른 업무와 함께 쓰는 데이터를 놓습니다. 화면과 산출물이 같은 모델을 씁니다.
import { usesOf, underIds, shortCode, codeOf, processOf, rollOf, statusOf, orgOf, systemsOf } from './views.js';
import { ioOf, peerOf } from './links.js';
import { wrap, clip, textWidth } from './text.js';

const UNIT = 152, DATA = 164, MID = 164, GAP = 32, SHARE = 34, ROW = 46, H = 36, TOP = 30;

export function contextOf(g, id) {
  return g.memo(`context:${id}`, () => {
    const io = ioOf(g, id), inside = new Set(underIds(g, id)), shared = new Set(io.shared.map((r) => r.data.id));
    const peers = (list) => [...new Map(list.map((x) => peerOf(g, id, x)).filter((u) => u && !inside.has(u.id)).map((u) => [u.id, u])).values()];
    const side = (rows, far, none) => group(rows.filter((r) => !shared.has(r.data.id)).map((r) => ({ data: r.data, units: peers(r[far]), none: none(r) })));
    const left = side(io.input, 'from', (r) => (r.data.isExternal ? '범위 밖' : '출처 모름'));
    const right = side(io.output, 'to', (r) => (r.data.isFinal ? '최종 산출물' : '쓰는 곳 모름'));
    const below = group(io.shared.map((r) => {
      const mine = r.access.some((a) => a.access === '수정') ? '수정' : '조회', uses = usesOf(g, r.data.id);
      return { data: r.data, access: mine, units: peers([...uses.sharers.map((s) => s.unit), ...uses.makers, ...uses.users]), none: '다른 업무 없음' };
    }));

    const x = { src: 0, inp: UNIT + GAP, mid: UNIT + DATA + GAP * 2, out: UNIT + DATA + MID + GAP * 3, dst: UNIT + DATA * 2 + MID + GAP * 4 };
    const rows = (list) => list.reduce((a, b) => a + b.rows, 0), deep = Math.max(rows(left), rows(right), 2), midH = Math.max(108, deep * ROW - 10), boxes = [], lines = [];
    const top = TOP, midY = top + (deep * ROW - 10 - midH) / 2;
    boxes.push({ kind: 'center', id, x: x.mid, y: midY, w: MID, h: midH, name: g.node(id).name, code: shortCode(g, id), org: orgOf(g, id)?.node.name || '', systems: systemsOf(g, id).map((s) => s.name), status: rollOf(g, id) });

    const lay = (list, dataX, unitX, dir) => {
      let y = top + (deep - rows(list)) * ROW / 2;
      for (const b of list) {
        const datas = b.data.map((d, i) => ({ kind: 'data', id: d.id, name: d.name, form: d.kind, status: statusOf(g, d.id), x: dataX, y: y + (b.rows * ROW - b.data.length * ROW) / 2 + i * ROW, w: DATA, h: H }));
        const units = b.units.length ? b.units.map((u, i) => far(g, id, u, unitX, y + (b.rows * ROW - b.units.length * ROW) / 2 + i * ROW)) : [{ kind: 'none', id: '', name: b.none, x: unitX, y: y + (b.rows - 1) * ROW / 2, w: UNIT, h: H }];
        boxes.push(...datas, ...units);
        for (const d of datas) lines.push(dir === 'in' ? line(d.x + DATA, d.y + H / 2, x.mid, d.y + H / 2) : line(x.mid + MID, d.y + H / 2, d.x, d.y + H / 2));
        for (const d of datas) for (const u of units) if (u.kind !== 'none' || b.none !== '최종 산출물') lines.push({ ...(dir === 'in' ? line(u.x + UNIT, u.y + H / 2, d.x, d.y + H / 2) : line(d.x + DATA, d.y + H / 2, u.x, u.y + H / 2)), faint: u.kind === 'none' });
        y += b.rows * ROW;
      }
    };
    lay(left, x.inp, x.src, 'in');
    lay(right, x.out, x.dst, 'out');

    // 함께 쓰는 데이터는 가운데 아래에 놓고, 같이 쓰는 업무는 그 오른쪽에
    let y = top + deep * ROW + (below.length ? 34 : 0);
    const spine = x.mid + SHARE / 2;
    let last = 0;
    for (const b of below) {
      b.data.forEach((d, i) => {
        const at = y + (b.rows * ROW - b.data.length * ROW) / 2 + i * ROW;
        boxes.push({ kind: 'data', id: d.id, name: d.name, form: `${d.kind}, ${b.access}`, status: statusOf(g, d.id), x: x.mid + SHARE, y: at, w: DATA, h: H, share: true });
        lines.push({ d: `M${spine} ${at + H / 2}H${x.mid + SHARE}`, both: b.access === '수정', arrow: true });
        last = at + H / 2;
      });
      const units = b.units.length ? b.units.map((u, i) => far(g, id, u, x.dst, y + (b.rows * ROW - b.units.length * ROW) / 2 + i * ROW)) : [{ kind: 'none', id: '', name: b.none, x: x.dst, y: y + (b.rows - 1) * ROW / 2, w: UNIT, h: H }];
      boxes.push(...units);
      b.data.forEach((_, i) => { for (const u of units) lines.push({ ...line(x.mid + SHARE + DATA, y + (b.rows * ROW - b.data.length * ROW) / 2 + i * ROW + H / 2, u.x, u.y + H / 2), faint: u.kind === 'none', plain: true }); });
      y += b.rows * ROW;
    }
    if (last) lines.push({ d: `M${spine} ${midY + midH}V${last}`, plain: true });
    const heads = [[x.src, '어디에서'], [x.inp, 'Input 데이터'], [x.mid, '이 업무'], [x.out, 'Output 데이터'], [x.dst, '어디로']].map(([hx, name]) => ({ x: hx, y: 12, name }));
    if (below.length) heads.push({ x: x.mid + SHARE, y: top + deep * ROW + 22, name: '공유 데이터' }, { x: x.dst, y: top + deep * ROW + 22, name: '함께 쓰는 업무' });
    return { id, title: g.node(id).name, code: codeOf(g, id), width: x.dst + UNIT, height: y + 6, boxes, lines, heads, empty: !left.length && !right.length && !below.length };
  });
}

// 상대 업무가 다른 L3에 있으면 어느 업무인지도 함께 적습니다.
function far(g, id, u, x, y) {
  const home = processOf(g, u.id), other = home && home.id !== processOf(g, id)?.id && home.id !== u.id;
  return { kind: 'unit', id: u.id, name: u.name, code: shortCode(g, u.id), under: other ? home.name : '', x, y, w: UNIT, h: H };
}

// 만든 곳(쓰는 곳)이 똑같은 데이터는 한 묶음으로 모아 같은 업무를 여러 번 그리지 않습니다.
function group(rows) {
  const m = new Map();
  for (const r of rows) {
    const key = `${r.units.map((u) => u.id).join(',')}|${r.units.length ? '' : r.none}|${r.access || ''}`;
    if (!m.has(key)) m.set(key, { units: r.units, none: r.none, access: r.access, data: [] });
    m.get(key).data.push(r.data);
  }
  return [...m.values()].map((b) => ({ ...b, rows: Math.max(b.data.length, b.units.length, 1) })).sort((a, b) => !!b.units.length - !!a.units.length);
}

function line(x1, y1, x2, y2) {
  const r = (v) => Math.round(v * 10) / 10, mid = (x1 + x2) / 2;
  if (Math.abs(y1 - y2) < 1) return { d: `M${r(x1)} ${r(y1)}H${r(x2)}`, arrow: true };
  return { d: `M${r(x1)} ${r(y1)}C${r(mid)} ${r(y1)} ${r(mid)} ${r(y2)} ${r(x2 - 7)} ${r(y2)}H${r(x2)}`, arrow: true };
}

const text = (x, y, value, more = {}) => ({ k: 'text', x, y, text: value, size: 12, fill: 'ink', ...more });

export function contextShapes(b) {
  const { x, y, w, h } = b;
  if (b.kind === 'none') return [{ k: 'rect', x, y, w, h, fill: 'none', stroke: 'ink3', sw: 1, dash: '3 3' }, text(x + 10, y + h / 2 + 4, b.name, { fill: b.name.includes('모름') ? 'red' : 'ink2' })];
  if (b.kind === 'center') {
    const lines = wrap(b.name, w - 28, 15, 3), mid = y + h / 2 - (lines.length - 1) * 9 - (b.org || b.systems.length ? 8 : 0);
    return [{ k: 'rect', x, y, w, h, fill: 'paper', stroke: 'ink', sw: 2.4 }, text(x + 14, y + 20, b.code, { size: 11, fill: 'ink3' }), ...lines.map((t, i) => text(x + 14, mid + 6 + i * 19, t, { size: 15, weight: 600 })),
      ...(b.org ? [text(x + 14, mid + 10 + lines.length * 19, clip(b.org, w - 28, 12), { fill: 'ink2' })] : []), ...(b.systems.length ? [text(x + 14, mid + 26 + lines.length * 19, clip(b.systems.join(', '), w - 28, 11), { size: 11, fill: 'ink3' })] : [])];
  }
  if (b.kind === 'unit') {
    const off = b.code ? textWidth(b.code, 11) + 7 : 0;
    return [{ k: 'rect', x, y, w, h, fill: 'paper', stroke: 'ink2', sw: 1.1 }, ...(b.under ? [text(x + 10, y + 14, clip(b.under, w - 20, 10.5), { size: 10.5, fill: 'ink3' }), text(x + 10, y + 28, clip(b.name, w - 20, 12), {})] : [text(x + 10, y + h / 2 + 4, b.code, { size: 11, fill: 'ink3' }), text(x + 10 + off, y + h / 2 + 4, clip(b.name, w - 20 - off, 12), {})])];
  }
  const name = clip(b.name, w - 26, 12.5), nw = textWidth(name, 12.5, 600); // 데이터는 모서리를 접은 종이
  return [{ k: 'path', d: `M${x} ${y}H${x + w - 10}L${x + w} ${y + 10}V${y + h}H${x}ZM${x + w - 10} ${y}V${y + 10}H${x + w}`, fill: b.share ? 'lane' : 'paper', stroke: b.status === 'fix' ? 'red' : 'ink', sw: 1.2 },
    ...(b.status === 'draft' ? [{ k: 'rect', x: x + 8, y: y + 6, w: nw + 4, h: 11, fill: 'hl' }] : []), text(x + 10, y + 15.5, name, { size: 12.5, weight: 600 }), text(x + 10, y + 29, clip(b.form, w - 20, 10.5), { size: 10.5, fill: 'ink3' })];
}
export const contextLine = (l) => [{ k: 'path', d: l.d, fill: 'none', stroke: l.faint ? 'ink3' : 'ink2', sw: 1.2, dash: l.faint ? '3 3' : '', arrow: l.arrow && !l.plain && !l.faint, both: l.both }];
export const contextHeads = (m) => m.heads.map((t) => text(t.x, t.y, t.name, { size: 11.5, fill: 'ink3' }));

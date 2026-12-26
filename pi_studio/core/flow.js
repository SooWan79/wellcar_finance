// As-Is 흐름 계산: 어떤 업무(root)를 원하는 단계(level)로 펼쳤을 때의 상자와 화살표를 만듭니다.
//
// 순서(NEXT)는 어느 단계에나 적을 수 있습니다. 펼친 단계보다 위에 적힌 순서는
// 앞 묶음의 마지막 상자 → 뒷 묶음의 첫 상자로 내려 잇고, 아래에 적힌 순서는 위 상자끼리의 화살표로 올립니다.
// 순서를 직접 적지 않은 묶음(drawn이 아님)은 적힌 차례대로 이어진다고 보고 implied로 표시합니다.
import { kidIds, underIds, isLeaf, ancestorsOf, parentOf, linksOf, atLevel } from './views.js';

export function flowOf(g, root, level) {
  return g.memo(`flow:${root}:${level}`, () => { const top = atLevel(g, root, 3); return top && top.id !== root ? part(g, flowOf(g, top.id, level), root) : build(g, root, level); });
}

// L4 아래의 일부만 볼 때는 업무(L3) 전체의 흐름에서 그 부분을 잘라 냅니다. 그래야 어디서 보아도 같은 흐름입니다.
function part(g, full, root) {
  const mine = new Set(underIds(g, root).filter((id) => id !== root)), has = (id) => mine.has(id);
  const cut = full.edges.filter((e) => has(e.from) !== has(e.to)).map(({ from, to, label, back, implied }) => ({ cell: has(from) ? from : to, unit: has(from) ? to : from, dir: has(from) ? 'out' : 'in', label, back, implied }));
  return { ...full, root, cells: full.cells.filter(has), edges: full.edges.filter((e) => has(e.from) && has(e.to)), outside: [...cut, ...full.outside.filter((o) => has(o.cell))], starts: full.starts.filter(has), ends: full.ends.filter(has) };
}

function build(g, root, level) {
  const all = underIds(g, root);
  const cells = all.filter((id) => id !== root && (g.node(id).level === level || (g.node(id).level < level && isLeaf(g, id))));
  const order = new Map(cells.map((id, i) => [id, i]));
  const owner = new Map(); // 단위 → 그것이 들어 있는 상자
  for (const c of cells) for (const u of underIds(g, c)) owner.set(u, c);
  const inside = new Set(all);

  const spans = all.filter((id) => !owner.has(id) && kidIds(g, id).length); // 상자보다 위에 있는 묶음
  const relation = new Map(spans.map((p) => [p, siblingLinks(g, p)]));

  // 묶음의 첫 상자·마지막 상자. 되돌아온 것만 받는 상자는 처음이 아니고, 되돌아가기만 하는 업무는 마지막이 아닙니다.
  const edgeKids = (p, side) => {
    const kids = kidIds(g, p), rank = new Map(kids.map((k, i) => [k, i])), links = relation.get(p) || [];
    const hit = kids.filter((k, i) => (side === 'first'
      ? !i || !links.some((l) => l.b === k)
      : !links.some((l) => l.a === k && (g.node(k).kind === 'work' || rank.get(l.b) > rank.get(k)))));
    const pickOne = kids.findLast((k) => g.node(k).kind === 'decision' && links.filter((l) => l.a === k).length < 2) || kids.at(-1); // 모두 되돌아가면, 갈래가 덜 적힌 판단에서 다음으로 넘어간다고 봅니다
    return (hit.length ? hit : [pickOne]).flatMap((k) => (owner.has(k) ? [owner.get(k)] : kidIds(g, k).length ? edgeKids(k, side) : []));
  };
  const firsts = (u) => (owner.has(u) ? [owner.get(u)] : edgeKids(u, 'first'));
  const lasts = (u) => (owner.has(u) ? [owner.get(u)] : edgeKids(u, 'last'));

  const edges = new Map(), outside = []; // outside: 다른 업무(L3)와 이어진 화살표
  const leave = (list, unit, label, dir) => { for (const cell of list) outside.push({ cell, unit, dir, label: label || '', back: false, implied: false }); };
  const put = (from, to, label, implied, source) => {
    if (from === to) return;
    const key = `${from}>${to}`, old = edges.get(key);
    if (!old) edges.set(key, { from, to, label: label || '', implied, sources: [source] });
    else { if (!old.label && label) old.label = label; old.implied = old.implied && implied; old.sources.push(source); }
  };

  // 상자끼리 바로 이어지는 순서
  const high = [];
  for (const id of all) {
    for (const e of g.outs(id, 'NEXT')) {
      const a = owner.get(e.from), b = owner.get(e.to);
      if (!inside.has(e.to)) { leave(lasts(e.from), e.to, e.label, 'out'); continue; }
      if (a && b) put(a, b, e.label, false, e);
      else high.push(e);
    }
    for (const e of g.ins(id, 'NEXT')) if (!inside.has(e.from)) leave(firsts(e.to), e.from, e.label, 'in');
  }
  // 상자보다 위에 적힌 순서. 이미 아래 단계에서 더 자세히 이어 두었으면 그쪽을 따릅니다.
  const joined = (a, b) => {
    const A = new Set(underIds(g, a)), B = new Set(underIds(g, b));
    return [...edges.values()].some((e) => !e.implied && A.has(e.from) && B.has(e.to));
  };
  const bridge = (a, b, label, implied, source) => {
    if (joined(a, b)) return;
    for (const x of lasts(a)) for (const y of firsts(b)) put(x, y, label, implied, source);
  };
  for (const e of high) bridge(e.from, e.to, e.label, false, e);
  for (const links of relation.values()) for (const l of links) if (l.implied) bridge(l.a, l.b, '', true, { from: l.a, to: l.b, implied: true });

  const list = [...edges.values()];
  markReturns(cells, list, order);
  const ahead = list.filter((e) => !e.back), away = (dir) => outside.filter((o) => o.dir === dir).map((o) => o.cell);
  const hasIn = new Set([...ahead.map((e) => e.to), ...away('in')]), hasOut = new Set([...ahead.map((e) => e.from), ...away('out')]), leaves = new Set([...list.map((e) => e.from), ...away('out')]);
  const last = cells.filter((c) => !hasOut.has(c)), ends = last.filter((c) => !leaves.has(c)), endless = cells.length > 1 && !ends.length && !away('out').length; // 되돌아가기만 하는 업무는 끝이 아닙니다
  return { root, level, cells, edges: list, outside, starts: cells.filter((c) => !hasIn.has(c)), ends: endless ? last : ends, endless };
}

// 한 묶음 안 형제들의 순서. 아래 단계에 적힌 것도 형제 수준으로 끌어올려 봅니다.
// 순서를 직접 적은 묶음은 적힌 것만 따르고, 아니면(되돌이만 있어도) 차례대로 이어진다고 봅니다.
export function siblingLinks(g, parent) {
  return g.memo(`sib:${parent}`, () => {
    const kids = kidIds(g, parent), home = new Map(), rank = new Map(kids.map((k, i) => [k, i]));
    for (const k of kids) for (const u of underIds(g, k)) home.set(u, k);
    const seen = new Map();
    for (const u of home.keys()) {
      for (const e of g.outs(u, 'NEXT')) {
        const a = home.get(e.from), b = home.get(e.to);
        if (!b || a === b) continue;
        const key = `${a}>${b}`, direct = e.from === a && e.to === b;
        if (!seen.has(key) || direct) seen.set(key, { a, b, label: e.label, implied: false, ahead: rank.get(a) < rank.get(b) });
      }
    }
    const written = [...seen.values()];
    if (g.node(parent).drawn || written.some((l) => l.ahead) || kids.length < 2) return written;
    return [...kids.slice(1).map((k, i) => ({ a: kids[i], b: k, label: '', implied: true, ahead: true })), ...written];
  });
}

// 한 단위의 앞뒤 업무: 적힌 순서(없으면 차례)와, 데이터로 이어지는 곳을 함께 봅니다.
export function nearOf(g, id) {
  return g.memo(`near:${id}`, () => {
    const links = linksOf(g, id), parent = parentOf(g, id), side = (name) => {
      const rows = new Map(links[name].map((l) => [l.unit.id, { unit: l.unit, data: l.data, flow: l.flow, label: l.labels.filter(Boolean).join(', '), implied: false, back: false }]));
      for (const l of parent ? siblingLinks(g, parent.id) : []) {
        const [me, other] = name === 'before' ? [l.b, l.a] : [l.a, l.b];
        if (me !== id) continue;
        const old = rows.get(other) || { unit: g.node(other), data: [] };
        rows.set(other, { ...old, flow: true, label: l.label || old.label || '', implied: l.implied, back: !l.ahead });
      }
      return [...rows.values()].sort((a, b) => b.flow - a.flow);
    };
    return { before: side('before'), after: side('after'), shared: links.shared };
  });
}

// 이 업무(하위까지)가 만든 것, 받아 본 것, 함께 고치는 것
const handled = (g, id) => g.memo(`handled:${id}`, () => {
  const made = new Set(), seen = new Set(), taken = new Set();
  for (const u of underIds(g, id)) {
    for (const e of g.outs(u, 'OUTPUT')) made.add(e.to);
    for (const e of g.ins(u, 'INPUT')) { seen.add(e.from); taken.add(e.from); }
    for (const e of g.outs(u, 'SHARES')) { taken.add(e.to); if (e.access === '수정') made.add(e.to); }
  }
  return { made, seen, taken };
});

// 앞 업무에서 뒤 업무로 넘어가는 자료. 앞에서 만들거나 함께 고친 것이 먼저이고, 없으면 받아 보고 그대로 넘긴 것입니다(결재 문서처럼).
// 판단은 자료를 만들지 않으므로, 판단에서 나가는 화살표는 그 앞의 업무가 만든 것까지 봅니다.
export function handedOver(g, flow, from, to) {
  const back = new Set(), walk = (x) => { if (back.has(x)) return; back.add(x); if (g.node(x).kind === 'decision') for (const e of flow.edges) if (e.to === x && !e.back) walk(e.from); };
  walk(from);
  const { taken } = handled(g, to), pick = (k) => [...new Set([...back].flatMap((x) => [...handled(g, x)[k]]))].filter((d) => taken.has(d)), made = pick('made');
  return made.length ? made : pick('seen');
}

// 이 묶음의 순서가 직접 적힌 것인지(아니면 차례대로 이어진다고 보는 상태)
export const orderWritten = (g, parent) => g.node(parent).drawn || siblingLinks(g, parent).some((l) => !l.implied && l.ahead);

// 두 단위를 함께 품은 가장 가까운 상위
export function commonParent(g, a, b) {
  const up = new Set(ancestorsOf(g, a).map((u) => u.id));
  return ancestorsOf(g, b).reverse().find((u) => up.has(u.id))?.id || null;
}

// 되돌아가는 화살표(반려·재작업)를 찾아 back으로 표시합니다. 나머지만 보면 순환이 없습니다.
export function markReturns(cells, edges, order = new Map(cells.map((c, i) => [c, i]))) {
  const outs = new Map(cells.map((c) => [c, []])), indeg = new Map(cells.map((c) => [c, 0]));
  for (const e of edges) { outs.get(e.from).push(e); indeg.set(e.to, indeg.get(e.to) + 1); }
  for (const list of outs.values()) list.sort((a, b) => order.get(a.to) - order.get(b.to));
  const state = new Map();
  const visit = (c) => {
    state.set(c, 1);
    for (const e of outs.get(c)) {
      e.back = state.get(e.to) === 1;
      if (!state.has(e.to)) visit(e.to);
    }
    state.set(c, 2);
  };
  for (const c of [...cells.filter((x) => !indeg.get(x)), ...cells]) if (!state.has(c)) visit(c);
  // 고리 안에서 차례를 거슬러, 앞 업무에서 이미 들어온 곳으로 다시 가는 화살표도 되돌아가는 것입니다.
  const reach = (from, to, on = () => true) => { const seen = new Set([from]), queue = [from]; for (const c of queue) for (const e of outs.get(c)) { if (!on(e)) continue; if (e.to === to) return true; if (!seen.has(e.to)) { seen.add(e.to); queue.push(e.to); } } return false; };
  for (const e of edges) {
    if (e.back || order.get(e.to) > order.get(e.from)) continue;
    const entered = edges.some((x) => x !== e && x.to === e.to && !x.back && order.get(x.from) < order.get(x.to));
    if (entered && reach(e.to, e.from)) e.back = true;
  }
  // 재작업 길을 먼저 밟는 바람에 되돌이로 표시된, 차례대로 가는 화살표를 되살립니다. 되살려도 고리가 생기지 않는 것만입니다.
  for (const e of edges) if (e.back && order.get(e.to) > order.get(e.from) && !reach(e.to, e.from, (x) => !x.back)) e.back = false;
  return edges;
}

// 되돌아가는 화살표를 뺀 뒤, 가장 긴 길로 잰 칸 번호
export function columnsOf(cells, edges) {
  const col = new Map(cells.map((c) => [c, 0]));
  const ahead = edges.filter((e) => !e.back);
  const left = new Map(cells.map((c) => [c, 0]));
  for (const e of ahead) left.set(e.to, left.get(e.to) + 1);
  const queue = cells.filter((c) => !left.get(c));
  for (let i = 0; i < queue.length; i++) {
    for (const e of ahead) {
      if (e.from !== queue[i]) continue;
      col.set(e.to, Math.max(col.get(e.to), col.get(queue[i]) + 1));
      left.set(e.to, left.get(e.to) - 1);
      if (!left.get(e.to)) queue.push(e.to);
    }
  }
  return col;
}

// from에서 화살표를 따라 to에 닿을 수 있는지
export function reaches(flow, from, to) {
  const next = new Map();
  for (const e of flow.edges) { if (!next.has(e.from)) next.set(e.from, []); next.get(e.from).push(e.to); }
  const seen = new Set([from]), queue = [from];
  while (queue.length) for (const n of next.get(queue.shift()) || []) { if (n === to) return true; if (!seen.has(n)) { seen.add(n); queue.push(n); } }
  return false;
}

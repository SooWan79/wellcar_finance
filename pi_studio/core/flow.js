// As-Is 흐름 계산: 어떤 업무(root)를 원하는 단계(level)로 펼쳤을 때의 상자와 화살표를 만듭니다.
//
// 순서(NEXT)는 어느 단계에나 적을 수 있습니다. 펼친 단계보다 위에 적힌 순서는
// 앞 묶음의 마지막 상자 → 뒷 묶음의 첫 상자로 내려 잇고, 아래에 적힌 순서는 위 상자끼리의 화살표로 올립니다.
// 순서를 직접 적지 않은 묶음(drawn이 아님)은 적힌 차례대로 이어진다고 보고 implied로 표시합니다.
import { kidIds, underIds, isLeaf, ancestorsOf, parentOf, linksOf } from './views.js';

export function flowOf(g, root, level) {
  return g.memo(`flow:${root}:${level}`, () => build(g, root, level));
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

  // 묶음의 첫 상자·마지막 상자
  const edgeKids = (p, side) => {
    const kids = kidIds(g, p), rank = new Map(kids.map((k, i) => [k, i])), links = relation.get(p) || [];
    const hit = kids.filter((k) => (side === 'first'
      ? !links.some((l) => l.b === k && rank.get(l.a) < rank.get(k))
      : !links.some((l) => l.a === k && rank.get(l.b) > rank.get(k))));
    const pickOne = side === 'first' ? kids[0] : kids.at(-1);
    return (hit.length ? hit : [pickOne]).flatMap((k) => (owner.has(k) ? [owner.get(k)] : kidIds(g, k).length ? edgeKids(k, side) : []));
  };
  const firsts = (u) => (owner.has(u) ? [owner.get(u)] : edgeKids(u, 'first'));
  const lasts = (u) => (owner.has(u) ? [owner.get(u)] : edgeKids(u, 'last'));

  const edges = new Map(), outside = [];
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
      if (!inside.has(e.to)) { outside.push({ cells: lasts(e.from), unit: e.to, label: e.label, dir: 'out' }); continue; }
      if (a && b) put(a, b, e.label, false, e);
      else high.push(e);
    }
    for (const e of g.ins(id, 'NEXT')) if (!inside.has(e.from)) outside.push({ cells: firsts(e.to), unit: e.from, label: e.label, dir: 'in' });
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
  const hasIn = new Set(list.filter((e) => !e.back).map((e) => e.to)), hasOut = new Set(list.filter((e) => !e.back).map((e) => e.from));
  return {
    root, level, cells, edges: list, outside,
    starts: cells.filter((c) => !hasIn.has(c)),
    ends: cells.filter((c) => !hasOut.has(c)),
  };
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

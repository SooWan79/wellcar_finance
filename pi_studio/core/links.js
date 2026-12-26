// 업무와 데이터의 연결: 누가 고친 것을 누가 받는지, 한 단위의 Input·Output·공유 데이터, 앞뒤 업무.
//
// 한 파일을 여러 업무가 이어서 고치는 일이 흔합니다. 만드는 곳과 쓰는 곳을 모두 짝지으면 앞 단계가 뒤 업무로 나오므로,
// 받는 업무마다 흐름을 거슬러 올라가 가장 먼저 만나는 ‘만들거나 고친 곳’에서 받는다고 봅니다.
import { flowOf, siblingLinks } from './flow.js';
import { underIds, parentOf, processOf, usesOf, isShared, touchedBy } from './views.js';

// 가장 잘게 펼친 흐름에서 상자마다의 앞(prev)과, 되돌아가는 것을 뺀 뒤(next)
const joints = (g, root) => g.memo(`joints:${root}`, () => {
  const flow = flowOf(g, root, 7), prev = new Map(flow.cells.map((c) => [c, []])), next = new Map(flow.cells.map((c) => [c, []]));
  for (const e of flow.edges) { prev.get(e.to).push(e.from); if (!e.back) next.get(e.from).push(e.to); }
  return { prev, next };
});

// 상자 → 그 상자를 품은 업무. list는 겹치지 않는 업무들입니다.
const homesOf = (g, list) => new Map(list.flatMap((m) => underIds(g, m).map((c) => [c, m])));

// unit이 받는 것을 누가 마지막으로 만들거나 고쳤는지, 길마다 거슬러 올라가 찾습니다. own: 돌고 돌아 제 것을 다시 받는 경우
function upstream(g, root, unit, makers) {
  const mine = new Set(underIds(g, unit)), self = makers.some((m) => mine.has(m)), others = makers.filter((m) => !mine.has(m) && !underIds(g, m).includes(unit)), found = new Set();
  if (!root || !others.length) return { found: [], own: self, others };
  const { prev } = joints(g, root), at = homesOf(g, others), queue = [...mine].filter((c) => prev.has(c)), seen = new Set(queue);
  let own = false;
  for (const c of queue) for (const p of prev.get(c)) {
    if (mine.has(p)) own ||= self && !mine.has(c);
    else if (at.has(p)) found.add(at.get(p));
    else if (!seen.has(p)) { seen.add(p); queue.push(p); }
  }
  return { found: [...found], own, others };
}

// 만들거나 고치는 곳 가운데 흐름에서 맨 뒤의 것. 뒤에 고치는 곳이 더 없는 업무들입니다.
function lastOf(g, root, makers) {
  if (!root || makers.length < 2) return makers;
  const { next } = joints(g, root), at = homesOf(g, makers);
  const last = makers.filter((m) => {
    const queue = underIds(g, m).filter((c) => next.has(c)), seen = new Set(queue);
    for (const c of queue) for (const n of next.get(c)) { if (at.has(n) && at.get(n) !== m) return false; if (!seen.has(n)) { seen.add(n); queue.push(n); } }
    return true;
  });
  return last.length ? last : makers;
}

// 받는 업무 → 그것을 넘겨주는 업무들. 같은 업무(L3) 안에서 먼저 찾고, 없으면 다른 업무가 마지막으로 고친 것, 그래도 없으면 지난 주기에 마지막으로 고친 것입니다.
export function feedsOf(g, dataId) {
  return g.memo(`feeds:${dataId}`, () => {
    const { makers, users } = usesOf(g, dataId), home = (x) => processOf(g, x)?.id || '', by = new Map();
    for (const m of makers) by.set(home(m), [...(by.get(home(m)) || []), m]);
    return new Map(users.map((y) => {
      const here = home(y), up = upstream(g, here, y, by.get(here) || []);
      if (up.found.length) return [y, up.found];
      const away = [...by].filter(([p]) => p !== here).flatMap(([p, list]) => lastOf(g, p, list));
      return [y, away.length || up.own ? away : lastOf(g, here, up.others)];
    }));
  });
}

// 하위 단위에 적힌 데이터를 모아 이 단위의 Input·Output·안에서만 도는 데이터·공유 데이터를 만듭니다.
// from: 어디에서 받는지, to: 어디로 가는지(모두 이 단위 바깥의 업무). 받는다고 적지 않고 다시 만든 곳이 끼어 있어 짝을 모르면, 만들거나 쓰는 곳을 모두 적습니다.
export function ioOf(g, id) {
  return g.memo(`io:${id}`, () => {
    const inside = new Set(underIds(g, id)), input = [], output = [], inner = [], shared = [];
    for (const [d, v] of touchedBy(g, id)) {
      const data = g.node(d), all = usesOf(g, d), feeds = feedsOf(g, d), out = (list) => [...new Set(list)].filter((u) => !inside.has(u));
      const from = out(v.used.flatMap((u) => feeds.get(u))), to = all.users.filter((u) => !inside.has(u) && feeds.get(u).some((m) => inside.has(m))), took = v.used.length > 0, made = v.made.length > 0;
      const row = { data, made: v.made, used: v.used, access: v.shared, from: from.length || made ? from : out(all.makers), to: to.length || took ? to : out(all.users), isShared: isShared(g, d) };
      if (took && (!made || from.length)) input.push(row); // 밖에서 받아 안에서 고친 것도 받은 것입니다
      if (made && (to.length || !took || data.isFinal)) output.push(row);
      if (made && took && !from.length && !to.length && !data.isFinal) inner.push(row);
      if (v.shared.length) shared.push(row);
    }
    return { input, output, inner, shared };
  });
}

// 바깥 단위 x를, 비교하기 좋게 id와 같은 단계까지 끌어올립니다.
export function peerOf(g, id, x) {
  const level = g.node(id).level;
  let u = g.node(x);
  while (u && u.level > level) { const p = parentOf(g, u.id); if (!p) break; u = p; }
  return u;
}

export function linksOf(g, id) {
  return g.memo(`links:${id}`, () => {
    const io = ioOf(g, id), inside = new Set(underIds(g, id));
    const collect = () => {
      const m = new Map();
      return {
        add(x, data, label) {
          const peer = peerOf(g, id, x);
          if (!peer || inside.has(peer.id)) return;
          let v = m.get(peer.id);
          if (!v) m.set(peer.id, (v = { unit: peer, data: [], flow: false, labels: [] }));
          if (data) { if (!v.data.includes(data)) v.data.push(data); } else { v.flow = true; if (label) v.labels.push(label); }
        },
        list: () => [...m.values()],
      };
    };
    const before = collect(), after = collect(), shared = collect();
    for (const r of io.input) for (const x of r.from) before.add(x, r.data);
    for (const r of io.output) for (const x of r.to) after.add(x, r.data);
    for (const u of inside) {
      for (const e of g.ins(u, 'NEXT')) if (!inside.has(e.from)) before.add(e.from, null, e.label);
      for (const e of g.outs(u, 'NEXT')) if (!inside.has(e.to)) after.add(e.to, null, e.label);
    }
    for (const r of io.shared) for (const s of usesOf(g, r.data.id).sharers) if (!inside.has(s.unit)) shared.add(s.unit, r.data);
    return {
      before: before.list(), after: after.list(), shared: shared.list(),
      outsideIn: io.input.filter((r) => !r.from.length).map((r) => r.data), // 분석 범위 밖에서 오거나 출처를 모르는 것
      finalOut: io.output.filter((r) => !r.to.length).map((r) => r.data), // 최종 산출물이거나 쓰는 곳을 모르는 것
    };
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

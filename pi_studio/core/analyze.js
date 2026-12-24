// 그래프 분석. 화면은 메모리의 그래프로 바로 계산하고, 같은 뜻의 Cypher 질의도 함께 보여 줍니다.
// 두 결과가 같은지는 시험(tests/analyze.test.js)이 실제 그래프DB로 확인합니다.
import { kidIds, underIds, processOf, atLevel, orgOf, usesOf, isShared, codeOf, issuesOf } from './views.js';
import { flowOf } from './flow.js';

const byName = (g) => (a, b) => g.node(a).name.localeCompare(g.node(b).name, 'ko');

// 데이터가 흐르는 방향(Data→업무→Data→…)을 따라 닿는 곳. dir이 back이면 거슬러 올라갑니다.
export function reachOf(g, id, dir = 'ahead') {
  const start = new Set(g.is(id, 'Unit') ? underIds(g, id) : [id]);
  const step = (x) => (dir === 'ahead'
    ? [...g.outs(x, 'INPUT').map((e) => e.to), ...g.outs(x, 'OUTPUT').map((e) => e.to)]
    : [...g.ins(x, 'INPUT').map((e) => e.from), ...g.ins(x, 'OUTPUT').map((e) => e.from)]);
  const depth = new Map([...start].map((x) => [x, 0])), via = new Map(), queue = [...start];
  for (let i = 0; i < queue.length; i++) {
    for (const y of step(queue[i])) {
      if (!depth.has(y)) { depth.set(y, depth.get(queue[i]) + 1); via.set(y, []); queue.push(y); }
      if (depth.get(y) === depth.get(queue[i]) + 1) via.get(y).push(queue[i]);
    }
  }
  return [...depth].filter(([x]) => !start.has(x)).map(([x, d]) => ({ id: x, depth: d, via: via.get(x) })).sort((a, b) => a.depth - b.depth || byName(g)(a.id, b.id));
}

// 두 항목 사이의 가장 짧은 길. 데이터 흐름을 먼저 보고, 없으면 모든 관계를 방향 없이 봅니다.
export function pathBetween(g, a, b) {
  if (!g.node(a) || !g.node(b) || a === b) return null;
  const search = (next) => {
    const prev = new Map([[a, null]]), queue = [a];
    for (let i = 0; i < queue.length; i++) for (const [y, t, back] of next(queue[i])) {
      if (prev.has(y)) continue;
      prev.set(y, { from: queue[i], t, back });
      if (y === b) { const steps = []; for (let x = b; prev.get(x); x = prev.get(x).from) steps.unshift({ id: x, t: prev.get(x).t, back: prev.get(x).back }); return [{ id: a }, ...steps]; }
      queue.push(y);
    }
    return null;
  };
  const along = (types) => (x) => types.flatMap((t) => g.outs(x, t).map((e) => [e.to, t, false]));
  const either = (types) => (x) => types.flatMap((t) => [...g.outs(x, t).map((e) => [e.to, t, false]), ...g.ins(x, t).map((e) => [e.from, t, true])]);
  const flow = search(along(['INPUT', 'OUTPUT']));
  if (flow) return { kind: 'flow', steps: flow };
  const any = search(either(['INPUT', 'OUTPUT', 'SHARES', 'NEXT', 'HAS', 'DONE_BY', 'USES', 'STORED_IN', 'OWNED_BY']));
  return any ? { kind: 'any', steps: any } : null;
}

// 업무(L3)끼리 주고받는 데이터
export function processLinks(g) {
  const rows = [];
  for (const d of g.all('Data')) {
    const { makers, users } = usesOf(g, d.id);
    const from = new Set(makers.map((u) => processOf(g, u)?.id).filter(Boolean)), to = new Set(users.map((u) => processOf(g, u)?.id).filter(Boolean));
    for (const a of from) for (const b of to) if (a !== b) rows.push({ from: a, to: b, data: d.id });
  }
  return rows.sort((x, y) => (codeOf(g, x.from) + codeOf(g, x.to)).localeCompare(codeOf(g, y.from) + codeOf(g, y.to)) || byName(g)(x.data, y.data));
}

// 데이터마다 얼마나 여러 곳이 만지는지
export function sharedRank(g) {
  return g.all('Data').map((d) => {
    const { makers, users, sharers } = usesOf(g, d.id);
    const units = new Set([...makers, ...users, ...sharers.map((s) => s.unit)]);
    const orgs = new Set([...units].map((u) => orgOf(g, u)?.node.id).filter(Boolean)), processes = new Set([...units].map((u) => processOf(g, u)?.id).filter(Boolean));
    return { data: d.id, units: units.size, orgs: orgs.size, processes: processes.size, shared: isShared(g, d.id), owner: g.to(d.id, 'OWNED_BY')[0]?.id || null, store: g.to(d.id, 'STORED_IN')[0]?.id || null };
  }).filter((r) => r.units > 1).sort((a, b) => b.orgs - a.orgs || b.units - a.units || byName(g)(a.data, b.data));
}

const processes = (g, root) => (root ? [root] : g.all('Unit').filter((u) => u.level === 3 && kidIds(g, u.id).length).map((u) => u.id).sort((a, b) => codeOf(g, a).localeCompare(codeOf(g, b), 'en', { numeric: true })));

// 부서가 바뀌는 자리. 건네는 데이터가 적혀 있지 않으면 data가 비어 있습니다(누락되기 쉬운 곳).
export function handoffs(g, root = null) {
  const rows = [];
  for (const p of processes(g, root)) {
    for (const e of flowOf(g, p, 5).edges) {
      const a = orgOf(g, e.from)?.node, b = orgOf(g, e.to)?.node;
      if (!a || !b || a.id === b.id) continue;
      const mine = new Set(underIds(g, e.from)), theirs = new Set(underIds(g, e.to));
      const data = g.all('Data').filter((d) => { const u = usesOf(g, d.id); return u.makers.some((x) => mine.has(x)) && u.users.some((x) => theirs.has(x)); }).map((d) => d.id);
      rows.push({ process: p, from: e.from, to: e.to, fromOrg: a.id, toOrg: b.id, label: e.label, back: e.back, data });
    }
  }
  return rows;
}

// 되돌아가는 흐름과, 되돌아갈 때 다시 거치는 업무
export function loops(g, root = null) {
  const rows = [];
  for (const p of processes(g, root)) {
    const flow = flowOf(g, p, 5), next = new Map();
    for (const e of flow.edges) if (!e.back) next.set(e.from, [...(next.get(e.from) || []), e.to]);
    for (const e of flow.edges.filter((x) => x.back)) {
      // e.to에서 앞으로 가서 e.from에 닿는 길 위의 업무
      const memo = new Map();
      const hits = (x) => { if (x === e.from) return true; if (memo.has(x)) return memo.get(x); memo.set(x, false); let any = false; for (const y of next.get(x) || []) if (hits(y)) any = true; memo.set(x, any); return any; };
      hits(e.to);
      const again = [...new Set([e.to, ...[...memo].filter(([, ok]) => ok).map(([x]) => x), e.from])];
      rows.push({ process: p, from: e.from, to: e.to, label: e.label, again: flow.cells.filter((c) => again.includes(c)), orgs: [...new Set(again.map((x) => orgOf(g, x)?.node.id).filter(Boolean))] });
    }
  }
  return rows;
}

// 손으로 하는 태스크. 이어지는 것끼리 한 구간으로 묶습니다.
export function manualSpans(g, root = null) {
  const spans = [];
  for (const p of processes(g, root)) {
    const flow = flowOf(g, p, 6), manual = new Set(flow.cells.filter((c) => g.node(c).mode === '수작업'));
    const next = new Map(); for (const e of flow.edges) if (!e.back && manual.has(e.from) && manual.has(e.to)) next.set(e.from, e.to);
    const inner = new Set(next.values()), seen = new Set();
    for (const c of flow.cells) {
      if (!manual.has(c) || inner.has(c) || seen.has(c)) continue;
      const span = [];
      for (let x = c; x && !seen.has(x); x = next.get(x)) { seen.add(x); span.push(x); }
      spans.push({ process: p, units: span });
    }
    for (const c of manual) if (!seen.has(c)) { seen.add(c); spans.push({ process: p, units: [c] }); }
  }
  return spans.sort((a, b) => b.units.length - a.units.length);
}

// 문제점이 몰린 액티비티
export function issueSpots(g, root = null) {
  const m = new Map();
  for (const p of processes(g, root)) for (const { issue, unit } of issuesOf(g, p, true)) {
    const at = (atLevel(g, unit.id, 5) || unit).id;
    if (!m.has(at)) m.set(at, []);
    m.get(at).push(issue.id);
  }
  return [...m].map(([unit, issues]) => ({ unit, issues })).sort((a, b) => b.issues.length - a.issues.length || codeOf(g, a.unit).localeCompare(codeOf(g, b.unit), 'en', { numeric: true }));
}

// 시스템마다 어디에 쓰이는지
export function systemUse(g) {
  const inUse = (s) => g.from(s.id, 'USES').map((u) => u.id);
  return g.all('System').map((s) => ({ system: s.id, units: inUse(s), orgs: [...new Set(inUse(s).map((u) => orgOf(g, u)?.node.id).filter(Boolean))], data: g.from(s.id, 'STORED_IN').map((d) => d.id) }))
    .sort((a, b) => b.units.length - a.units.length || byName(g)(a.system, b.system));
}

// 고른 항목과 바로 이어진 것들(그래프 탐색 화면)
export function around(g, ids, types = ['HAS', 'NEXT', 'INPUT', 'OUTPUT', 'SHARES', 'DONE_BY', 'USES', 'STORED_IN', 'OWNED_BY']) {
  const out = new Map();
  for (const id of ids) for (const t of types) for (const e of [...g.outs(id, t), ...g.ins(id, t)]) out.set(`${t}|${e.from}|${e.to}`, e);
  return [...out.values()];
}

// ── 같은 뜻의 Cypher ───────────────────────────────────────

const q = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
// 여러 단계를 건너 가장 짧은 길을 찾는 적는 법이 DB마다 조금 다릅니다.
const shortest = (dialect, a, rel, b, max) => (dialect === 'neo4j' ? `p = shortestPath((${a})-[:${rel}*1..${max}]->(${b}))` : `p = (${a})-[:${rel}* SHORTEST 1..${max}]->(${b})`);

export const CYPHER = {
  ahead: (g, id, dialect) => reachQuery(g, id, dialect, true),
  back: (g, id, dialect) => reachQuery(g, id, dialect, false),
  path: (g, [a, b], dialect) => `MATCH ${shortest(dialect, `a:${g.node(a).t} {id: ${q(a)}}`, 'INPUT|OUTPUT', `b:${g.node(b).t} {id: ${q(b)}}`, 20)}\nRETURN length(p) AS steps, nodes(p) AS way`,
  links: () => `MATCH (p:Unit)-[:HAS*0..4]->(:Unit)-[:OUTPUT]->(d:Data)-[:INPUT]->(:Unit)<-[:HAS*0..4]-(q:Unit)
WHERE p.level = 3 AND q.level = 3 AND p.id <> q.id
RETURN DISTINCT p.id AS from_id, p.name AS from_name, d.id AS data_id, d.name AS data, q.id AS to_id, q.name AS to_name
ORDER BY from_name, to_name, data`,
  shared: () => `MATCH (p:Unit)-[:HAS*0..4]->(u:Unit)-[:INPUT|OUTPUT|SHARES]-(d:Data)
WHERE p.level = 3
RETURN d.id AS id, d.name AS data, count(DISTINCT u.id) AS units, count(DISTINCT p.id) AS processes
ORDER BY units DESC, data`,
  manual: () => `MATCH (u:Unit)
WHERE u.level = 6 AND u.mode = '수작업'
OPTIONAL MATCH (u)-[:HAS_ISSUE]->(i:Issue)
RETURN u.id AS id, u.name AS task, u.effort AS effort, count(i) AS issues
ORDER BY issues DESC, task`,
  issues: () => `MATCH (a:Unit)-[:HAS*0..2]->(:Unit)-[:HAS_ISSUE]->(i:Issue)
WHERE a.level = 5
RETURN a.id AS id, a.name AS activity, count(DISTINCT i.id) AS issues
ORDER BY issues DESC, activity`,
  systems: () => `MATCH (s:System)
OPTIONAL MATCH (u:Unit)-[:USES]->(s)
RETURN s.id AS id, s.name AS system, count(DISTINCT u.id) AS units
ORDER BY units DESC, system`,
};

function reachQuery(g, id, dialect, ahead) {
  const unit = g.is(id, 'Unit'), [a, b] = ahead ? ['s', 'x'] : ['x', 's'];
  const whole = unit && kidIds(g, id).length > 0;
  if (!whole) {
    return `MATCH ${shortest(dialect, ahead ? `s:${g.node(id).t} {id: ${q(id)}}` : 'x', 'INPUT|OUTPUT', ahead ? 'x' : `s:${g.node(id).t} {id: ${q(id)}}`, 20)}\nWHERE x.id <> s.id\nRETURN x.id AS id, x.name AS name, length(p) AS steps\nORDER BY steps, name`;
  }
  return `MATCH (:Unit {id: ${q(id)}})-[:HAS*0..6]->(m:Unit)
WITH collect(m.id) AS mine
MATCH ${shortest(dialect, a === 's' ? 's:Unit' : 'x', 'INPUT|OUTPUT', b === 's' ? 's:Unit' : 'x', 20)}
WHERE s.id IN mine AND NOT x.id IN mine
RETURN x.id AS id, x.name AS name, min(length(p)) AS steps
ORDER BY steps, name`;
}

// 직접 질의 화면의 예시
export const EXAMPLES = [
  { name: '부서마다 맡은 태스크 수', text: "MATCH (o:Org)<-[:DONE_BY]-(:Unit)-[:HAS*0..3]->(t:Unit)\nWHERE t.level = 6\nRETURN o.name AS 부서, count(DISTINCT t.id) AS 태스크\nORDER BY 태스크 DESC" },
  { name: '엑셀로 만들어 다른 업무로 넘기는 데이터', text: "MATCH (a:Unit)-[:OUTPUT]->(d:Data)-[:INPUT]->(b:Unit)\nWHERE d.kind = '엑셀'\nRETURN d.name AS 데이터, a.name AS 만드는_곳, b.name AS 쓰는_곳\nORDER BY 데이터" },
  { name: '문제점이 달린 수작업', text: "MATCH (u:Unit)-[:HAS_ISSUE]->(i:Issue)\nRETURN u.name AS 업무, u.mode AS 처리, i.kind AS 종류, i.name AS 문제점\nORDER BY 종류" },
  { name: '답변 하나에서 나온 업무', text: "MATCH (u:Unit)-[:EVIDENCE]->(a:Answer)\nRETURN a.question AS 질문, count(u) AS 업무_수, collect(u.name) AS 업무\nORDER BY 업무_수 DESC" },
  { name: '원본 위치가 없는 데이터', text: "MATCH (d:Data)\nWHERE NOT EXISTS { MATCH (d)-[:STORED_IN]->(:System) }\nRETURN d.name AS 데이터, d.kind AS 형태\nORDER BY 데이터" },
];


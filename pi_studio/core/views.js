// 그래프에서 읽어 내는 계산: 분해 번호, 담당, 하위에서 모은 Input·공유·Output, 연결 업무, 진행 상태.
// 저장하지 않고 필요할 때 계산하며, 그래프가 바뀌기 전까지는 계산 결과를 다시 씁니다.
import { LEVELS } from './schema.js';

const byOrd = (a, b) => a.ord - b.ord || (a.to < b.to ? -1 : 1);

// ── 분해 구조 ──────────────────────────────────────────────

function tree(g) {
  return g.memo('tree', () => {
    const kids = new Map(), parent = new Map(), code = new Map();
    for (const u of g.all('Unit')) {
      const list = g.outs(u.id, 'HAS').sort(byOrd).map((e) => e.to);
      kids.set(u.id, list);
      for (const c of list) parent.set(c, u.id);
    }
    const roots = g.all('Unit').filter((u) => !parent.has(u.id)).map((u) => u.id).sort();
    const number = (ids, head) => ids.forEach((id, i) => { const c = head ? `${head}.${i + 1}` : `${i + 1}`; code.set(id, c); number(kids.get(id) || [], c); });
    number(roots, '');
    return { kids, parent, roots, code };
  });
}

export const rootsOf = (g) => tree(g).roots.map((id) => g.node(id));
export const kidIds = (g, id) => tree(g).kids.get(id) || [];
export const kidsOf = (g, id) => kidIds(g, id).map((k) => g.node(k));
export const parentOf = (g, id) => g.node(tree(g).parent.get(id)) || null;
export const isLeaf = (g, id) => kidIds(g, id).length === 0;
export const codeOf = (g, id) => tree(g).code.get(id) || '';

// L1부터 바로 위까지
export function ancestorsOf(g, id) {
  const { parent } = tree(g);
  const up = [];
  for (let p = parent.get(id); p; p = parent.get(p)) up.unshift(g.node(p));
  return up;
}

export function atLevel(g, id, level) {
  let u = g.node(id);
  while (u && u.level > level) u = parentOf(g, u.id);
  return u && u.level === level ? u : null;
}
export const processOf = (g, id) => atLevel(g, id, 3);

// 자신과 모든 하위 단위(위에서 아래로, 앞에서 뒤로)
export function underIds(g, id) {
  return g.memo(`under:${id}`, () => {
    const { kids } = tree(g), out = [];
    const walk = (x) => { out.push(x); for (const c of kids.get(x) || []) walk(c); };
    if (g.is(id, 'Unit')) walk(id);
    return out;
  });
}

export const pathOf = (g, id) => [...ancestorsOf(g, id), g.node(id)].map((u) => u.name).join(' › ');

export function levelNames(g) {
  let custom = [];
  try { custom = JSON.parse(g.node('project')?.levelNames || '[]'); } catch { /* 기본 이름을 씀 */ }
  return LEVELS.map((l, i) => custom[i] || l.name);
}

// L3 업무 안에서만 쓰는 짧은 번호(예: 전체 1.2.1.3.2 → 3.2)
export function shortCode(g, id) {
  const p = processOf(g, id);
  if (!p || p.id === id) return codeOf(g, id);
  return codeOf(g, id).slice(codeOf(g, p.id).length + 1);
}

// ── 담당과 시스템 ──────────────────────────────────────────

// 주관으로 적은 곳만 담당입니다. 협조나 승인만 적혀 있으면 아직 적지 않은 것으로 보고 상위를 따릅니다.
const ownOrg = (g, id) => { const e = g.outs(id, 'DONE_BY').find((x) => (x.role || '주관') === '주관'); return e ? g.node(e.to) : null; };

// 담당 부서: 직접 적은 것 → 가까운 상위에 적은 것 → 하위에서 가장 많이 나온 것
export function orgOf(g, id) {
  return g.memo(`org:${id}`, () => {
    const own = ownOrg(g, id);
    if (own) return { node: own, via: 'own' };
    for (let p = parentOf(g, id); p; p = parentOf(g, p.id)) { const o = ownOrg(g, p.id); if (o) return { node: o, via: 'up' }; }
    const count = new Map();
    for (const u of underIds(g, id)) { const o = ownOrg(g, u); if (o) count.set(o.id, (count.get(o.id) || 0) + 1); }
    const top = [...count].sort((a, b) => b[1] - a[1])[0];
    return top ? { node: g.node(top[0]), via: 'down' } : null;
  });
}
export const dutiesOf = (g, id) => g.outs(id, 'DONE_BY').map((e) => ({ org: g.node(e.to), role: e.role || '주관' }));

export function systemsOf(g, id, deep = true) {
  const seen = new Map();
  for (const u of deep ? underIds(g, id) : [id]) for (const s of g.to(u, 'USES')) seen.set(s.id, s);
  return [...seen.values()];
}

// ── 데이터 ────────────────────────────────────────────────

export function usesOf(g, dataId) {
  return g.memo(`uses:${dataId}`, () => ({
    makers: g.ins(dataId, 'OUTPUT').map((e) => e.from),
    users: g.outs(dataId, 'INPUT').map((e) => e.to),
    sharers: g.ins(dataId, 'SHARES').map((e) => ({ unit: e.from, access: e.access || '조회' })),
  }));
}

const processIds = (g, unitIds) => new Set(unitIds.map((u) => processOf(g, u)?.id).filter(Boolean));

// 공유 데이터: 함께 쓴다고 정의했거나, 서로 다른 업무(L3) 둘 이상이 만들거나 쓰는 데이터
export function isShared(g, dataId) {
  const { makers, users, sharers } = usesOf(g, dataId);
  return sharers.length > 0 || processIds(g, [...makers, ...users]).size > 1;
}

export const itemsOf = (data) => { try { const v = JSON.parse(data.items || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

// 하위 단위에 적힌 데이터를 모아 이 단위의 Input·Output·안에서만 도는 데이터·공유 데이터를 만듭니다.
export function ioOf(g, id) {
  return g.memo(`io:${id}`, () => {
    const inside = new Set(underIds(g, id));
    const touched = new Map(); // 데이터 id → { made, used, shared }
    const at = (d) => { let v = touched.get(d); if (!v) touched.set(d, (v = { made: [], used: [], shared: [] })); return v; };
    for (const u of inside) {
      for (const e of g.outs(u, 'OUTPUT')) at(e.to).made.push(u);
      for (const e of g.ins(u, 'INPUT')) at(e.from).used.push(u);
      for (const e of g.outs(u, 'SHARES')) at(e.to).shared.push({ unit: u, access: e.access || '조회' });
    }
    const input = [], output = [], inner = [], shared = [];
    for (const [d, v] of touched) {
      const data = g.node(d), all = usesOf(g, d);
      const row = { data, made: v.made, used: v.used, access: v.shared, madeOutside: all.makers.filter((u) => !inside.has(u)), usedOutside: all.users.filter((u) => !inside.has(u)), isShared: isShared(g, d) };
      if (v.used.length && (!v.made.length || row.madeOutside.length)) input.push(row); // 밖에서 받아 안에서 고친 것도 받은 것입니다
      if (v.made.length && (row.usedOutside.length || !v.used.length || data.isFinal)) output.push(row);
      if (v.made.length && v.used.length && !row.madeOutside.length && !row.usedOutside.length && !data.isFinal) inner.push(row);
      if (v.shared.length) shared.push(row);
    }
    return { input, output, inner, shared };
  });
}

// 이 단위에서 검토할 데이터: 안에서 만들었거나, 만드는 곳이 따로 없는 것. 다른 업무가 만든 것은 그 업무에서 검토합니다.
export function dataUnder(g, id) {
  return g.memo(`data:${id}`, () => {
    const io = ioOf(g, id), rows = new Map([...io.input, ...io.output, ...io.inner, ...io.shared].map((r) => [r.data.id, r]));
    return [...rows.values()].filter((r) => r.made.length || !usesOf(g, r.data.id).makers.length).map((r) => r.data);
  });
}

// ── 연결 업무 ─────────────────────────────────────────────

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
    for (const r of io.input) for (const x of r.madeOutside) before.add(x, r.data);
    for (const r of io.output) for (const x of r.usedOutside) after.add(x, r.data);
    for (const u of inside) {
      for (const e of g.ins(u, 'NEXT')) if (!inside.has(e.from)) before.add(e.from, null, e.label);
      for (const e of g.outs(u, 'NEXT')) if (!inside.has(e.to)) after.add(e.to, null, e.label);
    }
    for (const r of io.shared) for (const s of usesOf(g, r.data.id).sharers) if (!inside.has(s.unit)) shared.add(s.unit, r.data);
    return {
      before: before.list(), after: after.list(), shared: shared.list(),
      outsideIn: io.input.filter((r) => !r.madeOutside.length).map((r) => r.data), // 분석 범위 밖에서 오거나 출처를 모르는 것
      finalOut: io.output.filter((r) => !r.usedOutside.length).map((r) => r.data), // 최종 산출물이거나 쓰는 곳을 모르는 것
    };
  });
}

// ── 검토 상태와 근거 ──────────────────────────────────────

export const commentsOf = (g, id) => g.from(id, 'ON_ITEM').filter((n) => n.t === 'Comment').sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
export const waiversOf = (g, id) => g.from(id, 'ON_ITEM').filter((n) => n.t === 'Waiver');
export const hasOpenFix = (g, id) => g.from(id, 'ON_ITEM').some((n) => n.t === 'Comment' && n.kind === 'fix' && !n.done);

// 화면에 보일 상태. 풀리지 않은 수정 요청이 있으면 저장된 상태보다 먼저입니다.
export const statusOf = (g, id) => (hasOpenFix(g, id) ? 'fix' : g.node(id)?.status || 'draft');

// 하위까지 묶어서 본 상태. 안쪽에 덜 끝난 것이 하나라도 있으면 그것을 따릅니다(수정 요청 → 초안 → 현업 확인 → 승인).
const ORDER = ['fix', 'draft', 'checked', 'approved'];
export function rollOf(g, id) {
  return g.memo(`roll:${id}`, () => ORDER[Math.min(...underIds(g, id).map((u) => ORDER.indexOf(statusOf(g, u))))] || 'draft');
}

export const interviewOf = (g, answerId) => g.from(answerId, 'ASKED')[0] || null;
export const evidenceOf = (g, id) => g.to(id, 'EVIDENCE').sort((a, b) => a.ord - b.ord);
export const issuesOf = (g, id, deep = false) => (deep ? underIds(g, id) : [id]).flatMap((u) => g.to(u, 'HAS_ISSUE').map((issue) => ({ issue, unit: g.node(u) })));

// 검토할 것인지: L4부터, 그리고 나누기 시작한 L3 자신(시작 계기, 지표처럼 업무 전체를 정의한 칸이 있습니다)
export const isReviewed = (g, u) => u.level > 3 || (u.level === 3 && kidIds(g, u.id).length > 0);

// 검토표. 맨 앞은 업무 전체와 큰 단계(L4), 그다음은 액티비티(L5)마다 한 장입니다. 더 나누지 않은 L4는 그대로 한 장입니다.
// 한 항목은 한 장에만 들어가므로, 모든 장을 확인하면 업무 전체를 확인한 것이 됩니다.
export function sheetsOf(g, l3) {
  return g.memo(`sheets:${l3}`, () => {
    const parts = kidsOf(g, l3).flatMap((s) => (kidIds(g, s.id).length ? kidsOf(g, s.id) : [s])), taken = new Set();
    const sheets = parts.map((u) => { const own = dataUnder(g, u.id).map((d) => d.id).filter((d) => !taken.has(d)); own.forEach((d) => taken.add(d)); return { unit: u.id, items: [...underIds(g, u.id), ...own] }; });
    const inside = new Set(parts.map((u) => u.id)), top = [l3, ...kidIds(g, l3).filter((x) => !inside.has(x))];
    return sheets.length ? [{ unit: l3, items: [...top, ...dataUnder(g, l3).map((d) => d.id).filter((d) => !taken.has(d))] }, ...sheets] : [];
  });
}

// 검토 대상(업무 단위 + 그 안에서 쓰는 데이터)의 상태별 개수
export function progressOf(g, id) {
  return g.memo(`progress:${id || ''}`, () => {
    const units = id ? underIds(g, id).map((u) => g.node(u)) : g.all('Unit');
    const datas = id ? dataUnder(g, id) : g.all('Data');
    const count = { draft: 0, checked: 0, approved: 0, fix: 0, inferred: 0, total: 0, units: units.length, data: datas.length };
    for (const n of [...units.filter((u) => isReviewed(g, u)), ...datas]) {
      count[statusOf(g, n.id)]++;
      count.total++;
      if (n.inferred && n.status === 'draft') count.inferred++;
    }
    return count;
  });
}

// 단계별 개수(예: L4 4개, L5 11개 …)
export function levelCounts(g, id) {
  const c = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const u of id ? underIds(g, id) : g.all('Unit').map((x) => x.id)) c[g.node(u).level]++;
  return c;
}

// ── 찾기 ─────────────────────────────────────────────────

// 띄어쓰기와 대소문자를 무시한 비교용 이름
export const norm = (s) => String(s || '').toLowerCase().replace(/[\s·ㆍ・,./()\[\]{}'"“”‘’_-]+/g, '');

export function findByName(g, type, name) {
  const key = norm(name);
  return key ? g.all(type).find((n) => norm(n.name) === key) || null : null;
}

export function search(g, text, limit = 30) {
  const key = norm(text);
  if (!key) return [];
  const hits = [];
  for (const type of ['Unit', 'Data', 'Org', 'System']) {
    for (const n of g.all(type)) {
      const at = norm(n.name).indexOf(key);
      if (at >= 0) hits.push({ node: n, score: at * 2 + n.name.length + (type === 'Unit' ? n.level : 4) });
    }
  }
  return hits.sort((a, b) => a.score - b.score).slice(0, limit).map((h) => h.node);
}

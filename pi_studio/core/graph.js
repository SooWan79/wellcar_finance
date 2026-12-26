// 메모리 안의 그래프와 변경 묶음(ops).
//
// 모든 변경은 여섯 가지 기본 동작으로만 이뤄집니다. 앞뒤 값을 함께 적어 두어
// 이력을 보여 주고, 되돌리고, 다른 화면에 그대로 흘려보낼 수 있습니다.
//   { op:'add',    t, id, v }            노드 만들기
//   { op:'set',    t, id, was, v }       노드의 일부 속성 바꾸기
//   { op:'del',    t, id, was }          노드 지우기
//   { op:'link',   t, from, to, ft, tt, v }      관계 만들기 (ft·tt는 양 끝 노드의 종류)
//   { op:'relink', t, from, to, ft, tt, was, v } 관계 속성 바꾸기
//   { op:'unlink', t, from, to, ft, tt, was }    관계 지우기

import { say } from './words.js';
import { NODES, EDGES, defaults, edgeDefaults, clean, edgePairOk } from './schema.js';

export class GraphError extends Error {
  constructor(message, code = 'bad') { super(say(message)); this.name = 'GraphError'; this.code = code; }
}

const edgeKey = (t, from, to) => `${t}|${from}|${to}`;
const same = (a, b) => a === b || (a == null && b == null);
const EMPTY = new Map();

export class Graph {
  constructor() {
    this.nodes = new Map();   // id → { id, t, ...속성 }
    this.edges = new Map();   // 'TYPE|from|to' → { t, from, to, ...속성 }
    this.outMap = new Map();  // id → TYPE → Map(to → edge)
    this.inMap = new Map();
    this.rev = 0;             // 바뀔 때마다 늘어나는 번호(계산 결과를 다시 쓸지 판단)
    this.cache = new Map();
    this.trail = null;        // draft() 안에서 바뀐 것을 차례로 적어 두는 곳
  }

  static from({ nodes = [], edges = [] } = {}) {
    const g = new Graph();
    for (const n of nodes) g.putNode(n.t, n.id, n);
    for (const e of edges) if (g.nodes.has(e.from) && g.nodes.has(e.to)) g.putEdge(e.t, e.from, e.to, e);
    return g;
  }

  toJSON() { return { nodes: [...this.nodes.values()], edges: [...this.edges.values()] }; }
  clone() { return Graph.from(this.toJSON()); }

  node(id) { return this.nodes.get(id) || null; }
  is(id, type) { return this.nodes.get(id)?.t === type; }
  edge(t, from, to) { return this.edges.get(edgeKey(t, from, to)) || null; }
  all(type) { return this.memo(`all:${type}`, () => [...this.nodes.values()].filter((n) => n.t === type)); }

  // 나가는·들어오는 관계 목록
  outs(id, t) { return [...(this.outMap.get(id)?.get(t) || EMPTY).values()]; }
  ins(id, t) { return [...(this.inMap.get(id)?.get(t) || EMPTY).values()]; }
  to(id, t) { return this.outs(id, t).map((e) => this.nodes.get(e.to)); }
  from(id, t) { return this.ins(id, t).map((e) => this.nodes.get(e.from)); }

  // 그래프가 바뀌기 전까지 계산 결과를 다시 씁니다.
  memo(key, make) {
    const hit = this.cache.get(key);
    if (hit && hit.rev === this.rev) return hit.value;
    const value = make();
    this.cache.set(key, { rev: this.rev, value });
    return value;
  }

  putNode(t, id, props) {
    const node = Object.freeze({ id, t, ...defaults(t), ...clean(props, NODES[t]) });
    this.nodes.set(id, node);
    this.rev++;
    return node;
  }

  dropNode(id) { this.nodes.delete(id); this.outMap.delete(id); this.inMap.delete(id); this.rev++; }

  putEdge(t, from, to, props) {
    const edge = Object.freeze({ t, from, to, ...edgeDefaults(t), ...clean(props || {}, EDGES[t].props) });
    this.edges.set(edgeKey(t, from, to), edge);
    slot(this.outMap, from, t).set(to, edge);
    slot(this.inMap, to, t).set(from, edge);
    this.rev++;
    return edge;
  }

  dropEdge(t, from, to) {
    this.edges.delete(edgeKey(t, from, to));
    this.outMap.get(from)?.get(t)?.delete(to);
    this.inMap.get(to)?.get(t)?.delete(from);
    this.rev++;
  }

  // 이미 검사를 마친 변경 묶음을 그대로 적용합니다(다른 화면·저장소에서 온 것).
  apply(ops) {
    for (const o of ops) {
      if (o.op === 'add') this.putNode(o.t, o.id, o.v);
      else if (o.op === 'set') this.putNode(o.t, o.id, { ...this.nodes.get(o.id), ...o.v });
      else if (o.op === 'del') this.dropNode(o.id);
      else if (o.op === 'link' || o.op === 'relink') this.putEdge(o.t, o.from, o.to, { ...this.edge(o.t, o.from, o.to), ...o.v });
      else if (o.op === 'unlink') this.dropEdge(o.t, o.from, o.to);
      this.trail?.push(o);
    }
    return this;
  }

  // 바꿔 보고, 원래대로 돌려놓고, 그 결과만 돌려줍니다. 중간에 오류가 나도 그래프는 그대로입니다.
  draft(make) {
    const trail = (this.trail = []);
    try { return make(this); } finally { this.trail = null; this.apply(invert(trail)); }
  }
}

function slot(map, id, t) {
  let byType = map.get(id);
  if (!byType) map.set(id, (byType = new Map()));
  let bucket = byType.get(t);
  if (!bucket) byType.set(t, (bucket = new Map()));
  return bucket;
}

let seq = 0;
// 시간순으로 커지는 짧은 id. 같은 순간에 여러 개를 만들어도 겹치지 않습니다.
export const newId = (prefix) => `${prefix}_${Date.now().toString(36)}${(seq = (seq + 1) % 46656).toString(36).padStart(3, '0')}${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`;
const PREFIX = { Unit: 'u', Data: 'd', Org: 'o', System: 's', Issue: 'i', Interview: 'v', Answer: 'a', Comment: 'c', Waiver: 'w', Meta: 'm' };

// 변경을 하나씩 쌓으면서 그래프에 바로 반영합니다. 중간에 실패하면 rollback()으로 처음 상태가 됩니다.
export class Tx {
  constructor(graph) { this.g = graph; this.ops = []; }

  push(op) { this.g.apply([op]); this.ops.push(op); return op; }

  add(t, props = {}, id = newId(PREFIX[t] || 'n')) {
    if (!NODES[t]) throw new GraphError(`알 수 없는 종류입니다: ${t}`);
    if (this.g.node(id)) throw new GraphError('이미 있는 항목입니다.', 'exists');
    this.push({ op: 'add', t, id, v: { ...defaults(t), ...clean(props, NODES[t]) } });
    return id;
  }

  // 실제로 달라진 속성만 기록합니다. 달라진 것이 없으면 false.
  set(id, props) {
    const node = this.need(id);
    const next = clean(props, NODES[node.t]);
    const was = {}, v = {};
    for (const k of Object.keys(next)) if (!same(node[k], next[k])) { was[k] = node[k]; v[k] = next[k]; }
    if (!Object.keys(v).length) return false;
    this.push({ op: 'set', t: node.t, id, was, v });
    return true;
  }

  // 붙어 있던 관계를 먼저 떼고 지웁니다.
  del(id) {
    const node = this.need(id);
    for (const t of Object.keys(EDGES)) {
      for (const e of this.g.outs(id, t)) this.unlink(t, e.from, e.to);
      for (const e of this.g.ins(id, t)) this.unlink(t, e.from, e.to);
    }
    const { id: _id, t, ...was } = node;
    this.push({ op: 'del', t, id, was });
  }

  link(t, from, to, props = {}) {
    const a = this.need(from), b = this.need(to);
    if (!edgePairOk(t, a.t, b.t)) throw new GraphError(`${a.t}에서 ${b.t}로 ${t} 관계를 만들 수 없습니다.`);
    const v = clean(props, EDGES[t].props);
    const old = this.g.edge(t, from, to);
    const ends = { ft: a.t, tt: b.t };
    if (!old) { this.push({ op: 'link', t, from, to, ...ends, v: { ...edgeDefaults(t), ...v } }); return true; }
    const was = {}, diff = {};
    for (const k of Object.keys(v)) if (!same(old[k], v[k])) { was[k] = old[k]; diff[k] = v[k]; }
    if (!Object.keys(diff).length) return false;
    this.push({ op: 'relink', t, from, to, ...ends, was, v: diff });
    return true;
  }

  unlink(t, from, to) {
    const old = this.g.edge(t, from, to);
    if (!old) return false;
    const { t: _t, from: _f, to: _to, ...was } = old;
    this.push({ op: 'unlink', t, from, to, ft: this.need(from).t, tt: this.need(to).t, was });
    return true;
  }

  need(id) {
    const node = this.g.node(id);
    if (!node) throw new GraphError('항목을 찾을 수 없습니다. 다른 사람이 지웠을 수 있습니다.', 'gone');
    return node;
  }

  rollback() { this.g.apply(invert(this.ops)); this.ops = []; }
}

// 변경 묶음을 거꾸로 뒤집은 묶음
export function invert(ops) {
  const back = [];
  for (let i = ops.length - 1; i >= 0; i--) {
    const o = ops[i];
    if (o.op === 'add') back.push({ op: 'del', t: o.t, id: o.id, was: o.v });
    else if (o.op === 'del') back.push({ op: 'add', t: o.t, id: o.id, v: o.was });
    else if (o.op === 'set') back.push({ op: 'set', t: o.t, id: o.id, was: o.v, v: o.was });
    else {
      const ends = { t: o.t, from: o.from, to: o.to, ft: o.ft, tt: o.tt };
      if (o.op === 'link') back.push({ op: 'unlink', ...ends, was: o.v });
      else if (o.op === 'unlink') back.push({ op: 'link', ...ends, v: o.was });
      else if (o.op === 'relink') back.push({ op: 'relink', ...ends, was: o.v, v: o.was });
    }
  }
  return back;
}

const holds = (current, expected) => Object.entries(expected).every(([k, v]) => same(current[k], v) || (current[k] ?? '') === (v ?? ''));

// 이 묶음을 되돌려도 되는지 봅니다. 그 뒤에 같은 곳을 또 고쳤으면 까닭을 돌려주고, 문제없으면 ''.
export function undoBlocker(graph, ops) {
  const g = graph.clone();
  for (const o of invert(ops)) {
    if (o.op === 'del') {
      const n = g.node(o.id);
      if (!n) return '그 뒤에 지워진 항목이 있습니다.';
      if (!holds(n, o.was)) return `‘${n.name || n.title || n.id}’을(를) 그 뒤에 또 고쳤습니다.`;
      if (Object.keys(EDGES).some((t) => g.outs(o.id, t).length || g.ins(o.id, t).length)) {
        return `‘${n.name || n.title || n.id}’에 그 뒤로 이어 붙인 것이 있습니다.`;
      }
    } else if (o.op === 'add') {
      if (g.node(o.id)) return '이미 되돌린 변경입니다.';
    } else if (o.op === 'set') {
      const n = g.node(o.id);
      if (!n) return '그 뒤에 지워진 항목이 있습니다.';
      if (!holds(n, o.was)) return `‘${n.name || n.title || n.id}’을(를) 그 뒤에 또 고쳤습니다.`;
    } else if (o.op === 'link') {
      if (!g.node(o.from) || !g.node(o.to)) return '그 뒤에 지워진 항목이 있습니다.';
      if (g.edge(o.t, o.from, o.to)) return '그 뒤에 같은 연결을 다시 만들었습니다.';
    } else {
      const e = g.edge(o.t, o.from, o.to);
      if (!e) return '그 뒤에 끊어진 연결이 있습니다.';
      if (!holds(e, o.was)) return '그 뒤에 바뀐 연결이 있습니다.';
    }
    g.apply([o]);
  }
  return '';
}

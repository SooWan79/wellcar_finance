// 변경 묶음 하나하나를 Cypher 문장으로 바꿉니다. Ladybug와 Neo4j가 함께 씁니다.
// scope가 있으면(Neo4j처럼 한 DB에 여러 프로젝트를 넣을 때) 모든 노드에 pid를 붙여 프로젝트를 나눕니다.
import { NODES, EDGES, defaults, edgeDefaults } from './schema.js';

const setList = (alias, props) => Object.keys(props).map((k) => `${alias}.${k} = $${k}`).join(', ');
const mapList = (props) => Object.keys(props).map((k) => `${k}: $${k}`).join(', ');

export const CHANGE_PROPS = { seq: 'INT64', at: 'STRING', author: 'STRING', role: 'STRING', label: 'STRING', ops: 'STRING', undoOf: 'INT64' };

export function statementFor(op, scope = false) {
  const pid = scope ? 'pid: $pid, ' : '';
  if (op.op === 'add') {
    const v = { ...defaults(op.t), ...op.v };
    return { text: `CREATE (:${op.t} {${pid}id: $id, ${mapList(v)}})`, params: { id: op.id, ...v } };
  }
  if (op.op === 'set') return { text: `MATCH (n:${op.t} {${pid}id: $id}) SET ${setList('n', op.v)}`, params: { id: op.id, ...op.v } };
  if (op.op === 'del') return { text: `MATCH (n:${op.t} {${pid}id: $id}) DELETE n`, params: { id: op.id } };

  const ends = `(a:${op.ft} {${pid}id: $from_id}), (b:${op.tt} {${pid}id: $to_id})`;
  const params = { from_id: op.from, to_id: op.to };
  if (op.op === 'link') {
    const v = { ...edgeDefaults(op.t), ...op.v };
    const body = Object.keys(v).length ? ` {${mapList(v)}}` : '';
    return { text: `MATCH ${ends} CREATE (a)-[:${op.t}${body}]->(b)`, params: { ...params, ...v } };
  }
  const rel = `(a:${op.ft} {${pid}id: $from_id})-[r:${op.t}]->(b:${op.tt} {${pid}id: $to_id})`;
  if (op.op === 'relink') return { text: `MATCH ${rel} SET ${setList('r', op.v)}`, params: { ...params, ...op.v } };
  return { text: `MATCH ${rel} DELETE r`, params };
}

// 같은 노드·관계를 여러 번 건드린 묶음은 마지막 모습만 남겨 문장 수를 줄입니다.
export function squash(ops) {
  const out = [];
  const seat = new Map(); // 대상 → out에서의 자리
  for (const o of ops) {
    const key = o.id ? `n|${o.id}` : `e|${o.t}|${o.from}|${o.to}`;
    const at = seat.get(key);
    const prev = at == null ? null : out[at];
    if (prev && (o.op === 'set' || o.op === 'relink') && prev.op !== 'del' && prev.op !== 'unlink') {
      out[at] = { ...prev, v: { ...prev.v, ...o.v } };
      continue;
    }
    seat.set(key, out.length);
    out.push(o);
  }
  return out;
}

export const nodeQuery = (t, scope = false) =>
  `MATCH (n:${t}${scope ? ' {pid: $pid}' : ''}) RETURN n.id AS id, ${Object.keys(NODES[t]).map((k) => `n.${k} AS ${k}`).join(', ')}`;

export const edgeQueries = (scope = false) => Object.entries(EDGES).flatMap(([t, { pairs, props }]) => pairs.map(([ft, tt]) => {
  const cols = Object.keys(props).map((k) => `, r.${k} AS ${k}`).join('');
  return { t, text: `MATCH (a:${ft}${scope ? ' {pid: $pid}' : ''})-[r:${t}]->(b:${tt}) RETURN a.id AS from_id, b.id AS to_id${cols}` };
}));

// ── 직접 쓰는 질의 ─────────────────────────────────────────

// 그래프를 바꾸거나 서버의 파일·확장 기능에 닿는 말은 막습니다. 문자열·주석 안의 글자는 보지 않습니다.
const BLOCKED = /\b(CREATE|MERGE|SET|DELETE|DETACH|REMOVE|DROP|ALTER|COPY|LOAD|ATTACH|USE|INSTALL|UNINSTALL|UPDATE|IMPORT|EXPORT|BEGIN|COMMIT|ROLLBACK|CHECKPOINT|FOREACH|CALL|PROFILE|EXPLAIN|MACRO|EXTENSION)\b/i;
const START = /^\s*(MATCH|OPTIONAL\s+MATCH|WITH|UNWIND|RETURN)\b/i;

export function readOnlyProblem(query) {
  const bare = String(query || '')
    .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`/g, "''")
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .trim()
    .replace(/;\s*$/, '');
  if (!bare) return '질의를 입력하세요.';
  if (bare.length > 5000) return '질의가 너무 깁니다.';
  if (bare.includes(';')) return '질의는 한 번에 하나만 실행할 수 있습니다.';
  if (!START.test(bare)) return 'MATCH, WITH, UNWIND, RETURN으로 시작하는 읽기 질의만 실행할 수 있습니다.';
  const hit = bare.match(BLOCKED);
  if (hit) return `${hit[1].toUpperCase()}은(는) 쓸 수 없습니다. 여기서는 읽기만 할 수 있습니다.`;
  return '';
}

// 결과 값을 화면에 보낼 수 있는 모양으로 바꿉니다(노드·관계는 핵심만).
export function plain(value, depth = 0) {
  if (value == null) return null;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value !== 'object') return value;
  if (value instanceof Number) return Number(value); // 브라우저용 엔진은 숫자를 객체로 감싸 줍니다
  if (depth > 6) return '…';
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => plain(v, depth + 1));
  if (value instanceof Date) return value.toISOString();
  if (value._nodes && value._rels) return { path: value._nodes.map((n) => plain(n, depth + 1)) };
  const out = {};
  for (const [k, v] of Object.entries(value)) if (!/^_(id|src|dst|LENGTH)$/.test(k) && v != null && v !== '') out[k] = plain(v, depth + 1);
  return out;
}

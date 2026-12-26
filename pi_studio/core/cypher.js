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

// 문자열, 따옴표 이름, 주석을 앞에서부터 한 번에 읽습니다. 따로따로 지우면 주석 속 따옴표나 문자열 속 //로 검사를 피할 수 있습니다.
// 끝에 홀로 남은 따옴표나 /*는 닫히지 않은 것입니다.
const TOKEN = /'(?:[^'\\]|\\[\s\S])*'|"(?:[^"\\]|\\[\s\S])*"|`[^`]*`|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|['"`]|\/\*/g;
const isComment = (t) => t.startsWith('//') || (t.startsWith('/*') && t.length > 2);

// 그래프를 바꾸거나 서버의 파일·확장 기능에 닿는 말은 막습니다. 엔진은 1LOAD를 1과 LOAD로 나눠 읽으므로 앞에 숫자가 붙은 것도 찾습니다.
const WORDS = 'CREATE|MERGE|SET|DELETE|DETACH|REMOVE|DROP|ALTER|COPY|LOAD|ATTACH|USE|INSTALL|UNINSTALL|UPDATE|IMPORT|EXPORT|BEGIN|COMMIT|ROLLBACK|CHECKPOINT|FOREACH|CALL|PROFILE|EXPLAIN|MACRO|EXTENSION';
const BLOCKED = new RegExp(`(?<![\\p{L}_$][\\p{L}\\p{N}_$]*)(${WORDS})(?![\\p{L}\\p{N}_$])`, 'iu');
const START = /^(MATCH|OPTIONAL\s+MATCH|WITH|UNWIND|RETURN)\b/i;
const STUCK = /(?<![\p{L}\p{N}_$.])(?!\d+(?:\.\d+)?e-?\d+(?![\p{L}\p{N}_]))\d[\d.]*[\p{L}_]/iu; // 숫자 뒤에 바로 붙은 글자(1e5는 숫자)

// 실행해도 되는 질의인지 보고, 실제로 실행할 글(주석을 뺀 것)을 함께 돌려줍니다. 검사한 글과 실행하는 글이 늘 같아야 합니다.
export function readQuery(query) {
  const raw = String(query ?? '');
  const no = (problem) => ({ problem, text: '' });
  if (raw.length > 10000) return no('질의가 너무 깁니다.');
  if (/\\u/i.test(raw)) return no('\\u로 바꿔 적은 글자는 쓸 수 없습니다. 글자를 그대로 적으세요.');
  const text = raw.replace(TOKEN, (t) => (isComment(t) ? ' ' : t)).trim().replace(/;\s*$/, '').trim();
  const bare = text.replace(TOKEN, (t) => (t.length < 2 || t === '/*' ? '\u0000' : t[0] === '`' ? '``' : "''"));
  if (!bare) return no('질의를 입력하세요.');
  if (bare.includes('\u0000')) return no('따옴표나 주석이 닫히지 않았습니다.');
  if (bare.includes(';')) return no('질의는 한 번에 하나만 실행할 수 있습니다.');
  if (!START.test(bare)) return no('MATCH, WITH, UNWIND, RETURN으로 시작하는 읽기 질의만 실행할 수 있습니다.');
  const hit = bare.match(BLOCKED);
  if (hit) return no(`${hit[1].toUpperCase()}은(는) 쓸 수 없습니다. 여기서는 읽기만 할 수 있습니다.`);
  if (STUCK.test(bare)) return no('숫자 뒤에 글자가 바로 붙어 있습니다. 띄어 적으세요.');
  return { problem: '', text };
}
export const readOnlyProblem = (query) => readQuery(query).problem;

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

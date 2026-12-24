// 사용자나 AI가 쓴 SQL을 실행하기 전에 거치는 문.
// 1) 조회 문장 하나만 통과시키고 2) 사전에 있는 표만 허용하고 3) 볼 수 있는 법인만 보이도록 같은 이름의 CTE로 표를 덮는다.
import { TABLE, VISIBLE_TABLES, hasEntity } from '../dict/tables.ts';
import type { TableDef } from '../dict/tables.ts';

export class GuardError extends Error {
  constructor(message: string) { super(message); this.name = 'GuardError'; }
}

export type TokenKind = 'word' | 'quoted' | 'string' | 'number' | 'punct' | 'param';
export interface Token { kind: TokenKind; /** 따옴표를 벗긴 값 */ text: string; start: number; end: number }

/** SQL을 낱말로 나눈다. 주석은 버린다 */
export function tokenize(sql: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const n = sql.length;
  const quoted = (open: number, close: string, kind: TokenKind): void => {
    let j = open + 1;
    let v = '';
    for (;;) {
      if (j >= n) throw new GuardError('따옴표나 괄호가 닫히지 않았습니다.');
      if (sql[j] === close) {
        if (close !== ']' && sql[j + 1] === close) { v += close; j += 2; continue; }
        break;
      }
      v += sql[j];
      j += 1;
    }
    out.push({ kind, text: v, start: open, end: j + 1 });
    i = j + 1;
  };
  while (i < n) {
    const ch = sql[i];
    if (/\s/.test(ch) || ch === '\ufeff') { i += 1; continue; }
    if (ch === '\0') throw new GuardError('쓸 수 없는 글자가 있습니다.');
    if (ch === '-' && sql[i + 1] === '-') { const e = sql.indexOf('\n', i); i = e < 0 ? n : e + 1; continue; }
    if (ch === '/' && sql[i + 1] === '*') { const e = sql.indexOf('*/', i + 2); if (e < 0) throw new GuardError('주석이 닫히지 않았습니다.'); i = e + 2; continue; }
    if (ch === "'") { quoted(i, "'", 'string'); continue; }
    if (ch === '"') { quoted(i, '"', 'quoted'); continue; }
    if (ch === '`') { quoted(i, '`', 'quoted'); continue; }
    if (ch === '[') { quoted(i, ']', 'quoted'); continue; }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(sql[i + 1] ?? ''))) {
      const m = /^(0[xX][0-9a-fA-F]+|(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?)/.exec(sql.slice(i, i + 64)) as RegExpExecArray;
      out.push({ kind: 'number', text: m[0], start: i, end: i + m[0].length });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_\u0080-\uffff]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$\u0080-\uffff]/.test(sql[j])) j += 1;
      out.push({ kind: 'word', text: sql.slice(i, j), start: i, end: j });
      i = j;
      continue;
    }
    if (ch === '?' || ch === ':' || ch === '@' || ch === '$' || ch === '#') { out.push({ kind: 'param', text: ch, start: i, end: i + 1 }); i += 1; continue; }
    out.push({ kind: 'punct', text: ch, start: i, end: i + 1 });
    i += 1;
  }
  return out;
}

const FORBIDDEN = new Set(['INSERT', 'UPDATE', 'DELETE', 'DROP', 'ALTER', 'CREATE', 'ATTACH', 'DETACH', 'PRAGMA', 'VACUUM', 'REINDEX', 'ANALYZE', 'BEGIN', 'COMMIT', 'ROLLBACK', 'SAVEPOINT', 'RELEASE', 'EXPLAIN', 'TRIGGER', 'INDEXED']);

/** 부를 수 있는 함수. 목록에 없으면 막는다 */
const FUNCTIONS = new Set(`abs avg char coalesce concat concat_ws count cume_dist date datetime days_between dense_rank digits first_value format glob group_concat
hex ifnull iif instr json json_array json_array_length json_each json_extract json_group_array json_group_object json_object json_type json_valid julianday lag last_value lead length like ln_ lower ltrim
max min nth_value ntile norm_name nullif octet_length percent_rank printf quote rank replace round row_number rtrim sign sqrt_ strftime string_agg substr substring sum time timediff total trim
typeof unicode unixepoch upper ceil ceiling floor ln log log10 log2 exp pow power sqrt mod trunc median percentile`.split(/\s+/));
/** 뒤에 괄호가 와도 함수가 아닌 말 */
const PAREN_WORDS = new Set(['SELECT', 'FROM', 'IN', 'AS', 'OVER', 'EXISTS', 'AND', 'OR', 'NOT', 'ON', 'USING', 'FILTER', 'WHEN', 'THEN', 'ELSE', 'CASE', 'WHERE', 'HAVING', 'BY', 'JOIN', 'UNION', 'ALL', 'EXCEPT', 'INTERSECT', 'VALUES', 'LIMIT', 'OFFSET', 'BETWEEN', 'LIKE', 'GLOB', 'IS', 'DISTINCT', 'CAST', 'MATERIALIZED', 'ESCAPE', 'RETURNING', 'WINDOW', 'PARTITION', 'ROWS', 'RANGE', 'END', 'ASC', 'DESC', 'NULL', 'COLLATE', 'LEFT', 'INNER', 'CROSS', 'RIGHT', 'FULL', 'OUTER', 'NATURAL', 'WITH', 'RECURSIVE', 'ORDER', 'GROUP', 'RAISE', 'MATCH', 'REGEXP']);

const HIDDEN = /^(_truth|mart_meta|run_scope|run_months|sqlite_.*|pragma_.*|dbstat|sys|temp_.*master)$/i;
const visible = new Map(VISIBLE_TABLES.map((t) => [t.name.toLowerCase(), t]));

export interface Guarded {
  /** 실제로 실행할 문장(법인 조건 CTE 포함) */
  sql: string;
  /** 사용자가 읽을 원래 문장(끝의 세미콜론과 앞뒤 공백 제거) */
  display: string;
  tables: string[];
}

function shadow(t: TableDef, codes: string[], pii: boolean): string {
  const cols = t.columns.map((c) => (c.pii && !pii ? `mask_pii(${c.name}) AS ${c.name}` : c.name)).join(', ');
  const list = codes.map((c) => `'${c.replace(/'/g, "''")}'`).join(', ');
  const where = hasEntity(t) ? ` WHERE entity_code IN (${list || 'NULL'})` : '';
  return `${t.name} AS NOT MATERIALIZED (SELECT ${cols} FROM main.${t.name}${where})`;
}

export function guardSql(input: string, opts: { codes: string[]; pii: boolean }): Guarded {
  if (input.length > 20_000) throw new GuardError('SQL이 너무 깁니다. 2만 자 안으로 줄여 주세요.');
  const all = tokenize(input);
  // 끝의 세미콜론은 떼고, 중간에 있으면 문장이 둘 이상이다
  while (all.length && all[all.length - 1].text === ';' && all[all.length - 1].kind === 'punct') all.pop();
  if (!all.length) throw new GuardError('실행할 SQL이 없습니다.');
  if (all.some((t) => t.kind === 'punct' && t.text === ';')) throw new GuardError('한 번에 조회 문장 하나만 실행할 수 있습니다.');
  const first = all[0];
  const head = first.kind === 'word' ? first.text.toUpperCase() : '';
  if (head !== 'SELECT' && head !== 'WITH') throw new GuardError('SELECT로 시작하는 조회 문장만 실행할 수 있습니다.');

  const tables = new Set<string>();
  const cteNames = new Set<string>();
  all.forEach((t, i) => {
    const next = all[i + 1];
    const prev = all[i - 1];
    if (t.kind === 'param') throw new GuardError('매개변수(?, :이름)는 쓸 수 없습니다. 값을 직접 적어 주세요.');
    if (t.kind === 'number' || t.kind === 'punct') return;
    const low = t.text.toLowerCase();
    // 문자열도 자리에 따라 표 이름으로 읽히므로 함께 본다
    if (HIDDEN.test(low)) throw new GuardError(`${t.text}은(는) 조회할 수 없는 표입니다.`);
    const afterDot = prev?.kind === 'punct' && prev.text === '.';
    if (next?.kind === 'punct' && next.text === '.' && !afterDot && (low === 'main' || low === 'temp')) throw new GuardError('표 이름 앞에 main이나 temp를 붙일 수 없습니다.');
    if (t.kind === 'word') {
      const up = t.text.toUpperCase();
      if (FORBIDDEN.has(up) && !afterDot) throw new GuardError(`${up} 문장은 쓸 수 없습니다. 조회만 할 수 있습니다.`);
    }
    // 이름 AS ( … ) 또는 이름(열…) AS ( … ) 는 WITH로 만든 이름
    if (t.kind !== 'string' && isCteName(all, i)) { cteNames.add(low); return; }
    if (t.kind !== 'string' && next?.kind === 'punct' && next.text === '(' && !(t.kind === 'word' && PAREN_WORDS.has(t.text.toUpperCase())) && !FUNCTIONS.has(low)) {
      throw new GuardError(`${t.text} 함수는 쓸 수 없습니다.`);
    }
    if (visible.has(low) && !afterDot) tables.add(low);
  });
  for (const name of cteNames) if (TABLE[name] || visible.has(name)) throw new GuardError(`WITH로 만든 이름 ${name}이 원래 표 이름과 같습니다. 다른 이름을 써 주세요.`);

  const display = input.slice(all[0].start, all[all.length - 1].end);
  const used = [...tables].map((n) => visible.get(n) as TableDef);
  const ctes = used.map((t) => shadow(t, opts.codes, opts.pii));
  if (!ctes.length) return { sql: display, display, tables: [] };
  let sql: string;
  if (head === 'WITH') {
    const rec = all[1]?.kind === 'word' && all[1].text.toUpperCase() === 'RECURSIVE';
    const body = input.slice(all[rec ? 2 : 1].start, all[all.length - 1].end);
    sql = `WITH ${rec ? 'RECURSIVE ' : ''}${ctes.join(',\n')},\n${body}`;
  } else sql = `WITH ${ctes.join(',\n')}\n${display}`;
  return { sql, display, tables: used.map((t) => t.name) };
}

/** i번째 낱말이 WITH 목록의 이름 자리인지. 앞이 WITH/RECURSIVE/쉼표이고 뒤가 AS ( 또는 (열 목록) AS ( 이다 */
function isCteName(all: Token[], i: number): boolean {
  const prev = all[i - 1];
  if (!prev) return false;
  const p = prev.text.toUpperCase();
  if (!(prev.kind === 'word' && (p === 'WITH' || p === 'RECURSIVE')) && !(prev.kind === 'punct' && prev.text === ',')) return false;
  let j = i + 1;
  if (all[j]?.kind === 'punct' && all[j].text === '(') {
    let d = 0;
    for (; j < all.length; j += 1) {
      if (all[j].kind !== 'punct') continue;
      if (all[j].text === '(') d += 1;
      if (all[j].text === ')') { d -= 1; if (!d) { j += 1; break; } }
    }
  }
  if (!(all[j]?.kind === 'word' && all[j].text.toUpperCase() === 'AS')) return false;
  j += 1;
  if (all[j]?.kind === 'word' && all[j].text.toUpperCase() === 'NOT') j += 1;
  if (all[j]?.kind === 'word' && all[j].text.toUpperCase() === 'MATERIALIZED') j += 1;
  if (!(all[j]?.kind === 'punct' && all[j].text === '(')) return false;
  const inner = all[j + 1];
  return inner?.kind === 'word' && ['SELECT', 'WITH', 'VALUES'].includes(inner.text.toUpperCase());
}

// 내장 그래프DB(Ladybug)에 담긴 프로젝트 하나. 엔진은 밖에서 받습니다: 서버는 Node용(파일), 데모는 브라우저용(메모리).
import { NODES, EDGES } from './schema.js';
import { statementFor, squash, nodeQuery, edgeQueries, readOnlyProblem, plain, CHANGE_PROPS } from './cypher.js';

export class LadybugProject {
  constructor(lb, db) {
    this.db = db;
    this.conn = new lb.Connection(db);   // 쓰기와 불러오기
    this.reader = new lb.Connection(db); // 화면에서 직접 쓴 질의(읽기 전용)
    this.prepared = new Map();
  }

  async run(text, params, conn = this.conn) {
    let result;
    if (params && Object.keys(params).length) {
      const key = conn === this.conn ? text : null;
      let ps = key && this.prepared.get(key);
      if (!ps) {
        ps = await conn.prepare(text);
        if (!ps.isSuccess()) throw new Error(await ps.getErrorMessage());
        if (key) { if (this.prepared.size > 300) this.prepared.clear(); this.prepared.set(key, ps); }
      }
      result = await conn.execute(ps, params);
    } else result = await conn.query(text);
    const last = Array.isArray(result) ? result[result.length - 1] : result;
    try { return await (last.getAll ? last.getAll() : last.getAllObjects()); } finally { for (const r of [].concat(result)) await r.close(); }
  }

  // 표를 만들고, 나중 버전에서 늘어난 열은 뒤에 붙입니다(기존 자료는 그대로).
  async init() {
    const have = new Set((await this.run('CALL show_tables() RETURN name')).map((r) => r.name));
    const create = async (name, props) => {
      if (!have.has(name)) {
        await this.run(`CREATE NODE TABLE ${name}(id STRING, ${Object.entries(props).map(([k, t]) => `${k} ${t}`).join(', ')}, PRIMARY KEY(id))`);
        return;
      }
      const cols = new Set((await this.run(`CALL table_info('${name}') RETURN name`)).map((r) => r.name));
      for (const [k, t] of Object.entries(props)) if (!cols.has(k)) await this.run(`ALTER TABLE ${name} ADD ${k} ${t}`);
    };
    for (const [t, props] of Object.entries(NODES)) await create(t, props);
    await create('Change', CHANGE_PROPS);
    for (const [t, { pairs, props }] of Object.entries(EDGES)) {
      if (have.has(t)) continue;
      const cols = Object.entries(props).map(([k, type]) => `, ${k} ${type}`).join('');
      await this.run(`CREATE REL TABLE ${t}(${pairs.map(([a, b]) => `FROM ${a} TO ${b}`).join(', ')}${cols})`);
    }
  }

  async load() {
    const nodes = [], edges = [];
    for (const t of Object.keys(NODES)) for (const r of await this.run(nodeQuery(t))) nodes.push({ t, ...r });
    for (const { t, text } of edgeQueries()) {
      for (const { from_id: from, to_id: to, ...props } of await this.run(text)) edges.push({ t, from, to, ...props });
    }
    const [last] = await this.run('MATCH (c:Change) RETURN max(c.seq) AS seq');
    return { nodes, edges, seq: Number(last?.seq ?? 0) };
  }

  // 변경 묶음과 이력을 한 거래로 저장합니다. 중간에 실패하면 아무것도 남지 않습니다.
  async apply(ops, change) {
    await this.run('BEGIN TRANSACTION');
    try {
      for (const o of squash(ops)) { const { text, params } = statementFor(o); await this.run(text, params); }
      if (change) {
        const rec = changeRecord(change, ops);
        await this.run(`CREATE (:Change {id: $id, ${Object.keys(CHANGE_PROPS).map((k) => `${k}: $${k}`).join(', ')}})`, { id: `ch${rec.seq}`, ...rec });
      }
      await this.run('COMMIT');
    } catch (e) {
      try { await this.run('ROLLBACK'); } catch { /* 이미 끝난 거래 */ }
      throw e;
    }
  }

  async changes({ limit = 50, before = Number.MAX_SAFE_INTEGER } = {}) {
    const rows = await this.run(`MATCH (c:Change) WHERE c.seq < $before RETURN ${Object.keys(CHANGE_PROPS).map((k) => `c.${k} AS ${k}`).join(', ')} ORDER BY seq DESC LIMIT ${Math.trunc(limit)}`, { before });
    return rows.map(readChange);
  }

  async cypher(query, { limit = 500 } = {}) {
    const problem = readOnlyProblem(query);
    if (problem) throw new Error(problem);
    const conn = this.reader;
    await conn.setQueryTimeout(8000);
    await conn.query('BEGIN TRANSACTION READ ONLY');
    try {
      const result = await conn.query(String(query));
      const last = Array.isArray(result) ? result[result.length - 1] : result;
      const columns = await last.getColumnNames();
      const rows = [];
      while (rows.length < limit && last.hasNext()) { const r = await last.getNext(); rows.push(columns.map((c, i) => plain(Array.isArray(r) ? r[i] : r[c]))); }
      const more = last.hasNext();
      await last.close();
      return { columns, rows, more };
    } finally {
      try { await conn.query('ROLLBACK'); } catch { /* 시간 초과로 이미 끝남 */ }
    }
  }

  async close() { await this.reader.close(); await this.conn.close(); await this.db.close(); }
}

export const changeRecord = (c, ops) => ({
  seq: c.seq, at: c.at, author: c.author || '', role: c.role || '', label: c.label || '', ops: JSON.stringify(ops), undoOf: c.undoOf || 0,
});
export const readChange = (r) => ({ ...r, seq: Number(r.seq), undoOf: Number(r.undoOf || 0), ops: JSON.parse(r.ops || '[]') });

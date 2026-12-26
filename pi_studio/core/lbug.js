// 내장 그래프DB(Ladybug)에 담긴 프로젝트 하나. 엔진은 밖에서 받습니다: 서버는 Node용(파일), 데모는 브라우저용(메모리).
import { NODES, EDGES } from './schema.js';
import { statementFor, squash, nodeQuery, edgeQueries, readQuery, plain, CHANGE_PROPS } from './cypher.js';

export class LadybugProject {
  constructor(lb, db) {
    this.db = db;
    this.connect = () => new lb.Connection(db);
    this.conn = this.connect(); // 쓰기와 불러오기. 화면에서 직접 쓴 질의는 그때마다 따로 이어서 읽기만 합니다
    this.prepared = new Map();
  }

  async run(text, params) {
    let result;
    if (params && Object.keys(params).length) {
      let ps = this.prepared.get(text);
      if (!ps) {
        ps = await this.conn.prepare(text);
        if (!ps.isSuccess()) throw new Error(await ps.getErrorMessage());
        if (this.prepared.size > 300) this.prepared.clear();
        this.prepared.set(text, ps);
      }
      result = await this.conn.execute(ps, params);
    } else result = await this.conn.query(text);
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

  async cypher(query, options) {
    const { problem, text } = readQuery(query);
    if (problem) throw new Error(problem);
    return this.read(text, options);
  }

  // 검사를 마친 질의를 실행합니다. 준비(prepare)는 한 문장만 받아 주고, 읽기 거래는 쓰기를 막으므로 검사에 틈이 있어도 자료는 바뀌지 않습니다.
  // 준비한 문장이 쥔 메모리는 연결을 닫아야 풀리므로 질의마다 새로 잇습니다. 결과를 하나라도 닫지 않으면(거래 시작 신호의 결과까지) 연결을 닫아도 남습니다.
  async read(text, { limit = 500 } = {}) {
    const conn = this.connect();
    try {
      await conn.setQueryTimeout(8000);
      const ps = await conn.prepare(text);
      if (!ps.isSuccess()) throw new Error(await ps.getErrorMessage());
      await (await conn.query('BEGIN TRANSACTION READ ONLY')).close();
      const result = [].concat(await conn.execute(ps, {})), last = result.at(-1);
      try {
        const columns = await last.getColumnNames(), rows = [];
        while (rows.length < limit && last.hasNext()) { const r = await last.getNext(); rows.push(columns.map((c, i) => plain(Array.isArray(r) ? r[i] : r[c]))); }
        return { columns, rows, more: last.hasNext() };
      } finally { for (const r of result) await r.close(); }
    } finally { await conn.close(); }
  }

  async close() { await this.conn.close(); await this.db.close(); }
}

export const changeRecord = (c, ops) => ({
  seq: c.seq, at: c.at, author: c.author || '', role: c.role || '', label: c.label || '', ops: JSON.stringify(ops), undoOf: c.undoOf || 0,
});
export const readChange = (r) => ({ ...r, seq: Number(r.seq), undoOf: Number(r.undoOf || 0), ops: JSON.parse(r.ops || '[]') });

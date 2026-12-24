// 내장 그래프DB(Ladybug). 프로젝트마다 파일이 하나라서 고객 자료가 서로 섞이지 않고, 파일만 옮기면 이사할 수 있습니다.
import fs from 'node:fs';
import path from 'node:path';
import { NODES, EDGES } from '../../core/schema.js';
import { statementFor, squash, nodeQuery, edgeQueries, readOnlyProblem, plain, CHANGE_PROPS } from './cypher.js';

const MB = 1024 * 1024;
const FILE = /^[A-Za-z0-9_-]{1,64}$/;

export async function ladybugBackend(dir) {
  const mod = await import('@ladybugdb/core');
  const lb = mod.default ?? mod;
  fs.mkdirSync(dir, { recursive: true });
  const fileOf = (pid) => {
    if (!FILE.test(pid)) throw new Error('프로젝트 번호가 올바르지 않습니다.');
    return path.join(dir, `${pid}.lbug`);
  };
  return {
    name: 'ladybug',
    label: '내장 그래프DB (Ladybug)',
    sharedDb: false,
    exists: (pid) => fs.existsSync(fileOf(pid)),
    async open(pid) { const s = new LadybugProject(lb, fileOf(pid)); await s.init(); return s; },
    async remove(pid) {
      for (const f of fs.readdirSync(dir)) if (f === `${pid}.lbug` || f.startsWith(`${pid}.lbug.`)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
    },
    async close() {},
  };
}

class LadybugProject {
  constructor(lb, file) {
    this.db = new lb.Database(file, 128 * MB, true, false, 8192 * MB);
    this.conn = new lb.Connection(this.db);   // 쓰기와 불러오기
    this.reader = new lb.Connection(this.db); // 화면에서 직접 쓴 질의(읽기 전용)
    this.prepared = new Map();
  }

  async run(text, params, conn = this.conn) {
    let result;
    if (params && Object.keys(params).length) {
      const key = conn === this.conn ? text : null;
      let ps = key && this.prepared.get(key);
      if (!ps) {
        ps = await conn.prepare(text);
        if (!ps.isSuccess()) throw new Error(ps.getErrorMessage());
        if (key) { if (this.prepared.size > 300) this.prepared.clear(); this.prepared.set(key, ps); }
      }
      result = await conn.execute(ps, params);
    } else result = await conn.query(text);
    const last = Array.isArray(result) ? result[result.length - 1] : result;
    try { return await last.getAll(); } finally { for (const r of [].concat(result)) r.close(); }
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
    conn.setQueryTimeout(8000);
    await conn.query('BEGIN TRANSACTION READ ONLY');
    try {
      const result = await conn.query(String(query));
      const last = Array.isArray(result) ? result[result.length - 1] : result;
      const columns = await last.getColumnNames();
      const rows = [];
      while (rows.length < limit && last.hasNext()) { const r = await last.getNext(); rows.push(columns.map((c) => plain(r[c]))); }
      const more = last.hasNext();
      last.close();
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

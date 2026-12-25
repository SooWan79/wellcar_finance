// Neo4j 저장소(선택). 여러 프로젝트가 한 DB에 들어가므로 모든 노드에 pid를 붙여 나눕니다.
import { NODES } from '../../core/schema.js';
import { statementFor, squash, nodeQuery, edgeQueries, readOnlyProblem, CHANGE_PROPS } from '../../core/cypher.js';
import { changeRecord, readChange } from '../../core/lbug.js';

export async function neo4jBackend({ url, user, password, database }) {
  let neo4j;
  try { neo4j = (await import('neo4j-driver')).default; } catch { throw new Error('Neo4j를 쓰려면 먼저 npm install neo4j-driver 를 실행하세요.'); }
  const driver = neo4j.driver(url, neo4j.auth.basic(user, password), { disableLosslessIntegers: true });
  await driver.verifyConnectivity();
  const session = (mode = neo4j.session.WRITE) => driver.session({ database, defaultAccessMode: mode });
  const auto = async (text, params) => { const s = session(); try { return (await s.run(text, params)).records; } finally { await s.close(); } };
  for (const t of [...Object.keys(NODES), 'Change']) {
    await auto(`CREATE CONSTRAINT pi_${t.toLowerCase()}_key IF NOT EXISTS FOR (n:${t}) REQUIRE (n.pid, n.id) IS UNIQUE`);
  }
  await auto('CALL db.awaitIndexes(30)');
  return {
    name: 'neo4j',
    label: 'Neo4j',
    sharedDb: true, // 직접 질의가 다른 프로젝트까지 볼 수 있으므로 관리자에게만 엽니다.
    async exists(pid) { return (await auto('MATCH (m:Meta {pid: $pid}) RETURN count(m) AS n', { pid }))[0].get('n') > 0; },
    async open(pid) { return new Neo4jProject(neo4j, session, pid); },
    async remove(pid) { for (const t of [...Object.keys(NODES), 'Change']) await auto(`MATCH (n:${t} {pid: $pid}) DETACH DELETE n`, { pid }); },
    async close() { await driver.close(); },
  };
}

class Neo4jProject {
  constructor(neo4j, session, pid) { this.neo4j = neo4j; this.session = session; this.pid = pid; }

  async read(work, config) { const s = this.session(this.neo4j.session.READ); try { return await s.executeRead(work, config); } finally { await s.close(); } }

  async load() {
    return this.read(async (tx) => {
      const nodes = [], edges = [];
      const rows = async (text) => (await tx.run(text, { pid: this.pid })).records.map((r) => r.toObject());
      for (const t of Object.keys(NODES)) for (const r of await rows(nodeQuery(t, true))) nodes.push({ t, ...r });
      for (const { t, text } of edgeQueries(true)) {
        for (const { from_id: from, to_id: to, ...props } of await rows(text)) edges.push({ t, from, to, ...props });
      }
      const [last] = await rows('MATCH (c:Change {pid: $pid}) RETURN max(c.seq) AS seq');
      return { nodes, edges, seq: last?.seq ?? 0 };
    });
  }

  async apply(ops, change) {
    const s = this.session();
    try {
      await s.executeWrite(async (tx) => {
        for (const o of squash(ops)) { const { text, params } = statementFor(o, true); await tx.run(text, { pid: this.pid, ...params }); }
        if (change) {
          const rec = changeRecord(change, ops);
          await tx.run(`CREATE (:Change {pid: $pid, id: $id, ${Object.keys(CHANGE_PROPS).map((k) => `${k}: $${k}`).join(', ')}})`, { pid: this.pid, id: `ch${rec.seq}`, ...rec });
        }
      });
    } finally { await s.close(); }
  }

  async changes({ limit = 50, before = Number.MAX_SAFE_INTEGER } = {}) {
    return this.read(async (tx) => (await tx.run(
      `MATCH (c:Change {pid: $pid}) WHERE c.seq < $before RETURN ${Object.keys(CHANGE_PROPS).map((k) => `c.${k} AS ${k}`).join(', ')} ORDER BY seq DESC LIMIT ${Math.trunc(limit)}`,
      { pid: this.pid, before },
    )).records.map((r) => readChange(r.toObject())));
  }

  async cypher(query, { limit = 500 } = {}) {
    const problem = readOnlyProblem(query);
    if (problem) throw new Error(problem);
    return this.read(async (tx) => {
      const result = tx.run(String(query), { pid: this.pid }), columns = await result.keys(), { records } = await result;
      return { columns, rows: records.slice(0, limit).map((r) => columns.map((k) => tidy(r.get(k), this.neo4j))), more: records.length > limit };
    }, { timeout: 8000 });
  }

  async close() {}
}

// 노드·관계·경로 객체를 화면에 보낼 모양으로
function tidy(v, neo4j) {
  if (v == null || typeof v !== 'object') return v ?? null;
  if (Array.isArray(v)) return v.slice(0, 200).map((x) => tidy(x, neo4j));
  if (neo4j.isNode(v)) return { _label: v.labels[0], ...tidy(v.properties, neo4j) };
  if (neo4j.isRelationship(v)) return { _label: v.type, ...tidy(v.properties, neo4j) };
  if (neo4j.isPath(v)) return { path: [tidy(v.start, neo4j), ...v.segments.map((s) => tidy(s.end, neo4j))] };
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x != null && x !== '').map(([k, x]) => [k, tidy(x, neo4j)]));
}

// 그래프DB용 Cypher 스크립트. 따로 쓰는 Neo4j에 넣어 분석할 때 씁니다. 같은 스크립트를 다시 실행하면 겹치지 않고 덮어씁니다.
import { NODES, EDGES } from './schema.js';

const TALK = new Set(['Interview', 'Answer', 'Comment', 'Waiver']); // 현업이 한 말과 검토 의견. 고를 때만 넣습니다.
const BATCH = 200;
const value = (v) => (typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(String(v)));
const row = (o) => `{${Object.entries(o).filter(([, v]) => v !== '' && v !== null && v !== undefined).map(([k, v]) => `${k}: ${value(v)}`).join(', ')}}`;
const slices = (list) => Array.from({ length: Math.ceil(list.length / BATCH) }, (_, i) => list.slice(i * BATCH, (i + 1) * BATCH));

export function cypherScript(g, { pid = 'pi', talks = false, date = '' } = {}) {
  const { nodes, edges } = g.toJSON(), kinds = Object.keys(NODES).filter((t) => talks || !TALK.has(t)), kind = new Map(nodes.map((n) => [n.id, n.t])), id = JSON.stringify(pid);
  const out = [
    `// ${(g.node('project')?.name || '').replace(/\s+/g, ' ')} (${date}, PI 프로세스 스튜디오)`,
    '// Neo4j 5 이상에서 씁니다. Neo4j Browser에 붙여 넣거나, cypher-shell -f 파일이름 으로 실행하세요.',
    '// 업무는 (:Unit)이고 level 1~7이 단계입니다. (:Data)-[:INPUT]->(:Unit)-[:OUTPUT]->(:Data), (:Unit)-[:SHARES]->(:Data), (:Unit)-[:NEXT]->(:Unit), 위아래는 (:Unit)-[:HAS]->(:Unit)입니다.',
    `// 이 프로젝트만 지우기: MATCH (n {pid: ${id}}) DETACH DELETE n;`, '',
    ...kinds.map((t) => `CREATE CONSTRAINT pi_${t.toLowerCase()}_key IF NOT EXISTS FOR (n:${t}) REQUIRE (n.pid, n.id) IS UNIQUE;`), 'CALL db.awaitIndexes(60);', ''];
  for (const t of kinds) for (const part of slices(nodes.filter((n) => n.t === t))) out.push(`UNWIND [\n${part.map(({ t: _, ...n }) => `  ${row(n)}`).join(',\n')}\n] AS row MERGE (n:${t} {pid: ${id}, id: row.id}) SET n += row;`);
  out.push('');
  for (const t of Object.keys(EDGES)) for (const [a, b] of EDGES[t].pairs) {
    if (!kinds.includes(a) || !kinds.includes(b)) continue;
    for (const part of slices(edges.filter((e) => e.t === t && kind.get(e.from) === a && kind.get(e.to) === b))) out.push(`UNWIND [\n${part.map(({ t: _, from, to, ...props }) => `  {a: ${value(from)}, b: ${value(to)}, p: ${row(props)}}`).join(',\n')}\n] AS row MATCH (a:${a} {pid: ${id}, id: row.a}), (b:${b} {pid: ${id}, id: row.b}) MERGE (a)-[r:${t}]->(b) SET r += row.p;`);
  }
  return `${out.join('\n')}\n`;
}

// 시험용 그래프를 짧게 적는 도우미
import { Graph } from '../core/graph.js';
import { run } from '../core/edit.js';
import { findByName } from '../core/views.js';

export const LEAD = { name: '김컨설턴트', role: 'consultant' };
export const SME = { name: '박현업', role: 'sme' };

export class Kit {
  constructor() { this.g = new Graph(); this.do(LEAD, 'project.set', { props: { name: '시험', goal: 'redesign' } }); }
  do(who, cmd, args) { return run(this.g, who, cmd, args); }
  id(name, type = 'Unit') { const n = findByName(this.g, type, name); if (!n) throw new Error(`없음: ${name}`); return n.id; }
  // 'A > B > C' 경로를 차례로 만들고 마지막 id를 돌려줍니다.
  path(text) {
    let parent = null;
    for (const name of text.split('>').map((s) => s.trim())) {
      const hit = this.g.all('Unit').find((u) => u.name === name && (this.g.from(u.id, 'HAS')[0]?.id ?? null) === parent);
      parent = hit ? hit.id : this.do(LEAD, 'unit.add', { parent, name }).result.id;
    }
    return parent;
  }
  kids(parent, names) { return names.map((name) => this.do(LEAD, 'unit.add', { parent, name }).result.id); }
  org(unit, name) { this.do(LEAD, 'unit.org', { id: unit, name }); }
  next(a, b, label) { this.do(LEAD, 'flow.link', { from: a, to: b, label }); }
  io(unit, dir, name, more = {}) { return this.do(LEAD, 'io.add', { unit, dir, name, ...more }).result.id; }
}

// 시험용 Neo4j. 한 DB를 함께 쓰므로, 중간에 멈춘 앞선 시험이 남긴 것부터 비웁니다.
export async function testNeo4j() {
  const { neo4jBackend } = await import('../server/store/neo4j.js');
  const backend = await neo4jBackend({ url: process.env.PI_TEST_NEO4J_URL, user: 'neo4j', password: process.env.PI_TEST_NEO4J_PASSWORD });
  for (const pid of ['p1', 'p2', 'p3', 'cmp0', 'cmp1', 'cmp2', 't']) await backend.remove(pid);
  return backend;
}

// 프로젝트 하나를 통째로 파일에 담고 다시 불러오기. 다른 서버로 옮기거나 내장 DB에서 Neo4j로 바꿀 때 씁니다.
import { GraphError, Tx } from './graph.js';
import { NODES, EDGES, edgePairOk } from './schema.js';

export const FORMAT = 'pi-studio';

export const pack = (g) => ({ format: FORMAT, version: 1, savedAt: new Date().toISOString(), ...g.toJSON() });

// 불러온 내용을 빈 프로젝트에 넣는 변경 묶음. 모르는 종류나 끊긴 관계는 넣지 않고 셉니다.
export function unpack(g, data) {
  if (data?.format !== FORMAT || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) throw new GraphError('이 프로그램에서 저장한 프로젝트 파일이 아닙니다.');
  if (g.all('Unit').length || g.all('Data').length) throw new GraphError('이미 내용이 있는 프로젝트에는 불러올 수 없습니다.', 'exists');
  const tx = new Tx(g);
  let left = 0;
  try {
    for (const n of data.nodes) {
      const ok = n && typeof n.id === 'string' && /^[\w-]{1,80}$/.test(n.id) && Object.hasOwn(NODES, n.t);
      if (!ok) { left++; continue; }
      const { id, t, ...props } = n;
      if (g.node(id)) { if (t === 'Meta' && g.is(id, 'Meta')) tx.set(id, props); else left++; continue; }
      tx.add(t, props, id);
    }
    for (const e of data.edges) {
      const a = g.node(e?.from), b = g.node(e?.to);
      if (!a || !b || !Object.hasOwn(EDGES, e.t) || !edgePairOk(e.t, a.t, b.t)) { left++; continue; }
      const { t, from, to, ...props } = e;
      tx.link(t, from, to, props);
    }
  } catch (e) { tx.rollback(); throw e; }
  return { ops: tx.ops, label: '프로젝트 파일을 불러옴', result: { nodes: data.nodes.length, edges: data.edges.length, left } };
}

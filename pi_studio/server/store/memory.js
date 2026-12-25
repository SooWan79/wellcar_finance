// 시험용 메모리 저장소. 그래프DB 없이 같은 약속(load·apply·changes)을 지킵니다.
import { Graph } from '../../core/graph.js';
import { changeRecord, readChange } from '../../core/lbug.js';

export function memoryBackend() {
  const projects = new Map();
  return {
    name: 'memory',
    label: '메모리(시험용)',
    sharedDb: false,
    exists: (pid) => projects.has(pid),
    async open(pid) {
      if (!projects.has(pid)) projects.set(pid, { graph: new Graph(), log: [] });
      const p = projects.get(pid);
      return {
        async load() { return { ...JSON.parse(JSON.stringify(p.graph.toJSON())), seq: p.log.at(-1)?.seq ?? 0 }; },
        async apply(ops, change) { p.graph.apply(ops); if (change) p.log.push(changeRecord(change, ops)); },
        async changes({ limit = 50, before = Infinity } = {}) { return p.log.filter((c) => c.seq < before).slice(-limit).reverse().map(readChange); },
        async cypher() { throw new Error('이 저장소에서는 직접 질의를 쓸 수 없습니다.'); },
        async close() {},
      };
    },
    async remove(pid) { projects.delete(pid); },
    async close() {},
  };
}

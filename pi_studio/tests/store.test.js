// 저장소 세 가지가 같은 약속을 지키는지 같은 시험으로 확인합니다.
// Neo4j는 PI_TEST_NEO4J_URL(과 PI_TEST_NEO4J_PASSWORD)이 있을 때만 시험합니다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Graph, Tx } from '../core/graph.js';
import { memoryBackend } from '../server/store/memory.js';
import { ladybugBackend } from '../server/store/ladybug.js';
import { readOnlyProblem, squash } from '../core/cypher.js';
import { LogStore, memoryShelf } from '../demo/shelf.js';
import { Engine } from '../demo/engine.js';
import { testNeo4j } from './helper.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-store-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// 데모의 저장소. 직접 질의는 이력을 그래프DB에 다시 넣어 실행합니다(브라우저용 대신 서버용 엔진으로 시험).
const demoBackend = async () => {
  const shelf = memoryShelf(), engine = new Engine({ load: async () => { const m = await import('@ladybugdb/core'); return m.default ?? m; } });
  return { open: (pid) => LogStore.open(shelf, pid, engine), remove: async (pid) => { engine.forget(pid); await shelf.drop(pid); }, close: async () => { await engine.now?.project.close(); } };
};

const backends = [['메모리', async () => memoryBackend()], ['데모', demoBackend], ['Ladybug', async () => ladybugBackend(tmp)]];
if (process.env.PI_TEST_NEO4J_URL) backends.push(['Neo4j', testNeo4j]);

const shape = (g) => {
  const { nodes, edges } = g.toJSON();
  const key = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1))));
  return { nodes: nodes.map(key).sort(), edges: edges.map(key).sort() };
};
const change = (seq, label = '시험') => ({ seq, at: '2026-12-24T09:00:00.000Z', author: '시험', role: 'consultant', label });

function build() {
  const g = new Graph(), tx = new Tx(g);
  const l3 = tx.add('Unit', { name: '연간 사업계획 수립', level: 3 });
  const a = tx.add('Unit', { name: "이름에 '따옴표' \"큰따옴표\" <b> \\ 역슬래시\n줄바꿈 =1+1", level: 4, effort: '2일' });
  const b = tx.add('Unit', { name: '확정', level: 4, kind: 'decision', inferred: true });
  const d = tx.add('Data', { name: '부문 제출본', items: '["계정","금액"]', isExternal: false });
  const o = tx.add('Org', { name: '기획팀' });
  const v = tx.add('Interview', { title: '1차' });
  const q = tx.add('Answer', { ord: 1, question: '언제 시작하나요?', body: '9월 초' });
  tx.link('HAS', l3, a, { ord: 1 }); tx.link('HAS', l3, b, { ord: 2.5 });
  tx.link('NEXT', a, b, { label: '적합' });
  tx.link('OUTPUT', a, d, { how: '메일' }); tx.link('INPUT', d, b);
  tx.link('DONE_BY', a, o, { role: '주관' });
  tx.link('ASKED', v, q); tx.link('EVIDENCE', a, q); tx.link('EVIDENCE', d, q);
  return { g, ops: tx.ops, ids: { l3, a, b, d } };
}

for (const [name, make] of backends) {
  test(`${name}: 저장한 그래프를 다시 불러오면 똑같다`, async () => {
    const backend = await make();
    await backend.remove('p1');
    let store = await backend.open('p1');
    const { g, ops, ids } = build();
    await store.apply(ops, change(1));
    // 이어서 고치고, 관계 속성을 바꾸고, 지운다
    const tx = new Tx(g);
    tx.set(ids.a, { name: '부문 계획 취합' }); tx.set(ids.a, { name: '부문 계획 취합·검증', freq: '연 1회' });
    tx.link('NEXT', ids.a, ids.b, { label: '부적합' });
    tx.link('HAS', ids.l3, ids.b, { ord: 1.5 });
    tx.del(ids.d);
    await store.apply(tx.ops, change(2, '고침'));
    await store.close();

    store = await backend.open('p1'); // 다시 열어 파일에 남았는지 확인
    const back = await store.load();
    assert.deepEqual(shape(Graph.from(back)), shape(g));
    assert.equal(back.seq, 2);
    const log = await store.changes({ limit: 10 });
    assert.deepEqual(log.map((c) => [c.seq, c.label, c.author]), [[2, '고침', '시험'], [1, '시험', '시험']]);
    assert.equal(log[1].ops.length, ops.length);
    assert.deepEqual((await store.changes({ limit: 1, before: 2 })).map((c) => c.seq), [1]);
    await store.close();
    await backend.remove('p1');
    await backend.close();
  });

  if (name === '메모리') continue;

  if (name !== '데모') test(`${name}: 묶음 중간에 실패하면 아무것도 남지 않는다`, async () => {
    const backend = await make();
    await backend.remove('p2');
    const store = await backend.open('p2');
    const { ops } = build();
    await assert.rejects(store.apply([...ops, { op: 'add', t: '없는표', id: 'x', v: {} }], change(1)));
    assert.equal((await store.load()).nodes.length, 0);
    await store.apply(ops, change(1)); // 실패한 뒤에도 계속 쓸 수 있다
    assert.ok((await store.load()).nodes.length > 0);
    await store.close(); await backend.remove('p2'); await backend.close();
  });

  test(`${name}: 직접 질의는 읽기만 되고 노드·경로도 돌려준다`, async () => {
    const backend = await make();
    await backend.remove('p3');
    const store = await backend.open('p3');
    const { ops } = build();
    await store.apply(ops, change(1));
    const r = await store.cypher("MATCH (u:Unit) WHERE u.level = 4 RETURN u.name AS name, u ORDER BY name");
    assert.deepEqual(r.columns, ['name', 'u']);
    assert.equal(r.rows.length, 2);
    assert.equal(r.rows[1][1].kind, 'decision');
    const p = await store.cypher('MATCH (a:Unit)-[:OUTPUT|INPUT*1..4]->(b:Unit) RETURN a.name AS a, b.name AS b');
    assert.equal(p.rows[0][1], '확정');
    await assert.rejects(store.cypher("CREATE (:Unit {id: 'x'})"), /읽기 질의만/);
    await assert.rejects(store.cypher("MATCH (u:Unit) SET u.name = 'x' RETURN u"), /SET/);
    await assert.rejects(store.cypher('MATCH (u:Unit) RETURN 없는함수(u)'));
    assert.equal((await store.cypher('MATCH (u:Unit) RETURN count(*) AS n')).rows[0][0], 3); // 틀린 질의 뒤에도 정상
    await store.close(); await backend.remove('p3'); await backend.close();
  });
}

test('읽기 전용 검사: 파일을 읽거나 여러 문장을 잇는 질의를 막는다', () => {
  assert.match(readOnlyProblem("LOAD FROM '/etc/passwd' RETURN *"), /읽기 질의만/);
  assert.match(readOnlyProblem("MATCH (n) RETURN n; MATCH (m) DELETE m"), /하나만/);
  assert.match(readOnlyProblem("MATCH (n) CALL { WITH n DELETE n } RETURN 1"), /쓸 수 없습니다/);
  assert.match(readOnlyProblem("WITH 1 AS x LOAD CSV FROM 'file:///etc/passwd' AS l RETURN l"), /LOAD/);
  assert.match(readOnlyProblem("MATCH (n) /* */ dElEtE n"), /DELETE/);
  assert.equal(readOnlyProblem("MATCH (n:Data) WHERE n.name CONTAINS 'SET 목록; DELETE' RETURN n.name;"), '');
  assert.equal(readOnlyProblem('  match (a)-[:NEXT]->(b) return a.name // CREATE 아님'), '');
  assert.match(readOnlyProblem(''), /입력하세요/);
});

test('같은 노드를 여러 번 고친 묶음은 한 문장으로 준다', () => {
  const { ops, g, ids } = build();
  const tx = new Tx(g); tx.set(ids.a, { effort: '3일' }); tx.set(ids.a, { effort: '4일', freq: '월 1회' });
  const s = squash([...ops, ...tx.ops]);
  assert.equal(s.length, ops.length);
  assert.equal(s.find((o) => o.id === ids.a).v.effort, '4일');
});

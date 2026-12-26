// 화면이 쓰는 계산(JS)과 그래프DB의 Cypher 질의가 같은 답을 내는지 확인합니다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Kit, testNeo4j } from './helper.js';
import { reachOf, pathBetween, processLinks, sharedRank, handoffs, loops, manualSpans, issueSpots, systemUse, around, CYPHER, EXAMPLES } from '../core/analyze.js';
import { ladybugBackend } from '../server/store/ladybug.js';
import { findByName, codeOf, orgOf } from '../core/views.js';
import { Graph, Tx } from '../core/graph.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-analyze-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const backends = [['Ladybug', 'ladybug', async () => ladybugBackend(tmp)]];
if (process.env.PI_TEST_NEO4J_URL) backends.push(['Neo4j', 'neo4j', testNeo4j]);

const change = { seq: 1, at: '2026-12-24T09:00:00.000Z', author: '시험', role: 'consultant', label: '시험' };
const names = (g, list) => list.map((x) => g.node(x).name);

// 업무 둘이 데이터로 이어진 작은 회사
function company() {
  const k = new Kit(), { g } = k;
  const plan = k.path('경영관리 > 경영기획 > 사업계획'), risk = k.path('경영관리 > 리스크관리 > 리스크 센싱');
  const [p1, p2] = k.kids(plan, ['취합', '조정']), [r1] = k.kids(risk, ['평가']);
  const [a, b, c] = k.kids(p1, ['제출본 접수', '양식 판단', '정합성 점검']), [d, e] = k.kids(p2, ['손익 추정', '비상 계획']), [x, y] = k.kids(r1, ['점수 매기기', '등급표 갱신']);
  const [a1, a2] = k.kids(a, ['메일 접수', '현황표 표시']), [c1] = k.kids(c, ['전년 대비']);
  k.do({ name: 'x', role: 'consultant' }, 'unit.set', { id: b, props: { kind: 'decision' } });
  k.next(b, a, '부적합'); k.next(b, c, '적합');
  for (const [u, o] of [[a, '기획팀'], [b, '기획팀'], [c, '재무팀'], [d, '재무팀'], [e, '기획팀'], [x, '리스크팀'], [y, '리스크팀']]) k.org(u, o);
  k.org(p1, '전략실'); k.do({ name: 'x', role: 'consultant' }, 'unit.org', { id: a2, name: '재무팀', role: '협조' });
  for (const u of [a1, a2, c1]) k.do({ name: 'x', role: 'consultant' }, 'unit.set', { id: u, props: { mode: '수작업', effort: '1일' } });
  k.io(a1, 'in', '부문 제출본'); k.io(a1, 'out', '취합본'); k.io(c1, 'in', '취합본'); k.io(c1, 'out', '점검표'); k.io(d, 'in', '점검표'); k.io(d, 'out', '추정 손익');
  k.io(x, 'out', '평가표'); k.io(y, 'in', '평가표'); k.io(y, 'out', '리스크 등급표'); k.io(e, 'in', '리스크 등급표'); k.io(e, 'in', '추정 손익'); k.io(e, 'out', '비상 계획서'); k.io(x, 'in', '비상 계획서');
  k.io(a2, 'share', '계정 기준표'); k.io(c1, 'share', '계정 기준표'); k.io(x, 'share', '계정 기준표');
  for (const [u, n, kind] of [[a1, "본부가 '행'을 끼워 넣음", '오류·재작업'], [a2, '늦게 냄', '지연·대기'], [x, '사람마다 다름', '기준 불명확']]) k.do({ name: 'x', role: 'consultant' }, 'issue.add', { unit: u, name: n, kind });
  for (const [u, s] of [[a1, '그룹웨어'], [a2, '공유폴더'], [c1, '엑셀'], [x, '엑셀']]) k.do({ name: 'x', role: 'consultant' }, 'unit.system', { id: u, name: s });
  return { k, g, plan, risk, a, b, c, d, e, x, y, a1, a2, c1 };
}

test('영향 범위와 출처 추적: 데이터가 흐르는 방향으로 닿는 곳을 단계와 함께 찾는다', () => {
  const { g, plan } = company();
  const go = (n, dir) => reachOf(g, findByName(g, n === '사업계획' ? 'Unit' : 'Data', n).id, dir).map((r) => `${r.depth} ${g.node(r.id).name}`);
  assert.deepEqual(go('부문 제출본', 'ahead').slice(0, 6), ['1 메일 접수', '2 취합본', '3 전년 대비', '4 점검표', '5 손익 추정', '6 추정 손익']);
  assert.deepEqual(go('부문 제출본', 'back'), []);
  assert.ok(go('부문 제출본', 'ahead').includes('10 평가표'), '다른 업무까지 이어진다');
  assert.ok(go('리스크 등급표', 'back').some((x) => x.endsWith('부문 제출본')), '되돌아가는 고리가 있어도 끝난다');
  assert.ok(reachOf(g, plan, 'ahead').every((r) => r.depth > 0));
  assert.ok(!reachOf(g, plan, 'ahead').some((r) => g.node(r.id).name === '메일 접수'), '고른 업무의 안쪽은 빼고 보여 준다');
});

test('두 항목 사이의 길: 데이터 흐름이 먼저, 없으면 아무 관계나', () => {
  const { g, a1, d, x } = company();
  const p = pathBetween(g, a1, d);
  assert.equal(p.kind, 'flow');
  assert.deepEqual(names(g, p.steps.map((s) => s.id)), ['메일 접수', '취합본', '전년 대비', '점검표', '손익 추정']);
  const any = pathBetween(g, findByName(g, 'Org', '리스크팀').id, a1);
  assert.equal(any.kind, 'any');
  assert.equal(pathBetween(g, x, x), null);
});

test('업무 사이의 연결, 함께 쓰는 데이터, 부서 간 인계, 되돌이, 수작업 구간', () => {
  const { g, a, b, c } = company();
  assert.deepEqual(processLinks(g).map((r) => names(g, [r.from, r.data, r.to]).join(' > ')), ['사업계획 > 비상 계획서 > 리스크 센싱', '리스크 센싱 > 리스크 등급표 > 사업계획']);
  const top = sharedRank(g)[0];
  assert.deepEqual([g.node(top.data).name, top.orgs, top.units, top.processes, top.shared], ['계정 기준표', 3, 3, 2, true]);
  assert.deepEqual(handoffs(g).map((h) => `${g.node(h.fromOrg).name}>${g.node(h.toOrg).name}:${names(g, h.data)}`), ['기획팀>재무팀:취합본', '재무팀>기획팀:추정 손익'], '판단에서 넘어갈 때는 그 앞의 업무가 만든 자료를 본다');
  assert.deepEqual(loops(g).map((l) => [l.label, names(g, l.again)]), [['부적합', ['제출본 접수', '양식 판단']]]);
  assert.deepEqual(manualSpans(g).map((s) => names(g, s.units)), [['메일 접수', '현황표 표시'], ['전년 대비']]);
  assert.deepEqual(issueSpots(g).map((s) => [g.node(s.unit).name, s.issues.length]), [['제출본 접수', 2], ['점수 매기기', 1]]);
  assert.deepEqual(systemUse(g).map((s) => [g.node(s.system).name, s.units.length]), [['엑셀', 2], ['공유폴더', 1], ['그룹웨어', 1]]);
  assert.ok(around(g, [a]).length >= 5 && a !== b && c);
});

// ── 그래프DB와 대조 ──

// 규칙 없이 이어 붙인 그래프(되돌아가는 고리 포함)
function tangle(seed) {
  let s = seed; const rnd = (n) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); };
  const k = new Kit(), { g } = k, tx = new Tx(g), units = [];
  for (const p of ['경영관리 > 기획 > 업무1', '경영관리 > 기획 > 업무2', '지원 > 총무 > 업무3']) {
    const l3 = k.path(p);
    for (const l4 of k.kids(l3, ['큰 단계 가', '큰 단계 나'])) for (const l5 of k.kids(l4, ['일 가', '일 나'])) units.push(l5, ...k.kids(l5, ['작업 가', '작업 나']));
  }
  const datas = Array.from({ length: 14 }, (_, i) => tx.add('Data', { name: `자료 ${i}` }));
  for (let i = 0; i < 40; i++) { const u = units[rnd(units.length)], d = datas[rnd(datas.length)]; const w = rnd(5); if (w < 2) tx.link('INPUT', d, u); else if (w < 4) tx.link('OUTPUT', u, d); else tx.link('SHARES', u, d, { access: '조회' }); }
  return { g, items: [...datas, ...units.filter((_, i) => i % 5 === 0), ...g.all('Unit').filter((u) => u.level <= 4).map((u) => u.id)] };
}

const asOps = (g) => { const { nodes, edges } = g.toJSON(); return [...nodes.map(({ id, t, ...v }) => ({ op: 'add', t, id, v })), ...edges.map(({ t, from, to, ...v }) => ({ op: 'link', t, from, to, ft: g.node(from).t, tt: g.node(to).t, v }))]; };

test('Ladybug: 고치기와 영향 범위 질의를 오래 되풀이해도 메모리가 차지 않는다', async () => {
  const backend = await ladybugBackend(path.join(tmp, 'long')), store = await backend.open('p1'), { g, items } = tangle(7), unit = g.all('Unit').at(-1).id;
  await store.apply(asOps(g), change);
  for (let i = 0; i < 400; i++) {
    if (i % 4 === 0) await store.apply([{ op: 'set', t: 'Unit', id: unit, v: { effort: `${i}분` }, was: {} }], { ...change, seq: i + 2 });
    await store.cypher(CYPHER[i % 2 ? 'ahead' : 'back'](g, items[i % items.length], 'ladybug'));
    if (i % 80 === 0) await assert.rejects(store.cypher('MATCH (u:Unit) RETURN u.없는열'));
  }
  assert.equal((await store.cypher(`MATCH (u:Unit {id: '${unit}'}) RETURN u.effort`)).rows[0][0], '396분');
  await store.close(); await backend.close();
});

for (const [name, dialect, make] of backends) {
  test(`${name}: 분석 결과가 Cypher 질의와 같다`, async () => {
    const backend = await make();
    for (const [i, make2] of [() => { const { g, plan, a, d, a1 } = company(); return { g, items: [...g.all('Data').map((x) => x.id), plan, a, d], two: [a1, d] }; }, () => tangle(7), () => tangle(42)].entries()) {
      const pid = `cmp${i}`;
      const store = await backend.open(pid), { g, items, two } = make2();
      await store.apply(asOps(g), change);
      const rows = async (text) => { const r = await store.cypher(text, { limit: 5000 }); return r.rows.map((x) => Object.fromEntries(r.columns.map((c, j) => [c, x[j]]))); };
      const sort = (list) => list.map((x) => x.join('|')).sort();
      for (const id of items) for (const dir of ['ahead', 'back']) {
        assert.deepEqual(sort((await rows(CYPHER[dir](g, id, dialect))).map((r) => [r.id, r.steps])), sort(reachOf(g, id, dir).map((r) => [r.id, r.depth])), `${dir} ${g.node(id).name} (${codeOf(g, id)})`);
      }
      assert.deepEqual(sort((await rows(CYPHER.links())).map((r) => [r.from_id, r.data_id, r.to_id])), sort(processLinks(g).map((r) => [r.from, r.data, r.to])));
      assert.deepEqual(sort((await rows(CYPHER.shared())).filter((r) => r.units > 1).map((r) => [r.id, r.units, r.processes])), sort(sharedRank(g).map((r) => [r.data, r.units, r.processes])));
      assert.deepEqual(sort((await rows(CYPHER.manual())).map((r) => [r.id])), sort(manualSpans(g).flatMap((s) => s.units.map((u) => [u]))));
      assert.deepEqual(sort((await rows(CYPHER.issues())).map((r) => [r.id, r.issues])), sort(issueSpots(g).map((r) => [r.unit, r.issues.length])));
      assert.deepEqual(sort((await rows(CYPHER.systems())).map((r) => [r.id, r.units])), sort(systemUse(g).map((r) => [r.system, r.units.length])));
      if (two) { const [r] = await rows(CYPHER.path(g, two, dialect)); assert.equal(r.steps, pathBetween(g, ...two).steps.length - 1); }
      for (const ex of EXAMPLES) await assert.doesNotReject(store.cypher(ex.text), ex.name);
      assert.deepEqual((await store.cypher(EXAMPLES[0].text)).columns, ['부서', '태스크'], '결과가 없어도 열 이름은 나온다');
      const tasks = new Map();
      for (const u of g.all('Unit')) { const o = u.level === 6 && orgOf(g, u.id); if (o && o.via !== 'down') tasks.set(o.node.name, (tasks.get(o.node.name) || 0) + 1); }
      assert.deepEqual(sort((await rows(EXAMPLES[0].text)).map((r) => [r.부서, r.태스크])), sort([...tasks]), '한 태스크는 가장 가까운 주관 부서 하나에만 센다');
      await store.close(); await backend.remove(pid);
      assert.ok(Graph.from(g.toJSON()));
    }
    await backend.close();
  });
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Kit, LEAD } from './helper.js';
import { feedsOf, ioOf, linksOf, nearOf } from '../core/links.js';
import { underIds, atLevel, usesOf } from '../core/views.js';
import { flowOf } from '../core/flow.js';
import { processesOf } from '../core/todo.js';
import { demoGraph } from '../demo/seed/index.js';

// 차례대로 이어진 업무들. rows: { 이름: '받음' | '만듦' | '고침'(받아서 고침) | '' }
const chain = (rows, path = '경영 > 기획 > 계획', k = new Kit()) => {
  const l3 = k.path(path), ids = k.kids(l3, Object.keys(rows));
  Object.values(rows).forEach((how, i) => { if (how === '받음' || how === '고침') k.io(ids[i], 'in', '목록'); if (how === '만듦' || how === '고침') k.io(ids[i], 'out', '목록'); });
  return { k, g: k.g, l3, ids, name: (x) => k.g.node(x).name };
};
const feeds = ({ k, g, name }) => Object.fromEntries([...feedsOf(g, k.id('목록', 'Data'))].map(([y, list]) => [name(y), list.map(name).sort()]));
const near = ({ g, name }, id) => ({ before: nearOf(g, id).before.filter((x) => x.data.length).map((x) => name(x.unit.id)).sort(), after: nearOf(g, id).after.filter((x) => x.data.length).map((x) => name(x.unit.id)).sort() });

test('한 파일을 이어서 고치면 바로 앞에서 고친 곳에서 받는다', () => {
  const x = chain({ 작성: '만듦', 점검: '고침', 보정: '고침', 보고: '받음' }), [a, b, c, d] = x.ids;
  assert.deepEqual(feeds(x), { 점검: ['작성'], 보정: ['점검'], 보고: ['보정'] });
  assert.deepEqual([a, b, c, d].map((id) => near(x, id)), [{ before: [], after: ['점검'] }, { before: ['작성'], after: ['보정'] }, { before: ['점검'], after: ['보고'] }, { before: ['보정'], after: [] }]);
});

test('보기만 하는 업무와 판단은 지나쳐, 마지막으로 고친 곳을 찾는다', () => {
  const x = chain({ 작성: '만듦', 점검: '고침', '맞는지': '받음', 보고: '받음', 보관: '받음' });
  assert.deepEqual(feeds(x), { 점검: ['작성'], 맞는지: ['점검'], 보고: ['점검'], 보관: ['점검'] });
});

test('반려되어 돌아온 내 자료를 고치는 것은 다른 업무에서 받는 것이 아니다', () => {
  const x = chain({ 작성: '고침', 접수: '받음', '맞는지': '받음', 취합: '고침', 보고: '받음' }), [write, , check, sum, tell] = x.ids;
  x.k.do(LEAD, 'unit.set', { id: check, props: { kind: 'decision' } });
  x.k.next(check, write, '반려'); x.k.next(check, sum, '접수');
  assert.deepEqual(feeds(x), { 작성: [], 접수: ['작성'], 맞는지: ['작성'], 취합: ['작성'], 보고: ['취합'] });
  assert.deepEqual(ioOf(x.g, write).input, [], '작성의 Input이 아니다');
  assert.deepEqual(near(x, sum).after, ['보고'], '취합의 뒤 업무에 앞 단계가 나오지 않는다');
  assert.equal(tell, x.ids[4]);
});

test('재작업하고 돌아오면, 처음 받은 곳과 고친 곳이 모두 앞 업무다', () => {
  const x = chain({ 취합: '만듦', 계산: '고침', '틀렸는지': '받음', 수정: '고침', 보고: '받음' }), [, calc, check, fix, tell] = x.ids;
  x.k.do(LEAD, 'unit.set', { id: check, props: { kind: 'decision' } });
  x.k.next(check, fix, '틀림'); x.k.next(check, tell, '맞음'); x.k.next(fix, calc, '고친 값으로 다시'); x.k.do(LEAD, 'flow.unlink', { from: fix, to: tell });
  assert.deepEqual(feeds(x), { 계산: ['수정', '취합'], 틀렸는지: ['계산'], 수정: ['계산'], 보고: ['계산'] });
});

test('앞에서 만든 곳이 없으면 지난 주기에 마지막으로 고친 것을 받는다', () => {
  const x = chain({ '지난 목록 보기': '받음', 작성: '만듦', 점검: '고침', 정리: '' });
  assert.deepEqual(feeds(x), { '지난 목록 보기': ['점검'], 점검: ['작성'] });
});

test('다른 업무(L3)에서 오는 것은 그 업무에서 마지막으로 고친 곳에서 받는다', () => {
  const x = chain({ 작성: '만듦', 점검: '고침' }), y = chain({ 확인: '받음', 반영: '고침', 배포: '받음' }, '경영 > 위험 > 감지', x.k);
  assert.deepEqual(feeds(x), { 점검: ['작성'], 확인: ['점검'], 반영: ['점검'], 배포: ['반영'] });
  assert.deepEqual(linksOf(x.g, y.l3).before.map((r) => r.unit.id), [x.l3]);
  assert.deepEqual(linksOf(x.g, x.l3).after.map((r) => r.unit.id), [y.l3]);
});

test('나란히 만드는 곳이 여럿이면 모두에서 받는다', () => {
  const x = chain({ 요청: '', 'A 작성': '만듦', 'B 작성': '만듦', 합치기: '받음' }), [ask, a, b, sum] = x.ids;
  for (const p of [a, b]) { x.k.next(ask, p); x.k.next(p, sum); }
  assert.deepEqual(feeds(x), { 합치기: ['A 작성', 'B 작성'] });
});

test('데이터가 태스크에 적혀 있어도 액티비티끼리의 연결로 올려 본다', () => {
  const k = new Kit(), l3 = k.path('경영 > 기획 > 계획'), [s] = k.kids(l3, ['취합']), acts = k.kids(s, ['모으기', '고치기', '알리기']), tasks = acts.map((a, i) => k.kids(a, [`${i}열기`, `${i}적기`]));
  k.io(tasks[0][1], 'out', '목록'); k.io(tasks[1][0], 'in', '목록'); k.io(tasks[1][1], 'out', '목록'); k.io(tasks[2][0], 'in', '목록');
  const x = { g: k.g, name: (id) => k.g.node(id).name };
  assert.deepEqual(acts.map((a) => near(x, a)), [{ before: [], after: ['고치기'] }, { before: ['모으기'], after: ['알리기'] }, { before: ['고치기'], after: [] }]);
  assert.deepEqual(ioOf(k.g, s).inner.map((r) => r.data.name), ['목록']);
});

test('예시: 데이터로 이어진 짝은 앞에서 보나 뒤에서 보나 같고, 순서로 닿을 수 있거나 지난 주기의 것이다', () => {
  const g = demoGraph();
  for (const p of processesOf(g)) {
    const cells = flowOf(g, p.id, 5).cells, pairs = { before: new Set(), after: new Set() };
    for (const id of cells) for (const side of ['before', 'after']) for (const r of linksOf(g, id)[side]) for (const d of r.data) if (cells.includes(r.unit.id)) pairs[side].add(side === 'before' ? `${r.unit.id}>${id}:${d.id}` : `${id}>${r.unit.id}:${d.id}`);
    assert.deepEqual([...pairs.after].sort(), [...pairs.before].sort(), p.name);
    for (const id of cells) assert.ok(nearOf(g, id).before.length <= 8 && nearOf(g, id).after.length <= 8, `${g.node(id).name}: 앞 ${nearOf(g, id).before.length}, 뒤 ${nearOf(g, id).after.length}`);
  }
  // 받는다고 적은 업무는 모두 어디서 받는지 정해져 있다(범위 밖에서 오는 것과 제 것을 다시 쓰는 것은 빼고)
  for (const d of g.all('Data')) for (const [y, list] of feedsOf(g, d.id)) if (usesOf(g, d.id).makers.some((m) => atLevel(g, m, 5) !== atLevel(g, y, 5) && !underIds(g, y).includes(m))) assert.ok(list.length || usesOf(g, d.id).makers.includes(y), `${d.name} → ${g.node(y).name}`);
});

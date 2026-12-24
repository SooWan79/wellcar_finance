import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Graph, Tx, invert, undoBlocker, newId } from '../core/graph.js';

const sample = () => {
  const g = new Graph(), tx = new Tx(g);
  const a = tx.add('Unit', { name: '계획 취합', level: 4 }, 'a');
  const b = tx.add('Unit', { name: '검토', level: 4 }, 'b');
  const d = tx.add('Data', { name: '제출본' }, 'd');
  tx.link('NEXT', a, b, { label: '' });
  tx.link('OUTPUT', a, d);
  tx.link('INPUT', d, b);
  return { g, tx };
};

test('추가·수정·삭제가 관계 색인까지 맞춰 바뀐다', () => {
  const { g, tx } = sample();
  assert.deepEqual(g.to('a', 'OUTPUT').map((n) => n.name), ['제출본']);
  assert.deepEqual(g.from('b', 'INPUT').map((n) => n.name), ['제출본']);
  tx.set('a', { name: '부문 계획 취합' });
  assert.equal(g.node('a').name, '부문 계획 취합');
  tx.del('d');
  assert.equal(g.node('d'), null);
  assert.equal(g.outs('a', 'OUTPUT').length, 0);
  assert.equal(g.edges.size, 1);
});

test('뒤집은 묶음을 적용하면 처음 상태로 돌아간다', () => {
  const { g } = sample();
  const before = JSON.stringify(g.toJSON());
  const tx = new Tx(g);
  tx.set('a', { name: '이름 바꿈', effort: '2일' });
  tx.link('NEXT', 'a', 'b', { label: '적합' });
  tx.del('d');
  tx.add('Org', { name: '기획팀' }, 'o');
  tx.link('DONE_BY', 'a', 'o', { role: '주관' });
  const sorted = (x) => JSON.stringify({ nodes: x.nodes.sort((p, q) => (p.id < q.id ? -1 : 1)), edges: x.edges.sort((p, q) => (p.t + p.from + p.to < q.t + q.from + q.to ? -1 : 1)) });
  g.apply(invert(tx.ops));
  assert.equal(sorted(g.toJSON()), sorted(JSON.parse(before)));
});

test('rollback은 만들던 변경을 모두 없앤다', () => {
  const { g } = sample();
  const size = g.nodes.size;
  const tx = new Tx(g);
  tx.add('Unit', { name: '임시' });
  assert.throws(() => tx.link('INPUT', 'a', 'b'), /관계를 만들 수 없습니다/);
  tx.rollback();
  assert.equal(g.nodes.size, size);
  assert.equal(tx.ops.length, 0);
});

test('바뀐 속성만 기록하고, 같은 값이면 기록하지 않는다', () => {
  const { g } = sample();
  const tx = new Tx(g);
  assert.equal(tx.set('a', { name: '계획 취합' }), false);
  assert.equal(tx.set('a', { name: '계획 취합', detail: '설명', 없는칸: 1 }), true);
  assert.deepEqual(tx.ops, [{ op: 'set', t: 'Unit', id: 'a', was: { detail: '' }, v: { detail: '설명' } }]);
});

test('뒤에 또 고친 항목은 되돌리지 못한다', () => {
  const { g } = sample();
  const first = new Tx(g); first.set('a', { name: '1차 수정' });
  assert.equal(undoBlocker(g, first.ops), '');
  const later = new Tx(g); later.set('a', { name: '2차 수정' });
  assert.match(undoBlocker(g, first.ops), /그 뒤에 또 고쳤습니다/);
  // 다른 칸을 고친 것은 상관없다
  const other = new Tx(g); other.set('b', { detail: 'x' });
  new Tx(g).set('b', { effort: '1일' });
  assert.equal(undoBlocker(g, other.ops), '');
});

test('새로 만든 항목에 나중에 무언가를 붙였으면 만들기를 되돌리지 못한다', () => {
  const { g } = sample();
  const made = new Tx(g); const id = made.add('Unit', { name: '새 업무', level: 5 });
  assert.equal(undoBlocker(g, made.ops), '');
  new Tx(g).link('HAS', 'a', id, { ord: 1 });
  assert.match(undoBlocker(g, made.ops), /이어 붙인 것이 있습니다/);
});

test('형이 다른 값과 제어 문자는 정리해서 넣는다', () => {
  const g = new Graph(), tx = new Tx(g);
  const id = tx.add('Unit', { name: '줄\r\n바꿈\u0000', level: '5', inferred: 'true' });
  assert.deepEqual([g.node(id).name, g.node(id).level, g.node(id).inferred], ['줄\n바꿈', 5, true]);
});

test('id는 한꺼번에 많이 만들어도 겹치지 않는다', () => {
  const ids = new Set(Array.from({ length: 20000 }, () => newId('u')));
  assert.equal(ids.size, 20000);
});

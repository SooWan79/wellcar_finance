import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Kit, LEAD, SME } from './helper.js';
import { kidsOf, statusOf, itemsOf } from '../core/views.js';
import { siblingLinks } from '../core/flow.js';
import { undoBlocker, invert } from '../core/graph.js';
import { josa, say } from '../core/words.js';

const base = () => {
  const k = new Kit(), l3 = k.path('경영관리 > 경영기획 > 사업계획'), [l4] = k.kids(l3, ['취합']), [a, b, c] = k.kids(l4, ['접수', '점검', '보고']);
  return { k, g: k.g, l3, l4, a, b, c };
};

const order = (g, parent) => siblingLinks(g, parent).map((l) => `${g.node(l.a).name}>${g.node(l.b).name}`);

test('차례로 추가한 업무는 순서로 이어진다', () => {
  const { g, l4 } = base();
  assert.deepEqual(order(g, l4), ['접수>점검', '점검>보고']);
});

test('사이에 넣으면 앞뒤가 새 업무를 거쳐 이어지고, 지우면 다시 붙는다', () => {
  const { k, g, l4, a, b, c } = base();
  const x = k.do(LEAD, 'unit.add', { parent: l4, after: a, name: '보완 요청' }).result.id;
  assert.deepEqual(kidsOf(g, l4).map((u) => u.name), ['접수', '보완 요청', '점검', '보고']);
  assert.deepEqual(order(g, l4), ['접수>보완 요청', '보완 요청>점검', '점검>보고']);
  k.do(LEAD, 'unit.del', { id: x });
  assert.deepEqual(order(g, l4), ['접수>점검', '점검>보고']);
  // 화살표를 직접 그은 묶음에서도 같다
  k.next(b, a, '부적합');
  const y = k.do(LEAD, 'unit.add', { parent: l4, after: a, name: '보완 요청' }).result.id;
  assert.ok(g.edge('NEXT', a, y) && g.edge('NEXT', y, b) && !g.edge('NEXT', a, b) && g.edge('NEXT', b, a));
  k.do(LEAD, 'unit.del', { id: y });
  assert.ok(g.edge('NEXT', a, b) && g.edge('NEXT', b, c));
});

test('화살표를 모두 끊은 묶음은 끊긴 채로 있고, 차례대로 다시 이을 수 있다', () => {
  const { k, g, l4, a, b, c } = base();
  k.do(LEAD, 'flow.unlink', { from: a, to: b });
  k.do(LEAD, 'flow.unlink', { from: b, to: c });
  assert.deepEqual(order(g, l4), []);
  k.do(LEAD, 'flow.reset', { parent: l4 });
  assert.deepEqual(order(g, l4), ['접수>점검', '점검>보고']);
});

test('옮기면 흐름의 순서도 함께 바뀐다', () => {
  const { k, g, l4, a, b, c } = base();
  k.do(LEAD, 'flow.unlink', { from: a, to: b }); k.next(a, b); // 직접 그은 순서로 만든다
  k.do(LEAD, 'unit.place', { id: c, after: a });
  assert.deepEqual(order(g, l4).sort(), ['보고>점검', '접수>보고']);
  k.do(LEAD, 'unit.place', { id: c, after: null });
  assert.deepEqual(order(g, l4).sort(), ['보고>접수', '접수>점검']);
});

test('위치를 옮겨도 단계가 어긋나지 않는다', () => {
  const { k, g, l3, l4, a, b, c } = base();
  k.do(LEAD, 'unit.place', { id: c, after: null });
  assert.deepEqual(kidsOf(g, l4).map((u) => u.id), [c, a, b]);
  k.do(LEAD, 'unit.place', { id: c, after: a });
  assert.deepEqual(kidsOf(g, l4).map((u) => u.id), [a, c, b]);
  assert.throws(() => k.do(LEAD, 'unit.place', { id: a, parent: l3 }), /L4 아래로만/);
});

test('보던 값과 다르면 덮어쓰지 않는다', () => {
  const { k, g, a } = base();
  k.do(SME, 'unit.set', { id: a, props: { name: '제출본 접수' }, was: { name: '접수' } });
  assert.throws(() => k.do(LEAD, 'unit.set', { id: a, props: { name: '접수 확인' }, was: { name: '접수' } }), (e) => e.code === 'conflict' && e.current.name === '제출본 접수');
  assert.equal(g.node(a).name, '제출본 접수');
});

test('현업 확인 → 승인 → 수정 규칙', () => {
  const { k, g, l4, a, b, c } = base();
  for (const x of [a, b, c]) k.org(x, '기획팀');
  assert.deepEqual(k.do(LEAD, 'review.approve', { ids: [a] }).result, { done: 0, skipped: [{ id: a, why: '현업 확인 전' }] });
  k.do(SME, 'review.check', { ids: [l4], deep: true });
  assert.equal(g.node(b).status, 'checked');
  k.do(LEAD, 'unit.set', { id: b, props: { detail: '컨설턴트가 고침' } });
  assert.equal(g.node(b).status, 'draft', '확인된 것을 컨설턴트가 고치면 다시 확인받아야 한다');
  k.do(SME, 'unit.set', { id: a, props: { detail: '현업이 고침' } });
  assert.equal(g.node(a).status, 'checked', '현업이 자기 업무를 고친 것은 확인 상태를 유지한다');
  assert.equal(k.do(LEAD, 'review.approve', { ids: [a] }).result.done, 1);
  assert.throws(() => k.do(SME, 'unit.set', { id: a, props: { name: 'x' } }), /수정 요청을 남겨/);
  assert.throws(() => k.do(LEAD, 'unit.del', { id: l4 }), /승인된 업무가 들어 있어/);
  assert.throws(() => k.do(SME, 'review.approve', { ids: [b] }), (e) => e.code === 'denied');
  k.do(LEAD, 'review.reopen', { ids: [a] });
  assert.equal(g.node(a).status, 'draft');
});

test('수정 요청이 풀리지 않으면 확인도 승인도 되지 않는다', () => {
  const { k, g, a } = base();
  k.org(a, '기획팀');
  const c = k.do(SME, 'comment.add', { on: a, kind: 'fix', body: '메일이 아니라 공유폴더로 받습니다' }).result.id;
  assert.equal(statusOf(g, a), 'fix');
  assert.equal(k.do(SME, 'review.check', { ids: [a] }).result.done, 0);
  k.do(LEAD, 'comment.done', { id: c });
  assert.equal(statusOf(g, a), 'draft');
  assert.equal(k.do(SME, 'review.check', { ids: [a] }).result.done, 1);
});

test('데이터 합치기는 연결과 항목을 모두 옮긴다', () => {
  const { k, g, a, b, c } = base();
  const x = k.io(a, 'out', '부문 계획서'), y = k.io(b, 'in', '부문별 계획서');
  k.io(c, 'share', '부문별 계획서', { access: '수정' });
  k.do(LEAD, 'data.set', { id: x, props: { items: '계정, 금액' } });
  k.do(LEAD, 'data.set', { id: y, props: { items: [{ name: '금액' }, { name: '사유', note: '증감 10% 초과 시' }] } });
  k.do(LEAD, 'data.merge', { from: y, to: x });
  assert.equal(g.node(y), null);
  assert.ok(g.edge('INPUT', x, b) && g.edge('OUTPUT', a, x) && g.edge('SHARES', c, x));
  assert.deepEqual(itemsOf(g.node(x)).map((i) => i.name), ['계정', '금액', '사유']);
  assert.throws(() => k.do(LEAD, 'data.set', { id: k.io(b, 'in', '실적'), props: { name: '부문계획서' } }), /합치기/);
});

test('마지막 연결이 빠진 초안 데이터는 함께 정리되고, 되돌리면 살아난다', () => {
  const { k, g, a } = base();
  const d = k.io(a, 'out', '임시 자료');
  const { ops } = k.do(LEAD, 'io.del', { unit: a, dir: 'out', data: d });
  assert.equal(g.node(d), null);
  assert.equal(undoBlocker(g, ops), '');
  g.apply(invert(ops));
  assert.ok(g.edge('OUTPUT', a, d));
});

test('권한 없는 명령과 잘못된 명령은 그래프를 바꾸지 않는다', () => {
  const { k, g, l3, a } = base();
  const rev = JSON.stringify(g.toJSON());
  for (const [who, cmd, args] of [
    [SME, 'project.set', { props: { name: 'x' } }], [SME, 'unit.add', { parent: null, name: '가치사슬' }], [LEAD, 'unit.add', { parent: a, name: '  ' }],
    [LEAD, 'flow.link', { from: a, to: a }], [LEAD, 'flow.link', { from: l3, to: a }], [LEAD, '없는명령', {}], [LEAD, 'io.add', { unit: a, dir: 'x', name: 'y' }],
    [LEAD, 'unit.set', { id: 'none', props: { name: 'x' } }], [LEAD, 'waive.add', { on: a, rule: 'D2', reason: ' ' }],
  ]) assert.throws(() => k.do(who, cmd, args));
  assert.equal(JSON.stringify(g.toJSON()), rev);
});

test('부서 이름을 이미 있는 이름으로 바꾸면 하나로 합친다', () => {
  const { k, g, a, b } = base();
  k.org(a, '경영기획팀'); k.org(b, '기획팀');
  k.do(LEAD, 'name.set', { id: k.id('기획팀', 'Org'), name: '경영기획팀' });

test('한 업무에 두 이름으로 적힌 부서를 합치면 주관이 남는다', () => {
  const k = new Kit(), { g } = k, l3 = k.path('경영관리 > 경영기획 > 사업계획'), [a, b] = k.kids(l3, ['취합', '확정']);
  k.org(a, '기획 1팀'); k.do(LEAD, 'unit.org', { id: a, name: '경영기획팀', role: '협조' });
  k.org(b, '경영기획팀'); k.do(LEAD, 'unit.org', { id: b, name: '기획 1팀', role: '협조' });
  k.do(LEAD, 'name.set', { id: k.id('기획 1팀', 'Org'), name: '경영기획팀' });
  assert.equal(g.all('Org').length, 1);
  assert.deepEqual([a, b].map((x) => g.outs(x, 'DONE_BY').map((e) => e.role)), [['주관'], ['주관']]);
});
  assert.equal(g.all('Org').length, 1);
  assert.equal(g.to(b, 'DONE_BY')[0].name, '경영기획팀');
});

test('조사는 받침에 맞춘다', () => {
  assert.equal(josa('계획서', '을', '를'), '를');
  assert.equal(josa('지침’', '을', '를'), '을');
  assert.equal(josa('KPI 3', '을', '를'), '을');
  assert.equal(say('‘사업계획서’은(는) ‘지침’을(를) 보고 ‘엑셀’(으)로, 팀(으)로, A사(으)로'), '‘사업계획서’는 ‘지침’을 보고 ‘엑셀’로, 팀으로, A사로');
});

test('쓰는 쪽에서 확인해 둔 데이터라도 만드는 업무가 생기면 만드는 쪽에서 다시 확인한다', () => {
  const k = new Kit(), use = k.path('경영 > 기획 > 사업계획 > 작성 > 전제 정리 > 단가 넣기'), make = k.path('지속 > ESG > 공시 > 계산 > 배출량 계산 > 계수 곱하기');
  const d = k.io(use, 'in', '배출량 실적');
  k.do(LEAD, 'data.set', { id: d, props: { isExternal: true } });
  k.do(SME, 'review.check', { ids: [d] });
  k.do(LEAD, 'review.approve', { ids: [d] });
  assert.equal(k.g.node(d).status, 'approved');
  k.io(make, 'out', '배출량 실적');
  assert.equal(k.g.node(d).status, 'draft');
  assert.equal(k.g.node(d).isExternal, false);
  // 현업이 스스로 만드는 곳을 이으면 방금 한 확인은 그대로 둡니다
  const other = k.io(use, 'in', '작년 배출량');
  k.do(SME, 'review.check', { ids: [other] });
  k.do(SME, 'io.add', { unit: make, dir: 'out', data: other });
  assert.equal(k.g.node(other).status, 'checked');
});

// 업무 셋을 모두 승인해 둔 상태
const sealed = () => {
  const s = base(), { k, l3, l4, a, b, c } = s;
  k.next(a, c, '급한 건');
  const d = k.io(a, 'in', '부문 제출본'), i = k.do(LEAD, 'issue.add', { unit: a, name: '제출이 늦음' }).result.id;
  k.do(LEAD, 'data.set', { id: d, props: { isExternal: true } });
  for (const x of [a, b, c]) k.org(x, '기획팀');
  k.do(SME, 'review.check', { ids: [l3, l4, a, b, c, d] });
  assert.equal(k.do(LEAD, 'review.approve', { ids: [l3, l4, a, b, c, d] }).result.done, 6);
  return { ...s, d, i };
};

test('승인된 업무와 데이터는 어떤 명령으로도 현업이 바꿀 수 없다', () => {
  const { k, g, l4, a, b, c, d, i } = sealed(), before = JSON.stringify(g.toJSON());
  for (const [cmd, args] of [
    ['unit.set', { id: a, props: { effort: '2일' } }], ['unit.org', { id: a, name: '재무팀' }], ['unit.system', { id: a, name: 'ERP' }],
    ['unit.add', { parent: l4, name: '몰래 넣기' }], ['unit.place', { id: c, after: a }], ['unit.del', { id: c }],
    ['flow.link', { from: b, to: a, label: '반려' }], ['flow.unlink', { from: a, to: c }], ['flow.reset', { parent: l4 }],
    ['io.add', { unit: a, dir: 'in', name: '몰래 자료' }], ['io.del', { unit: a, dir: 'in', data: d }],
    ['data.set', { id: d, props: { detail: 'x' } }], ['data.owner', { id: d, name: '재무팀' }], ['data.store', { id: d, name: '공유폴더' }], ['data.del', { id: d }],
    ['issue.add', { unit: a, name: '몰래 문제점' }], ['issue.set', { id: i, props: { name: 'x' } }], ['issue.del', { id: i }],
  ]) assert.throws(() => k.do(SME, cmd, args), (e) => ['locked', 'denied'].includes(e.code), cmd);
  assert.equal(JSON.stringify(g.toJSON()), before);
});

test('초안 업무를 고치면서 옆에 있는 승인된 것을 바꿀 수도 없다', () => {
  const { k, g, l4, a, b, d } = sealed();
  const x = k.do(LEAD, 'unit.add', { parent: l4, name: '새 업무' }).result.id, y = k.io(x, 'in', '새 자료');
  k.do(LEAD, 'io.add', { unit: x, dir: 'share', name: '함께 쓰는 자료' });
  for (const [cmd, args] of [
    ['flow.link', { from: x, to: a }], ['unit.del', { id: x }], ['unit.place', { id: x, after: a }],
    ['io.add', { unit: x, dir: 'out', data: d }], // 만드는 곳이 생기면 데이터의 승인이 풀린다
  ]) assert.throws(() => k.do(SME, cmd, args), (e) => e.code === 'locked', cmd);
  assert.equal(g.node(d).status, 'approved');
  k.do(SME, 'unit.set', { id: x, props: { effort: '1일' } }); // 자기 초안은 고칠 수 있다
  k.do(LEAD, 'io.add', { unit: b, dir: 'in', data: y }); // b는 다시 초안
  k.do(SME, 'review.check', { ids: [b] }); k.do(LEAD, 'review.approve', { ids: [b] });
  assert.throws(() => k.do(SME, 'data.del', { id: y }), (e) => e.code === 'locked', '승인된 업무가 쓰는 데이터');
  k.do(LEAD, 'data.del', { id: y });
  assert.equal(g.node(b).status, 'draft', '컨설턴트가 지우면 쓰던 업무는 다시 확인받는다');
});

test('컨설턴트가 승인된 것의 순서나 문제점을 고치면 그 업무는 다시 초안이 된다', () => {
  const one = sealed();
  one.k.do(LEAD, 'issue.add', { unit: one.a, name: '새 문제점' });
  assert.deepEqual([one.a, one.b].map((x) => one.g.node(x).status), ['draft', 'approved']);
  const two = sealed();
  two.k.do(LEAD, 'issue.del', { id: two.i });
  assert.equal(two.g.node(two.a).status, 'draft');
  const three = sealed();
  three.k.do(LEAD, 'flow.reset', { parent: three.l4 });
  assert.deepEqual([three.a, three.b, three.c].map((x) => three.g.node(x).status), ['draft', 'draft', 'approved'], '화살표가 바뀐 업무만');
});

test('주관 부서를 협조로 다시 적어도 주관이 사라지지 않는다', () => {
  const { k, g, a } = base();
  k.org(a, '재무팀');
  assert.throws(() => k.do(LEAD, 'unit.org', { id: a, name: '재무팀', role: '협조' }), /주관/);
  assert.deepEqual(g.outs(a, 'DONE_BY').map((e) => e.role), ['주관']);
  k.do(LEAD, 'unit.org', { id: a, name: '기획팀', role: '협조' });
  k.do(LEAD, 'unit.org', { id: a, name: '기획팀' }); // 협조하던 부서를 주관으로 올리기
  assert.deepEqual(g.outs(a, 'DONE_BY').map((e) => [g.node(e.to).name, e.role]), [['기획팀', '주관']]);
});

test('시작 계기, 끝나는 조건, 지표, 대기 시간을 고칠 수 있고 이력에 이름이 남는다', () => {
  const k = new Kit(), l3 = k.path('경영 > 기획 > 계획');
  assert.match(k.do(LEAD, 'unit.set', { id: l3, props: { trigger: '9월 첫째 주', finish: '승인본 배포', measure: '기한 지킴', wait: '회신 2주' } }).label, /시작 계기·끝나는 조건·지표·목표·기다리는 시간 고침/);
  assert.deepEqual(['trigger', 'finish', 'measure', 'wait'].map((x) => k.g.node(l3)[x]), ['9월 첫째 주', '승인본 배포', '기한 지킴', '회신 2주']);
});

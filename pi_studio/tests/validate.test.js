import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Kit, LEAD, SME } from './helper.js';
import { check, openFindings, RULES, likeness } from '../core/validate.js';
import { flowOf } from '../core/flow.js';
import { Graph, Tx } from '../core/graph.js';
import { orgOf } from '../core/views.js';

const base = () => {
  const k = new Kit(), l3 = k.path('경영관리 > 경영기획 > 사업계획'), [p, q] = k.kids(l3, ['취합', '확정']), [a, b, c] = k.kids(p, ['제출본 접수', '정합성 점검', '결과 보고']), [d] = k.kids(q, ['최종안 확정하기']);
  return { k, g: k.g, l3, p, q, a, b, c, d };
};
const rules = (g, id) => openFindings(g).filter((f) => f.on === id).map((f) => f.rule).sort();

test('흐름: 끊긴 업무, 갈래 부족, 조건 없는 갈래', () => {
  const { k, g, a, b, c } = base();
  k.do(LEAD, 'flow.unlink', { from: b, to: c });
  k.do(LEAD, 'flow.unlink', { from: a, to: b });
  k.next(a, c);
  assert.ok(rules(g, b).includes('F1'));
  assert.ok(!rules(g, a).includes('F1'));
  k.next(a, b);
  k.do(LEAD, 'unit.set', { id: b, props: { kind: 'decision' } });
  assert.ok(rules(g, b).includes('F2'));
  k.next(b, c, '적합'); k.next(b, a);
  assert.ok(!rules(g, b).includes('F2') && rules(g, b).includes('F3'));
  k.next(b, a, '부적합');
  assert.ok(!rules(g, b).includes('F3'));
});

test('데이터: 출처·사용처·중복 생산·비슷한 이름·앞뒤 뒤바뀜', () => {
  const { k, g, a, b, c, d } = base();
  const x = k.io(a, 'in', '부문 제출본'), y = k.io(c, 'out', '점검 결과표');
  assert.ok(rules(g, x).includes('D1') && rules(g, y).includes('D2'));
  k.do(LEAD, 'data.set', { id: x, props: { isExternal: true } });
  k.do(LEAD, 'data.set', { id: y, props: { isFinal: true } });
  assert.ok(!rules(g, x).includes('D1') && !rules(g, y).includes('D2'));
  k.io(d, 'out', '점검 결과표');
  assert.ok(rules(g, y).includes('D4'));
  const z = k.io(d, 'out', '검토 의견'); k.io(a, 'in', '검토 의견');
  assert.ok(rules(g, z).includes('D7'), '뒤에서 만드는 것을 앞에서 쓴다');
  const [d1, d2] = k.kids(d, ['의견 모으기', '의견 다듬기']); k.io(d1, 'out', '검토 의견'); k.io(d2, 'in', '검토 의견'); k.io(d2, 'out', '검토 의견');
  assert.ok(rules(g, z).includes('D7'), '한 업무 안의 여러 태스크가 만들어도 만드는 곳은 하나다');
  k.io(b, 'in', '검토 의견'); k.io(b, 'out', '검토 의견');
  assert.deepEqual(rules(g, z).filter((r) => /D[47]/.test(r)), ['D7'], '받아서 고쳐 돌려놓는 곳은 만드는 곳으로 세지 않는다');
  k.next(d, a, '재작업');
  assert.ok(!rules(g, z).includes('D7'), '되돌이가 있으면 앞에서 쓰는 것이 자연스럽다');
  k.io(b, 'in', '부문별 제출본');
  assert.ok(rules(g, x).includes('D3'));
});

test('담당·분해·근거 규칙', () => {
  const { k, g, p, a, b } = base();
  assert.ok(rules(g, a).includes('R1') && rules(g, a).includes('S3'));
  k.org(p, '기획팀');
  assert.ok(!rules(g, a).includes('R1'));
  k.kids(a, ['처리']);
  assert.deepEqual(rules(g, a).filter((r) => r.startsWith('S')), ['S2']);
  k.kids(k.id('처리'), ['파일 열기', '값 적기']);
  assert.deepEqual(rules(g, a).filter((r) => r.startsWith('S')), ['S2'], '하나뿐인 태스크가 스텝으로 나뉘어 있어도, 쓸데없는 단계이거나 빠진 태스크가 있다');
  assert.ok(rules(g, k.id('처리')).includes('S5') && rules(g, k.id('처리')).includes('D6'));
  k.do(SME, 'comment.add', { on: b, kind: 'fix', body: '순서가 다릅니다' });
  assert.ok(rules(g, b).includes('E2'));
});

test('목적에 따라 꼭 채울 칸이 달라진다', () => {
  const { k, g, p, a, b } = base();
  const found = () => openFindings(g).find((f) => f.on === p && f.rule === 'N1'), missing = () => found()?.missing;
  assert.deepEqual([missing(), found().also.map((x) => x.name)], [['걸리는 시간'], ['제출본 접수', '정합성 점검', '결과 보고']], '같은 묶음의 빈 칸은 하나로 모은다');
  k.do(LEAD, 'unit.set', { id: b, props: { effort: '1일' } });
  assert.equal(found().also.length, 2);
  k.do(LEAD, 'project.set', { props: { goal: 'automation' } });
  assert.deepEqual(missing(), ['걸리는 시간', '주기나 건수']);
  k.do(LEAD, 'project.set', { props: { goal: 'system' } });
  assert.equal(missing(), undefined);
});

test('예외로 인정하면 열린 발견에서 빠지고 까닭이 남는다', () => {
  const { k, g, c } = base();
  const y = k.io(c, 'out', '대시보드');
  k.do(LEAD, 'waive.add', { on: y, rule: 'D2', reason: '경영진 보고용' });
  assert.ok(!openFindings(g).some((f) => f.on === y && f.rule === 'D2'));
  assert.equal(check(g).find((f) => f.on === y && f.rule === 'D2').waived.reason, '경영진 보고용');
});

test('모든 규칙에 고치는 방법이 있고, 되묻는 질문이 문장으로 나온다', () => {
  for (const [id, r] of Object.entries(RULES)) {
    assert.ok(r.title && r.fix && r.group, id);
    if (r.ask) assert.match(r.ask({ name: '점검', also: [{ name: '점검표' }], missing: ['항목'] }), /[?.]$/);
  }
});

test('비슷한 이름: 같은 뜻의 이름만 잡고, 다른 자료는 건드리지 않는다', () => {
  for (const [a, b] of [['부문 계획서', '부문별 계획서'], ['전년 실적', '전년도 실적'], ['투자 계획', '투자 계획서'], ['KPI 목표', 'KPI 목표표']]) assert.ok(likeness(a, b) >= 0.85, `${a} / ${b}`);
  for (const [a, b] of [['매출 계획', '매출 실적'], ['리스크 등급표', '리스크 등급 기준표'], ['온실가스 배출량 산정표', '온실가스 배출량 실적'], ['인건비 계획', '인력 계획'], ['점검표', '점검 결과표']]) assert.ok(likeness(a, b) < 0.85, `${a} / ${b}`);
});

test('펼친 단계에 따라 순서를 위아래로 옮겨 잇는다', () => {
  const { k, g, l3, p, q, a, b, c, d } = base();
  const pair = (f) => f.edges.map((e) => [e.from, e.to]);
  assert.deepEqual(pair(flowOf(g, l3, 4)), [[p, q]]);
  assert.deepEqual(pair(flowOf(g, l3, 5)).sort(), [[a, b], [b, c], [c, d]].sort());
  // 아래 단계에서 직접 이으면 위에서 내려온 선은 겹쳐 그리지 않는다
  k.next(b, d, '바로 확정');
  assert.deepEqual(pair(flowOf(g, l3, 5)).sort(), [[a, b], [b, c], [b, d]].sort());
  assert.deepEqual(flowOf(g, l3, 5).ends.sort(), [c, d].sort());
  k.next(d, a, '반려');
  const f = flowOf(g, l3, 5);
  assert.deepEqual(f.edges.filter((e) => e.back).map((e) => e.label), ['반려']);
  assert.deepEqual(f.starts, [a]);
});

test('되돌아가기만 하는 재작업은 다음 묶음으로 이어지지 않는다', () => {
  const k = new Kit(), { g } = k, l3 = k.path('경영관리 > 경영기획 > 사업계획'), [p, q] = k.kids(l3, ['조정', '확정']);
  const [make, meet, redo] = k.kids(p, ['손익 작성', '목표를 맞췄는지', '조정안 작성']), [report] = k.kids(q, ['보고서 작성']);
  k.do(LEAD, 'unit.set', { id: meet, props: { kind: 'decision' } });
  k.do(LEAD, 'flow.unlink', { from: meet, to: redo });
  k.next(meet, redo, '미달'); k.next(redo, make, '조정안 반영');
  const f = flowOf(g, l3, 5), pairs = f.edges.map((e) => `${g.node(e.from).name}>${g.node(e.to).name}${e.back ? '(되돌이)' : ''}`);
  assert.ok(!pairs.includes('조정안 작성>보고서 작성'), pairs.join(', '));
  assert.ok(pairs.includes('조정안 작성>손익 작성(되돌이)'));
  // 판단은 되돌아가는 갈래만 적혀 있어도, 적지 않은 나머지 갈래가 다음으로 넘어간다고 본다
  k.do(LEAD, 'flow.unlink', { from: meet, to: redo }); k.do(LEAD, 'unit.del', { id: redo }); k.next(meet, make, '미달');
  assert.ok(flowOf(g, l3, 5).edges.some((e) => e.from === meet && e.to === report && !e.back));
});

test('받아서 고쳐 돌려놓는 곳은 중복 생산으로 보지 않는다', () => {
  const k = new Kit(), { g } = k, l3 = k.path('경영관리 > 경영기획 > 사업계획');
  const [l4] = k.kids(l3, ['취합']), [a, b, c] = k.kids(l4, ['취합 파일 만들기', '단위 맞추기', '다른 팀이 따로 만들기']);
  k.io(a, 'out', '취합 파일'); k.io(b, 'in', '취합 파일'); k.io(b, 'out', '취합 파일');
  const d4 = () => check(g).filter((f) => f.rule === 'D4').map((f) => f.name);
  assert.deepEqual(d4(), []);
  k.io(c, 'out', '취합 파일');
  assert.deepEqual(d4(), ['취합 파일']);
});

test('추정한 스텝은 L5 하나로 모아 묻고, 문장의 조사가 맞는다', () => {
  const { g, a } = base(), tx = new Tx(g);
  const l6 = tx.add('Unit', { name: '메일 접수', level: 6, inferred: true }), l7 = tx.add('Unit', { name: '첨부 저장', level: 7, inferred: true });
  tx.link('HAS', a, l6, { ord: 1 }); tx.link('HAS', l6, l7, { ord: 1 });
  const [f, ...rest] = check(g).filter((x) => x.rule === 'E1');
  assert.deepEqual([f.on, f.also.map((x) => x.name), rest.length], [a, ['메일 접수', '첨부 저장'], 0]);
  assert.equal(RULES.E1.ask(f), '‘제출본 접수’를 할 때 ‘메일 접수’, ‘첨부 저장’도 하시나요? 실제와 다르면 어떻게 하시는지 알려 주세요.');
  assert.equal(RULES.N1.ask({ name: '취합', missing: ['걸리는 시간'], also: [{ name: '정합성 점검' }] }), '‘취합’의 ‘정합성 점검’은 각각 걸리는 시간이 어떻게 되나요?');
});

// 이 화살표만 적었을 때 되돌이로 보는 것
const returnsOf = (g, root, arrows) => {
  const tx = new Tx(g);
  for (const [from, to] of arrows) tx.link('NEXT', from, to, { label: '' });
  return flowOf(g, root, 4).edges.filter((e) => e.back).map((e) => `${g.node(e.from).name}>${g.node(e.to).name}`).sort();
};

test('여러 부서가 나눠 내고 빠진 곳만 다시 받는 흐름: 되돌아가는 화살표만 되돌이로 본다', () => {
  const k = new Kit(), g = k.g, l3 = k.path('가 > 나 > 다'), [ask, a, b, c, check, chase] = k.kids(l3, ['양식 발송', 'A 제출', 'B 제출', 'C 제출', '빠진 자료가 있는지', '독촉', '취합']);
  k.do(LEAD, 'unit.set', { id: check, props: { kind: 'decision' } });
  const back = returnsOf(g, l3, [[check, chase], [check, k.id('취합')], ...[a, b, c].flatMap((x) => [[ask, x], [x, check], [chase, x]])]);
  assert.deepEqual(back, ['독촉>A 제출', '독촉>B 제출', '독촉>C 제출']);
});

test('적힌 차례와 달리 뒤의 업무에서 시작하는 고리는, 시작한 곳으로 돌아오는 화살표가 되돌이다', () => {
  const k = new Kit(), g = k.g, l3 = k.path('가 > 나 > 다'), [start, a, b, c] = k.kids(l3, ['접수', '가공', '검사', '투입']);
  assert.deepEqual(returnsOf(g, l3, [[start, c], [c, a], [a, b], [b, c]]), ['검사>투입']);
});

test('끝나는 길이 없는 되돌이를 찾는다. 다른 갈래가 끝나거나 판단의 갈래가 모자란 것이면 따로 알리지 않는다', () => {
  const draw = (names, list, kind) => {
    const k = new Kit(), ids = k.kids(k.path('경영 > 기획 > 계획 > 단계'), names), tx = new Tx(k.g), id = (n) => ids[names.indexOf(n)];
    for (const [a, b, label = ''] of list) tx.link('NEXT', id(a), id(b), { label });
    if (kind) tx.set(id(kind), { kind: 'decision' });
    return check(k.g).filter((f) => f.rule === 'F4' || f.rule === 'F2').map((f) => [f.rule, k.g.node(f.on).name]);
  };
  const loop = [['취합', '점검'], ['점검', '다시 요청'], ['다시 요청', '취합']];
  assert.deepEqual(draw(['취합', '점검', '다시 요청'], loop), [['F4', '다시 요청']]);
  assert.deepEqual(draw(['취합', '점검', '다시 요청'], loop, '다시 요청'), [['F2', '다시 요청']]);
  assert.deepEqual(draw(['취합', '점검', '다시 요청', '마감'], [...loop, ['점검', '마감', '적합']]), []);
});

test('비슷한 이름 찾기는 데이터가 많아도 빠르고, 하나씩 견준 것과 결과가 같다', () => {
  let s = 7;
  const pick = (list) => { s = (s * 48271) % 2147483647; return list[s % list.length]; };
  const A = ['부문', '부문별', '전년', '전년도', '올해', '사업', '투자', '인력', '매출', '배출량', '협력사', '리스크'], B = ['계획', '실적', '등급', '목표', '점검', '취합', '평가'], C = ['', '서', '표', '안', ' 자료', ' 파일', ' 목록', ' 결과'];
  const names = [...new Set(Array.from({ length: 700 }, () => `${pick(A)} ${pick(B)}${pick(C)}`))], g = new Graph();
  g.apply(names.map((name, i) => ({ op: 'add', t: 'Data', id: `d${i}`, v: { name } })));
  const want = [];
  names.forEach((a, i) => names.slice(i + 1).forEach((b) => { if (likeness(a, b) >= 0.85) want.push([a, b].sort().join('|')); }));
  const got = check(g).filter((f) => f.rule === 'D3').map((f) => [f.name, f.also[0].name].sort().join('|'));
  assert.ok(want.length > 20);
  assert.deepEqual(got.sort(), want.sort());
  const big = new Graph(), word = () => String.fromCharCode(0xac00 + (s = (s * 48271) % 2147483647) % 3000);
  big.apply(Array.from({ length: 2000 }, (_, i) => ({ op: 'add', t: 'Data', id: `d${i}`, v: { name: Array.from({ length: 9 }, word).join('') } })));
  const t = performance.now();
  check(big);
  assert.ok(performance.now() - t < 600, `${Math.round(performance.now() - t)}ms`);
});

test('기준 없는 판단과, 반려됐을 때의 길이 없는 승인을 알린다', () => {
  const k = new Kit(), { g } = k, [p] = k.kids(k.path('경영 > 기획 > 계획'), ['확정']), [a, b, c, d] = k.kids(p, ['보고서 작성', '목표에 맞는지', '사업계획 승인', '승인본 배포']);
  k.do(LEAD, 'unit.set', { id: b, props: { kind: 'decision' } });
  k.next(b, c, '맞음'); k.next(b, a, '모자람');
  assert.ok(rules(g, b).includes('F5'));
  k.do(LEAD, 'unit.set', { id: b, props: { rule: '영업이익률 8% 이상' } });
  assert.ok(!rules(g, b).includes('F5'));
  assert.deepEqual([a, c, d].map((x) => rules(g, x).includes('F6')), [false, true, false], '이름에 승인이 들어 있어도 승인하는 일이 아니면 알리지 않는다');
  k.next(c, a, '부결');
  assert.ok(!rules(g, c).includes('F6'), '되돌아가는 길이 있으면 된다');
  const [e, f, h] = k.kids(k.kids(k.path('경영 > 기획 > 구매'), ['요청'])[0], ['요청서 결재', '승인됐는지', '발주']);
  assert.ok(rules(g, e).includes('F6'));
  k.do(LEAD, 'unit.set', { id: f, props: { kind: 'decision' } });
  assert.ok(!rules(g, e).includes('F6'), '바로 다음에 판단이 있으면 된다');
  assert.ok(h);
});

test('부서가 바뀌는데 넘기는 자료가 없으면 알린다', () => {
  const k = new Kit(), { g } = k, [p] = k.kids(k.path('경영 > 기획 > 계획'), ['취합']), [a, b, c, d] = k.kids(p, ['계획 작성', '접수', '빠진 것이 있는지', '손익 작성']);
  k.org(a, '영업본부'); k.org(b, '기획팀'); k.org(c, '기획팀'); k.org(d, '재무팀');
  k.do(LEAD, 'unit.set', { id: c, props: { kind: 'decision' } });
  const at = () => openFindings(g).filter((f) => f.rule === 'D8').map((f) => [g.node(f.on).name, f.also.map((x) => x.name)]);
  assert.deepEqual(at(), [['계획 작성', ['접수']], ['빠진 것이 있는지', ['손익 작성']]]);
  k.io(a, 'out', '부문 계획서'); k.io(b, 'in', '부문 계획서');
  assert.deepEqual(at(), [['빠진 것이 있는지', ['손익 작성']]]);
  k.io(b, 'out', '취합 파일'); k.io(d, 'in', '취합 파일');
  assert.deepEqual(at(), [], '판단은 자료를 만들지 않으므로 바로 앞 업무가 만든 것까지 본다');
  k.do(LEAD, 'io.del', { unit: a, dir: 'out', data: k.id('부문 계획서', 'Data') });
  k.do(LEAD, 'io.add', { unit: a, dir: 'share', name: '계획 공유 파일', access: '수정' }); k.do(LEAD, 'io.add', { unit: b, dir: 'share', name: '계획 공유 파일' });
  assert.deepEqual(at(), [], '함께 쓰는 파일로 넘기는 것도 넘긴 것이다');
});

test('담당 부서가 답하거나 확인한 적이 없는 업무를 부서마다 하나로 모아 알린다', () => {
  const k = new Kit(), { g } = k, l3 = k.path('경영 > 기획 > 계획'), [p] = k.kids(l3, ['작성']), [a, b, c, d] = k.kids(p, ['지침 배포', '추정 손익 작성', '예산 등록', '이사회 승인']);
  k.org(a, '기획팀'); k.org(b, '재무팀'); k.org(c, '재무팀'); k.org(d, '이사회');
  const at = () => openFindings(g).filter((f) => f.rule === 'R2').map((f) => [g.node(f.on).name, f.org, f.also.map((x) => x.name)]);
  assert.deepEqual(at(), [], '누가 답했는지 모르면 알리지 않는다');
  const iv = k.do(LEAD, 'interview.add', { unit: l3, person: '계획 담당', dept: '기획팀' }).result.id, tx = new Tx(g);
  const q = tx.add('Answer', { ord: 1, slot: 'steps', question: '순서는?' }); tx.link('ASKED', iv, q);
  k.do({ name: '계획 담당(기획팀)', role: 'sme' }, 'answer.set', { id: q, body: '지침을 돌리고 손익을 만듭니다.' });
  assert.deepEqual(at(), [['추정 손익 작성', '재무팀', ['예산 등록']]], '회의체와, 직접 답한 부서는 뺀다');
  k.do({ name: '정재무(재무팀)', role: 'sme' }, 'review.check', { ids: [c] });
  assert.deepEqual(at(), [], '그 부서 사람이 하나라도 확인했으면 된다');
  k.do(LEAD, 'review.reopen', { ids: [c] });
  assert.equal(at().length, 1);
  k.do(LEAD, 'waive.add', { on: b, rule: 'R2', reason: '재무팀과 통화해 확인함' });
  assert.deepEqual(at(), []);
});

test('내부통제 목적이면 기록 없는 승인과, 만든 부서가 스스로 하는 승인을 알린다', () => {
  const k = new Kit(), { g } = k, [p] = k.kids(k.path('경영 > 구매 > 구매 요청'), ['요청']), [a, b, c] = k.kids(p, ['요청서 작성', '요청서 승인', '발주']);
  k.org(p, '구매팀'); k.io(a, 'out', '구매 요청서'); k.io(b, 'in', '구매 요청서');
  const at = () => openFindings(g).filter((f) => /^C/.test(f.rule)).map((f) => [f.rule, g.node(f.on).name]);
  assert.deepEqual(at(), []);
  k.do(LEAD, 'project.set', { props: { goal: 'control' } });
  assert.deepEqual(at(), [['C1', '요청서 승인'], ['C2', '요청서 승인']]);
  k.do(LEAD, 'unit.system', { id: b, name: '그룹웨어' });
  assert.deepEqual(at(), [['C2', '요청서 승인']]);
  k.do(LEAD, 'unit.org', { id: b, name: '재무팀', role: '승인' });
  assert.deepEqual(at(), [], '승인하는 부서가 따로 있으면 된다');
  assert.ok(c);
});

test('회의체와 회사 밖 기관이 하는 일은 L7까지 나누지 않아도 된다', () => {
  const { k, g, a, b, c } = base();
  k.org(a, '투자심의위원회'); k.org(b, '외부 검증기관'); k.org(c, '재무팀');
  assert.deepEqual([a, b, c].map((x) => orgOf(g, x).node.kind), ['회의체', '외부', '부서'], '이름으로 어림한다');
  assert.deepEqual([a, b, c].map((x) => rules(g, x).includes('S3')), [false, false, true]);
  k.do(LEAD, 'name.set', { id: k.id('외부 검증기관', 'Org'), kind: '부서' });
  assert.ok(rules(g, b).includes('S3'), '어림이 틀리면 고칠 수 있다');
  assert.throws(() => k.do(LEAD, 'name.set', { id: k.id('재무팀', 'Org'), kind: '모임' }), /고르세요/);
});

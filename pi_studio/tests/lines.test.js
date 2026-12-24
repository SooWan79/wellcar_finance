import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Kit, LEAD, SME } from './helper.js';
import { applyLines, LineReader, jsonFrom, keyMapOf } from '../core/lines.js';
import { parseOutline } from '../core/outline.js';
import { kidsOf, shortCode, evidenceOf, orgOf, findByName, ioOf, levelCounts, commentsOf } from '../core/views.js';
import { flowOf, siblingLinks } from '../core/flow.js';
import { Tx } from '../core/graph.js';

const start = () => {
  const k = new Kit(), l3 = k.path('경영관리 > 경영기획 > 사업계획');
  const tx = new Tx(k.g), v = tx.add('Interview', { title: '1차' });
  const answers = [1, 2, 3].map((n) => { const a = tx.add('Answer', { ord: n, question: `질문 ${n}`, body: `답 ${n}` }); tx.link('ASKED', v, a); return a; });
  tx.link('ABOUT', v, l3);
  return { k, g: k.g, l3, answers };
};

const SKELETON = [
  { t: 'unit', k: '1', name: '계획 취합', org: '경영기획팀', ev: [1] },
  { t: 'unit', k: '1.1', name: '제출본 접수', ev: [1, 2], sys: ['그룹웨어'], effort: '1일', mode: '수작업' },
  { t: 'unit', k: '1.2', name: '양식 적합 판단', kind: 'decision', ev: [2] },
  { t: 'unit', k: '1.3', name: '정합성 점검', ev: [] },
  { t: 'unit', k: '2', name: '계획 확정', org: '재무팀', ev: [3] },
  { t: 'next', from: '1.2', to: '1.3', label: '적합' },
  { t: 'next', from: '1.2', to: '1.1', label: '부적합' },
  { t: 'in', u: '1.1', d: '부문 제출본', how: '메일', ev: [2] },
  { t: 'out', u: '1.3', d: '점검 결과표' },
  { t: 'share', u: '1.3', d: '계정 기준표', access: '수정', ev: [3] },
  { t: 'data', name: '부문제출본', kind: '엑셀', items: ['계정', '금액', '계정'], owner: '각 부문', store: '공유폴더', ext: false, ev: [2] },
  { t: 'issue', u: '1.1', name: '제출이 늦어 매번 독촉함', kind: '지연·대기', ev: [2] },
];

test('AI 줄을 그래프로 옮긴다: 번호, 부서, 데이터, 근거, 추정 표시', () => {
  const { g, l3, answers } = start();
  const r = applyLines(g, SKELETON, { root: l3, answers });
  assert.deepEqual(r.skipped, []);
  assert.deepEqual(levelCounts(g, l3).slice(4, 6), [2, 3]);
  const recv = findByName(g, 'Unit', '제출본 접수');
  assert.equal(shortCode(g, recv.id), '1.1');
  assert.equal(orgOf(g, recv.id).node.name, '경영기획팀');
  assert.deepEqual(evidenceOf(g, recv.id).map((a) => a.ord), [1, 2]);
  assert.equal(recv.inferred, false);
  assert.equal(findByName(g, 'Unit', '정합성 점검').inferred, true, '근거 답변이 없으면 추정');
  assert.equal(findByName(g, 'Data', '점검 결과표').inferred, true);
  const d = findByName(g, 'Data', '부문 제출본');
  assert.equal(g.all('Data').length, 3, '띄어쓰기만 다른 이름은 같은 데이터');
  assert.deepEqual([d.kind, d.items, g.to(d.id, 'OWNED_BY')[0].name], ['엑셀', '[{"name":"계정"},{"name":"금액"}]', '각 부문']);
  assert.equal(ioOf(g, l3).shared[0].access[0].access, '수정');
});

test('화살표가 일부만 적혀 있으면 빠진 순서를 채운다', () => {
  const { g, l3, answers } = start();
  applyLines(g, SKELETON, { root: l3, answers });
  const id = (n) => findByName(g, 'Unit', n).id;
  assert.ok(g.edge('NEXT', id('제출본 접수'), id('양식 적합 판단')));
  const f = flowOf(g, l3, 5);
  assert.deepEqual(f.edges.filter((e) => e.back).map((e) => e.label), ['부적합']);
  assert.equal(f.cells.length, 4); // L5 3개 + 아직 나누지 않은 L4 1개
  assert.ok(f.edges.some((e) => e.from === id('정합성 점검') && e.to === id('계획 확정')), 'L4끼리의 순서가 L5로 내려온다');
});

test('되돌이 하나만 적혀 있어도 나머지는 차례대로 이어진다', () => {
  const { k, g, l3 } = start();
  const [a, b, c] = k.kids(l3, ['가', '나', '다']);
  for (const e of [...g.outs(a, 'NEXT'), ...g.outs(b, 'NEXT')]) new Tx(g).unlink('NEXT', e.from, e.to);
  new Tx(g).link('NEXT', c, a, { label: '반려' });
  assert.deepEqual(siblingLinks(g, l3).map((l) => [l.a, l.b, l.implied]), [[a, b, true], [b, c, true], [c, a, false]]);
  // 사람이 화살표를 하나 더 그으면 나머지 순서도 함께 적힌다
  k.next(a, c, '긴급');
  assert.ok(g.edge('NEXT', a, b) && g.edge('NEXT', b, c) && g.edge('NEXT', a, c));
  k.do(LEAD, 'flow.unlink', { from: a, to: b });
  assert.ok(!g.edge('NEXT', a, b) && g.edge('NEXT', b, c));
});

test('차례대로 이어진다고 보던 화살표도 끊을 수 있다', () => {
  const { k, g, l3, answers } = start();
  applyLines(g, [{ t: 'unit', k: '1', name: '가', ev: [1] }, { t: 'unit', k: '2', name: '나', ev: [1] }, { t: 'unit', k: '3', name: '다', ev: [1] }], { root: l3, answers });
  const [a, b, c] = kidsOf(g, l3).map((u) => u.id);
  assert.equal(flowOf(g, l3, 4).edges.every((e) => e.implied), true);
  k.do(LEAD, 'flow.unlink', { from: a, to: b });
  assert.deepEqual(flowOf(g, l3, 4).edges.map((e) => [e.from, e.to]), [[b, c]]);
});

test('잘못된 줄은 건너뛰고 까닭을 남긴다', () => {
  const { g, l3 } = start();
  const r = applyLines(g, [
    { t: 'unit', k: '1.1', name: '부모 없음' }, { t: 'unit', k: 'x', name: '번호' }, { t: 'unit', k: '1', name: ' ' }, { t: 'unit', k: '1.1.1.1.1', name: '너무 깊음' },
    { t: 'next', from: '1', to: '2' }, { t: 'in', u: '9', d: 'x' }, { t: 'constructor' }, null, 'text', { t: 'issue', u: '1' }, { t: 'unit', k: '1', name: '정상' }, { t: 'next', from: '1', to: '1' },
  ], { root: l3 });
  assert.equal(r.made.unit, 1);
  assert.equal(r.skipped.length, 11);
  assert.ok(r.skipped.every((s) => s.why));
});

test('다시 분해해도 사람이 확인한 내용은 고치지 않고 제안으로 남긴다', () => {
  const { k, g, l3, answers } = start();
  applyLines(g, SKELETON, { root: l3, answers });
  const recv = findByName(g, 'Unit', '제출본 접수').id, check = findByName(g, 'Unit', '정합성 점검').id;
  k.do(SME, 'review.check', { ids: [recv] });
  const keys = keyMapOf(g, l3);
  const r = applyLines(g, [
    { t: 'set', k: '1.1', name: '다른 이름', effort: '3일', ev: [3] },
    { t: 'set', k: '1.3', effort: '2일', org: '재무팀', ev: [3] },
    { t: 'drop', k: '1' },
    { t: 'unit', k: '1.4', name: '결과 회신', ev: [3] },
  ], { root: l3, answers, keys });
  assert.equal(g.node(recv).name, '제출본 접수');
  assert.match(commentsOf(g, recv)[0].body, /보완 답변 3번에 따른 제안.*다른 이름/);
  assert.deepEqual([g.node(check).effort, g.node(check).inferred, orgOf(g, check).node.name], ['2일', false, '재무팀']);
  assert.ok(g.node(keys.get('1')), '확인된 하위가 있으면 지우지 않는다');
  assert.equal(r.made.unit, 1);
});

test('같은 줄을 두 번 넣어도 늘어나지 않는다', () => {
  const { g, l3, answers } = start();
  applyLines(g, SKELETON, { root: l3, answers });
  const size = [g.nodes.size, g.edges.size];
  applyLines(g, SKELETON, { root: l3, answers });
  assert.deepEqual([g.nodes.size, g.edges.size], size);
});

test('끊긴 응답과 코드 블록, 설명 글이 섞인 응답을 읽는다', () => {
  const seen = [], r = new LineReader((o) => seen.push(o.k));
  for (const part of ['분해 결과입니다.\n```json\n{"t":"unit","k":"1",', '"name":"가"}\n- {"t":"unit","k":"2","name":"나"},\n', '{"t":"unit","k":"3","na']) r.push(part);
  r.end();
  assert.deepEqual(seen, ['1', '2']);
  assert.equal(r.bad, 1);
  assert.deepEqual(jsonFrom('네, 알겠습니다.\n```json\n{"question":"누가 {확인}하나요?","n":{"a":1}}\n```'), { question: '누가 {확인}하나요?', n: { a: 1 } });
  assert.equal(jsonFrom('JSON 없음 {깨짐'), null);
});

test('텍스트로 넣기: 들여쓰기와 기호를 읽어 L7까지 만든다', () => {
  const { g, l3 } = start();
  const { lines, problems } = parseOutline(`
부문 계획 취합 | @경영기획팀
  제출본 접수 | #그룹웨어 | <부문 제출본(메일) | >취합 파일 | 1일 | 수작업 | 주기: 연 1회
    메일에서 내려받기
      첨부 파일 열기
      공유폴더에 저장
    접수 목록 갱신 | =접수 목록(수정)
  양식이 맞는지 판단? | 기준: 필수 칸이 모두 채워짐 | →적합: 정합성 점검, 부적합: 제출본 접수
  정합성 점검 | @협조: 재무팀 | <취합 파일, 전년 실적 | !수기 대조라 오래 걸림
계획 확정 | →반려: 정합성 점검, : 없는 업무
`);
  assert.deepEqual(problems, ['10번째 줄: ‘없는 업무’(이)라는 업무를 찾지 못했습니다']);
  const r = applyLines(g, lines, { root: l3, stated: true });
  assert.deepEqual(r.skipped, []);
  assert.deepEqual(levelCounts(g, l3).slice(4), [2, 3, 2, 2]);
  const recv = findByName(g, 'Unit', '제출본 접수'), dec = findByName(g, 'Unit', '양식이 맞는지 판단');
  assert.deepEqual([recv.effort, recv.mode, recv.freq, recv.inferred], ['1일', '수작업', '연 1회', false]);
  assert.deepEqual([dec.kind, dec.rule], ['decision', '필수 칸이 모두 채워짐']);
  assert.equal(g.edge('INPUT', findByName(g, 'Data', '부문 제출본').id, recv.id).how, '메일');
  const f = flowOf(g, l3, 5);
  assert.deepEqual(f.edges.filter((e) => e.back).map((e) => e.label).sort(), ['반려', '부적합']);
  assert.equal(f.starts.length, 1);
});

test('텍스트로 넣기: 근거 번호는 하위로 이어지고, 문제점 종류를 읽는다', () => {
  const { g, l3, answers } = start();
  const { lines, problems } = parseOutline(`계획 취합 | @경영기획팀 | [1,2]
  제출본 접수 | <부문 제출본(메일) | !지연·대기: 제출이 늦어 매번 독촉함 | !양식 셀이 지워짐
    첨부 내려받기
    폴더에 저장 | []
  정합성 점검 | [3]`);
  assert.deepEqual(problems, []);
  applyLines(g, lines, { root: l3, answers });
  const ev = (n, t = 'Unit') => evidenceOf(g, findByName(g, t, n).id).map((a) => a.ord);
  assert.deepEqual([ev('제출본 접수'), ev('첨부 내려받기'), ev('폴더에 저장'), ev('정합성 점검'), ev('부문 제출본', 'Data')], [[1, 2], [1, 2], [], [3], [1, 2]]);
  assert.equal(findByName(g, 'Unit', '폴더에 저장').inferred, true);
  assert.deepEqual(g.all('Issue').map((i) => [i.name, i.kind]), [['제출이 늦어 매번 독촉함', '지연·대기'], ['양식 셀이 지워짐', '']]);
});

test('되돌아가는 것으로 끝난 업무는 다음 업무로 억지로 잇지 않는다', () => {
  const { g, l3, answers } = start();
  applyLines(g, parseOutline(`손익 계산 | [1]
목표에 맞는지 판단? | →달성: 회의 상정, 미달: 조정
조정 | →: 손익 계산
회의 상정`).lines, { root: l3, answers });
  const f = flowOf(g, l3, 4), name = (x) => g.node(x).name;
  assert.deepEqual(f.edges.map((e) => `${name(e.from)}>${name(e.to)}`).sort(), ['목표에 맞는지 판단>조정', '목표에 맞는지 판단>회의 상정', '손익 계산>목표에 맞는지 판단', '조정>손익 계산'].sort());
});

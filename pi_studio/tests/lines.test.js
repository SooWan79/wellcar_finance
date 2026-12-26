import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Kit, LEAD, SME } from './helper.js';
import { applyLines, LineReader, jsonFrom, keyMapOf } from '../core/lines.js';
import { parseOutline } from '../core/outline.js';
import { kidsOf, shortCode, evidenceOf, orgOf, findByName, levelCounts, commentsOf } from '../core/views.js';
import { ioOf } from '../core/links.js';
import { flowOf, siblingLinks } from '../core/flow.js';
import { Tx } from '../core/graph.js';
import { mapOf } from '../core/map.js';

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
  assert.match(commentsOf(g, recv)[0].body, /답변 3번에 따른 제안.*다른 이름/);
  assert.deepEqual([g.node(check).effort, g.node(check).inferred, orgOf(g, check).node.name], ['2일', false, '재무팀']);
  assert.ok(g.node(keys.get('1')), '확인된 하위가 있으면 지우지 않는다');
  assert.equal(r.made.unit, 1);
});

test('쓰는 쪽에서 먼저 확인한 데이터도, 만드는 업무가 나중에 드러나면 그 답변으로 빈칸을 채운다', () => {
  const { k, g, l3, answers } = start(), use = k.kids(k.path('지속가능경영 > ESG 관리 > 배출량 산정'), ['목표에 반영하기'])[0];
  const d = k.io(use, 'in', '배출량 실적');
  k.do(LEAD, 'data.set', { id: d, props: { isExternal: true } });
  k.do(SME, 'review.check', { ids: [d] });
  const define = { t: 'data', name: '배출량 실적', kind: '엑셀', detail: '사업장별 배출량', items: ['사업장', '배출량'], owner: '지속가능경영팀', ev: [2] };
  applyLines(g, [{ t: 'unit', k: '1', name: '배출량 계산', ev: [1] }, define], { root: l3, answers });
  assert.deepEqual([g.node(d).status, g.node(d).detail, commentsOf(g, d).length], ['checked', '', 1], '만드는 업무가 드러나지 않았으면 확인한 정의를 지킨다');

  applyLines(g, [{ ...define, detail: '사업장이 낸 사용량으로 계산한 배출량' }, { t: 'out', u: '1', d: '배출량 실적', ev: [1] }], { root: l3, answers, keys: keyMapOf(g, l3) });
  const n = g.node(d);
  assert.deepEqual([n.status, n.isExternal, n.kind, n.detail, JSON.parse(n.items).map((x) => x.name), g.to(d, 'OWNED_BY')[0]?.name], ['draft', false, '엑셀', '사업장이 낸 사용량으로 계산한 배출량', ['사업장', '배출량'], '지속가능경영팀']);
  assert.equal(commentsOf(g, d).length, 1, '채운 것을 제안으로 또 남기지 않는다');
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

test('다른 갈래로 이미 지나온 업무에 다시 들어가면 되돌아가는 것으로 본다', () => {
  // 3.2에서 미달이면 3.3(조정) → 3.1로 되돌아가고, 4.2에서 보완이 나와도 3.3으로 되돌아간다
  const k = new Kit(), top = k.path('경영 > 기획 > 계획'), [a, b] = k.kids(top, ['손익', '확정']);
  const [a1, a2, a3] = k.kids(a, ['추정', '맞는지', '조정']), [b1, b2, b3] = k.kids(b, ['보고서', '보완할지', '승인']);
  k.next(a1, a2); k.next(a2, a3, '미달'); k.next(a3, a1); k.next(a2, b1, '달성'); k.next(b1, b2); k.next(b2, a3, '보완'); k.next(b2, b3, '없음');
  const f = flowOf(k.g, top, 5);
  assert.deepEqual(f.edges.filter((e) => e.back).map((e) => `${e.from}>${e.to}`).sort(), [`${a3}>${a1}`, `${b2}>${a3}`].sort());
  assert.deepEqual(f.ends, [b3], '되돌아가기만 하는 조정은 끝이 아니다');
  assert.equal(mapOf(k.g, top, 5).phases.length, 2, '단계가 섞이지 않아 위쪽 띠를 그릴 수 있다');
});

test('적힌 차례와 실제 순서가 다르면 실제 순서를 따른다', () => {
  const draw = (names, list) => { const k = new Kit(), top = k.path('경영 > 기획 > 계획 > 단계'), ids = k.kids(top, names), tx = new Tx(k.g); for (const [a, b, label = ''] of list) tx.link('NEXT', ids[names.indexOf(a)], ids[names.indexOf(b)], { label }); return flowOf(k.g, top, 5).edges.filter((e) => e.back).map((e) => e.label); };
  assert.deepEqual(draw(['처음', '나중', '중간'], [['처음', '중간'], ['중간', '나중'], ['나중', '중간', '다시']]), ['다시']);
  assert.deepEqual(draw(['가', '나', '다', '라'], [['가', '나'], ['가', '다'], ['다', '라'], ['라', '나']]), [], '돌지 않고 모이기만 하면 되돌아가는 것이 아니다');
});

test('업무의 일부만 그려도 전체와 같은 흐름이고, 잘린 선은 이어지는 업무 이름표로 보인다', () => {
  const k = new Kit(), top = k.path('경영 > 기획 > 계획'), [a, b] = k.kids(top, ['손익', '확정']), other = k.path('경영 > 기획 > 예산 편성');
  const [a1, a2, a3] = k.kids(a, ['추정', '맞는지', '조정']), [b1, b2, b3] = k.kids(b, ['보고서', '보완할지', '승인']);
  k.next(a1, a2); k.next(a2, a3, '미달'); k.next(a3, a1); k.next(a2, b1, '달성'); k.next(b1, b2); k.next(b2, a3, '보완'); k.next(b2, b3, '없음'); k.next(b3, other, '예산으로');
  const tell = (root, level = 5) => { const m = mapOf(k.g, root, level), name = new Map(m.boxes.map((x) => [x.id, x.kind === 'away' ? `[${x.name}]` : x.name])); return m.lines.filter((l) => !m.boxes.every((x) => x.kind !== 'away' && x.kind !== 'start' && x.kind !== 'end') && [l.from, l.to].some((id) => ['away', 'start', 'end'].includes(m.boxes.find((x) => x.id === id).kind))).map((l) => `${name.get(l.from)} ${l.back ? '-->' : '->'} ${name.get(l.to)}${l.label ? ` (${l.label})` : ''}`).sort(); };
  assert.deepEqual(tell(a), ['[2.2 보완할지] --> 조정 (보완)', '맞는지 -> [2 확정] (달성)', '시작 -> 추정'].sort());
  assert.deepEqual(tell(b), ['[1.2 맞는지] -> 보고서 (달성)', '보완할지 --> [1.3 조정] (보완)', '승인 -> [예산 편성] (예산으로)'].sort(), '묶음의 가운데에서 오면 어느 업무인지까지 적는다');
  assert.deepEqual(tell(top), ['시작 -> 추정', '승인 -> [예산 편성] (예산으로)'].sort(), '업무 전체에는 다른 업무로 가는 것만 남는다');
  assert.equal(mapOf(k.g, a, 5).boxes.find((x) => x.name === '2 확정').unit, b, '이름표를 누르면 그 업무로 간다');
});

test('텍스트로 넣기: 같은 이름이 여러 번 나와도 따로 만들고, 갈 곳은 같은 묶음에서 먼저 찾는다', () => {
  const { g, l3 } = start();
  const text = `서울
  접수
  검토? | →반려: 접수, 적합: 발송
  발송
부산
  접수
  검토? | →반려: 접수, 적합: 발송
  발송
  검토`;
  const { lines, problems } = parseOutline(text);
  assert.deepEqual(problems, []);
  const r = applyLines(g, lines, { root: l3, stated: true });
  assert.deepEqual([r.made.unit, r.skipped.length], [9, 0]);
  const jumps = g.all('Unit').flatMap((u) => g.outs(u.id, 'NEXT').filter((e) => e.label).map((e) => `${shortCode(g, e.from)}>${shortCode(g, e.to)}`)).sort();
  assert.deepEqual(jumps, ['1.2>1.1', '1.2>1.3', '2.2>2.1', '2.2>2.3']);
  assert.equal(kidsOf(g, keyMapOf(g, l3).get('2')).length, 4, '한 묶음 안의 같은 이름도 하나로 뭉개지 않는다');
  const size = g.nodes.size;
  applyLines(g, parseOutline(text).lines, { root: l3, stated: true });
  assert.equal(g.nodes.size, size, '같은 글을 다시 넣으면 늘어나지 않는다');
  assert.match(parseOutline('가\n  검토\n나\n  검토\n다 | →반려: 검토').problems[0], /‘검토’.*둘 이상/);
});

test('주관 부서가 협조에도 적혀 있으면 주관으로 둔다', () => {
  const { g, l3 } = start();
  applyLines(g, [{ t: 'unit', k: '1', name: '마감', org: '재무팀', with: ['재무팀', '기획팀'] }], { root: l3 });
  assert.deepEqual(g.outs(findByName(g, 'Unit', '마감').id, 'DONE_BY').map((e) => [g.node(e.to).name, e.role]), [['재무팀', '주관'], ['기획팀', '협조']]);
});

test('배열로 묶거나 여러 줄로 펼쳐 쓴 답도 읽는다', () => {
  const read = (text) => { const r = new LineReader(); for (const p of text.match(/[\s\S]{1,7}/g)) r.push(p); return [r.end().map((o) => o.k), r.bad]; };
  assert.deepEqual(read('[{"t":"unit","k":"1","name":"가"},{"t":"unit","k":"2","name":"나 {둘}"}]'), [['1', '2'], 0]);
  assert.deepEqual(read('[\n  {"t":"unit","k":"1"},\n  {"t":"unit","k":"2"}\n]'), [['1', '2'], 0]);
  assert.deepEqual(read('```json\n{\n  "t": "unit",\n  "k": "1"\n}\n{\n  "t": "unit",\n  "k": "2"\n}\n```'), [['1', '2'], 0]);
  assert.deepEqual(read('{"t":"unit","k":"1"}\n{"t":"unit","k":"2",}\n{"t":"unit","k":"3"}'), [['1', '3'], 1], '틀린 줄 하나가 뒤의 줄을 삼키지 않는다');
});

test('업무 전체의 정의와 새 칸(시작 계기, 끝나는 조건, 지표, 대기 시간, 승인 부서)을 읽는다', () => {
  const { k, g, l3, answers } = start();
  const r = applyLines(g, [
    { t: 'whole', trigger: '9월 첫째 주에 전략이 정리되면', finish: '이사회 승인본을 배포하면', measure: '12월 둘째 주 이사회 기한', freq: '연 1회', effort: '3개월', org: '경영기획팀', ev: [1] },
    { t: 'unit', k: '1', name: '계획 취합', wait: '본부 회신 2주', with: ['재무팀'], sign: ['경영기획실장'], ev: [2] },
  ], { root: l3, answers });
  assert.deepEqual(r.skipped, []);
  const u = g.node(l3), one = findByName(g, 'Unit', '계획 취합');
  assert.deepEqual([u.trigger, u.finish, u.measure, u.freq, u.effort], ['9월 첫째 주에 전략이 정리되면', '이사회 승인본을 배포하면', '12월 둘째 주 이사회 기한', '연 1회', '3개월']);
  assert.deepEqual([orgOf(g, l3).node.name, evidenceOf(g, l3).map((a) => a.ord)], ['경영기획팀', [1]]);
  assert.deepEqual([one.wait, g.outs(one.id, 'DONE_BY').map((e) => `${g.node(e.to).name} ${e.role}`)], ['본부 회신 2주', ['재무팀 협조', '경영기획실장 승인']]);
  applyLines(g, [{ t: 'unit', k: '1', name: '계획 취합', org: '총괄팀' }], { root: l3, answers });
  assert.equal(orgOf(g, one.id).node.name, '총괄팀', '협조·승인만 적혀 있던 업무에는 주관 부서를 채운다');
  applyLines(g, [{ t: 'whole', trigger: '다른 계기', finish: '' }], { root: l3, answers });
  assert.equal(u.trigger, '9월 첫째 주에 전략이 정리되면', '이미 적힌 칸은 두고 빈칸만 채운다');
  applyLines(g, [{ t: 'whole', trigger: '10월에 전략이 정리되면', ev: [3] }], { root: l3, answers, patch: true });
  assert.equal(g.node(l3).trigger, '10월에 전략이 정리되면', '보완 답변으로는 고친다');
  k.do(SME, 'review.check', { ids: [l3] });
  applyLines(g, [{ t: 'whole', trigger: '11월에', ev: [3] }], { root: l3, answers, patch: true });
  assert.equal(g.node(l3).trigger, '10월에 전략이 정리되면');
  assert.match(commentsOf(g, l3)[0].body, /시작 계기: 11월에/);
});

test('텍스트로 넣기: 첫 줄에 업무 전체의 정의를 적고, 새 칸을 줄 안에 적는다', () => {
  const { g, l3 } = start();
  const { lines, problems } = parseOutline(`업무 전체 | @경영기획팀 | 계기: 9월에 전략이 정리되면 | 끝: 승인본을 배포하면 | 지표: 이사회 기한 | 주기: 연 1회 | 3개월
계획 취합 | 대기: 본부 회신 2주
  지침서 결재 | @경영기획팀 | @승인:경영기획실장 | @협조:재무팀`);
  assert.deepEqual(problems, []);
  applyLines(g, lines, { root: l3, stated: true });
  const u = g.node(l3), sign = findByName(g, 'Unit', '지침서 결재').id;
  assert.deepEqual([u.trigger, u.finish, u.measure, u.freq, u.effort, orgOf(g, l3).node.name], ['9월에 전략이 정리되면', '승인본을 배포하면', '이사회 기한', '연 1회', '3개월', '경영기획팀']);
  assert.equal(findByName(g, 'Unit', '계획 취합').wait, '본부 회신 2주');
  assert.deepEqual(g.outs(sign, 'DONE_BY').map((e) => `${g.node(e.to).name} ${e.role}`), ['경영기획팀 주관', '재무팀 협조', '경영기획실장 승인']);
  assert.deepEqual(levelCounts(g, l3).slice(4), [1, 1, 0, 0], '‘업무 전체’는 업무로 만들지 않는다');
});

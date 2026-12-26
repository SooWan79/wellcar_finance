// 화면이 쓰는 계산: 글자 폭, 흐름도 그림, 연결도, 앞뒤 업무, 할 일 목록
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Kit, LEAD, SME } from './helper.js';
import { demoGraph } from '../demo/seed/index.js';
import { textWidth, wrap, clip } from '../core/text.js';
import { mapOf, boxShapes, INK } from '../core/map.js';
import { svgOf } from '../core/svg.js';
import { contextOf } from '../core/context.js';
import { rollOf, statusOf, findByName, kidsOf, underIds, usesOf } from '../core/views.js';
import { ioOf, nearOf } from '../core/links.js';
import { todoOf, isMine, mineFirst, processesOf } from '../core/todo.js';
import { noteOf } from '../core/interview.js';
import { signOf } from '../core/words.js';

const demo = demoGraph();
const id = (g, name, type = 'Unit') => findByName(g, type, name).id;

test('글자 폭: 영문은 굵으면 넓고, 줄바꿈한 줄은 칸을 넘지 않는다', () => {
  assert.ok(textWidth('ERP budget', 12, 600) > textWidth('ERP budget', 12));
  assert.equal(textWidth('사업계획', 12, 600), textWidth('사업계획', 12), '한글은 굵기가 달라도 폭이 같은 글꼴');
  assert.equal(textWidth('', 12), 0);
  for (const name of ['부문 계획서 작성·제출', 'ESG 데이터 수집·검증·공시', '아주아주아주아주아주긴이름의업무단위입니다정말로', 'ERP budget upload (monthly)']) {
    const lines = wrap(name, 90, 12, 3);
    assert.ok(lines.length <= 3 && lines.every((l) => textWidth(l, 12) <= 90), `${name}: ${lines}`);
    assert.ok(textWidth(clip(name, 60, 12), 12) <= 60);
  }
  assert.deepEqual(wrap('짧음', 90, 12), ['짧음']);
});

test('들은 내용의 요약은 낱말 가운데에서 끊지 않는다', () => {
  const body = '저희 팀 셋이 총괄하고 사업장 환경안전 담당이 에너지랑 폐기물, 인사팀이 인력 데이터를 줍니다.';
  const note = noteOf(body);
  assert.ok(note.length <= 46 && note.endsWith('…'));
  assert.ok(body.startsWith(note.slice(0, -1)) && /[\s,.]/.test(body[note.length - 1]), note);
  assert.equal(noteOf('매년 9월'), '매년 9월');
});

test('흐름도: 업무 셋을 L4~L7 어느 단계로 펼쳐도 모든 단위가 한 번씩 나오고, 그림이 만들어진다', () => {
  for (const p of processesOf(demo)) for (const level of [4, 5, 6, 7]) {
    const map = mapOf(demo, p.id, level, { data: true }), units = map.boxes.filter((b) => demo.is(b.id, 'Unit'));
    assert.equal(new Set(units.map((b) => b.id)).size, units.length, `${p.name} L${level}`);
    const want = underIds(demo, p.id).filter((x) => demo.node(x).level === level);
    assert.ok(want.every((x) => units.some((b) => b.id === x)), `${p.name} L${level}에서 빠진 업무`);
    const svg = svgOf(map, { project: '시험 <회사> & "가"', levelName: '액티비티', date: '2026-12-24' });
    assert.match(svg, /^<svg [^>]*viewBox/);
    assert.ok(!svg.includes('<회사>') && svg.includes('&lt;회사&gt; &amp;'), '이름의 꺾쇠는 그대로 넣지 않는다');
    assert.ok(!/NaN|undefined|null/.test(svg), `${p.name} L${level} 그림에 빈 값`);
  }
});

test('흐름도 상자: 초안은 형광펜, 승인은 도장, 추정은 점선', () => {
  const k = new Kit(), l3 = k.path('경영 > 기획 > 계획'), [a, b] = k.kids(l3, ['자료 취합', '검토']);
  k.org(l3, '기획팀');
  const shapes = (x) => boxShapes(mapOf(k.g, l3, 4).boxes.find((y) => y.id === x));
  assert.ok(shapes(a).some((s) => s.fill === 'hl'));
  k.do(SME, 'review.check', { ids: [a, b] });
  assert.ok(shapes(a).some((s) => s.stroke === 'blue') && !shapes(a).some((s) => s.fill === 'hl'));
  k.do(SME, 'comment.add', { on: b, kind: 'fix', body: '검토는 하지 않습니다' });
  assert.equal(statusOf(k.g, b), 'fix');
  assert.equal(rollOf(k.g, l3), 'fix', '하위에 수정 요청이 있으면 상위에서도 보인다');
  assert.ok(Object.values(INK).every((c) => /^#[0-9a-f]{6}$/.test(c)));
});

test('확인과 승인은 누가 언제 했는지 남고, 고치면 지워진다', () => {
  const k = new Kit(), l3 = k.path('경영 > 기획 > 계획'), [a] = k.kids(l3, ['자료 취합']);
  k.org(a, '기획팀');
  k.do(SME, 'review.check', { ids: [a] });
  assert.equal(k.g.node(a).checkedBy, SME.name);
  assert.match(k.g.node(a).checkedAt, /^\d{4}-\d\d-\d\dT/);
  k.do(LEAD, 'unit.set', { id: a, props: { effort: '2일' } });
  const n = k.g.node(a);
  assert.equal(n.status, 'draft', '컨설턴트가 고치면 다시 확인을 받는다');
  assert.equal(n.checkedBy || '', '');
});

test('밖에서 받아 고쳐 내보내는 데이터는 Input이기도 하고 Output이기도 하다', () => {
  const k = new Kit(), l3 = k.path('경영 > 기획 > 계획'), [a, b, c] = k.kids(l3, ['제출', '맞추기', '취합']), names = (rows) => rows.map((r) => r.data.name);
  k.io(a, 'out', '부문 계획서'); k.io(b, 'in', '부문 계획서'); k.io(b, 'out', '부문 계획서'); k.io(c, 'in', '부문 계획서');
  const io = ioOf(k.g, b);
  assert.deepEqual([names(io.input), names(io.output), names(io.inner)], [['부문 계획서'], ['부문 계획서'], []]);
  assert.deepEqual(names(ioOf(k.g, l3).inner), ['부문 계획서']);
  const near = nearOf(k.g, b);
  assert.deepEqual([near.before.map((x) => x.unit.id), near.after.map((x) => x.unit.id)], [[a], [c]]);
  assert.ok(near.before[0].implied && near.before[0].data.length === 1);
});

test('앞뒤 업무: 적은 순서와 조건, 되돌아가는 것까지 알려 준다', () => {
  const k = new Kit(), l3 = k.path('경영 > 기획 > 계획'), [a, b, c] = k.kids(l3, ['접수', '맞는지', '취합']);
  k.do(LEAD, 'unit.set', { id: b, props: { kind: 'decision' } });
  k.next(b, a, '안 맞음'); k.next(b, c, '맞음');
  const row = nearOf(k.g, b).after.map((x) => [x.unit.id, x.label, x.back]);
  assert.deepEqual(row.sort(), [[a, '안 맞음', true], [c, '맞음', false]].sort());
});

test('연결도: 상자가 겹치지 않고, 받는 데이터·만든 데이터·함께 쓰는 데이터가 모두 나온다', () => {
  for (const u of demo.all('Unit').filter((x) => x.level >= 3)) {
    const m = contextOf(demo, u.id), io = ioOf(demo, u.id), shared = new Set(io.shared.map((r) => r.data.id));
    const want = new Set([...io.input, ...io.output, ...io.shared].map((r) => r.data.id)), got = m.boxes.filter((b) => b.kind === 'data').map((b) => b.id);
    assert.deepEqual(new Set(got), want, u.name);
    for (const d of shared) assert.equal(got.filter((x) => x === d).length, 1, `${u.name}: 함께 쓰는 것은 한 번만`);
    for (const [i, a] of m.boxes.entries()) {
      assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= m.width + 0.1 && a.y + a.h <= m.height + 0.1, `${u.name}: ‘${a.name}’이 그림 밖`);
      for (const b of m.boxes.slice(i + 1)) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${u.name}: ‘${a.name}’과 ‘${b.name}’이 겹침`);
    }
  }
});

test('연결도: 다른 업무에서 오는 것은 어느 업무인지 적고, 출처를 모르면 모른다고 적는다', () => {
  const plan = contextOf(demo, id(demo, '연간 사업계획 수립'));
  assert.ok(plan.boxes.some((b) => b.kind === 'unit' && b.name === '리스크 센싱·조기경보'));
  const k = new Kit(), l3 = k.path('경영 > 기획 > 계획');
  k.io(l3, 'in', '시장 전망');
  assert.ok(contextOf(k.g, l3).boxes.some((b) => b.kind === 'none' && b.name === '출처 모름'));
  k.do(LEAD, 'data.set', { id: k.id('시장 전망', 'Data'), props: { isExternal: true } });
  assert.ok(contextOf(k.g, l3).boxes.some((b) => b.kind === 'none' && b.name === '범위 밖'));
});

test('할 일: 역할에 따라 다르고, 현업에게는 자기 업무를 먼저 보여 준다', () => {
  const lead = todoOf(demo, { name: '김컨설턴트', role: 'consultant' }), kinds = new Set(lead.map((t) => t.kind));
  assert.ok(kinds.has('fix') && kinds.has('fresh') && kinds.has('approve'), [...kinds].join());
  assert.ok(lead.every((t) => t.text && t.act && t.to[0] && !/은\(는\)|을\(를\)/.test(t.text)));
  const esg = { name: 'ESG 데이터 담당', dept: '지속가능경영팀', role: 'sme' }, mine = todoOf(demo, esg);
  assert.equal(demo.node(mine[0].unit).name, 'ESG 데이터 수집·검증·공시');
  assert.ok(mine.every((t) => !['approve', 'split', 'fix', 'bad'].includes(t.kind)), '현업에게 컨설턴트 일을 시키지 않는다');
  assert.equal(isMine(demo, id(demo, 'ESG 데이터 수집·검증·공시'), esg), true);
  assert.equal(isMine(demo, id(demo, '연간 사업계획 수립'), esg), false);
  assert.equal(mineFirst(demo, processesOf(demo), esg)[0].name, 'ESG 데이터 수집·검증·공시');
  assert.equal(mineFirst(demo, processesOf(demo), { role: 'consultant' })[0].name, '연간 사업계획 수립');
  assert.deepEqual([signOf({ name: '박담당', dept: '재무팀', role: 'sme' }), signOf({ name: '김', dept: '1팀', role: 'consultant' })], ['박담당(재무팀)', '김']);
});

test('예시 자료: 만드는 곳과 쓰는 곳이 하나도 없는 데이터는 없다', () => {
  for (const d of demo.all('Data')) { const u = usesOf(demo, d.id); assert.ok(u.makers.length + u.users.length + u.sharers.length > 0, d.name); }
  assert.ok(kidsOf(demo, id(demo, '연간 사업계획 수립')).length === 4);
});

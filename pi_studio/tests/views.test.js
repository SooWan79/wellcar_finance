import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Kit, LEAD, SME } from './helper.js';
import { codeOf, shortCode, orgOf, isShared, pathOf, search, progressOf, levelCounts, findByName, dataUnder, sheetsOf, rollOf } from '../core/views.js';
import { ioOf, linksOf } from '../core/links.js';
import { run } from '../core/edit.js';
import { processesOf } from '../core/todo.js';
import { demoGraph } from '../demo/seed/index.js';

function two() {
  const k = new Kit();
  const plan = k.path('경영관리 > 경영기획 > 사업계획'), risk = k.path('경영관리 > 리스크관리 > 리스크 센싱');
  const [p1, p2] = k.kids(plan, ['지침 수립', '계획 확정']), [r1] = k.kids(risk, ['등급 평가']);
  const [a, b] = k.kids(p1, ['전망 정리', '지침 작성']), [c] = k.kids(p2, ['최종안 작성']), [d] = k.kids(r1, ['등급 산정']);
  k.io(d, 'out', '리스크 등급표'); k.io(a, 'in', '리스크 등급표');
  k.io(a, 'out', '환경 전망'); k.io(b, 'in', '환경 전망');
  k.io(b, 'out', '계획 지침'); k.io(c, 'in', '계획 지침');
  k.io(a, 'in', '환율 전망'); k.io(c, 'out', '사업계획서');
  return { k, g: k.g, plan, risk, p1, p2, r1, a, b, c, d };
}

test('번호는 상위부터 매기고, L3 안에서는 짧은 번호를 쓴다', () => {
  const { g, plan, p2, c } = two();
  assert.equal(codeOf(g, plan), '1.1.1');
  assert.equal(codeOf(g, c), '1.1.1.2.1');
  assert.equal(shortCode(g, c), '2.1');
  assert.equal(shortCode(g, p2), '2');
  assert.equal(pathOf(g, p2), '경영관리 › 경영기획 › 사업계획 › 계획 확정');
});

test('담당 부서: 직접 적은 것이 먼저, 없으면 상위, 상위에도 없으면 하위에서 많은 쪽', () => {
  const { k, g, p1, a, b, p2 } = two();
  assert.equal(orgOf(g, a), null);
  k.org(a, '기획팀');
  assert.deepEqual([orgOf(g, a).node.name, orgOf(g, a).via], ['기획팀', 'own']);
  assert.deepEqual([orgOf(g, p1).node.name, orgOf(g, p1).via], ['기획팀', 'down']);
  k.org(p1, '전략실');
  assert.deepEqual([orgOf(g, b).node.name, orgOf(g, b).via], ['전략실', 'up']);
  assert.equal(orgOf(g, a).node.name, '기획팀');
  assert.equal(orgOf(g, p2), null);
});

test('협조나 승인만 적힌 업무의 담당은 상위의 주관 부서다', () => {
  const { k, g, p1, a, b, c } = two(), help = (id, name, role) => k.do(LEAD, 'unit.org', { id, name, role });
  k.org(p1, '기획팀'); help(a, '재무팀', '협조'); help(b, '기획실장', '승인'); help(c, '이사회', '승인');
  assert.deepEqual([a, b].map((x) => orgOf(g, x).node.name), ['기획팀', '기획팀']);
  assert.equal(orgOf(g, c), null, '승인하는 곳만 알면 누가 하는 일인지는 아직 모르는 것이다');
  k.org(a, '전략실');
  assert.equal(orgOf(g, a).node.name, '전략실');
});

test('하위의 데이터를 모아 상위의 Input·Output·안에서만 도는 데이터를 가른다', () => {
  const { g, p1, plan } = two();
  const names = (rows) => rows.map((r) => r.data.name).sort();
  const p = ioOf(g, p1);
  assert.deepEqual(names(p.input), ['리스크 등급표', '환율 전망']);
  assert.deepEqual(names(p.output), ['계획 지침']);
  assert.deepEqual(names(p.inner), ['환경 전망']);
  const all = ioOf(g, plan);
  assert.deepEqual(names(all.inner), ['계획 지침', '환경 전망']);
  assert.deepEqual(names(all.output), ['사업계획서']);
});

test('연결 업무: 한 업무의 Output이 다른 업무의 Input이면 이어진다', () => {
  const { g, plan, risk, p1, p2 } = two();
  assert.deepEqual(linksOf(g, plan).before.map((x) => [x.unit.id, x.data.map((d) => d.name)]), [[risk, ['리스크 등급표']]]);
  assert.deepEqual(linksOf(g, risk).after.map((x) => x.unit.id), [plan]);
  assert.deepEqual(linksOf(g, p1).after.map((x) => x.unit.id), [p2]);
  assert.deepEqual(linksOf(g, plan).outsideIn.map((d) => d.name), ['환율 전망']);
  assert.deepEqual(linksOf(g, plan).finalOut.map((d) => d.name), ['사업계획서']);
});

test('공유 데이터: 정의한 것과, 두 업무(L3) 이상이 쓰는 것', () => {
  const { k, g, a } = two();
  assert.equal(isShared(g, k.id('리스크 등급표', 'Data')), true);
  assert.equal(isShared(g, k.id('환경 전망', 'Data')), false);
  k.io(a, 'share', '환경 전망', { access: '수정' });
  assert.equal(isShared(g, k.id('환경 전망', 'Data')), true);
  assert.equal(ioOf(g, a).shared[0].access[0].access, '수정');
});

test('이름 찾기는 띄어쓰기와 가운뎃점을 무시한다', () => {
  const { g } = two();
  assert.equal(findByName(g, 'Data', '리스크등급표').name, '리스크 등급표');
  assert.equal(findByName(g, 'Data', '  '), null);
  assert.deepEqual(search(g, '지침').map((n) => n.name).sort(), ['계획 지침', '지침 수립', '지침 작성']);
});

test('진행 상태와 단계별 개수', () => {
  const { k, g, plan, a } = two();
  k.do(LEAD, 'review.check', { ids: [a] });
  const p = progressOf(g, plan);
  assert.equal(p.checked, 1);
  assert.equal(p.total, 6 + 4); // L3 1 + L4 2 + L5 3, 데이터 4 (리스크 등급표는 만든 쪽인 리스크 센싱에서 검토)
  assert.deepEqual(dataUnder(g, plan).map((d) => d.name).sort(), ['계획 지침', '사업계획서', '환경 전망', '환율 전망']);
  assert.deepEqual(levelCounts(g, plan).slice(3, 6), [1, 2, 3]);
});

test('검토표를 한 장씩 모두 확인하면 남는 초안이 없다', () => {
  const g = demoGraph();
  for (const p of processesOf(g)) {
    const sheets = sheetsOf(g, p.id), seen = sheets.flatMap((s) => s.items);
    assert.equal(sheets[0].unit, p.id, '맨 앞은 업무 개요');
    assert.equal(new Set(seen).size, seen.length, '한 항목은 한 장에만 있다');
    assert.equal(seen.length, progressOf(g, p.id).total);
    for (const s of sheets) run(g, LEAD, 'review.reopen', { ids: s.items });
    for (const c of g.all('Comment')) if (!c.done) run(g, LEAD, 'comment.done', { id: c.id });
    for (const s of sheets) run(g, SME, 'review.check', { ids: s.items });
    assert.deepEqual([progressOf(g, p.id).draft, rollOf(g, p.id)], [0, 'checked']);
  }
});

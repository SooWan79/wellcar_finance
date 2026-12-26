import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoLog, demoGraph } from '../demo/seed/index.js';
import { Studio } from '../core/studio.js';
import { memoryBackend } from '../server/store/memory.js';
import { openFindings, check } from '../core/validate.js';
import { progressOf, levelCounts, findByName, evidenceOf, underIds, statusOf, rollOf } from '../core/views.js';
import { linksOf } from '../core/links.js';
import { flowOf } from '../core/flow.js';
import { answersOf, pendingOf } from '../core/interview.js';
import { freshAnswers } from '../core/studio.js';

const g = demoGraph();
const L3 = (name) => findByName(g, 'Unit', name).id;
const plan = L3('연간 사업계획 수립'), risk = L3('리스크 센싱·조기경보'), esg = L3('ESG 데이터 수집·검증·공시');

test('예시 자료는 만들 때마다 같고, 이력을 다시 실행하면 같은 그래프가 된다', async () => {
  assert.deepEqual(demoLog(), demoLog());
  const studio = await Studio.open(await memoryBackend().open('p1'));
  await studio.replay(demoLog());
  assert.deepEqual(studio.g.toJSON(), g.toJSON());
  assert.equal(studio.seq, demoLog().length);
  const [last] = await studio.history({ limit: 1 });
  assert.match(last.label, /승인/);
  assert.equal(last.at, demoLog().at(-1).at);
});

test('세 업무가 모두 L7까지 나뉘고 서로 데이터로 이어진다', () => {
  for (const id of [plan, risk, esg]) { const c = levelCounts(g, id); for (const l of [4, 5, 6, 7]) assert.ok(c[l] >= 4, `${g.node(id).name} L${l} ${c[l]}개`); }
  const names = (list) => list.map((x) => `${x.unit.name}: ${x.data.map((d) => d.name).sort().join(', ')}`).sort();
  assert.deepEqual(names(linksOf(g, plan).before), ['ESG 데이터 수집·검증·공시: 탄소 배출량 실적', '리스크 센싱·조기경보: 리스크 등급표']);
  assert.deepEqual(names(linksOf(g, risk).before), ['ESG 데이터 수집·검증·공시: ESG 규제 요구사항, 협력사 ESG 평가 결과']);
  assert.deepEqual(names(linksOf(g, esg).before), ['연간 사업계획 수립: 본부별 KPI 목표표']);
});

test('사업계획은 승인까지 끝났고 남은 문제가 없다', () => {
  const p = progressOf(g, plan);
  assert.equal(p.approved, p.total);
  assert.deepEqual(openFindings(g, plan), []);
  assert.deepEqual(g.from(plan, 'ABOUT').map((v) => v.dept), ['경영기획팀', '본부', '재무팀'], '자료를 내고 손익을 맡은 부서의 말도 들었다');
  assert.equal(new Set(underIds(g, plan).map((id) => g.node(id).checkedBy)).size, 3, '부서마다 자기가 맡은 업무를 확인했다');
});

test('리스크 업무에는 네 가지 상태와 풀리지 않은 의견이 섞여 있다', () => {
  const p = progressOf(g, risk);
  for (const k of ['draft', 'checked', 'approved', 'fix']) assert.ok(p[k] > 0, k);
  assert.deepEqual(check(g).filter((f) => f.waived).map((f) => `${f.rule} ${f.name}`), ['D7 관찰 목록', 'S3 대응 실행']);
  assert.ok(openFindings(g, risk).some((f) => f.rule === 'D5' && f.name === '키워드 목록'));
  const first = findByName(g, 'Unit', '신호 수집').id;
  assert.equal(rollOf(g, first), 'approved');
  assert.deepEqual(openFindings(g, first), [], '승인한 묶음에는 남은 문제가 없다');
});

test('ESG 업무는 막 나눈 상태라 초안뿐이고, 고칠 곳과 보완 질문이 남아 있다', () => {
  const p = progressOf(g, esg);
  assert.equal(p.draft, p.total);
  const rules = new Set(openFindings(g, esg).map((f) => f.rule));
  for (const r of ['D1', 'D3', 'D5', 'D6', 'F2', 'R1', 'S3', 'E1', 'N1']) assert.ok(rules.has(r), r);
  const iv = g.from(esg, 'ABOUT')[0].id;
  assert.equal(pendingOf(g, iv).length, 3);
  assert.equal(freshAnswers(g, esg).length, 2);
});

test('추정이 아닌 업무에는 모두 근거 답변이 있고, 흐름도를 그릴 수 있다', () => {
  for (const id of [plan, risk, esg]) {
    const answers = new Set(g.from(id, 'ABOUT').flatMap((v) => answersOf(g, v.id).map((a) => a.id)));
    for (const u of underIds(g, id).slice(1)) {
      const ev = evidenceOf(g, u);
      assert.ok(g.node(u).inferred || ev.length, g.node(u).name);
      assert.ok(ev.every((a) => answers.has(a.id)), g.node(u).name);
    }
    for (const level of [4, 5, 6, 7]) { const f = flowOf(g, id, level); assert.ok(f.cells.length > 3 && f.starts.length && f.ends.length, `${g.node(id).name} L${level}`); }
  }
  assert.equal(statusOf(g, findByName(g, 'Unit', '협의회에 올리기').id), 'fix');
});

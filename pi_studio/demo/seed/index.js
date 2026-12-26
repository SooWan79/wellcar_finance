// 데모 프로젝트 만들기: 가상의 제조회사 A사의 업무 3건을 서로 다른 검토 단계로 넣습니다.
//   연간 사업계획 수립 — 승인까지 끝남 / 리스크 센싱·조기경보 — 의견을 주고받는 중 / ESG 데이터 — 막 나눈 직후
// 서버의 ‘예시 프로젝트’와 브라우저 데모가 같은 이력을 처음부터 다시 실행해 만듭니다.
import { Graph } from '../../core/graph.js';
import { signOf } from '../../core/words.js';
import { Seeder, LEAD, dataLines } from './common.js';
import * as plan from './plan.js';
import * as risk from './risk.js';
import * as esg from './esg.js';

export { LEAD };

const effortLines = (rows) => rows.map(([k, effort, n, wait]) => ({ t: 'set', k, effort, ...(wait ? { wait } : {}), ev: [n] }));

function build() {
  const g = new Graph(), s = new Seeder(g, '2026-11-30T00:10:00Z');
  const say = (who, on, kind, body, type = 'Unit') => s.do(who, 'comment.add', { on: s.id(on, type), kind, body }).id;
  s.do(LEAD, 'project.set', { props: {
    name: 'A사 업무 재설계 (예시)', client: 'A사 (가상의 제조회사)', goal: 'redesign',
    scope: '경영기획, 리스크관리, ESG 관리에서 업무를 하나씩 골라 지금 일하는 방식을 L7까지 그리고, 업무 사이에 오가는 데이터를 정리합니다.',
  } });

  // 인터뷰와 첫 분해
  const p = s.interview(plan.interview);
  s.outline(p, plan.outline, 'AI가 ‘연간 사업계획 수립’을 L7까지 나눔', dataLines(plan.data));
  s.start('2026-12-02T00:30:00Z');
  s.follow(p, plan.follow);
  s.lines(p, [...effortLines(plan.effort), ...plan.more], `AI가 보완 답변 ${plan.follow.length}개를 반영함`, { patch: true });

  // 자료를 내는 본부와 손익을 맡은 재무팀에도 짧게 물어, 추정했던 일을 답변으로 바꿉니다
  s.start('2026-12-03T01:00:00Z');
  const others = plan.others.map((o) => {
    const v = s.interview(o);
    s.lines(v, [...o.proves.map(([k, n]) => ({ t: 'set', k, ev: [n] })), ...o.add], `AI가 ${o.dept}의 답변 ${o.answers.length}개를 반영함`, { patch: true });
    return v;
  });
  for (const [head, effect, idea] of plan.issues) s.do(LEAD, 'issue.set', { id: g.all('Issue').find((x) => x.name.startsWith(head)).id, props: { effect, idea } });

  s.start('2026-12-07T01:00:00Z');
  const r = s.interview(risk.interview);
  s.outline(r, risk.outline, 'AI가 ‘리스크 센싱·조기경보’를 L7까지 나눔', dataLines(risk.data));
  s.start('2026-12-09T05:00:00Z');
  s.follow(r, risk.follow);
  s.lines(r, effortLines(risk.effort), `AI가 보완 답변 ${risk.follow.length}개를 반영함`, { patch: true });

  // 사업계획: 맡은 부서가 자기 업무를 확인하고 주관 부서가 전체를 확인 → 수정 요청 하나를 고쳐 다시 확인
  s.start('2026-12-10T01:00:00Z');
  others.forEach((v, i) => s.do(v.by, 'review.check', { ids: plan.review.mine[i].map((x) => s.id(x)), deep: true }));
  const fix = say(p.by, plan.review.fix[0], 'fix', plan.review.fix[1]);
  s.do(p.by, 'review.check', { ids: [p.unit], deep: true });
  s.start('2026-12-11T00:40:00Z');
  s.do(LEAD, 'unit.set', { id: s.id(plan.review.fix[0]), props: { rule: plan.review.rule } });
  s.do(LEAD, 'comment.done', { id: fix });
  s.do(p.by, 'review.check', { ids: [p.unit], deep: true });

  // 리스크: 앞부분은 승인, 가운데는 현업 확인, 뒷부분은 의견이 남음
  s.start('2026-12-14T02:00:00Z');
  const R = risk.review, ids = (names) => names.map((x) => s.id(x));
  for (const [name, dept, on, effort] of R.senders) {
    const who = { name: signOf({ name, dept, role: 'sme' }), role: 'sme' };
    s.do(who, 'unit.set', { id: s.id(on), props: { effort } });
    s.do(who, 'review.check', { ids: [s.id(on)], deep: true });
  }
  const seen = say(r.by, R.fixed.on, 'fix', R.fixed.body);
  s.do(r.by, 'review.check', { ids: ids(R.first), deep: true });
  for (const [on, body] of R.open) say(r.by, on, 'fix', body);
  s.start('2026-12-15T00:30:00Z');
  s.do(LEAD, 'unit.set', { id: s.id(R.fixed.on), props: { freq: R.fixed.freq } });
  s.do(LEAD, 'comment.done', { id: seen });
  s.do(r.by, 'review.check', { ids: ids(R.then), deep: true });
  say(LEAD, R.ask[0], 'ask', R.ask[1], 'Data');
  say(LEAD, R.note[0], 'note', R.note[1]);
  for (const [on, type, rule, reason] of R.waive) s.do(LEAD, 'waive.add', { on: s.id(on, type), rule, reason });
  s.do(LEAD, 'review.approve', { ids: ids(R.approve), deep: true });

  // ESG: 막 나눴고 보완 질문이 오가는 중
  s.start('2026-12-21T00:20:00Z');
  const e = s.interview(esg.interview);
  s.outline(e, esg.outline, 'AI가 ‘ESG 데이터 수집·검증·공시’를 L7까지 나눔', dataLines(esg.data));
  s.follow(e, esg.follow, { used: false });

  // 사업계획이 받아 쓰는 두 자료의 출처까지 이어진 뒤 승인
  s.start('2026-12-22T06:00:00Z');
  s.do(LEAD, 'review.approve', { ids: [p.unit], deep: true });
  return s;
}

// 만들 때마다 달라지는 id를 차례 번호로 바꿉니다. 데모 안의 주소가 늘 같은 것을 가리키게 하려는 것입니다.
function renumber(log) {
  const names = new Map([['project', 'project']]), count = {};
  for (const { ops } of log) for (const o of ops) if (o.op === 'add' && !names.has(o.id)) { const c = o.id[0]; count[c] = (count[c] || 0) + 1; names.set(o.id, `${c}${count[c]}`); }
  const to = (id) => names.get(id) || id;
  const slot = (v) => (v?.slot?.includes(':') ? { ...v, slot: v.slot.replace(/:(.*)$/, (_, id) => `:${to(id)}`) } : v);
  return log.map((c) => ({ ...c, ops: c.ops.map((o) => ({ ...o, ...(o.id ? { id: to(o.id) } : {}), ...(o.from ? { from: to(o.from), to: to(o.to) } : {}), ...(o.v ? { v: slot(o.v) } : {}) })) }));
}

// [{ at, author, role, label, ops }] — 이 차례대로 적용하면 데모 프로젝트가 됩니다.
export const demoLog = () => renumber(build().log);
export const demoGraph = () => { const g = new Graph(); for (const c of demoLog()) g.apply(c.ops); return g; };

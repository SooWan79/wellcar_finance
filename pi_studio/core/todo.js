// 지금 할 일. 역할에 따라 다음에 손댈 것을 업무마다 모아 줍니다.
import { kidIds, codeOf, progressOf, levelCounts, underIds, dataUnder, statusOf, commentsOf } from './views.js';
import { openFindings, blockersOf } from './validate.js';
import { freshAnswers } from './studio.js';
import { answersOf, pendingOf, readCoverage, readyToSplit, coverageRate } from './interview.js';
import { say } from './words.js';

export const processesOf = (g) => g.all('Unit').filter((u) => u.level === 3).sort((a, b) => codeOf(g, a.id).localeCompare(codeOf(g, b.id), 'en', { numeric: true }));
export const interviewsOf = (g, l3) => g.from(l3, 'ABOUT').filter((n) => n.t === 'Interview').sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));

// 현업 본인의 업무인지: 이름이나 부서가 인터뷰에 적힌 분과 같으면 그 업무를 앞에 세웁니다.
export const isMine = (g, l3, who) => who.role === 'sme' && interviewsOf(g, l3).some((v) => (v.person && v.person === who.name) || (v.dept && v.dept === who.dept));
export const mineFirst = (g, list, who) => (who.role === 'sme' ? [...list].sort((a, b) => isMine(g, b.id, who) - isMine(g, a.id, who)) : list);

// 프로젝트 목록에 보일 요약
export function summaryOf(g) {
  const found = openFindings(g), count = (level) => found.filter((f) => f.level === level).length;
  return { goal: g.node('project')?.goal || '', ...progressOf(g), levels: levelCounts(g), errors: count('error'), warns: count('warn') };
}

// { kind, unit, text, act, to: [화면, 대상, 조건], weight }
export function todoOf(g, who) {
  const lead = who.role !== 'sme', goal = g.node('project')?.goal || 'redesign', out = [];
  let rest = 0;
  const add = (kind, unit, text, act, to, weight) => out.push({ key: `${kind}:${unit.id}`, kind, unit: unit.id, text: say(text), act, to, weight: weight + rest });
  for (const p of processesOf(g)) {
    rest = lead || isMine(g, p.id, who) ? 0 : 10;
    const talks = interviewsOf(g, p.id).filter((v) => v.status !== 'done'), split = kidIds(g, p.id).length > 0, c = progressOf(g, p.id);
    for (const v of talks) {
      const wait = pendingOf(g, v.id).length, cover = readCoverage(v);
      if (!answersOf(g, v.id).length) add('talk', p, `‘${p.name}’ 인터뷰를 시작하세요.`, '인터뷰 시작', ['talk', v.id], 1);
      else if (wait && (!lead || !split)) add('answer', p, `‘${p.name}’에 답을 기다리는 질문이 ${wait}개 있습니다.`, '답하기', ['talk', v.id], 1);
      else if (lead && !split && readyToSplit(goal, cover)) add('split', p, `‘${p.name}’ 인터뷰를 ${Math.round(coverageRate(goal, cover) * 100)}% 파악했습니다. 이제 업무를 나눌 수 있습니다.`, '업무 나누기', ['talk', v.id], 2);
    }
    if (!talks.length && !split && lead) add('new', p, `‘${p.name}’은(는) 아직 인터뷰가 없습니다.`, '인터뷰 만들기', ['talk', '', { unit: p.id }], 3);
    if (!split) continue;
    const asks = [...underIds(g, p.id), ...dataUnder(g, p.id).map((d) => d.id)].flatMap((id) => commentsOf(g, id)).filter((x) => x.kind === 'ask' && !x.done && (x.role === 'sme') === lead);
    if (asks.length) add('ask', p, `‘${p.name}’에 ${lead ? '현업' : '컨설턴트'}의 질문이 ${asks.length}개 있습니다.`, '질문 보기', ['review', p.id, { tab: 'notes' }], 2);
    if (lead) {
      const fresh = freshAnswers(g, p.id).length, bad = openFindings(g, p.id).filter((f) => f.level === 'error' && f.rule !== 'E2').length;
      if (fresh) add('fresh', p, `‘${p.name}’의 새 보완 답변 ${fresh}개를 아직 반영하지 않았습니다.`, '반영하기', ['talk', talks[0]?.id || interviewsOf(g, p.id)[0]?.id], 2);
      if (c.fix) add('fix', p, `‘${p.name}’에 현업의 수정 요청이 ${c.fix}건 있습니다.`, '고치기', ['review', p.id, { tab: 'notes' }], 1);
      if (bad) add('bad', p, `‘${p.name}’의 검증에서 승인을 막는 오류가 ${bad}건 나왔습니다.`, '오류 보기', ['review', p.id, { tab: 'check' }], 3);
      const stop = blockersOf(g), ripe = [...underIds(g, p.id).filter((id) => g.node(id).level > 3), ...dataUnder(g, p.id).map((d) => d.id)].filter((id) => statusOf(g, id) === 'checked' && !stop.has(id)).length;
      if (ripe) add('approve', p, `‘${p.name}’에서 현업이 확인한 ${ripe}건을 승인할 수 있습니다.`, '승인하기', ['review', p.id, { only: 'checked' }], 4);
    } else if (c.draft) add('check', p, `‘${p.name}’에 확인할 내용이 ${c.draft}건 있습니다.`, '확인하기', ['review', p.id], 2);
  }
  return out.sort((a, b) => a.weight - b.weight);
}

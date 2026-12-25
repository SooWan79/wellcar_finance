// 심층 분석 화면의 경로
import { z } from 'zod';
import { audit, myCodes, ndjson, readBody, router, scopeCodes } from '../kit.ts';
import type { AgentEvent } from '../contract.ts';
import { badRequest } from '../../context.ts';
import { scopeLabel } from '../../scope.ts';
import { getSetting } from '../../sys/schema.ts';
import { BOOK } from '../../agent/books/index.ts';
import * as S from '../../services/reports.ts';

export const agent = router();

const body = z.object({ goal: z.string().trim().min(2, '무엇을 살펴볼지 두 글자 이상 적어 주세요.').max(1000, '목표는 1,000자 안에서 적어 주세요.'), playbook: z.string().max(40).nullish(), scope: z.string().max(40).nullish() });

agent.get('/playbooks', (c) => { scopeCodes(c); return c.json(S.playbooks()); });

agent.post('/', async (c) => {
  const b = await readBody(c, body);
  const [ctx, user, tree] = [c.get('ctx'), c.get('user'), c.get('tree')];
  if (b.playbook && !Object.hasOwn(BOOK, b.playbook)) throw badRequest('찾는 조사 절차가 없습니다.');
  const scope = b.scope || 'ALL';
  const codes = scopeCodes(c, scope);
  const mine = myCodes(c);
  const at = (list: string[]) => tree.filter((e) => list.includes(e.entity_code));
  return ndjson<AgentEvent>(c, async (send, signal) => {
    const made = await S.investigate(ctx, { goal: b.goal, book: b.playbook, entities: at(codes), visible: at(mine), scope, label: scopeLabel(tree, user, scope, getSetting(ctx.sys, 'groupName', '우리 그룹')), author: user.name, emit: send, signal });
    // 화면을 닫았거나 멈춘 조사는 남기지 않는다
    if (signal.aborted) return;
    S.saveReport(ctx.sys, user.id, made);
    audit(c, '심층 분석', made.report.title, { 보고서: made.report.id, 목표: made.report.goal, 범위: made.report.scope_label, 엔진: made.report.engine });
    send({ t: 'report', report: { ...made.report, mine: true } });
  });
});

agent.get('/reports', (c) => c.json(S.listReports(c.get('ctx'), c.get('tree'), c.get('user'))));
agent.get('/reports/:id', (c) => c.json(S.readReport(c.get('ctx'), c.get('tree'), c.get('user'), c.req.param('id'))));
agent.delete('/reports/:id', (c) => {
  const r = S.removeReport(c.get('ctx'), c.get('tree'), c.get('user'), c.req.param('id'));
  audit(c, '심층 분석 보고서 지우기', r.title, { 보고서: r.id });
  return c.json({ ok: true });
});

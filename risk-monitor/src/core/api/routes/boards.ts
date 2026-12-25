// 내 대시보드 화면의 경로
import { z } from 'zod';
import { audit, ndjson, readBody, router, scopeCodes } from '../kit.ts';
import type { AgentEvent } from '../contract.ts';
import { CHART_TYPES } from '../../agent/chart.ts';
import { seesPii } from '../../services/pii.ts';
import * as S from '../../services/boards.ts';
import type { ChartType } from '../../types.ts';

export const boards = router();

const name = z.string().trim().min(1, '대시보드 이름을 적어 주세요.').max(60, '이름은 60자 안에서 적어 주세요.');
const col = z.string().max(100);
const chart = z.object({
  type: z.enum(CHART_TYPES as [ChartType, ...ChartType[]]), title: z.string().max(100).optional(), x: col.optional(), y: z.array(col).max(8).optional(), series: col.optional(),
  format: z.enum(['text', 'krw', 'num', 'int', 'pct', 'date', 'datetime', 'month', 'days', 'hours']).optional(),
});
const widget = z.object({ id: z.string().max(40).default(''), title: z.string().trim().min(1, '위젯 제목을 적어 주세요.').max(80), note: z.string().max(200).optional(), sql: z.string().trim().min(1, 'SQL을 적어 주세요.').max(20_000), chart, size: z.enum(['s', 'm', 'l']) });
const widgets = z.array(widget).max(S.MAX_WIDGETS, `위젯은 ${S.MAX_WIDGETS}개까지 둘 수 있습니다.`);

boards.get('/', (c) => c.json(S.listBoards(c.get('ctx'), c.get('user'))));

boards.post('/', async (c) => {
  const b = await readBody(c, z.object({ name, from: z.string().max(60).nullish(), widgets: widgets.optional() }));
  const r = await S.createBoard(c.get('ctx'), c.get('user'), scopeCodes(c), b);
  audit(c, '대시보드 만들기', r.name, { 대시보드: r.id, ...(b.from ? { 원본: b.from } : {}) });
  return c.json(r);
});

boards.post('/build', async (c) => {
  const b = await readBody(c, z.object({ goal: z.string().trim().min(2, '무엇을 보고 싶은지 두 글자 이상 적어 주세요.').max(1000, '목표는 1,000자 안에서 적어 주세요.'), scope: z.string().max(40).nullish() }));
  const codes = scopeCodes(c, b.scope || 'ALL');
  const entities = c.get('tree').filter((e) => codes.includes(e.entity_code));
  return ndjson<AgentEvent>(c, async (send, signal) => {
    const board = await S.buildBoard(c.get('ctx'), { goal: b.goal, entities, user: c.get('user'), send, signal });
    audit(c, '대시보드 만들기', board.name, { 대시보드: board.id, 목표: b.goal });
    send({ t: 'board', board });
  });
});

boards.put('/:id', async (c) => {
  const b = await readBody(c, z.object({ name: name.optional(), shared: z.boolean().optional(), widgets: widgets.optional() }));
  const r = await S.changeBoard(c.get('ctx'), c.get('user'), scopeCodes(c), c.req.param('id'), b);
  audit(c, '대시보드 바꾸기', r.name, { 대시보드: r.id, ...(b.shared === undefined ? {} : { 공유: b.shared }), ...(b.widgets ? { 위젯: r.widgets.length } : {}) });
  return c.json(r);
});

boards.delete('/:id', (c) => {
  const r = S.removeBoard(c.get('ctx'), c.get('user'), c.req.param('id'));
  audit(c, '대시보드 지우기', r.name, { 대시보드: r.id });
  return c.json({ ok: true });
});

boards.get('/:id/data', async (c) => c.json(await S.boardData(c.get('ctx'), c.get('user'), scopeCodes(c), c.req.param('id'), seesPii(c.get('ctx'), c.get('user')))));

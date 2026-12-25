// 리스크 라이브러리 경로
import { z } from 'zod';
import { allow, audit, myCodes, readBody, router } from '../kit.ts';
import { createRisk, findCustom, libraryItems, removeRisk, updateRisk } from '../../services/library.ts';
import type { RiskInput } from '../../services/library.ts';

export const library = router();

// 값의 뜻과 길이는 services/library.ts가 우리말로 따진다. 여기서는 모양과 크기만 본다
const text = z.string({ error: '글자로 적어 주세요.' }).max(2000, '한 칸에 2,000자까지 적을 수 있습니다.');
const list = z.array(text, { error: '목록으로 보내 주세요.' }).max(100, '목록에는 100개까지 넣을 수 있습니다.');
const number = z.number({ error: '1부터 5까지의 정수로 적어 주세요.' });
const body = z.object({
  name: text, statement: text, type: text, industries: list, chains: list, process: text, subprocess: text.default(''), causes: list, impacts: list, likelihood: number, impact: number,
  controls: z.array(z.object({ name: text, type: z.enum(['예방', '적발'], '예방이나 적발 가운데 골라 주세요.'), method: z.enum(['자동', '수동'], '자동이나 수동 가운데 골라 주세요.') })).max(20, '통제는 20개까지 적을 수 있습니다.').default([]),
  indicators: list.default([]), detectors: list.default([]), regulations: list.default([]), overseas: z.boolean().optional(), countries: list.optional(), domestic: z.boolean().optional(),
}) as unknown as z.ZodType<RiskInput>;

library.get('/', (c) => c.json(libraryItems(c.get('ctx'), myCodes(c))));

library.post('/', allow('library.edit'), async (c) => {
  const r = createRisk(c.get('ctx'), await readBody(c, body), c.get('user').id);
  audit(c, '라이브러리 추가', r.name, { 번호: r.id, 지표: [...r.indicators, ...r.detectors] });
  return c.json(r);
});

library.put('/:id', allow('library.edit'), async (c) => {
  const old = findCustom(c.get('ctx'), c.req.param('id'));
  const r = updateRisk(c.get('ctx'), old, await readBody(c, body), c.get('tree'), myCodes(c));
  audit(c, '라이브러리 수정', r.name, { 번호: r.id, 전: old, 후: r });
  return c.json(r);
});

library.delete('/:id', allow('library.edit'), (c) => {
  const r = findCustom(c.get('ctx'), c.req.param('id'));
  removeRisk(c.get('ctx'), r.id, c.get('tree'), myCodes(c));
  audit(c, '라이브러리 삭제', r.name, { 번호: r.id, 내용: r });
  return c.json({ ok: true });
});

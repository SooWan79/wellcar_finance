// 법인 관리 화면의 경로
import { z } from 'zod';
import { allow, audit, readBody, router, scopeCodes } from '../kit.ts';
import type { EntityRow } from '../contract.ts';
import * as S from '../../services/entities.ts';

export const entities = router();

const word = z.string().max(200, '200자 안으로 적어 주세요.').nullish();
const num = z.number().nullish();
// 값의 뜻은 서비스에서 확인하고 여기서는 모양만 본다. 정해진 목록에 있는 값인지도 서비스가 본다
const body = z.object({
  entity_code: word, entity_name: word, short_name: word, entity_type: word, parent_code: word, country: word, country_name: word, currency: word, industry: word, erp_system: word,
  ownership_pct: num, timezone: word, approval_limit_krw: num, materiality_krw: num, status: word,
}) as unknown as z.ZodType<S.EntityInput>;

entities.get('/', (c) => {
  const codes = new Set(scopeCodes(c));
  return c.json(S.entityRows(c.get('ctx'), c.get('tree').filter((e) => codes.has(e.entity_code))));
});

entities.post('/', allow('entity.edit'), async (c) => {
  const row = S.createEntity(c.get('ctx'), c.get('user'), await readBody(c, body));
  audit(c, '법인 등록', row.entity_name, { 법인: row.entity_code, '상위 법인': row.parent_code, '운영 상태': row.status });
  return c.json(row);
});

entities.put('/:code', allow('entity.edit'), async (c) => {
  const change = S.updateEntity(c.get('ctx'), c.get('user'), c.req.param('code'), await readBody(c, body));
  const trace = S.entityTrace(c.get('ctx'), change);
  if (trace) audit(c, '법인 수정', change.after.entity_name, trace);
  return c.json({ ...change.row, ...(change.access ? { access: change.access } : {}) } satisfies EntityRow);
});

entities.delete('/:code', allow('entity.edit'), (c) => {
  const { entity, users } = S.removeEntity(c.get('ctx'), c.get('user'), c.req.param('code'));
  audit(c, '법인 삭제', entity.entity_name, { 법인: entity.entity_code, ...(users.length ? { '담당 범위에서 뺀 사람': users.map((u) => u.name) } : {}) });
  return c.json({ ok: true });
});

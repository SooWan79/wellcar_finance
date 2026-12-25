// AI 탐지기, 탐지 성능, 실행 기록의 경로. /api 바로 아래에 붙는다
import { z } from 'zod';
import { allow, assertEntity, audit, myCodes, ndjson, readBody, router, scopeCodes } from '../kit.ts';
import type { RunEvent } from '../contract.ts';
import { runSummaries } from '../../services/session.ts';
import { listDetectors, reserveRun, saveDetector } from '../../services/detectors.ts';
import { performanceOf } from '../../services/performance.ts';
import { preview } from '../../services/preview.ts';
import { assertTarget, params } from './indicators.ts';

export const detectors = router();

detectors.get('/detectors', (c) => c.json(listDetectors(c.get('ctx'), c.get('tree'), c.get('user'), scopeCodes(c))));
detectors.get('/detectors/performance', (c) => c.json(performanceOf(c.get('ctx'), c.get('tree'), scopeCodes(c))));

detectors.put('/detectors/:id/config', allow('indicator.edit'), async (c) => {
  const { entity_code: entity, ...patch } = await readBody(c, z.object({ entity_code: z.string().min(1).max(40), enabled: z.boolean().optional(), params: params.optional(), reset: z.boolean().optional() }));
  assertTarget(c, entity);
  const [ctx, tree, user, id] = [c.get('ctx'), c.get('tree'), c.get('user'), c.req.param('id')];
  const { name, changes } = saveDetector(ctx, tree, user, id, entity, patch);
  if (changes.length) audit(c, patch.reset ? '탐지기 기준 되돌리기' : '탐지기 기준 변경', `${id} ${name}`, { 법인: entity === '*' ? '그룹 공통' : entity, 변경: changes });
  return c.json(listDetectors(ctx, tree, user, scopeCodes(c), id)[0]);
});

detectors.post('/detectors/:id/preview', allow('indicator.edit'), async (c) => {
  const { entity_code: entity, ...patch } = await readBody(c, z.object({ entity_code: z.string().min(1).max(40), enabled: z.boolean().optional(), params: params.optional() }));
  assertTarget(c, entity);
  return c.json(await preview(c.get('ctx'), { kind: 'detector', tree: c.get('tree'), user: c.get('user'), id: c.req.param('id'), entity, patch }));
});

detectors.get('/runs', (c) => c.json(runSummaries(c.get('ctx'), c.get('tree'), c.get('user'))));

detectors.post('/runs', allow('run'), async (c) => {
  const b = await readBody(c, z.object({ codes: z.array(z.string().max(40)).max(500).optional(), only: z.array(z.string().max(40)).max(500).optional() }));
  for (const code of b.codes ?? []) assertEntity(c, code);
  const run = reserveRun(c.get('ctx'), c.get('tree'), c.get('user'), b.codes ?? myCodes(c), b.only);
  audit(c, '탐지 실행', null, { 법인: b.codes ?? '볼 수 있는 모든 법인', ...(b.only?.length ? { 지표: b.only } : {}) });
  // 화면을 닫아도 탐지는 끝까지 한다
  return ndjson<RunEvent>(c, (send) => run(send));
});

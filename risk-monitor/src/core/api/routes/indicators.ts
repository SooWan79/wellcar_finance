// 리스크 지표 화면의 경로
import { z } from 'zod';
import { allow, assertEntity, audit, readBody, router, scopeCodes } from '../kit.ts';
import type { Ctx } from '../kit.ts';
import { conflict, forbidden } from '../../context.ts';
import type { ProcessCode, Severity } from '../../types.ts';
import * as S from '../../services/indicators.ts';
import { runningSince } from '../../services/detectors.ts';
import { preview } from '../../services/preview.ts';

export const indicators = router();

const PROCESSES = ['P2P', 'O2C', 'R2R', 'INV', 'TRY', 'HRM', 'CRD', 'ITG', 'CTR', 'CMP', 'EHS', 'SUB'] as const satisfies readonly ProcessCode[];
export const params = z.record(z.string().max(60), z.union([z.number(), z.array(z.string().max(200)).max(100)]));
const entity_code = z.string().min(1).max(40);
const change = z.object({ entity_code, enabled: z.boolean().optional(), params: params.optional(), thresholds: z.object({ warn: z.number(), alert: z.number(), critical: z.number() }).partial().optional() });
const setting = change.extend({ severity: z.number().int().min(1, '심각도는 1부터 4까지입니다.').max(4, '심각도는 1부터 4까지입니다.').optional(), reset: z.boolean().optional() });
const text = (label: string, min: number, max: number) => z.string().trim().min(min, `${label} ${min}자 이상 적어 주세요.`).max(max, `${label} ${max}자 안으로 적어 주세요.`);
const created = z.object({
  name: text('지표 이름을', 2, 60), process: z.enum(PROCESSES, '업무 프로세스를 골라 주세요.'), severity: z.number().int().min(1).max(4).transform((n) => n as Severity),
  sql: text('SQL을', 1, 20_000), logic: text('무엇을 찾는 지표인지', 5, 500), entities: z.array(entity_code).min(1, '법인을 하나 이상 골라 주세요.').max(500), question: z.string().trim().max(1000).nullish(),
});

/** 기준을 바꿀 수 있는 법인인지. '*'는 그룹 공통이라 모든 법인에 영향을 준다 */
export function assertTarget(c: Ctx, code: string): void {
  if (code !== '*') { assertEntity(c, code); return; }
  if (!S.seesAll(c.get('tree'), c.get('user'))) throw forbidden('그룹 공통 기준은 모든 법인을 볼 수 있는 사람만 바꿀 수 있습니다. 맡은 법인을 골라 바꿔 주세요.');
}
const detail = (c: Ctx, id: string) => S.indicatorDetail(c.get('ctx'), c.get('tree'), c.get('user'), id, scopeCodes(c));
const idOf = (c: Ctx): string => c.req.param('id') ?? '';

indicators.get('/', (c) => c.json(S.listIndicators(c.get('ctx'), c.get('tree'), c.get('user'), scopeCodes(c))));
indicators.get('/:id', (c) => c.json(detail(c, idOf(c))));

indicators.put('/:id/config', allow('indicator.edit'), async (c) => {
  const { entity_code: entity, ...patch } = await readBody(c, setting);
  assertTarget(c, entity);
  const { name, changes } = S.saveIndicator(c.get('ctx'), c.get('tree'), c.get('user'), idOf(c), entity, patch);
  if (changes.length) audit(c, patch.reset ? '지표 기준 되돌리기' : '지표 기준 변경', `${idOf(c)} ${name}`, { 법인: entity === '*' ? '그룹 공통' : entity, 변경: changes });
  return c.json(detail(c, idOf(c)));
});

indicators.post('/:id/preview', allow('indicator.edit'), async (c) => {
  const { entity_code: entity, ...patch } = await readBody(c, change);
  assertTarget(c, entity);
  return c.json(await preview(c.get('ctx'), { kind: 'indicator', tree: c.get('tree'), user: c.get('user'), id: idOf(c), entity, patch }));
});

indicators.post('/', allow('indicator.edit'), async (c) => {
  const b = await readBody(c, created as z.ZodType<S.NewIndicator>);
  for (const e of b.entities) assertTarget(c, e);
  const { id, matched } = await S.createIndicator(c.get('ctx'), c.get('tree'), c.get('user'), b);
  audit(c, '지표 만들기', `${id} ${b.name}`, { 법인: b.entities, 질문: b.question ?? null });
  return c.json({ ...detail(c, id), matched });
});

indicators.delete('/:id', allow('indicator.edit'), (c) => {
  const [ctx, tree, user] = [c.get('ctx'), c.get('tree'), c.get('user')];
  if (!S.canRemove(ctx, tree, user, idOf(c))) throw forbidden('이 지표를 만든 사람이나 시스템 관리자만 지울 수 있습니다.');
  // 돌고 있는 탐지는 지우기 전의 지표 목록으로 알림을 다시 만들 수 있다
  if (runningSince(ctx)) throw conflict('탐지가 도는 동안에는 지표를 지울 수 없습니다. 끝난 뒤에 다시 시도해 주세요.');
  const { name, closed, kept } = S.removeIndicator(ctx, tree, user, idOf(c));
  audit(c, '지표 삭제', `${idOf(c)} ${name}`, { 닫은알림: closed, 남긴알림: kept });
  return c.json({ ok: true, closed, kept });
});

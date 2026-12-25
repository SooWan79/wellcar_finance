// 회사별 리스크 Pool 경로
import { z } from 'zod';
import { allow, assertEntity, audit, readBody, router, scopeCodes } from '../kit.ts';
import type { Ctx } from '../kit.ts';
import type { EntityNode, PoolChange, PoolImportResult, PoolImportRow } from '../contract.ts';
import * as S from '../../services/pool.ts';

export const pool = router();

const target = (c: Ctx): EntityNode => assertEntity(c, c.req.param('entity') ?? '');
const show = (c: Ctx, e: EntityNode, change?: PoolChange) => S.poolView(c.get('ctx'), c.get('tree'), e, c.get('user'), change);
/** 작업 기록. 바뀐 것이 없으면 남기지 않는다 */
function trace(c: Ctx, action: string, e: EntityNode, d: PoolChange, more: Record<string, unknown>): void {
  if (d.added || d.updated || d.removed) audit(c, action, e.entity_name, { 법인: e.entity_code, ...more, 추가: d.added, 수정: d.updated, 삭제: d.removed, 켜짐: d.on.map((x) => x.id), 꺼짐: d.off.map((x) => x.id) });
}
const ids = z.array(z.string().max(60)).min(1, '리스크를 하나 이상 골라 주세요.').max(500, '한 번에 500개까지 고를 수 있습니다.');

pool.get('/', (c) => c.json(S.summaries(c.get('ctx'), c.get('tree'), scopeCodes(c))));
pool.get('/:entity', (c) => c.json(show(c, target(c))));
pool.get('/:entity/recommend', (c) => c.json(S.recommend(c.get('ctx'), c.get('tree'), target(c))));

pool.post('/:entity/add', allow('pool.edit'), async (c) => {
  const e = target(c);
  const b = await readBody(c, z.object({ riskIds: ids, source: z.enum(S.ADD_SOURCES, `${S.ADD_SOURCES.join(', ')} 가운데 하나여야 합니다.`).optional() }));
  const d = S.addRisks(c.get('ctx'), c.get('tree'), e, c.get('user'), b.riskIds, b.source ?? '직접');
  trace(c, 'Pool 담기', e, d, { 리스크: b.riskIds });
  return c.json(show(c, e, d));
});

pool.post('/:entity/copy', allow('pool.edit'), async (c) => {
  const e = target(c);
  const b = await readBody(c, z.object({ from: z.string().max(60), mode: z.enum(['merge', 'replace'], 'merge나 replace여야 합니다.') }));
  const from = assertEntity(c, b.from);
  const d = S.copyPool(c.get('ctx'), c.get('tree'), e, c.get('user'), from, b.mode);
  trace(c, 'Pool 복사', e, d, { 원본: from.entity_code, 방식: b.mode === 'merge' ? '없는 것만' : '모두 바꿈' });
  return c.json(show(c, e, d));
});

pool.post('/:entity/import', allow('pool.edit'), async (c) => {
  const e = target(c);
  const long = '한 칸에 적은 글이 너무 깁니다.';
  const score = z.union([z.number(), z.string().max(2000)], '숫자로 적어 주세요.').nullish();
  // 행마다 까닭을 알려 주려고 여기서는 모양만 보고 값은 서비스가 따진다
  const row: z.ZodType<PoolImportRow> = z.object({ risk_id: z.string().max(2000, long), likelihood: score, impact: score, note: z.string().max(40_000, long).nullish(), status: z.string().max(2000, long).nullish() });
  const b = await readBody(c, z.object({ rows: z.array(row).min(1, '올릴 행이 없습니다.').max(100_000, '행이 너무 많습니다.') }));
  const { change, ...r } = S.importRows(c.get('ctx'), c.get('tree'), e, c.get('user'), b.rows);
  trace(c, 'Pool 엑셀 올리기', e, change, { 행: b.rows.length, 오류: r.errors?.length ?? 0, 모르는번호: r.unknown.length });
  return c.json({ view: show(c, e, change), ...r } satisfies PoolImportResult);
});

pool.put('/:entity/:riskId', allow('pool.edit'), async (c) => {
  const e = target(c);
  const n = z.number({ error: '1부터 5까지의 정수로 적어 주세요.' }).optional();
  const b = await readBody(c, z.object({ status: z.enum(['적용', '제외'], '적용이나 제외여야 합니다.').optional(), likelihood: n, impact: n, owner_id: z.string().max(100).nullish(), note: z.string().max(5000, '너무 깁니다.').nullish() }));
  const riskId = c.req.param('riskId');
  const r = S.updateItem(c.get('ctx'), c.get('tree'), e, riskId, b);
  trace(c, 'Pool 수정', e, r.change, { 리스크: riskId, 전: r.before, 후: r.after });
  return c.json(show(c, e, r.change));
});

pool.delete('/:entity', allow('pool.edit'), async (c) => {
  const e = target(c);
  const b = await readBody(c, z.object({ riskIds: ids }));
  const d = S.removeItems(c.get('ctx'), c.get('tree'), e, b.riskIds);
  trace(c, 'Pool 빼기', e, d, { 리스크: b.riskIds });
  return c.json(show(c, e, d));
});

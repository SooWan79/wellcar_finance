// 가상 자료에서만 쓰는 기능. 새 거래를 한 건씩 넣어 바로 점검하고, 자료를 처음 상태로 되돌린다.
import { z } from 'zod';
import { allow, audit, myCodes, ndjson, readBody, router } from '../kit.ts';
import type { AlertItem, LiveItem } from '../contract.ts';
import type { AppContext } from '../../context.ts';
import { ApiError, conflict, notFound } from '../../context.ts';
import { applyLive, isApplied } from '../../demo/live.ts';
import { LIVE_EVENTS } from '../../demo/scenarios.ts';
import { alertItems } from '../../services/alert-items.ts';
import { runningSince } from '../../services/detectors.ts';

export const demo = router();

/** 넣고 점검하는 일과 되돌리는 일이 겹치지 않게 지금 하는 일을 적어 둔다 */
const doing = new WeakMap<AppContext, { live: number; reset: boolean }>();
const stateOf = (ctx: AppContext): { live: number; reset: boolean } => { const s = doing.get(ctx) ?? { live: 0, reset: false }; doing.set(ctx, s); return s; };

demo.use(async (c, next) => {
  if (!c.get('ctx').demoData) throw notFound();
  await next();
});

demo.get('/live', (c) => {
  const { mart } = c.get('ctx');
  const mine = new Set(myCodes(c));
  const names = new Map(c.get('tree').map((e) => [e.entity_code, e.short_name]));
  return c.json(LIVE_EVENTS.filter((e) => mine.has(e.entity)).map((e): LiveItem => ({ id: e.id, entity_code: e.entity, short_name: names.get(e.entity) ?? e.entity, title: e.title, story: e.story, done: isApplied(mart, e.id) })));
});

demo.post('/live', allow('alert.act'), async (c) => {
  const ctx = c.get('ctx');
  const { id } = await readBody(c, z.object({ id: z.string().max(20) }));
  const event = LIVE_EVENTS.find((e) => e.id === id);
  if (!event || !myCodes(c).includes(event.entity)) throw notFound('준비된 거래를 찾지 못했습니다.');
  const state = stateOf(ctx);
  if (state.reset) throw conflict('자료를 처음 상태로 되돌리는 중입니다. 끝난 뒤 다시 눌러 주세요.');
  if (isApplied(ctx.mart, id)) throw conflict('이미 넣은 거래입니다. 다시 보려면 관리자가 자료를 처음 상태로 되돌려야 합니다.');

  const known = new Set(ctx.mart.all<{ id: string }>('SELECT alert_id AS id FROM risk_alerts WHERE entity_code = :e', { e: event.entity }).map((r) => r.id));
  // 확인부터 넣기까지 쉬는 곳이 없어 두 번 눌러도 한 번만 들어간다
  const put = applyLive(ctx.mart, id, { today: ctx.today(), now: ctx.now() });
  audit(c, '데모 거래 넣기', id, { entity: event.entity, title: event.title });
  state.live += 1;
  try {
    await ctx.detect({ trigger: '데모', codes: [event.entity], by: c.get('user') });
  } catch (e) {
    console.error(e);
    throw new ApiError(500, '거래는 넣었지만 점검을 마치지 못했습니다. 다음 점검 때 알림이 나옵니다.', 'detect');
  } finally { state.live -= 1; }

  const fresh = ctx.mart.all<{ id: string }>('SELECT alert_id AS id FROM risk_alerts WHERE entity_code = :e', { e: event.entity }).map((r) => r.id).filter((x) => !known.has(x));
  const alerts: AlertItem[] = alertItems(ctx, { codes: [event.entity], where: 'a.alert_id IN (SELECT value FROM json_each(:fresh))', params: { fresh: JSON.stringify(fresh) } });
  // 방금 넣은 거래를 가리키는 알림이 먼저 보이게 한다. 나머지는 우선순위 순서 그대로다
  const first = (a: AlertItem): number => (a.indicator_id === put.indicator ? 0 : a.ref_id === put.ref_id ? 1 : 2);
  return c.json({ alerts: alerts.sort((a, b) => first(a) - first(b)) });
});

demo.post('/reset', allow('setting.edit'), (c) => {
  const ctx = c.get('ctx');
  const state = stateOf(ctx);
  if (!ctx.resetDemo) throw notFound();
  if (state.reset) throw conflict('이미 처음 상태로 되돌리는 중입니다.');
  if (state.live || runningSince(ctx)) throw conflict('점검이 도는 중입니다. 끝난 뒤 다시 눌러 주세요.');
  state.reset = true;
  return ndjson<{ t: 'progress'; done: number; total: number; label: string } | { t: 'done' }>(c, async (send) => {
    try {
      await ctx.resetDemo?.((p) => send({ t: 'progress', ...p }));
      // 작업 기록도 함께 지워지므로 끝난 뒤에 남긴다
      audit(c, '데모 자료 초기화');
      send({ t: 'done' });
    } finally { state.reset = false; }
  });
});

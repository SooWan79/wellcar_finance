// 심어 둔 이상거래를 정말 찾는지 정답(_truth)과 견준다.
// 규칙은 심은 건을 빠짐없이 찾고 그 밖의 것은 찾지 않아야 한다. AI는 심은 건 대부분을 찾아야 하고, 규칙이 못 잡는 건을 잡아야 한다.
// 달력이 바뀌어도 맞는지 보려고 월말, 설날 앞, 윤년처럼 까다로운 날로도 돌린다. 날짜를 더 보려면 RM_TRUTH_DAYS=2027-01-04,2027-06-30 을 붙인다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openNodeDb } from '../src/core/db/node.ts';
import { bootDemo } from '../src/core/demo/boot.ts';
import { DETECTORS } from '../src/core/detect/catalog.ts';
import { DetectConfig } from '../src/core/detect/config.ts';
import { runDetection } from '../src/core/detect/engine.ts';
import { getSetting } from '../src/core/sys/schema.ts';
import { entityTree } from '../src/core/scope.ts';
import { isDue } from '../src/server/scheduler.ts';

const DAYS = [...new Set(['2026-12-24', '2027-02-01', '2028-02-29', ...(process.env.RM_TRUTH_DAYS?.split(',') ?? [])])];
/** 심은 건 가운데 AI가 찾아야 하는 최소 비율 */
const AI_RECALL = 0.9;
/** AI 알림 가운데 어느 이야기에도 없는 거래의 최대 비율. 실제로도 사람이 보고 넘길 만한 특이한 건이 섞인다 */
const AI_EXTRA = 0.3;

interface Row { scenario_id?: string; indicator_id: string; entity_code: string; ref_type: string; ref_id: string; ai_only?: number; source?: string }
const key = (r: Row): string => `${r.indicator_id}|${r.entity_code}|${r.ref_type}|${r.ref_id}`;
const spot = (r: Row): string => `${r.entity_code}|${r.ref_type}|${r.ref_id}`;
const isAi = (r: Row): boolean => r.indicator_id.startsWith('AI-');

for (const today of DAYS) test(`${today}의 자료에서 심은 건을 찾는다`, { timeout: 60_000 }, async () => {
  const [mart, sys] = [openNodeDb(':memory:'), openNodeDb(':memory:')];
  let n = 0;
  const env = { mart, sys, now: () => `${today} 06:20:00`, newId: (p: string) => { n += 1; return `${p}-${n}`; } };
  await bootDemo({ ...env, today, seal: (s) => s, hash: async (s) => s, password: null });
  // H00은 지난 석 달의 옛 건이라 처리 이력을 채우는 데만 쓴다
  const truth = mart.all<Row>("SELECT * FROM _truth WHERE scenario_id <> 'H00'");
  const all = mart.all<Row>('SELECT * FROM _truth');
  const known = new Set(all.map(key));
  const spots = new Set(all.map(spot));
  const alerts = mart.all<Row>("SELECT * FROM risk_alerts WHERE source IN ('RULE', 'AI') AND indicator_id NOT LIKE 'USR-%'");
  const found = new Set(alerts.map(key));

  const rules = truth.filter((t) => !isAi(t));
  assert.ok(rules.length > 200, `규칙으로 찾을 건이 ${rules.length}건뿐입니다`);
  assert.deepEqual(rules.filter((t) => !found.has(key(t))).map(key), [], '규칙이 놓친 건');
  assert.deepEqual(alerts.filter((a) => a.source === 'RULE' && !known.has(key(a))).map(key), [], '심지 않았는데 규칙이 찾은 건');

  const ai = truth.filter(isAi);
  const hit = ai.filter((t) => found.has(key(t)));
  assert.ok(hit.length >= ai.length * AI_RECALL, `AI가 ${ai.length}건 가운데 ${hit.length}건만 찾았습니다`);
  for (const d of DETECTORS) assert.ok(hit.some((t) => t.indicator_id === d.id), `${d.id}가 심은 건을 하나도 찾지 못했습니다`);
  const made = alerts.filter((a) => a.source === 'AI');
  // 규칙으로 찾으라고 심은 거래를 AI도 찾은 것은 맞게 찾은 것이다
  const extra = made.filter((a) => !spots.has(spot(a)));
  assert.ok(extra.length <= made.length * AI_EXTRA, `AI 알림 ${made.length}건 가운데 ${extra.length}건이 심지 않은 건입니다`);

  // 규칙이 못 잡고 AI만 잡는다고 한 건은 규칙 알림이 없어야 한다
  const byRule = new Set(alerts.filter((a) => a.source === 'RULE').map(spot));
  assert.deepEqual(truth.filter((t) => t.ai_only && byRule.has(spot(t))).map(key), [], 'AI만 찾아야 하는 건을 규칙도 찾았습니다');

  // 법인마다 추천대로 Pool을 담아 두었으므로 AI 탐지기는 거의 모든 법인에서 돈다. 법인카드 탐지기는 빠지는 곳이 없어야 한다
  const tree = entityTree(mart);
  const cfg = new DetectConfig(sys, tree);
  const open = tree.filter((e) => e.status === '운영');
  for (const d of DETECTORS) {
    const off = open.filter((e) => !cfg.active(d.id, e.entity_code)).map((e) => e.entity_code);
    assert.ok(off.length <= (d.id === 'AI-CRD' ? 0 : 1), `${d.id}가 꺼진 법인: ${off.join(', ')}`);
  }
  // 자료가 그대로면 바로 다시 점검해도 알림의 점수와 기한, 처리 이력, 위험도 점수, 달마다의 값이 하나도 바뀌지 않는다. 바뀌면 보여 주던 숫자가 '지금 점검' 한 번에 달라진다
  const state = () => ({
    alerts: mart.all<Row>('SELECT * FROM risk_alerts ORDER BY alert_id').map((r) => JSON.stringify(r)),
    events: mart.all<Row>('SELECT * FROM alert_events ORDER BY event_id').map((r) => JSON.stringify(r)),
    scores: mart.all<Row>('SELECT * FROM risk_scores ORDER BY entity_code, process, score_date').map((r) => JSON.stringify(r)),
    kri: mart.all<Row>('SELECT * FROM kri_values ORDER BY entity_code, indicator_id, month').map((r) => JSON.stringify(r)),
  });
  const first = state();
  assert.equal(isDue(`${today} 23:59:59`, getSetting(sys, 'detectAt', null), getSetting(sys, 'job:detect', null)), false, '오늘 점검까지 마친 자료라 켜자마자 예약 점검을 또 돌지 않는다');
  const again = await runDetection({ ...env, today: () => today }, { trigger: '직접 실행' });
  assert.deepEqual([again.error, again.created, again.reopened, again.resolved], [null, 0, 0, 0]);
  const second = state();
  for (const k of ['alerts', 'events', 'scores', 'kri'] as const) assert.deepEqual(second[k].filter((x, i) => x !== first[k][i]), [], `다시 점검했더니 ${k}가 바뀌었습니다`);
  mart.close(); sys.close();
});

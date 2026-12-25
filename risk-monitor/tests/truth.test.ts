// 심어 둔 이상거래를 정말 찾는지 정답(_truth)과 견준다.
// 규칙은 심은 건을 빠짐없이 찾고 그 밖의 것은 찾지 않아야 한다. AI는 심은 건 대부분을 찾아야 하고, 규칙이 못 잡는 건을 잡아야 한다.
// 달력이 바뀌어도 맞는지 보려고 월말, 설날 앞, 윤년처럼 까다로운 날로도 돌린다. 날짜를 더 보려면 RM_TRUTH_DAYS=2027-01-04,2027-06-30 을 붙인다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openNodeDb } from '../src/core/db/node.ts';
import { bootDemo } from '../src/core/demo/boot.ts';
import { DETECTORS } from '../src/core/detect/catalog.ts';

const DAYS = [...new Set(['2026-12-24', '2027-02-01', '2028-02-29', ...(process.env.RM_TRUTH_DAYS?.split(',') ?? [])])];
/** 심은 건 가운데 AI가 찾아야 하는 최소 비율 */
const AI_RECALL = 0.9;
/** AI 알림 가운데 심지 않은 건의 최대 비율. 실제로도 사람이 보고 넘길 만한 특이한 건이 섞인다 */
const AI_EXTRA = 0.4;

interface Row { scenario_id?: string; indicator_id: string; entity_code: string; ref_type: string; ref_id: string; ai_only?: number; source?: string }
const key = (r: Row): string => `${r.indicator_id}|${r.entity_code}|${r.ref_type}|${r.ref_id}`;
const spot = (r: Row): string => `${r.entity_code}|${r.ref_type}|${r.ref_id}`;
const isAi = (r: Row): boolean => r.indicator_id.startsWith('AI-');

for (const today of DAYS) test(`${today}의 자료에서 심은 건을 찾는다`, { timeout: 60_000 }, async () => {
  const [mart, sys] = [openNodeDb(':memory:'), openNodeDb(':memory:')];
  let n = 0;
  await bootDemo({ mart, sys, today, now: () => `${today} 06:20:00`, newId: (p) => { n += 1; return `${p}-${n}`; }, seal: (s) => s, hash: async (s) => s, password: null });
  // H00은 지난 석 달의 옛 건이라 처리 이력을 채우는 데만 쓴다
  const truth = mart.all<Row>("SELECT * FROM _truth WHERE scenario_id <> 'H00'");
  const known = new Set(mart.all<Row>('SELECT * FROM _truth').map(key));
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
  const extra = made.filter((a) => !known.has(key(a)));
  assert.ok(extra.length <= made.length * AI_EXTRA, `AI 알림 ${made.length}건 가운데 ${extra.length}건이 심지 않은 건입니다`);

  // 규칙이 못 잡고 AI만 잡는다고 한 건은 규칙 알림이 없어야 한다
  const byRule = new Set(alerts.filter((a) => a.source === 'RULE').map(spot));
  assert.deepEqual(truth.filter((t) => t.ai_only && byRule.has(spot(t))).map(key), [], 'AI만 찾아야 하는 건을 규칙도 찾았습니다');
  mart.close(); sys.close();
});

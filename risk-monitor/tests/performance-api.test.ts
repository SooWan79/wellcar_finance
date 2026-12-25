// 탐지 성능: 심어 둔 정답과 견준 표, 종결 결과로 잰 표
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { testApp } from './helpers/app.ts';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';
import type { Performance } from '../src/core/api/contract.ts';
import { isState } from '../src/core/detect/refs.ts';

const sum = (p: Performance, f: 'planted' | 'found' | 'extra' | 'related'): number => p.rows.reduce((s, r) => s + (r[f] ?? 0), 0);

describe('가상 자료의 성능', () => {
  let a: DemoApp;
  before(async () => { a = await demoApp(); });
  after(() => a.close());
  const get = async (user: string, q = '') => (await a.call<Performance>(user, 'GET', `/api/detectors/performance${q}`)).json;

  /** 서비스와 다른 방법으로 센다: 두 표를 통째로 읽어 집합으로 견준다 */
  const expected = (codes: string[] | null) => {
    const ok = (e: string): boolean => !codes || codes.includes(e);
    type T = { event_date: string; entity_code: string; indicator_id: string; ref_type: string; ref_id: string; scenario_id: string; ai_only: number };
    const all = a.mart.all<T>('SELECT * FROM _truth').filter((t) => ok(t.entity_code));
    const alerts = a.mart.all<T & { source: string; verdict: string | null }>('SELECT * FROM risk_alerts').filter((x) => ok(x.entity_code) && ['RULE', 'AI'].includes(x.source) && x.verdict !== '조건해소' && !x.ref_id.includes('-LIVE-'));
    const key = (t: T): string => [t.indicator_id, t.entity_code, t.ref_type, t.ref_id].join('|');
    const [truth, caught] = [new Set(all.map(key)), new Set(alerts.map(key))];
    const planted = all.filter((t) => t.scenario_id !== 'H00');
    return {
      planted: planted.length, found: planted.filter((t) => caught.has(key(t))).length, extra: alerts.filter((x) => !truth.has(key(x)) && (x.event_date >= '2026-09-25' || isState(x.indicator_id))).length,
      ai: planted.filter((t) => t.ai_only).length, aiFound: planted.filter((t) => t.ai_only && caught.has(key(t))).length,
    };
  };

  for (const [user, codes] of [['admin', null], ['kr10', ['KR10', 'VN11', 'CN12', 'US13']], ['kr30', ['KR30']]] as [string, string[] | null][]) {
    it(`${user}: 표의 합과 전체 숫자가 정답 목록과 같다`, async () => {
      const [p, e] = [await get(user), expected(codes)];
      assert.equal(p.basis, 'truth');
      assert.deepEqual([p.planted, p.found, p.aiOnlyPlanted, p.aiOnlyFound], [e.planted, e.found, e.ai, e.aiFound]);
      assert.deepEqual([sum(p, 'planted'), sum(p, 'found'), sum(p, 'extra')], [e.planted, e.found, e.extra]);
      assert.equal(p.missed.length, p.planted - p.found);
      assert.ok(p.rows.every((r) => r.found <= r.planted && (r.related ?? 0) <= r.extra));
      if (codes) assert.ok(p.missed.every((m) => codes.includes(m.entity_code)));
      assert.ok((p.method?.length ?? 0) >= 3);
    });
  }

  it('알림이 사라지면 놓친 건으로 나온다', async () => {
    const t = a.mart.get<{ k: string; label: string }>("SELECT t.indicator_id || '|' || t.entity_code || '|' || t.ref_type || '|' || t.ref_id AS k, t.label FROM _truth t WHERE t.scenario_id <> 'H00' AND t.entity_code = 'KR30' AND t.ai_only = 0 LIMIT 1");
    const was = await get('admin');
    a.mart.run("UPDATE risk_alerts SET status = '종결', verdict = '조건해소' WHERE dedupe_key = :k", { k: t?.k });
    const now = await get('admin');
    assert.equal(now.found, was.found - 1);
    assert.equal(now.missed.length, was.missed.length + 1);
    assert.ok(now.missed.some((m) => m.label === t?.label && m.short_name === '건설'));
    assert.ok(!(await get('kr20')).missed.some((m) => m.entity_code === 'KR30'));
  });

  it('직접 만든 지표의 알림은 정답이 없으므로 그 밖에 찾은 건으로 센다', async () => {
    const p = await get('admin');
    for (const r of p.rows.filter((x) => x.id.startsWith('USR-'))) assert.deepEqual([r.planted, r.found, r.extra], [0, 0, a.mart.all("SELECT 1 FROM risk_alerts WHERE indicator_id = :id AND coalesce(verdict, '') <> '조건해소' AND event_date >= '2026-09-25'", { id: r.id }).length]);
  });
});

describe('실제 자료의 성능', () => {
  const put = (a: ReturnType<typeof testApp>, rows: [string, string, string, string, string, string | null, string | null][]) => {
    for (const [i, [entity, source, indicator, ref, status, verdict, closed]] of rows.entries()) {
      a.mart.run(`INSERT INTO risk_alerts (alert_id, entity_code, source, indicator_id, indicator_name, process, severity, score, title, event_date, detected_at, ref_type, ref_id, status, verdict, closed_at, dedupe_key)
        VALUES (:id, :entity, :source, :indicator, '이름', 'P2P', 2, 50, :title, '2026-12-01', '2026-12-01 09:00:00', 'payments', :ref, :status, :verdict, :closed, :id)`, { id: `A-${i}`, entity, source, indicator, title: `알림 ${i}`, ref, status, verdict, closed });
    }
  };

  it('종결한 결과로 센다', async () => {
    const a = testApp({ demoData: false });
    const on = '2026-12-10 10:00:00';
    put(a, [
      ['KR10', 'RULE', 'P2P-03', 'P1', '종결', '정탐', on], ['KR10', 'RULE', 'P2P-03', 'P2', '종결', '오탐', on], ['KR30', 'RULE', 'P2P-03', 'P1', '종결', '정탐', on],
      ['KR10', 'AI', 'AI-PAY', 'P1', '종결', '정탐', on], ['KR10', 'AI', 'AI-PAY', 'P3', '종결', '정탐', on], ['KR10', 'AI', 'AI-PAY', 'P4', '종결', '오탐', on],
      ['KR10', 'MANUAL', 'MANUAL', 'P9', '종결', '정탐', on], ['KR10', 'DOC', 'DOC-MATCH', 'P1', '종결', '정탐', on],
      ['KR10', 'RULE', 'P2P-03', 'P5', '종결', '조건해소', on], ['KR10', 'RULE', 'P2P-03', 'P6', '확인중', null, null], ['KR10', 'RULE', 'P2P-03', 'P7', '종결', '정탐', '2026-08-01 10:00:00'],
    ]);
    const p = (await a.call<Performance>('admin', 'GET', '/api/detectors/performance')).json;
    assert.equal(p.basis, 'verdict');
    assert.deepEqual([p.planted, p.found, p.confirmed, p.dismissed, p.aiOnlyPlanted, p.aiOnlyFound], [5, 4, 4, 2, 1, 1]);
    assert.deepEqual(p.rows.map((r) => [r.id, r.planted, r.found, r.extra]), [['P2P-03', 2, 2, 1], ['AI-PAY', 2, 2, 1]]);
    assert.deepEqual(p.missed.map((m) => [m.entity_code, m.short_name, m.label]), [['KR10', '전자', '알림 6']]);
    const mine = (await a.call<Performance>('kr10', 'GET', '/api/detectors/performance')).json;
    assert.equal(mine.found, 3);
  });

  it('자료가 없어도 0으로 답하고, 가상 자료가 아니면 정답 표를 읽지 않는다', async () => {
    const a = testApp({ demoData: false });
    a.mart.exec('DROP TABLE IF EXISTS _truth');
    const r = await a.call<Performance>('audit', 'GET', '/api/detectors/performance');
    assert.equal(r.status, 200);
    assert.deepEqual([r.json.planted, r.json.found, r.json.confirmed, r.json.rows, r.json.missed], [0, 0, 0, [], []]);
    assert.equal((await a.call(null, 'GET', '/api/detectors/performance')).status, 401);
  });
});

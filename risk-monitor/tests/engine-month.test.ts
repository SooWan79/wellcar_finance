// 비율형 지표가 월초에, 그리고 바탕 자료가 없을 때 어떻게 말하는지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.ts';
import { runDetection } from '../src/core/detect/engine.ts';

const risk = (indicators: string[]) => JSON.stringify({ id: 'R-T-02', name: '시험', statement: '', type: '재무보고', industries: ['COMMON'], chains: ['PROC'], process: 'SUB', subprocess: '', causes: [], impacts: [], likelihood: 3, impact: 3, controls: [], indicators, detectors: [], regulations: [], keywords: [] });
function setup(today: string, indicators: string[]) {
  const f = fixture();
  f.env.today = () => today;
  f.env.now = () => `${today} 09:00:00`;
  f.sys.run("INSERT INTO custom_risks (id, data, created_at) VALUES ('R-T-02', :d, '2026-01-01')", { d: risk(indicators) });
  for (const e of ['KR10', 'VN11']) f.sys.run("INSERT INTO pool_items (entity_code, risk_id) VALUES (:e, 'R-T-02')", { e });
  const go = () => runDetection(f.env, { trigger: '직접 실행' });
  const values = (id: string) => f.mart.all<{ e: string; m: string; v: number }>('SELECT entity_code AS e, month AS m, value AS v FROM kri_values WHERE indicator_id = :id ORDER BY 1, 2', { id }).map((r) => `${r.e} ${r.m} ${r.v}`);
  const alerts = () => f.mart.all<{ entity_code: string; ref_id: string; status: string; due_date: string; severity: number; detected_at: string }>('SELECT entity_code, ref_id, status, due_date, severity, detected_at FROM risk_alerts ORDER BY alert_id');
  return { ...f, go, values, alerts };
}

test('월초에 끝나지 않은 결산을 1일 만에 끝낸 것처럼 말하지 않고, 지난달의 늦은 결산도 그대로 알린다', async () => {
  const f = setup('2026-12-03', ['SUB-02']);
  f.add('monthly_financials', { month: '2026-10', closed_date: '2026-11-14' }, { month: '2026-11', closed_date: null }, { entity_code: 'VN11', month: '2026-10', closed_date: '2026-11-04' }, { entity_code: 'VN11', month: '2026-11', closed_date: '2026-12-02' });
  await f.go();
  assert.deepEqual(f.values('SUB-02'), ['KR10 2026-10 14', 'VN11 2026-10 4', 'VN11 2026-11 2']);
  assert.deepEqual(f.alerts().map((a) => [a.entity_code, a.ref_id, a.status]), [['KR10', 'SUB-02:2026-10', '신규']]);
  // 주의 기준(8일)을 넘기면 그때부터 이번 결산이 값이 되고, 앞 달 알림은 닫힌다
  f.env.today = () => '2026-12-09'; f.env.now = () => '2026-12-09 09:00:00';
  await f.go();
  assert.deepEqual(f.values('SUB-02').filter((x) => x.startsWith('KR10')), ['KR10 2026-10 14', 'KR10 2026-11 9']);
  assert.deepEqual(f.alerts().map((a) => [a.ref_id, a.status]), [['SUB-02:2026-10', '종결'], ['SUB-02:2026-11', '신규']]);
});

test('두 달 넘게 자료가 끊긴 법인의 옛 값으로는 알리지 않는다', async () => {
  const f = setup('2026-12-24', ['SUB-02']);
  f.add('monthly_financials', { month: '2026-09', closed_date: '2026-10-20' });
  await f.go();
  assert.deepEqual([f.values('SUB-02'), f.alerts()], [['KR10 2026-09 20'], []]);
});

test('바탕 자료가 없는 법인에는 0건이라는 값도 남기지 않는다', async () => {
  const f = setup('2026-12-24', ['P2P-06']);
  f.add('payments', { payment_id: 'P1', paid_at: '2026-12-10 10:00:00', amount_krw: 5_000_000, created_by: 'E1', approved_by: 'E2' });
  await f.go();
  const seen = f.values('P2P-06');
  assert.equal(seen.filter((x) => x.startsWith('KR10')).length, 13);
  assert.equal(seen.filter((x) => x.startsWith('VN11')).length, 0);
});

test('다시 열린 알림과 심각도가 바뀐 새 알림은 처리 기한도 새로 정한다', async () => {
  const f = setup('2026-12-01', ['P2P-06']);
  f.add('payments', { payment_id: 'P1', paid_at: '2026-11-30 10:00:00', amount_krw: 5_000_000, created_by: 'E1', approved_by: 'E1' });
  await f.go();
  assert.deepEqual(f.alerts().map((a) => [a.severity, a.due_date]), [[3, '2026-12-08']]);
  const at = (d: string) => { f.env.today = () => d; f.env.now = () => `${d} 09:00:00`; };
  // 고쳐져서 닫혔다가 다시 생기면 그날부터 이레
  at('2026-12-05'); f.mart.run("UPDATE payments SET approved_by = 'E2'"); await f.go();
  at('2026-12-20'); f.mart.run("UPDATE payments SET approved_by = 'E1'"); await f.go();
  assert.deepEqual(f.alerts().map((a) => [a.status, a.detected_at.slice(0, 10), a.due_date]), [['신규', '2026-12-20', '2026-12-27']]);
  // 금액이 커져 위험으로 오르면 찾은 날부터 사흘
  at('2026-12-21'); f.mart.run('UPDATE payments SET amount_krw = 900000000'); await f.go();
  assert.deepEqual(f.alerts().map((a) => [a.severity, a.due_date]), [[4, '2026-12-23']]);
  // 사람이 맡아 처리하고 있으면 기한은 그대로 둔다
  f.mart.run("UPDATE risk_alerts SET status = '확인중', due_date = '2026-12-30'"); f.mart.run('UPDATE payments SET amount_krw = 5000000'); await f.go();
  assert.deepEqual(f.alerts().map((a) => [a.severity, a.due_date]), [[3, '2026-12-30']]);
});

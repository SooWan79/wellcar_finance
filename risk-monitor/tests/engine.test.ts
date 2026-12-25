import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.ts';
import { riskScore, runDetection } from '../src/core/detect/engine.ts';
import { recommendFor } from '../src/core/pool/recommend.ts';
import { INDICATORS } from '../src/core/detect/catalog.ts';
import { REFS, parseRef, refKey } from '../src/core/detect/refs.ts';
import type { LibraryRisk } from '../src/core/types.ts';

const risk = (id: string, indicators: string[]): LibraryRisk => ({ id, name: id, statement: '', type: '부정', industries: ['COMMON'], chains: ['PROC'], process: 'P2P', subprocess: '', causes: [], impacts: [], likelihood: 4, impact: 4, controls: [], indicators, detectors: [], regulations: [] });

function setup() {
  const f = fixture();
  f.sys.run("INSERT INTO custom_risks (id, data, created_at) VALUES ('R-T-01', :d, '2026-01-01')", { d: JSON.stringify(risk('R-T-01', ['P2P-06', 'P2P-15'])) });
  for (const e of ['KR10', 'VN11']) f.sys.run("INSERT INTO pool_items (entity_code, risk_id, owner_id) VALUES (:e, 'R-T-01', 'u-1')", { e });
  f.add('vendors', { vendor_id: 'V1', vendor_name: '가람테크' });
  f.add('employees', { emp_id: 'E1', emp_name: '김지후' }, { emp_id: 'E2', emp_name: '박서윤' });
  f.add('payments',
    { payment_id: 'P1', vendor_id: 'V1', paid_at: '2026-12-10 10:00:00', amount_krw: 5_000_000, created_by: 'E1', approved_by: 'E1' },
    { payment_id: 'P2', vendor_id: 'V1', paid_at: '2026-12-11 10:00:00', amount_krw: 400_000_000, created_by: 'E1', approved_by: 'E1' },
    { payment_id: 'P3', vendor_id: 'V1', paid_at: '2026-12-11 10:00:00', amount_krw: 5_000_000, created_by: 'E1', approved_by: 'E2' },
    { payment_id: 'P4', vendor_id: 'V1', paid_at: '2026-03-11 10:00:00', amount_krw: 5_000_000, created_by: 'E1', approved_by: 'E1' },
    { entity_code: 'KR30', payment_id: 'P9', vendor_id: 'V1', paid_at: '2026-12-11 10:00:00', amount_krw: 5_000_000, created_by: 'E1', approved_by: 'E1' });
  return f;
}
const alerts = (f: ReturnType<typeof setup>) => f.mart.all<{ ref_id: string; status: string; verdict: string | null; severity: number; assignee_id: string; alert_id: string }>('SELECT * FROM risk_alerts ORDER BY ref_id');

test('Pool에 든 지표만, 최근 90일 건만 알림이 되고 큰 금액은 심각도가 오른다', async () => {
  const f = setup();
  const s = await runDetection(f.env, { trigger: '직접 실행' });
  assert.equal(s.error, null);
  assert.deepEqual(alerts(f).map((a) => [a.ref_id, a.severity, a.assignee_id]), [['P1', 3, 'u-1'], ['P2', 4, 'u-1']]);
  assert.equal(s.created, 2);
  // 지난 추이에는 90일 이전 건도 남는다
  assert.equal(f.mart.get<{ value: number }>("SELECT value FROM kri_values WHERE indicator_id = 'P2P-06' AND entity_code = 'KR10' AND month = '2026-03'")?.value, 1);
  assert.ok(Number(f.mart.get<{ score: number }>("SELECT score FROM risk_scores WHERE entity_code = 'KR10' AND process = 'P2P' AND score_date = '2026-12-24'")?.score) > 0);
});

test('다시 돌려도 겹치지 않고, 조건이 사라지면 닫히고, 다시 생기면 열린다', async () => {
  const f = setup();
  await runDetection(f.env, { trigger: '직접 실행' });
  const again = await runDetection(f.env, { trigger: '직접 실행' });
  assert.deepEqual([again.created, again.reopened, again.resolved], [0, 0, 0]);
  f.mart.run("UPDATE payments SET approved_by = 'E2' WHERE payment_id = 'P1'");
  const gone = await runDetection(f.env, { trigger: '직접 실행' });
  assert.equal(gone.resolved, 1);
  assert.deepEqual(alerts(f).map((a) => [a.ref_id, a.status, a.verdict]), [['P1', '종결', '조건해소'], ['P2', '신규', null]]);
  f.mart.run("UPDATE payments SET approved_by = 'E1' WHERE payment_id = 'P1'");
  assert.equal((await runDetection(f.env, { trigger: '직접 실행' })).reopened, 1);
  // 사람이 닫은 건은 다시 열지 않는다
  f.mart.run("UPDATE risk_alerts SET status = '종결', verdict = '예외승인' WHERE ref_id = 'P1'");
  const kept = await runDetection(f.env, { trigger: '직접 실행' });
  assert.deepEqual([kept.reopened, kept.created], [0, 0]);
});

test('확인 중인 건은 조건이 사라져도 사람이 닫을 때까지 남는다', async () => {
  const f = setup();
  await runDetection(f.env, { trigger: '직접 실행' });
  f.mart.run("UPDATE risk_alerts SET status = '확인중' WHERE ref_id = 'P1'");
  f.mart.run("UPDATE payments SET approved_by = 'E2' WHERE payment_id = 'P1'");
  await runDetection(f.env, { trigger: '직접 실행' });
  assert.equal(alerts(f)[0].status, '확인중');
});

test('법인별 기준값이 적용되고 상위 법인 설정을 물려받는다', async () => {
  const f = setup();
  f.add('payments', { entity_code: 'VN11', payment_id: 'P5', paid_at: '2026-12-11 10:00:00', amount_krw: 5_000_000, created_by: 'E1', approved_by: 'E1' });
  f.sys.run("INSERT INTO indicator_config (indicator_id, entity_code, params) VALUES ('P2P-06', 'KR10', :p)", { p: JSON.stringify({ min_krw: 10_000_000 }) });
  await runDetection(f.env, { trigger: '직접 실행' });
  assert.deepEqual(alerts(f).map((a) => a.ref_id), ['P2']);
  f.sys.run("INSERT INTO indicator_config (indicator_id, entity_code, params) VALUES ('P2P-06', 'VN11', :p)", { p: JSON.stringify({ min_krw: 1_000_000 }) });
  await runDetection(f.env, { trigger: '직접 실행' });
  assert.deepEqual(alerts(f).map((a) => a.ref_id), ['P2', 'P5']);
  // 지표를 끄면 신규 알림이 닫힌다
  f.sys.run("INSERT INTO indicator_config (indicator_id, entity_code, enabled) VALUES ('P2P-06', '*', 0)");
  const s = await runDetection(f.env, { trigger: '직접 실행' });
  assert.equal(s.resolved, 2);
});

test('비율형 지표는 최근 완결된 달만 알림이 된다', async () => {
  const f = setup();
  f.add('purchase_orders',
    { po_no: 'A', po_date: '2026-11-03', contract_method: '수의계약', amount_krw: 50, status: '발주' }, { po_no: 'B', po_date: '2026-11-03', contract_method: '경쟁입찰', amount_krw: 50, status: '발주' },
    { po_no: 'C', po_date: '2026-12-03', contract_method: '수의계약', amount_krw: 5000, status: '발주' });
  await runDetection(f.env, { trigger: '직접 실행', only: ['P2P-15'] });
  const a = f.mart.all<{ ref_id: string; severity: number }>("SELECT ref_id, severity FROM risk_alerts WHERE indicator_id = 'P2P-15'");
  assert.deepEqual(a.map((x) => [x.ref_id, x.severity]), [['P2P-15:2026-11', 4]]);
});

test('직접 만든 지표가 원장 번호로 알림을 만든다', async () => {
  const f = setup();
  f.sys.run("INSERT INTO custom_indicators (id, name, process, sql, severity, entities) VALUES ('U-01', '큰 지급', 'P2P', 'SELECT entity_code, payment_id, paid_at, amount_krw FROM payments WHERE amount_krw > 100000000', 2, '[\"*\"]')");
  const s = await runDetection(f.env, { trigger: '직접 실행', only: ['U-01'] });
  assert.equal(s.error, null);
  const a = f.mart.all<{ ref_type: string; ref_id: string; amount_krw: number }>("SELECT * FROM risk_alerts WHERE indicator_id = 'U-01'");
  assert.deepEqual(a.map((x) => [x.ref_type, x.ref_id, x.amount_krw]), [['payments', 'P2', 400_000_000]]);
});

test('위험도는 건수가 늘수록 100에 가까워지고 넘지 않는다', () => {
  assert.equal(riskScore([]), 0);
  const one = riskScore([{ severity: 4, age: 1 }]);
  const many = riskScore(Array.from({ length: 50 }, () => ({ severity: 4, age: 1 })));
  assert.ok(one > 30 && one < 50, String(one));
  assert.equal(many, 100);
  assert.ok(riskScore([{ severity: 4, age: 80 }]) < one);
});

test('추천은 국내 전용 리스크를 해외법인에 권하지 않는다', () => {
  const e = { entity_code: 'VN11', entity_type: 'OVERSEAS', country: 'VN', country_name: '베트남', industry: 'MFG' } as never;
  const a = { ...risk('A', []), domestic: true };
  const b = { ...risk('B', []), overseas: true };
  assert.deepEqual(recommendFor(e, [a, b]).map((x) => x.risk.id), ['B']);
});

test('추천은 공통 리스크라도 그 업종이 하지 않는 업무는 권하지 않는다', () => {
  const e = (industry: string) => ({ entity_code: 'E', entity_type: 'SUBSIDIARY', country: 'KR', country_name: '대한민국', industry }) as never;
  const stock = { ...risk('재고', []), process: 'INV' as const, likelihood: 4, impact: 4 };
  const lab = { ...risk('연구', []), process: 'RND' as const, likelihood: 4, impact: 4 };
  const own = { ...lab, id: '전용', industries: ['LOGIS' as const] };
  const ids = (industry: string): string[] => recommendFor(e(industry), [stock, lab, own]).map((x) => x.risk.id).sort();
  assert.deepEqual([ids('MFG'), ids('HOLD'), ids('FIN'), ids('LOGIS')], [['연구', '재고'], [], [], ['재고', '전용']]);
});

test('예외형 지표마다 대표 건 약속이 있고 표와 열쇠가 맞다', () => {
  for (const i of INDICATORS) {
    if (i.kind === 'metric') { assert.equal(REFS[i.id], undefined, i.id); continue; }
    assert.ok(REFS[i.id], `${i.id} 약속이 없습니다`);
    assert.ok(refKey(REFS[i.id].table).length > 0, i.id);
  }
  assert.deepEqual(parseRef('payroll', '2026-11|E1'), { month: '2026-11', emp_id: 'E1' });
  assert.equal(parseRef('payroll', 'E1'), null);
  assert.deepEqual(parseRef('vendors', 'V|1'), { vendor_id: 'V|1' });
});

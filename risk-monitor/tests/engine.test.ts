import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TODAY, fixture } from './helpers/fixture.ts';
import { riskScore, runDetection } from '../src/core/detect/engine.ts';
import { recommendFor } from '../src/core/pool/recommend.ts';
import { INDICATORS } from '../src/core/detect/catalog.ts';
import { REFS, parseRef, refKey } from '../src/core/detect/refs.ts';
import { setSetting } from '../src/core/sys/schema.ts';
import type { Evidence, LibraryRisk } from '../src/core/types.ts';

const risk = (id: string, indicators: string[]): LibraryRisk => ({ id, name: id, statement: '', type: '부정', industries: ['COMMON'], chains: ['PROC'], process: 'P2P', subprocess: '', causes: [], impacts: [], likelihood: 4, impact: 4, controls: [], indicators, detectors: [], regulations: [] });

function setup() {
  const f = fixture();
  f.sys.run("INSERT INTO custom_risks (id, data, created_at) VALUES ('R-T-01', :d, '2026-01-01')", { d: JSON.stringify(risk('R-T-01', ['P2P-06', 'P2P-15'])) });
  f.sys.run("INSERT INTO users (id, login, name, role, scope, active) VALUES ('u-1', 'u-1', '전자 담당', 'entity', '[\"KR10\"]', 1)");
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

test('새 알림이 많아 묶어 알릴 때는 받기로 한 등급의 이름으로 적는다', async () => {
  for (const [min, title] of [[4, '위험 등급 알림 6건이 새로 생겼습니다'], [3, '경고 이상 등급 알림 7건이 새로 생겼습니다']] as const) {
    const f = setup();
    setSetting(f.sys, 'notifySeverity', min);
    f.add('payments', ...[1, 2, 3, 4, 5].map((i) => ({ payment_id: `Q${i}`, vendor_id: 'V1', paid_at: `2026-12-1${i} 10:00:00`, amount_krw: 300_000_000 + i, created_by: 'E1', approved_by: 'E1' })));
    await runDetection(f.env, { trigger: '직접 실행' });
    assert.deepEqual(f.sys.all("SELECT title, link FROM notifications WHERE user_id = 'u-1'").map((r) => [r.title, r.link]), [[title, '#alerts']]);
  }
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

const GONE = '다시 점검해 보니 지금 자료로는 이 조건에 걸리지 않습니다.';
const BACK = '다시 점검해 보니 이 조건에 또 걸립니다.';
/** 처음 찾았다는 줄 뒤에 점검이 남긴 말과, 근거에 남은 표시 */
const told = (f: ReturnType<typeof setup>, ref: string) => ({
  notes: f.mart.all<{ note: string }>("SELECT e.note FROM alert_events e JOIN risk_alerts a USING (alert_id) WHERE a.ref_id = :ref ORDER BY e.event_id", { ref }).slice(1).map((r) => r.note),
  gone: (JSON.parse(f.mart.get<{ evidence: string }>('SELECT evidence FROM risk_alerts WHERE ref_id = :ref', { ref })!.evidence) as Evidence).gone,
});

test('확인 중인 건은 조건이 사라져도 사람이 닫을 때까지 남고, 그 사실을 이력에 한 번만 적는다', async () => {
  const f = setup();
  const go = () => runDetection(f.env, { trigger: '직접 실행' });
  const approve = (by: string) => f.mart.run("UPDATE payments SET approved_by = :by WHERE payment_id = 'P1'", { by });
  await go();
  f.mart.run("UPDATE risk_alerts SET status = '확인중' WHERE ref_id = 'P1'");
  await go();
  assert.deepEqual(told(f, 'P1'), { notes: [], gone: undefined });
  approve('E2'); await go(); await go();
  assert.equal(alerts(f)[0].status, '확인중');
  assert.deepEqual(told(f, 'P1'), { notes: [GONE], gone: '2026-12-24 09:00:00' });
  // 다시 걸리면 표시를 지우고, 또 사라지면 다시 적는다
  approve('E1'); await go(); await go();
  assert.deepEqual(told(f, 'P1'), { notes: [GONE, BACK], gone: undefined });
  approve('E2'); await go();
  assert.deepEqual(told(f, 'P1').notes, [GONE, BACK, GONE]);
  // 지표를 꺼서 보지 않은 것은 사라진 것이 아니다
  f.mart.run("UPDATE risk_alerts SET status = '조치중' WHERE ref_id = 'P2'");
  f.sys.run("INSERT INTO indicator_config (indicator_id, entity_code, enabled) VALUES ('P2P-06', '*', 0)");
  await go();
  assert.deepEqual(told(f, 'P2').notes, []);
});

test('처리하고 있는 비율 알림은 새 달이 되었다고 사라졌다고 하지 않고, 그 달의 값이 정상이 되었을 때만 적는다', async () => {
  const f = setup();
  const go = () => runDetection(f.env, { trigger: '직접 실행', only: ['P2P-15'] });
  f.add('purchase_orders', { po_no: 'A', po_date: '2026-11-03', contract_method: '수의계약', amount_krw: 50, status: '발주' }, { po_no: 'B', po_date: '2026-11-03', contract_method: '경쟁입찰', amount_krw: 50, status: '발주' },
    { po_no: 'C', po_date: '2026-12-03', contract_method: '경쟁입찰', amount_krw: 50, status: '발주' });
  await go();
  f.mart.run("UPDATE risk_alerts SET status = '소명요청' WHERE ref_id = 'P2P-15:2026-11'");
  f.env.today = () => '2027-01-05'; f.env.now = () => '2027-01-05 09:00:00';
  await go();
  assert.deepEqual(told(f, 'P2P-15:2026-11').notes, []);
  f.mart.run("UPDATE purchase_orders SET contract_method = '경쟁입찰'");
  await go();
  assert.deepEqual(told(f, 'P2P-15:2026-11'), { notes: [GONE], gone: '2027-01-05 09:00:00' });
});

/** 저절로 닫힌 알림마다 이력에 적힌 까닭 */
const closed = (f: ReturnType<typeof setup>) => Object.fromEntries(f.mart.all<{ ref_id: string; note: string }>("SELECT a.ref_id, e.note FROM risk_alerts a JOIN alert_events e USING (alert_id) WHERE a.status = '종결' AND a.verdict = '조건해소' AND e.kind = '상태변경' ORDER BY e.event_id").map((r) => [r.ref_id, r.note]));

test('저절로 닫은 까닭을 사실대로 나누어 적고, 자료가 없어져 닫은 수를 따로 센다', async () => {
  const again = async (change: (f: ReturnType<typeof setup>) => void) => {
    const f = setup();
    await runDetection(f.env, { trigger: '직접 실행' });
    change(f);
    const s = await runDetection(f.env, { trigger: '직접 실행' });
    assert.equal((JSON.parse(f.sys.get<{ stats: string }>('SELECT stats FROM detect_runs WHERE id = :id', { id: s.id })!.stats) as { lost: number }).lost, s.lost);
    return { resolved: s.resolved, lost: s.lost, closed: closed(f) };
  };
  // 한 건은 승인자를 바로잡았고, 한 건은 지급이 원장에서 없어졌다
  assert.deepEqual(await again((f) => { f.mart.run("UPDATE payments SET approved_by = 'E2' WHERE payment_id = 'P1'"); f.mart.run("DELETE FROM payments WHERE payment_id = 'P2'"); }),
    { resolved: 2, lost: 1, closed: { P1: '다시 계산해 보니 조건에 맞지 않아 닫았습니다.', P2: '이 알림이 가리키는 자료가 원장에서 없어져 닫았습니다.' } });
  const both = (note: string) => ({ resolved: 2, lost: 0, closed: { P1: note, P2: note } });
  assert.deepEqual(await again((f) => f.sys.run("UPDATE pool_items SET status = '제외'")), both('이 법인의 리스크 Pool에서 빠져 닫았습니다.'));
  assert.deepEqual(await again((f) => f.sys.run("INSERT INTO indicator_config (indicator_id, entity_code, enabled) VALUES ('P2P-06', '*', 0)")), both('이 법인에서 지표를 꺼 알림을 닫았습니다.'));
});

test('확인 중인 건이 가리키던 자료가 없어지면 닫지 않고, 없어졌다고 이력에 한 번만 적는다', async () => {
  const f = setup();
  const go = () => runDetection(f.env, { trigger: '직접 실행' });
  await go();
  f.mart.run("UPDATE risk_alerts SET status = '확인중' WHERE ref_id = 'P1'");
  f.mart.run("DELETE FROM payments WHERE payment_id = 'P1'");
  const s = await go(); await go();
  assert.deepEqual([s.resolved, s.lost, alerts(f)[0].status], [0, 0, '확인중']);
  assert.deepEqual(told(f, 'P1'), { notes: ['다시 점검해 보니 이 알림이 가리키는 자료가 원장에서 없어졌습니다.'], gone: '2026-12-24 09:00:00' });
});

test('달마다 재는 지표의 알림은 그달의 자료가 없어진 것, 새 달이 정상인 것, 새 달의 알림이 이은 것을 나누어 적는다', async () => {
  const order = (po_no: string, po_date: string, contract_method: string, amount_krw: number) => ({ po_no, po_date, contract_method, amount_krw, status: '발주' });
  const after = async (change: (f: ReturnType<typeof setup>) => void, today = '2027-01-05') => {
    const f = setup();
    const go = () => runDetection(f.env, { trigger: '직접 실행', only: ['P2P-15'] });
    f.add('purchase_orders', order('A', '2026-11-03', '수의계약', 50), order('B', '2026-11-03', '경쟁입찰', 50));
    await go();
    f.env.today = () => today; f.env.now = () => `${today} 09:00:00`;
    change(f);
    const s = await go();
    return [closed(f)['P2P-15:2026-11'], s.lost];
  };
  assert.deepEqual(await after((f) => { f.mart.run('DELETE FROM purchase_orders'); f.add('purchase_orders', order('C', '2026-12-03', '경쟁입찰', 50)); }, TODAY), ['이 알림이 가리키는 자료가 원장에서 없어져 닫았습니다.', 1]);
  assert.deepEqual(await after((f) => f.add('purchase_orders', order('C', '2026-12-03', '경쟁입찰', 9_000))), ['새 달의 값이 정상 범위여서 앞 달의 알림을 닫았습니다.', 0]);
  assert.deepEqual(await after((f) => f.add('purchase_orders', order('C', '2026-12-03', '수의계약', 90))), ['새 달의 값으로 알림을 다시 만들어 앞 달의 알림을 닫았습니다.', 0]);
});

test('점검 결과의 지표 수는 고른 법인에서 실제로 돈 것만 세고, 자료가 없어 돌지 않은 것은 따로 말한다', async () => {
  const f = setup();
  const count = async (codes?: string[]) => { const s = await runDetection(f.env, { trigger: '직접 실행', codes }); return [s.indicators, s.idle.indicators]; };
  // 두 지표를 켰지만 발주 자료가 없어 수의계약 비율은 돌지 않는다. 베트남에는 지급 자료도 없다
  assert.deepEqual([await count(), await count(['KR10']), await count(['VN11']), await count(['KR30'])], [[1, 1], [1, 1], [0, 2], [0, 0]]);
  f.add('purchase_orders', { po_no: 'A', po_date: '2026-11-03', contract_method: '경쟁입찰', amount_krw: 50, status: '발주' });
  assert.deepEqual(await count(), [2, 0]);
  // 계산하다 실패한 지표는 돌았다고 하지 않는다
  f.sys.run("INSERT INTO custom_indicators (id, name, process, sql, severity, entities) VALUES ('U-02', '고장 난 지표', 'P2P', 'SELECT payment_id FROM payments', 2, '[\"*\"]')");
  assert.deepEqual(await count(['KR10']), [2, 0]);
});

test('원천에 없는 열은 비어 있다고 알리지 않고, 한 건이라도 채워지면 그때부터 빈 건을 찾는다', async () => {
  const f = setup();
  f.sys.run('UPDATE custom_risks SET data = :d', { d: JSON.stringify(risk('R-T-01', ['P2P-02'])) });
  f.add('ap_invoices', ...['A1', 'A2', 'A3'].map((invoice_id) => ({ invoice_id, vendor_id: 'V1', posting_date: '2026-12-10', amount_krw: 9_000_000 })));
  const go = async () => { const s = await runDetection(f.env, { trigger: '직접 실행', codes: ['KR10'] }); return [s.indicators, s.idle.indicators, s.created, s.resolved]; };
  assert.deepEqual(await go(), [0, 1, 0, 0]);
  assert.equal(f.mart.get<{ n: number }>("SELECT count(*) AS n FROM kri_values WHERE indicator_id = 'P2P-02'")!.n, 0, '값이 없어야 화면이 정상이라고 하지 않는다');
  f.mart.run("UPDATE ap_invoices SET po_no = 'PO-1' WHERE invoice_id = 'A1'");
  assert.deepEqual(await go(), [1, 0, 2, 0]);
  assert.deepEqual(alerts(f).map((a) => [a.ref_id, a.status]), [['A2', '신규'], ['A3', '신규']]);
  // 다음 자료에서 그 열이 통째로 빠지면 판단할 수 없으니 앞의 알림을 그대로 둔다
  f.mart.run('UPDATE ap_invoices SET po_no = NULL');
  assert.deepEqual(await go(), [0, 1, 0, 0]);
  assert.deepEqual(alerts(f).map((a) => a.status), ['신규', '신규']);
});

test('Pool 담당자라도 이제 그 법인을 볼 수 없거나 알림을 처리할 수 없으면 새 알림을 맡기지 않는다', async () => {
  for (const change of ["scope = '[\"KR30\"]'", "role = 'auditor'", 'active = 0']) {
    const f = setup();
    f.sys.run(`UPDATE users SET ${change} WHERE id = 'u-1'`);
    await runDetection(f.env, { trigger: '직접 실행' });
    assert.deepEqual(alerts(f).map((a) => a.assignee_id), [null, null], change);
  }
  // 닫혔다가 다시 열리는 알림도 앞의 담당자가 맡을 수 없으면 비워 둔다
  const f = setup();
  const approve = (by: string) => { f.mart.run("UPDATE payments SET approved_by = :by WHERE payment_id = 'P1'", { by }); return runDetection(f.env, { trigger: '직접 실행' }); };
  await approve('E1');
  await approve('E2');
  f.sys.run("UPDATE users SET scope = '[\"KR30\"]' WHERE id = 'u-1'");
  assert.equal((await approve('E1')).reopened, 1);
  assert.deepEqual(alerts(f).map((a) => [a.ref_id, a.status, a.assignee_id]), [['P1', '신규', null], ['P2', '신규', 'u-1']]);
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

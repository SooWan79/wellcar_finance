// 재고와 생산(INV)과 자금(TRY) 지표가 논리 문장대로 걸리는지 확인한다. 기준일은 2026-12-24(목)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.ts';
import type { Fixture } from './helpers/fixture.ts';
import { show } from '../src/core/format.ts';
import { addDays } from '../src/core/time.ts';
import { stopwatch } from './helpers/clock.ts';

/** 지표를 돌리면서 문장과 근거가 온전한지 함께 본다 */
function run(f: Fixture, id: string, params?: Parameters<Fixture['run']>[1], codes?: string[]) {
  const got = f.run(id, params, codes);
  for (const { hit } of got) {
    const text = [hit.title, hit.summary, ...hit.facts.map((x) => `${x.label} ${show(x.value, x.format)}`)].join('\n');
    assert.doesNotMatch(text, /null|undefined|NaN|Infinity|\[object/, `${id}: ${text}`);
    assert.doesNotMatch(hit.title + hit.summary, /[→·—!]| {2}/, `${id}: ${hit.summary}`);
    assert.match(hit.summary, /다\.$/, id);
    assert.ok(hit.title.length <= 40, `${id} 제목이 깁니다: ${hit.title}`);
    assert.ok(hit.facts.length >= 4 && hit.facts.length <= 10, `${id} 근거 ${hit.facts.length}개`);
    assert.ok(hit.facts.some((x) => x.flag), `${id} 표시한 근거가 없습니다`);
  }
  return got;
}
const refs = (f: Fixture, id: string, params?: Parameters<Fixture['run']>[1], codes?: string[]) => run(f, id, params, codes).map((x) => x.row.ref_id);
const month = (rows: { row: Record<string, unknown> }[], m: string, e = 'KR10') => rows.find((x) => x.row.month === m && x.row.entity_code === e)?.row;

function setup() {
  const f = fixture();
  f.add('employees', { emp_id: 'E1', emp_name: '김지후', bank_account: '110-222-333444' }, { emp_id: 'E2', emp_name: '박서윤', bank_account: null });
  f.add('vendors', { vendor_id: 'V1', vendor_name: '가람테크', bank_account: '301-1234-5678-01' }, { vendor_id: 'V2', vendor_name: '계좌 없음', bank_account: null }, { entity_code: 'KR30', vendor_id: 'V1', vendor_name: '건설 거래처', bank_account: '777-777' });
  f.add('items', { item_code: 'I1', item_name: '모터', item_group: '부품', unit: 'EA' }, { item_code: 'I2', item_name: '센서', item_group: '부품', unit: 'EA' });
  return f;
}
const inv = (item_code: string, warehouse: string, qty: number, value_krw: number, last_movement_date: string | null, o: Record<string, string> = {}) => ({ month: '2026-11', item_code, warehouse, qty, value_krw, last_movement_date, ...o });

test('INV-01 180일 넘게 움직이지 않은 재고를 창고 합산으로 본다', () => {
  const f = setup();
  f.add('inventory_balances',
    inv('I1', 'A창고', 10, 6_000_000, '2026-01-05'), inv('I1', 'B창고', 5, 4_000_000, '2026-06-26'), // 합쳐서 1천만 원, 181일
    inv('I2', 'A창고', 10, 90_000_000, '2026-06-27'), // 정확히 180일
    inv('I3', 'A창고', 10, 9_999_999, '2026-01-05'), inv('I4', 'A창고', 10, 90_000_000, '2026-01-05'), inv('I4', 'B창고', 1, 1, '2026-11-20'), // 한 창고에서 움직임
    inv('I5', 'A창고', 10, 90_000_000, null), inv('I6', 'A창고', 10, 90_000_000, '2026-01-05', { month: '2026-10' }), // 11월에는 남아 있지 않은 품목
    inv('I7', 'A창고', 10, 90_000_000, '2026-01-05', { month: '2026-12' }), // 아직 끝나지 않은 달
    inv('I8', 'A창고', 10, 20_000_000, '2025-12-01', { month: '2026-09', entity_code: 'KR30' })); // 법인마다 가장 최근 월말이 다르다
  const got = run(f, 'INV-01');
  assert.deepEqual(got.map((x) => [x.row.entity_code, x.row.ref_id, x.row.event_date, x.hit.amount]), [['KR10', 'I1', '2026-12-24', 10_000_000], ['KR30', 'I8', '2026-05-31', 20_000_000]]);
  assert.equal(got[0].hit.title, '181일째 그대로인 모터 1,000만 원');
  assert.deepEqual(refs(f, 'INV-01', { days: 179 }), ['I1', 'I2', 'I8']);
  assert.deepEqual(refs(f, 'INV-01', { min_krw: 9_999_999 }), ['I1', 'I3', 'I8']);
});

test('INV-02 늘리든 줄이든 3천만 원 이상인 재고 조정', () => {
  const f = setup();
  const a = (adj_id: string, value_krw: number, o = {}) => ({ adj_id, adj_date: '2026-12-08', item_code: 'I1', warehouse: '1창고', qty_diff: value_krw / 1000, value_krw, reason: '폐기', created_by: 'E1', approved_by: 'E2', ...o });
  f.add('inventory_adjustments', a('DOWN', -30_000_000), a('UP', 45_000_000, { reason: '실사차이' }), a('SMALL', -29_999_999), a('BARE', -50_000_000, { item_code: 'X9', warehouse: null, reason: null, created_by: null, approved_by: null }));
  const got = run(f, 'INV-02');
  assert.deepEqual(got.map((x) => [x.row.ref_id, x.hit.amount]), [['BARE', 50_000_000], ['DOWN', 30_000_000], ['UP', 45_000_000]]);
  assert.equal(got[1].hit.summary, '김지후가 2026년 12월 8일에 1창고의 모터 재고를 폐기 사유로 3,000만 원만큼 줄였습니다. 승인자는 박서윤입니다.');
  assert.equal(got[2].hit.title, '모터 재고 4,500만 원 늘림');
  assert.deepEqual(refs(f, 'INV-02', { min_krw: 45_000_000 }), ['BARE', 'UP']);
});

test('INV-03 가장 최근 월말에 음수인 창고가 있는 품목', () => {
  const f = setup();
  f.add('inventory_balances', inv('I1', 'A창고', -12, -600_000, null), inv('I1', 'B창고', 100, 5_000_000, null), inv('I1', 'C창고', -3, -150_000, null), inv('I2', 'A창고', 0, 0, null),
    inv('I3', 'A창고', -5, 0, null, { month: '2026-10' }), inv('I3', 'A창고', 5, 100, null), inv('I4', 'A창고', -5, -10, null, { month: '2026-12' }), { ...inv('I5', 'A창고', -1, 0, null), value_krw: null });
  const got = run(f, 'INV-03');
  assert.deepEqual(got.map((x) => [x.row.ref_id, x.row.event_date, x.row.minus_qty]), [['I1', '2026-11-30', -15], ['I5', '2026-11-30', -1]]);
  assert.equal(got[0].row.warehouses, 'A창고, C창고');
  assert.equal(got[0].hit.title, '모터 수량이 -15EA');
});

test('INV-04 월말 재고를 최근 석 달 매출원가로 나눈 일수', () => {
  const f = setup();
  f.add('inventory_balances', inv('I1', 'A창고', 1, 600, null), inv('I2', 'A창고', 1, 300, null), inv('I1', 'A창고', 1, 500, null, { month: '2026-10' }), inv('I1', 'A창고', 1, 5, null, { entity_code: 'KR30' }));
  f.add('monthly_financials', { month: '2026-09', cogs_krw: 200 }, { month: '2026-10', cogs_krw: 300 }, { month: '2026-11', cogs_krw: 400 }, { month: '2026-12', cogs_krw: 9999 });
  const got = run(f, 'INV-04');
  assert.deepEqual([month(got, '2026-11')?.value, month(got, '2026-11')?.stock_krw, month(got, '2026-11')?.cogs3_krw], [90, 900, 900]);
  assert.equal(got.length, 1); // 10월은 석 달 치 원가가 없고, KR30은 원가 자료가 없다
});

test('INV-05 불량률은 불량을 전체 생산으로 나눈다', () => {
  const f = setup();
  f.add('production_orders', { prod_no: 'P1', prod_date: '2026-11-01', good_qty: 900, defect_qty: 50 }, { prod_no: 'P2', prod_date: '2026-11-30', good_qty: 50, defect_qty: null }, { prod_no: 'P3', prod_date: '2026-12-01', good_qty: 1, defect_qty: 9 }, { prod_no: 'P4', prod_date: '2026-10-01', good_qty: 0, defect_qty: 0 });
  const got = run(f, 'INV-05');
  assert.deepEqual(got.map((x) => [x.row.month, x.row.value]), [['2026-11', 5]]);
  assert.equal(got[0].hit.title, '생산 불량률 5%');
});

const bt = (txn_id: string, o: Record<string, string | number | null> = {}) =>
  ({ txn_id, txn_at: '2026-12-08 10:00:00', direction: '출금', amount_krw: 20_000_000, account_no: '999-01', bank_name: '한길은행', counterparty_name: '가람테크', counterparty_account: '301-1234-5678-01', initiated_by: 'E1', approved_by: 'E2', ...o });

test('TRY-01 거래처와 임직원 계좌 어디에도 없는 계좌로 나간 돈', () => {
  const f = setup();
  f.add('payments', { payment_id: 'PAY1', vendor_id: 'V1', paid_at: '2026-12-08 10:00:00', payee_account: '888 000 111' }, { payment_id: 'PAY2', vendor_id: 'V1', paid_at: '2026-12-08 10:00:00', payee_account: '301-1234-5678-01' }, { payment_id: 'PAY3', vendor_id: 'V2', paid_at: '2026-12-08 10:00:00', payee_account: null });
  f.add('bank_transactions', bt('OK'), bt('SPACED', { counterparty_account: ' 301 1234 567801 ' }), bt('EMP', { counterparty_account: '110222333444' }), bt('STRANGE', { counterparty_account: '555-1' }),
    bt('ONPAY', { counterparty_account: '888-000-111', payment_id: 'PAY1' }), bt('DIFF', { counterparty_account: '888-000-111', payment_id: 'PAY2' }), bt('NOPAYACC', { counterparty_account: '555-1', payment_id: 'PAY3' }),
    bt('BLANK', { counterparty_account: null }), bt('EMPTY', { counterparty_account: '' }), bt('DASH', { counterparty_account: '-' }), bt('IN', { direction: '입금', counterparty_account: '555-1' }), bt('OWN', { counterparty_account: '99902' }), bt('OWN2', { account_no: '999-02' }),
    bt('SMALL', { counterparty_account: '555-1', amount_krw: 999_999 }), bt('MIN', { counterparty_account: '555-1', amount_krw: 1_000_000, counterparty_name: null, initiated_by: null, approved_by: null }),
    bt('OTHER', { counterparty_account: '777-777' })); // 다른 법인에만 등록된 계좌
  const got = run(f, 'TRY-01');
  assert.deepEqual(got.map((x) => x.row.ref_id).sort(), ['DIFF', 'MIN', 'NOPAYACC', 'ONPAY', 'OTHER', 'STRANGE']);
  const hit = (id: string) => got.find((x) => x.row.ref_id === id)?.hit;
  assert.match(hit('STRANGE')?.summary ?? '', /연결된 ERP 지급도 없습니다/);
  assert.match(hit('DIFF')?.summary ?? '', /지급에 적힌 계좌와도 다릅니다/);
  assert.match(hit('ONPAY')?.summary ?? '', /등록하지 않은 계좌를 지급에 바로 적어 보냈습니다/);
  assert.deepEqual(['ONPAY', 'DIFF'].map((id) => hit(id)?.facts.find((x) => x.label === '지급에 적힌 계좌')?.flag), [false, true]);
  assert.ok(!JSON.stringify(hit('DIFF')).includes('301-1234-5678-01')); // 계좌번호는 가려서 보인다
  assert.ok(refs(f, 'TRY-01', { min_krw: 999_999 }).includes('SMALL'));
  assert.deepEqual(refs(f, 'TRY-01', {}, ['KR30']), []);
});

test('TRY-01 거래처의 예전 계좌는 걸지 않는다', () => {
  const pay = (payment_id: string, paid_at: string) => ({ payment_id, vendor_id: 'V1', paid_at: `${paid_at} 10:00:00`, payee_account: '888-000-111' });
  const wire = (txn_id: string, payment_id: string) => bt(txn_id, { counterparty_account: '888-000-111', payment_id });
  const change = (o: Record<string, string>) => ({ change_id: `C-${Object.values(o).join()}`, vendor_id: 'V1', changed_at: '2026-12-10 09:00:00', field: '계좌번호', old_value: '1', new_value: '2', ...o });
  // 변경 기록에 예전 계좌로 남아 있으면 그 전에 나간 지급은 정상이다
  const logged = setup();
  logged.add('payments', pay('A', '2026-12-08'));
  logged.add('bank_transactions', wire('OLD', 'A'));
  assert.deepEqual(refs(logged, 'TRY-01'), ['OLD']);
  logged.add('vendor_changes', change({ old_value: '888 000 111' }));
  assert.deepEqual(refs(logged, 'TRY-01'), []);
  // 변경 기록을 연결하지 않은 법인에서는 석 달 넘게 써 온 계좌를 예전 계좌로 본다
  const silent = setup();
  silent.add('payments', pay('A', '2026-12-08'), pay('B', '2026-09-10'));
  silent.add('bank_transactions', wire('NEW', 'A'));
  assert.deepEqual(refs(silent, 'TRY-01'), ['NEW']);
  silent.add('payments', pay('C', '2026-09-08'));
  assert.deepEqual(refs(silent, 'TRY-01'), []);
  // 원천에 변경 전 값이 없어 새 계좌만 남은 기록도 예전 계좌를 알려 주지 못한다
  silent.add('vendor_changes', { ...change({ change_id: 'C-NEW' }), old_value: null });
  assert.deepEqual(refs(silent, 'TRY-01'), []);
  // 기록이 있는데 그 계좌가 없으면 오래 써 왔더라도 등록된 적이 없는 계좌다
  silent.add('vendor_changes', change({}));
  assert.deepEqual(refs(silent, 'TRY-01'), ['NEW']);
});

test('TRY-01 ERP 지급에 계좌가 없으면 그렇게 적는다', () => {
  const f = setup();
  f.add('payments', { payment_id: 'PAY3', vendor_id: 'V2', paid_at: '2026-12-08 10:00:00', payee_account: null });
  f.add('bank_transactions', bt('A', { counterparty_account: '555-1', payment_id: 'PAY3' }), bt('B', { counterparty_account: '555-1', payment_id: 'GONE' }));
  const got = run(f, 'TRY-01');
  assert.match(got[0].hit.summary, /연결된 지급에는 받는 계좌가 적혀 있지 않습니다/);
  assert.match(got[1].hit.summary, /연결된 지급에는 받는 계좌가 적혀 있지 않습니다/);
});

test('TRY-02 휴일과 심야에 나간 이체. 휴일은 법인 소재국 기준', () => {
  const f = setup();
  f.add('bank_transactions', bt('N22', { txn_at: '2026-12-08 22:00:00' }), bt('N21', { txn_at: '2026-12-08 21:59:59' }), bt('N05', { txn_at: '2026-12-08 05:59:59' }), bt('N06', { txn_at: '2026-12-08 06:00:00' }), bt('SUN', { txn_at: '2026-12-06 12:00:00', counterparty_name: null, initiated_by: null }),
    bt('HOL', { txn_at: '2026-10-09 12:00:00' }), bt('IN', { txn_at: '2026-12-06 12:00:00', direction: '입금' }), bt('SMALL', { txn_at: '2026-12-06 12:00:00', amount_krw: 9_999_999 }), bt('MIN', { txn_at: '2026-12-06 12:00:00', amount_krw: 10_000_000 }),
    bt('DAY', { txn_at: '2026-12-08 00:00:00' }), bt('DAYSUN', { txn_at: '2026-12-13 00:00:00' }), // 0시 정각은 원천에 날짜만 있던 것이라 휴일인지만 본다
    { entity_code: 'VN11', ...bt('VKR', { txn_at: '2026-10-09 12:00:00' }) }, { entity_code: 'VN11', ...bt('VN', { txn_at: '2026-12-18 23:41:00', amount_krw: 382_000_000 }) });
  const got = run(f, 'TRY-02');
  assert.deepEqual(got.map((x) => x.row.ref_id), ['DAYSUN', 'HOL', 'MIN', 'N05', 'N22', 'SUN', 'VN']);
  assert.equal(got[6].hit.title, '심야에 나간 3억 8,200만 원, 가람테크');
  assert.doesNotMatch(got[0].hit.summary + got[0].hit.title, /심야|0:00/);
  assert.deepEqual(refs(f, 'TRY-02', { night_from: 23 }), ['DAYSUN', 'HOL', 'MIN', 'N05', 'SUN', 'VN']);
  assert.deepEqual(refs(f, 'TRY-02', { min_krw: 300_000_000 }), ['VN']);
});

test('TRY-03 등록자가 직접 승인한 이체', () => {
  const f = setup();
  f.add('bank_transactions', bt('SELF', { approved_by: 'E1' }), bt('OK'), bt('NULLS', { initiated_by: null, approved_by: null }), bt('IN', { approved_by: 'E1', direction: '입금' }), bt('MIN', { approved_by: 'E1', amount_krw: 10_000_000 }), bt('SMALL', { approved_by: 'E1', amount_krw: 9_999_999 }), bt('GONE', { initiated_by: 'E404', approved_by: 'E404', counterparty_name: null }));
  const got = run(f, 'TRY-03');
  assert.deepEqual(got.map((x) => x.row.ref_id), ['GONE', 'MIN', 'SELF']);
  assert.equal(got[2].hit.title, '김지후가 혼자 보낸 2,000만 원');
  assert.deepEqual(refs(f, 'TRY-03', { min_krw: 9_999_999 }), ['GONE', 'MIN', 'SELF', 'SMALL']);
});

test('TRY-04 현금을 최근 석 달 평균 월 비용으로 나눈다', () => {
  const f = setup();
  f.add('monthly_financials', { month: '2026-09', cogs_krw: 60, sga_krw: 40, cash_krw: 1 }, { month: '2026-10', cogs_krw: 100, sga_krw: 100, cash_krw: null }, { month: '2026-11', cogs_krw: 200, sga_krw: 100, cash_krw: 300 }, { month: '2026-12', cogs_krw: 1, sga_krw: 1, cash_krw: 1 },
    { entity_code: 'KR30', month: '2026-11', cogs_krw: 0, sga_krw: 0, cash_krw: 10 });
  const got = run(f, 'TRY-04');
  assert.deepEqual([month(got, '2026-11')?.value, month(got, '2026-11')?.cost_krw], [1.5, 200]);
  assert.equal(month(got, '2026-10'), undefined);
  assert.equal(month(got, '2026-11', 'KR30'), undefined);
  assert.equal(got.find((x) => x.row.month === '2026-11')?.hit.title, '현금으로 버틸 수 있는 기간 1.5개월');
});

test('TRY-05 통화별 노출액의 크기를 더해 헤지 비율을 잰다', () => {
  const f = setup();
  f.add('fx_exposures', { month: '2026-11', currency: 'USD', exposure_krw: 300, hedged_krw: 200 }, { month: '2026-11', currency: 'JPY', exposure_krw: -100, hedged_krw: null }, { month: '2026-10', currency: 'USD', exposure_krw: 0, hedged_krw: 0 });
  const got = run(f, 'TRY-05');
  assert.deepEqual(got.map((x) => [x.row.month, x.row.value, x.hit.amount]), [['2026-11', 50, 200]]);
});

test('TRY-06 부채비율. 자본잠식은 가장 위험한 값으로 남긴다', () => {
  const f = setup();
  f.add('monthly_financials', { month: '2026-11', total_liabilities_krw: 500, equity_krw: 200 }, { month: '2026-10', total_liabilities_krw: 500, equity_krw: null }, { entity_code: 'KR30', month: '2026-11', total_liabilities_krw: 500, equity_krw: -20 });
  const got = run(f, 'TRY-06');
  assert.deepEqual(got.map((x) => [x.row.entity_code, x.row.month, x.row.value]), [['KR10', '2026-11', 250], ['KR30', '2026-11', 999]]);
  assert.equal(got[1].hit.title, '자본이 모두 잠식된 상태');
});

test('은행 거래 1만 건에서도 규칙 하나가 100ms 안에 끝난다', () => {
  const f = setup();
  const seq = Array.from({ length: 10_000 }, (_, i) => i);
  f.add('vendors', ...seq.slice(0, 1000).map((i) => ({ vendor_id: `W${i}`, bank_account: `220-${i}` })));
  f.add('payments', ...seq.map((i) => ({ payment_id: `P${i}`, paid_at: '2026-11-02 10:00:00', payee_account: `220-${i % 1500}` })));
  f.add('bank_transactions', ...seq.map((i) => bt(`B${i}`, { txn_at: `${addDays('2025-10-01', (i * 37) % 449)} ${String(i % 24).padStart(2, '0')}:10:00`, counterparty_account: i % 9 ? `220${i % 1500}` : null, payment_id: i % 2 ? `P${i}` : null })));
  f.add('inventory_balances', ...['2026-09', '2026-10', '2026-11'].flatMap((m) => seq.slice(0, 3000).map((i) => inv(`K${i}`, 'A창고', i, 10_000 * i, '2026-01-01', { month: m }))));
  f.add('inventory_adjustments', ...seq.map((i) => ({ adj_id: `A${i}`, adj_date: '2026-11-02', item_code: 'I1', value_krw: -5000 * i })));
  f.add('production_orders', ...seq.map((i) => ({ prod_no: `N${i}`, prod_date: addDays('2025-10-01', i % 449), good_qty: 100, defect_qty: i % 7 })));
  f.add('monthly_financials', ...['2026-09', '2026-10', '2026-11'].map((m) => ({ month: m, cogs_krw: 100 })));
  for (const id of ['TRY-01', 'TRY-02', 'TRY-03', 'INV-01', 'INV-02', 'INV-03', 'INV-04', 'INV-05']) {
    const ms = Math.min(...[1, 2, 3, 4].map(() => { const t = stopwatch(); f.run(id); return t(); }));
    assert.ok(ms < 100, `${id} ${ms.toFixed(0)}ms`);
  }
});

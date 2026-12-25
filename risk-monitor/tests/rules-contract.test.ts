import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.ts';
import type { Fixture } from './helpers/fixture.ts';
import { addDays } from '../src/core/time.ts';
import { show } from '../src/core/format.ts';
import type { RuleHit } from '../src/core/detect/rules/types.ts';
import { stopwatch } from './helpers/clock.ts';

const M = 1_000_000;
type Rec = Parameters<Fixture['add']>[1];

function base(): Fixture {
  const f = fixture();
  for (const entity_code of ['KR10', 'KR30', 'VN11']) {
    f.add('vendors', { entity_code, vendor_id: 'V1', vendor_name: '가람테크', status: '정상', subcontract: 0 }, { entity_code, vendor_id: 'V2', vendor_name: '한빛설비', status: '정상', subcontract: 1 });
    f.add('employees', { entity_code, emp_id: 'E1', emp_name: '김지후', status: '재직' }, { entity_code, emp_id: 'E2', emp_name: '박서윤', status: '퇴직' });
  }
  f.add('items', { item_code: 'I1', item_name: '구리 코일' });
  return f;
}
const po = (po_no: string, po_date: string, x: Rec = {}): Rec => ({ po_no, po_date, amount_krw: 10 * M, vendor_id: 'V1', requester_id: 'E1', approver_id: 'E2', status: '발주', currency: 'KRW', contract_no: 'C1', ...x });
const contract = (contract_no: string, x: Rec = {}): Rec => ({ contract_no, vendor_id: 'V1', title: '전산장비 유지보수', contract_type: '용역', currency: 'KRW', amount_krw: 120 * M, signed_date: '2025-12-01', start_date: '2025-12-01', end_date: '2026-11-30', auto_renew: 0, owner_id: 'E1', status: '유효', ...x });

function sound(hit: RuleHit): void {
  assert.ok(hit.title.length <= 40, `제목이 깁니다(${hit.title.length}자): ${hit.title}`);
  assert.match(hit.summary, /니다\.$/);
  assert.ok(hit.facts.length >= 4 && hit.facts.length <= 10, `사실 ${hit.facts.length}개`);
  assert.ok(hit.facts.some((x) => x.flag), '표시한 값이 없습니다');
  const text = [hit.title, hit.summary, ...hit.facts.map((x) => `${x.label} ${show(x.value, x.format)}`)].join('\n');
  assert.doesNotMatch(text, /undefined|null|NaN|Infinity|\[object|→|—|!/);
}
const soundAll = (f: Fixture, id: string): void => { const hits = f.run(id); assert.ok(hits.length > 0, id); for (const h of hits) sound(h.hit); };

test('CTR-01 자동 갱신이 없는 계약이 끝난 뒤의 발주', () => {
  const f = base();
  f.add('contracts', contract('C1'), contract('C2', { auto_renew: 1 }), contract('C3', { auto_renew: null, title: null, status: '만료' }), contract('C4', { end_date: null }), contract('C1', { entity_code: 'KR30', end_date: '2027-12-31' }));
  f.add('purchase_orders', po('A1', '2026-11-30'), po('A2', '2026-12-01'), po('A3', '2026-12-10', { contract_no: 'C2' }), po('A4', '2026-12-10', { contract_no: 'C3', requester_id: null, vendor_id: null }), po('A5', '2026-12-10', { contract_no: 'C4' }),
    po('A6', '2026-12-10', { status: '취소' }), po('A7', '2026-12-10', { contract_no: null }), po('A8', '2026-12-10', { entity_code: 'KR30' }), po('A9', '2026-12-10', { contract_no: '없는 번호' }));
  assert.deepEqual(f.run('CTR-01').map((x) => [x.row.ref_id, x.row.event_date, x.row.late_days]), [['A2', '2026-12-01', 1], ['A4', '2026-12-10', 10]]);
  soundAll(f, 'CTR-01');
  const h = f.run('CTR-01')[0].hit;
  assert.equal(h.title, '가람테크 발주, 계약 끝난 지 1일');
  assert.equal(h.summary, "김지후가 2026년 12월 1일에 가람테크에 1,000만 원을 발주했는데, 근거인 '전산장비 유지보수' 계약은 2026년 11월 30일에 끝났고 자동 갱신 조항이 없습니다.");
  assert.match(f.run('CTR-01')[1].hit.summary, /^2026년 12월 10일에 이름 없는 거래처에 .* 근거인 계약 C3은 /);
});

test('CTR-02 계약서에 서명하기 전에 낸 발주', () => {
  const f = base();
  f.add('contracts', contract('C1', { signed_date: '2026-12-10', title: '배관 공사 도급계약' }), contract('C2', { signed_date: null }), contract('C1', { entity_code: 'VN11' }));
  f.add('purchase_orders', po('A1', '2026-12-09'), po('A2', '2026-12-10'), po('A3', '2026-12-01', { contract_no: 'C2' }), po('A4', '2026-12-01', { status: '취소' }), po('A5', '2026-12-01', { status: null, requester_id: null }), po('A6', '2026-12-01', { entity_code: 'VN11' }));
  assert.deepEqual(f.run('CTR-02').map((x) => [x.row.ref_id, x.row.early_days]), [['A1', 1], ['A5', 9]]);
  soundAll(f, 'CTR-02');
  assert.match(f.run('CTR-02')[0].hit.summary, /발주했는데, '배관 공사 도급계약'은 1일 뒤인 12월 10일에 서명했습니다\.$/);
});

test('CTR-03 30일 안에 끝나는 유효 계약', () => {
  const f = base(); // 오늘은 2026-12-24
  f.add('contracts', contract('C1', { end_date: '2026-12-24' }), contract('C2', { end_date: '2027-01-23' }), contract('C3', { end_date: '2027-01-24' }), contract('C4', { end_date: '2026-12-23' }),
    contract('C5', { end_date: '2027-01-01', auto_renew: 1 }), contract('C6', { end_date: '2027-01-01', status: '해지' }), contract('C7', { end_date: '2027-01-01', owner_id: null, vendor_id: null, title: null, amount_krw: null }), contract('C8', { end_date: null }));
  assert.deepEqual(f.run('CTR-03').map((x) => [x.row.ref_id, x.row.event_date, x.row.days_left]), [['C1', '2026-11-24', 0], ['C2', '2026-12-24', 30], ['C7', '2026-12-02', 8]]);
  assert.deepEqual(f.refs('CTR-03', { days: 31 }), ['C1', 'C2', 'C3', 'C7']);
  assert.deepEqual(f.refs('CTR-03', { days: 7 }), ['C1']);
  soundAll(f, 'CTR-03');
  const [c1, c2, c7] = f.run('CTR-03');
  assert.equal(c1.hit.title, '가람테크 계약, 오늘 끝남');
  assert.equal(c2.hit.summary, "가람테크와 맺은 '전산장비 유지보수' 계약이 2027년 1월 23일에 끝나는데 자동 갱신 조항이 없습니다. 담당자는 김지후입니다.");
  assert.match(c7.hit.summary, /등록된 담당자가 없습니다\.$/);
});

test('CTR-04 계약 단가보다 2% 넘게 비싼 발주', () => {
  const f = base();
  f.add('contracts', contract('C1', { unit_price: 1000, item_code: 'I1', contract_type: '단가계약' }), contract('C2', { unit_price: 10, item_code: null, currency: null }), contract('C3', { unit_price: null }), contract('C1', { entity_code: 'KR30', unit_price: 9000 }));
  const o = (no: string, unit_price: number, x: Rec = {}) => po(no, '2026-12-01', { unit_price, qty: 1000, item_code: 'I1', amount_krw: unit_price * 1000, ...x });
  f.add('purchase_orders', o('A1', 1020), o('A2', 1021), o('A3', 1500, { item_code: 'I2' }), o('A4', 1500, { currency: 'USD' }), o('A5', 1500, { status: '취소' }), o('A6', 1500, { entity_code: 'KR30' }), o('A7', 1500, { contract_no: 'C3' }),
    o('B1', 10.2, { contract_no: 'C2' }), o('B2', 10.21, { contract_no: 'C2', item_code: null, requester_id: null, currency: 'USD' }));
  assert.deepEqual(f.refs('CTR-04'), ['A2', 'B2']);
  assert.deepEqual(f.refs('CTR-04', { pct: 1 }), ['A1', 'A2', 'B1', 'B2']);
  soundAll(f, 'CTR-04');
  f.add('purchase_orders', o('A8', 1250));
  const a8 = f.run('CTR-04').find((x) => x.row.ref_id === 'A8')!;
  assert.equal(a8.hit.title, '가람테크 단가, 계약보다 25% 높음');
  assert.match(a8.hit.summary, /구리 코일을 단가 1,250원으로 발주했습니다\. 계약 단가 1,000원보다 25% 높아 25만 원을 더 내게 됩니다\.$/);
});

/** 하도급 업체 V2의 발주, 입고, 송장, 지급을 한 번에 넣는다 */
function subcontract(f: Fixture, k: string, received: string[], paid: [string, number][], x: Rec = {}): void {
  const entity_code = x.entity_code ?? 'KR10';
  received.forEach((gr_date, i) => f.add('goods_receipts', { entity_code, gr_no: `G${k}-${i}`, po_no: `O${k}`, gr_date, vendor_id: 'V2' }));
  f.add('ap_invoices', { entity_code, invoice_id: `A${k}`, vendor_id: 'V2', vendor_invoice_no: `N${k}`, po_no: `O${k}`, invoice_date: received[0] ?? '2026-08-01', posting_date: '2026-08-05', amount_krw: 30 * M, status: paid.length ? '지급완료' : '미지급', ...x });
  paid.forEach(([paid_at, amount_krw], i) => f.add('payments', { entity_code, payment_id: `P${k}-${i}`, invoice_id: `A${k}`, vendor_id: 'V2', paid_at, amount_krw }));
}

test('CMP-01 하도급 물건을 받고 60일이 지나 지급했거나 아직 지급하지 않은 송장', () => {
  const f = base(); // 오늘은 2026-12-24. 60일 전은 10월 25일
  subcontract(f, '01', ['2026-08-01'], [['2026-09-30 10:00:00', 30 * M]]); // 60일째 지급
  subcontract(f, '02', ['2026-08-01'], [['2026-10-01 10:00:00', 30 * M]]); // 61일째 지급
  subcontract(f, '03', ['2026-10-25'], []); // 오늘이 60일째
  subcontract(f, '04', ['2026-10-24'], []); // 오늘이 61일째
  subcontract(f, '05', ['2026-08-01'], [], { vendor_id: 'V1' }); // 하도급이 아님
  subcontract(f, '06', ['2026-08-01'], [], { entity_code: 'VN11' }); // 해외법인
  subcontract(f, '07', [], []); // 아직 받지 않음
  subcontract(f, '08', ['2026-08-01'], [['2026-09-01 10:00:00', 10 * M]], { status: '미지급' }); // 일부만 지급
  subcontract(f, '09', ['2026-08-01'], [['2026-09-01 10:00:00', 30 * M], ['2026-12-01 10:00:00', 30 * M]]); // 기한 안에 다 냈고 나중에 한 번 더 나갔다
  subcontract(f, '10', ['2026-08-01'], [], { status: '지급완료' }); // 지급 기록이 없는 완료
  subcontract(f, '11', ['2026-08-01'], [], { status: '보류' });
  subcontract(f, '12', ['2026-07-01', '2026-11-20'], [], { invoice_date: '2026-11-25' }); // 나눠 받은 뒤 청구한 송장은 마지막 입고일부터 센다
  subcontract(f, '13', ['2026-08-10'], [], { invoice_date: '2026-08-01' }); // 송장이 먼저 왔다
  subcontract(f, '14', ['2026-08-01'], [['2026-09-01 10:00:00', 10 * M], ['2026-10-20 10:00:00', 20 * M]]); // 나눠 지급, 잔금이 늦었다
  subcontract(f, '15', ['2026-07-01'], [['2026-09-24 10:00:00', 30 * M]]); // 늦었지만 석 달 전에 다 줬다
  subcontract(f, '16', ['2026-08-01'], [], { status: 'PAID' }); // 뜻을 모르는 상태값은 미지급으로 단정하지 않는다
  assert.deepEqual(f.run('CMP-01').map((x) => [x.row.ref_id, x.row.event_date, x.row.elapsed_days]), [
    ['A02', '2026-10-01', 61], ['A04', '2026-12-24', 61], ['A08', '2026-10-01', 145], ['A11', '2026-10-01', 145], ['A13', '2026-10-10', 136], ['A14', '2026-10-01', 80]]);
  assert.deepEqual(f.refs('CMP-01', { days: 100 }), ['A08', 'A11', 'A13']);
  assert.ok(f.refs('CMP-01', { days: 59 }).includes('A01') && f.refs('CMP-01', { days: 59 }).includes('A03'));
  soundAll(f, 'CMP-01');
  const by = Object.fromEntries(f.run('CMP-01').map((x) => [x.row.ref_id, x.hit]));
  assert.equal(by.A02.title, '한빛설비 하도급 대금 1일 늦게 지급');
  assert.equal(by.A02.summary, '2026년 8월 1일에 한빛설비의 물건을 받았는데, 대금 3,000만 원은 61일이 지난 10월 1일에 지급을 마쳤습니다.');
  assert.equal(by.A11.title, '한빛설비 하도급 대금 미지급, 기한 85일 지남');
  assert.match(by.A08.summary, /145일이 지나도록 대금 3,000만 원 가운데 1,000만 원만 지급했습니다\.$/);
});

test('CMP-02 명단과 이름이 같은 거래처와 고객', () => {
  const f = base();
  f.add('watchlist', { list_id: 'W1', party_name: 'Orion Trading Co., Ltd.', country: 'RU', reason: '수출통제', listed_date: '2026-03-01' }, { list_id: 'W2', party_name: 'ORION TRADING', country: 'RU', reason: '제재', listed_date: '2026-05-01' },
    { list_id: 'W3', party_name: '(주)한길상사', country: 'KR', reason: '거래주의', listed_date: '2026-01-01' }, { list_id: 'W4', party_name: '주식회사', country: 'KR', reason: '소송' });
  f.add('vendors', { vendor_id: 'X1', vendor_name: 'orion trading', country: 'AE', created_date: '2025-01-01' }, { vendor_id: 'X2', vendor_name: 'Orion Trading East', created_date: '2025-01-01' }, { vendor_id: 'X3', vendor_name: '한길 상사 주식회사', created_date: '2025-02-03' }, { vendor_id: 'X4', vendor_name: null }, { vendor_id: 'X5', vendor_name: '㈜' });
  f.add('customers', { customer_id: 'X1', customer_name: '한길상사', country: 'KR', created_date: '2025-04-01' }, { customer_id: 'Y2', customer_name: '한길', created_date: '2025-04-01' }, { entity_code: 'KR30', customer_id: 'Y3', customer_name: '한길상사' });
  f.add('payments', { payment_id: 'P1', vendor_id: 'X1', paid_at: '2026-10-05 11:00:00', amount_krw: 70 * M }, { payment_id: 'P2', vendor_id: 'X1', paid_at: '2025-11-05 11:00:00', amount_krw: 500 * M });
  f.add('purchase_orders', po('A1', '2026-11-03', { vendor_id: 'X1' }), po('A2', '2026-12-03', { vendor_id: 'X1', status: '취소' }), po('A3', '2026-12-03', { vendor_id: 'X1', entity_code: 'KR30' }));
  f.add('ar_invoices', { ar_id: 'R1', customer_id: 'X1', revenue_date: '2026-09-09', amount_krw: 40 * M });
  const got = f.run('CMP-02').map((x) => [x.row.entity_code, x.row.ref_type, x.row.ref_id, x.row.event_date, x.hit.amount]).sort();
  assert.deepEqual(got, [['KR10', 'customers', 'X1', '2026-09-09', 40 * M], ['KR10', 'vendors', 'X1', '2026-11-03', 70 * M], ['KR10', 'vendors', 'X3', '2025-02-03', null], ['KR30', 'customers', 'Y3', '2026-12-24', null]]);
  assert.deepEqual(f.refs('CMP-02', {}, ['KR30']), ['Y3']);
  soundAll(f, 'CMP-02');
  const x1 = f.run('CMP-02').find((x) => x.row.ref_type === 'vendors' && x.row.ref_id === 'X1')!.hit;
  assert.equal(x1.title, '거래처 orion trading, 주의 명단과 이름 같음');
  assert.match(x1.summary, /등재 사유: 수출통제, 제재/);
  assert.match(x1.summary, /마지막 거래일은 2026년 11월 3일이고 최근 1년 지급한 금액은 7,000만 원입니다\.$/);
});

test('CMP-03 특수관계자와 맺은 5천만 원 이상 수의계약', () => {
  const f = base();
  f.add('vendors', { vendor_id: 'R1', vendor_name: '누리벨에셋', related_party: 1 }, { vendor_id: 'R2', vendor_name: null, related_party: 1 });
  f.add('vendors', { entity_code: 'KR30', vendor_id: 'V9', vendor_name: '남남', related_party: 0 });
  const o = (no: string, amount_krw: number, x: Rec = {}) => po(no, '2026-12-01', { vendor_id: 'R1', contract_method: '수의계약', amount_krw, ...x });
  f.add('purchase_orders', o('A1', 50 * M), o('A2', 50 * M - 1), o('A3', 90 * M, { contract_method: '경쟁입찰' }), o('A4', 90 * M, { contract_method: '단가계약' }), o('A5', 90 * M, { vendor_id: 'V1' }), o('A6', 90 * M, { status: '취소' }),
    o('A7', 90 * M, { vendor_id: 'R2', requester_id: null, approver_id: null }), o('A8', 90 * M, { entity_code: 'KR30', vendor_id: 'V9' }));
  assert.deepEqual(f.refs('CMP-03'), ['A1', 'A7']);
  assert.deepEqual(f.refs('CMP-03', { min_krw: 60 * M }), ['A7']);
  soundAll(f, 'CMP-03');
  assert.equal(f.run('CMP-03')[0].hit.title, '특수관계 누리벨에셋과 수의계약 5,000만 원');
});

// 실제 규모(지급 5천 건)에서 100ms가 목표다. 여기서는 두 배인 1만 건을 넣고 200ms로 본다
test('지급 1만 건에서도 규칙마다 금방 끝난다', () => {
  const f = base();
  const codes = ['HQ01', 'KR10', 'KR30', 'VN11'];
  f.mart.exec('DELETE FROM vendors');
  for (const entity_code of codes) {
    f.add('vendors', ...Array.from({ length: 250 }, (_, k): Rec => ({ entity_code, vendor_id: `V${k}`, vendor_name: `업체${k} 주식회사`, created_date: '2025-10-01', subcontract: k % 4 ? 0 : 1, related_party: k % 20 ? 0 : 1 })));
    f.add('customers', ...Array.from({ length: 250 }, (_, k): Rec => ({ entity_code, customer_id: `C${k}`, customer_name: `고객${k}`, created_date: '2025-10-01' })));
    f.add('contracts', ...Array.from({ length: 250 }, (_, k): Rec => contract(`C${k}`, { entity_code, vendor_id: `V${k}`, unit_price: 1000, signed_date: '2026-01-01' })));
  }
  f.add('watchlist', ...Array.from({ length: 300 }, (_, k): Rec => ({ list_id: `W${k}`, party_name: k < 5 ? `(주)업체${k}` : `명단${k}`, reason: '제재' })));
  const day = (i: number) => addDays('2025-10-01', (i * 7) % 440);
  const rows = Array.from({ length: 10_000 }, (_, i) => i);
  const at = (i: number) => ({ entity_code: codes[i % 4], vendor_id: `V${(i * 13) % 250}` });
  f.add('purchase_orders', ...rows.map((i): Rec => ({ ...at(i), po_no: `O${i}`, po_date: day(i), amount_krw: (i % 60) * M, unit_price: 1000 + (i % 40), qty: 10, currency: 'KRW', contract_no: i % 3 ? null : `C${(i * 13) % 250}`, contract_method: i % 2 ? '수의계약' : '경쟁입찰', status: '입고완료' })));
  f.add('goods_receipts', ...rows.map((i): Rec => ({ ...at(i), gr_no: `G${i}`, po_no: `O${i}`, gr_date: addDays(day(i), 5) })));
  f.add('ap_invoices', ...rows.map((i): Rec => ({ ...at(i), invoice_id: `A${i}`, po_no: `O${i}`, invoice_date: addDays(day(i), 6), posting_date: addDays(day(i), 7), amount_krw: (1 + (i % 60)) * M, status: '지급완료' })));
  f.add('payments', ...rows.map((i): Rec => ({ ...at(i), payment_id: `P${i}`, invoice_id: `A${i}`, paid_at: `${addDays(day(i), 40 + (i % 40))} 10:00:00`, amount_krw: (1 + (i % 60)) * M })));
  for (const id of ['CTR-01', 'CTR-02', 'CTR-03', 'CTR-04', 'CMP-01', 'CMP-02', 'CMP-03']) {
    const times = [0, 1, 2].map(() => { const t = stopwatch(); f.run(id); return t(); });
    const ms = Math.min(...times);
    if (process.env.SHOW_TIME) console.log(id, `${ms.toFixed(1)}ms`, f.run(id).length);
    assert.ok(ms < 200, `${id}: ${ms.toFixed(0)}ms`);
  }
});

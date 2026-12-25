import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.ts';
import type { Fixture } from './helpers/fixture.ts';
import { addDays } from '../src/core/time.ts';
import { show } from '../src/core/format.ts';
import type { RuleHit } from '../src/core/detect/rules/types.ts';
import { stopwatch } from './helpers/clock.ts';

const M = 1_000_000;
const LIMIT = 50 * M;
type Rec = Parameters<Fixture['add']>[1];

function base(): Fixture {
  const f = fixture();
  for (const entity_code of ['KR10', 'KR30', 'VN11']) {
    f.add('vendors', { entity_code, vendor_id: 'V1', vendor_name: '가람테크', status: '정상' }, { entity_code, vendor_id: 'V2', vendor_name: '한빛설비', status: '정상' });
    f.add('employees', { entity_code, emp_id: 'E1', emp_name: '김지후', bank_account: '110-222-333444', status: '재직' }, { entity_code, emp_id: 'E2', emp_name: '박서윤', bank_account: '220-111-555666', status: '재직' });
  }
  f.add('items', { item_code: 'I1', item_name: '구리 코일', item_group: '원자재' }, { item_code: 'S1', item_name: '설비 점검', item_group: '용역' });
  return f;
}
const po = (po_no: string, po_date: string, amount_krw: number, x: Rec = {}): Rec => ({ po_no, po_date, amount_krw, vendor_id: 'V1', requester_id: 'E1', approver_id: 'E2', status: '발주', currency: 'KRW', ...x });
const inv = (invoice_id: string, amount_krw: number, x: Rec = {}): Rec => ({ invoice_id, amount_krw, vendor_id: 'V1', vendor_invoice_no: `N-${invoice_id}`, posting_date: '2026-12-01', invoice_date: '2026-12-01', currency: 'KRW', ...x });
const pay = (payment_id: string, invoice_id: string | null, paid_at: string, amount_krw: number, x: Rec = {}): Rec => ({ payment_id, invoice_id, paid_at, amount_krw, amount: amount_krw, currency: 'KRW', vendor_id: 'V1', created_by: 'E1', approved_by: 'E2', ...x });

/** 문장에 빈 값이 새지 않고, 사실이 4~10개이고, 문제 되는 값이 표시돼 있는지 */
function sound(hit: RuleHit): void {
  assert.ok(hit.title.length <= 40, `제목이 깁니다(${hit.title.length}자): ${hit.title}`);
  assert.match(hit.summary, /니다\.$/);
  assert.ok(hit.facts.length >= 4 && hit.facts.length <= 10, `사실 ${hit.facts.length}개`);
  assert.ok(hit.facts.some((x) => x.flag), '표시한 값이 없습니다');
  const text = [hit.title, hit.summary, ...hit.facts.map((x) => `${x.label} ${show(x.value, x.format)}`)].join('\n');
  assert.doesNotMatch(text, /undefined|null|NaN|Infinity|\[object|→|—|!/);
}
const soundAll = (f: Fixture, id: string): void => { const hits = f.run(id); assert.ok(hits.length > 0, id); for (const h of hits) sound(h.hit); };

test('P2P-01 같은 송장을 30일 안에 다시 지급하면 두 번째부터 잡는다', () => {
  const f = base();
  f.add('ap_invoices', inv('A1', 33 * M, { vendor_invoice_no: 'INV-2026 001' }), inv('A2', 33 * M, { vendor_invoice_no: 'inv2026/001' }), inv('A3', 33 * M, { vendor_invoice_no: 'INV-2026-0O1' }),
    inv('B1', 10 * M), inv('B2', 10 * M), inv('C1', 7 * M, { vendor_invoice_no: null }), inv('C2', 7 * M, { vendor_invoice_no: null }), inv('A9', 33 * M, { vendor_id: 'V2', vendor_invoice_no: 'INV-2026 001' }));
  f.add('payments',
    pay('P1', 'A1', '2026-11-02 10:00:00', 33 * M), pay('P2', 'A2', '2026-11-20 10:00:00', 33 * M), pay('P3', 'A1', '2026-11-25 10:00:00', 33 * M),
    pay('P4', 'A3', '2026-11-21 10:00:00', 33 * M), // 글자가 다르다(0과 O)
    pay('P5', 'A9', '2026-11-21 10:00:00', 33 * M, { vendor_id: 'V2' }), // 다른 거래처
    pay('P6', 'A1', '2026-11-22 10:00:00', 12 * M), // 다른 금액
    pay('B1', 'B1', '2026-10-01 10:00:00', 10 * M), pay('B2', 'B1', '2026-10-31 23:00:00', 10 * M), pay('B3', 'B1', '2026-12-01 09:00:00', 10 * M), // 30일은 안, 31일은 밖
    pay('C1', 'C1', '2026-11-02 10:00:00', 7 * M), pay('C2', 'C2', '2026-11-03 10:00:00', 7 * M), pay('C3', 'C2', '2026-11-04 10:00:00', 7 * M), // 번호가 없으면 같은 전표만
    pay('D1', null, '2026-11-02 10:00:00', 5 * M), pay('D2', null, '2026-11-03 10:00:00', 5 * M)); // 송장을 모르는 지급
  f.add('ap_invoices', inv('A1', 33 * M, { entity_code: 'KR30', vendor_invoice_no: 'INV-2026 001' }));
  f.add('payments', pay('P1', 'A1', '2026-11-03 10:00:00', 33 * M, { entity_code: 'KR30' })); // 다른 법인
  assert.deepEqual(f.refs('P2P-01'), ['B2', 'C3', 'P2', 'P3']);
  assert.deepEqual(f.refs('P2P-01', { days: 31 }), ['B2', 'B3', 'C3', 'P2', 'P3']);
  assert.deepEqual(f.refs('P2P-01', {}, ['KR30']), []);
  soundAll(f, 'P2P-01');
  const p2 = f.run('P2P-01').find((x) => x.row.ref_id === 'P2')!;
  assert.equal(p2.hit.title, '가람테크에 다시 나간 3,300만 원');
  assert.equal(p2.hit.summary, '2026년 11월 2일에 가람테크의 송장 inv2026/001 대금을 보냈는데, 18일 뒤인 11월 20일에 같은 송장으로 3,300만 원이 다시 나갔습니다.');
});

test('P2P-01 외화는 원화 환산액이 달라도 거래 통화 금액이 같으면 잡는다', () => {
  const f = base();
  f.add('ap_invoices', inv('A1', 13 * M, { entity_code: 'VN11', currency: 'USD', amount: 10_000 }));
  f.add('payments', pay('P1', 'A1', '2026-10-30 10:00:00', 13 * M, { entity_code: 'VN11', currency: 'USD', amount: 10_000 }), pay('P2', 'A1', '2026-11-02 10:00:00', 13.2 * M, { entity_code: 'VN11', currency: 'USD', amount: 10_000 }));
  assert.deepEqual(f.refs('P2P-01'), ['P2']);
});

test('P2P-02 발주번호가 없는 500만 원 이상 송장', () => {
  const f = base();
  f.add('ap_invoices', inv('A1', 5 * M), inv('A2', 5 * M - 1), inv('A3', 9 * M, { po_no: 'PO-1' }), inv('A4', 9 * M, { po_no: ' ', created_by: 'E1' }), inv('A5', 9 * M, { vendor_id: 'V9', vendor_invoice_no: null }));
  assert.deepEqual(f.refs('P2P-02'), ['A1', 'A4', 'A5']);
  assert.deepEqual(f.refs('P2P-02', { min_krw: 6 * M }), ['A4', 'A5']);
  soundAll(f, 'P2P-02');
  assert.equal(f.run('P2P-02')[1].hit.summary, '김지후가 2026년 12월 1일에 가람테크의 송장 900만 원을 장부에 올렸는데, 연결된 발주번호가 없습니다.');
});

test('P2P-03 이어진 분할 발주는 한 묶음이고 대표는 첫 발주다', () => {
  const f = base();
  f.add('purchase_orders',
    // 엿새 동안 네 번. 두 번째 발주에서 한도를 넘는다
    po('A1', '2026-12-01', 48 * M, { contract_method: '수의계약' }), po('A2', '2026-12-03', 47 * M), po('A3', '2026-12-05', 49 * M), po('A4', '2026-12-07', 47 * M),
    // 이레를 넘게 이어져도 겹치는 구간이면 같은 묶음
    po('A5', '2026-12-12', 45 * M),
    // 멀리 떨어진 발주는 다른 건
    po('A6', '2026-11-01', 30 * M));
  const got = f.run('P2P-03');
  assert.deepEqual(got.map((x) => [x.row.ref_id, x.row.event_date, x.row.order_count, x.hit.amount]), [['A1', '2026-12-03', 5, 236 * M]]);
  sound(got[0].hit);
  assert.equal(got[0].hit.title, '가람테크 발주 5건, 합계 2억 3,600만 원');
  assert.match(got[0].hit.summary, /^김지후가 2026년 12월 1일부터 12월 12일까지 가람테크에 5번 나눠 발주했습니다/);
  assert.match(String(got[0].hit.facts.find((x) => x.label === '발주 내역')?.value), /^12월 1일 4,800만 원, 12월 3일 4,700만 원/);
});

test('P2P-03 뒤에 발주가 더 들어와도 대표와 날짜가 그대로다', () => {
  const f = base();
  f.add('purchase_orders', po('A1', '2026-12-01', 30 * M), po('A2', '2026-12-03', 30 * M));
  const before = f.run('P2P-03').map((x) => [x.row.ref_id, x.row.event_date]);
  f.add('purchase_orders', po('A0', '2026-12-08', 30 * M));
  assert.deepEqual(f.run('P2P-03').map((x) => [x.row.ref_id, x.row.event_date]), before);
  assert.deepEqual(before, [['A1', '2026-12-03']]);
});

test('P2P-03 경계: 한도와 같은 합계, 이레를 넘긴 간격, 한도 이상 한 건은 걸지 않는다', () => {
  const cases: [string, Rec[], boolean][] = [
    ['합계가 한도와 같음', [po('A', '2026-12-01', 25 * M), po('B', '2026-12-02', 25 * M)], false],
    ['한도를 1원 넘음', [po('A', '2026-12-01', 25 * M), po('B', '2026-12-02', 25 * M + 1)], true],
    ['이레 간격', [po('A', '2026-12-01', 30 * M), po('B', '2026-12-08', 30 * M)], true],
    ['여드레 간격', [po('A', '2026-12-01', 30 * M), po('B', '2026-12-09', 30 * M)], false],
    ['같은 날', [po('A', '2026-12-01', 30 * M), po('B', '2026-12-01', 30 * M)], true],
    ['한 건이 한도와 같음', [po('A', '2026-12-01', LIMIT), po('B', '2026-12-02', 20 * M)], false],
    ['한 건', [po('A', '2026-12-01', 49 * M)], false],
    ['취소한 발주', [po('A', '2026-12-01', 30 * M), po('B', '2026-12-02', 30 * M, { status: '취소' })], false],
    ['요청자가 다름', [po('A', '2026-12-01', 30 * M), po('B', '2026-12-02', 30 * M, { requester_id: 'E2' })], false],
    ['요청자를 모름', [po('A', '2026-12-01', 30 * M, { requester_id: null }), po('B', '2026-12-02', 30 * M, { requester_id: null })], false],
    ['거래처가 다름', [po('A', '2026-12-01', 30 * M), po('B', '2026-12-02', 30 * M, { vendor_id: 'V2' })], false],
    ['법인이 다름', [po('A', '2026-12-01', 30 * M), po('B', '2026-12-02', 30 * M, { entity_code: 'KR30' })], false],
  ];
  for (const [name, rows, want] of cases) {
    const f = base();
    f.add('purchase_orders', ...rows);
    assert.equal(f.refs('P2P-03').length, want ? 1 : 0, name);
    if (want) soundAll(f, 'P2P-03');
  }
});

test('P2P-03 떨어진 두 묶음은 따로 잡고, 법인마다 자기 전결 한도로 본다', () => {
  const f = base();
  f.add('purchase_orders', po('A1', '2026-10-01', 30 * M), po('A2', '2026-10-01', 30 * M), po('A3', '2026-10-01', 30 * M), po('B1', '2026-12-01', 30 * M), po('B2', '2026-12-05', 30 * M),
    po('C1', '2026-12-01', 30 * M, { entity_code: 'VN11' }), po('C2', '2026-12-05', 30 * M, { entity_code: 'VN11' }));
  f.mart.run("UPDATE entities SET approval_limit_krw = 100000000 WHERE entity_code = 'VN11'");
  assert.deepEqual(f.refs('P2P-03'), ['A1', 'B1']);
  assert.deepEqual(f.refs('P2P-03', { days: 3 }), ['A1']);
  // 두 달 간격까지 묶으면 하나가 된다
  assert.equal(f.run('P2P-03', { days: 60 })[0].row.order_count, 3);
  assert.equal(f.run('P2P-03', { days: 61 })[0].row.order_count, 5);
});

test('P2P-04 전결 한도의 95% 이상 100% 미만', () => {
  const f = base();
  f.add('purchase_orders', po('A1', '2026-12-01', 47.5 * M), po('A2', '2026-12-01', 47.5 * M - 1), po('A3', '2026-12-01', LIMIT - 1), po('A4', '2026-12-01', LIMIT), po('A5', '2026-12-01', 48 * M, { status: '취소' }), po('A6', '2026-12-01', 48 * M, { status: null, requester_id: null, approver_id: null, vendor_id: 'V9' }));
  assert.deepEqual(f.refs('P2P-04'), ['A1', 'A3', 'A6']);
  assert.deepEqual(f.refs('P2P-04', { pct: 96 }), ['A3', 'A6']);
  soundAll(f, 'P2P-04');
  f.mart.run("UPDATE entities SET approval_limit_krw = 100000000 WHERE entity_code = 'KR10'");
  assert.deepEqual(f.refs('P2P-04'), []);
});

test('P2P-05 단가가 3% 넘게 높거나 수량이 2% 넘게 많은 송장', () => {
  const f = base();
  const order = (no: string, unit_price: number, qty: number, got: number | null, x: Rec = {}) => {
    f.add('purchase_orders', po(no, '2026-11-01', unit_price * qty, { unit_price, qty, item_code: 'I1', ...x }));
    if (got != null) f.add('goods_receipts', { gr_no: `G-${no}`, po_no: no, gr_date: '2026-11-20', qty: got, vendor_id: 'V1' });
  };
  order('O1', 1000, 100, 100); order('O2', 1000, 100, 100); order('O3', 10, 100, 100); order('O4', 1000, 100, 100); order('O5', 1000, 100, 100); order('O6', 1000, 100, null); order('O7', 1000, 100, 100); order('O8', 1000, 100, 60);
  const bill = (id: string, po_no: string, unit_price: number, qty: number, x: Rec = {}) => inv(id, unit_price * qty, { po_no, unit_price, qty, ...x });
  f.add('ap_invoices',
    bill('A1', 'O1', 1030, 100), // 딱 3%
    bill('A2', 'O2', 1031, 100), bill('A3', 'O3', 10.3, 100), // 소수 단가도 딱 3%면 걸지 않는다
    bill('A4', 'O4', 1000, 102), bill('A5', 'O5', 1000, 103),
    bill('A6', 'O6', 1000, 100), // 입고 기록이 없으면 견줄 수량이 없다
    bill('A7a', 'O7', 1000, 60, { posting_date: '2026-12-01' }), bill('A7b', 'O7', 1000, 60, { posting_date: '2026-12-05' }), // 나눠 청구해 합이 넘는다
    bill('A8', 'O8', 1100, 100), bill('A9', 'O1', 5000, null as never, { currency: 'USD' })); // 통화가 다르면 견주지 않는다
  assert.deepEqual(f.refs('P2P-05'), ['A2', 'A5', 'A7b', 'A8']);
  assert.deepEqual(f.refs('P2P-05', { price_pct: 5, qty_pct: 5 }), ['A7b', 'A8']);
  soundAll(f, 'P2P-05');
  const by = Object.fromEntries(f.run('P2P-05').map((x) => [x.row.ref_id, x.hit]));
  assert.equal(by.A2.title, '가람테크 송장, 발주 단가보다 3.1% 높음');
  assert.match(by.A2.summary, /발주 단가는 1,000원인데 1,031원으로 청구했습니다\.$/);
  assert.match(by.A7b.summary, /받은 수량은 100인데 청구 수량은 앞선 송장까지 더해 120입니다\.$/);
  assert.equal(by.A7b.title, '가람테크 송장, 입고 수량보다 20% 많음');
  assert.equal(by.A8.title, '가람테크 송장, 단가와 수량 모두 초과');
  // 입고를 0으로 적은 발주에 청구한 송장
  order('O9', 1000, 100, 0);
  f.add('ap_invoices', bill('Z1', 'O9', 1000, 100));
  const z1 = f.run('P2P-05').find((x) => x.row.ref_id === 'Z1')!.hit;
  sound(z1);
  assert.equal(z1.title, '가람테크 송장, 받은 수량 없음');
});

test('P2P-06 작성자가 직접 승인한 지급', () => {
  const f = base();
  f.add('payments', pay('P1', null, '2026-12-01 10:00:00', M, { approved_by: 'E1' }), pay('P2', null, '2026-12-01 10:00:00', M - 1, { approved_by: 'E1' }), pay('P3', null, '2026-12-01 10:00:00', M), pay('P4', null, '2026-12-01 10:00:00', M, { approved_by: null }),
    pay('P5', null, '2026-12-01 10:00:00', M, { created_by: null, approved_by: null }), pay('P6', null, '2026-12-01 10:00:00', M, { created_by: 'E9', approved_by: 'E9', vendor_id: null }));
  assert.deepEqual(f.refs('P2P-06'), ['P1', 'P6']);
  assert.deepEqual(f.refs('P2P-06', { min_krw: 2 * M }), []);
  soundAll(f, 'P2P-06');
  assert.equal(f.run('P2P-06')[0].hit.title, '김지후가 혼자 처리한 지급 100만 원');
});

test('P2P-07 바뀐 계좌로 14일 안에 나간 천만 원 이상 지급', () => {
  const f = base();
  const change = (change_id: string, changed_at: string, old_value: string | null, new_value: string, x: Rec = {}): Rec => ({ change_id, vendor_id: 'V1', field: '계좌번호', changed_at, old_value, new_value, changed_by: 'E1', ...x });
  f.add('vendor_changes', change('C1', '2026-12-01 15:10:00', '100-1', '999-888-777'), change('C2', '2026-12-05 15:10:00', '999-888-777', '555-444-333', { changed_by: null }),
    change('C3', '2026-12-01 09:00:00', '123-456', '123456', { vendor_id: 'V2' }), change('C4', '2026-12-01 09:00:00', '가', '777-777', { vendor_id: 'V2', field: '주소' }));
  f.add('payments',
    pay('P1', null, '2026-12-03 23:41:00', 382 * M, { payee_account: '999 888 777' }),
    pay('P2', null, '2026-12-03 10:00:00', 10 * M, { payee_account: '100-1' }), // 옛 계좌
    pay('P3', null, '2026-12-15 10:00:00', 10 * M, { payee_account: '999888777' }), pay('P4', null, '2026-12-16 10:00:00', 10 * M, { payee_account: '999888777' }), // 14일, 15일
    pay('P5', null, '2026-12-03 10:00:00', 10 * M - 1, { payee_account: '999888777' }), pay('P6', null, '2026-11-30 10:00:00', 10 * M, { payee_account: '999888777' }), // 바꾸기 전
    pay('P7', null, '2026-12-06 10:00:00', 10 * M, { payee_account: '555444333', created_by: 'E2' }), pay('P8', null, '2026-12-06', 10 * M, { payee_account: null }),
    pay('P9', null, '2026-12-05', 10 * M, { payee_account: '555444333' }), // 시각이 없는 지급
    pay('Q1', null, '2026-12-03 10:00:00', 10 * M, { vendor_id: 'V2', payee_account: '123456' }), // 하이픈만 고쳤다
    pay('Q2', null, '2026-12-03 10:00:00', 10 * M, { vendor_id: 'V2', payee_account: '777777' }), pay('P1', null, '2026-12-03 10:00:00', 20 * M, { entity_code: 'KR30', payee_account: '999888777' }));
  assert.deepEqual(f.refs('P2P-07'), ['P1', 'P3', 'P7', 'P9']);
  assert.deepEqual(f.refs('P2P-07', { days: 15 }), ['P1', 'P3', 'P4', 'P7', 'P9']);
  assert.deepEqual(f.refs('P2P-07', { min_krw: 11 * M }), ['P1']);
  soundAll(f, 'P2P-07');
  const [p1, , p7] = f.run('P2P-07');
  assert.equal(p1.hit.title, '가람테크의 바뀐 계좌로 3억 8,200만 원 지급');
  assert.equal(p1.hit.summary, '김지후가 2026년 12월 1일 15:10에 가람테크의 계좌를 바꿨고, 2일 뒤인 12월 3일 23:41에 그 계좌로 3억 8,200만 원이 나갔습니다. 계좌를 바꾼 사람과 지급을 작성한 사람이 같습니다.');
  assert.doesNotMatch(p7.hit.summary, /같습니다/);
  // 계좌번호 전체가 근거에 드러나지 않는다
  assert.doesNotMatch(JSON.stringify(p1.hit), /999-888-777/);
});

test('P2P-07 같은 계좌로 두 번 바꿨으면 가장 늦은 변경과 견준다', () => {
  const f = base();
  const c = (change_id: string, changed_at: string, old_value: string, new_value: string): Rec => ({ change_id, vendor_id: 'V1', field: '계좌번호', changed_at, old_value, new_value, changed_by: 'E2' });
  f.add('vendor_changes', c('C1', '2026-12-01 09:00:00', '1111', '2222'), c('C2', '2026-12-04 09:00:00', '2222', '1111'), c('C3', '2026-12-06 09:00:00', '1111', '2222'));
  f.add('payments', pay('P1', null, '2026-12-07 10:00:00', 20 * M, { payee_account: '2222' }));
  assert.deepEqual(f.run('P2P-07').map((x) => [x.row.changed_at, x.row.gap_days]), [['2026-12-06 09:00:00', 1]]);
});

test('P2P-08 임직원 급여 계좌와 같은 거래처 계좌', () => {
  const f = base();
  f.add('departments', { dept_code: 'D1', dept_name: '구매팀' });
  f.add('employees', { emp_id: 'E3', emp_name: '이도윤', dept_code: 'D1', bank_account: '333 444-555666', status: '퇴직' }, { emp_id: 'E4', emp_name: '최하린', bank_account: '333444555666' }, { emp_id: 'E5', emp_name: '정우진', bank_account: '000-000' }, { emp_id: 'E6', emp_name: '한서준' });
  f.add('vendors', { vendor_id: 'W1', vendor_name: '다온', bank_account: '110222333444', created_date: '2025-01-05', created_by: 'E1' }, { vendor_id: 'W2', vendor_name: '라임', bank_account: '333-444-555666', created_date: '2025-02-01' },
    { vendor_id: 'W3', vendor_name: '마루', bank_account: '000000' }, { vendor_id: 'W4', vendor_name: '바른', bank_account: null }, { vendor_id: 'W5', vendor_name: '사랑', bank_account: '' }, { vendor_id: 'W6', vendor_name: '아람', bank_account: '110-222-333445' });
  f.add('vendor_changes', { change_id: 'C1', vendor_id: 'W2', field: '계좌번호', changed_at: '2026-05-01 10:00:00', new_value: '333444555666' }, { change_id: 'C2', vendor_id: 'W2', field: '계좌번호', changed_at: '2026-04-01 10:00:00', new_value: '777' });
  f.add('payments', pay('P1', null, '2026-12-01 10:00:00', 30 * M, { vendor_id: 'W1' }), pay('P2', null, '2026-12-02 10:00:00', 12 * M, { vendor_id: 'W1' }), pay('P9', null, '2026-12-02 10:00:00', 99 * M, { vendor_id: 'W1', entity_code: 'KR30' }));
  assert.deepEqual(f.run('P2P-08').map((x) => [x.row.ref_id, x.row.event_date, x.hit.amount]), [['W1', '2025-01-05', 42 * M], ['W2', '2026-05-01', null]]);
  soundAll(f, 'P2P-08');
  const [w1, w2] = f.run('P2P-08');
  assert.equal(w1.hit.title, '다온 계좌가 김지후의 급여 계좌와 같음');
  assert.match(w1.hit.summary, /지금까지 이 거래처에 나간 돈은 4,200만 원입니다/);
  assert.match(w2.hit.summary, /구매팀 이도윤 외 1명의 급여 계좌와 같습니다/);
  assert.doesNotMatch(JSON.stringify(w1.hit), /110-?222-?333444/);
  // 다른 법인 직원의 계좌와는 견주지 않는다
  f.add('employees', { entity_code: 'KR30', emp_id: 'E7', emp_name: '오지안', bank_account: '110-222-333445' });
  assert.equal(f.refs('P2P-08').length, 2);
});

test('P2P-09 등록 60일 안에 발주가 1억 원을 넘은 거래처', () => {
  const f = base();
  const v = (vendor_id: string, created_date: string | null): Rec => ({ vendor_id, vendor_name: `새${vendor_id}`, created_date, created_by: 'E1' });
  f.add('vendors', v('N1', '2026-10-01'), v('N2', '2026-10-01'), v('N3', '2026-10-01'), v('N4', '2026-10-01'), v('N5', '2026-10-01'), v('N6', null));
  f.add('purchase_orders',
    po('A1', '2026-10-10', 60 * M, { vendor_id: 'N1' }), po('A2', '2026-10-20', 41 * M, { vendor_id: 'N1' }), po('A3', '2026-11-05', 20 * M, { vendor_id: 'N1' }), po('A4', '2026-12-20', 500 * M, { vendor_id: 'N1' }),
    po('B1', '2026-10-10', 100 * M, { vendor_id: 'N2' }), // 딱 1억 원
    po('C1', '2026-10-10', 60 * M, { vendor_id: 'N3' }), po('C2', '2026-12-01', 60 * M, { vendor_id: 'N3' }), // 61일째
    po('D1', '2026-10-10', 60 * M, { vendor_id: 'N4' }), po('D2', '2026-11-30', 60 * M, { vendor_id: 'N4' }), // 60일째
    po('E1', '2026-10-10', 160 * M, { vendor_id: 'N5', status: '취소' }), po('E2', '2026-09-10', 160 * M, { vendor_id: 'N5' }), po('F1', '2026-10-10', 160 * M, { vendor_id: 'N6' }));
  assert.deepEqual(f.run('P2P-09').map((x) => [x.row.ref_id, x.row.event_date, x.hit.amount]), [['N1', '2026-10-20', 121 * M], ['N4', '2026-11-30', 120 * M]]);
  assert.deepEqual(f.refs('P2P-09', { days: 61 }), ['N1', 'N3', 'N4']);
  assert.deepEqual(f.refs('P2P-09', { min_krw: 99 * M }), ['N1', 'N2', 'N4']);
  soundAll(f, 'P2P-09');
});

test('P2P-10 거래중지·휴업·폐업 거래처 지급', () => {
  const f = base();
  for (const [id, status] of [['X1', '폐업'], ['X2', '휴업'], ['X3', '거래중지'], ['X4', '정상'], ['X5', null]] as const) {
    f.add('vendors', { vendor_id: id, vendor_name: `업체${id}`, status });
    f.add('payments', pay(`P-${id}`, null, '2026-12-01 10:00:00', M, { vendor_id: id, created_by: null }));
  }
  f.add('vendors', { entity_code: 'KR30', vendor_id: 'X4', vendor_name: '업체X4', status: '폐업' });
  f.add('payments', pay('P-Z', null, '2026-12-01 10:00:00', M, { vendor_id: null }));
  assert.deepEqual(f.refs('P2P-10'), ['P-X1', 'P-X2', 'P-X3']);
  soundAll(f, 'P2P-10');
});

test('P2P-11 지난 6개월 평균보다 25% 넘게 오른 단가', () => {
  const f = base();
  const o = (no: string, date: string, unit_price: number, item_code: string | null, x: Rec = {}) => po(no, date, 5 * M, { unit_price, item_code, qty: 10, ...x });
  f.add('items', ...['I2', 'I3', 'I4', 'I5', 'I6'].map((item_code) => ({ item_code, item_name: `부품 ${item_code}` })));
  f.add('purchase_orders',
    o('A1', '2026-08-01', 900, 'I1'), o('A2', '2026-09-01', 1100, 'I1'), o('A3', '2026-10-01', 9000, 'I1', { status: '취소' }), o('A4', '2026-12-01', 1251, 'I1'),
    o('B1', '2026-09-01', 1000, 'I2'), o('B2', '2026-12-01', 1250, 'I2'), // 딱 25%
    o('C1', '2026-05-31', 1000, 'I3'), o('C2', '2026-12-01', 2000, 'I3'), // 6개월 밖
    o('D1', '2026-06-01', 1000, 'I4'), o('D2', '2026-12-01', 2000, 'I4', { requester_id: null }), // 딱 6개월
    o('E1', '2026-09-01', 1000, 'I5'), o('E2', '2026-12-01', 2000, 'I5', { amount_krw: 5 * M - 1 }), o('E3', '2026-12-01', 2000, 'I5', { currency: 'USD' }), o('E4', '2026-12-01', 2000, 'I5', { vendor_id: 'V2' }), o('E5', '2026-12-01', 2000, 'I5', { entity_code: 'KR30' }),
    o('F1', '2026-09-01', 1000, null), o('F2', '2026-12-01', 2000, null), o('G1', '2026-12-01', 1000, 'I6'), o('G2', '2026-12-01', 2000, 'I6'));
  assert.deepEqual(f.refs('P2P-11'), ['A4', 'D2']);
  assert.deepEqual(f.refs('P2P-11', { pct: 24 }), ['A4', 'B2', 'D2']);
  assert.deepEqual(f.refs('P2P-11', { months: 7 }), ['A4', 'C2', 'D2']);
  assert.deepEqual(f.refs('P2P-11', { min_krw: 4 * M }), ['A4', 'D2', 'E2']);
  soundAll(f, 'P2P-11');
  const a4 = f.run('P2P-11')[0].hit;
  assert.equal(a4.title, '구리 코일 단가가 25.1% 오름');
  assert.equal(a4.summary, '김지후가 2026년 12월 1일에 가람테크에 구리 코일을 단가 1,251원으로 발주했습니다. 지난 6개월 평균 1,000원보다 25.1% 높습니다.');
});

test('P2P-12 물건을 받기 전에 나간 천만 원 이상 지급', () => {
  const f = base();
  const flow = (k: string, paid: string, received: string[], x: { amount?: number; item?: string; po?: string | null } = {}) => {
    if (x.po !== null) f.add('purchase_orders', po(`O${k}`, '2026-11-01', 10 * M, { item_code: x.item ?? 'I1' }));
    f.add('ap_invoices', inv(`A${k}`, x.amount ?? 10 * M, { po_no: x.po === undefined ? `O${k}` : x.po }));
    f.add('payments', pay(`P${k}`, `A${k}`, paid, x.amount ?? 10 * M));
    received.forEach((gr_date, i) => f.add('goods_receipts', { gr_no: `G${k}-${i}`, po_no: `O${k}`, gr_date, qty: 1 }));
  };
  flow('1', '2026-12-01 10:00:00', ['2026-12-13']); flow('2', '2026-12-01 10:00:00', ['2026-12-01']); flow('3', '2026-12-01 10:00:00', []); flow('4', '2026-12-01 10:00:00', [], { item: 'S1' });
  flow('5', '2026-12-01 10:00:00', ['2026-12-13'], { amount: 10 * M - 1 }); flow('6', '2026-12-01 10:00:00', ['2026-11-20', '2026-12-20']); flow('7', '2026-12-01 10:00:00', [], { po: null }); flow('8', '2026-12-01 10:00:00', ['2026-12-02'], { item: 'S1' });
  f.add('goods_receipts', { entity_code: 'KR30', gr_no: 'G', po_no: 'O3', gr_date: '2026-11-01' });
  f.add('items', { item_code: 'X1', item_name: '설비 보수', item_group: 'SERVICE' });
  flow('9', '2026-12-01 10:00:00', [], { item: 'X1' }); // 뜻을 모르는 품목군은 물건이라고 단정하지 않는다
  assert.deepEqual(f.refs('P2P-12'), ['P1', 'P3', 'P8']);
  assert.deepEqual(f.refs('P2P-12', { min_krw: 9 * M }), ['P1', 'P3', 'P5', 'P8']);
  soundAll(f, 'P2P-12');
  const [p1, p3] = f.run('P2P-12');
  assert.equal(p1.hit.title, '가람테크에 입고 12일 전 1,000만 원 지급');
  assert.match(p1.hit.summary, /12일 뒤인 12월 13일에 들어왔습니다/);
  assert.match(p3.hit.summary, /아직 입고 기록이 없습니다/);
});

test('P2P-13 송장이나 입고보다 늦은 발주', () => {
  const f = base();
  const flow = (k: string, amount: number, invoiced: string | null, received: string | null, x: Rec = {}) => {
    f.add('purchase_orders', po(`O${k}`, '2026-12-10', amount, x));
    if (invoiced) f.add('ap_invoices', inv(`A${k}`, amount, { po_no: `O${k}`, invoice_date: invoiced }));
    if (received) f.add('goods_receipts', { gr_no: `G${k}`, po_no: `O${k}`, gr_date: received });
  };
  flow('1', M, '2026-12-09', null); flow('2', M, '2026-12-10', '2026-12-10'); flow('3', M, '2026-12-15', '2026-12-01'); flow('4', M - 1, '2026-12-01', '2026-12-01');
  flow('5', M, '2026-12-01', '2026-12-01', { status: '취소' }); flow('6', M, null, null); flow('7', M, '2026-12-08', '2026-12-03', { requester_id: null });
  assert.deepEqual(f.run('P2P-13').map((x) => [x.row.ref_id, x.row.late_days]), [['O1', 1], ['O3', 9], ['O7', 7]]);
  assert.deepEqual(f.refs('P2P-13', { min_krw: 2 * M }), []);
  soundAll(f, 'P2P-13');
  const [o1, o3, o7] = f.run('P2P-13');
  assert.match(o1.hit.summary, /^송장은 2026년 12월 9일에 작성됐는데, 김지후가/);
  assert.match(o3.hit.summary, /^물건은 2026년 12월 1일에 들어왔는데, 김지후가/);
  assert.match(o7.hit.summary, /^물건은 2026년 12월 3일에 들어왔고 송장은 2026년 12월 8일에 작성됐는데, 2026년 12월 10일에야/);
});

test('P2P-14 한 곳만 참여한 경쟁입찰', () => {
  const f = base();
  const b = (no: string, bid_count: number | null, amount: number, x: Rec = {}) => po(no, '2026-12-01', amount, { contract_method: '경쟁입찰', bid_count, ...x });
  f.add('purchase_orders', b('A1', 1, 50 * M), b('A2', 2, 50 * M), b('A3', 1, 50 * M - 1), b('A4', 1, 60 * M, { contract_method: '수의계약' }), b('A5', null, 60 * M), b('A6', 1, 60 * M, { status: '취소' }), b('A7', 1, 60 * M, { requester_id: null, approver_id: null, vendor_id: 'V9' }));
  assert.deepEqual(f.refs('P2P-14'), ['A1', 'A7']);
  assert.deepEqual(f.refs('P2P-14', { min_krw: 55 * M }), ['A7']);
  soundAll(f, 'P2P-14');
});

test('P2P-15 최근 3개월 수의계약 비중', () => {
  const f = base();
  f.add('purchase_orders', po('A1', '2026-09-01', 30 * M, { contract_method: '수의계약' }), po('A2', '2026-11-30', 70 * M, { contract_method: '경쟁입찰' }), po('A3', '2026-08-31', 900 * M, { contract_method: '수의계약' }),
    po('A4', '2026-11-01', 900 * M, { contract_method: '수의계약', status: '취소' }), po('B1', '2026-11-01', 10 * M, { entity_code: 'KR30', status: null }));
  const at = (code: string, month: string) => f.run('P2P-15').find((x) => x.row.entity_code === code && x.row.month === month);
  assert.equal(at('KR10', '2026-11')?.row.value, 30);
  assert.deepEqual([at('KR30', '2026-11')?.row.value, at('KR30', '2026-11')?.row.n], [0, 0]);
  assert.equal(at('KR10', '2026-07'), undefined); // 발주가 없는 구간은 행을 내지 않는다
  sound(at('KR10', '2026-11')!.hit);
});

// 실제 규모(지급 5천 건)에서 100ms가 목표다. 여기서는 두 배인 1만 건을 넣고 200ms로 본다
test('지급 1만 건에서도 규칙마다 금방 끝난다', () => {
  const f = base();
  const n = 10_000;
  const codes = ['HQ01', 'KR10', 'KR30', 'VN11'];
  f.mart.exec('DELETE FROM vendors; DELETE FROM employees');
  for (const entity_code of codes) {
    f.add('vendors', ...Array.from({ length: 250 }, (_, k): Rec => ({ entity_code, vendor_id: `V${k}`, vendor_name: `업체${k}`, bank_account: `100-${k}-9999`, created_date: '2025-10-01', status: k % 50 ? '정상' : '폐업', subcontract: k % 4 ? 0 : 1, related_party: k % 20 ? 0 : 1 })));
    f.add('employees', ...Array.from({ length: 300 }, (_, k): Rec => ({ entity_code, emp_id: `E${k}`, emp_name: `직원${k}`, bank_account: `200-${k}-8888` })));
    f.add('vendor_changes', ...Array.from({ length: 100 }, (_, k): Rec => ({ entity_code, change_id: `C${k}`, vendor_id: `V${k}`, field: '계좌번호', changed_at: '2026-06-01 10:00:00', old_value: '1', new_value: `100-${k}-9999` })));
  }
  const day = (i: number) => addDays('2025-10-01', (i * 7) % 440);
  const rows = Array.from({ length: n }, (_, i) => i);
  const at = (i: number) => ({ entity_code: codes[i % 4], vendor_id: `V${(i * 13) % 250}` });
  f.add('purchase_orders', ...rows.map((i): Rec => ({ ...at(i), po_no: `O${i}`, po_date: day(i), amount_krw: (i % 60) * M, unit_price: 1000 + (i % 400), qty: 10, item_code: `I${i % 5}`, currency: 'KRW', requester_id: `E${((i * 13) % 250) % 40}`, contract_method: ['경쟁입찰', '수의계약', '단가계약'][i % 3], bid_count: i % 4, status: '입고완료' })));
  f.add('goods_receipts', ...rows.map((i): Rec => ({ ...at(i), gr_no: `G${i}`, po_no: `O${i}`, gr_date: addDays(day(i), 5), qty: 10 })));
  f.add('ap_invoices', ...rows.map((i): Rec => ({ ...at(i), invoice_id: `A${i}`, vendor_invoice_no: `N-${i}`, po_no: i % 9 ? `O${i}` : null, invoice_date: addDays(day(i), 6), posting_date: addDays(day(i), 7), unit_price: 1000 + (i % 400), qty: 10, amount_krw: (i % 60) * M, currency: 'KRW', status: '지급완료' })));
  f.add('payments', ...rows.map((i): Rec => ({ ...at(i), payment_id: `P${i}`, invoice_id: `A${i}`, paid_at: `${addDays(day(i), 30)} 10:00:00`, amount: (i % 60) * M, amount_krw: (i % 60) * M, currency: 'KRW', payee_account: `100-${(i * 13) % 250}-9999`, created_by: `E${i % 40}`, approved_by: `E${(i + 1) % 40}` })));
  for (let i = 1; i <= 15; i += 1) {
    const id = `P2P-${String(i).padStart(2, '0')}`;
    const times = [0, 1, 2].map(() => { const t = stopwatch(); f.run(id); return t(); });
    const ms = Math.min(...times);
    if (process.env.SHOW_TIME) console.log(id, `${ms.toFixed(1)}ms`, f.run(id).length);
    assert.ok(ms < 200, `${id}: ${ms.toFixed(0)}ms`);
  }
});

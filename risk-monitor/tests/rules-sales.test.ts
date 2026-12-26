// 매출과 채권(O2C) 지표가 논리 문장대로 걸리는지 확인한다. 기준일은 2026-12-24(목)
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

function setup() {
  const f = fixture();
  f.add('employees', { emp_id: 'E1', emp_name: '김지후' }, { emp_id: 'E2', emp_name: '박서윤' });
  return f;
}
const ar = (ar_id: string, customer_id: string | null, revenue_date: string, amount_krw: number, o: Record<string, string | number | null> = {}) =>
  ({ ar_id, customer_id, revenue_date, ship_date: revenue_date, due_date: addDays(revenue_date, 60), amount_krw, collected_krw: 0, status: '미수', ...o });

test('O2C-01 받지 못한 매출이 한도를 넘은 고객만, 넘은 매출일로 잡는다', () => {
  const f = setup();
  f.add('customers', { customer_id: 'C1', customer_name: '한빛총판', credit_limit_krw: 100_000_000 }, { customer_id: 'C2', customer_name: '딱한도', credit_limit_krw: 100_000_000 },
    { customer_id: 'C3', customer_name: '한도미등록', credit_limit_krw: null }, { customer_id: 'C4', customer_name: '외상금지', credit_limit_krw: 0 }, { customer_id: 'C5', customer_name: '완납처', credit_limit_krw: 1 },
    { entity_code: 'KR30', customer_id: 'C1', customer_name: '다른 법인 고객', credit_limit_krw: 1_000_000_000 });
  f.add('ar_invoices',
    ar('A3', 'C1', '2026-12-10', 10_000_000), ar('A1', 'C1', '2026-10-01', 60_000_000), ar('A2', 'C1', '2026-11-05', 80_000_000, { status: '부분수금', collected_krw: 30_000_000 }),
    ar('B1', 'C2', '2026-11-05', 100_000_000), ar('D1', 'C3', '2026-11-05', 900_000_000), ar('G1', 'C4', '2026-11-05', 1),
    ar('H1', 'C5', '2026-11-05', 900_000_000, { status: '완납', collected_krw: null }), // 수금액이 비어도 완납이면 받은 것
    ar('X1', null, '2026-11-05', 900_000_000), { entity_code: 'KR30', ...ar('Y1', 'C1', '2026-11-05', 900_000_000) });
  const got = run(f, 'O2C-01');
  // C1은 11월 5일에 1억 1천만 원으로 넘었고 지금은 1억 2천만 원
  assert.deepEqual(got.map((x) => [x.row.ref_id, x.row.event_date, x.hit.amount]), [['C1', '2026-11-05', 120_000_000], ['C4', '2026-11-05', 1]]);
  assert.equal(got[0].hit.title, '한빛총판 미수금, 한도의 120%');
  assert.match(got[1].hit.summary, /여신 한도는 0원/);
  assert.deepEqual(refs(f, 'O2C-01', { pct: 99 }), ['C1', 'C2', 'C4']);
  assert.equal(run(f, 'O2C-01', { pct: 115 })[0].row.event_date, '2026-12-10');
  assert.deepEqual(refs(f, 'O2C-01', { pct: 120 }), ['C4']); // 한도의 120%와 같으면 넘은 것이 아니다
  assert.deepEqual(refs(f, 'O2C-01', {}, ['KR30']), []);
});

test('뜻을 모르는 채권 상태는 미수로 단정하지 않는다: O2C-01, O2C-02, O2C-08', () => {
  const f = setup();
  f.add('customers', { customer_id: 'C1', customer_name: '한빛총판', credit_limit_krw: 1, created_date: '2026-06-20' });
  const old = (id: string, status: string | null) => ar(id, 'C1', '2026-07-01', 200_000_000, { status });
  f.add('ar_invoices', old('PAID', '입금완료'), old('CLOSED', 'CLR'));
  for (const id of ['O2C-01', 'O2C-02', 'O2C-08']) assert.deepEqual(refs(f, id), [], id);
  f.add('ar_invoices', old('BLANK', null));
  assert.deepEqual(refs(f, 'O2C-02'), ['BLANK']);
  assert.equal(run(f, 'O2C-08')[0].hit.amount, 200_000_000);
});

test('O2C-02 기일이 90일 넘게 지난 큰 미수금', () => {
  const f = setup();
  f.add('customers', { customer_id: 'C1', customer_name: '대성상사' });
  const due = (id: string, due_date: string | null, amount: number, o = {}) => ar(id, 'C1', '2026-07-01', amount, { due_date, ...o });
  f.add('ar_invoices', due('IN', '2026-09-24', 10_000_000), due('EDGE', '2026-09-25', 50_000_000), due('SMALL', '2026-09-01', 9_999_999),
    due('PART', '2026-01-10', 30_000_000, { collected_krw: 20_000_000, status: '부분수금' }), due('PART2', '2026-01-10', 30_000_000, { collected_krw: 20_000_001, status: '부분수금' }),
    due('PAID', '2026-01-10', 30_000_000, { collected_krw: 30_000_000, status: '완납' }), due('NODUE', null, 30_000_000), { ...due('NOCUST', '2026-09-01', 30_000_000), customer_id: null });
  const got = run(f, 'O2C-02');
  assert.deepEqual(got.map((x) => x.row.ref_id), ['IN', 'NOCUST', 'PART']);
  assert.deepEqual([got[0].row.event_date, got[0].row.overdue_days], ['2026-12-24', 91]);
  assert.equal(got[2].hit.amount, 10_000_000);
  assert.match(got[0].hit.title, /대성상사 채권 91일 연체/);
  assert.deepEqual(refs(f, 'O2C-02', { days: 89 }), ['EDGE', 'IN', 'NOCUST', 'PART']);
  assert.deepEqual(refs(f, 'O2C-02', { min_krw: 30_000_000 }), ['NOCUST']);
});

test('O2C-03 분기 마지막 닷새의 매출이 45일 안에 돌아온 반품', () => {
  const f = setup();
  f.add('customers', { customer_id: 'C1', customer_name: '퍼시픽 총판' });
  f.add('ar_invoices', ar('Q26', 'C1', '2026-09-25', 100), ar('Q27', 'C1', '2026-09-26', 50_000_000), ar('Q30', 'C1', '2026-09-30', 50_000_000), ar('OCT', 'C1', '2026-10-31', 100), ar('DEC', null, '2025-12-27', 100),
    { entity_code: 'KR30', ...ar('OCT', 'C1', '2026-09-30', 100) });
  const ret = (return_id: string, ar_id: string, return_date: string | null) => ({ return_id, ar_id, return_date, amount_krw: 9_000_000, reason: null });
  f.add('sales_returns', ret('R1', 'Q27', '2026-10-20'), ret('R2', 'Q30', '2026-11-14'), ret('R3', 'Q30', '2026-11-15'), ret('R4', 'Q26', '2026-10-01'), ret('R5', 'OCT', '2026-11-02'),
    ret('R6', 'Q30', '2026-09-29'), ret('R7', 'DEC', '2026-01-05'), ret('R8', '없는 전표', '2026-10-05'), ret('R9', 'Q30', null));
  const got = run(f, 'O2C-03');
  assert.deepEqual(got.map((x) => x.row.ref_id), ['R1', 'R2', 'R7']);
  assert.deepEqual([got[1].row.days_to_return, got[1].row.quarter_end, got[1].hit.amount], [45, '2026-09-30', 9_000_000]);
  assert.deepEqual(refs(f, 'O2C-03', { end_days: 6 }), ['R1', 'R2', 'R4', 'R7']);
  assert.deepEqual(refs(f, 'O2C-03', { return_days: 46 }), ['R1', 'R2', 'R3', 'R7']);
});

test('매출한 날 돌아온 반품과 등록한 날 넘은 외상을 0일 뒤라고 적지 않는다', () => {
  const f = setup();
  f.add('customers', { customer_id: 'C1', customer_name: '퍼시픽 총판', created_date: '2026-09-30' });
  f.add('ar_invoices', ar('Q30', 'C1', '2026-09-30', 300_000_000));
  f.add('sales_returns', { return_id: 'R0', ar_id: 'Q30', return_date: '2026-09-30', amount_krw: 9_000_000 });
  const [returned, credit] = ['O2C-03', 'O2C-08'].map((id) => run(f, id)[0].hit);
  assert.equal(returned.title, '분기 말 매출 당일 반품, 퍼시픽 총판');
  assert.match(returned.summary, /900만 원이 같은 날인 2026년 9월 30일에 반품됐습니다/);
  assert.equal(credit.title, '등록 당일 외상 3억 원, 퍼시픽 총판');
  assert.match(credit.summary, /미수금이 같은 날인 2026년 9월 30일에 기준/);
});

test('O2C-04 승인자가 없거나 본인인 과다 할인', () => {
  const f = setup();
  f.add('customers', { customer_id: 'C1', customer_name: '모던홈' });
  const so = (so_no: string, discount_pct: number | null, salesperson_id: string | null, approver_id: string | null, status = '접수') =>
    ({ so_no, so_date: '2026-12-01', customer_id: 'C1', discount_pct, salesperson_id, approver_id, amount_krw: 8_000_000, list_price: 1000, unit_price: 850, currency: 'KRW', status });
  f.add('sales_orders', so('S1', 15, 'E1', null), so('S2', 20, 'E1', 'E1'), so('S3', 30, 'E1', 'E2'), so('S4', 14.9, 'E1', null), so('S5', 40, 'E1', null, '취소'), so('S6', null, 'E1', null), so('S7', 22.5, null, null), so('S8', 22.5, 'E404', 'E404'));
  const got = run(f, 'O2C-04');
  assert.deepEqual(got.map((x) => x.row.ref_id), ['S1', 'S2', 'S7', 'S8']);
  assert.match(got[0].hit.summary, /김지후가 2026년 12월 1일 모던홈 수주\(800만 원\)를 15% 할인했는데, 승인자가 기록되지 않았습니다/);
  assert.match(got[1].hit.summary, /승인자가 담당자 본인입니다/);
  assert.match(got[3].hit.summary, /E404/); // 인사 자료에 없는 사번은 사번으로 보인다
  assert.deepEqual(refs(f, 'O2C-04', { pct: 14.9 }), ['S1', 'S2', 'S4', 'S7', 'S8']);
});

test('O2C-05 출하한 달보다 앞선 달에 잡은 매출', () => {
  const f = setup();
  f.add('customers', { customer_id: 'C1', customer_name: '한빛총판' });
  f.add('ar_invoices', ar('A1', 'C1', '2026-11-30', 1_000_000, { ship_date: '2026-12-01' }), ar('A2', 'C1', '2026-11-01', 5_000_000, { ship_date: '2026-11-30' }), ar('A3', 'C1', '2026-12-01', 5_000_000, { ship_date: '2026-11-30' }),
    ar('A4', 'C1', '2026-11-30', 999_999, { ship_date: '2026-12-01' }), ar('A5', 'C1', '2026-11-30', 5_000_000, { ship_date: null }), ar('A6', null, '2025-12-30', 5_000_000, { ship_date: '2026-01-02' }));
  const got = run(f, 'O2C-05');
  assert.deepEqual(got.map((x) => [x.row.ref_id, x.row.event_date]), [['A1', '2026-11-30'], ['A6', '2025-12-30']]);
  assert.equal(got[0].hit.title, '12월에 실은 물건을 11월 매출로');
  assert.deepEqual(refs(f, 'O2C-05', { min_krw: 999_999 }), ['A1', 'A4', 'A6']);
});

const month = (rows: { row: Record<string, unknown> }[], m: string, e = 'KR10') => rows.find((x) => x.row.month === m && x.row.entity_code === e)?.row;

test('O2C-06 최근 석 달 매출에서 특수관계자가 차지하는 비율', () => {
  const f = setup();
  f.add('customers', { customer_id: 'C1', customer_name: '계열사', related_party: 1 }, { customer_id: 'C2', customer_name: '일반', related_party: 0 }, { entity_code: 'KR30', customer_id: 'C2', customer_name: '계열사', related_party: 1 });
  f.add('ar_invoices', ar('A0', 'C1', '2026-08-31', 1000), ar('A1', 'C1', '2026-09-01', 30), ar('A2', 'C2', '2026-10-15', 60), ar('A3', null, '2026-11-30', 10), ar('A4', 'C1', '2026-12-01', 5000), { entity_code: 'KR30', ...ar('A5', 'C2', '2026-11-30', 7) });
  const got = run(f, 'O2C-06');
  const nov = month(got, '2026-11');
  assert.deepEqual([nov?.value, nov?.num, nov?.den, nov?.n, nov?.customers], [30, 30, 100, 1, 1]);
  assert.equal(month(got, '2026-11', 'KR30')?.value, 100);
  assert.equal(month(got, '2026-12'), undefined); // 끝나지 않은 달
  assert.equal(month(got, '2026-07'), undefined); // 자료가 없는 달
});

test('O2C-07 월말 채권은 그달 말일 기준으로 되돌린다', () => {
  const f = setup();
  f.add('customers', { customer_id: 'C1', customer_name: '한빛총판' });
  f.add('ar_invoices',
    ar('A1', 'C1', '2026-08-10', 300, { status: '완납', collected_krw: 300, collected_date: '2026-11-30' }), // 11월 말에는 받은 돈
    ar('A2', 'C1', '2026-09-10', 400, { status: '완납', collected_krw: 400, collected_date: '2026-12-01' }), // 11월 말에는 아직 못 받음
    ar('A3', 'C1', '2026-10-10', 300, { status: '부분수금', collected_krw: 100, collected_date: '2026-11-15' }),
    ar('A4', 'C1', '2026-11-10', 300), ar('A5', 'C1', '2026-12-10', 9999), ar('A6', 'C1', '2026-10-20', 200, { status: '완납', collected_krw: null, collected_date: null }));
  const got = run(f, 'O2C-07');
  const nov = month(got, '2026-11');
  assert.deepEqual([nov?.open_krw, nov?.revenue3_krw, nov?.n], [900, 1200, 3]);
  assert.equal(nov?.value, 67.5);
  // 10월 말: A1 300 + A2 400 + A3 300(11월에 받음). 석 달 매출은 8~10월
  assert.deepEqual([month(got, '2026-10')?.open_krw, month(got, '2026-10')?.revenue3_krw], [1000, 1200]);
  assert.equal(month(got, '2026-09'), undefined); // 석 달이 차지 않은 달
});

test('O2C-08 등록 90일 안에 미수금이 1억을 넘은 고객', () => {
  const f = setup();
  const cu = (customer_id: string, created_date: string) => ({ customer_id, customer_name: customer_id === 'C6' ? null : `고객${customer_id}`, created_date });
  f.add('customers', cu('C1', '2026-09-01'), cu('C2', '2026-09-01'), cu('C3', '2026-09-01'), cu('C4', '2026-09-01'), cu('C5', '2026-09-01'), cu('C6', '2026-09-01'));
  f.add('ar_invoices', ar('A1', 'C1', '2026-09-10', 60_000_000), ar('A2', 'C1', '2026-11-30', 40_000_001), // 90일째
    ar('B1', 'C2', '2026-09-10', 60_000_000), ar('B2', 'C2', '2026-12-01', 90_000_000), // 91일째는 신규가 아니다
    ar('D1', 'C3', '2026-09-10', 100_000_000), // 기준과 같으면 넘은 것이 아니다
    ar('F1', 'C4', '2026-09-10', 300_000_000, { status: '부분수금', collected_krw: 250_000_000 }), ar('G1', 'C5', '2026-08-31', 300_000_000), ar('H1', 'C6', '2026-09-01', 300_000_000));
  const got = run(f, 'O2C-08');
  assert.deepEqual(got.map((x) => [x.row.ref_id, x.row.event_date, x.row.days_after]), [['C1', '2026-11-30', 90], ['C6', '2026-09-01', 0]]);
  assert.equal(got[0].hit.amount, 100_000_001);
  assert.deepEqual(refs(f, 'O2C-08', { days: 91 }), ['C1', 'C2', 'C6']);
  assert.deepEqual(refs(f, 'O2C-08', { min_krw: 99_999_999 }), ['C1', 'C3', 'C6']);
});

test('매출 1만 건에서도 규칙 하나가 100ms 안에 끝난다', () => {
  const f = setup();
  const seq = Array.from({ length: 10_000 }, (_, i) => i);
  f.add('customers', ...seq.slice(0, 300).map((i) => ({ customer_id: `C${i}`, customer_name: `고객${i}`, created_date: '2026-03-01', credit_limit_krw: 50_000_000, related_party: i % 9 === 0 ? 1 : 0 })));
  f.add('ar_invoices', ...seq.map((i) => ar(`A${i}`, `C${i % 300}`, addDays('2025-10-01', (i * 37) % 449), 5_000_000, i % 4 ? { status: '완납', collected_krw: 5_000_000, collected_date: '2026-12-01' } : {})));
  f.add('sales_returns', ...seq.slice(0, 2000).map((i) => ({ return_id: `R${i}`, ar_id: `A${i}`, return_date: '2026-10-20', amount_krw: 1000 })));
  f.add('sales_orders', ...seq.map((i) => ({ so_no: `S${i}`, so_date: '2026-11-01', customer_id: `C${i % 300}`, discount_pct: i % 30, salesperson_id: 'E1', approver_id: 'E2', amount_krw: 1000 })));
  for (const id of ['O2C-01', 'O2C-02', 'O2C-03', 'O2C-04', 'O2C-05', 'O2C-06', 'O2C-07', 'O2C-08']) {
    const ms = Math.min(...[1, 2, 3, 4].map(() => { const t = stopwatch(); f.run(id); return t(); }));
    assert.ok(ms < 100, `${id} ${ms.toFixed(0)}ms`);
  }
});

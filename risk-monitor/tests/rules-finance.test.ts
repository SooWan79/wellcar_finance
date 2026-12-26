// 결산과 회계(R2R)와 자회사 관리(SUB) 지표가 논리 문장대로 걸리는지 확인한다. 기준일은 2026-12-24(목)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.ts';
import type { Fixture } from './helpers/fixture.ts';
import { show } from '../src/core/format.ts';
import { addDays, addMonths } from '../src/core/time.ts';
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
  f.add('employees', { emp_id: 'E1', emp_name: '김지후', dept_code: 'D1' }, { emp_id: 'E2', emp_name: '박서윤' });
  f.add('departments', { dept_code: 'D1', dept_name: '회계팀' });
  f.add('accounts', { account_code: '1340', account_name: '가지급금' }, { account_code: '1341', account_name: '임원가지급금' }, { account_code: '2570', account_name: '가수금' }, { account_code: '1010', account_name: '보통예금' });
  return f;
}
const je = (je_no: string, entry_at: string | null, o: Record<string, string | number | null> = {}) =>
  ({ je_no, entry_at, posting_date: entry_at?.slice(0, 10) ?? '2026-12-01', amount_krw: 20_000_000, description: '외주비 정산', source: '수기', account_debit: '1010', account_credit: '2570', created_by: 'E1', approved_by: 'E2', ...o });

test('R2R-01 휴일과 심야에 손으로 넣은 전표', () => {
  const f = setup();
  f.add('journal_entries', je('SAT', '2026-12-05 14:00:00'), je('N22', '2026-12-08 22:00:00'), je('N2159', '2026-12-08 21:59:59'), je('N0559', '2026-12-08 05:59:00'), je('N06', '2026-12-08 06:00:00'),
    je('HOL', '2026-10-09 11:00:00'), je('AUTO', '2026-12-05 14:00:00', { source: '자동' }), je('SMALL', '2026-12-05 14:00:00', { amount_krw: 9_999_999 }), je('MIN', '2026-12-06 23:30:00', { amount_krw: 10_000_000, created_by: null, description: null }),
    je('DAYONLY', '2026-12-08 00:00:00'), je('DAYSAT', '2026-12-05 00:00:00'), je('NONE', null), // 0시 정각은 원천에 날짜만 있던 것이라 휴일인지만 본다
    { entity_code: 'VN11', ...je('VHOL', '2026-09-02 11:00:00') }, { entity_code: 'VN11', ...je('VKR', '2026-10-09 11:00:00') }); // 한글날은 베트남 휴일이 아니다
  const got = run(f, 'R2R-01');
  assert.deepEqual(got.map((x) => x.row.ref_id).sort(), ['DAYSAT', 'HOL', 'MIN', 'N0559', 'N22', 'SAT', 'VHOL']);
  const hit = (id: string) => got.find((x) => x.row.ref_id === id)?.hit;
  assert.equal(hit('HOL')?.title, '공휴일(한글날)에 넣은 2,000만 원 전표');
  assert.match(hit('DAYSAT')?.summary ?? '', /^김지후가 토요일인 2026년 12월 5일에 2,000만 원 전표를/);
  assert.match(hit('MIN')?.summary ?? '', /^작성자 미상이 일요일 심야인 2026년 12월 6일 23:30에 1,000만 원 전표를 손으로 입력했습니다\. 적요가 비어 있습니다\.$/);
  // 심야 구간이 자정을 넘지 않는 설정(0시~6시)
  assert.deepEqual(refs(f, 'R2R-01', { night_from: 0, night_to: 6 }).sort(), ['DAYSAT', 'HOL', 'MIN', 'N0559', 'SAT', 'VHOL']);
  assert.ok(refs(f, 'R2R-01', { min_krw: 9_999_999 }).includes('SMALL'));
  assert.deepEqual(refs(f, 'R2R-01', {}, ['VN11']), ['VHOL']);
});

test('R2R-01 휴일 이름이 없는 평일은 공휴일이라고만 적는다', () => {
  const f = setup();
  f.add('holidays', { country: 'KR', holiday_date: '2026-10-05', holiday_name: null });
  f.add('journal_entries', je('DAY', '2026-10-05 11:00:00'), je('NIGHT', '2026-10-05 23:00:00'));
  const title = (id: string) => run(f, 'R2R-01').find((x) => x.row.ref_id === id)?.hit.title;
  assert.equal(title('DAY'), '공휴일에 넣은 2,000만 원 전표');
  assert.equal(title('NIGHT'), '공휴일 심야에 넣은 2,000만 원 전표');
});

test('R2R-02 월말에서 열흘 넘게 지나 앞선 달로 넣은 전표', () => {
  const f = setup();
  f.add('monthly_financials', { month: '2026-11', closed_date: '2026-12-08' });
  f.add('journal_entries', je('IN', '2026-12-11 10:00:00', { posting_date: '2026-11-30' }), je('EDGE', '2026-12-10 23:59:00', { posting_date: '2026-11-02' }), je('SAME', '2026-12-20 10:00:00', { posting_date: '2026-12-01' }),
    je('OLD', '2026-12-03 10:00:00', { posting_date: '2026-10-31', approved_by: null }), je('AUTO', '2026-12-20 10:00:00', { posting_date: '2026-11-30', source: '자동' }), je('SMALL', '2026-12-20 10:00:00', { posting_date: '2026-11-30', amount_krw: 999_999 }));
  const got = run(f, 'R2R-02');
  assert.deepEqual(got.map((x) => [x.row.ref_id, x.row.event_date, x.row.late_days]), [['IN', '2026-12-11', 11], ['OLD', '2026-12-03', 33]]);
  assert.equal(got[0].hit.title, '11월 장부에 11일 늦게 넣은 전표');
  assert.deepEqual(refs(f, 'R2R-02', { days: 9 }), ['EDGE', 'IN', 'OLD']);
});

test('R2R-03 천만 원 단위로 떨어지는 고액 전표', () => {
  const f = setup();
  const a = (id: string, amount_krw: number, o = {}) => je(id, '2026-12-08 10:00:00', { amount_krw, ...o });
  f.add('journal_entries', a('A50', 50_000_000), a('A40', 40_000_000), a('A55', 55_000_000), a('A120', 120_000_000), a('FX', 50_000_000.4), a('AUTO', 50_000_000, { source: '반제' }), a('NOENTRY', 50_000_000, { entry_at: null }));
  assert.deepEqual(refs(f, 'R2R-03'), ['A120', 'A50']);
  assert.deepEqual(refs(f, 'R2R-03', { min_krw: 40_000_000 }), ['A120', 'A40', 'A50']);
});

test('R2R-04 본인이 승인했거나 승인자가 없는 수기 전표', () => {
  const f = setup();
  const a = (id: string, o = {}) => je(id, '2026-12-08 10:00:00', o);
  f.add('journal_entries', a('SELF', { approved_by: 'E1' }), a('NONE', { approved_by: null }), a('OK'), a('BOTH', { created_by: null, approved_by: null }), a('NOMAKER', { created_by: null }), a('AUTO', { approved_by: null, source: '자동' }),
    a('MIN', { approved_by: null, amount_krw: 1_000_000 }), a('SMALL', { approved_by: null, amount_krw: 999_999 }));
  const got = run(f, 'R2R-04');
  assert.deepEqual(got.map((x) => x.row.ref_id), ['BOTH', 'MIN', 'NONE', 'SELF']);
  assert.equal(got[3].hit.title, '김지후가 쓰고 승인한 2,000만 원 전표');
  assert.equal(got[2].hit.title, '승인자 없는 2,000만 원 전표');
  assert.deepEqual(refs(f, 'R2R-04', { min_krw: 1_000_001 }), ['BOTH', 'NONE', 'SELF']);
});

test('R2R-05 찾을 말이 여럿 들어 있어도 한 건으로, 붙여 쓴 말도 찾는다', () => {
  const f = setup();
  const a = (id: string, description: string | null, o = {}) => je(id, '2026-12-08 10:00:00', { description, ...o });
  f.add('journal_entries', a('TWO', '차이 조정, 추후 정리'), a('JOINED', '환율 차이조정분'), a('OK', '11월 외주비'), a('SPACED', '책임 시공 용역'), a('NULL', null), a('MIN', '임시', { amount_krw: 5_000_000 }), a('SMALL', '임시', { amount_krw: 4_999_999 }), a('AUTO', '임시', { source: '자동' }));
  const got = run(f, 'R2R-05');
  assert.deepEqual(got.map((x) => x.row.ref_id), ['JOINED', 'MIN', 'TWO']);
  assert.match(String(got[2].row.found), /차이 조정.*추후 정리/);
  assert.deepEqual(refs(f, 'R2R-05', { words: ['외주비'] }), ['OK']);
  assert.deepEqual(refs(f, 'R2R-05', { words: [] }), []);
  assert.deepEqual(refs(f, 'R2R-05', { words: ['', '100%'] }), []); // 빈 말이나 %가 모든 적요에 걸리지 않는다
});

test('R2R-06 60일이 지나도 정리하지 않은 가지급금', () => {
  const f = setup();
  const a = (id: string, posting_date: string, o = {}) => je(id, `${posting_date} 10:00:00`, { account_debit: '1340', ...o });
  f.add('journal_entries', a('IN', '2026-10-24'), a('EDGE', '2026-10-25'), a('DONE', '2026-08-01', { cleared_date: '2026-09-01' }), a('EXEC', '2025-09-01', { account_debit: '1341', source: '자동', created_by: null }), a('CREDIT', '2026-08-01', { account_debit: '1010', account_credit: '1340' }),
    a('GASU', '2026-08-01', { account_debit: '2570' }), a('SMALL', '2026-08-01', { amount_krw: 999_999 }));
  const got = run(f, 'R2R-06');
  assert.deepEqual(got.map((x) => [x.row.ref_id, x.row.event_date]), [['EXEC', '2025-11-01'], ['IN', '2026-12-24']]);
  assert.equal(got[1].hit.title, '61일째 정리 안 된 가지급금 2,000만 원');
  assert.deepEqual(refs(f, 'R2R-06', { days: 59 }), ['EDGE', 'EXEC', 'IN']);
});

test('R2R-07 싸게 팔았거나 산 지 얼마 안 돼 판 자산', () => {
  const f = setup();
  const a = (asset_id: string, acquired_date: string | null, disposed_date: string | null, book_value_krw: number | null, disposal_price_krw: number | null) =>
    ({ asset_id, asset_name: asset_id === 'NONAME' ? null : `차량 ${asset_id}`, acquired_date, disposed_date, book_value_krw, disposal_price_krw, disposed_to: asset_id === 'CHEAP' ? '대림모터스' : null, approved_by: 'E2' });
  f.add('fixed_assets', a('CHEAP', '2022-01-01', '2026-12-01', 30_000_000, 14_999_999), a('HALF', '2022-01-01', '2026-12-01', 30_000_000, 15_000_000), a('SHORT', '2025-12-01', '2026-12-01', 30_000_000, 29_000_000), a('SHORT2', '2025-11-30', '2026-12-01', 30_000_000, 29_000_000),
    a('FREE', '2022-01-01', '2026-12-01', 1_000_000, 0), a('SCRAP', '2026-05-01', '2026-12-01', 1_000_000, null), a('HELD', '2026-05-01', null, 1_000_000, null), a('ZEROBOOK', '2015-01-01', '2026-12-01', 0, 0), a('NONAME', null, '2026-12-01', 100, 1), a('NOBOOK', '2026-11-20', '2026-12-01', null, 100));
  const got = run(f, 'R2R-07');
  assert.deepEqual(got.map((x) => x.row.ref_id), ['CHEAP', 'FREE', 'NOBOOK', 'NONAME', 'SHORT']);
  assert.equal(got[0].hit.title, '장부가의 50%에 판 차량 CHEAP');
  assert.match(got[0].hit.summary, /대림모터스에 1,500만 원에 팔았습니다/);
  assert.equal(got[2].hit.title, '산 지 11일 만에 판 차량 NOBOOK');
  // 산 날 판 자산을 '0일 만에'라고 적지 않는다
  f.add('fixed_assets', a('AGAIN', '2026-12-01', '2026-12-01', 1_000_000, 900_000));
  const again = run(f, 'R2R-07')[0].hit;
  assert.equal(again.title, '산 날 바로 판 차량 AGAIN');
  assert.match(again.summary, /산 날 바로 판 것입니다\.$/);
  f.mart.run("DELETE FROM fixed_assets WHERE asset_id = 'AGAIN'");
  assert.deepEqual(refs(f, 'R2R-07', { pct: 51, months: 0 }), ['CHEAP', 'FREE', 'HALF', 'NONAME']);
});

test('R2R-08 예정원가율이 가장 높은 공사', () => {
  const f = setup();
  const p = (project_code: string, est: number, contract: number, m = '2026-11', e = 'KR30') => ({ entity_code: e, project_code, project_name: `${project_code} 신축`, month: m, contract_amount_krw: contract, est_total_cost_krw: est, revenue_to_date_krw: 50, billed_to_date_krw: 40 });
  f.add('project_monthly', p('P1', 980, 1000), p('P2', 1800, 2000), p('P3', 50, 0), p('P1', 1050, 1000, '2026-10'), p('P9', 3000, 1000, '2026-11', 'KR10'), p('P1', 2000, 1000, '2026-12'));
  const got = run(f, 'R2R-08');
  assert.deepEqual([month(got, '2026-11', 'KR30')?.value, month(got, '2026-11', 'KR30')?.project_code], [98, 'P1']);
  assert.equal(month(got, '2026-10', 'KR30')?.value, 105);
  assert.equal(month(got, '2026-12', 'KR30'), undefined);
  assert.equal(got.length, 3);
  assert.match(got.find((x) => x.row.month === '2026-10')?.hit.summary ?? '', /손실이 예상됩니다/);
});

test('R2R-09 많이 청구한 공사가 미청구를 가리지 않는다', () => {
  const f = setup();
  const p = (project_code: string, revenue: number | null, billed: number | null) => ({ entity_code: 'KR30', project_code, project_name: project_code === 'P3' ? null : '교량 공사', month: '2026-11', revenue_to_date_krw: revenue, billed_to_date_krw: billed });
  f.add('project_monthly', p('P1', 600, 500), p('P2', 300, 600), p('P3', 100, null), p('P4', null, 10));
  const row = month(run(f, 'R2R-09'), '2026-11', 'KR30');
  assert.deepEqual([row?.value, row?.unbilled_krw, row?.n, row?.top_krw], [20, 200, 2, 100]);
});

test('SUB-01 한 거래에 하나씩, 하위 법인 쪽 행으로 잡는다', () => {
  const f = setup();
  f.add('entities', { entity_code: 'KR99', entity_name: '홀로', parent_code: null });
  const b = (entity_code: string, counterparty_code: string, side: string, amount_krw: number, m = '2026-11') => ({ entity_code, counterparty_code, side, amount_krw, month: m });
  f.add('intercompany_balances',
    b('VN11', 'KR10', '채무', 1_000_000_000), b('KR10', 'VN11', '채권', 1_050_000_000), // 5천만 원 차이. 하위인 VN11
    b('VN11', 'KR10', '채권', 500_000_000), b('KR10', 'VN11', '채무', 500_000_000), // 같음
    b('KR10', 'KR30', '채권', 100_000_000), b('KR30', 'KR10', '채무', 80_000_000), // 형제 법인. 채권을 적은 KR10
    b('HQ01', 'VN11', '채권', 300_000_000), b('VN11', 'HQ01', '채무', 200_000_000), // 손자 법인도 하위 법인
    b('KR10', 'HQ01', '채무', 70_000_000, '2026-10'), // HQ01이 적지 않음
    b('HQ01', 'KR30', '채권', 90_000_000, '2026-09')); // 하위 법인이 적지 않아 적은 쪽을 가리킨다
  const got = run(f, 'SUB-01');
  assert.deepEqual(got.map((x) => [x.row.entity_code, x.row.ref_id, x.row.event_date, x.hit.amount]), [
    ['HQ01', '2026-09|KR30|채권', '2026-09-30', 90_000_000], ['KR10', '2026-10|HQ01|채무', '2026-10-31', 70_000_000], ['VN11', '2026-11|HQ01|채무', '2026-11-30', 100_000_000],
    ['VN11', '2026-11|KR10|채무', '2026-11-30', 50_000_000], ['KR10', '2026-11|KR30|채권', '2026-11-30', 20_000_000]]);
  assert.match(got[1].hit.summary, /상대 장부에는 맞는 채권이 없습니다/);
  assert.equal(got[3].hit.title, '누리벨전자와 잔액 5,000만 원 차이');
  // 상대 법인이 지표를 켜지 않아도 견준다
  assert.deepEqual(refs(f, 'SUB-01', {}, ['VN11']), ['2026-11|HQ01|채무', '2026-11|KR10|채무']);
  // 상대 법인의 잔액을 아직 하나도 받지 않았으면 '상대 장부에 없다'고 하지 않는다. 한 줄이라도 받으면 견준다
  const alone = setup();
  alone.add('intercompany_balances', b('KR10', 'KR30', '채권', 100_000_000));
  assert.deepEqual(refs(alone, 'SUB-01'), []);
  alone.add('intercompany_balances', b('KR30', 'HQ01', '채무', 1_000));
  assert.deepEqual(refs(alone, 'SUB-01'), ['2026-11|KR30|채권']);
  // 상대 장부의 줄이 금액을 준 적이 없는 연결에서 왔으면 0원과 견주지 않는다
  alone.add('intercompany_balances', { ...b('KR30', 'KR10', '채무', 0), amount_krw: null });
  assert.deepEqual(refs(alone, 'SUB-01'), ['2026-11|KR30|채권']);
  alone.mart.run("UPDATE intercompany_balances SET _src = 'c2' WHERE amount_krw IS NULL");
  assert.deepEqual(refs(alone, 'SUB-01'), []);
});

test('SUB-01 금액은 기준 이상, 비율은 기준 초과', () => {
  const f = setup();
  const pair = (m: string, own: number, other: number) => f.add('intercompany_balances', { month: m, counterparty_code: 'KR10', entity_code: 'VN11', side: '채권', amount_krw: own }, { month: m, counterparty_code: 'VN11', entity_code: 'KR10', side: '채무', amount_krw: other });
  pair('2026-06', 110_000_000, 100_000_000); // 정확히 1천만 원
  pair('2026-07', 109_999_999, 100_000_000);
  pair('2026-08', 1_000_000_000, 990_000_000); // 정확히 1%
  pair('2026-09', 989_999_999, 1_000_000_000); // 1% 초과
  assert.deepEqual(refs(f, 'SUB-01'), ['2026-06|KR10|채권', '2026-09|KR10|채권']);
  assert.deepEqual(refs(f, 'SUB-01', { pct: 0.5 }), ['2026-06|KR10|채권', '2026-08|KR10|채권', '2026-09|KR10|채권']);
  assert.deepEqual(refs(f, 'SUB-01', { min_krw: 9_999_999 }), ['2026-06|KR10|채권', '2026-07|KR10|채권', '2026-09|KR10|채권']);
});

test('SUB-02 결산 소요일. 끝나지 않은 결산은 오늘까지 세되 값으로 삼을지는 엔진이 정한다', () => {
  const f = setup();
  f.add('monthly_financials', { month: '2026-10', closed_date: '2026-11-12' }, { month: '2026-11', closed_date: null }, { month: '2026-12', closed_date: null }, { entity_code: 'KR30', month: '2026-11', closed_date: null });
  const got = run(f, 'SUB-02');
  assert.deepEqual(got.map((x) => [x.row.entity_code, x.row.month, x.row.value]), [['KR10', '2026-10', 12], ['KR10', '2026-11', 24]]);
  assert.deepEqual(got.map((x) => x.hit.title), ['결산에 12일 걸림', '24일째 끝나지 않은 결산']);
});

test('SUB-03 500만 원 이상 현금 지급', () => {
  const f = setup();
  f.add('vendors', { vendor_id: 'V1', vendor_name: '가람테크' });
  const p = (payment_id: string, amount_krw: number, method: string | null, o = {}) => ({ payment_id, vendor_id: 'V1', paid_at: '2026-12-08 10:00:00', amount_krw, method, created_by: 'E1', approved_by: 'E2', ...o });
  f.add('payments', p('MIN', 5_000_000, '현금'), p('SMALL', 4_999_999, '현금'), p('BANK', 9_000_000, '계좌이체'), p('NULL', 9_000_000, null), p('NOBODY', 9_000_000, '현금', { vendor_id: null, created_by: null, approved_by: null }));
  const got = run(f, 'SUB-03');
  assert.deepEqual(got.map((x) => x.row.ref_id), ['MIN', 'NOBODY']);
  assert.equal(got[0].hit.title, '가람테크에 현금 500만 원');
  assert.deepEqual(refs(f, 'SUB-03', { min_krw: 5_000_001 }), ['NOBODY']);
});

test('SUB-04 앞선 여섯 달 평균과 견준 영업이익률', () => {
  const f = setup();
  const m = (i: number, margin: number, e = 'KR10') => ({ entity_code: e, month: addMonths('2026-04', i), revenue_krw: 1000, operating_profit_krw: margin * 10 });
  f.add('monthly_financials', ...[8, 12, 8, 12, 8, 12].map((v, i) => m(i, v)), m(6, 4), m(7, 16), ...[10, 10, 10].map((v, i) => m(i + 5, v, 'KR30')));
  const got = run(f, 'SUB-04');
  assert.deepEqual(got.map((x) => [x.row.entity_code, x.row.month, Math.round(Number(x.row.value) * 1000) / 1000]), [['KR10', '2026-10', 6], ['KR10', '2026-11', 6.667]]);
  assert.deepEqual(got.map((x) => x.hit.title), ['영업이익률 6%p 하락', '영업이익률 6.7%p 상승']);
});

test('전표 1만 건에서도 규칙 하나가 100ms 안에 끝난다', () => {
  const f = setup();
  const seq = Array.from({ length: 10_000 }, (_, i) => i);
  f.add('journal_entries', ...seq.map((i) => je(`J${i}`, `${addDays('2025-10-01', (i * 37) % 449)} ${String(i % 24).padStart(2, '0')}:10:00`, { source: i % 3 ? '자동' : '수기', amount_krw: 1_000_000 * (i % 100), account_debit: i % 20 ? '1010' : '1340', approved_by: i % 9 ? 'E2' : null })));
  f.add('payments', ...seq.map((i) => ({ payment_id: `P${i}`, paid_at: '2026-11-02 10:00:00', amount_krw: 1000 * i, method: i % 9 ? '계좌이체' : '현금' })));
  f.add('fixed_assets', ...seq.slice(0, 3000).map((i) => ({ asset_id: `A${i}`, acquired_date: '2025-01-01', disposed_date: i % 5 ? null : '2026-11-01', book_value_krw: 100, disposal_price_krw: i % 100 })));
  for (const id of ['R2R-01', 'R2R-02', 'R2R-03', 'R2R-04', 'R2R-05', 'R2R-06', 'R2R-07', 'SUB-03']) {
    const ms = Math.min(...[1, 2, 3, 4].map(() => { const t = stopwatch(); f.run(id); return t(); }));
    assert.ok(ms < 100, `${id} ${ms.toFixed(0)}ms`);
  }
});

test('차변이나 대변이 여러 줄인 전표는 합계로 견주고 알림 하나로 낸다', () => {
  const f = setup();
  const at = '2026-12-19 23:10:00'; // 토요일 심야
  f.add('journal_entries',
    je('J1[1]', at, { amount_krw: 6_000_000, account_debit: '1340' }), je('J1[2]', at, { amount_krw: 3_000_000 }), je('J1[3]', at, { amount_krw: 1_000_000 }),
    je('J10', at, { amount_krw: 9_000_000 }), je('J1', '2026-12-21 10:00:00', { amount_krw: 99_000_000 }),
    je('J2[1]', at, { amount_krw: 4_000_000 }), je('J2[2]', at, { amount_krw: 5_000_000 }));
  const got = run(f, 'R2R-01');
  // 6 + 3 + 1 = 10백만. 짝 하나씩만 보면 기준에 못 미친다. J2는 합쳐도 9백만이라 걸리지 않는다
  assert.deepEqual(got.map((x) => [x.row.ref_id, x.hit.amount, x.row.siblings]), [['J1[1]', 10_000_000, 2]]);
  assert.ok(got[0].hit.facts.some((x) => x.value === '가지급금 / 가수금 외 2'), JSON.stringify(got[0].hit.facts));

  const g = setup();
  const old = (id: string, o = {}) => je(id, '2026-08-01 10:00:00', { account_debit: '1340', ...o });
  g.add('journal_entries', old('A[1]', { amount_krw: 700_000 }), old('A[2]', { amount_krw: 600_000 }), old('A[3]', { amount_krw: 90_000_000, account_debit: '1010' }), old('B[1]', { amount_krw: 400_000 }), old('B[2]', { amount_krw: 500_000 }));
  // 가지급금은 전표에 적힌 가지급금 줄만 더한다
  assert.deepEqual(run(g, 'R2R-06').map((x) => [x.row.ref_id, x.hit.amount]), [['A[1]', 1_300_000]]);
});

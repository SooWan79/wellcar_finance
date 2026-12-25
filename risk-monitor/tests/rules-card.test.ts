import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TODAY, fixture } from './helpers/fixture.ts';
import type { Fixture } from './helpers/fixture.ts';
import { INDICATORS } from '../src/core/detect/catalog.ts';
import { addDays } from '../src/core/time.ts';
import { show } from '../src/core/format.ts';
import type { RuleHit } from '../src/core/detect/rules/types.ts';
import type { SqlValue } from '../src/core/db/types.ts';
import { stopwatch } from './helpers/clock.ts';

type Rec = Record<string, SqlValue>;
const CRD = INDICATORS.filter((x) => x.process === 'CRD').map((x) => x.id);

/** 직원 둘과 카드 석 장, 그리고 기본값이 평범한 평일 점심인 사용 건을 넣는 도구 */
function setup() {
  const f = fixture();
  f.add('departments', { dept_code: 'D1', dept_name: '영업1팀' }, { entity_code: 'VN11', dept_code: 'D1', dept_name: '생산팀' });
  f.add('employees', { emp_id: 'E1', emp_name: '김지후', position: '과장', dept_code: 'D1', status: '재직' }, { emp_id: 'E2', emp_name: '박서윤', status: '재직' },
    { entity_code: 'VN11', emp_id: 'E1', emp_name: '응우옌', position: '대리', dept_code: 'D1', status: '재직' });
  f.add('cards', { card_id: 'C1', emp_id: 'E1', card_type: '개인형', monthly_limit_krw: 3_000_000, status: '사용' }, { card_id: 'C2', emp_id: 'E2', card_type: '개인형', status: '사용' }, { card_id: 'C9', emp_id: 'E1', card_type: '공용', status: '사용' });
  const use = (txn_id: string, used_at: string, o: Rec = {}) => f.add('card_transactions', {
    txn_id, used_at, card_id: 'C1', emp_id: 'E1', merchant_name: '가온식당', merchant_category: '일반음식점', country: 'KR', city: '서울', amount: o.amount_krw ?? 100_000, currency: 'KRW', amount_krw: 100_000,
    approval_status: '승인', purpose: '회의비', attendees: 4, receipt_attached: 1, settlement_status: '정산완료', ...o,
  });
  return { f, use };
}
const one = (f: Fixture, id: string, ref: string): RuleHit => {
  const x = f.run(id).find((r) => r.row.ref_id === ref);
  assert.ok(x, `${id}: ${ref}이 잡히지 않았습니다`);
  return x.hit;
};
/** 문장과 근거에 빈 값의 흔적이 없고 표기 규칙을 지키는지 본다 */
function clean(id: string, h: RuleHit) {
  const text = [h.title, h.summary, ...h.facts.map((x) => `${x.label} ${show(x.value, x.format)}`)].join('\n');
  assert.doesNotMatch(text, /null|undefined|NaN|\[object|→|—|!/, `${id}: ${text}`);
  assert.match(h.summary, /다\.$/, id);
  assert.ok(h.title.length <= 40, `${id} 제목이 깁니다: ${h.title}`);
  assert.ok(h.facts.length >= 4 && h.facts.length <= 10, `${id} 근거 ${h.facts.length}개`);
  assert.ok(h.facts.some((x) => x.flag), `${id} 표시한 근거가 없습니다`);
  assert.equal(new Set(h.facts.map((x) => x.label)).size, h.facts.length, `${id} 근거 이름이 겹칩니다`);
}
const fact = (h: RuleHit, label: string) => h.facts.find((x) => x.label === label);

test('CRD-01 휴일 사용: 토·일요일과 그 법인 소재국의 공휴일', () => {
  const { f, use } = setup();
  use('sat', '2026-12-12 12:00:00', { amount_krw: 50_000 });
  use('sun', '2026-12-13 12:00:00');
  use('holiday', '2026-10-09 12:00:00'); // 금요일 한글날
  use('friday', '2026-12-11 23:59:59');
  use('monday', '2026-12-14 00:00:00');
  use('under', '2026-12-12 12:00:00', { amount_krw: 49_999 });
  use('taxi', '2026-12-12 12:00:00', { merchant_category: '택시와 대중교통' });
  use('nocat', '2026-12-12 13:00:00', { merchant_category: null });
  use('vnWork', '2026-10-09 12:00:00', { entity_code: 'VN11' });
  use('vnHoliday', '2026-09-02 12:00:00', { entity_code: 'VN11' }); // 수요일 베트남 국경일
  use('krWork', '2026-09-02 12:00:00');
  assert.deepEqual(f.refs('CRD-01'), ['holiday', 'nocat', 'sat', 'sun', 'vnHoliday']);
  assert.match(one(f, 'CRD-01', 'holiday').title, /한글날/);
  assert.match(one(f, 'CRD-01', 'sat').summary, /^김지후 과장이 토요일인 2026년 12월 12일 12:00에 가온식당에서 5만 원을 썼습니다\.$/);
  assert.deepEqual(f.refs('CRD-01', { min_krw: 100_001 }), []);
  assert.ok(f.refs('CRD-01', { exempt: [] }).includes('taxi'));
  assert.deepEqual(f.refs('CRD-01', {}, ['VN11']), ['vnHoliday']);
});

test('CRD-02 심야 사용: 자정을 넘는 구간의 양 끝', () => {
  const { f, use } = setup();
  use('a2259', '2026-12-10 22:59:59');
  use('b2300', '2026-12-10 23:00:00');
  use('c0001', '2026-12-11 00:00:01');
  use('d0459', '2026-12-11 04:59:59', { amount_krw: 50_000 });
  use('e0500', '2026-12-11 05:00:00');
  use('under', '2026-12-11 01:00:00', { amount_krw: 49_999 });
  use('taxi', '2026-12-11 01:00:00', { merchant_category: '택시와 대중교통' });
  use('dateOnly', '2026-12-11 00:00:00'); // 원천에 날짜만 있으면 0시 정각으로 들어온다
  assert.deepEqual(f.refs('CRD-02'), ['b2300', 'c0001', 'd0459']);
  assert.deepEqual(f.refs('CRD-02', { night_from: 22, night_to: 0 }), ['a2259', 'b2300']);
  // 자정을 넘지 않는 구간도 쓸 수 있다
  assert.deepEqual(f.refs('CRD-02', { night_from: 0, night_to: 6 }), ['c0001', 'd0459', 'e0500']);
  assert.equal(f.run('CRD-02')[1].row.event_date, '2026-12-11');
});

test('CRD-03 제한 업종: 목록에 있는 업종만, 금액과 관계없이', () => {
  const { f, use } = setup();
  use('bar', '2026-12-10 19:00:00', { merchant_category: '유흥주점', amount_krw: 1_000, merchant_name: '라운지제이' });
  use('food', '2026-12-10 19:00:00');
  use('nocat', '2026-12-10 19:00:00', { merchant_category: null });
  assert.deepEqual(f.refs('CRD-03'), ['bar']);
  assert.equal(one(f, 'CRD-03', 'bar').title, '김지후, 유흥주점에서 1,000원');
  assert.deepEqual(f.refs('CRD-03', { categories: ['일반음식점'] }), ['food']);
});

test('CRD-04 분할 결제: 앞 건과의 간격으로 잇고 합계가 기준을 넘어야 한다', () => {
  const { f, use } = setup();
  // 12:00, 13:00, 14:00: 첫 건과 끝 건은 120분 떨어졌지만 앞 건과는 60분씩이라 한 묶음이다
  use('g1', '2026-12-10 12:00:00', { amount_krw: 100_000 });
  use('g2', '2026-12-10 13:00:00', { amount_krw: 100_000 });
  use('g3', '2026-12-10 14:00:00', { amount_krw: 100_001 });
  use('g4', '2026-12-10 15:00:01', { amount_krw: 900_000 }); // 60분 1초 뒤라 새 묶음(한 건뿐)
  const r = f.run('CRD-04');
  assert.deepEqual(r.map((x) => [x.row.ref_id, x.row.event_date, x.row.n, x.row.total_krw]), [['g1', '2026-12-10', 3, 300_001]]);
  assert.match(r[0].hit.summary, /120분 동안 3번 결제해 모두 30만 원을 썼습니다\. 결제 내역은 12:00 10만 원, 13:00 10만 원, 14:00 10만 원입니다/);
  assert.deepEqual(f.refs('CRD-04', { min_krw: 300_001 }), []);
  assert.deepEqual(f.refs('CRD-04', { minutes: 59 }), []);
  assert.deepEqual(f.refs('CRD-04', { minutes: 61 }).length, 1);
  assert.equal(f.run('CRD-04', { minutes: 61 })[0].row.n, 4);
});

test('CRD-04 분할 결제: 같은 날 두 묶음, 다른 사람, 다른 가맹점, 다른 법인', () => {
  const { f, use } = setup();
  const w = { amount_krw: 200_000 };
  use('a1', '2026-12-10 12:00:00', w); use('a2', '2026-12-10 12:05:00', w);
  use('b1', '2026-12-10 18:00:00', w); use('b2', '2026-12-10 18:05:00', { ...w, card_id: 'C9' }); // 카드를 바꿔도 같은 사람이면 잇는다
  use('c1', '2026-12-11 12:00:00', w); use('c2', '2026-12-11 12:05:00', { ...w, emp_id: 'E2', card_id: 'C2' });
  use('d1', '2026-12-12 12:00:00', w); use('d2', '2026-12-12 12:05:00', { ...w, merchant_name: '나루식당' });
  use('e1', '2026-12-13 12:00:00', w); use('e2', '2026-12-13 12:05:00', { ...w, entity_code: 'VN11' });
  use('f1', '2026-12-14 23:58:00', { ...w, emp_id: null }); use('f2', '2026-12-15 00:03:00', { ...w, emp_id: null }); // 자정을 넘긴 묶음
  use('g1', '2026-12-16 12:00:00', { ...w, merchant_name: null }); use('g2', '2026-12-16 12:01:00', { ...w, merchant_name: null });
  use('h1', '2026-12-17 00:00:00', w); use('h2', '2026-12-17 00:00:00', w); // 날짜만 있으면 몇 분 사이인지 알 수 없다
  assert.deepEqual(f.refs('CRD-04'), ['a1', 'b1', 'f1']);
  assert.equal(fact(one(f, 'CRD-04', 'b1'), '사용한 카드 수')?.value, 2);
});

test('CRD-05 월 한도 초과: 누적이 처음 한도를 넘은 건 하나', () => {
  const { f, use } = setup();
  use('n1', '2026-11-05 12:00:00', { amount_krw: 3_000_000 }); // 딱 한도
  use('d1', '2026-12-01 12:00:00', { amount_krw: 2_000_000 });
  use('d2', '2026-12-05 12:00:00', { amount_krw: 1_000_000 });
  use('d3', '2026-12-06 12:00:00', { amount_krw: 1 });
  use('d4', '2026-12-07 12:00:00', { amount_krw: 500_000 });
  use('nolimit', '2026-12-07 12:00:00', { card_id: 'C2', emp_id: 'E2', amount_krw: 90_000_000 });
  use('nocard', '2026-12-07 12:00:00', { card_id: 'C404', amount_krw: 90_000_000 });
  const r = f.run('CRD-05');
  assert.deepEqual(r.map((x) => [x.row.ref_id, x.row.event_date, x.row.month_krw]), [['d3', '2026-12-06', 3_500_001]]);
  assert.equal(r[0].hit.amount, 500_001);
  // 다른 법인의 같은 카드번호 사용은 더하지 않는다
  use('vn', '2026-12-02 12:00:00', { entity_code: 'VN11', amount_krw: 9_000_000 });
  assert.deepEqual(f.refs('CRD-05'), ['d3']);
});

test('CRD-06 휴가 중 사용: 기간의 첫날과 끝날, 공용 카드, 겹친 휴가', () => {
  const { f, use } = setup();
  f.add('leaves', { leave_id: 'L1', emp_id: 'E1', leave_type: '연차', start_date: '2026-12-08', end_date: '2026-12-10' }, { leave_id: 'L2', emp_id: 'E1', leave_type: '병가', start_date: '2026-12-10', end_date: '2026-12-10' },
    { leave_id: 'L3', emp_id: 'E2', leave_type: '연차', start_date: '2026-12-08', end_date: null }, { leave_id: 'L4', emp_id: 'E2', leave_type: '육아휴직', start_date: '2026-12-20', end_date: null });
  use('a07', '2026-12-07 23:59:00'); use('b08', '2026-12-08 00:00:00', { amount_krw: 10_000 }); use('c10', '2026-12-10 23:59:00'); use('d11', '2026-12-11 00:00:00');
  use('under', '2026-12-09 12:00:00', { amount_krw: 9_999 });
  use('telecom', '2026-12-09 12:00:00', { merchant_category: '통신' });
  use('shared', '2026-12-09 12:00:00', { card_id: 'C9' });
  use('vn', '2026-12-09 12:00:00', { entity_code: 'VN11' });
  const e2 = { emp_id: 'E2', card_id: 'C2' };
  use('e08', '2026-12-08 12:00:00', e2); use('e09', '2026-12-09 12:00:00', e2); use('e23', '2026-12-23 12:00:00', e2);
  assert.deepEqual(f.refs('CRD-06'), ['b08', 'c10', 'e08', 'e23']);
  assert.match(one(f, 'CRD-06', 'c10').title, /연차 중/); // 휴가 두 건이 겹쳐도 알림은 하나
  assert.match(one(f, 'CRD-06', 'e23').summary, /2026년 12월 20일부터 계속입니다/);
  assert.deepEqual(f.refs('CRD-06', { min_krw: 10_001 }), ['c10', 'e08', 'e23']);
});

test('CRD-07 해외 사용: 법인 소재국과 견주고 앞뒤 하루는 이동일', () => {
  const { f, use } = setup();
  f.add('business_trips', { trip_id: 'T1', emp_id: 'E1', country: 'JP', start_date: '2026-12-08', end_date: '2026-12-10' }, { trip_id: 'T2', emp_id: 'E1', country: 'KR', start_date: '2026-12-15', end_date: '2026-12-16' });
  const jp = { country: 'JP', city: '도쿄', currency: 'JPY', amount: 10_500 };
  use('a06', '2026-12-06 12:00:00', jp); use('b07', '2026-12-07 12:00:00', jp); use('c11', '2026-12-11 23:00:00', jp); use('d12', '2026-12-12 00:30:00', jp);
  use('e15', '2026-12-15 12:00:00', jp); // 국내 출장은 해외 사용을 설명하지 못한다
  use('soft', '2026-12-20 12:00:00', { ...jp, merchant_category: '소프트웨어' });
  use('kr', '2026-12-20 12:00:00'); use('blank', '2026-12-20 12:00:00', { country: '' }); use('nul', '2026-12-20 12:00:00', { country: null });
  use('vnHome', '2026-12-20 12:00:00', { entity_code: 'VN11', country: 'VN' });
  use('vnInKorea', '2026-12-09 12:00:00', { entity_code: 'VN11', country: 'KR' }); // 다른 법인의 같은 사번 출장은 상관없다
  use('nobody', '2026-12-09 12:00:00', { ...jp, emp_id: null });
  assert.deepEqual(f.refs('CRD-07'), ['a06', 'd12', 'e15', 'nobody', 'vnInKorea']);
  const h = one(f, 'CRD-07', 'a06');
  assert.equal(h.title, '김지후, 출장 없이 일본에서 10만 원');
  assert.equal(fact(h, '현지 금액')?.value, 'JPY 10,500');
  assert.ok(f.refs('CRD-07', { exempt: [] }).includes('soft'));
});

test('휴일 이름이 없는 평일 공휴일은 토요일이라 하지 않는다', () => {
  const { f, use } = setup();
  f.add('holidays', { country: 'KR', holiday_date: '2026-10-05', holiday_name: null }, { country: 'KR', holiday_date: '2026-10-06', holiday_name: ' ' });
  use('noname', '2026-10-05 12:00:00'); use('blank', '2026-10-06 12:00:00'); use('sat', '2026-12-12 12:00:00');
  assert.match(one(f, 'CRD-01', 'noname').summary, /^김지후 과장이 공휴일인 2026년 10월 5일/);
  assert.match(one(f, 'CRD-01', 'blank').summary, /공휴일인/);
  assert.match(one(f, 'CRD-01', 'sat').summary, /토요일인/);
});

test('뜻을 모르는 코드값은 가장 나쁜 쪽으로 보지 않는다: CRD-06, CRD-08', () => {
  const { f, use } = setup();
  use('done', '2026-10-01 12:00:00', { settlement_status: '완료' });
  use('doneNoReceipt', '2026-10-01 12:00:00', { settlement_status: '완료', receipt_attached: null });
  use('blank', '2026-10-01 12:00:00', { settlement_status: '' });
  assert.deepEqual(f.refs('CRD-08'), ['blank']);
  f.add('cards', { card_id: 'C3', emp_id: 'E1', card_type: '법인공용', status: '사용' });
  f.add('leaves', { leave_id: 'L1', emp_id: 'E1', leave_type: '연차', start_date: '2026-12-08', end_date: '2026-12-08' });
  use('own', '2026-12-08 12:00:00'); use('unknown', '2026-12-08 12:00:00', { card_id: 'C3' });
  assert.deepEqual(f.refs('CRD-06'), ['own']);
});

test('CRD-08 미정산·증빙 누락: 30일이 지난 다음 날부터', () => {
  const { f, use } = setup();
  const open = { settlement_status: '미정산' };
  use('d31', `${addDays(TODAY, -31)} 23:00:00`, open);
  use('d30', `${addDays(TODAY, -30)} 01:00:00`, open);
  use('old', '2025-05-01 12:00:00', { ...open, receipt_attached: 0 });
  use('norcpt', '2026-10-01 12:00:00', { receipt_attached: 0 }); // 정산완료여도 영수증이 없다
  use('norcptNull', '2026-10-01 12:00:00', { receipt_attached: null });
  use('rejected', '2026-10-01 12:00:00', { settlement_status: '반려' });
  use('blank', '2026-10-01 12:00:00', { settlement_status: null });
  use('ok', '2026-10-01 12:00:00');
  use('under', '2026-10-01 12:00:00', { ...open, amount_krw: 49_999 });
  assert.deepEqual(f.refs('CRD-08'), ['blank', 'd31', 'norcpt', 'norcptNull', 'old', 'rejected']);
  assert.equal(f.run('CRD-08').find((x) => x.row.ref_id === 'd31')?.row.event_date, TODAY);
  assert.match(one(f, 'CRD-08', 'norcpt').summary, /정산은 끝났지만 영수증이 붙어 있지 않습니다\.$/);
  assert.match(one(f, 'CRD-08', 'rejected').summary, /반려된 뒤 다시 처리되지 않았습니다\.$/);
  assert.match(one(f, 'CRD-08', 'old').summary, /아직 정산되지 않았고 영수증도 붙어 있지 않습니다\.$/);
  assert.ok(f.refs('CRD-08', { days: 29 }).includes('d30'));
});
test('CRD-08은 정산 상태와 영수증 가운데 하나만 받아도 그것으로 점검한다', () => {
  const only = (more: Record<string, Rec>) => { const { f, use } = setup(); f.mart.run('DELETE FROM card_transactions', {}); for (const [id, row] of Object.entries(more)) use(id, '2026-10-01 12:00:00', row); return f; };
  // 영수증 칸이 없는 회사: 미정산만 찾고, 영수증이 없다고 하지 않는다
  const a = only({ open: { settlement_status: '미정산', receipt_attached: null }, blank: { settlement_status: null, receipt_attached: null }, done: { settlement_status: '정산완료', receipt_attached: null } });
  assert.deepEqual(a.refs('CRD-08'), ['blank', 'open']);
  assert.match(one(a, 'CRD-08', 'open').summary, /아직 정산되지 않았습니다\.$/);
  assert.equal(one(a, 'CRD-08', 'open').facts.find((x) => x.label === '영수증')!.value, '알 수 없음');
  // 정산 상태가 없는 회사: 영수증 없는 건만 찾고, 미정산이라고 하지 않는다
  const b = only({ none: { settlement_status: null, receipt_attached: 0 }, empty: { settlement_status: null, receipt_attached: null }, has: { settlement_status: null, receipt_attached: 1 } });
  assert.deepEqual(b.refs('CRD-08'), ['empty', 'none']);
  assert.match(one(b, 'CRD-08', 'none').title, /영수증 없는/);
  assert.match(one(b, 'CRD-08', 'none').summary, /지났는데, 영수증이 붙어 있지 않습니다\.$/);
  assert.equal(one(b, 'CRD-08', 'none').facts.find((x) => x.label === '정산 상태')!.value, '알 수 없음');
});

test('CRD-09 접대비: 1인당 한도를 넘거나 참석자 수가 없다', () => {
  const { f, use } = setup();
  const w = { purpose: '접대비' };
  use('over', '2026-12-10 12:00:00', { ...w, amount_krw: 200_001, attendees: 4 });
  use('equal', '2026-12-10 12:00:00', { ...w, amount_krw: 200_000, attendees: 4 });
  use('none', '2026-12-10 12:00:00', { ...w, amount_krw: 10_000, attendees: null });
  use('zero', '2026-12-10 12:00:00', { ...w, amount_krw: 10_000, attendees: 0 });
  use('meeting', '2026-12-10 12:00:00', { amount_krw: 900_000, attendees: null });
  assert.deepEqual(f.refs('CRD-09'), ['none', 'over', 'zero']);
  assert.match(one(f, 'CRD-09', 'none').summary, /참석자 수가 적혀 있지 않아/);
  assert.deepEqual(f.refs('CRD-09', { per_person: 49_999 }), ['equal', 'none', 'over', 'zero']);
});

test('CRD-10 상품권: 10만 원 이상', () => {
  const { f, use } = setup();
  const w = { merchant_category: '상품권', merchant_name: '한빛상품권' };
  use('eq', '2026-11-30 12:00:00', { ...w, amount_krw: 100_000 });
  use('under', '2026-11-30 12:00:00', { ...w, amount_krw: 99_999 });
  use('dept', '2026-11-30 12:00:00', { merchant_category: '백화점', amount_krw: 900_000 });
  assert.deepEqual(f.refs('CRD-10'), ['eq']);
  assert.deepEqual(f.refs('CRD-10', { min_krw: 99_999, categories: ['상품권', '백화점'] }), ['dept', 'eq', 'under']);
});

test('CRD-11 퇴직·휴직자: 퇴사 다음 날부터, 휴직 기간 안', () => {
  const { f, use } = setup();
  f.add('employees', { emp_id: 'E3', emp_name: '최도윤', status: '퇴직', resign_date: '2026-12-10' }, { emp_id: 'E4', emp_name: '한예린', status: '휴직' });
  f.add('leaves', { leave_id: 'L1', emp_id: 'E4', leave_type: '휴직', start_date: '2026-12-01', end_date: null }, { leave_id: 'L2', emp_id: 'E1', leave_type: '연차', start_date: '2026-12-01', end_date: '2026-12-20' });
  use('last', '2026-12-10 23:59:00', { emp_id: 'E3' }); use('after', '2026-12-11 00:00:00', { emp_id: 'E3' });
  use('before', '2026-11-30 12:00:00', { emp_id: 'E4' }); use('during', '2026-12-01 12:00:00', { emp_id: 'E4' });
  use('annual', '2026-12-05 12:00:00');
  use('vn', '2026-12-20 12:00:00', { entity_code: 'VN11', emp_id: 'E3' });
  assert.deepEqual(f.refs('CRD-11'), ['after', 'during']);
  assert.equal(one(f, 'CRD-11', 'after').title, '퇴직한 최도윤 카드로 10만 원 사용');
  assert.match(one(f, 'CRD-11', 'during').summary, /2026년 12월 1일부터 휴직 중인 한예린의 카드/);
});

test('CRD-12 가맹점 집중: 횟수, 비중, 합계의 경계와 대표 건', () => {
  const { f, use } = setup();
  for (let i = 1; i <= 6; i += 1) use(`s${i}`, `2026-12-0${i} 12:00:00`, { merchant_name: '강남참치', amount_krw: 200_000 });
  use('rest', '2026-12-20 12:00:00', { amount_krw: 1_800_000 }); // 120만 ÷ 300만 = 딱 40%
  const r = f.run('CRD-12');
  assert.deepEqual(r.map((x) => [x.row.ref_id, x.row.event_date, x.row.n, x.row.share]), [['s1', '2026-12-06', 6, 40]]);
  assert.match(r[0].hit.summary, /강남참치에서만 6번, 모두 120만 원을 썼습니다\. 그달 본인 사용액 300만 원의 40%입니다/);
  assert.deepEqual(f.refs('CRD-12', { min_count: 7 }), []);
  assert.deepEqual(f.refs('CRD-12', { pct: 40.5 }), []);
  assert.deepEqual(f.refs('CRD-12', { min_krw: 1_200_001 }), []);
  use('rest2', '2026-12-21 12:00:00', { amount_krw: 10_000 });
  assert.deepEqual(f.refs('CRD-12'), []);
});

test('CRD-12 가맹점 집중: 달이 바뀌거나 사람이 다르면 따로 센다', () => {
  const { f, use } = setup();
  for (let i = 1; i <= 3; i += 1) {
    use(`n${i}`, `2026-11-2${i} 12:00:00`, { merchant_name: '강남참치', amount_krw: 400_000 });
    use(`d${i}`, `2026-12-0${i} 12:00:00`, { merchant_name: '강남참치', amount_krw: 400_000 });
    use(`e${i}`, `2026-12-0${i} 13:00:00`, { merchant_name: '강남참치', amount_krw: 400_000, emp_id: 'E2', card_id: 'C2' });
  }
  assert.deepEqual(f.refs('CRD-12'), []);
  assert.deepEqual(f.refs('CRD-12', { min_count: 3 }), ['d1', 'e1', 'n1']);
});

test('CRD-13 이동할 수 없는 연속 사용: 60분까지, 도시가 빈 건은 견주지 않는다', () => {
  const { f, use } = setup();
  use('a1', '2026-12-01 12:00:00'); use('a2', '2026-12-01 13:00:00', { city: '부산' });
  use('b1', '2026-12-02 12:00:00'); use('b2', '2026-12-02 13:00:01', { city: '부산' });
  use('c1', '2026-12-03 12:00:00'); use('c2', '2026-12-03 12:10:00', { city: null }); use('c3', '2026-12-03 12:20:00', { city: ' ' }); use('c4', '2026-12-03 12:30:00', { city: '부산' }); // 빈 건이 사이에 끼어도 잡는다
  use('d1', '2026-12-04 12:00:00'); use('d2', '2026-12-04 12:30:00', { city: '성남', merchant_category: '온라인쇼핑' });
  use('e1', '2026-12-05 12:00:00'); use('e2', '2026-12-05 12:30:00', { city: '부산', card_id: 'C2' });
  use('f1', '2026-12-06 12:00:00'); use('f2', '2026-12-06 12:30:00', { city: '부산', entity_code: 'VN11' });
  use('g1', '2026-12-07 12:00:00'); use('g2', '2026-12-07 12:30:00', { city: ' 서울 ' });
  use('h1', '2026-12-08 00:00:00'); use('h2', '2026-12-08 00:00:00', { city: '부산' }); // 시각이 없으면 간격을 알 수 없다
  assert.deepEqual(f.refs('CRD-13'), ['a2', 'c4']);
  assert.equal(one(f, 'CRD-13', 'c4').title, '김지후 카드, 서울 사용 30분 뒤 부산');
  assert.deepEqual(f.refs('CRD-13', { minutes: 59 }), ['c4']);
  assert.ok(f.refs('CRD-13', { exempt: [] }).includes('d2'));
});

test('승인 취소: 취소 건은 모든 카드 지표에서 빠진다', () => {
  const { f, use } = setup();
  // 일요일 새벽 해외 유흥주점에서 참석자 없이 쓴 큰 금액. 취소되지 않았다면 여러 지표에 걸린다
  const bad = { merchant_category: '유흥주점', country: 'JP', city: '도쿄', purpose: '접대비', attendees: null, amount_krw: 5_000_000, settlement_status: '미정산', receipt_attached: 0, merchant_name: '나이트바' };
  use('x', '2026-11-01 01:00:00', { ...bad, approval_status: '취소' });
  use('y', '2026-11-01 01:10:00', { ...bad, approval_status: '취소', city: '오사카' });
  for (const id of CRD) assert.deepEqual(f.refs(id), [], id);
  use('z', '2026-11-08 01:00:00', bad);
  for (const id of ['CRD-01', 'CRD-02', 'CRD-03', 'CRD-05', 'CRD-07', 'CRD-08', 'CRD-09']) assert.deepEqual(f.refs(id), ['z'], id);
  // 같은 금액의 음수 취소 전표가 오면 원래 승인 건도 빠진다
  use('z-', '2026-11-09 10:00:00', { ...bad, approval_status: '취소', amount_krw: -5_000_000 });
  for (const id of CRD) assert.deepEqual(f.refs(id), [], id);
});

test('승인 취소: 취소 전표 한 건은 바로 앞에 남은 승인 한 건만 지운다', () => {
  const { f, use } = setup();
  const w = { merchant_category: '유흥주점', amount_krw: 200_000 };
  const back = { ...w, amount_krw: -200_000, approval_status: '취소' };
  use('jan', '2026-01-10 20:00:00', w); // 예전에 정상으로 쓴 같은 금액
  use('p1', '2026-12-10 20:00:00', w); use('p2', '2026-12-10 20:05:00', w); use('p3', '2026-12-10 20:10:00', w);
  use('c3', '2026-12-10 20:20:00', back); use('c2', '2026-12-10 20:21:00', back);
  use('again', '2026-12-11 20:00:00', w);
  assert.deepEqual(f.refs('CRD-03'), ['again', 'jan', 'p1']);
  use('c1', '2026-12-12 20:22:00', back); // 다시 결제한 건이 취소된다
  assert.deepEqual(f.refs('CRD-03'), ['jan', 'p1']);
  // 일부 취소, 다른 카드, 다른 법인의 취소는 상쇄가 아니다
  use('part', '2026-12-13 20:00:00', { ...back, amount_krw: -50_000 }); use('other', '2026-12-13 20:00:00', { ...back, card_id: 'C2' }); use('vn', '2026-12-13 20:00:00', { ...back, entity_code: 'VN11' });
  assert.deepEqual(f.refs('CRD-03'), ['jan', 'p1']);
});

/** 모든 지표에 한 건 이상 걸리는 자료. blank면 이름처럼 비어도 되는 값을 모두 비운다 */
function everything(blank: boolean) {
  const { f, use } = setup();
  const o: Rec = blank ? { purpose: null, memo: null, currency: null, amount: null, settlement_status: null, receipt_attached: null, attendees: null } : { memo: '팀 식사' };
  if (blank) f.mart.run('UPDATE employees SET emp_name = NULL, position = NULL, dept_code = NULL');
  use('sun', '2026-11-01 01:00:00', { ...o, merchant_category: '유흥주점', country: 'JP', city: '도쿄', purpose: '접대비', amount_krw: 4_000_000, settlement_status: '미정산', merchant_name: blank ? null : '라운지제이' });
  use('gift', '2026-11-02 12:00:00', { ...o, merchant_category: '상품권' });
  for (let i = 0; i < 9; i += 1) use(`s${i}`, `2026-12-10 12:0${i}:00`, { ...o, merchant_name: '강남참치', amount_krw: 150_000, city: i % 2 ? '서울' : '부산' });
  f.add('leaves', { leave_id: 'L1', emp_id: 'E1', leave_type: blank ? null : '연차', start_date: '2026-12-10', end_date: '2026-12-10' }, { leave_id: 'L2', emp_id: 'E2', leave_type: '휴직', start_date: '2026-12-01', end_date: null });
  use('lv', '2026-12-15 12:00:00', { ...o, emp_id: 'E2', card_id: blank ? null : 'C2' });
  use('zz', '2026-11-08 02:00:00', { ...o, emp_id: null, card_id: null, country: 'ZZZ', merchant_category: null });
  return f;
}
for (const blank of [false, true]) {
  test(`문장과 근거가 깨지지 않는다(${blank ? '이름과 값이 비어 있을 때' : '값이 모두 있을 때'})`, () => {
    const f = everything(blank);
    for (const id of CRD) {
      const got = f.run(id);
      assert.ok(got.length > 0, `${id}에 걸린 건이 없습니다`);
      for (const x of got) clean(id, x.hit);
    }
  });
}

test('카드 사용 1만 8천 건에서도 규칙 하나가 금방 끝난다', () => {
  const { f } = setup();
  const pick = <T,>(a: T[], i: number): T => a[i % a.length];
  const emps: Rec[] = []; const cards: Rec[] = []; const leaves: Rec[] = []; const txns: Rec[] = [];
  for (let e = 10; e < 510; e += 1) {
    const entity_code = pick(['KR10', 'KR30', 'VN11', 'HQ01'], e);
    emps.push({ entity_code, emp_id: `E${e}`, emp_name: `직원${e}` }); cards.push({ entity_code, card_id: `C${e}`, emp_id: `E${e}`, monthly_limit_krw: 1_000_000 });
    leaves.push({ entity_code, leave_id: `L${e}`, emp_id: `E${e}`, leave_type: '연차', start_date: '2026-08-03', end_date: '2026-08-07' });
  }
  for (let i = 0; i < 18_000; i += 1) {
    const e = 10 + ((i * 37) % 500);
    const t: Rec = { entity_code: pick(['KR10', 'KR30', 'VN11', 'HQ01'], e), txn_id: `T${i}`, card_id: `C${e}`, emp_id: `E${e}`, used_at: `${addDays('2025-10-01', (i * 7919) % 449)} ${String((i * 13) % 24).padStart(2, '0')}:${String((i * 31) % 60).padStart(2, '0')}:00`,
      merchant_name: `가맹점${(i * 101) % 300}`, merchant_category: pick(['일반음식점', '카페', '마트', '상품권'], i >> 3), country: 'KR', city: pick(['서울', '부산', '대전'], i >> 2), amount_krw: 10_000 + ((i * 7717) % 300_000), approval_status: '승인', purpose: '접대비', attendees: 3, receipt_attached: 1, settlement_status: '정산완료' };
    txns.push(i % 50 === 49 ? { ...txns[i - 1], txn_id: `T${i}`, amount_krw: -Number(txns[i - 1].amount_krw), approval_status: '취소' } : t);
  }
  f.add('employees', ...emps); f.add('cards', ...cards); f.add('leaves', ...leaves); f.add('card_transactions', ...txns);
  for (const id of CRD) {
    f.run(id);
    const t0 = stopwatch();
    f.run(id);
    const ms = t0();
    // 목표는 100ms. 여러 시험이 함께 도는 기계에서도 흔들리지 않게 넉넉히 잡는다
    assert.ok(ms < 500, `${id} ${Math.round(ms)}ms`);
  }
});

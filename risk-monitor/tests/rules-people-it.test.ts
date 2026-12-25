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
const IDS = INDICATORS.filter((x) => ['HRM', 'ITG', 'EHS'].includes(x.process)).map((x) => x.id);

function setup() {
  const f = fixture();
  f.add('departments', { dept_code: 'D1', dept_name: '생산1팀' });
  f.add('employees', { emp_id: 'E1', emp_name: '김지후', position: '과장', dept_code: 'D1', status: '재직', hire_date: '2020-01-01' }, { emp_id: 'E2', emp_name: '박서윤', status: '퇴직', hire_date: '2020-01-01', resign_date: '2026-10-15' });
  return f;
}
const one = (f: Fixture, id: string, ref: string): RuleHit => {
  const x = f.run(id).find((r) => r.row.ref_id === ref);
  assert.ok(x, `${id}: ${ref}이 잡히지 않았습니다`);
  return x.hit;
};
function clean(id: string, h: RuleHit) {
  const text = [h.title, h.summary, ...h.facts.map((x) => `${x.label} ${show(x.value, x.format)}`)].join('\n');
  assert.doesNotMatch(text, /null|undefined|NaN|\[object|→|—|!/, `${id}: ${text}`);
  assert.match(h.summary, /다\.$/, id);
  assert.ok(h.title.length <= 40, `${id} 제목이 깁니다: ${h.title}`);
  assert.ok(h.facts.length >= 4 && h.facts.length <= 10, `${id} 근거 ${h.facts.length}개`);
  assert.ok(h.facts.some((x) => x.flag), `${id} 표시한 근거가 없습니다`);
  assert.equal(new Set(h.facts.map((x) => x.label)).size, h.facts.length, `${id} 근거 이름이 겹칩니다`);
}
const pay = (month: string, emp_id: string, o: Rec = {}): Rec => ({ month, emp_id, base_pay_krw: 3_000_000, gross_pay_krw: 3_000_000, bank_account: `110-${emp_id}`, pay_date: `${month}-25`, ...o });
/** 비율형 지표의 {월: 값} */
const monthly = (f: Fixture, id: string, entity = 'KR10') => Object.fromEntries(f.run(id).filter((x) => x.row.entity_code === entity).map((x) => [x.row.month, x.row.value]));

test('HRM-01 퇴직자 급여: 퇴사한 달은 괜찮고 다음 달부터 걸린다', () => {
  const f = setup();
  f.add('payroll', pay('2026-10', 'E2'), pay('2026-11', 'E2'), pay('2026-12', 'E2', { pay_date: null }), pay('2026-11', 'E1'), pay('2026-11', 'E404'));
  f.add('employees', { entity_code: 'VN11', emp_id: 'E1', emp_name: '응우옌', resign_date: '2026-01-05' }); // 다른 법인의 같은 사번
  assert.deepEqual(f.refs('HRM-01'), ['2026-11|E2', '2026-12|E2']);
  const h = one(f, 'HRM-01', '2026-11|E2');
  assert.equal(h.title, '퇴사한 박서윤에게 급여 300만 원');
  assert.match(h.summary, /2026년 10월 15일 퇴사했는데, 2026년 11월 급여로 300만 원이 나갔습니다/);
  assert.equal(f.run('HRM-01')[1].row.event_date, '2026-12-31'); // 지급일이 없으면 말일
  f.mart.run("UPDATE payroll SET gross_pay_krw = 0 WHERE month = '2026-11'");
  assert.deepEqual(f.refs('HRM-01'), ['2026-12|E2']);
});

test('HRM-02 같은 계좌 급여: 표기가 달라도 같은 계좌, 대표는 앞선 사번', () => {
  const f = setup();
  const acct = { bank_account: '110-222-333' };
  for (const [i, m] of ['2026-09', '2026-10', '2026-11'].entries()) {
    f.add('payroll', pay(m, 'E7', acct), pay(m, 'E1', { bank_account: null }), pay(m, 'E9', { bank_account: ' ' }));
    if (i > 0) f.add('payroll', pay(m, 'E5', { bank_account: '110 222 333' }), pay(m, 'E6', { bank_account: '110222333' }));
  }
  f.add('payroll', { entity_code: 'KR30', ...pay('2026-11', 'E1', acct) }, { entity_code: 'KR30', ...pay('2026-11', 'E2', { ...acct, gross_pay_krw: 0 }) });
  const r = f.run('HRM-02');
  assert.deepEqual(r.map((x) => [x.row.entity_code, x.row.ref_id, x.row.event_date, x.row.people, x.row.months, x.row.total_krw]), [['KR10', 'E5', '2026-10-25', 3, 2, 18_000_000]]);
  assert.equal(r[0].hit.facts.find((x) => x.label === '입금 계좌')?.value, '110 *** 333');
  // 다음 달부터 각자 계좌로 받으면 풀린다
  f.add('payroll', pay('2026-12', 'E5', { pay_date: '2026-12-20' }), pay('2026-12', 'E6', { pay_date: '2026-12-20' }), pay('2026-12', 'E7', acct));
  assert.deepEqual(f.refs('HRM-02'), []);
});

test('HRM-03 연장근로: 기준을 넘어야 걸린다', () => {
  const f = setup();
  f.add('payroll', pay('2026-11', 'E1', { overtime_hours: 52.5 }), pay('2026-11', 'E2', { overtime_hours: 52 }), pay('2026-11', 'E3', { overtime_hours: null }));
  assert.deepEqual(f.refs('HRM-03'), ['2026-11|E1']);
  assert.match(one(f, 'HRM-03', '2026-11|E1').summary, /52\.5시간 했습니다\. 기준 52시간보다 0\.5시간 많습니다/);
  assert.deepEqual(f.refs('HRM-03', { hours: 51 }), ['2026-11|E1', '2026-11|E2']);
});

test('HRM-04 월 퇴직률: 월초 재직 인원은 입사일과 퇴사일로 구한다', () => {
  const f = fixture();
  const e = (emp_id: string, hire_date: string | null, resign_date: string | null, status = '재직') => ({ emp_id, emp_name: emp_id, hire_date, resign_date, status });
  f.add('employees', e('A', '2020-01-01', null), e('B', null, null), e('C', '2026-11-01', null), // 1일 입사는 월초 재직
    e('D', '2026-11-02', null), // 월초에는 없던 사람
    e('E', '2020-01-01', '2026-11-01', '퇴직'), e('F', '2020-01-01', '2026-11-30', '퇴직'), e('G', '2020-01-01', '2026-10-31', '퇴직'), e('H', '2020-01-01', null, '퇴직')); // H는 퇴사일을 몰라 뺀다
  const r = f.run('HRM-04').find((x) => x.row.month === '2026-11');
  assert.deepEqual([r?.row.leavers, r?.row.headcount, r?.row.value], [2, 5, 40]);
  const v = monthly(f, 'HRM-04');
  assert.equal(v['2026-10'], 20); // 10월 초에는 C와 D가 없고 G가 있어 5명, 그 가운데 G가 퇴사
});

test('ITG-01 퇴직자 계정: 여유 일수가 지난 활성 계정', () => {
  const f = setup();
  const leave = (emp_id: string, ago: number) => ({ emp_id, emp_name: emp_id, status: '퇴직', resign_date: addDays(TODAY, -ago) });
  f.add('employees', leave('X1', 1), leave('X2', 2));
  const acc = (account_id: string, emp_id: string | null, o: Rec = {}) => ({ account_id, emp_id, system_name: 'ERP', privilege: '일반', status: '활성', created_date: '2020-01-01', last_login_date: '2026-10-01', ...o });
  f.add('user_accounts', acc('a1', 'E1'), acc('x1', 'X1'), acc('x2', 'X2'), acc('locked', 'X2', { status: '잠금' }), acc('none', null), acc('e2', 'E2', { last_login_date: '2026-10-19', system_name: '고객정보' }), { entity_code: 'KR30', ...acc('kr30', 'E2') });
  assert.deepEqual(f.refs('ITG-01'), ['e2', 'x2']);
  assert.equal(f.run('ITG-01')[1].row.event_date, TODAY);
  assert.match(one(f, 'ITG-01', 'e2').summary, /퇴사 뒤인 2026년 10월 19일에 로그인한 기록도 있습니다/);
  assert.doesNotMatch(one(f, 'ITG-01', 'x2').summary, /로그인한 기록/);
  assert.deepEqual(f.refs('ITG-01', { days: 0 }), ['e2', 'x1', 'x2']);
});

test('ITG-02 직무분리: 두 권한을 모두 가진 활성 계정, 쌍이 여럿이어도 한 건', () => {
  const f = setup();
  f.add('sod_rules', { rule_id: 'S1', role_a: '거래처등록', role_b: '지급실행', risk_desc: '거래처를 만들고 돈을 보낼 수 있습니다' }, { rule_id: 'S2', role_a: '발주작성', role_b: '발주승인', risk_desc: '혼자 발주를 끝낼 수 있습니다' });
  const acc = (account_id: string, status = '활성') => ({ account_id, emp_id: 'E1', system_name: 'ERP', status, created_date: '2020-01-01' });
  const role = (account_id: string, role_name: string, granted_date: string | null) => ({ account_id, role_name, granted_date });
  f.add('user_accounts', acc('both'), acc('half'), acc('locked', '잠금'), acc('nodate'));
  f.add('user_roles', role('both', '발주작성', '2026-01-01'), role('both', '발주승인', '2026-11-05'), role('both', '거래처등록', '2026-10-01'), role('both', '지급실행', '2026-10-20'),
    role('half', '거래처등록', '2026-01-01'), role('half', '발주승인', '2026-01-01'), role('locked', '거래처등록', '2026-01-01'), role('locked', '지급실행', '2026-01-01'), role('nodate', '거래처등록', null), role('nodate', '지급실행', null),
    { entity_code: 'KR30', ...role('half', '지급실행', '2026-01-01') }); // 다른 법인의 같은 계정 이름
  const r = f.run('ITG-02');
  assert.deepEqual(r.map((x) => [x.row.ref_id, x.row.event_date, x.row.pairs]), [['both', '2026-10-20', 2], ['nodate', '2020-01-01', 1]]);
  assert.equal(r[0].hit.title, '김지후 계정에 거래처등록과 지급실행');
  assert.equal(r[0].hit.facts[0].value, '거래처등록 + 지급실행, 발주작성 + 발주승인');
});

test('ITG-03 미사용 계정: 로그인 기록이 없으면 생성일부터 센다', () => {
  const f = setup();
  const acc = (account_id: string, last: number | null, o: Rec = {}) => ({ account_id, emp_id: 'E1', system_name: 'ERP', status: '활성', created_date: '2020-01-01', last_login_date: last == null ? null : addDays(TODAY, -last), ...o });
  f.add('user_accounts', acc('d90', 90), acc('d91', 91), acc('never', null), acc('new', null, { created_date: addDays(TODAY, -10) }), acc('locked', 300, { status: '잠금' }));
  assert.deepEqual(f.refs('ITG-03'), ['d91', 'never']);
  assert.equal(f.run('ITG-03')[0].row.event_date, TODAY);
  assert.match(one(f, 'ITG-03', 'never').summary, /한 번도 로그인하지 않았는데/);
  assert.deepEqual(f.refs('ITG-03', { days: 89 }), ['d90', 'd91', 'never']);
});

test('ITG-04 대량 다운로드: 1만 건 이상, 사번이 없으면 계정 주인', () => {
  const f = setup();
  f.add('user_accounts', { account_id: 'a2', emp_id: 'E2', system_name: '고객정보', status: '활성' });
  const log = (log_id: string, record_count: number | null, o: Rec = {}) => ({ log_id, account_id: 'a2', accessed_at: '2026-10-19 03:12:00', system_name: '고객정보', action: '다운로드', record_count, ...o });
  f.add('access_logs', log('eq', 10_000), log('under', 9_999), log('nul', null), log('login', 50_000, { action: '로그인' }), log('before', 48_210, { accessed_at: '2026-10-15 10:00:00', emp_id: 'E2' }));
  assert.deepEqual(f.refs('ITG-04'), ['before', 'eq']);
  assert.equal(one(f, 'ITG-04', 'eq').title, '박서윤, 고객정보 자료 10,000건 내려받음');
  assert.match(one(f, 'ITG-04', 'eq').summary, /2026년 10월 15일 퇴사한 뒤의 기록입니다/);
  assert.match(one(f, 'ITG-04', 'before').summary, /이 직원의 퇴사일은 2026년 10월 15일입니다/);
  assert.deepEqual(f.refs('ITG-04', { count: 9_999 }), ['before', 'eq', 'under']);
});

test('ITG-05 로그인 실패: 계정과 날짜별로 세고 첫 기록이 대표', () => {
  const f = setup();
  const fail = (account_id: string | null, day: string, n: number, o: Rec = {}) => { for (let i = 0; i < n; i += 1) f.add('access_logs', { log_id: `${account_id}-${day}-${String(99 - i)}`, account_id, accessed_at: `${day} 03:${String(i).padStart(2, '0')}:00`, action: '로그인실패', ip_address: `10.0.0.${i % 2}`, ...o }); };
  fail('a1', '2026-12-10', 10); fail('a1', '2026-12-11', 9); fail('a2', '2026-12-10', 9); fail(null, '2026-12-10', 20);
  fail('a3', '2026-12-10', 6); fail('a3', '2026-12-10', 6, { entity_code: 'KR30' });
  const r = f.run('ITG-05');
  assert.deepEqual(r.map((x) => [x.row.ref_id, x.row.event_date, x.row.n]), [['a1-2026-12-10-99', '2026-12-10', 10]]);
  assert.match(r[0].hit.summary, /03:00부터 03:09까지 로그인에 10번 실패했습니다\. 접속한 IP 주소는 2곳입니다/);
  assert.equal(f.refs('ITG-05', { count: 9 }).length, 3);
  // 원천에 날짜만 있으면 몇 시부터 몇 시까지인지 말하지 않는다
  for (let i = 0; i < 10; i += 1) f.add('access_logs', { log_id: `d${i}`, account_id: 'a4', accessed_at: '2026-12-12 00:00:00', action: '로그인실패' });
  assert.match(f.run('ITG-05').find((x) => x.row.account_id === 'a4')!.hit.summary, /2026년 12월 12일에 로그인에 10번 실패했습니다/);
});

test('ITG-06 특권 계정 비중: 그달 말까지 만든 활성 계정', () => {
  const f = setup();
  const acc = (account_id: string, privilege: string | null, created_date: string | null, status = '활성') => ({ account_id, privilege, created_date, status });
  f.add('user_accounts', acc('a', '일반', '2020-01-01'), acc('b', null, null), acc('c', '일반', '2020-01-01'), acc('d', '특권', '2026-11-30'), acc('e', '특권', '2026-12-01'), acc('f', '특권', '2020-01-01', '삭제'));
  const v = monthly(f, 'ITG-06');
  assert.equal(v['2026-11'], 25);
  assert.equal(v['2026-10'], 0);
  assert.equal(monthly(f, 'ITG-06', 'KR30')['2026-11'], undefined);
});

test('EHS-01 휴업재해와 중대재해만 걸린다', () => {
  const f = setup();
  const inc = (incident_id: string, severity: string | null, o: Rec = {}) => ({ incident_id, severity, occurred_at: '2026-12-10 14:20:00', site: '울산공장', cause: '끼임', lost_days: 12, reported_date: '2026-12-11', status: '조사중', ...o });
  f.add('safety_incidents', inc('lost', '휴업재해'), inc('major', '중대재해'), inc('minor', '경상'), inc('near', '아차사고'), inc('nul', null));
  assert.deepEqual(f.refs('EHS-01'), ['lost', 'major']);
  assert.equal(one(f, 'EHS-01', 'lost').title, '울산공장, 끼임 사고로 휴업재해');
  assert.match(one(f, 'EHS-01', 'lost').summary, /끼임 사고로 휴업재해가 났습니다\. 휴업일수는 12일입니다/);
});

test('EHS-02 점검 미이행: 여유 7일이 지난 다음 날부터', () => {
  const f = setup();
  const ins = (inspection_id: string, ago: number, o: Rec = {}) => ({ inspection_id, site: '세종현장', planned_date: addDays(TODAY, -ago), inspector_id: 'E1', ...o });
  f.add('safety_inspections', ins('d7', 7), ins('d8', 8), ins('old', 500), ins('late', 30, { done_date: addDays(TODAY, -1) }), ins('future', -5));
  assert.deepEqual(f.refs('EHS-02'), ['d8', 'old']);
  assert.equal(f.run('EHS-02')[0].row.event_date, TODAY);
  assert.equal(one(f, 'EHS-02', 'd8').title, '세종현장 안전 점검 8일째 미완료');
  assert.deepEqual(f.refs('EHS-02', { days: 6 }), ['d7', 'd8', 'old']);
});

test('EHS-03 연 재해율: 12개월 구간의 양 끝과 말일 재직 인원', () => {
  const f = fixture();
  for (let i = 0; i < 20; i += 1) f.add('employees', { emp_id: `E${i}`, emp_name: `직원${i}`, hire_date: '2020-01-01' });
  f.add('employees', { emp_id: 'OUT', emp_name: '퇴사', hire_date: '2020-01-01', resign_date: '2026-11-29', status: '퇴직' }, { entity_code: 'KR30', emp_id: 'E1', emp_name: '다른 법인', hire_date: '2020-01-01' });
  const inc = (incident_id: string, occurred_at: string, severity = '휴업재해') => ({ incident_id, occurred_at, severity, lost_days: 3 });
  f.add('safety_incidents', inc('before', '2025-11-30 23:59:00'), inc('first', '2025-12-01 00:00:00'), inc('last', '2026-11-30 23:59:00', '중대재해'), inc('after', '2026-12-01 00:00:00'), inc('minor', '2026-06-01 10:00:00', '경상'));
  const r = f.run('EHS-03').find((x) => x.row.entity_code === 'KR10' && x.row.month === '2026-11');
  assert.deepEqual([r?.row.incidents, r?.row.fatal, r?.row.headcount, r?.row.value], [2, 1, 20, 10]);
  assert.equal(monthly(f, 'EHS-03', 'KR30')['2026-11'], 0); // 사고가 없으면 0%
});

/** 모든 지표에 한 건 이상 걸리는 자료. blank면 이름처럼 비어도 되는 값을 모두 비운다 */
function everything(blank: boolean) {
  const f = setup();
  const v = (x: SqlValue): SqlValue => (blank ? null : x);
  const acct = { bank_account: '110-222-333' };
  f.add('payroll', pay('2026-11', 'E2', { ...acct, base_pay_krw: v(3_000_000), overtime_hours: 70, overtime_pay_krw: v(500_000), pay_date: v('2026-11-25') }), pay('2026-11', 'E404', acct));
  f.add('user_accounts', { account_id: 'a2', emp_id: 'E2', system_name: v('ERP'), privilege: v('특권'), status: '활성', created_date: '2020-01-01', last_login_date: v('2026-01-01') },
    { account_id: 'a0', emp_id: v('E1'), system_name: v('ERP'), status: '활성', created_date: '2020-01-01' });
  f.add('sod_rules', { rule_id: 'S1', role_a: '거래처등록', role_b: '지급실행', risk_desc: v('혼자서 돈을 보낼 수 있습니다') });
  for (const account_id of ['a0', 'a2']) f.add('user_roles', { account_id, role_name: '거래처등록', granted_date: v('2026-01-01') }, { account_id, role_name: '지급실행' });
  f.add('access_logs', { log_id: 'dl', account_id: v('a2'), accessed_at: '2026-12-01 03:00:00', action: '다운로드', record_count: 20_000 });
  for (let i = 0; i < 10; i += 1) f.add('access_logs', { log_id: `f${i}`, account_id: blank ? 'a0' : 'a2', accessed_at: `2026-12-02 03:0${i}:00`, action: '로그인실패', ip_address: v('10.0.0.1') });
  f.add('safety_incidents', { incident_id: 'i', occurred_at: '2026-11-10 10:00:00', severity: '중대재해', site: v('울산공장'), cause: v('추락'), lost_days: v(30), reported_date: v('2026-11-10'), status: v('조사중') });
  f.add('safety_inspections', { inspection_id: 'n', planned_date: '2026-11-01', site: v('울산공장'), inspector_id: v('E1') });
  if (blank) f.mart.run('UPDATE employees SET emp_name = NULL, position = NULL, dept_code = NULL');
  return f;
}
for (const blank of [false, true]) {
  test(`문장과 근거가 깨지지 않는다(${blank ? '이름과 값이 비어 있을 때' : '값이 모두 있을 때'})`, () => {
    const f = everything(blank);
    for (const id of IDS) {
      const got = f.run(id);
      assert.ok(got.length > 0, `${id}에 걸린 건이 없습니다`);
      for (const x of got) clean(id, x.hit);
    }
  });
}

test('급여 9천 건과 접속 기록 6천 건에서도 규칙 하나가 금방 끝난다', () => {
  const f = fixture();
  const ent = (e: number) => ['HQ01', 'KR10', 'KR30', 'VN11'][e % 4];
  for (let e = 0; e < 600; e += 1) {
    const base = { entity_code: ent(e), emp_id: `E${e}` };
    f.add('employees', { ...base, emp_name: `직원${e}`, hire_date: '2020-01-01', resign_date: e % 9 === 0 ? '2026-05-31' : null, status: e % 9 === 0 ? '퇴직' : '재직' });
    f.add('user_accounts', { ...base, account_id: `A${e}`, status: '활성', privilege: '일반', created_date: '2020-01-01', last_login_date: '2026-06-01' });
    f.add('payroll', ...Array.from({ length: 15 }, (_, i) => { const m = i < 3 ? `2025-${10 + i}` : `2026-${String(i - 2).padStart(2, '0')}`; return { ...pay(m, base.emp_id), entity_code: base.entity_code, bank_account: `110-${e >> 3}`, overtime_hours: (e * i) % 60 }; }));
  }
  f.add('access_logs', ...Array.from({ length: 6000 }, (_, i) => ({ entity_code: ent(i), log_id: `L${i}`, account_id: `A${i % 40}`, accessed_at: `${addDays('2026-06-01', i % 200)} 03:00:00`, action: i % 3 ? '로그인실패' : '다운로드', record_count: i * 3 })));
  for (const id of IDS) {
    f.run(id);
    const t0 = stopwatch();
    f.run(id);
    const ms = t0();
    assert.ok(ms < 500, `${id} ${Math.round(ms)}ms`);
  }
});

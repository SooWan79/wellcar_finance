// 처음 설치한 회사의 기본 자료: 나라별 공휴일과 직무분리 규칙. 회사가 올린 표가 늘 앞선다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testApp } from './helpers/app.ts';
import type { TestApp } from './helpers/app.ts';
import { HOLIDAY_COUNTRIES, HOLIDAY_YEARS, holidaysFirmTo, holidaysOf, holidaysTo } from '../src/core/calendar/holidays.ts';
import type { CatalogTable, EntityRow } from '../src/core/api/contract.ts';
import { nothingToRun } from '../src/core/services/detectors.ts';
import { BASE_SOD, seedBasics } from '../src/core/services/setup.ts';
import { can } from '../src/core/auth/permissions.ts';
import type { Role } from '../src/core/types.ts';
import { askable } from '../src/web/pages/ask/data.ts';
import { COUNTRIES, nextOf } from '../src/web/pages/entities/data.ts';

const NEW = { entity_code: 'JP21', entity_name: '누리벨전자 일본', short_name: '전자 일본', entity_type: 'OVERSEAS', parent_code: 'KR10', country: 'JP', currency: 'JPY', industry: 'MFG', erp_system: null, ownership_pct: 100, timezone: 'Asia/Tokyo', approval_limit_krw: 50_000_000, materiality_krw: 100_000_000 };
const days = (a: Pick<TestApp, 'mart'>, country: string, year = 2026): string[] => a.mart.all<{ d: string }>("SELECT holiday_date AS d FROM holidays WHERE country = :country AND substr(holiday_date, 1, 4) = :year ORDER BY 1", { country, year: `${year}` }).map((r) => r.d);
/** 자료 수집이 휴일 표를 넣는 방식 그대로 */
const upload = (a: Pick<TestApp, 'mart'>, rows: [string, string, string | null][]) => a.mart.insertMany('holidays', ['country', 'holiday_date', 'holiday_name'], rows, 'replace');

test('등록 화면에서 고를 수 있는 나라는 모두 네 해치 공휴일이 있다', () => {
  assert.deepEqual([...HOLIDAY_COUNTRIES].sort(), COUNTRIES.map((c) => c.code).sort());
  for (const c of HOLIDAY_COUNTRIES) for (let y = HOLIDAY_YEARS.from; y <= HOLIDAY_YEARS.to; y += 1) {
    const list = holidaysOf(c, y);
    assert.ok(list.length >= (y > holidaysFirmTo(c)! ? 1 : 5) && list.length <= 40, `${c} ${y} ${list.length}일`);
    assert.equal(new Set(list.map(([d]) => d)).size, list.length);
    for (const [d, name] of list) { assert.match(d, new RegExp(`^(${y}-\\d\\d-\\d\\d|${y - 1}-12-31)$`), c); assert.ok(name.trim(), `${c} ${d}`); }
    assert.ok(holidaysFirmTo(c)! >= 2026 && holidaysTo(c)! >= holidaysFirmTo(c)!, c);
  }
  assert.equal(holidaysFirmTo('ZZ'), null);
  assert.deepEqual(holidaysOf('ZZ', 2026), []);
});

test('한국의 바뀐 휴일: 노동절과 제헌절, 대체공휴일, 선거일', () => {
  const kr = (y: number) => new Map(holidaysOf('KR', y));
  assert.equal(kr(2025).get('2025-06-03'), '대통령 선거일');
  assert.ok(kr(2025).has('2025-01-27') && kr(2025).has('2025-10-08') && !kr(2025).has('2025-07-17'));
  for (const d of ['2026-02-16', '2026-02-17', '2026-02-18', '2026-03-02', '2026-05-01', '2026-05-25', '2026-06-03', '2026-07-17', '2026-08-17', '2026-10-05']) assert.ok(kr(2026).has(d), d);
  assert.ok(kr(2028).has('2028-04-12'));
});

test('법인을 등록하거나 나라를 바꾸면 그 나라의 휴일이 들어온다', async () => {
  const a = testApp();
  assert.deepEqual(days(a, 'JP'), []);
  const made = await a.call<EntityRow>('admin', 'POST', '/api/entities', NEW);
  assert.equal(made.status, 200, JSON.stringify(made.json));
  assert.deepEqual(days(a, 'JP'), holidaysOf('JP', 2026).map(([d]) => d).sort());
  assert.equal(made.json.holiday_year, 2028);
  assert.deepEqual(days(a, 'DE'), []);
  const moved = await a.call<EntityRow>('admin', 'PUT', '/api/entities/JP21', { country: 'DE', country_name: '독일' });
  assert.equal(moved.status, 200, JSON.stringify(moved.json));
  assert.ok(days(a, 'DE').includes('2026-10-03'));
  // 자료가 없는 나라는 없다고 말한다
  a.mart.run("UPDATE entities SET country = 'ZZ' WHERE entity_code = 'JP21'");
  seedBasics(a.ctx);
  const zz = (await a.call<EntityRow[]>('admin', 'GET', '/api/entities')).json.find((e) => e.entity_code === 'JP21')!;
  assert.equal(zz.holiday_year, null);
});

test('이미 있던 행은 건드리지 않고, 회사가 올린 휴일 표가 앞선다', () => {
  const a = testApp(); // 한국은 두 날, 베트남은 하루가 이미 있다
  a.mart.run("UPDATE holidays SET holiday_name = '우리 회사 휴일' WHERE holiday_date = '2026-10-09'");
  seedBasics(a.ctx);
  const name = (d: string) => a.mart.get<{ n: string }>("SELECT holiday_name AS n FROM holidays WHERE country = 'KR' AND holiday_date = :d", { d })?.n;
  assert.equal(name('2026-10-09'), '우리 회사 휴일');
  assert.ok(days(a, 'KR').includes('2026-05-01'));
  // 창립기념일 하루를 더해도 공휴일은 그대로다
  upload(a, [['KR', '2026-04-15', '창립기념일']]);
  assert.ok(days(a, 'KR').includes('2026-05-01') && days(a, 'KR').includes('2026-04-15'));
  // 한 해치를 올리면 그해는 회사 표만 남고 다른 해는 그대로다
  const own: [string, string, string][] = ['2026-01-01', '2026-02-16', '2026-02-17', '2026-02-18', '2026-03-02'].map((d) => ['KR', d, '회사 휴일']);
  upload(a, own);
  assert.deepEqual(days(a, 'KR'), ['2026-01-01', '2026-02-16', '2026-02-17', '2026-02-18', '2026-03-02', '2026-04-15', '2026-10-09', '2026-12-25']);
  assert.ok(days(a, 'KR', 2027).length > 10);
  // 서버를 다시 켜도 되살아나지 않는다
  const before = a.mart.all('SELECT * FROM holidays ORDER BY 1, 2');
  seedBasics(a.ctx);
  assert.deepEqual(a.mart.all('SELECT * FROM holidays ORDER BY 1, 2'), before);
});

test('직무분리 기본 조합은 처음 한 번만 넣고, 회사 규칙이 있으면 넣지 않는다', () => {
  const a = testApp();
  const ids = (x: TestApp) => x.mart.all<{ id: string }>('SELECT rule_id AS id FROM sod_rules ORDER BY 1').map((r) => r.id);
  seedBasics(a.ctx);
  assert.deepEqual(ids(a), BASE_SOD.map((r) => r[0]));
  a.mart.run('DELETE FROM sod_rules');
  seedBasics(a.ctx);
  assert.deepEqual(ids(a), []);
  const b = testApp();
  b.add('sod_rules', { rule_id: 'OWN', role_a: 'AP_ENTRY', role_b: 'AP_PAY', risk_desc: '우리 회사 규칙' });
  seedBasics(b.ctx);
  assert.deepEqual(ids(b), ['OWN']);
});

test('기본 자료만으로 평일 공휴일의 카드 사용과 한 사람이 가진 두 권한을 찾는다', () => {
  const a = testApp();
  a.add('card_transactions', { txn_id: 'T1', used_at: '2026-10-05 12:00:00', card_id: 'C1', emp_id: 'E1', merchant_name: '가온식당', amount_krw: 100_000 });
  a.add('user_accounts', { account_id: 'U1', emp_id: 'E1', system_name: 'ERP', status: '활성' });
  a.add('user_roles', { account_id: 'U1', role_name: '송장입력' }, { account_id: 'U1', role_name: '지급실행' });
  assert.deepEqual([a.refs('CRD-01'), a.refs('ITG-02').length], [[], 0]);
  seedBasics(a.ctx);
  assert.deepEqual([a.refs('CRD-01'), a.refs('ITG-02').length], [['T1'], 1]);
});

test('받은 자료가 없는 회사의 질문하기 제목에는 자료가 몇 건이라고 적지 않는다', async () => {
  const a = testApp();
  seedBasics(a.ctx);
  const tables = async () => (await a.call<CatalogTable[]>('admin', 'GET', '/api/catalog')).json;
  const basics = await tables();
  const rows = basics.reduce((n, t) => n + t.rows, 0);
  // 직무분리 규칙은 처음 설치할 때부터 들어 있다
  assert.ok(rows >= BASE_SOD.length);
  assert.equal(askable(basics), null);
  a.add('payments', { payment_id: 'P1', paid_at: '2026-12-01 10:00:00', amount_krw: 1000 });
  assert.equal(askable(await tables()), rows + 1);
});

test('준비 중인 법인은 빠진 것부터 다음 할 일로 가리키고, 그 일을 할 수 없는 사람은 남은 준비를 보는 화면으로 보낸다', async () => {
  const a = testApp();
  assert.equal((await a.call('admin', 'POST', '/api/entities', NEW)).status, 200);
  const next = async (role: Role = 'admin') => {
    const e = (await a.call<EntityRow[]>('admin', 'GET', '/api/entities?scope=ALL')).json.find((x) => x.entity_code === 'JP21')!;
    const n = nextOf(e, (x) => can(role, x));
    return [n.step, n.label, n.href, n.text];
  };
  const rest = ['남은 준비 보기', '#entities-JP21'];
  assert.deepEqual(await next(), ['pool', '리스크 Pool 정하기', '#pool-JP21?add=recommend', '리스크 Pool을 정하고 자료를 연결한 뒤 운영을 시작하면 점검합니다.']);
  assert.deepEqual((await next('entity')).slice(0, 2), ['pool', '리스크 Pool 정하기']);

  assert.equal((await a.call('admin', 'POST', '/api/pool/JP21/add', { riskIds: ['R-P2P-01'] })).status, 200);
  const data = '점검할 리스크는 담았습니다. 자료를 연결한 뒤 운영을 시작하면 점검합니다.';
  assert.deepEqual(await next(), ['data', '데이터 연결하기', '#connect?new=1&entity=JP21', data]);
  assert.deepEqual(await next('risk'), ['data', ...rest, data], '연결은 시스템 관리자가 만든다');
  // 연결은 만들었지만 받은 자료가 없으면 새로 만들지 않고 그 연결로 보낸다
  a.sys.run("INSERT INTO connectors (id, entity_code, name, kind, config) VALUES ('C1', 'JP21', 'ERP', 'postgres', '{}')");
  assert.deepEqual((await next()).slice(0, 3), ['data', '데이터 연결하기', '#connect?entity=JP21']);

  a.add('payments', { entity_code: 'JP21', payment_id: 'P1', paid_at: '2026-12-01 10:00:00', amount_krw: 1000 });
  assert.deepEqual(await next('risk'), ['start', '운영 시작하기', '#entities-JP21', '리스크를 담고 자료도 받았습니다. 운영을 시작하면 점검합니다.']);
  assert.deepEqual((await next('auditor')).slice(0, 3), ['start', ...rest]);

  // 담은 것을 모두 제외하면 다시 Pool부터다
  assert.equal((await a.call('admin', 'PUT', '/api/pool/JP21/R-P2P-01', { status: '제외', note: '지급은 본사가 대신합니다.' })).status, 200);
  assert.deepEqual([(await next())[0], (await next())[3]], ['pool', '자료는 들어왔습니다. 리스크 Pool을 정한 뒤 운영을 시작하면 점검합니다.']);
});

test('운영 중인 법인이 없으면 점검했다고 하지 않고 까닭과 할 일을 말한다', async () => {
  const a = testApp();
  assert.equal(nothingToRun(a.ctx, { trigger: '예약' }), null);
  a.mart.run("UPDATE entities SET status = '준비'");
  assert.deepEqual([nothingToRun(a.ctx, { trigger: '예약' })?.indicators, nothingToRun(a.ctx, { trigger: '데이터 수집', codes: ['KR10'] })?.detectors], [0, 0]);
  const one = await a.call('admin', 'POST', '/api/runs', { codes: ['KR10'] });
  assert.equal(one.status, 400);
  assert.equal(one.json.error.message, "점검할 법인이 없습니다. 전자는 아직 준비 중입니다. 법인 관리에서 법인을 골라 '운영 시작'을 눌러 주세요.");
  assert.match((await a.call('admin', 'POST', '/api/runs', {})).json.error.message, /홀딩스 등 4곳은 아직 준비 중입니다/);
  a.mart.run("UPDATE entities SET status = '운영' WHERE entity_code = 'VN11'");
  assert.equal(nothingToRun(a.ctx, { trigger: '예약' }), null);
  assert.ok(nothingToRun(a.ctx, { trigger: '데이터 수집', codes: ['KR10'] }));
});

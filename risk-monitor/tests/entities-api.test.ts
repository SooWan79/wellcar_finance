// 법인 관리 API: 현황 숫자, 등록과 수정, 상위 법인 이동, 삭제
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testApp } from './helpers/app.ts';
import type { TestApp } from './helpers/app.ts';
import { demoApp } from './helpers/demo.ts';
import type { EntityRow, Session } from '../src/core/api/contract.ts';
import { TABLES } from '../src/core/dict/tables.ts';
import { COUNTRIES } from '../src/web/pages/entities/data.ts';

const NEW = { entity_code: 'TH15', entity_name: '누리벨전자 태국', short_name: '전자 태국', entity_type: 'OVERSEAS', parent_code: 'KR10', country: 'TH', currency: 'THB', industry: 'MFG', erp_system: 'SAP Business One', ownership_pct: 75.5, timezone: 'Asia/Bangkok', approval_limit_krw: 50_000_000, materiality_krw: 100_000_000 };
const codes = async (a: Pick<TestApp, 'call'>, user: string): Promise<string[]> => (await a.call<Session>(user, 'GET', '/api/session')).json.entities.map((e) => e.entity_code);
const user = (a: TestApp, id: string, role: string, scope: string[]) => a.sys.run("INSERT INTO users (id, login, name, role, scope, active, created_at) VALUES (:id, :id, :id, :role, :scope, 1, '2026-01-01')", { id, role, scope: JSON.stringify(scope) });
const lastAudit = (a: Pick<TestApp, 'sys'>) => a.sys.get<{ action: string; target: string; detail: string }>('SELECT action, target, detail FROM audit_log ORDER BY id DESC LIMIT 1')!;

test('현황의 숫자는 따로 센 값과 같고, 자료가 바뀌면 따라 바뀐다', async () => {
  const a = await demoApp();
  const rows = (await a.call<EntityRow[]>('admin', 'GET', '/api/entities')).json;
  assert.equal(rows.length, 13);
  const tables = TABLES.filter((t) => t.group !== 'RESULT' && t.name !== 'entities' && t.columns.some((c) => c.name === 'entity_code')).map((t) => t.name);
  const one = (db: typeof a.mart, sql: string, e: string) => Number(db.get<{ n: number }>(sql, { e })?.n ?? 0);
  const check = (list: EntityRow[]) => {
    for (const r of list) {
      const e = r.entity_code;
      const own = tables.map((t) => one(a.mart, `SELECT count(*) AS n FROM ${t} WHERE entity_code = :e`, e));
      assert.deepEqual([r.rows, r.tables], [own.reduce((x, y) => x + y, 0), own.filter(Boolean).length], e);
      assert.equal(r.open, one(a.mart, "SELECT count(*) AS n FROM risk_alerts WHERE entity_code = :e AND status != '종결'", e), e);
      assert.equal(r.risks, one(a.sys, "SELECT count(*) AS n FROM pool_items WHERE entity_code = :e AND status = '적용'", e), e);
      assert.equal(r.connectors, one(a.sys, 'SELECT count(*) AS n FROM connectors WHERE entity_code = :e', e), e);
      assert.equal(r.score, one(a.mart, "SELECT score AS n FROM risk_scores WHERE entity_code = :e AND process = 'ALL' AND score_date = '2026-12-24'", e), e);
      assert.equal(r.last_sync_at, a.sys.get<{ n: string | null }>('SELECT max(last_sync_at) AS n FROM connectors WHERE entity_code = :e', { e })!.n);
    }
  };
  check(rows);
  assert.ok(rows.find((r) => r.entity_code === 'KR10')!.rows > 1000);
  const india = rows.find((r) => r.entity_code === 'IN14')!;
  assert.deepEqual([india.rows, india.tables, india.score, india.level, india.open], [0, 0, 0, 0, 0]);

  // 나무 순서, 깊이, 경로
  for (const r of rows) {
    const up = rows.find((x) => x.entity_code === r.parent_code);
    assert.equal(r.depth, up ? up.depth + 1 : 0);
    assert.deepEqual(r.path, up ? [...up.path, r.entity_code] : [r.entity_code]);
    if (up) assert.ok(up.children.includes(r.entity_code));
  }

  a.mart.run("INSERT INTO departments (entity_code, dept_code, dept_name) VALUES ('IN14', 'D1', '관리')");
  a.mart.run("DELETE FROM payments WHERE entity_code = 'KR60'");
  a.sys.run("INSERT INTO sync_runs (id, connector_id, started_at, finished_at, status) VALUES ('S-x', 'c', '2026-12-24 10:00:00', '2026-12-24 10:30:00', '완료')");
  const next = (await a.call<EntityRow[]>('admin', 'GET', '/api/entities')).json;
  check(next);
  assert.equal(next.find((r) => r.entity_code === 'IN14')!.rows, 1);

  const scoped = (await a.call<EntityRow[]>('admin', 'GET', '/api/entities?scope=KR10')).json.map((r) => r.entity_code);
  assert.deepEqual(scoped, ['KR10', 'CN12', 'IN14', 'US13', 'VN11']);
  assert.deepEqual((await a.call<EntityRow[]>('vn11', 'GET', '/api/entities')).json.map((r) => r.entity_code), ['VN11']);
  const [hidden, none] = [await a.call('vn11', 'GET', '/api/entities?scope=KR30'), await a.call('vn11', 'GET', '/api/entities?scope=ZZ99')];
  assert.deepEqual([hidden.status, hidden.json], [none.status, none.json]);
  a.close();
});

test('알림을 모두 닫으면 위험도는 0이고, 연결이 여럿이면 나쁜 상태를 보인다', async () => {
  const a = testApp();
  a.mart.insertMany('risk_scores', ['entity_code', 'process', 'score_date', 'score', 'level', 'open_count'], [['KR10', 'ALL', '2026-12-17', 80, 3, 4], ['KR10', 'ALL', '2026-12-24', 50, 2, 1], ['KR30', 'ALL', '2026-12-17', 90, 3, 9]]);
  a.mart.run("INSERT INTO risk_alerts (alert_id, entity_code, status, dedupe_key) VALUES ('A-1', 'KR10', '신규', 'a'), ('A-2', 'KR30', '종결', 'b')");
  for (const [id, s, at] of [['1', '정상', '2026-12-24 05:00:00'], ['2', '오류', null]] as const) a.sys.run("INSERT INTO connectors (id, entity_code, name, kind, config, status, last_sync_at) VALUES (:id, 'KR10', 'x', 'file', '{}', :s, :at)", { id, s, at });
  const rows = (await a.call<EntityRow[]>('audit', 'GET', '/api/entities')).json;
  const get = (c: string) => rows.find((r) => r.entity_code === c)!;
  assert.deepEqual([get('KR10').score, get('KR10').level, get('KR10').connector_status, get('KR10').last_sync_at], [50, 2, '오류', '2026-12-24 05:00:00']);
  assert.deepEqual([get('KR30').score, get('KR30').level, get('KR30').open, get('KR30').connector_status], [0, 0, 0, null]);
});

test('법인을 등록하면 상위 법인을 맡은 사람에게 바로 보인다', async () => {
  const a = testApp();
  const made = await a.call<EntityRow>('risk', 'POST', '/api/entities', NEW);
  assert.equal(made.status, 200, JSON.stringify(made.json));
  assert.deepEqual([made.json.country_name, made.json.status, made.json.depth, made.json.path, made.json.rows], ['태국', '준비', 2, ['HQ01', 'KR10', 'TH15'], 0]);
  assert.deepEqual(await codes(a, 'kr10'), ['KR10', 'TH15', 'VN11']);
  assert.deepEqual(await codes(a, 'vn11'), ['VN11']);
  assert.deepEqual([lastAudit(a).action, lastAudit(a).target, JSON.parse(lastAudit(a).detail).법인], ['법인 등록', '누리벨전자 태국', 'TH15']);
  assert.equal((await a.call('risk', 'POST', '/api/entities', NEW)).status, 409);
  for (const u of ['kr10', 'vn11', 'audit']) assert.equal((await a.call(u, 'POST', '/api/entities', { ...NEW, entity_code: 'TH16' })).status, 403);
});

test('잘못된 값은 무엇을 고쳐야 하는지 알려 준다', async () => {
  const a = testApp();
  const bad: [object, RegExp][] = [
    [{ entity_code: 'th15' }, /영문 대문자와 숫자/], [{ entity_code: 'T' }, /2자에서 10자/], [{ entity_code: 'ABCDEFGHIJK' }, /2자에서 10자/], [{ entity_code: 'ALL' }, /전체를 뜻하는/], [{ entity_code: "K'1" }, /영문 대문자와 숫자/],
    [{ entity_name: '  ' }, /법인명을 적어/], [{ entity_name: '가\n나' }, /줄바꿈 없이/], [{ entity_name: '가'.repeat(61) }, /60자/], [{ entity_type: 'BRANCH' }, /유형을 목록에서/], [{ entity_type: 'HQ' }, /최상위 회사 하나만/],
    [{ parent_code: null }, /상위 법인을 골라/], [{ parent_code: 'ZZ99' }, /상위 법인을 찾을 수 없습니다/], [{ parent_code: 'TH15' }, /상위 법인을 찾을 수 없습니다/],
    [{ country: 'THA' }, /두 글자/], [{ country: 'KR' }, /해외법인은/], [{ entity_type: 'DOMESTIC' }, /국내 계열사는/], [{ country: 'ZQ' }, /국가 이름을/], [{ currency: 'baht' }, /세 글자/], [{ currency: 'ABC' }, /'ABC'는 지금 쓰이는 통화가 아닙니다/], [{ currency: 'DEM' }, /'DEM'은 지금 쓰이는/],
    [{ industry: 'SPACE' }, /업종을 목록에서/], [{ ownership_pct: 100.1 }, /0에서 100/], [{ ownership_pct: -1 }, /0에서 100/], [{ ownership_pct: '50' }, /ownership_pct/],
    [{ timezone: 'Asia/Atlantis' }, /지역 이름/], [{ timezone: '+07:00' }, /지역 이름/], [{ approval_limit_krw: 0 }, /전결 한도는 1원/], [{ materiality_krw: 1.5 }, /중요성 금액은 1원/], [{ status: '중지' }, /운영 상태를 목록에서/],
  ];
  for (const [x, re] of bad) {
    const r = await a.call('admin', 'POST', '/api/entities', { ...NEW, ...x });
    assert.equal(r.status, 400, `${JSON.stringify(x)} ${JSON.stringify(r.json)}`);
    assert.match(r.json.error.message, re, JSON.stringify(x));
  }
  assert.equal((await a.call('admin', 'POST', '/api/entities', '글자')).status, 400);
  assert.equal(a.mart.get<{ n: number }>('SELECT count(*) AS n FROM entities')!.n, 4);
});

test('등록 화면이 나라에 맞춰 채우는 통화는 모두 받고, 고칠 때도 없는 통화는 막는다', async () => {
  const a = testApp();
  for (const [i, c] of COUNTRIES.filter((x) => x.code !== 'KR').entries()) {
    const r = await a.call('admin', 'POST', '/api/entities', { ...NEW, entity_code: `Z${i}0`, entity_name: `시험 ${c.name}`, short_name: c.name, country: c.code, currency: c.currency, timezone: c.zones[0] });
    assert.deepEqual([r.status, r.json.currency], [200, c.currency], c.name);
  }
  const bad = await a.call('admin', 'PUT', '/api/entities/VN11', { currency: 'VNX' });
  assert.equal(bad.status, 400);
  assert.equal(a.mart.get<{ c: string }>("SELECT currency AS c FROM entities WHERE entity_code = 'VN11'")!.c, 'VND');
  // 통화 목록을 주지 않는 환경에서는 모양만 본다
  const real = Intl.supportedValuesOf;
  try {
    Object.assign(Intl, { supportedValuesOf: undefined });
    assert.equal((await a.call('admin', 'PUT', '/api/entities/VN11', { currency: 'VNX' })).status, 200);
    assert.match((await a.call('admin', 'PUT', '/api/entities/VN11', { currency: 'VN' })).json.error.message, /세 글자/);
  } finally { Object.assign(Intl, { supportedValuesOf: real }); }
});

test('자료가 비어 있으면 최상위 회사부터 등록한다', async () => {
  const a = testApp();
  a.mart.run('DELETE FROM entities');
  assert.deepEqual((await a.call('admin', 'GET', '/api/entities')).json, []);
  assert.match((await a.call('admin', 'POST', '/api/entities', NEW)).json.error.message, /최상위 회사를 등록/);
  const top = { ...NEW, entity_code: 'HD', entity_name: '지주', entity_type: 'HQ', parent_code: null, country: 'KR', industry: 'HOLD', currency: 'KRW', timezone: 'Asia/Seoul' };
  user(a, 'part', 'risk', ['KR10']);
  assert.equal((await a.call('part', 'POST', '/api/entities', top)).status, 403);
  assert.equal((await a.call('admin', 'POST', '/api/entities', top)).status, 200);
  assert.match((await a.call('admin', 'POST', '/api/entities', { ...top, entity_code: 'HD2' })).json.error.message, /최상위 회사는 하나만/);
});

test('상위 법인을 옮기면 볼 수 있는 사람이 바뀌고, 누가 바뀌었는지 알려 준다', async () => {
  const a = testApp();
  user(a, 'kr30', 'entity', ['KR30']);
  user(a, 'gone', 'entity', ['KR30']);
  a.sys.run("UPDATE users SET active = 0 WHERE id = 'gone'");
  a.mart.run("INSERT INTO risk_alerts (alert_id, entity_code, status, dedupe_key) VALUES ('A-1', 'VN11', '신규', 'a'), ('A-2', 'KR10', '신규', 'b')");
  for (const u of ['kr10', 'vn11', 'risk']) for (const id of ['A-1', 'A-2']) a.sys.run('INSERT INTO notifications (user_id, at, kind, title, link) VALUES (:u, :at, :k, :t, :l)', { u, at: '2026-12-24 08:00:00', k: '알림', t: id, l: `#alert-${id}` });

  const r = await a.call<EntityRow>('admin', 'PUT', '/api/entities/VN11', { parent_code: 'KR30', ownership_pct: 80 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.access, { gained: [{ id: 'kr30', name: 'kr30' }], lost: [{ id: 'kr10', name: '전자 담당' }] });
  assert.deepEqual(r.json.path, ['HQ01', 'KR30', 'VN11']);
  assert.deepEqual([await codes(a, 'kr10'), await codes(a, 'kr30'), await codes(a, 'vn11'), (await codes(a, 'risk')).length], [['KR10'], ['KR30', 'VN11'], ['VN11'], 4]);
  const d = JSON.parse(lastAudit(a).detail);
  assert.deepEqual([d.법인, d['상위 법인'], d.지분율, d['새로 보게 된 사람'], d['더는 보지 못하는 사람']], ['VN11', '전자에서 건설로', '100%에서 80%로', ['kr30'], ['전자 담당']]);
  // 이제 볼 수 없는 법인의 소식은 알림함에서도 사라진다
  const left = async (u: string) => (await a.call(u, 'GET', '/api/notifications')).json.map((n: { title: string }) => n.title).sort();
  assert.deepEqual([await left('kr10'), await left('vn11'), await left('risk')], [['A-2'], ['A-1', 'A-2'], ['A-1', 'A-2']]);

  // 옮기지 않은 수정에는 access가 없고, 바뀐 것이 없으면 기록도 남지 않는다
  const n = a.sys.get<{ n: number }>('SELECT count(*) AS n FROM audit_log')!.n;
  const same = await a.call<EntityRow>('admin', 'PUT', '/api/entities/VN11', { parent_code: 'KR30', short_name: '전자 베트남' });
  assert.deepEqual([same.status, 'access' in same.json, a.sys.get<{ n: number }>('SELECT count(*) AS n FROM audit_log')!.n], [200, false, n]);
});

test('고리를 만들거나 최상위 회사를 옮길 수 없다', async () => {
  const a = testApp();
  await a.call('admin', 'POST', '/api/entities', { ...NEW, parent_code: 'VN11' });
  const put = async (code: string, b: object) => { const r = await a.call('admin', 'PUT', `/api/entities/${code}`, b); assert.equal(r.status, 400, JSON.stringify(r.json)); return r.json.error.message as string; };
  assert.match(await put('KR10', { parent_code: 'KR10' }), /자기 자신/);
  assert.match(await put('KR10', { parent_code: 'VN11' }), /하위 법인을 상위로/);
  assert.match(await put('KR10', { parent_code: 'TH15' }), /하위 법인을 상위로/);
  assert.match(await put('HQ01', { parent_code: 'KR10' }), /옮길 수 없습니다/);
  assert.match(await put('HQ01', { entity_type: 'DOMESTIC' }), /본사\(지주\)여야/);
  assert.match(await put('KR10', { parent_code: null }), /하나만/);
  assert.match(await put('KR10', { parent_code: '' }), /하나만/);
  assert.match(await put('KR10', { entity_type: 'HQ' }), /하나만/);
  assert.match(await put('KR10', { entity_code: 'KR11' }), /바꿀 수 없습니다/);
  assert.match(await put('KR10', { entity_name: null }), /법인명을 적어/);
  // 손자를 먼저 옮기면 순서를 뒤집을 수 있다. 두 요청이 겹쳐도 고리는 생기지 않는다
  const both = await Promise.all([a.call('admin', 'PUT', '/api/entities/KR10', { parent_code: 'KR30' }), a.call('admin', 'PUT', '/api/entities/KR30', { parent_code: 'KR10' })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
  const rows = (await a.call<EntityRow[]>('admin', 'GET', '/api/entities')).json;
  assert.equal(rows.length, 5);
  assert.ok(rows.every((r) => r.path[0] === 'HQ01' && r.path.length === r.depth + 1));
  assert.equal((await a.call('admin', 'PUT', '/api/entities/HQ01', { entity_name: '누리벨지주', parent_code: null })).json.entity_name, '누리벨지주');
});

test('담당 범위 밖의 법인은 없는 법인과 똑같이 답한다', async () => {
  const a = testApp();
  user(a, 'part', 'risk', ['KR10']);
  for (const [m, b] of [['PUT', { ownership_pct: 1 }], ['DELETE', undefined]] as const) {
    const [x, y] = [await a.call('part', m, '/api/entities/KR30', b), await a.call('part', m, '/api/entities/ZZ99', b)];
    assert.deepEqual([x.status, x.json], [404, y.json]);
    assert.equal((await a.call('kr10', m, '/api/entities/VN11', b)).status, 403);
    assert.equal((await a.call(null, m, '/api/entities/VN11', b)).status, 401);
  }
  const [hidden, none] = [await a.call('part', 'PUT', '/api/entities/VN11', { parent_code: 'KR30' }), await a.call('part', 'PUT', '/api/entities/VN11', { parent_code: 'ZZ99' })];
  assert.deepEqual([hidden.status, hidden.json], [400, none.json]);
  assert.equal((await a.call('part', 'POST', '/api/entities', { ...NEW, parent_code: 'KR30' })).status, 400);
  // 자기가 맡은 최상위 법인은 상위 법인을 볼 수 없어도 다른 값을 고칠 수 있다
  assert.equal((await a.call('part', 'PUT', '/api/entities/KR10', { parent_code: 'HQ01', ownership_pct: 90 })).json.ownership_pct, 90);
  assert.equal(a.mart.get<{ v: number }>("SELECT ownership_pct AS v FROM entities WHERE entity_code = 'KR30'")!.v, 100);
});

test('남은 자료가 있으면 지우지 못하고 무엇이 남았는지 알려 준다', async () => {
  const a = testApp();
  const del = (code: string) => a.call('admin', 'DELETE', `/api/entities/${code}`);
  assert.match((await del('HQ01')).json.error.message, /최상위 회사는 지울 수 없습니다/);
  assert.match((await del('KR10')).json.error.message, /하위 법인 1곳이 남아/);
  a.add('departments', { entity_code: 'VN11', dept_code: 'A', dept_name: '가' }, { entity_code: 'VN11', dept_code: 'B', dept_name: '나' });
  a.mart.run("INSERT INTO risk_alerts (alert_id, entity_code, status, dedupe_key) VALUES ('A-1', 'VN11', '종결', 'a')");
  a.sys.exec("INSERT INTO connectors (id, entity_code, name, kind, config) VALUES ('c', 'VN11', 'x', 'file', '{}'); INSERT INTO pool_items (entity_code, risk_id, status) VALUES ('VN11', 'R-1', '제외'); INSERT INTO docs (id, entity_code) VALUES ('d', 'VN11'); INSERT INTO indicator_config (indicator_id, entity_code, enabled) VALUES ('P2P-01', 'VN11', 0), ('P2P-01', 'KR10', 0);");
  const r = await del('VN11');
  assert.equal(r.status, 409);
  assert.match(r.json.error.message, /표 1개에 든 자료 2건, 알림 1건, 데이터 연결 1개, 리스크 Pool 항목 1개, 증빙 1건이 남아 있습니다/);
  a.mart.exec("DELETE FROM departments; DELETE FROM risk_alerts;");
  a.sys.exec('DELETE FROM connectors; DELETE FROM pool_items; DELETE FROM docs;');
  assert.equal((await del('VN11')).status, 200);
  assert.equal((await del('VN11')).status, 404);
  assert.deepEqual(a.sys.all<{ e: string }>('SELECT entity_code AS e FROM indicator_config').map((x) => x.e), ['KR10']);
  // 담당자는 볼 것이 없어질 뿐 화면은 열린다. 같은 코드를 다시 등록해도 저절로 보이지 않는다
  assert.deepEqual(await codes(a, 'vn11'), []);
  assert.deepEqual((await a.call('vn11', 'GET', '/api/entities')).json, []);
  assert.equal((await a.call('admin', 'POST', '/api/entities', { ...NEW, entity_code: 'VN11' })).status, 200);
  assert.deepEqual(await codes(a, 'vn11'), []);
  assert.deepEqual(await codes(a, 'kr10'), ['KR10', 'VN11']);
});

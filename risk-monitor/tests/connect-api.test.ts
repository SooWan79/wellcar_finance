// 데이터 연결 API: 권한, 비밀번호 보호, 파일 수집, 예약
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testApp } from './helpers/app.ts';
import type { TestApp } from './helpers/app.ts';
import { writeXlsx } from '../src/core/connect/xlsx-write.ts';
import { ApiError } from '../src/core/context.ts';
import { nextRun, runDueSyncs } from '../src/core/services/connectors.ts';
import { getSetting } from '../src/core/sys/schema.ts';
import type { ConnectorDrivers, SourceConnection } from '../src/core/connect/types.ts';

const SECRET = 'pa"ss w0rd-비밀';
const PG = { host: 'db.example.com', port: 5432, database: 'erp', user: 'reader', tls: '끔' };

/** 접속 때 받은 비밀번호를 적어 두는 가짜 드라이버 */
function fake(): { drivers: ConnectorDrivers; seen: (string | null)[]; fail: { on: boolean }; closed: { n: number } } {
  const seen: (string | null)[] = [];
  const fail = { on: false };
  const closed = { n: 0 };
  const rows = [{ 코드: 'V1', 이름: '한빛정밀', 계좌: '123-456-789012' }];
  const source: SourceConnection = {
    ping: async () => ({ version: '가짜 1.0' }), tables: async () => [{ name: '거래처', kind: 'table' }], count: async () => 1, close: async () => { closed.n += 1; },
    columns: async () => ['코드', '이름', '계좌'].map((name) => ({ name, type: 'text', sample: [rows[0][name as '코드']] })), async* read() { yield rows; },
  };
  return { seen, fail, closed, drivers: { available: () => ['postgres'], open: async (_k, _c, secret) => { seen.push(secret); if (fail.on) throw new ApiError(400, '서버에서 접속을 받지 않습니다.'); return source; } } };
}
const MAP = [{ target: 'vendors', source: '거래처', mode: 'replace', enabled: true, columns: { vendor_id: { from: ['코드'] }, vendor_name: { from: ['이름'] }, bank_account: { from: ['계좌'] } } }];

/** 응답과 작업 기록, 알림 어디에도 비밀번호가 없어야 한다 */
function noSecret(a: TestApp, ...bodies: unknown[]): void {
  const all = JSON.stringify([bodies, a.sys.all('SELECT * FROM audit_log'), a.sys.all('SELECT * FROM notifications'), a.sys.all('SELECT * FROM sync_runs'), a.sys.all('SELECT id, name, config, message, status FROM connectors')]);
  for (const s of [SECRET, JSON.stringify(SECRET).slice(1, -1), 'w0rd', 'sealed:']) assert.ok(!all.includes(s), `비밀번호가 새어 나왔습니다: ${s}`);
}

test('비밀번호는 암호화해 두고 어디에도 내보내지 않는다', async () => {
  const d = fake();
  const a = testApp({ drivers: d.drivers });
  const made = await a.call('admin', 'POST', '/api/connectors', { entity_code: 'KR10', name: 'ERP', kind: 'postgres', config: { ...PG, secret: SECRET, password: SECRET }, secret: SECRET, schedule: '매일 05:00' });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  const id = made.json.id;
  assert.equal(made.json.has_secret, true);
  assert.deepEqual([made.json.short_name, made.json.kind_label, made.json.status, made.json.config], ['전자', 'PostgreSQL', '미확인', PG]);
  assert.ok(a.sys.get<{ secret: string }>('SELECT secret FROM connectors')!.secret.startsWith('sealed:'));
  const same = { entity_code: 'KR10', name: 'ERP 2', kind: 'postgres', config: PG, schedule: null };
  const kept = await a.call('admin', 'PUT', `/api/connectors/${id}`, same);
  assert.deepEqual([kept.status, kept.json.name, kept.json.has_secret, kept.json.schedule], [200, 'ERP 2', true, null]);
  const tested = await a.call('admin', 'POST', '/api/connectors/test', { id, kind: 'postgres', config: PG });
  assert.equal(tested.json.ok, true);
  assert.deepEqual(d.seen, [SECRET]);
  // 접속은 되지만 아직 받은 자료가 없으니 정상이라고 하지 않는다
  assert.equal((await a.call('admin', 'GET', `/api/connectors/${id}`)).json.connector.status, '미확인');

  // 접속하는 곳이나 사용자, 암호화 방법을 바꾸면서 비밀번호를 비워 두면 저장된 것을 쓰지 않는다
  for (const change of [{ host: 'evil.example.com' }, { port: 9999 }, { user: 'other' }, { tls: '켬(인증서 확인 안 함)' }]) {
    const put = await a.call('admin', 'PUT', `/api/connectors/${id}`, { ...same, config: { ...PG, ...change } });
    assert.equal(put.status, 400);
    assert.match(put.json.error.message, /비밀번호를 다시 입력/);
    const t = await a.call('admin', 'POST', '/api/connectors/test', { id, kind: 'postgres', config: { ...PG, ...change } });
    assert.equal(t.json.ok, false);
    assert.match(t.json.message, /비밀번호를 다시 입력/);
  }
  assert.equal(d.seen.length, 1);
  assert.equal((await a.call('admin', 'PUT', `/api/connectors/${id}`, { ...same, config: { ...PG, host: 'new.example.com' }, secret: 'n2' })).json.endpoint.includes('new.example.com'), true);
  assert.equal((await a.call('admin', 'PUT', `/api/connectors/${id}`, { ...same, entity_code: 'KR30' })).status, 400);
  noSecret(a, made.json, kept.json, tested.json, (await a.call('admin', 'GET', '/api/connectors')).json, (await a.call('admin', 'GET', `/api/connectors/${id}`)).json, (await a.call('admin', 'GET', '/api/audit')).json);
  assert.ok(a.sys.get<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE action LIKE '연결%'")!.n >= 5);
});

test('권한이 없거나 다른 법인의 연결이면 막는다', async () => {
  const a = testApp({ drivers: fake().drivers });
  const mk = async (entity_code: string) => (await a.call('admin', 'POST', '/api/connectors', { entity_code, name: entity_code, kind: 'postgres', config: PG, secret: SECRET })).json.id as string;
  const [kr10, kr30] = [await mk('KR10'), await mk('KR30')];
  const paths: [string, string, unknown?][] = [['GET', ''], ['GET', '/tables'], ['GET', '/columns?table=x'], ['PUT', '', {}], ['DELETE', ''], ['POST', '/automap', {}], ['PUT', '/mappings', { mappings: [] }], ['POST', '/preview', { mapping: MAP[0] }], ['POST', '/sync', {}]];
  for (const [m, p, b] of paths) {
    assert.ok([403, 404].includes((await a.call('kr10', m, `/api/connectors/${kr30}${p}`, b)).status), `${m} ${p}`);
    assert.equal((await a.call(null, m, `/api/connectors/${kr30}${p}`, b)).status, 401, `${m} ${p}`);
  }
  assert.equal((await a.call('kr10', 'GET', `/api/connectors/${kr30}`)).status, 404);
  // 맡은 법인이라도 역할에 없는 일은 못 하고, 접속 주소도 보이지 않는다
  const mine = await a.call('kr10', 'GET', `/api/connectors/${kr10}`);
  assert.deepEqual([mine.status, mine.json.connector.config, mine.json.connector.endpoint], [200, {}, '']);
  assert.deepEqual((await a.call('kr10', 'GET', '/api/connectors')).json.items.map((x: { entity_code: string }) => x.entity_code), ['KR10']);
  assert.equal((await a.call('kr10', 'POST', `/api/connectors/${kr10}/sync`, {})).status, 403);
  assert.equal((await a.call('risk', 'POST', '/api/connectors', { entity_code: 'KR10', name: 'x', kind: 'postgres', config: PG })).status, 403);
  assert.equal((await a.call('risk', 'DELETE', `/api/connectors/${kr10}`)).status, 403);

  // 수집할 수 있는 역할이라도 맡은 법인 밖은 못 만진다(관리자는 늘 모든 법인을 본다)
  a.sys.run(`UPDATE users SET scope = '["KR10"]' WHERE id = 'risk'`);
  for (const [m, p, b] of [['GET', ''], ['GET', '/tables'], ['GET', '/columns?table=x'], ['POST', '/preview', { mapping: MAP[0] }], ['POST', '/sync', {}]] as typeof paths) assert.equal((await a.call('risk', m, `/api/connectors/${kr30}${p}`, b)).status, 404, `${m} ${p}`);
  assert.equal((await a.call('risk', 'GET', `/api/connectors/${kr10}/tables`)).status, 200);
  assert.equal((await a.call('admin', 'POST', '/api/connectors', { entity_code: 'ZZ99', name: 'x', kind: 'postgres', config: PG })).status, 403);
});

test('수집하면 자료를 넣고 위험을 다시 탐지하며, 실패하면 알린다', async () => {
  const d = fake();
  const a = testApp({ drivers: d.drivers });
  const id = (await a.call('admin', 'POST', '/api/connectors', { entity_code: 'KR10', name: 'ERP', kind: 'postgres', config: PG, secret: SECRET, schedule: '매시간' })).json.id;
  assert.equal((await a.call('admin', 'GET', `/api/connectors/${id}/columns?table=${encodeURIComponent('거래처')}`)).json[2].sample[0], '123-456-789012');
  assert.match((await a.lines('admin', 'POST', `/api/connectors/${id}/sync`, {})).events.at(-1).message, /이어 놓은 표가 없습니다/);
  assert.equal((await a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings: MAP })).json.mappings.length, 1);
  const p = await a.call('admin', 'POST', `/api/connectors/${id}/preview`, { mapping: MAP[0] });
  assert.deepEqual([p.status, p.json.columns.map((c: { name: string }) => c.name), p.json.rows], [200, ['entity_code', 'vendor_id', 'vendor_name', 'bank_account'], [['KR10', 'V1', '한빛정밀', '123-456-789012']]]);

  const before = a.sys.get<{ n: number }>('SELECT count(*) AS n FROM detect_runs')!.n;
  const ok = await a.lines('risk', 'POST', `/api/connectors/${id}/sync`, {});
  const run = ok.events.at(-1);
  assert.equal(run.t, 'done', JSON.stringify(run));
  assert.notEqual(run.run.status, '실패', JSON.stringify(run));
  assert.ok(ok.events.some((e) => e.t === 'table' && e.table.target === 'vendors' && e.table.written === 1));
  assert.equal(a.sys.get<{ n: number }>('SELECT count(*) AS n FROM detect_runs')!.n, before + 1);
  assert.equal(getSetting(a.sys, 'asOf', ''), a.ctx.now());
  const v = (await a.call('admin', 'GET', `/api/connectors/${id}`)).json;
  assert.deepEqual([v.connector.rows, v.connector.mapped, v.runs.length, !!v.connector.next_sync_at], [1, 1, 1, true]);

  d.fail.on = true;
  const bad = await a.lines('risk', 'POST', `/api/connectors/${id}/sync`, {});
  assert.deepEqual([bad.events.at(-1).run.status, bad.events.at(-1).run.error], ['실패', '서버에서 접속을 받지 않습니다.']);
  assert.deepEqual(a.sys.all<{ user_id: string }>('SELECT user_id FROM notifications ORDER BY user_id').map((r) => r.user_id), ['admin', 'risk']);
  assert.equal(a.mart.get<{ n: number }>('SELECT count(*) AS n FROM vendors')!.n, 1);
  assert.equal((await a.call('admin', 'GET', `/api/connectors/${id}`)).json.connector.status, '오류');
  noSecret(a, ok.events, bad.events, v);
  assert.equal((await a.call('admin', 'DELETE', `/api/connectors/${id}`)).status, 200);
  for (const t of ['connectors', 'connector_mappings', 'sync_runs', 'upload_files']) assert.equal(a.sys.get<{ n: number }>(`SELECT count(*) AS n FROM ${t}`)!.n, 0, t);
});

test('같은 연결을 동시에 두 번 수집하지 않는다', async () => {
  const a = testApp({ drivers: fake().drivers });
  const id = (await a.call('admin', 'POST', '/api/connectors', { entity_code: 'KR10', name: 'ERP', kind: 'postgres', config: PG })).json.id;
  await a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings: MAP });
  const both = await Promise.all([1, 2].map(() => a.lines('admin', 'POST', `/api/connectors/${id}/sync`, {})));
  assert.deepEqual(both.map((x) => x.events.at(-1).t).sort(), ['done', 'error']);
  // 수집하던 서버가 꺼진 흔적은 오류로 보여 준다
  a.sys.run("UPDATE connectors SET status = '수집중'");
  const v = (await a.call('admin', 'GET', `/api/connectors/${id}`)).json.connector;
  assert.equal(v.status, '오류');
  assert.match(v.message, /서버가 멈췄습니다/);
});

const b64 = (b: Uint8Array | string) => Buffer.from(b as string).toString('base64');

test('올린 파일을 이어 수집한다', async () => {
  const a = testApp({ mode: 'demo' });
  const xlsx = writeXlsx([{ name: '거래처', columns: [{ header: '거래처코드' }, { header: '거래처명' }, { header: '사업자번호' }, { header: '계좌번호' }, { header: '등록일자' }], rows: [['V1', '한빛정밀', '104-81-27361', '123-456', '2026-01-02'], ['V2', '대성부품', null, null, '2026-02-03']] }]);
  const up = await a.call('admin', 'POST', '/api/connectors/upload', { entity_code: 'KR10', name: '엑셀 장부', files: [{ name: 'C:\\자료\\거래처.xlsx', data: b64(xlsx) }] });
  assert.equal(up.status, 200, JSON.stringify(up.json));
  const id = up.json.id;
  assert.deepEqual([up.json.kind, up.json.status, up.json.config.files], ['file', '미확인', '거래처.xlsx']);
  const maps = (await a.call('admin', 'POST', `/api/connectors/${id}/automap`, {})).json;
  assert.deepEqual(maps.map((m: { target: string }) => m.target), ['vendors']);
  assert.equal((await a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings: maps })).status, 200);
  const run = (await a.lines('admin', 'POST', `/api/connectors/${id}/sync`, {})).events.at(-1);
  assert.equal(run.run?.error, null, JSON.stringify(run));
  assert.deepEqual(a.mart.all<{ vendor_name: string }>('SELECT vendor_name FROM vendors ORDER BY 1').map((r) => r.vendor_name), ['대성부품', '한빛정밀']);
  // 다음 달에 같은 이름으로 올리면 연결과 매핑은 그대로 두고 파일만 바꾼다
  const again = await a.call('admin', 'POST', '/api/connectors/upload', { entity_code: 'KR10', name: '엑셀 장부', files: [{ name: '거래처.xlsx', data: b64(xlsx) }] });
  assert.deepEqual([again.json.id, again.json.mapped], [id, 1]);
  assert.equal(a.sys.get<{ n: number }>('SELECT count(*) AS n FROM upload_files')!.n, 1);
  // 연결을 고쳐도 파일 목록은 남는다
  assert.equal((await a.call('admin', 'PUT', `/api/connectors/${id}`, { name: '엑셀 장부', config: {}, schedule: null })).json.config.files, '거래처.xlsx');

  const bad = async (files: { name: string; data: string }[]) => { const r = await a.call('admin', 'POST', '/api/connectors/upload', { entity_code: 'KR10', name: '나쁜 파일', files }); return [r.status, r.json.error?.message] as const; };
  assert.match((await bad([{ name: 'a.exe', data: b64('x') }]))[1], /XLSX 파일만/);
  assert.match((await bad([{ name: 'a.xls', data: b64('x') }]))[1], /xlsx로 저장/);
  assert.match((await bad([{ name: 'a.csv', data: '' }]))[1], /빈 파일/);
  assert.match((await bad([{ name: 'a.csv', data: '%%%' }]))[1], /읽지 못했습니다/);
  assert.match((await bad([]))[1], /하나 이상/);
  assert.match((await bad([{ name: 'a.csv', data: b64('코드,이름\n1,가') }, { name: 'a.csv', data: b64('코드,이름\n1,가') }]))[1], /이름이 같은 파일/);
  assert.match((await bad([{ name: 'big.csv', data: b64(Buffer.alloc(21 * 1024 * 1024, 65)) }]))[1], /20MB/);
  assert.equal(a.sys.get<{ n: number }>('SELECT count(*) AS n FROM connectors')!.n, 1);
});

test('데모에서는 원천 견본만 접속한다', async () => {
  const a = testApp({ mode: 'demo', drivers: fake().drivers });
  a.mart.run("UPDATE entities SET erp_system = 'SAP ECC 6.0' WHERE entity_code = 'KR10'");
  a.add('vendors', { vendor_id: '100', vendor_name: '한빛정밀' });
  const no = await a.call('admin', 'POST', '/api/connectors/test', { entity_code: 'KR10', kind: 'postgres', config: PG, secret: SECRET });
  assert.deepEqual([no.json.ok, no.json.message], [false, '데모에서는 접속하지 않습니다. 설치판에서 쓸 수 있습니다.']);
  const id = (await a.call('admin', 'POST', '/api/connectors', { entity_code: 'KR10', name: 'SAP', kind: 'sample', config: {} })).json.id;
  assert.equal((await a.call('admin', 'POST', '/api/connectors/test', { id, kind: 'sample', config: {} })).json.ok, true);
  const tables = (await a.call('admin', 'GET', `/api/connectors/${id}/tables`)).json;
  assert.ok(tables.some((t: { name: string }) => t.name === 'LFA1'));
  noSecret(a, no.json);
});

test('예약한 때가 되면 한 번만 수집하고, 실패해도 되풀이하지 않는다', async () => {
  assert.equal(nextRun('매일 05:00', '2026-12-24 04:59:59'), '2026-12-24 05:00:00');
  assert.equal(nextRun('매일 05:00', '2026-12-31 05:00:00'), '2027-01-01 05:00:00');
  assert.equal(nextRun('매시간', '2026-12-31 23:10:00'), '2027-01-01 00:00:00');
  assert.equal(nextRun('매시간', '2026-12-24 08:00:00'), '2026-12-24 09:00:00');
  assert.equal(nextRun(null, '2026-12-24 08:00:00'), null);

  const d = fake();
  const a = testApp({ drivers: d.drivers });
  let now = '2026-12-24 04:00:00';
  a.ctx.now = () => now;
  const id = (await a.call('admin', 'POST', '/api/connectors', { entity_code: 'KR10', name: 'ERP', kind: 'postgres', config: PG, schedule: '매일 05:00' })).json.id;
  assert.equal((await a.call('admin', 'PUT', `/api/connectors/${id}`, { entity_code: 'KR10', name: 'ERP', kind: 'postgres', config: PG, schedule: '매일 25:00' })).status, 400);
  now = '2026-12-24 05:00:30';
  assert.equal(await runDueSyncs(a.ctx), 0, '매핑이 없으면 돌리지 않는다');
  await a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings: MAP });
  d.fail.on = true;
  assert.equal(await runDueSyncs(a.ctx), 1);
  assert.equal(await runDueSyncs(a.ctx), 0);
  d.fail.on = false;
  now = '2026-12-25 05:01:00';
  assert.equal(await runDueSyncs(a.ctx), 1);
  assert.equal(a.mart.get<{ n: number }>('SELECT count(*) AS n FROM vendors')!.n, 1);
  assert.equal(a.sys.get<{ detail: string }>("SELECT detail FROM audit_log WHERE action = '자료 수집' ORDER BY rowid DESC")!.detail.includes('예약'), true);
});

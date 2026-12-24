// 진짜 서버 없이 확인하는 드라이버: SQLite 폴더 제한, REST 내부망 차단, SQL Server와 Oracle의 SQL 모양
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { nodeDrivers } from '../src/server/drivers/index.ts';
import { friendly, loadPackage } from '../src/server/drivers/errors.ts';
import { isPrivate, openRest } from '../src/server/drivers/rest.ts';
import type { ConnectorConfig, ReadOptions, SourceConnection, SourceRow } from '../src/core/connect/types.ts';

const all = async (s: SourceConnection, table: string, o: Partial<ReadOptions> = {}): Promise<SourceRow[]> => { const out: SourceRow[] = []; for await (const r of s.read(table, { batch: 2, ...o })) out.push(...r); return out; };
const SECRET = 's3cret/+"값';

test('SQLite는 정해진 폴더 안의 파일만 읽기 전용으로 연다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rm-lite-'));
  try {
    mkdirSync(join(dir, 'import'));
    for (const f of ['import/a.db', 'secret.db']) { const db = new DatabaseSync(join(dir, f)); db.exec(`CREATE TABLE "t""; DROP TABLE x" (id INTEGER, big INTEGER, d TEXT); INSERT INTO "t""; DROP TABLE x" VALUES (1, 9007199254740993, '2026-01-01'), (2, NULL, ''), (3, 5, NULL); CREATE VIEW v AS SELECT id FROM "t""; DROP TABLE x"`); db.close(); }
    writeFileSync(join(dir, 'import/not.db'), '그냥 글자입니다. '.repeat(100));
    symlinkSync(join(dir, 'secret.db'), join(dir, 'import/link.db'));
    const d = nodeDrivers({ dataDir: dir, env: {} });
    const s = await d.open('sqlite', { file: 'a.db' }, null);
    const name = 't"; DROP TABLE x';
    assert.deepEqual((await s.tables()).map((t) => [t.name, t.kind]), [[name, 'table'], ['v', 'view']]);
    assert.deepEqual(await all(s, name), [{ id: 1, big: 9007199254740993n, d: '2026-01-01' }, { id: 2, big: null, d: '' }, { id: 3, big: 5, d: null }]);
    assert.equal(await s.count(name, [{ column: 'd', op: 'in', value: [''] }]), 2);
    assert.deepEqual((await all(s, name, { where: [{ column: 'id', op: '>=', value: 2 }], columns: ['id'], limit: 1 })), [{ id: 2 }]);
    await s.close();
    for (const file of ['../secret.db', join(dir, 'secret.db'), 'link.db', '', '.', 'none.db', '../import-other/a.db']) await assert.rejects(d.open('sqlite', { file }, null), /import 폴더에서/, file);
    await assert.rejects(d.open('sqlite', { file: 'not.db' }, null), /SQLite 파일이 아니거나/);
    await (await nodeDrivers({ dataDir: '/x', env: { RM_SQLITE_DIR: join(dir, 'import') } }).open('sqlite', { file: 'a.db' }, null)).close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ───────────── REST ─────────────

let server: Server;
let other: Server;
let base = '';
let otherBase = '';
const seen: IncomingMessage[] = [];
before(async () => {
  const vendors = Array.from({ length: 5 }, (_, i) => ({ id: `V${i}`, name: `거래처 ${i}`, bank: { no: `12-${i}`, owner: null }, tags: ['a'] }));
  server = createServer((req, res) => {
    seen.push(req);
    const url = new URL(req.url!, 'http://x');
    const json = (v: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    const go = (to: string) => { res.writeHead(302, { location: to }); res.end(); };
    switch (url.pathname) {
      case '/api/vendors': { const p = Number(url.searchParams.get('page') ?? 0); return json({ data: { items: p ? vendors.slice((p - 1) * 2, p * 2) : vendors } }); }
      case '/api/same': return json(vendors);
      case '/api/next': { const p = Number(url.searchParams.get('p') ?? 1); return json({ data: { items: [{ id: p }] }, next: p < 3 ? `next?p=${p + 1}` : null }); }
      case '/api/next-out': return json({ data: { items: [{ id: 1 }] }, next: 'http://evil.example/api' });
      case '/api/go-local': return go(`http://127.0.0.2:${(server.address() as AddressInfo).port}/api/same`);
      case '/api/go-v6': return go('http://[::1]:80/');
      case '/api/go-meta': return go('http://169.254.169.254/latest/meta-data/');
      case '/api/go-name': return go('http://intranet.example/');
      case '/api/go-file': return go('file:///etc/passwd');
      case '/api/go-other': return go(`${otherBase}/list`);
      case '/api/loop': return go('/api/loop');
      case '/api/denied': return json({}, 401);
      case '/api/html': res.end('<html>'); return undefined;
      case '/api/huge': res.write('['); { const chunk = `"${'x'.repeat(1_000_000)}",`; const more = () => { while (!res.destroyed && res.write(chunk)); if (!res.destroyed) res.once('drain', more); }; more(); } return undefined;
      default: return json({}, 404);
    }
  }).listen(0, '127.0.0.1');
  other = createServer((req, res) => { seen.push(req); res.end('[{"id":"other"}]'); }).listen(0, '127.0.0.1');
  await Promise.all([server, other].map((s) => new Promise((ok) => { s.once('listening', ok); })));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  otherBase = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
});
after(() => { for (const s of [server, other]) { s.close(); s.closeAllConnections(); } });

/** 시험 서버(127.0.0.1)만 바깥 주소로 치고 나머지는 진짜 규칙을 쓴다 */
const deps = {
  blocked: (ip: string) => ip !== '127.0.0.1' && isPrivate(ip),
  lookup: (host: string, _o: unknown, cb: (e: null, l: { address: string; family: number }[]) => void) => cb(null, host === 'public.example' ? [{ address: '127.0.0.1', family: 4 }] : [{ address: '93.184.216.34', family: 4 }, { address: '192.168.0.5', family: 4 }]),
};
const rest = (paths: string, more: ConnectorConfig = {}, secret: string | null = null) => openRest({ url: base, paths, auth: '없음', ...more }, secret, deps);

test('REST: 자료 위치, 안쪽 객체, 쪽 나눔을 읽는다', async () => {
  const s = await rest('거래처 = vendors\n쪽 = next', { rows: 'data.items' });
  assert.deepEqual((await s.tables()).map((t) => t.name), ['거래처', '쪽']);
  assert.deepEqual((await all(s, '거래처', { limit: 1 })), [{ id: 'V0', name: '거래처 0', 'bank.no': '12-0', 'bank.owner': null, tags: '["a"]' }]);
  assert.deepEqual((await s.columns('거래처')).map((c) => c.name), ['id', 'name', 'bank.no', 'bank.owner', 'tags']);
  assert.equal(await s.count('거래처', null), null);
  assert.deepEqual((await all(s, '거래처', { where: [{ column: 'id', op: '>', value: 'V2' }], columns: ['id'] })).map((r) => r.id), ['V3', 'V4']);
  assert.equal((await all(await rest('v = vendors', { rows: 'data.items', paging: '쪽 번호', pageParam: 'page' }), 'v')).length, 5);
  assert.equal((await all(await rest('v = same', { paging: '쪽 번호' }), 'v')).length, 5, '쪽 번호를 모르는 API를 끝없이 읽지 않는다');
  assert.deepEqual((await all(await rest('n = next', { rows: 'data.items', paging: '다음 주소', nextPath: 'next' }), 'n')).map((r) => r.id), [1, 2, 3]);
  await assert.rejects(all(await rest('n = next-out', { rows: 'data.items', paging: '다음 주소' }), 'n'), /다른 서버/);
});

test('REST: 내부망 주소는 이름으로 숨기거나 돌려 보내도 막는다', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.0.1', '169.254.169.254', '0.0.0.0', '100.64.1.1', '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2002:7f00:1::', '224.0.0.1', '이름']) assert.equal(isPrivate(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '172.15.0.1', '192.169.0.1', '2606:4700::1111', '11.0.0.1']) assert.equal(isPrivate(ip), false, ip);

  const d = nodeDrivers({ dataDir: '/x', env: {} });
  for (const host of ['127.0.0.1', '2130706433', '0x7f.1', '[::1]', '[::ffff:127.0.0.1]', '10.0.0.1', 'localhost']) await assert.rejects((await d.open('rest', { url: `http://${host}:${new URL(base).port}/`, paths: 'v = api/same', auth: '없음' }, null)).ping(), /내부망에 있어 막았습니다/, host);
  const count = seen.length;
  for (const p of ['go-local', 'go-v6', 'go-meta', 'go-name']) await assert.rejects((await rest(`v = ${p}`)).ping(), /내부망에 있어 막았습니다/, p);
  assert.equal(seen.length, count + 4, '막은 주소에는 요청하지 않는다');
  await assert.rejects((await openRest({ url: 'http://rebind.example/', paths: 'v = a' }, null, deps)).ping(), /내부망/);
  assert.equal((await all(await openRest({ url: `http://public.example:${new URL(base).port}/api`, paths: 'v = same' }, null, deps), 'v')).length, 5);
  // 서버 관리자가 허용했을 때만 푼다
  assert.ok(await (await nodeDrivers({ dataDir: '/x', env: { RM_ALLOW_PRIVATE_REST: '1' } }).open('rest', { url: base, paths: 'v = same' }, null)).ping());
});

test('REST: 인증 정보를 다른 서버로 보내지 않고 오류를 알기 쉽게 알린다', async () => {
  seen.length = 0;
  assert.deepEqual(await all(await rest('v = go-other', { auth: 'Bearer 토큰' }, 'token-1'), 'v'), [{ id: 'other' }]);
  assert.deepEqual(seen.map((r) => r.headers.authorization), ['Bearer token-1', undefined]);
  seen.length = 0;
  await all(await rest('v = same', { auth: '헤더 열쇠', header: 'X-Api-Key' }, 'k1'), 'v');
  await all(await rest('v = same', { auth: '아이디와 비밀번호', user: 'u' }, 'p'), 'v');
  assert.deepEqual([seen[0].headers['x-api-key'], seen[1].headers.authorization], ['k1', `Basic ${btoa('u:p')}`]);
  for (const [paths, want] of [['v = denied', /인증을 받아들이지/], ['v = none', /404/], ['v = html', /JSON이 아닙니다/], ['v = go-file', /안전하지 않은 주소/], ['v = loop', /여러 번 넘겨/], ['v = huge', /50MB/], ['v = vendors', /응답이 목록이 아닙니다/]] as [string, RegExp][]) {
    await assert.rejects((await rest(paths, { auth: 'Bearer 토큰' }, 'token-1')).ping(), (e: Error) => { assert.match(e.message, want); assert.ok(!e.message.includes('token-1')); return true; });
  }
  for (const [c, want] of [[{ url: 'ftp://a.b/' }, /http나 https/], [{ url: 'http://u:p@a.b/' }, /인증 칸/], [{ url: '아무거나' }, /올바르지/], [{ paths: '' }, /한 줄 이상/], [{ paths: 'v = https://evil.example/x' }, /기본 주소 아래/], [{ auth: '헤더 열쇠', header: 'Host' }, /헤더 이름/]] as [ConnectorConfig, RegExp][]) await assert.rejects(rest('v = same', c, 'x'), want);
});

// ───────────── SQL Server와 Oracle ─────────────

const ODD = 'T]x"; DROP';
test('SQL Server: 이름은 대괄호로, 값은 매개변수로 넘긴다', async () => {
  const sent: { sql: string; params: Record<string, unknown> }[] = [];
  let options: any;
  const answer = (sql: string): Record<string, unknown>[] => (/sys\.objects o JOIN sys\.schemas s ON s\.schema_id = o\.schema_id LEFT/.test(sql) ? [{ schema_: 'dbo', name: ODD.replace('"', ''), label: '표', n: '12', kind: 'U ' }, { schema_: 'erp', name: 'v', label: null, n: null, kind: 'V ' }]
    : /sys\.columns/.test(sql) ? [{ name: 'a]b', type: 'nvarchar', nullable: true }, { name: 'at', type: 'datetime2', nullable: true }, { name: 'amt', type: 'decimal', nullable: false }, { name: 'm', type: 'money', nullable: false }]
      : /SERVERPROPERTY/.test(sql) ? [{ v: 'SQL Server 16.0' }] : /count\(\*\)/.test(sql) ? [{ c0: 3 }] : [{ c0: '가', c1: '2026-01-02 03:04:05', c2: '1.50', c3: '2.0000' }]);
  const fake = { ConnectionPool: class { constructor(o: any) { options = o; } on() {} async connect() {} async close() {} request() {
    const params: Record<string, unknown> = {}; let s: Readable | null = null;
    return { input: (k: string, v: unknown) => { params[k] = v; }, toReadableStream: () => { s = new Readable({ objectMode: true, read() {} }); return s; }, cancel() {}, query: (sql: string) => { sent.push({ sql, params }); const rows = answer(sql); if (s) { rows.forEach((r) => s!.push(r)); s.push(null); return undefined; } return Promise.resolve({ recordset: rows }); } };
  } } };
  const s = await nodeDrivers({ dataDir: '/x', env: {}, load: async (n) => { assert.equal(n, 'mssql'); return fake; } }).open('mssql', { host: 'db\\ERP', database: 'erp', user: 'r', tls: '켬' }, SECRET);
  assert.deepEqual([options.server, options.port, options.options.instanceName, options.options.encrypt, options.options.trustServerCertificate, options.options.readOnlyIntent, options.connectionTimeout], ['db', undefined, 'ERP', true, false, true, 10_000]);
  const t = 'T]x; DROP';
  assert.deepEqual((await s.tables()).map((x) => [x.name, x.rows, x.kind]), [[t, 12, 'table'], ['erp.v', null, 'view']]);
  assert.deepEqual(await all(s, t, { limit: 5, where: [{ column: 'at', op: '>=', value: '2026-01-01' }, { column: 'a]b', op: 'in', value: ["x'y", ''] }] }), [{ 'a]b': '가', at: '2026-01-02 03:04:05', amt: '1.50', m: '2.0000' }]);
  assert.deepEqual(sent.at(-1), { sql: "SELECT TOP (5) [a]]b] AS [c0], CONVERT(varchar(19), [at], 120) AS [c1], CONVERT(varchar(50), [amt]) AS [c2], CONVERT(varchar(50), [m], 2) AS [c3] FROM [dbo].[T]]x; DROP] WHERE [at] >= CONVERT(datetime2, @p1, 121) AND ([a]]b] IN (@p2, @p3, @p4) OR [a]]b] IS NULL)", params: { p1: '2026-01-01', p2: "x'y", p3: '', p4: ' ' } });
  assert.equal(await s.count(t, null), 3);
  await s.close();
});

test('Oracle: 이름은 큰따옴표로, 값은 매개변수로 넘기고 읽기 전용 트랜잭션을 쓴다', async () => {
  const sent: { sql: string; binds: unknown }[] = [];
  let asked: any;
  let rolled = 0;
  const conn = { oracleServerVersionString: '19.3.0.0.0', async execute(sql: string, binds: unknown = {}, o: { resultSet?: boolean } = {}) {
    sent.push({ sql, binds });
    if (o.resultSet) { let rows: unknown[] = /count\(\*\)/.test(sql) ? [{ c0: '2' }] : [{ c0: '1', c1: '2026-01-02 00:00:00' }, { c0: '2', c1: null }, { c0: '3', c1: null }]; return { resultSet: { getRows: async (n: number) => { const p = rows.slice(0, n); rows = rows.slice(n); return p; }, close: async () => {} } }; }
    return { rows: /all_objects/.test(sql) ? [{ NAME: 'BKPF', LABEL: '전표', N: '7', KIND: 'TABLE' }] : [{ NAME: 'AMT', TYPE: 'NUMBER', NULLABLE: 'N' }, { NAME: 'AT', TYPE: 'TIMESTAMP(6)', NULLABLE: 'Y' }] };
  }, rollback: async () => { rolled += 1; }, close: async () => {} };
  const fake = { getConnection: async (o: unknown) => { asked = o; return conn; } };
  const d = nodeDrivers({ dataDir: '/x', env: {}, load: async () => fake });
  const s = await d.open('oracle', { host: 'ora', service: 'ORCL.corp', user: 'reader', schema: 'sapsr3', tls: '켬' }, SECRET);
  assert.deepEqual([asked.connectString, asked.connectTimeout, asked.sslServerDNMatch], ['tcps://ora:1521/ORCL.corp', 10, true]);
  assert.deepEqual((await s.tables())[0], { name: 'BKPF', label: '전표', rows: 7, kind: 'table' });
  assert.deepEqual(await all(s, 'BKPF', { limit: 9, where: [{ column: 'AT', op: '>', value: '2026-01-01 00:00:00' }] }), [{ AMT: '1', AT: '2026-01-02 00:00:00' }, { AMT: '2', AT: null }, { AMT: '3', AT: null }]);
  assert.deepEqual(sent.slice(-2), [{ sql: 'SET TRANSACTION READ ONLY', binds: {} }, { sql: `SELECT * FROM (SELECT "AMT" AS "c0", TO_CHAR("AT", 'YYYY-MM-DD HH24:MI:SS') AS "c1" FROM "SAPSR3"."BKPF" WHERE "AT" > TO_TIMESTAMP(:1, 'YYYY-MM-DD HH24:MI:SS')) WHERE ROWNUM <= 9`, binds: ['2026-01-01 00:00:00'] }]);
  assert.equal(rolled, 1);
  for (const c of [{ host: 'a)(HOST=evil' }, { service: 'x?wallet_location=/etc' }]) await assert.rejects(d.open('oracle', { host: 'ora', service: 'ORCL', user: 'r', ...c }, SECRET), /점, 밑줄, 하이픈만/);
});

test('드라이버 오류를 고칠 수 있는 말로 바꾸고 비밀번호를 지운다', async () => {
  const t = { label: 'SQL Server', host: 'db', port: 1433, database: 'erp', user: 'reader', secret: SECRET };
  const err = (o: object) => Object.assign(new Error('x'), o);
  for (const [e, want] of [
    [err({ code: 'ELOGIN', message: "Login failed for user 'reader'." }), /사용자 이름과 비밀번호/], [err({ code: 'ELOGIN', message: 'Cannot open database "erp" requested by the login.' }), /'erp'에 접속하지/],
    [err({ code: 'ETIMEOUT', message: 'Failed to connect to db:1433 in 10000ms' }), /정한 시간 안에/], [err({ code: 'EREQUEST', number: 229 }), /읽기 권한/], [err({ code: 'ESOCKET', message: 'Failed to connect to db:1433 - connect ECONNREFUSED 1.2.3.4:1433' }), /접속을 받지/],
    [err({ code: 'ESOCKET', message: 'Failed to connect to db:1433 - getaddrinfo ENOTFOUND db' }), /찾지 못했습니다/], [err({ code: 'ESOCKET', message: 'Failed to connect to db:1433 - self-signed certificate' }), /인증서/],
    [err({ code: 'ORA-01017', message: 'ORA-01017: invalid username/password; logon denied' }), /사용자 이름과 비밀번호/], [err({ code: 'ORA-12514', message: 'ORA-12514: TNS' }), /DB\(서비스\) 이름/], [err({ code: 'NJS-511', message: 'NJS-511: connection to listener refused' }), /접속을 받지/],
    [err({ code: 'NJS-503', message: 'NJS-503: connection could not be established', cause: err({ code: 'NJS-505' }) }), /TLS/], [err({ code: 'ORA-00942', message: 'ORA-00942: table or view does not exist' }), /표나 열이 없어졌/], [Object.assign(new AggregateError([err({ code: 'ECONNREFUSED' })]), { code: undefined }), /접속을 받지/],
  ] as [Error, RegExp][]) assert.match(friendly(e, t).message, want);
  const odd = friendly(new Error(`strange postgres://u:${encodeURIComponent(SECRET)}@db/ ${SECRET} ${JSON.stringify(SECRET)}`), t).message;
  assert.ok(!odd.includes('s3cret') && odd.includes('strange'), odd);
  await assert.rejects(loadPackage('no-such-driver-package'), /no-such-driver-package 패키지가 필요합니다/);
});

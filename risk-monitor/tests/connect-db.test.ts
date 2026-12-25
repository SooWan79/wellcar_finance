// 진짜 PostgreSQL과 MariaDB를 임시 폴더에 띄워 접속부터 수집까지 확인한다. 실행 파일이 없으면 건너뛴다.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mysql from 'mysql2/promise';
import pg from 'pg';
import { nodeDrivers } from '../src/server/drivers/index.ts';
import { openSample } from '../src/core/connect/sample.ts';
import { SOURCE_TABLES, hasEntity } from '../src/core/dict/tables.ts';
import type { ConnectorConfig, SourceConnection, SourceRow } from '../src/core/connect/types.ts';
import { testApp } from './helpers/app.ts';
import type { TestApp } from './helpers/app.ts';

const PG = '/usr/lib/postgresql/16/bin';
const MARIA = '/usr/sbin/mariadbd';
const PASS = 'p@ss "word\'; 비밀';
const drivers = nodeDrivers({ dataDir: '/없는 폴더', env: {} });

const freePort = (): Promise<number> => new Promise((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => ok(port)); }); });
/** 두 서버 모두 root로는 뜨지 않으므로, root면 사용자 번호만 다르게 보이는 공간에서 띄운다 */
const asUser = (cmd: string, args: string[]): [string, string[]] => (process.getuid?.() === 0 ? ['unshare', ['--user', '--map-user=1000', '--map-group=1000', cmd, ...args]] : [cmd, args]);
const canRun = (file: string): boolean => { try { const [c, a] = asUser('test', ['-x', file]); execFileSync(c, a, { stdio: 'pipe' }); return true; } catch { return false; } };
const run = (cmd: string, args: string[], input?: string) => { const [c, a] = asUser(cmd, args); execFileSync(c, a, { stdio: 'pipe', timeout: 20_000, input }); };
const start = (cmd: string, args: string[]): ChildProcess => { const [c, a] = asUser(cmd, args); return spawn(c, a, { stdio: 'ignore' }); };
const stop = async (p: ChildProcess | undefined, dir: string, signal: NodeJS.Signals): Promise<void> => {
  if (p && p.exitCode == null) await new Promise((ok) => { p.once('exit', ok); p.kill(signal); });
  if (dir) rmSync(dir, { recursive: true, force: true });
};
async function ready<T>(connect: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i += 1) { try { return await connect(); } catch (e) { if (i > 80) throw e; await new Promise((r) => { setTimeout(r, 100); }); } }
}
/** localhost 이름으로 만든 인증서 */
function certificate(dir: string): { cert: string; key: string } {
  const [cert, key] = [join(dir, 'server.crt'), join(dir, 'server.key')];
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', key, '-out', cert], { stdio: 'pipe' });
  chmodSync(key, 0o600);
  return { cert, key };
}
const all = async (s: SourceConnection, table: string, o = {}): Promise<SourceRow[]> => { const out: SourceRow[] = []; for await (const r of s.read(table, { batch: 100, ...o })) out.push(...r); return out; };
async function withOpen<T>(kind: 'postgres' | 'mysql', config: ConnectorConfig, secret: string, work: (s: SourceConnection) => Promise<T>): Promise<T> { const s = await drivers.open(kind, config, secret); try { return await work(s); } finally { await s.close(); } }

/** 시험 원장을 SAP 모양으로 만든 표를 진짜 DB에 넣는다 */
async function fillSap(a: TestApp, exec: (sql: string, params?: unknown[]) => Promise<unknown>, quote: (s: string) => string, param: (n: number) => string): Promise<number> {
  a.mart.run("UPDATE entities SET erp_system = 'SAP ECC 6.0'");
  a.add('departments', { dept_code: '4100', dept_name: '구매팀', division: '경영지원' });
  a.add('employees', { emp_id: '20110', emp_name: '김하늘', dept_code: '4100', hire_date: '2019-03-02', status: '재직' }, { emp_id: '20111', emp_name: "O'Neil", dept_code: '4100', hire_date: '2020-01-02', resign_date: '2026-02-28', status: '퇴직' });
  a.add('vendors', { vendor_id: '100234', vendor_name: '한빛정밀', biz_no: '1048127361', country: 'KR', bank_account: '12345678901', created_date: '2020-05-01', status: '정상', related_party: 0 }, { vendor_id: 'V-9', vendor_name: '株式会社 "東"', country: 'JP', status: '거래중지', related_party: 1 });
  a.add('payments', { payment_id: 'P1', vendor_id: '100234', paid_at: '2026-12-24 23:41:05', amount: 1_234_500, currency: 'KRW', amount_krw: 1_234_500, method: '계좌이체', created_by: '20110' }, { payment_id: 'P2', vendor_id: 'V-9', paid_at: '2026-12-01 00:00:00', amount: 999.99, currency: 'USD', amount_krw: 1_400_123, method: '계좌이체', created_by: '20110' });
  const source = openSample(a.mart, { entity_code: 'KR10', erp_system: 'SAP ECC 6.0', parent_code: 'HQ01' });
  let n = 0;
  for (const t of await source.tables()) {
    const cols = await source.columns(t.name);
    const rows: SourceRow[] = [];
    for await (const r of source.read(t.name, { batch: 1000 })) rows.push(...r);
    const numeric = new Set(cols.filter((c) => rows.some((r) => typeof r[c.name] === 'number')).map((c) => c.name));
    await exec(`CREATE TABLE ${quote(t.name)} (${cols.map((c) => `${quote(c.name)} ${numeric.has(c.name) ? 'decimal(31,5)' : /^(LIFNR|KOSTL|BELNR)$/.test(c.name) ? 'char(20)' : 'varchar(200)'}`).join(', ')})`);
    for (const r of rows) await exec(`INSERT INTO ${quote(t.name)} VALUES (${cols.map((_, i) => param(i + 1)).join(', ')})`, cols.map((c) => r[c.name] ?? null));
    n += rows.length;
  }
  return n;
}
/** 연결을 만들어 자동 매핑, 미리 보기, 수집까지 API로 한다. 끝난 자료는 처음과 같아야 한다 */
async function roundTrip(a: TestApp, kind: string, config: ConnectorConfig): Promise<string> {
  const dump = () => Object.fromEntries(SOURCE_TABLES.filter(hasEntity).map((t) => [t.name, a.mart.all(`SELECT * FROM ${t.name} WHERE entity_code = 'KR10' ORDER BY ${t.key.join(', ')}`).map(({ _src, ...r }) => r)]));
  const was = dump();
  const made = await a.call('admin', 'POST', '/api/connectors', { entity_code: 'KR10', name: 'ERP', kind, config, secret: PASS });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  const id = made.json.id as string;
  const t = await a.call('admin', 'POST', '/api/connectors/test', { id, kind, config });
  assert.equal(t.json.ok, true, t.json.message);
  const maps = (await a.call('admin', 'POST', `/api/connectors/${id}/automap`, {})).json as { target: string; origin: string }[];
  const sap = maps.filter((m) => m.origin === 'SAP 표준');
  assert.deepEqual(sap.map((m) => m.target).sort(), ['departments', 'employees', 'payments', 'vendors']);
  const pay = sap.find((m) => m.target === 'payments');
  const seen = await a.call('admin', 'POST', `/api/connectors/${id}/preview`, { mapping: pay });
  assert.equal(seen.json.rows?.length, 2, JSON.stringify(seen.json));
  await a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings: sap });
  const done = (await a.lines('admin', 'POST', `/api/connectors/${id}/sync`, {})).events.at(-1);
  assert.equal(done.run?.error, null, JSON.stringify(done).slice(0, 1500));
  assert.deepEqual(dump(), was);
  assert.deepEqual(a.mart.all<{ _src: string }>("SELECT DISTINCT _src FROM payments WHERE entity_code = 'KR10'").map((r) => r._src), [id], '받은 행에 어느 연결이 넣었는지 남지 않았습니다');
  const everything = JSON.stringify([a.sys.all('SELECT * FROM audit_log'), a.sys.all('SELECT * FROM sync_runs'), made.json, t.json, done]);
  assert.ok(!everything.includes('p@ss'), '비밀번호가 새어 나왔습니다');
  return id;
}
async function fails(kind: 'postgres' | 'mysql', config: ConnectorConfig, secret: string, want: RegExp): Promise<void> {
  await assert.rejects(drivers.open(kind, config, secret), (e: Error) => { assert.match(e.message, want); assert.ok(!e.message.includes(secret), '오류 글에 비밀번호가 있습니다'); return true; });
}

describe('PostgreSQL', { skip: !existsSync(`${PG}/postgres`) || !canRun(`${PG}/postgres`) }, () => {
  let dir = '';
  let server: ChildProcess | undefined;
  let db: pg.Client;
  let base: ConnectorConfig;
  let ca = '';
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rm-pg-'));
    const data = join(dir, 'data');
    writeFileSync(join(dir, 'pw'), PASS);
    run(`${PG}/initdb`, ['-D', data, '-U', 'owner', '-A', 'scram-sha-256', `--pwfile=${join(dir, 'pw')}`, '-E', 'UTF8', '--locale=C', '-N']);
    const c = certificate(dir);
    ca = readFileSync(c.cert, 'utf8');
    const port = await freePort();
    server = start(`${PG}/postgres`, ['-D', data, '-p', String(port), '-h', '127.0.0.1', '-k', '', '-c', 'fsync=off', '-c', 'ssl=on', '-c', `ssl_cert_file=${c.cert}`, '-c', `ssl_key_file=${c.key}`, '-c', 'timezone=America/New_York', '-c', 'datestyle=German']);
    db = await ready(async () => { const x = new pg.Client({ host: '127.0.0.1', port, user: 'owner', password: PASS, database: 'postgres' }); await x.connect(); return x; });
    await db.query(`CREATE ROLE reader LOGIN PASSWORD ${db.escapeLiteral(PASS)}`);
    await db.query('CREATE SCHEMA erp; CREATE SCHEMA other');
    await db.query('GRANT USAGE ON SCHEMA erp TO reader');
    base = { host: '127.0.0.1', port, database: 'postgres', user: 'reader', tls: '끔', schema: 'erp' };
  });
  after(async () => { await db?.end().catch(() => {}); await stop(server, dir, 'SIGINT'); });

  test('SAP 모양 표를 자동으로 이어 그대로 가져온다', async () => {
    const a = testApp({ drivers });
    await db.query('SET search_path = erp');
    await fillSap(a, (sql, p) => db.query(sql, p), (s) => db.escapeIdentifier(s), (n) => `$${n}`);
    await db.query('RESET search_path; GRANT SELECT ON ALL TABLES IN SCHEMA erp TO reader');
    await roundTrip(a, 'postgres', base);
  });

  test('값의 형식과 이상한 이름을 그대로 읽는다', async () => {
    const odd = `거래; DROP TABLE x; --"'$1`;
    await db.query(`CREATE TABLE erp.${db.escapeIdentifier(odd)} ("번호 ""A""" bigint, 금액 numeric(38,10), 날짜 date, 시각 timestamp(6), 세계시각 timestamptz, 참 boolean, 그림 bytea, 자료 jsonb, 빈칸 text)`);
    await db.query(`COMMENT ON TABLE erp.${db.escapeIdentifier(odd)} IS '이상한 표'`);
    await db.query(`INSERT INTO erp.${db.escapeIdentifier(odd)} VALUES (9007199254740993, 12345678901234567890.0123456789, '2026-03-01', '2026-03-01 23:59:59.123456', '2026-03-01 00:00:00+09', true, '\\x00ff', '{"a": [1]}', NULL)`);
    await db.query('GRANT SELECT ON ALL TABLES IN SCHEMA erp TO reader');
    await withOpen('postgres', base, PASS, async (s) => {
      const t = (await s.tables()).find((x) => x.name === odd);
      assert.deepEqual([t?.label, t?.kind], ['이상한 표', 'table']);
      const [r] = await all(s, odd);
      assert.deepEqual({ ...r, 그림: Buffer.from(r.그림 as Uint8Array).toString('hex') }, { '번호 "A"': '9007199254740993', 금액: '12345678901234567890.0123456789', 날짜: '2026-03-01', 시각: '2026-03-01 23:59:59.123456', 세계시각: '2026-02-28 10:00:00-05', 참: true, 그림: '00ff', 자료: '{"a": [1]}', 빈칸: null });
      const cols = await s.columns(odd);
      assert.deepEqual(cols.slice(0, 2).map((c) => [c.name, c.type, c.sample]), [['번호 "A"', 'bigint', ['9007199254740993']], ['금액', 'numeric(38,10)', ['12345678901234567890.0123456789']]]);
      assert.equal((await all(s, odd, { where: [{ column: '빈칸', op: 'in', value: [''] }, { column: '시각', op: '>=', value: '2026-03-01 23:59:59.123456' }] })).length, 1);
      assert.equal(await s.count(odd, [{ column: '날짜', op: '>', value: '2026-03-01' }]), 0);
      await assert.rejects(s.columns('pg_authid'), /표가 없거나 읽을 권한이 없습니다/);
      await assert.rejects(all(s, `${odd}" UNION SELECT`), /표가 없거나/);
      await assert.rejects(all(s, odd, { columns: ['1; DROP TABLE x'] }), /열이 없습니다/);
      await assert.rejects(s.count(odd, [{ column: '날짜', op: '>', value: '가나다' }]), /값의 형식/);
      assert.equal(await s.count(odd, null), 1, '오류 뒤에도 접속을 계속 쓴다');
    });
  });

  test('큰 표를 나눠 읽고 도중에 멈춰도 다시 읽는다', async () => {
    await db.query("CREATE TABLE erp.big AS SELECT i AS id, 'x' || i AS v FROM generate_series(1, 30000) i; ANALYZE erp.big; GRANT SELECT ON erp.big TO reader");
    await withOpen('postgres', base, PASS, async (s) => {
      let [n, parts] = [0, 0];
      for await (const r of s.read('big', { batch: 7000 })) { n += r.length; parts += 1; assert.ok(r.length <= 7000); }
      assert.deepEqual([n, parts, await s.count('big', null), (await s.tables()).find((t) => t.name === 'big')?.rows], [30000, 5, 30000, 30000]);
      for await (const _ of s.read('big', { batch: 10 })) break;
      assert.equal((await all(s, 'big', { limit: 15, batch: 10 })).length, 15);
    });
  });

  test('원천에 쓰지 않는다', async () => {
    await db.query(`CREATE TABLE erp.log (n int); CREATE FUNCTION erp.touch() RETURNS int LANGUAGE sql AS 'INSERT INTO erp.log VALUES (1) RETURNING n'; CREATE VIEW erp.sneaky AS SELECT erp.touch() AS n; GRANT ALL ON ALL TABLES IN SCHEMA erp TO reader`);
    await withOpen('postgres', base, PASS, async (s) => { await assert.rejects(all(s, 'sneaky'), /원천을 읽기만 합니다/); });
    assert.equal((await db.query('SELECT count(*)::int AS n FROM erp.log')).rows[0].n, 0);
  });

  test('증분 기준값 뒤의 자료만 읽는다', async () => {
    await db.query("CREATE TABLE erp.pay (id text, at timestamp(6), amt numeric(20,2)); INSERT INTO erp.pay VALUES ('A', '2026-12-01 10:00:00.5', 100), ('B', '2026-12-02 10:00:00.25', 200); GRANT SELECT ON erp.pay TO reader");
    const a = testApp({ drivers });
    const id = (await a.call('admin', 'POST', '/api/connectors', { entity_code: 'KR10', name: '지급', kind: 'postgres', config: base, secret: PASS })).json.id;
    await a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings: [{ target: 'payments', source: 'pay', mode: 'append', watermarkColumn: 'at', enabled: true, columns: { payment_id: { from: ['id'] }, vendor_id: { value: 'V1' }, paid_at: { from: ['at'] }, amount: { from: ['amt'] }, currency: { value: 'KRW' }, amount_krw: { from: ['amt'] } } }] });
    const sync = async () => (await a.lines('admin', 'POST', `/api/connectors/${id}/sync`, {})).events.at(-1).run;
    assert.equal((await sync()).error, null);
    await db.query("INSERT INTO erp.pay VALUES ('C', '2026-12-02 10:00:00.75', 300), ('OLD', '2025-01-01', 1)");
    const second = await sync();
    assert.deepEqual([second.error, second.tables[0].read], [null, 2]);
    assert.deepEqual(a.mart.all<{ payment_id: string }>('SELECT payment_id FROM payments ORDER BY 1').map((r) => r.payment_id), ['A', 'B', 'C']);
  });

  test('접속하지 못한 까닭을 고칠 수 있는 말로 알린다', async () => {
    await fails('postgres', base, 'wrong-secret', /사용자 이름과 비밀번호를 확인/);
    await fails('postgres', { ...base, database: '없는DB' }, PASS, /'없는DB'에 접속하지 못했습니다/);
    await fails('postgres', { ...base, port: await freePort() }, PASS, /접속을 받지 않습니다/);
    await fails('postgres', { ...base, host: 'no-such-host.invalid' }, PASS, /서버를 찾지 못했습니다/);
    await db.query('CREATE TABLE other.hidden (n int); CREATE TABLE erp.closed (n int)');
    await withOpen('postgres', { ...base, schema: '' }, PASS, async (s) => {
      const names = (await s.tables()).map((t) => t.name);
      assert.ok(names.includes('erp.big') && !names.includes('other.hidden') && !names.includes('erp.closed'));
      assert.equal((await all(s, 'erp.big', { limit: 1 })).length, 1);
      // 목록을 본 뒤에 권한을 거둬도 까닭을 알린다
      await db.query('REVOKE ALL ON erp.big FROM reader');
      await assert.rejects(all(s, 'erp.big'), /조회\(SELECT\) 권한/);
    });
  });

  test('암호화 접속은 인증서를 확인한다', async () => {
    await fails('postgres', { ...base, tls: '켬' }, PASS, /인증서를 확인하지 못했습니다/);
    await fails('postgres', { ...base, tls: '켬', ca }, PASS, /인증서를 확인하지 못했습니다/); // 인증서에 적힌 이름은 localhost인데 IP로 접속했다
    for (const c of [{ ...base, tls: '켬(인증서 확인 안 함)' }, { ...base, tls: '켬', host: 'localhost', ca }]) await withOpen('postgres', c, PASS, async (s) => { assert.match((await s.ping()).version!, /^PostgreSQL 16/); });
  });
});

describe('MariaDB', { skip: !existsSync(MARIA) || !canRun(MARIA) }, () => {
  let dir = '';
  let server: ChildProcess | undefined;
  let db: mysql.Connection;
  let base: ConnectorConfig;
  let ca = '';
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rm-my-'));
    const data = join(dir, 'data');
    // mariadb-install-db가 하는 일을 직접 한다. 그 스크립트는 다른 꾸러미의 프로그램까지 찾는다
    mkdirSync(join(data, 'mysql'), { recursive: true });
    run(MARIA, ['--no-defaults', '--bootstrap', `--datadir=${data}`, '--innodb-flush-log-at-trx-commit=0'], ['use mysql;', ...['mysql_system_tables', 'mysql_performance_tables', 'mysql_system_tables_data'].map((f) => readFileSync(`/usr/share/mysql/${f}.sql`, 'utf8'))].join('\n'));
    const c = certificate(dir);
    ca = readFileSync(c.cert, 'utf8');
    const port = await freePort();
    server = start(MARIA, ['--no-defaults', `--datadir=${data}`, `--port=${port}`, '--bind-address=127.0.0.1', `--socket=${join(dir, 's')}`, `--pid-file=${join(dir, 'pid')}`, '--sql-mode=', '--skip-log-bin', '--innodb-flush-log-at-trx-commit=0', '--log-bin-trust-function-creators=1', `--ssl-cert=${c.cert}`, `--ssl-key=${c.key}`]);
    db = await ready(() => mysql.createConnection({ host: '127.0.0.1', port, user: 'root', charset: 'utf8mb4' }));
    await db.query('CREATE DATABASE erp CHARACTER SET utf8mb4');
    await db.query('CREATE DATABASE other');
    await db.query("CREATE USER reader@'%' IDENTIFIED BY ?", [PASS]);
    await db.query("GRANT SELECT, INSERT, EXECUTE ON erp.* TO reader@'%'");
    await db.query('USE erp');
    base = { host: '127.0.0.1', port, database: 'erp', user: 'reader', tls: '끔' };
  });
  after(async () => { await db?.end().catch(() => {}); await stop(server, dir, 'SIGTERM'); });

  test('SAP 모양 표를 자동으로 이어 그대로 가져온다', async () => {
    const a = testApp({ drivers });
    await fillSap(a, (sql, p) => db.query(sql, p), (s) => mysql.escapeId(s, true), () => '?');
    await roundTrip(a, 'mysql', base);
  });

  test('값의 형식과 이상한 이름, 다른 문자 집합을 그대로 읽는다', async () => {
    const odd = "거래`; DROP TABLE x; --\"' ?";
    await db.query(`CREATE TABLE ${mysql.escapeId(odd, true)} (번호 bigint unsigned, 금액 decimal(38,10), 날짜 date, 시각 datetime(6), 빈날짜 date, 참 tinyint(1), 그림 varbinary(10), 이름 varchar(50) CHARACTER SET euckr COMMENT '거래처 이름', 빈칸 varchar(5)) COMMENT '이상한 표'`);
    await db.query(`INSERT INTO ${mysql.escapeId(odd, true)} VALUES (18446744073709551615, 12345678901234567890.0123456789, '2026-03-01', '2026-03-01 23:59:59.123456', '0000-00-00', 1, x'00ff', '한빛정밀', NULL)`);
    await withOpen('mysql', base, PASS, async (s) => {
      const t = (await s.tables()).find((x) => x.name === odd);
      assert.deepEqual([t?.label, t?.kind], ['이상한 표', 'table']);
      const [r] = await all(s, odd);
      assert.deepEqual({ ...r, 그림: Buffer.from(r.그림 as Uint8Array).toString('hex') }, { 번호: '18446744073709551615', 금액: '12345678901234567890.0123456789', 날짜: '2026-03-01', 시각: '2026-03-01 23:59:59.123456', 빈날짜: '0000-00-00', 참: 1, 그림: '00ff', 이름: '한빛정밀', 빈칸: null });
      assert.equal((await s.columns(odd)).find((c) => c.name === '이름')?.label, '거래처 이름');
      assert.equal(await s.count(odd, [{ column: '빈칸', op: 'in', value: [''] }, { column: '이름', op: 'in', value: ['한빛정밀'] }, { column: '시각', op: '>=', value: '2026-03-01 23:59:59.123456' }]), 1);
      await assert.rejects(all(s, 'mysql.user'), /표가 없거나 읽을 권한이 없습니다/);
      await assert.rejects(all(s, odd, { columns: ['1; DROP TABLE x'] }), /열이 없습니다/);
    });
  });

  test('큰 표를 나눠 읽고 도중에 멈춰도 닫힌다', async () => {
    await db.query("CREATE TABLE big AS SELECT seq AS id, concat('x', seq) AS v FROM seq_1_to_30000");
    await withOpen('mysql', base, PASS, async (s) => {
      let n = 0;
      for await (const r of s.read('big', { batch: 7000 })) { n += r.length; assert.ok(r.length <= 7000); }
      assert.deepEqual([n, await s.count('big', null), (await all(s, 'big', { limit: 15, batch: 10 })).length], [30000, 30000, 15]);
      for await (const _ of s.read('big', { batch: 10 })) break;
      assert.equal((await all(s, 'big', { limit: 15, batch: 10 })).length, 15);
    });
    const from = Date.now();
    await withOpen('mysql', base, PASS, async (s) => { for await (const _ of s.read('big', { batch: 10 })) break; });
    assert.ok(Date.now() - from < 3000);
  });

  test('원천에 쓰지 않는다', async () => {
    await db.query('CREATE TABLE log (n int)');
    await db.query('CREATE FUNCTION touch() RETURNS int BEGIN INSERT INTO log VALUES (1); RETURN 1; END');
    await db.query('CREATE SQL SECURITY INVOKER VIEW sneaky AS SELECT touch() AS n');
    await withOpen('mysql', base, PASS, async (s) => { await assert.rejects(all(s, 'sneaky'), /원천을 읽기만 합니다/); });
    assert.equal(((await db.query('SELECT count(*) AS n FROM log'))[0] as { n: number }[])[0].n, 0);
  });

  test('접속하지 못한 까닭을 고칠 수 있는 말로 알린다', async () => {
    await fails('mysql', base, 'wrong-secret', /사용자 이름과 비밀번호를 확인/);
    await fails('mysql', { ...base, database: '없는DB' }, PASS, /'없는DB'에 접속하지 못했습니다/);
    await fails('mysql', { ...base, database: 'other' }, PASS, /'other'에 접속하지 못했습니다/);
    await fails('mysql', { ...base, port: await freePort() }, PASS, /접속을 받지 않습니다/);
    await fails('mysql', { ...base, host: 'no-such-host.invalid' }, PASS, /서버를 찾지 못했습니다/);
  });

  test('암호화 접속은 인증서를 확인한다', async () => {
    await fails('mysql', { ...base, host: 'localhost', tls: '켬' }, PASS, /인증서를 확인하지 못했습니다/);
    await fails('mysql', { ...base, tls: '켬', ca }, PASS, /IP 대신 인증서에 적힌 이름/);
    for (const c of [{ ...base, tls: '켬(인증서 확인 안 함)' }, { ...base, tls: '켬', host: 'localhost', ca }]) await withOpen('mysql', c, PASS, async (s) => { assert.match((await s.ping()).version!, /^MariaDB/); });
  });
});

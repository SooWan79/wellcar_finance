import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createApp } from '../src/core/api/app.ts';
import { treeOf } from '../src/core/api/kit.ts';
import { ApiError } from '../src/core/context.ts';
import type { Settings } from '../src/core/api/contract.ts';
import { announce } from '../src/core/services/notify.ts';
import type { PreviewJob } from '../src/core/services/preview.ts';
import { openNodeDb } from '../src/core/db/node.ts';
import { GuardError } from '../src/core/ask/sqlguard.ts';
import { backupFiles } from '../src/server/backup.ts';
import { QueryRunner, detectRunner, previewRunner, runDetect } from '../src/server/children.ts';
import { hashPassword, loadKey, sealer, verifyPassword } from '../src/server/crypto.ts';
import { weakPassword } from '../src/core/auth/password.ts';
import { serverAuth } from '../src/server/auth.ts';
import { isDue, nextTry, startScheduler } from '../src/server/scheduler.ts';
import { postWebhook } from '../src/server/webhook.ts';
import { testApp } from './helpers/app.ts';
import { getSetting, setSetting } from '../src/core/sys/schema.ts';
import { nowKst } from '../src/core/time.ts';
import { fixture } from './helpers/fixture.ts';
import { writeFileSync } from 'node:fs';

const dir = mkdtempSync(join(tmpdir(), 'rm-server-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/** 시험 자료를 파일로 옮겨 작업 프로세스가 열 수 있게 한다. 앞 시험의 프로세스가 아직 닫는 중일 수 있어 폴더를 따로 쓴다 */
function files() {
  const f = fixture();
  const own = mkdtempSync(join(dir, 'db-'));
  const [mart, sys] = [join(own, 'mart.db'), join(own, 'system.db')];
  writeFileSync(mart, f.mart.bytes());
  writeFileSync(sys, f.sys.bytes());
  openNodeDb(mart).close(); // WAL로 바꿔 둔다
  openNodeDb(sys).close();
  return { mart, sys };
}

test('사용자 SQL은 다른 프로세스에서 돌고, 오래 걸리면 끊긴 뒤에도 다시 답한다', async () => {
  const q = new QueryRunner({ mart: files().mart, size: 1, timeoutMs: 5000 });
  try {
    const r = await q.run('SELECT count(*) AS n FROM entities', { codes: ['KR10'] });
    assert.deepEqual(r.rows, [[1]]);
    await assert.rejects(q.run('SELECT nope FROM entities', { codes: ['KR10'] }), (e: Error) => e instanceof GuardError && /nope 열이 없습니다/.test(e.message));
    const slow = 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 900000000) SELECT count(*) FROM c';
    const t = Date.now();
    await assert.rejects(q.run(slow, { codes: ['KR10'], timeoutMs: 400 }), /시간이 너무 오래 걸려/);
    assert.ok(Date.now() - t < 3000);
    const again = await Promise.all([1, 2, 3].map(() => q.run('SELECT 1 AS one FROM entities', { codes: ['HQ01'] })));
    assert.equal(again.length, 3);
  } finally { q.close(); }
});

test('탐지는 작업 프로세스에서 차례로 돌고 진행 상황을 알려 준다', async () => {
  const d = detectRunner(files());
  try {
    const events: string[] = [];
    const [a, b] = await Promise.all([d.run({ opts: { trigger: '직접 실행' }, frozenDay: '2026-12-24' }, (e) => events.push(e.t)), d.run({ opts: { trigger: '예약' }, frozenDay: '2026-12-24' })]);
    assert.equal(a.status, '완료');
    assert.notEqual(a.id, b.id);
    assert.ok(events.includes('progress') && events.at(-1) === 'done');
    assert.equal(a.started_at.slice(0, 10), '2026-12-24');
  } finally { d.close(); }
});

test('점검하던 프로그램이 죽거나 너무 오래 걸리면 누가 시작했든 기록이 곧바로 실패가 된다', async () => {
  const f = files();
  const sys = openNodeDb(f.sys);
  const last = () => sys.get<{ status: string; error: string | null }>('SELECT status, error FROM detect_runs ORDER BY rowid DESC')!;
  const now = () => '2026-12-24 10:00:00';
  // 끝나지 않는 지표를 넣어 두고, 그 지표를 계산하는 동안 끄거나 기다린다
  const stuck = `INSERT INTO custom_indicators (id, name, process, sql, severity, entities) VALUES ('USR-99', '끝나지 않는 지표', 'P2P', 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 9000000000) SELECT count(*) AS n FROM c', 2, '["*"]')`;
  sys.run(stuck);
  const d = detectRunner(f);
  try {
    const pid = (): number => (d as unknown as { child: { pid: number } | null }).child!.pid;
    const died = runDetect({ sys, now }, d, { opts: { trigger: '예약' }, frozenDay: '2026-12-24' }, (e) => { if (e.t === 'progress' && e.label === '끝나지 않는 지표') process.kill(pid(), 'SIGKILL'); });
    await assert.rejects(died, /도중에 멈췄습니다/);
    assert.deepEqual({ ...last() }, { status: '실패', error: '점검하던 프로그램이 도중에 멈췄습니다. 다시 실행해 주세요.' });
    sys.run("DELETE FROM custom_indicators WHERE id = 'USR-99'");
    assert.equal((await runDetect({ sys, now }, d, { opts: { trigger: '예약' }, frozenDay: '2026-12-24' })).status, '완료', '바로 다시 돌릴 수 있다');
  } finally { d.close(); }
  sys.run(stuck);
  const slow = detectRunner(f, 6000);
  try {
    await assert.rejects(runDetect({ sys, now }, slow, { opts: { trigger: '예약' }, frozenDay: '2026-12-24' }), /'끝나지 않는 지표' 단계에서 멈췄습니다/);
    assert.equal(last().status, '실패');
  } finally { slow.close(); sys.close(); }
});

test('저장하기 전의 계산은 다른 프로세스가 맡고, 오래 걸리면 끊는다', async () => {
  const f = files();
  const t = testApp();
  const user: PreviewJob['user'] = { id: 'risk', login: 'risk', name: '리스크팀', role: 'risk', scope: ['*'], active: true };
  const job: PreviewJob = { kind: 'indicator', tree: treeOf(t.ctx), user, id: 'HRM-03', entity: 'KR10', patch: { params: { hours: 30 } } };
  const p = previewRunner(f);
  try {
    const r = await p.run({ job, frozenDay: '2026-12-24' });
    assert.deepEqual([r.before.count, r.after.count, r.sample], [0, 0, []]);
    assert.equal((await p.run({ job: { ...job, kind: 'detector', id: 'AI-PAY', patch: { params: { cut: 60 } } }, frozenDay: '2026-12-24' })).after.count, 0);
    // 잘못된 요청은 본체와 같은 상태 코드로 돌아온다
    await assert.rejects(p.run({ job: { ...job, id: 'NOPE-01' }, frozenDay: null }), (e: unknown) => e instanceof ApiError && e.status === 404);
    await assert.rejects(p.run({ job: { ...job, patch: { params: { hours: -3 } } }, frozenDay: null }), (e: unknown) => e instanceof ApiError && e.status === 400);
    assert.equal(openNodeDb(f.sys, { readOnly: true }).get<{ n: number }>('SELECT count(*) AS n FROM indicator_config')?.n, 0, '미리 계산은 아무것도 저장하지 않는다');
  } finally { p.close(); }
  const slow = previewRunner(f, 1);
  try { await assert.rejects(slow.run({ job, frozenDay: null }), (e: unknown) => e instanceof ApiError && e.status === 503 && /자료가 많아/.test(e.message)); } finally { slow.close(); }
});

test('비밀값은 암호화되고 열쇠가 다르면 풀리지 않는다', async () => {
  const a = sealer(loadKey(dir, ''));
  const s = a.seal('비밀번호 p@ss');
  assert.ok(!s.includes('p@ss'));
  assert.equal(a.unseal(s), '비밀번호 p@ss');
  assert.notEqual(a.seal('x'), a.seal('x'), '같은 값도 매번 다르게 저장된다');
  assert.throws(() => sealer(loadKey(dir, 'another-secret-16chars')).unseal(s), /풀 수 없습니다/);
  assert.equal(statSync(join(dir, 'secret.key')).mode & 0o777, 0o600);
  const h = await hashPassword('correct horse');
  assert.ok(await verifyPassword('correct horse', h));
  assert.ok(!(await verifyPassword('wrong', h)));
});

test('백업은 최근 것만 남긴다', async () => {
  const f = files();
  const to = join(dir, 'backups');
  for (let i = 1; i <= 4; i += 1) await backupFiles([f.mart, f.sys], to, `2026-12-0${i}`, 3);
  assert.deepEqual(readdirSync(to).sort(), ['2026-12-02', '2026-12-03', '2026-12-04']);
  assert.equal(openNodeDb(join(to, '2026-12-04', 'mart.db'), { readOnly: true }).get<{ n: number }>('SELECT count(*) AS n FROM entities')?.n, 4);
});

test('쓰다 만 백업은 남기지 않고, 온전한 백업을 밀어내지도 않는다', async () => {
  const f = files();
  const to = join(dir, 'backups-bad');
  for (const d of ['01', '02', '03']) await backupFiles([f.mart, f.sys], to, `2026-12-${d}`, 3);
  await assert.rejects(backupFiles([f.mart, join(dir, '없는 파일.db')], to, '2026-12-04', 3));
  assert.deepEqual(readdirSync(to).sort(), ['2026-12-01', '2026-12-02', '2026-12-03']);
  // 예전 판이 남긴, 파일 하나뿐인 폴더는 며칠 치에 세지 않는다
  mkdirSync(join(to, '2026-12-05'));
  writeFileSync(join(to, '2026-12-05', 'mart.db'), '');
  await backupFiles([f.mart, f.sys], to, '2026-12-06', 3);
  assert.deepEqual(readdirSync(to).sort(), ['2026-12-02', '2026-12-03', '2026-12-05', '2026-12-06']);
  // 같은 날 다시 하면 새것으로 바꾼다
  await backupFiles([f.mart, f.sys], to, '2026-12-06', 3);
  assert.deepEqual(readdirSync(join(to, '2026-12-06')).sort(), ['mart.db', 'system.db']);
});

test('예약 작업은 실패하면 한 시간 뒤에, 서버가 꺼져 끊겼으면 켜자마자 다시 한다', () => {
  const at = (now: string, t: Parameters<typeof nextTry>[3], last: string | null = '2026-12-23') => nextTry(`2026-12-24 ${now}`, '06:30', last, t, 2);
  const tried = (n: number, failed: boolean) => ({ n, at: '2026-12-24 06:30:10', failed });
  assert.equal(at('06:29:59', null), 'wait');
  assert.equal(at('06:30:00', null), 'run');
  assert.equal(at('06:31:00', tried(1, false)), 'run', '도중에 꺼졌다');
  assert.equal(at('07:30:00', tried(1, true)), 'wait');
  assert.equal(at('07:30:10', tried(1, true)), 'run');
  assert.equal(at('09:00:00', tried(2, false)), 'stop', '정한 횟수를 다 썼다');
  assert.equal(at('09:00:00', tried(1, false), '2026-12-24 06:30:10'), 'wait', '오늘 몫을 마쳤다');
  assert.equal(at('06:30:00', { ...tried(2, true), at: '2026-12-23 07:30:10' }), 'run', '어제 기록은 보지 않는다');
  // 아침에 두 번 다 실패했어도 시각을 뒤로 옮기면 옮긴 시각의 몫은 새로 센다
  assert.equal(nextTry('2026-12-24 22:31:00', '22:31', '2026-12-24 07:30:10', { ...tried(2, true), at: '2026-12-24 07:30:40' }, 2), 'run');
});

test('자동 백업이 실패하면 관리자에게 알리고, 다른 예약 작업은 그대로 한다', async () => {
  const t = testApp();
  const { ctx } = t;
  const admins = t.sys.all<{ id: string }>("SELECT id FROM users WHERE role = 'admin' AND active = 1").map((u) => u.id);
  const noted = () => t.sys.all<{ user_id: string; title: string; body: string }>("SELECT user_id, title, body FROM notifications WHERE title LIKE '%실패%' OR title LIKE '%마치지 못%' ORDER BY id");
  let clock = '2026-12-24 07:00:00';
  let detected = 0;
  let backups = 0;
  let broken = true;
  ctx.now = () => clock;
  ctx.today = () => clock.slice(0, 10);
  ctx.detect = async () => { detected += 1; return {} as Awaited<ReturnType<typeof ctx.detect>>; };
  // 켜자마자 한 번 도는 것으로 시각마다의 동작을 본다
  const tick = async (): Promise<void> => { const stop = startScheduler(ctx, { sync: async () => {}, backup: async () => { backups += 1; if (broken) throw Object.assign(new Error('database or disk is full'), { errcode: 13 }); } }); await new Promise((r) => setTimeout(r, 30)); stop(); };
  await tick();
  assert.deepEqual([backups, detected], [1, 1]);
  assert.deepEqual(noted().map((x) => x.user_id).sort(), admins.sort());
  assert.match(noted()[0].body, /저장 공간이 찼습니다/);
  await tick();
  assert.deepEqual([backups, detected], [1, 1], '한 시간이 지나야 다시 한다. 마친 점검은 또 하지 않는다');
  clock = '2026-12-24 08:00:30'; broken = false;
  await tick();
  await tick();
  assert.equal(backups, 2);
  assert.equal(getSetting(t.sys, 'job:backup', null), '2026-12-24 08:00:30');
  assert.equal(noted().length, admins.length, '알림은 되풀이하지 않는다');
});

test('서버가 켜져 있던 동안 끊긴 예약 점검은 다시 켤 때 한 번 더 한다. 없는 API 주소는 404다', { timeout: 60_000 }, async () => {
  const f = files();
  const day = nowKst().slice(0, 10);
  const sys = openNodeDb(f.sys);
  setSetting(sys, 'detectAt', '00:00');
  setSetting(sys, 'job:detect', '2026-01-01');
  setSetting(sys, 'job:detect:try', { n: 1, at: nowKst(), failed: false });
  setSetting(sys, 'job:backup', nowKst());
  sys.run("INSERT INTO detect_runs (id, started_at, trigger, scope, status, stats) VALUES ('cut', :at, '예약', '[\"*\"]', '실행중', '{}')", { at: nowKst() });
  const port = 18000 + Math.floor(Math.random() * 2000);
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(import.meta.dirname, '../src/server/main.ts')], { env: { ...process.env, RM_DEMO: '', RM_DATA_DIR: dirname(f.mart), PORT: String(port), HOST: '127.0.0.1' }, stdio: 'ignore' });
  try {
    const until = async (ok: () => boolean | Promise<boolean>): Promise<void> => { for (let i = 0; i < 300; i += 1) { if (await ok()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail('기다려도 끝나지 않습니다'); };
    await until(() => getSetting(sys, 'job:detect', '').startsWith(day));
    const runs = sys.all<{ trigger: string; status: string }>('SELECT trigger, status FROM detect_runs ORDER BY rowid').map((r) => `${r.trigger} ${r.status}`);
    assert.deepEqual(runs, ['예약 실패', '예약 완료']);
    assert.equal(getSetting<{ n: number } | null>(sys, 'job:detect:try', null)?.n, 2);
    sys.run("INSERT INTO users (id, login, name, role, scope, pass_hash, active, created_at) VALUES ('admin', 'admin', '관리자', 'admin', '[\"*\"]', :h, 1, '2026-01-01')", { h: await hashPassword('long enough 1') });
    const url = `http://127.0.0.1:${port}/api`;
    await until(() => fetch(url).then(() => true, () => false));
    const login = await fetch(`${url}/login`, { method: 'POST', headers: { 'x-requested-with': 'risk-monitor', 'content-type': 'application/json' }, body: JSON.stringify({ login: 'admin', password: 'long enough 1' }) });
    assert.equal(login.status, 200);
    const r = await fetch(`${url}/nowhere`, { headers: { cookie: login.headers.get('set-cookie')!.split(';')[0] } });
    assert.equal(r.status, 404);
    assert.equal((await r.json() as { error: { code: string } }).error.code, 'not_found');
  } finally { const gone = new Promise((ok) => p.once('exit', ok)); p.kill(); await gone; sys.close(); }
});

test('예약 시각이 지나면 하루에 한 번만 돌고, 오늘 돈 뒤에 시각을 뒤로 옮기면 그때 다시 돈다', () => {
  assert.equal(isDue('2026-12-24 06:29:59', '06:30', '2026-12-23 06:30:10'), false);
  assert.equal(isDue('2026-12-24 06:30:00', '06:30', '2026-12-23 06:30:10'), true);
  assert.equal(isDue('2026-12-24 06:30:30', '06:30', '2026-12-24 06:30:00'), false);
  assert.equal(isDue('2026-12-24 09:00:00', null, null), false);
  assert.equal(isDue('2026-12-24 22:30:59', '22:31', '2026-12-24 06:30:10'), false);
  assert.equal(isDue('2026-12-24 22:31:00', '22:31', '2026-12-24 06:30:10'), true);
  assert.equal(isDue('2026-12-24 22:31:30', '22:31', '2026-12-24 22:31:00'), false);
  assert.equal(isDue('2026-12-24 09:00:00', '05:00', '2026-12-24 06:30:10'), false, '앞으로 옮기면 내일부터다');
});

test('운영 중인 법인이 없으면 예약 점검을 한 것으로 치지 않고, 설정 화면에는 다음 점검이 언제인지 나온다', async () => {
  const t = testApp();
  const { ctx } = t;
  let clock = '2026-12-24 07:00:00';
  let broken = false;
  const ran: string[] = [];
  ctx.now = () => clock;
  ctx.today = () => clock.slice(0, 10);
  ctx.detect = async () => { ran.push(clock.slice(5, 16)); if (broken) throw new Error('자료를 읽지 못했습니다'); return {} as Awaited<ReturnType<typeof ctx.detect>>; };
  /** 그 시각에 예약 실행이 한 번 돈 뒤 화면에 나오는 다음 점검 */
  const tick = async (at: string): Promise<string | null | undefined> => {
    clock = at;
    const stop = startScheduler(ctx, { sync: async () => {} });
    await new Promise((r) => setTimeout(r, 20));
    stop();
    return (await t.call<Settings>('admin', 'GET', '/api/settings')).json.nextDetectAt;
  };
  const move = async (detectAt: string | null) => (await t.call<Settings>('admin', 'PUT', '/api/settings', { detectAt })).json.nextDetectAt;

  t.mart.run("UPDATE entities SET status = '준비'");
  assert.deepEqual([await tick('2026-12-24 07:00:00'), ran, getSetting(t.sys, 'job:detect', null)], [null, [], null]);
  // 그날 운영을 시작하면 오늘 몫을 바로 한다
  t.mart.run("UPDATE entities SET status = '운영' WHERE entity_code = 'KR10'");
  assert.deepEqual([await tick('2026-12-24 14:00:00'), ran], ['2026-12-25 06:30', ['12-24 14:00']]);
  // 시각을 오늘 안의 뒤 시각으로 옮기면 그 시각에 한 번 더 한다
  assert.equal(await move('22:31'), '2026-12-24 22:31');
  assert.deepEqual([await tick('2026-12-24 22:30:40'), ran.length], ['2026-12-24 22:31', 1]);
  assert.deepEqual([await tick('2026-12-24 22:31:10'), ran], ['2026-12-25 22:31', ['12-24 14:00', '12-24 22:31']]);
  assert.deepEqual([await tick('2026-12-24 22:31:40'), ran.length], ['2026-12-25 22:31', 2]);
  // 앞으로 옮기면 오늘은 이미 했으니 내일부터다
  assert.equal(await move('21:00'), '2026-12-25 21:00');
  assert.deepEqual([await tick('2026-12-24 23:00:00'), ran.length], ['2026-12-25 21:00', 2]);
  assert.equal(await move(null), undefined);
  // 실패하면 한 시간 뒤에 다시 한다고 말한다
  await move('05:00');
  broken = true;
  assert.equal(await tick('2026-12-25 05:00:20'), '2026-12-25 06:00:20');
});

test('웹훅으로 보내지 못하면 까닭을 관리자에게 하루에 한 번까지 알리고, 주소는 적지 않는다', async () => {
  const t = testApp();
  const { ctx } = t;
  let clock = '2026-12-24 06:31:00';
  ctx.now = () => clock;
  ctx.today = () => clock.slice(0, 10);
  t.add('risk_alerts', { alert_id: 'A-1', source: 'RULE', indicator_id: 'P2P-07', indicator_name: '계좌를 바꾼 직후 지급', process: 'P2P', severity: 4, title: '계좌를 바꾼 지 이틀 만에 지급', summary: '', event_date: '2026-12-22', detected_at: clock, updated_at: clock, amount_krw: 382_000_000, ref_type: 'payments', ref_id: 'P1', status: '신규', dedupe_key: 'k1' });
  const told = () => t.sys.all<{ who: string; kind: string; title: string; body: string; link: string }>("SELECT user_id AS who, kind, title, body, link FROM notifications ORDER BY id").map((x) => ({ ...x }));
  // 받는 쪽을 흉내 낸 서버. 주소마다 다르게 답한다
  const seen: string[] = [];
  const hook = createServer((q, r) => { q.on('data', (b) => seen.push(String(b))); if (q.url === '/hang') return; r.writeHead(q.url === '/ok' ? 200 : q.url === '/moved' ? 302 : 404, { location: '/ok' }).end(); });
  await new Promise<void>((ok) => { hook.listen(0, '127.0.0.1', ok); });
  const base = `http://127.0.0.1:${(hook.address() as AddressInfo).port}`;
  try {
    ctx.webhook = (p) => postWebhook(`${base}/ok`, p);
    await announce(ctx, clock);
    assert.deepEqual([JSON.parse(seen[0]).text, told()], ['확인이 필요한 알림 1건이 새로 생겼습니다.\n[위험] 전자: 계좌를 바꾼 지 이틀 만에 지급 (3억 8,200만 원)', []]);
    ctx.webhook = (p) => postWebhook(`${base}/secret-key`, p);
    await announce(ctx, clock);
    await announce(ctx, clock);
    assert.deepEqual(told(), [{ who: 'admin', kind: '데이터', title: '웹훅으로 보내지 못했습니다', body: '새 알림 1건을 사내 메신저로 보내지 못했습니다. 받는 쪽이 받아들이지 않았습니다(응답 코드 404). 관리의 설정에서 받을 주소를 확인해 주세요. 알림은 알림 목록에 그대로 있습니다.', link: '#admin?tab=settings' }]);
    clock = '2026-12-25 06:31:00';
    await announce(ctx, '2026-12-24 00:00:00');
    assert.equal(told().length, 2, '다음 날 또 실패하면 다시 알린다');
    await assert.rejects(postWebhook(`${base}/hang`, {}, 200), /답하지 않았습니다/);
    await assert.rejects(postWebhook(`${base}/moved`, {}), /다른 주소로 넘기고 있습니다/);
  } finally { hook.closeAllConnections(); await new Promise((ok) => { hook.close(ok); }); }
  await assert.rejects(postWebhook(`${base}/ok`, {}), /연결하지 못했습니다/);
});

test('로그인: 설정 코드, 쿠키, 실패 제한, 비밀번호 변경 뒤 다른 기기 끊기, 만료', async () => {
  const t = testApp();
  t.sys.run('DELETE FROM users');
  t.ctx.hashPassword = hashPassword;
  t.ctx.verifyPassword = verifyPassword;
  let now = Date.parse('2026-12-24T00:00:00Z');
  const app = createApp(t.ctx, serverAuth(t.ctx, { trustProxy: true, setupCode: () => 'ABCD2345', clock: () => now }));
  const call = async (method: string, path: string, body?: unknown, cookie = '', ip = '10.0.0.1') => {
    const r = await app.request(`http://rm.example${path}`, { method, headers: { 'x-requested-with': 'risk-monitor', 'content-type': 'application/json', cookie, 'x-forwarded-for': ip, 'x-forwarded-proto': 'https' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, json: await r.json() as any, cookie: (r.headers.get('set-cookie') ?? '') };
  };
  assert.equal((await call('GET', '/api/session')).json.needsSetup, true);
  assert.equal((await call('POST', '/api/setup', { code: 'NOPE', login: 'boss', name: '관리자', password: 'long enough 1' })).status, 400);
  assert.equal((await call('POST', '/api/setup', { code: 'abcd2345', login: 'boss', name: '관리자', password: 'short' })).status, 400);
  const made = await call('POST', '/api/setup', { code: 'abcd2345', login: 'boss', name: '관리자', password: 'long enough 1', groupName: '시험 그룹' });
  assert.equal(made.status, 200);
  assert.equal(made.json.groupName, '시험 그룹');
  assert.match(made.cookie, /HttpOnly/); assert.match(made.cookie, /SameSite=Lax/); assert.match(made.cookie, /Secure/);
  assert.equal((await call('POST', '/api/setup', { code: 'abcd2345', login: 'evil', name: 'x', password: 'long enough 1' })).status, 409);
  const first = made.cookie.split(';')[0];
  assert.ok(t.sys.get<{ at: string | null }>("SELECT last_login_at AS at FROM users WHERE login = 'boss'")?.at, '설정을 마치며 들어온 것도 로그인이다');
  assert.equal((await call('GET', '/api/session', undefined, first)).json.user.login, 'boss');
  assert.equal(t.sys.get('SELECT 1 FROM sessions WHERE token_hash = :t', { t: first.split('=')[1] }), undefined, '토큰 원문은 저장하지 않는다');

  for (let i = 0; i < 5; i += 1) assert.equal((await call('POST', '/api/login', { login: 'boss', password: 'wrong' }, '', '10.0.0.9')).status, 401);
  assert.equal((await call('POST', '/api/login', { login: 'boss', password: 'long enough 1' }, '', '10.0.0.9')).status, 429, '맞는 비밀번호여도 막힌 동안은 거절한다');
  now += 11 * 60_000;
  const second = (await call('POST', '/api/login', { login: 'BOSS', password: 'long enough 1' }, '', '10.0.0.9'));
  assert.equal(second.status, 200);
  const c2 = second.cookie.split(';')[0];
  // 답을 기다리지 않고 한꺼번에 보내도 한 창에 다섯 번까지만 확인해 준다
  const many = async (n: number, one: (i: number) => Promise<{ status: number }>) => (await Promise.all(Array.from({ length: n }, (_, i) => one(i)))).map((r) => r.status);
  const guesses = await many(30, (i) => call('POST', '/api/login', { login: 'boss', password: `guess ${i}` }, '', '10.0.0.77'));
  assert.deepEqual([guesses.filter((x) => x === 401).length, guesses.filter((x) => x === 429).length], [5, 25]);
  assert.deepEqual(await many(4, () => call('POST', '/api/login', { login: 'boss', password: 'long enough 1' }, '', '10.0.0.78')), [200, 200, 200, 200], '맞는 비밀번호로 여러 번 눌러도 막히지 않는다');
  assert.equal((await many(12, (i) => call('PUT', '/api/me/password', { current: `guess ${i}`, next: 'brand new pass' }, c2))).filter((x) => x === 400).length, 5);
  now += 11 * 60_000;
  assert.equal((await call('PUT', '/api/me/password', { current: 'nope', next: 'brand new pass' }, c2)).status, 400);
  assert.equal((await call('PUT', '/api/me/password', { current: 'long enough 1', next: 'brand new pass' }, c2)).status, 200);
  assert.equal((await call('GET', '/api/session', undefined, first)).json.user, null, '다른 기기는 끊긴다');
  assert.equal((await call('GET', '/api/session', undefined, c2)).json.user.login, 'boss');
  now += 13 * 3600_000;
  assert.equal((await call('GET', '/api/session', undefined, c2)).json.user, null, '쓰지 않으면 끊긴다');
  const log = JSON.stringify(t.sys.all('SELECT * FROM audit_log'));
  assert.ok(!log.includes('long enough') && !log.includes('brand new'));
});

test('역할 바꿔 보기: 가상 자료 서버에만 있고, 실제 자료 서버에는 길이 없다', async () => {
  const post = async (t: ReturnType<typeof testApp>, userId: string, cookie = '') => {
    const app = createApp(t.ctx, serverAuth(t.ctx, { trustProxy: false, setupCode: () => null }));
    const r = await app.request('http://rm.example/api/demo/user', { method: 'POST', headers: { 'x-requested-with': 'risk-monitor', 'content-type': 'application/json', cookie }, body: JSON.stringify({ userId }) });
    return { status: r.status, json: await r.json() as any, cookie: (r.headers.get('set-cookie') ?? '').split(';')[0] };
  };
  const demo = testApp();
  demo.ctx.demoData = true;
  const a = await post(demo, 'admin');
  assert.equal(a.status, 200);
  assert.equal(a.json.user.id, 'admin');
  const b = await post(demo, 'kr10', a.cookie);
  assert.equal(b.json.user.id, 'kr10');
  assert.equal(Number(demo.sys.get<{ n: number }>('SELECT count(*) AS n FROM sessions')?.n), 1, '앞 사용자의 로그인은 지운다');
  assert.equal((await post(demo, 'nobody')).status, 400);
  const real = testApp();
  real.ctx.demoData = false;
  assert.equal((await post(real, 'admin')).status, 401);
  assert.equal(Number(real.sys.get<{ n: number }>('SELECT count(*) AS n FROM sessions')?.n), 0);
});

test('쉬운 비밀번호는 받지 않는다', () => {
  assert.ok(weakPassword('1111111111'));
  assert.ok(weakPassword('boss-2026-pass', 'boss'));
  assert.equal(weakPassword('바람 부는 언덕 위 집'), null);
});

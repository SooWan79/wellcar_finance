// 점검이 끊기거나 자료가 흔들려도 알림이 저절로 사라지지 않는지, 여러 곳에서 만든 알림이 같은 규칙을 따르는지 본다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js/dist/sql-wasm-inline.js';
import type { DetectorCard } from '../src/core/api/contract.ts';
import { openNodeDb } from '../src/core/db/node.ts';
import { openSqlJsDb } from '../src/core/db/sqljs.ts';
import { bootDemo } from '../src/core/demo/boot.ts';
import { applyLive } from '../src/core/demo/live.ts';
import { LIVE_EVENTS } from '../src/core/demo/scenarios.ts';
import { CUSTOM_MAX, ownerFinder, refreshScores, runDetection } from '../src/core/detect/engine.ts';
import { publicError, treeOf } from '../src/core/api/kit.ts';
import { demoNow, demoToday } from '../src/core/time.ts';
import { stopwatch } from './helpers/clock.ts';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';

interface Alert { alert_id: string; indicator_id: string; entity_code: string; status: string; verdict: string | null; severity: number; score: number; ref_type: string; ref_id: string; evidence: string }
const alerts = (a: DemoApp, where = '1'): Alert[] => a.mart.all<Alert>(`SELECT * FROM risk_alerts WHERE ${where} ORDER BY alert_id`);
const env = (a: DemoApp) => ({ mart: a.mart, sys: a.sys, now: a.ctx.now, today: a.ctx.today, newId: a.ctx.newId });
const lastNote = (a: DemoApp, id: string): string => a.mart.get<{ note: string }>('SELECT note FROM alert_events WHERE alert_id = :id ORDER BY event_id DESC', { id })?.note ?? '';
const NEW_AI = "source = 'AI' AND status = '신규'";

test('가상 자료의 시계는 날짜를 넘기면 그날의 끝에 머문다', () => {
  const at = (kst: string) => demoNow('2026-12-24', new Date(`${kst.replace(' ', 'T')}+09:00`));
  assert.equal(at('2026-12-24 09:05:07'), '2026-12-24 09:05:07');
  assert.equal(at('2026-12-24 23:59:59'), '2026-12-24 23:59:59');
  assert.equal(at('2026-12-25 00:00:01'), '2026-12-24 23:59:59');
  assert.equal(at('2027-01-03 14:00:00'), '2026-12-24 23:59:59');
  // 아침 기록이 앞날의 것이 되지 않게 아홉 시부터 그날로 본다
  const day = (kst: string) => demoToday(new Date(`${kst.replace(' ', 'T')}+09:00`));
  assert.deepEqual(['2026-12-25 00:10:00', '2026-12-25 08:59:59', '2026-12-25 09:00:00', '2026-12-25 23:59:00'].map(day), ['2026-12-24', '2026-12-24', '2026-12-25', '2026-12-25']);
});

test('저장 공간이 찬 오류는 까닭과 할 일을 알려 준다', () => {
  const full = Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 });
  for (const e of [full, Object.assign(new Error('write'), { code: 'ENOSPC' })]) {
    assert.deepEqual(publicError(e), { status: 507, code: 'disk_full', message: '서버의 저장 공간이 찼습니다. 관리자에게 알려 주세요.' });
  }
  assert.equal(publicError(new Error('그 밖의 오류')).code, 'internal');
});

test('저장하다 공간이 차면 본래 까닭이 전해지고, 비운 뒤에는 다시 저장된다', async () => {
  const SQL = await initSqlJs();
  for (const [kind, db] of [['서버', openNodeDb(':memory:')], ['데모', openSqlJsDb(SQL)]] as const) {
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
    const pages = Number(db.get<{ page_count: number }>('PRAGMA page_count')?.page_count);
    db.exec(`PRAGMA max_page_count = ${pages + 3}`);
    const add = (n: number) => db.tx(() => { for (let i = 0; i < n; i += 1) db.tx(() => db.run('INSERT INTO t (v) VALUES (:v)', { v: 'x'.repeat(900) })); });
    assert.throws(() => add(200), (e: unknown) => publicError(e).code === 'disk_full', kind);
    assert.equal(db.get<{ n: number }>('SELECT count(*) AS n FROM t')?.n, 0, `${kind}: 쓰다 만 것이 남지 않는다`);
    db.exec(`PRAGMA max_page_count = ${pages + 5000}`);
    add(200);
    // 안쪽만 실패하면 안쪽만 되돌린다
    db.tx(() => { db.run("INSERT INTO t (v) VALUES ('밖')"); try { db.tx(() => { db.run("INSERT INTO t (v) VALUES ('안')"); throw new Error('안쪽 실패'); }); } catch { /* 이어 간다 */ } });
    assert.deepEqual(db.all<{ v: string }>("SELECT v FROM t WHERE v IN ('안', '밖')").map((r) => r.v), ['밖'], kind);
    assert.equal(db.get<{ n: number }>('SELECT count(*) AS n FROM t')?.n, 201, kind);
    db.close();
  }
});

test('새 거래를 넣고 점검해도 상관없는 AI 알림은 닫히지 않는다', { timeout: 90_000 }, async () => {
  for (const ev of LIVE_EVENTS) {
    const a = await demoApp();
    // 담당자가 아직 보지 않은 알림을 늘려 두고 본다
    a.mart.run("UPDATE risk_alerts SET status = '신규' WHERE source = 'AI' AND status <> '종결'");
    const was = new Map(alerts(a, NEW_AI).map((x) => [x.alert_id, x]));
    assert.ok(was.size > 5, '신규 AI 알림이 있어야 보는 뜻이 있다');
    const live = applyLive(a.mart, ev.id, { today: a.ctx.today(), now: a.ctx.now() });
    const run = await runDetection(env(a), { trigger: '데모', codes: [live.entity_code] });
    assert.deepEqual([run.error, run.resolved], [null, 0], ev.id);
    const now = new Map(alerts(a, "source = 'AI'").map((x) => [x.alert_id, x]));
    for (const [id, x] of was) assert.equal(now.get(id)?.status, '신규', `${ev.id}: ${id} ${x.indicator_id}`);
    a.close();
  }
});

/** 담당자가 아직 보지 않은 AI-PAY 알림 하나. 원장 번호와 문턱을 함께 볼 수 있다 */
async function withNew(): Promise<{ a: DemoApp; one: Alert }> {
  const a = await demoApp();
  const one = alerts(a, `${NEW_AI} AND ref_type NOT IN ('kri', 'vendors')`)[0];
  return { a, one };
}

test('점수가 흔들려 이번에 잡히지 않은 AI 알림은 앞의 점수로 남고, 거래가 없어지면 닫힌다', async () => {
  const { a, one } = await withNew();
  // 이번 계산에서 잡히지 않는 거래를 가리키게 한다
  const other = a.mart.get<Record<string, string>>(`SELECT * FROM ${one.ref_type} WHERE entity_code = :e ORDER BY rowid`, { e: one.entity_code })!;
  const id = String(Object.values(other)[1]);
  a.mart.run("UPDATE risk_alerts SET ref_id = :id, dedupe_key = 'moved' WHERE alert_id = :alert", { id, alert: one.alert_id });
  await runDetection(env(a), { trigger: '직접 실행', codes: [one.entity_code] });
  const kept = alerts(a, `alert_id = '${one.alert_id}'`)[0];
  assert.deepEqual([kept.status, kept.score, kept.severity], ['신규', one.score, one.severity]);
  a.mart.run("UPDATE risk_alerts SET ref_id = '없는 번호' WHERE alert_id = :alert", { alert: one.alert_id });
  await runDetection(env(a), { trigger: '직접 실행', codes: [one.entity_code] });
  const gone = alerts(a, `alert_id = '${one.alert_id}'`)[0];
  assert.deepEqual([gone.status, gone.verdict], ['종결', '조건해소']);
  assert.match(lastNote(a, one.alert_id), /원장에서 없어져/);
  a.close();
});

test('문턱을 올리면 그 아래의 새 알림만 닫히고, 미리 계산한 수와 같다', async () => {
  const { a, one } = await withNew();
  const cards = (await a.call('risk', 'GET', `/api/detectors?scope=${one.entity_code}`)).json as DetectorCard[];
  const { params } = cards.find((d) => d.meta.id === one.indicator_id)!;
  const cut = Math.min(99, one.score + 1);
  const patch = { ...params, cut };
  const p = (await a.call('risk', 'POST', `/api/detectors/${one.indicator_id}/preview`, { entity_code: one.entity_code, params: patch }));
  assert.equal(p.status, 200, JSON.stringify(p.json));
  const put = await a.call('risk', 'PUT', `/api/detectors/${one.indicator_id}/config`, { entity_code: one.entity_code, params: patch });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  // 상위 법인의 기준은 하위 법인에도 이어진다
  const codes = treeOf(a.ctx).filter((e) => e.path.includes(one.entity_code) && e.status === '운영').map((e) => e.entity_code);
  const below = alerts(a, `${NEW_AI} AND indicator_id = '${one.indicator_id}' AND entity_code IN ('${codes.join("', '")}') AND score < ${cut}`);
  const run = await runDetection(env(a), { trigger: '직접 실행', codes, only: [one.indicator_id] });
  const stats = JSON.parse(a.sys.get<{ stats: string }>('SELECT stats FROM detect_runs WHERE id = :id', { id: run.id })!.stats) as { flagged: Record<string, number> };
  assert.equal(stats.flagged[one.indicator_id] ?? 0, (p.json as { after: { count: number } }).after.count);
  assert.equal(run.resolved, below.length);
  assert.match(lastNote(a, one.alert_id), new RegExp(`알림 기준 점수를 ${cut}점으로 올려`));
  a.close();
});

test('담당자의 판단을 배워 문턱 아래로 내려간 알림은 까닭을 적고 닫는다', async () => {
  const { a, one } = await withNew();
  const { pattern } = JSON.parse(one.evidence) as { pattern: string };
  for (let i = 0; i < 4; i += 1) a.sys.run("INSERT INTO detector_feedback (detector_id, entity_code, pattern, verdict, user_id, at) VALUES (:d, :e, :p, '오탐', 'risk', :at)", { d: one.indicator_id, e: one.entity_code, p: pattern, at: a.ctx.now() });
  await runDetection(env(a), { trigger: '직접 실행', codes: [one.entity_code] });
  assert.equal(alerts(a, `alert_id = '${one.alert_id}'`)[0].status, '종결');
  assert.match(lastNote(a, one.alert_id), /판단을 배워 점수가 \d+점에서 \d+점으로 내려갔습니다/);
  a.close();
});

test('탐지기를 끄면 그 법인의 새 알림을 닫는다', async () => {
  const { a, one } = await withNew();
  assert.equal((await a.call('risk', 'PUT', `/api/detectors/${one.indicator_id}/config`, { entity_code: one.entity_code, enabled: false })).status, 200);
  await runDetection(env(a), { trigger: '직접 실행', codes: [one.entity_code] });
  assert.equal(alerts(a, `alert_id = '${one.alert_id}'`)[0].status, '종결');
  assert.match(lastNote(a, one.alert_id), /탐지기를 꺼/);
  a.close();
});

test('직접 만든 지표가 받을 수 있는 건수를 넘으면 앞의 알림을 그대로 두고 할 일을 알린다', async () => {
  const a = await demoApp();
  const c = a.sys.all<{ id: string; sql: string }>("SELECT id, sql FROM custom_indicators ORDER BY id").find((x) => alerts(a, `indicator_id = '${x.id}'`).length)!;
  const before = JSON.stringify([alerts(a, `indicator_id = '${c.id}'`), a.mart.all('SELECT * FROM kri_values WHERE indicator_id = :id', { id: c.id })]);
  a.sys.run('UPDATE custom_indicators SET sql = :sql WHERE id = :id', { id: c.id, sql: `SELECT p.entity_code, p.payment_id, p.amount_krw FROM payments p` });
  const run = await runDetection(env(a), { trigger: '직접 실행' });
  assert.ok(a.mart.get<{ n: number }>('SELECT count(*) AS n FROM payments')!.n > CUSTOM_MAX);
  assert.match(run.error ?? '', /500건을 넘어 .* 조건을 더해 지표를 다시 만들어 주세요/);
  assert.equal(JSON.stringify([alerts(a, `indicator_id = '${c.id}'`), a.mart.all('SELECT * FROM kri_values WHERE indicator_id = :id', { id: c.id })]), before);
  a.close();
});

test('한 업무에 열린 알림이 2만 건이어도 위험도 점수를 빨리 다시 센다', async () => {
  const a = await demoApp();
  const cols = Object.keys(a.mart.get<Record<string, unknown>>('SELECT * FROM risk_alerts')!);
  const row = a.mart.get<Record<string, string | number | null>>("SELECT * FROM risk_alerts WHERE status = '신규' AND entity_code = 'KR10' AND process = 'P2P'")!;
  a.mart.insertMany('risk_alerts', cols, Array.from({ length: 20_000 }, (_, i) => cols.map((c) => (c === 'alert_id' ? `B-${i}` : c === 'dedupe_key' ? `bulk-${i}` : row[c]))));
  const took = stopwatch();
  refreshScores(a.mart, a.ctx.today(), ['KR10']);
  const ms = took();
  assert.ok(ms < 700, `${Math.round(ms)}ms 걸렸습니다`);
  a.close();
});

test('증빙 대사, 직접 만든 지표, 직접 등록한 알림도 담당자가 정해진다', async () => {
  const a = await demoApp();
  assert.deepEqual(alerts(a, 'assignee_id IS NULL').map((x) => x.alert_id), []);
  const made = await a.call('risk', 'POST', '/api/alerts', { entity_code: 'VN11', title: '시험으로 등록한 알림', process: 'O2C', severity: 2, summary: '확인해 주세요.' });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  assert.equal(a.mart.get<{ u: string }>("SELECT assignee_id AS u FROM risk_alerts WHERE title = '시험으로 등록한 알림'")?.u, 'vn11');

  // 그 업무를 가장 많이 맡은 사람, 그다음 그 법인을 가장 많이 맡은 사람, 아무도 없으면 비운다
  a.sys.run("UPDATE pool_items SET owner_id = 'kr20' WHERE entity_code = 'KR10' AND risk_id LIKE 'R-P2P-%'");
  const o2c = a.sys.get<{ risk_id: string }>("SELECT risk_id FROM pool_items WHERE entity_code = 'KR10' AND risk_id LIKE 'R-O2C-%' AND status = '적용'")!.risk_id;
  a.sys.run("UPDATE pool_items SET owner_id = NULL WHERE entity_code = 'KR10' AND risk_id LIKE 'R-O2C-%' AND risk_id <> :id", { id: o2c });
  a.sys.run("UPDATE pool_items SET owner_id = NULL WHERE entity_code = 'KR10' AND risk_id = :id", { id: o2c });
  a.sys.run("UPDATE pool_items SET owner_id = NULL WHERE entity_code = 'KR20'");
  const of = ownerFinder(a.sys);
  assert.deepEqual([of('DOC-x', 'KR10', 'P2P'), of('DOC-x', 'KR10', 'O2C'), of('DOC-x', 'KR20', 'P2P'), of('DOC-x', 'IN14', 'P2P')], ['kr20', 'kr10', null, null]);
  a.sys.run("UPDATE users SET active = 0 WHERE id = 'kr20'");
  assert.equal(ownerFinder(a.sys)('DOC-x', 'KR10', 'P2P'), 'kr10', '쓰지 않는 계정에는 맡기지 않는다');
  a.close();
});

test('브라우저 데모와 서버는 만든 시각이 달라도 첫 화면의 숫자가 같다', { timeout: 90_000 }, async () => {
  const a = await demoApp();
  const SQL = await initSqlJs();
  const [mart, sys] = [openSqlJsDb(SQL), openSqlJsDb(SQL)];
  let n = 0;
  await bootDemo({ mart, sys, today: a.ctx.today(), now: () => `${a.ctx.today()} 23:59:59`, newId: (p) => { n += 1; return `${p}-${n}`; }, seal: (s) => s, hash: async (s) => s, password: null });
  for (const sql of [
    'SELECT indicator_id, entity_code, ref_type, ref_id, status, verdict, severity, score, due_date, assignee_id, amount_krw FROM risk_alerts ORDER BY dedupe_key',
    'SELECT * FROM risk_scores ORDER BY entity_code, process, score_date',
    'SELECT * FROM kri_values ORDER BY entity_code, indicator_id, month',
  ]) assert.deepEqual(mart.all(sql).map((r) => JSON.stringify(r)), a.mart.all(sql).map((r) => JSON.stringify(r)));
  a.close();
});

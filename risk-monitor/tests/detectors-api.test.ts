// AI 탐지기 설정과 숫자, 탐지 실행
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { testApp } from './helpers/app.ts';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';
import type { DetectorCard, IndicatorPreview, RunSummary } from '../src/core/api/contract.ts';
import { DETECTORS } from '../src/core/detect/catalog.ts';
import { BASE_RISKS } from '../src/core/library/index.ts';
import { stopwatch } from './helpers/clock.ts';

describe('탐지기 목록과 설정', () => {
  let a: DemoApp;
  before(async () => { a = await demoApp(); });
  after(() => a.close());
  const list = async (user: string, q = '') => (await a.call<DetectorCard[]>(user, 'GET', `/api/detectors${q}`)).json;

  for (const [user, codes] of [['admin', null], ['kr30', ['KR30']]] as [string, string[] | null][]) {
    it(`${user}: 정탐, 오탐, 열린 알림, 낮춘 유형 수가 원래 자료와 같다`, async () => {
      const cards = await list(user);
      assert.equal(cards.length, 9);
      const inScope = (e: string): boolean => !codes || codes.includes(e);
      const fb = a.sys.all<{ detector_id: string; entity_code: string; pattern: string; verdict: string; alert_id: string }>('SELECT * FROM detector_feedback').filter((f) => inScope(f.entity_code));
      const alerts = a.mart.all<{ indicator_id: string; entity_code: string; status: string }>("SELECT * FROM risk_alerts WHERE source = 'AI'").filter((x) => inScope(x.entity_code));
      const stats = JSON.parse(a.sys.get<{ stats: string }>("SELECT stats FROM detect_runs WHERE stats LIKE '%scored%' ORDER BY started_at DESC LIMIT 1")?.stats ?? '{}');
      for (const c of cards) {
        const mine = fb.filter((f) => f.detector_id === c.meta.id);
        const ids = (v: string) => new Set(mine.filter((f) => f.verdict === v).map((f) => f.alert_id)).size;
        assert.deepEqual([c.confirmed, c.dismissed], [ids('정탐'), ids('오탐')], c.meta.id);
        assert.equal(c.open, alerts.filter((x) => x.indicator_id === c.meta.id && x.status !== '종결').length, c.meta.id);
        const score = new Map<string, number>();
        for (const f of mine) { const k = `${f.entity_code}|${f.pattern}`; score.set(k, (score.get(k) ?? 0) + (f.verdict === '정탐' ? 8 : -20)); }
        assert.equal(c.muted, [...score.values()].filter((n) => n < 0).length, c.meta.id);
        assert.equal(c.scored, stats.scored[c.meta.id]);
        assert.ok(c.lastRunAt);
      }
      assert.ok(cards.some((c) => c.flagged > 0));
    });
  }

  it('지표와 같은 규칙으로 바꾸고 되돌린다', async () => {
    const put = (user: string, id: string, b: unknown) => a.call(user, 'PUT', `/api/detectors/${id}/config`, b);
    for (const [b, status] of [[{ params: { cut: 101 } }, 400], [{ params: { cut: 'x' } }, 400], [{ params: { nope: 1 } }, 400], [{ params: { cut: 80.5 } }, 400]] as const) assert.equal((await put('risk', 'AI-PAY', { entity_code: 'KR30', ...b })).status, status, JSON.stringify(b));
    assert.equal((await put('risk', 'P2P-03', { entity_code: 'KR30', enabled: false })).status, 404);
    assert.equal((await put('risk', 'constructor', { entity_code: 'KR30', enabled: false })).status, 404);
    assert.equal((await put('kr30', 'AI-PAY', { entity_code: 'KR30', enabled: false })).status, 403);
    assert.equal((await put('audit', 'AI-PAY', { entity_code: 'KR30', enabled: false })).status, 403);
    assert.equal((await put('kr10', 'AI-PAY', { entity_code: '*', enabled: false })).status, 403);
    assert.equal((await put('kr10', 'AI-PAY', { entity_code: 'KR30', enabled: false })).status, 403);
    const was = (await list('risk')).find((c) => c.meta.id === 'AI-PAY');
    const r = await put('kr10', 'AI-PAY', { entity_code: 'KR10', params: { cut: 90 } });
    const at = (c: DetectorCard, e: string) => c.entities?.find((x) => x.entity_code === e);
    assert.deepEqual([at(r.json, 'KR10')?.params.cut, at(r.json, 'VN11')?.params.cut, at(r.json, 'VN11')?.overridden, r.json.basis], [90, 90, false, 'KR10']);
    const off = await put('risk', 'AI-PAY', { entity_code: 'KR30', enabled: false });
    assert.equal(off.json.enabled, (was?.enabled ?? 0) - 1);
    assert.match(String(a.sys.get<{ detail: string }>("SELECT detail FROM audit_log WHERE action = '탐지기 기준 변경' ORDER BY id DESC LIMIT 1")?.detail), /켜짐에서 꺼짐으로/);
    for (const e of ['KR10', 'KR30']) await put('risk', 'AI-PAY', { entity_code: e, reset: true });
    assert.deepEqual((await list('risk')).find((c) => c.meta.id === 'AI-PAY'), was);
  });

  it('그룹 공통 값은 누구에게나 보이고, 모든 법인을 맡은 사람만 고칠 수 있다', async () => {
    const pay = async (user: string) => (await list(user)).find((c) => c.meta.id === 'AI-PAY')?.common;
    const [risk, kr10, kr30, audit] = await Promise.all(['risk', 'kr10', 'kr30', 'audit'].map(pay));
    assert.deepEqual([risk, kr10, kr30, audit].map((c) => c?.canEdit), [true, false, false, false]);
    assert.equal(risk?.overridden, false);
    await a.call('risk', 'PUT', '/api/detectors/AI-PAY/config', { entity_code: '*', enabled: false, params: { cut: 90 } });
    const now = await pay('kr30');
    assert.deepEqual([now?.enabled, now?.params.cut, now?.overridden], [false, 90, true]);
    await a.call('risk', 'PUT', '/api/detectors/AI-PAY/config', { entity_code: '*', reset: true });
    assert.deepEqual(await pay('risk'), risk);
  });

  it('권한 밖 법인을 고르면 막고 150ms 안에 답한다', async () => {
    assert.equal((await a.call('kr30', 'GET', '/api/detectors?scope=KR40')).status, 403);
    for (const path of ['/api/detectors', '/api/detectors/performance', '/api/runs']) {
      const t = stopwatch();
      assert.equal((await a.call('admin', 'GET', path)).status, 200);
      assert.ok(t() < 150, path);
    }
  });
});

describe('민감도를 바꾸기 전의 미리 보기', () => {
  for (const [id, entity, patch] of [['AI-PAY', '*', { params: { cut: 60 } }], ['AI-JNL', 'KR10', { params: { cut: 55 } }], ['AI-CRD', '*', { params: { cut: 95 } }], ['AI-TXT', 'KR40', { enabled: false }]] as [string, string, Record<string, unknown>][]) {
    it(`${id} ${entity} ${JSON.stringify(patch)}: 저장하고 탐지했을 때와 같다`, async () => {
      assert.ok(DETECTORS.some((d) => d.id === id), `없는 탐지기: ${id}`);
      const a = await demoApp();
      const state = () => JSON.stringify([a.sys.all('SELECT * FROM indicator_config'), a.mart.get('SELECT count(*) AS n, max(updated_at) AS m FROM risk_alerts'), a.sys.get('SELECT count(*) AS n FROM audit_log'), a.sys.all('SELECT * FROM detector_feedback')]);
      const reach = entity === '*' ? 'SELECT entity_code FROM entities' : `SELECT entity_code FROM entities WHERE entity_code = '${entity}' OR parent_code = '${entity}'`;
      // 처리를 끝낸 알림은 기준이 바뀌어도 이력으로 남으므로, 비워 놓고 새로 탐지한 결과와 견준다
      const detected = async () => {
        a.mart.run(`DELETE FROM risk_alerts WHERE indicator_id = '${id}'`);
        assert.equal((await a.lines('admin', 'POST', '/api/runs', { only: [id] })).events.at(-1).summary.status, '완료');
        return Number(a.mart.get<{ n: number }>(`SELECT count(*) AS n FROM risk_alerts WHERE indicator_id = '${id}' AND entity_code IN (${reach})`)?.n);
      };
      const kept = state();
      const p = (await a.call<IndicatorPreview>('admin', 'POST', `/api/detectors/${id}/preview`, { entity_code: entity, ...patch })).json;
      assert.equal(state(), kept, '미리 계산이 자료를 바꿨습니다');
      assert.equal(p.after.count, p.before.count + (p.added ?? 0) - (p.removed ?? 0));
      assert.ok(p.sample.length <= 8 && p.sample.length > 0);
      const rank = p.sample.map((s) => (s.fresh ? 0 : s.gone ? 1 : 2));
      assert.deepEqual(rank, [...rank].sort(), '새로 잡히는 건, 빠지는 건, 그대로인 건 순서로 보인다');
      const was = await detected();
      assert.equal((await a.call('admin', 'PUT', `/api/detectors/${id}/config`, { entity_code: entity, ...patch })).status, 200);
      assert.deepEqual([p.before.count, p.after.count], [was, await detected()]);
      assert.notEqual(p.before.count, p.after.count, '기준을 바꿨는데 결과가 같아 시험이 되지 않습니다');
      a.close();
    });
  }

  it('저장할 때와 똑같이 막는다', async () => {
    const a = testApp();
    const send = async (user: string, id: string, b: unknown) => (await a.call(user, 'POST', `/api/detectors/${id}/preview`, b)).status;
    assert.equal(await send('risk', 'AI-PAY', { entity_code: 'KR10', params: { cut: 101 } }), 400);
    assert.equal(await send('risk', 'NOPE', { entity_code: 'KR10', params: { cut: 70 } }), 404);
    assert.equal(await send('kr10', 'AI-PAY', { entity_code: 'KR10', params: { cut: 70 } }), 403);
    assert.equal(await send('audit', 'AI-PAY', { entity_code: 'KR10', params: { cut: 70 } }), 403);
    assert.equal(await send('risk', 'AI-PAY', { entity_code: 'KR10', params: { cut: 70 } }), 200);
  });
});

describe('탐지 실행', () => {
  it('진행 상황을 흘려 보내고 기록과 감사 이력을 남긴다', async () => {
    const a = testApp();
    const r = await a.lines<{ t: string; summary?: { status: string } }>('risk', 'POST', '/api/runs', { codes: ['KR10'] });
    assert.equal(r.status, 200);
    assert.equal(r.events.filter((e) => e.t === 'done').length, 1);
    assert.equal(r.events.at(-1)?.summary?.status, '완료');
    const runs = (await a.call('risk', 'GET', '/api/runs')).json;
    assert.deepEqual([runs.length, runs[0].status, runs[0].trigger, runs[0].by_name], [1, '완료', '직접 실행', '리스크팀']);
    assert.match(String(a.sys.get<{ scope: string }>('SELECT scope FROM detect_runs')?.scope), /KR10/);
    assert.equal(a.sys.all("SELECT 1 FROM audit_log WHERE action = '탐지 실행'").length, 1);
  });

  it('가리키던 자료가 없어져 닫은 알림을 점검 결과와 기록에 따로 센다', async () => {
    const a = testApp();
    a.sys.run("INSERT INTO pool_items (entity_code, risk_id, status) SELECT 'KR10', value, '적용' FROM json_each(:ids)", { ids: JSON.stringify(BASE_RISKS.filter((r) => r.indicators.includes('P2P-06')).map((r) => r.id)) });
    a.add('payments', ...['P1', 'P2'].map((payment_id) => ({ payment_id, vendor_id: 'V1', paid_at: '2026-12-10 10:00:00', amount_krw: 5_000_000, created_by: 'E1', approved_by: 'E1' })));
    const run = async () => (await a.lines<{ t: string; summary?: RunSummary }>('risk', 'POST', '/api/runs', { only: ['P2P-06'] })).events.at(-1)!.summary!;
    assert.equal((await run()).created, 2);
    a.mart.run("DELETE FROM payments WHERE payment_id = 'P1'");
    a.mart.run("UPDATE payments SET approved_by = 'E2' WHERE payment_id = 'P2'");
    const s = await run();
    assert.deepEqual([s.resolved, s.lost], [2, 1]);
    assert.deepEqual((await a.call<RunSummary[]>('risk', 'GET', '/api/runs')).json.map((r) => [r.resolved, r.lost]).sort(), [[0, 0], [2, 1]]);
  });

  it('일부 법인만 점검한 기록은 어디였는지 적고, 탐지기에는 그룹 전체를 점검한 때와 그때의 건수를 함께 적는다', async () => {
    const a = testApp();
    const seed = (id: string, at: string, scope: string[], scored: number) => a.sys.run("INSERT INTO detect_runs (id, started_at, finished_at, trigger, scope, status, stats) VALUES (:id, :at, :at, '예약', :scope, '완료', :stats)", { id, at, scope: JSON.stringify(scope), stats: JSON.stringify({ scored: { 'AI-PAY': scored } }) });
    const card = async () => { const c = (await a.call<DetectorCard[]>('risk', 'GET', '/api/detectors')).json.find((x) => x.meta.id === 'AI-PAY')!; return [c.lastRunAt, c.scored]; };
    seed('r1', '2026-12-24 08:00:00', ['KR10', 'VN11'], 3);
    assert.deepEqual(await card(), [null, 0], '일부만 점검한 것을 그룹 전체라고 하지 않는다');
    seed('r0', '2026-12-24 06:30:12', ['*'], 120);
    assert.deepEqual(await card(), ['2026-12-24 06:30:12', 120]);
    const where = async (user: string) => (await a.call<RunSummary[]>(user, 'GET', '/api/runs')).json.map((r) => r.where);
    assert.deepEqual(await where('risk'), ['전자, 전자 베트남', undefined]);
    // 볼 수 없는 법인의 이름은 적지 않는다
    assert.deepEqual(await where('vn11'), ['법인 2곳', undefined]);
    a.sys.run("UPDATE detect_runs SET scope = '[\"KR30\"]' WHERE id = 'r1'");
    assert.deepEqual(await where('vn11'), ['다른 법인 1곳', undefined]);
  });

  it('권한과 잘못된 입력을 막는다', async () => {
    const a = testApp();
    a.sys.run(`INSERT INTO users (id, login, name, role, scope, active, created_at) VALUES ('part', 'part', '전자 리스크', 'risk', '["KR10"]', 1, '2026-01-01')`);
    const post = async (u: string, b: unknown) => (await a.call(u, 'POST', '/api/runs', b)).status;
    for (const u of ['kr10', 'audit', 'vn11']) assert.equal(await post(u, {}), 403, u);
    assert.equal(await post('part', { codes: ['KR30'] }), 403);
    assert.equal(await post('part', { codes: ['ZZ99'] }), 403);
    assert.equal(await post('risk', { codes: [] }), 400);
    assert.equal(await post('risk', { codes: 'KR10' }), 400);
    assert.equal(await post('risk', { only: ['NOPE-01'] }), 404);
    assert.equal(a.sys.all('SELECT 1 FROM detect_runs').length, 0);
    assert.equal(await post('part', {}), 200);
    const scope = JSON.parse(a.sys.get<{ scope: string }>('SELECT scope FROM detect_runs')?.scope ?? '[]');
    assert.deepEqual([...scope].sort(), ['KR10', 'VN11']);
  });

  it('도는 동안 다시 누르면 409이고, 끝나거나 실패하면 다시 돌릴 수 있다', async () => {
    const a = testApp();
    const real = a.ctx.detect;
    let release = (): void => {};
    a.ctx.detect = (o) => new Promise((ok, no) => { release = () => { real(o).then(ok, no); }; });
    const first = a.lines('risk', 'POST', '/api/runs', {});
    await new Promise((r) => setTimeout(r, 20));
    const second = await a.call('risk', 'POST', '/api/runs', {});
    assert.equal(second.status, 409);
    assert.match(second.json.error.message, /이미 돌고 있습니다/);
    release();
    assert.equal((await first).status, 200);

    a.ctx.detect = async () => { throw new Error('죽음'); };
    const dead = await a.lines<{ t: string }>('risk', 'POST', '/api/runs', {});
    assert.equal(dead.events.at(-1)?.t, 'error');
    a.ctx.detect = real;
    assert.equal((await a.call('risk', 'POST', '/api/runs', {})).status, 200);

    // 시작하기 전에 작업 기록을 쓰지 못해도 자리를 붙잡고 있지 않는다
    a.sys.exec("CREATE TRIGGER no_audit BEFORE INSERT ON audit_log BEGIN SELECT raise(ABORT, 'database or disk is full'); END");
    assert.equal((await a.call('risk', 'POST', '/api/runs', {})).status, 507);
    a.sys.exec('DROP TRIGGER no_audit');
    assert.equal((await a.call('risk', 'POST', '/api/runs', {})).status, 200);
  });

  it('계산하다 오류가 나면 누가 시작했든 그 기록이 실패로 남는다', async () => {
    const a = testApp();
    a.mart.exec('DROP TABLE risk_scores');
    await assert.rejects(a.ctx.detect({ trigger: '예약' }));
    const r = a.sys.get<{ status: string; error: string }>('SELECT status, error FROM detect_runs ORDER BY rowid DESC')!;
    assert.equal(r.status, '실패');
    assert.match(r.error, /문제가 생겼습니다/);
  });

  it('다른 곳에서 시작한 실행도 막지만, 한 시간 넘은 기록은 멈춘 것으로 본다', async () => {
    const a = testApp();
    const now = a.ctx.now();
    const mark = (at: string) => a.sys.run("INSERT OR REPLACE INTO detect_runs (id, started_at, trigger, scope, status, stats) VALUES ('x', :at, '예약', '[\"*\"]', '실행중', '{}')", { at });
    mark(now);
    assert.equal((await a.call('risk', 'POST', '/api/runs', {})).status, 409);
    mark('2026-12-23 01:00:00');
    assert.equal((await a.call('risk', 'POST', '/api/runs', {})).status, 200);
  });

  it('두 번 돌려도 알림이 늘지 않는다', async () => {
    const a = await demoApp();
    const n = () => a.mart.get<{ n: number }>('SELECT count(*) AS n FROM risk_alerts')?.n;
    const was = n();
    for (let i = 0; i < 2; i++) assert.equal((await a.lines('risk', 'POST', '/api/runs', {})).events.at(-1).summary.created, 0);
    assert.equal(n(), was);
    a.close();
  });
});

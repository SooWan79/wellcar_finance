// 회사별 리스크 Pool 보기: 건수, 현재 점수, 자료 준비 상태, 추천, 권한
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';
import { testApp } from './helpers/app.ts';
import type { TestApp } from './helpers/app.ts';
import { BASE_RISKS } from '../src/core/library/index.ts';
import { rcmSheet } from '../src/core/pool/rcm.ts';
import { fitsCountry } from '../src/core/pool/recommend.ts';
import { canStart, matches, pickedText, readFilter, waysText } from '../src/web/pages/pool/filter.ts';
import { DETECTORS, INDICATORS } from '../src/core/detect/catalog.ts';
import type { PoolItem, PoolSummary, PoolView, Recommendation } from '../src/core/api/contract.ts';
import { can } from '../src/core/auth/permissions.ts';
import { stopwatch } from './helpers/clock.ts';

let d: DemoApp;
before(async () => { d = await demoApp(); });
after(() => d.close());

const RISK = new Map(BASE_RISKS.map((r) => [r.id, r]));
const linked = (id: string): string[] => [...RISK.get(id)!.indicators, ...RISK.get(id)!.detectors];
const view = async (a: Pick<DemoApp, 'call'>, e: string, user = 'risk'): Promise<PoolView> => { const r = await a.call(user, 'GET', `/api/pool/${e}`); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const item = (v: PoolView, id: string): PoolItem => { const x = v.items.find((i) => i.risk.id === id); assert.ok(x, `${id}가 없습니다`); return x; };

test('요약의 항목 수와 열린 알림 수가 DB에서 따로 센 값과 같다', async () => {
  const { json } = await d.call<PoolSummary[]>('risk', 'GET', '/api/pool');
  assert.equal(json.length, d.mart.get<{ n: number }>('SELECT count(*) AS n FROM entities')!.n);
  let open = 0;
  for (const s of json) {
    const rows = d.sys.all<{ risk_id: string }>("SELECT risk_id FROM pool_items WHERE entity_code = :e AND status = '적용'", { e: s.entity_code });
    const alerts = d.mart.get<{ n: number }>("SELECT count(*) AS n FROM risk_alerts WHERE entity_code = :e AND status <> '종결'", { e: s.entity_code })!.n;
    assert.deepEqual([s.total, s.open, s.auto + s.waiting + s.manual], [rows.length, alerts, rows.length], s.entity_code);
    const v = await view(d, s.entity_code);
    assert.deepEqual(v.summary, s);
    assert.equal(s.high, v.items.filter((x) => x.status === '적용' && x.current >= 16).length);
    assert.equal(s.updated_at, d.sys.get<{ at: string | null }>('SELECT max(updated_at) AS at FROM pool_items WHERE entity_code = :e', { e: s.entity_code })!.at);
    open += s.open;
  }
  assert.ok(open > 50, `열린 알림 ${open}건`);
  // 이 수를 누르면 알림 화면이 열린다. 증빙 대사로 만든 알림까지 두 화면의 수가 같아야 한다
  for (const s of json) assert.equal((await d.call('risk', 'GET', `/api/alerts?scope=${s.entity_code}&entity=${s.entity_code}&status=open`)).json.total, s.open, s.entity_code);
  const empty = json.find((s) => s.entity_code === 'IN14')!;
  assert.deepEqual([empty.status, empty.total, empty.high, empty.updated_at], ['준비', 0, 0, null]);
  assert.deepEqual((await d.call<PoolSummary[]>('risk', 'GET', '/api/pool?scope=KR20')).json.map((s) => s.entity_code), ['KR20', 'DE21']);
});

test('현재 점수가 지표 단계와 열린 알림에서 따로 계산한 값과 같다', async () => {
  const kri = new Map(d.mart.all<{ k: string; level: number }>("SELECT v.entity_code || '|' || v.indicator_id AS k, v.level FROM kri_values v WHERE v.month = (SELECT max(month) FROM kri_values x WHERE x.entity_code = v.entity_code AND x.indicator_id = v.indicator_id)").map((r) => [r.k, r.level]));
  const worst = new Map(d.mart.all<{ k: string; s: number }>("SELECT entity_code || '|' || indicator_id AS k, max(severity) AS s FROM risk_alerts WHERE status <> '종결' GROUP BY 1").map((r) => [r.k, r.s]));
  const seen = new Set<number>();
  for (const e of ['KR10', 'KR30', 'VN11', 'HQ01']) {
    for (const x of (await view(d, e)).items) {
      assert.equal(x.inherent, x.likelihood * x.impact);
      const ids = linked(x.risk.id);
      const states = ids.map((id) => Math.max(kri.get(`${e}|${id}`) ?? -1, (worst.get(`${e}|${id}`) ?? 0) - 1));
      const top = Math.max(...states);
      const move = x.status === '제외' || !ids.length || top < 0 ? 0 : top === 3 ? 2 : top === 2 ? 1 : top === 1 ? 0 : x.coverage === 'auto' ? -1 : 0;
      const want = Math.min(5, Math.max(1, x.likelihood + move)) * x.impact;
      assert.equal(x.current, want, `${e} ${x.risk.id} ${x.current_reason}`);
      assert.equal(x.level, want >= 16 ? 3 : want >= 10 ? 2 : want >= 5 ? 1 : 0);
      assert.match(x.current_reason!, /니다\.$/);
      seen.add(move);
    }
  }
  assert.deepEqual([...seen].sort((a, b) => a - b), [-1, 0, 1, 2], '네 가지 경우가 모두 나와야 한다');
});

test('자료 준비 상태는 실제 행 수와 맞고, 비어 있는 표가 앞에 온다', async () => {
  const v = await view(d, 'HQ01');
  assert.ok(v.readiness.length > 10);
  assert.deepEqual(v.readiness.filter((r) => r.rows === 0).map((r) => r.table).sort(), ['fx_exposures', 'inventory_adjustments']);
  assert.ok(v.readiness.slice(0, 2).every((r) => r.rows === 0 && r.last === null && r.ready === false));
  const po = v.readiness.find((r) => r.table === 'purchase_orders')!;
  assert.deepEqual([po.rows, po.last], Object.values(d.mart.get("SELECT count(*) AS n, max(po_date) AS d FROM purchase_orders WHERE entity_code = 'HQ01'")!));
  const on = new Set(v.items.filter((x) => x.status === '적용').flatMap((x) => linked(x.risk.id)));
  assert.equal(po.needed, [...INDICATORS, ...DETECTORS].filter((i) => on.has(i.id) && i.tables.includes('purchase_orders')).length);
  const holidays = v.readiness.find((r) => r.table === 'holidays');
  if (holidays) assert.equal(holidays.rows, d.mart.get<{ n: number }>("SELECT count(*) AS n FROM holidays WHERE country = 'KR'")!.n);
  assert.ok(v.readiness.every((r) => r.last === null || r.last <= '2026-12-24'), '앞날의 자료를 마지막 날짜로 보이면 안 된다');
  assert.ok(!v.readiness.some((r) => r.table === 'entities'));
  const half = v.items.find((x) => x.coverage === 'partial')!;
  assert.ok(half.indicators.some((i) => i.ready) && half.indicators.some((i) => !i.ready));
});

test('준비 중인 법인은 비어 있어도 보이고, 추천이 자료가 없다고 알려 준다', async () => {
  const v = await view(d, 'IN14');
  assert.deepEqual([v.items, v.readiness, v.summary.total], [[], [], 0]);
  assert.ok(v.owners.some((o) => o.id === 'kr10'));
  const rec = (await d.call<Recommendation[]>('risk', 'GET', '/api/pool/IN14/recommend')).json;
  assert.ok(rec.length > 30 && rec.every((r) => !r.inPool && r.reasons.length > 0));
  assert.ok(rec.filter((r) => r.risk.indicators.length).every((r) => r.reasons.some((x) => x.includes('자료를 연결해야'))));
  assert.ok(!rec.some((r) => r.risk.domestic), '국내 법령 리스크를 해외법인에 추천하면 안 된다');
});

test('추천은 이미 담은 것과 제외한 것을 구분하고 까닭을 붙인다', async () => {
  const rec = (await d.call<Recommendation[]>('kr10', 'GET', '/api/pool/KR10/recommend')).json;
  const have = new Map(d.sys.all<{ risk_id: string; status: string }>("SELECT risk_id, status FROM pool_items WHERE entity_code = 'KR10'").map((r) => [r.risk_id, r.status]));
  for (const r of rec) assert.deepEqual([r.inPool, r.excluded ?? false], [have.get(r.risk.id) === '적용', have.get(r.risk.id) === '제외'], r.risk.id);
  assert.ok(rec.some((r) => r.inPool) && rec.some((r) => !r.inPool) && rec.some((r) => r.excluded));
  assert.ok(rec.every((r, i) => i === 0 || rec[i - 1].score >= r.score));
  const mfg = rec.find((r) => r.risk.industries.includes('MFG') && r.risk.indicators.length)!;
  assert.ok(mfg.reasons.some((x) => x.includes('업종의 주요 리스크')) && mfg.reasons.some((x) => x.includes('이미 들어와 있음')));
});

test('까닭을 적고 제외한 것은 꼭 필요하다고 다시 권하지 않고, 그 나라에 없는 리스크를 제외했다고 적어 두지도 않는다', async () => {
  let heavy = 0;
  for (const e of d.mart.all<{ entity_code: string; country: string }>("SELECT entity_code, country FROM entities WHERE status = '운영'")) {
    const rec = (await d.call<Recommendation[]>('risk', 'GET', `/api/pool/${e.entity_code}/recommend`)).json;
    for (const m of d.sys.all<{ risk_id: string; note: string | null }>("SELECT risk_id, note FROM pool_items WHERE entity_code = :e AND status = '제외'", { e: e.entity_code })) {
      const [risk, r] = [RISK.get(m.risk_id)!, rec.find((x) => x.risk.id === m.risk_id)];
      assert.ok(m.note && fitsCountry(risk, e.country), `${e.entity_code} ${m.risk_id}`);
      assert.ok(!r || (r.excluded && !r.mandatory), `${e.entity_code} ${m.risk_id}`);
      if (r && risk.likelihood * risk.impact >= 16) heavy += 1;
    }
  }
  assert.ok(heavy > 0, '고유위험이 높은데 제외한 항목이 있어야 이 시험이 뜻이 있다');
});

test('맡지 않은 법인의 Pool은 볼 수 없고, 없는 법인과 같은 답을 준다', async () => {
  assert.deepEqual((await d.call<PoolSummary[]>('kr20', 'GET', '/api/pool')).json.map((s) => s.entity_code), ['KR20', 'DE21']);
  for (const path of ['', '/recommend']) {
    const [hidden, missing] = [await d.call('kr20', 'GET', `/api/pool/KR10${path}`), await d.call('kr20', 'GET', `/api/pool/ZZ99${path}`)];
    assert.equal(hidden.status, 403);
    assert.deepEqual([hidden.status, hidden.json], [missing.status, missing.json]);
    assert.equal((await d.call(null, 'GET', `/api/pool/KR10${path}`)).status, 401);
  }
  assert.equal((await d.call('kr20', 'GET', '/api/pool?scope=KR10')).status, 403);
  const v = await view(d, 'KR20', 'kr20');
  assert.equal(v.canEdit, true);
  assert.equal((await view(d, 'KR20', 'audit')).canEdit, false);
  // 담당자 후보는 이 법인을 볼 수 있고 알림을 처리할 수 있는 사람뿐이다
  const want = d.sys.all<{ id: string; role: 'admin' | 'risk' | 'entity' | 'auditor'; scope: string }>('SELECT id, role, scope FROM users WHERE active = 1').filter((u) => can(u.role, 'alert.act') && /"(\*|HQ01|KR20)"/.test(u.scope)).map((u) => u.id);
  assert.deepEqual(v.owners.map((o) => o.id).sort(), want.sort());
});

test('조회는 150ms 안에 끝난다', async () => {
  for (const path of ['/api/library', '/api/pool', '/api/pool/KR10', '/api/pool/KR10/recommend']) {
    let best = Infinity;
    for (let i = 0; i < 4; i += 1) { const t = stopwatch(); await d.call('risk', 'GET', path); best = Math.min(best, t()); }
    assert.ok(best < 150, `${path} ${Math.round(best)}ms`);
  }
});

// ───────────── 작은 자료에서 점수 규칙을 하나씩 ─────────────

const put = (a: TestApp, id: string, month: string, value: number, level: number) => a.mart.run("INSERT OR REPLACE INTO kri_values (entity_code, indicator_id, month, value, level) VALUES ('KR10', :id, :month, :value, :level)", { id, month, value, level });
const alert = (a: TestApp, id: string, indicator: string, severity: number, status = '신규') => a.mart.run("INSERT OR REPLACE INTO risk_alerts (alert_id, entity_code, source, indicator_id, indicator_name, process, severity, event_date, status, dedupe_key) VALUES (:id, 'KR10', 'RULE', :ind, 'x', 'P2P', :sev, '2026-12-20', :status, :id)", { id, ind: indicator, sev: severity, status });

test('지표 상태가 바뀌면 현재 점수가 오르내린다', async () => {
  const a = testApp();
  // R-R2R-02: 지표 하나(R2R-04), 발생가능성 4, 영향 4
  const id = 'R-R2R-02';
  assert.equal((await a.call('kr10', 'POST', '/api/pool/KR10/add', { riskIds: [id] })).status, 200);
  const now = async () => { const x = item(await view(a, 'KR10', 'kr10'), id); return [x.coverage, x.current, x.level, x.open]; };
  const why = async () => item(await view(a, 'KR10', 'kr10'), id).current_reason!;
  assert.deepEqual(await now(), ['data', 16, 3, 0], '자료가 없으면 고유위험 그대로');
  assert.match(await why(), /자료가 아직 없어/);
  // 승인자와 입력 일시가 한 건도 없는 전표로는 '승인 없는 수기 전표'를 볼 수 없다. 표가 아니라 열이 비었다고 말한다
  a.add('journal_entries', { je_no: 'J1', posting_date: '2026-12-01', source: '수기', created_by: 'E1', amount_krw: 5_000_000 });
  assert.deepEqual(await now(), ['data', 16, 3, 0]);
  assert.deepEqual((await view(a, 'KR10', 'kr10')).readiness.filter((r) => !r.ready).map((r) => [r.table, r.label, r.needed]), [['journal_entries.approved_by', '전표의 승인자', 1], ['journal_entries.entry_at', '전표의 입력 일시', 1]]);
  a.add('journal_entries', { je_no: 'J2', posting_date: '2026-12-01', entry_at: '2026-12-01 10:00:00', source: '수기', created_by: 'E1', approved_by: 'E2', amount_krw: 5_000_000 });
  assert.deepEqual(await now(), ['auto', 16, 3, 0]);
  assert.match(await why(), /아직 이 항목의 지표를 점검하지 않아/);
  put(a, 'R2R-04', '2026-12', 0, 0);
  assert.deepEqual(await now(), ['auto', 12, 2, 0], '모두 정상이면 한 단계 내린다');
  put(a, 'R2R-04', '2026-12', 1, 1);
  assert.deepEqual(await now(), ['auto', 16, 3, 0], '주의면 그대로');
  put(a, 'R2R-04', '2026-12', 3, 2);
  assert.deepEqual(await now(), ['auto', 20, 3, 0], '경고면 한 단계 올린다');
  await a.call('kr10', 'PUT', `/api/pool/KR10/${id}`, { likelihood: 1 });
  assert.equal((await now())[1], 8);
  put(a, 'R2R-04', '2026-12', 9, 3);
  assert.equal((await now())[1], 12, '위험이면 두 단계 올린다');
  // 이번 달 건수가 0이어도 열린 알림이 있으면 정상으로 보지 않는다. 종결한 알림은 세지 않는다
  put(a, 'R2R-04', '2026-12', 0, 0);
  alert(a, 'A-1', 'R2R-04', 4); alert(a, 'A-2', 'R2R-04', 2); alert(a, 'A-3', 'R2R-04', 4, '종결');
  assert.deepEqual(await now(), ['auto', 12, 2, 2]);
  assert.match(await why(), /위험 알림이 1건 있어 발생가능성을 1점에서 3점으로/);
  // 지난 석 달 사이에 계산한 적이 없으면 지금 상태로 보지 않는다
  a.mart.exec('DELETE FROM risk_alerts; DELETE FROM kri_values');
  put(a, 'R2R-04', '2026-07', 9, 3);
  assert.equal((await now())[1], 4);
  // 지표를 끄면 고유위험으로 돌아간다
  put(a, 'R2R-04', '2026-12', 9, 3);
  a.sys.run("INSERT INTO indicator_config (indicator_id, entity_code, enabled) VALUES ('R2R-04', 'KR10', 0)");
  assert.deepEqual(await now(), ['manual', 4, 0, 0]);
  assert.match(await why(), /켜져 있지 않아/);
});

test('추천에서 저절로 점검한다고 한 수는 담은 뒤에도 이어지고, 자료와 운영 시작을 기다리는 것은 사람이 평가할 것으로 세지 않는다', async () => {
  const a = testApp();
  assert.equal((await a.call('risk', 'POST', '/api/entities', { entity_code: 'US77', entity_name: '누리벨리테일 미국', short_name: '리테일 미국', entity_type: 'OVERSEAS', parent_code: 'HQ01', country: 'US', currency: 'USD', industry: 'RETAIL', erp_system: '', ownership_pct: 100, timezone: 'America/New_York', approval_limit_krw: 50_000_000, materiality_krw: 100_000_000 })).status, 200);
  // 추천 창이 미리 골라 주는 것을 그대로 담는다
  const picked = (await a.call<Recommendation[]>('risk', 'GET', '/api/pool/US77/recommend')).json.filter((r) => r.mandatory || r.auto);
  const auto = picked.filter((r) => r.auto).length;
  const hand = picked.length - auto;
  assert.ok(auto > 40 && hand > 0, `지표 ${auto}개, 사람 ${hand}개`);
  assert.equal(pickedText(auto, hand), `${auto}개는 지표로 점검하고, ${hand}개는 사람이 평가합니다.`);
  const { json: added } = await a.call<PoolView>('risk', 'POST', '/api/pool/US77/add', { riskIds: picked.map((r) => r.risk.id) });
  assert.deepEqual([added.summary.total, added.summary.auto, added.summary.waiting, added.summary.manual], [picked.length, 0, auto, hand]);
  assert.equal(waysText(added.items), `${auto}개는 자료를 연결하면 저절로 점검하고, ${hand}개는 사람이 직접 평가해야 합니다.`);
  assert.ok(added.readiness.some((r) => r.ready ?? r.rows > 0) && !canStart(added), '휴일처럼 처음부터 든 자료뿐이면 운영을 시작하라고 하지 않는다');
  const count = (v: PoolView, way: string) => v.items.filter((x) => matches(x, readFilter(new URLSearchParams({ way })))).length;
  assert.deepEqual([count(added, 'auto'), count(added, 'waiting'), count(added, 'manual')], [0, auto, hand], '거르면 요약과 같은 수가 나온다');
  const sheetWays = (v: PoolView) => { const [s] = rcmSheet(v); const i = s.columns.findIndex((c) => c.header === '점검 방식'); return new Map(s.rows.map((r) => [r[0], r[i]])); };
  assert.equal([...sheetWays(added).values()].filter((x) => x === '자료를 연결하면 상시 점검').length, auto);
  assert.equal([...sheetWays(await view(d, 'US13')).values()].filter((x) => x === '담당자가 직접 평가').length, (await view(d, 'US13')).summary.manual, '제외한 항목은 점검 방식을 비워 화면과 같은 수가 나온다');

  // 전표가 들어오면 전표 지표는 운영 시작만 기다린다
  a.add('journal_entries', { entity_code: 'US77', je_no: 'J1', posting_date: '2026-12-01', entry_at: '2026-12-01 10:00:00', source: '수기', created_by: 'E1', approved_by: 'E2', amount_krw: 5_000_000 });
  const id = 'R-R2R-02';
  const ready = await view(a, 'US77');
  assert.deepEqual([item(ready, id).coverage, sheetWays(ready).get(id)], ['start', '운영을 시작하면 상시 점검']);
  assert.match(item(ready, id).current_reason!, /지금은 점검하지 않는 법인이라/);
  const start = ready.items.filter((x) => x.coverage === 'start').length;
  assert.equal(ready.summary.waiting, auto);
  assert.ok(canStart(ready));
  assert.equal(waysText(ready.items), `${start}개는 운영을 시작하면, ${auto - start}개는 자료를 더 연결하면 저절로 점검하고, ${hand}개는 사람이 직접 평가해야 합니다.`);

  // 운영을 시작하면 그만큼 지표로 점검하는 것이 되고, 지표를 끄면 그때 사람이 평가할 것이 된다
  a.mart.run("UPDATE entities SET status = '운영' WHERE entity_code = 'US77'");
  const live = await view(a, 'US77');
  assert.deepEqual([item(live, id).coverage, live.summary.auto, live.summary.waiting], ['auto', start, auto - start]);
  assert.ok(!canStart(live));
  a.sys.run("INSERT INTO indicator_config (indicator_id, entity_code, enabled) VALUES ('R2R-04', 'US77', 0)");
  const off = await view(a, 'US77');
  assert.deepEqual([item(off, id).coverage, off.summary.manual], ['manual', hand + 1]);
});

test('첫머리 문장은 저절로 돌지 않는 까닭을 나누어 말하고, 없는 까닭은 말하지 않는다', () => {
  const of = (...list: [PoolItem['coverage'], number][]) => waysText(list.flatMap(([coverage, n]) => Array.from({ length: n }, () => ({ status: '적용', coverage }) as PoolItem)));
  assert.equal(of(['auto', 3], ['partial', 1]), '모두 지표로 날마다 점검합니다.');
  assert.equal(of(['auto', 3], ['manual', 2]), '2개는 사람이 직접 평가해야 합니다.');
  assert.equal(of(['data', 4]), '4개는 자료를 연결하면 저절로 점검합니다.');
  assert.equal(of(['start', 5], ['manual', 1]), '5개는 운영을 시작하면 저절로 점검하고, 1개는 사람이 직접 평가해야 합니다.');
  assert.equal(waysText([{ status: '제외', coverage: 'manual' } as PoolItem]), '모두 지표로 날마다 점검합니다.', '제외한 것은 세지 않는다');
  assert.deepEqual([pickedText(3, 0), pickedText(0, 2)], ['모두 지표로 점검합니다.', '모두 사람이 평가합니다.']);
});

test('일부만 점검되면 정상이어도 점수를 내리지 않고, 수집을 마친 빈 표는 자료가 있는 것으로 본다', async () => {
  const a = testApp();
  // R-EHS-04: 안전사고와 안전 점검을 함께 본다
  const id = 'R-EHS-04';
  const [x, y] = linked(id);
  await a.call('kr10', 'POST', '/api/pool/KR10/add', { riskIds: [id] });
  a.add('safety_inspections', { inspection_id: 'I1', planned_date: '2026-12-01', done_date: '2026-12-01' });
  put(a, x, '2026-12', 0, 0); put(a, y, '2026-12', 0, 0);
  let it = item(await view(a, 'KR10', 'kr10'), id);
  assert.deepEqual([it.coverage, it.current], ['partial', it.inherent]);
  assert.match(it.current_reason!, /2개 가운데 1개를 점검하지 못해/);
  a.sys.run("INSERT INTO connectors (id, entity_code, name, kind, config, last_sync_at) VALUES ('C1', 'KR10', 'ERP', 'postgres', '{}', '2026-12-24 05:00:00')");
  a.sys.run("INSERT INTO connector_mappings (connector_id, target, mapping, updated_at) VALUES ('C1', 'safety_incidents', :m, '2026-12-20 05:00:00')", { m: JSON.stringify({ target: 'safety_incidents', enabled: true }) });
  const v = await view(a, 'KR10', 'kr10');
  it = item(v, id);
  assert.deepEqual([it.coverage, it.current], ['auto', (it.likelihood - 1) * it.impact]);
  assert.deepEqual(v.readiness[0], { table: 'safety_incidents', label: '안전사고', rows: 0, last: null, needed: 1, ready: true });
});

test('라이브러리에서 사라진 리스크나 지표가 섞여 있어도 화면이 열린다', async () => {
  const a = testApp();
  a.sys.run("INSERT INTO pool_items (entity_code, risk_id) VALUES ('KR10', 'R-OLD-01'), ('KR10', 'R-P2P-01')");
  a.sys.run("INSERT INTO custom_risks (id, data, created_at) VALUES ('R-USR-001', :d, '2026-01-01')", { d: JSON.stringify({ ...BASE_RISKS[0], id: 'R-USR-001', name: '옛 항목', indicators: ['C-GONE'], detectors: [] }) });
  a.sys.run("INSERT INTO pool_items (entity_code, risk_id) VALUES ('KR10', 'R-USR-001')");
  const v = await view(a, 'KR10');
  assert.deepEqual(v.items.map((x) => x.risk.id).sort(), ['R-P2P-01', 'R-USR-001']);
  const x = item(v, 'R-P2P-01');
  assert.deepEqual([x.likelihood, x.impact, x.source, x.added_at], [x.risk.likelihood, x.risk.impact, '직접', '']);
  assert.deepEqual([item(v, 'R-USR-001').indicators, item(v, 'R-USR-001').coverage], [[], 'manual']);
});

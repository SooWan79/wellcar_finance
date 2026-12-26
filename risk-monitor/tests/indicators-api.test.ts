// 리스크 지표: 카드 숫자를 따로 쓴 SQL과 대조하고, 기준을 바꾸고, 미리 계산이 실제 탐지와 같은지 본다
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { testApp } from './helpers/app.ts';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';
import { seedPools } from '../src/core/demo/pools.ts';
import { usedColumns } from '../src/core/connect/needs.ts';
import { INDICATORS } from '../src/core/detect/catalog.ts';
import { RULE } from '../src/core/detect/rules/index.ts';
import { TABLE } from '../src/core/dict/tables.ts';
import type { IndicatorCard, IndicatorDetail, IndicatorEntityRow, IndicatorPreview } from '../src/core/api/contract.ts';
import { stopwatch } from './helpers/clock.ts';

const row = (d: IndicatorDetail, code: string): IndicatorEntityRow => {
  const r = d.entities.find((e) => e.entity_code === code);
  assert.ok(r, `${code}가 없습니다`);
  return r;
};
const ONES = 'SELECT p.entity_code, p.payment_id, p.paid_at, v.vendor_name, p.amount_krw FROM payments p JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id WHERE p.amount_krw >= 1300000000';
const NEW = { name: '아주 큰 지급', process: 'P2P', severity: 3, sql: ONES, logic: '13억 원 이상 한 번에 지급한 건', entities: ['*'], question: '13억 원 넘게 지급한 건' };

describe('지표 목록과 상세', () => {
  let a: DemoApp;
  before(async () => { a = await demoApp(); });
  after(() => a.close());

  for (const [user, codes] of [['admin', null], ['vn11', ['VN11']], ['kr10', ['KR10', 'VN11', 'CN12', 'US13']]] as [string, string[] | null][]) {
    it(`${user}에게 보이는 카드 숫자가 원래 자료와 같다`, async () => {
      const r = await a.call<IndicatorCard[]>(user, 'GET', '/api/indicators');
      assert.equal(r.status, 200);
      const scope = codes ?? a.mart.all<{ c: string }>('SELECT entity_code AS c FROM entities').map((x) => x.c);
      const list = scope.map((c) => `'${c}'`).join(',');
      const sql = <T>(q: string) => new Map(a.mart.all<{ id: string } & T>(q).map((x) => [x.id, x]));
      const month = sql<{ v: number; l: number }>(`SELECT indicator_id AS id, sum(value) AS v, max(level) AS l FROM kri_values WHERE month = '2026-12' AND entity_code IN (${list}) GROUP BY 1`);
      const open = sql<{ n: number }>(`SELECT indicator_id AS id, count(*) AS n FROM risk_alerts WHERE closed_at IS NULL AND entity_code IN (${list}) GROUP BY 1`);
      assert.equal(r.json.length, 80 + Number(a.sys.get<{ n: number }>('SELECT count(*) AS n FROM custom_indicators')?.n));
      for (const c of r.json) {
        assert.equal(c.open, open.get(c.id)?.n ?? 0, `${c.id} 열린 알림`);
        assert.equal(c.spark.length, 13);
        if (c.kind === 'exception' && c.enabled) {
          assert.equal(c.value, month.get(c.id)?.v ?? null, `${c.id} 이번 달 건수`);
          assert.equal(c.level, month.get(c.id)?.l ?? 0, `${c.id} 단계`);
        }
        if (c.kind === 'metric' && c.enabled) {
          const worst = a.mart.get<{ entity_code: string; value: number; level: number }>(`SELECT entity_code, value, level FROM kri_values WHERE indicator_id = :id AND month = '2026-11' AND value IS NOT NULL AND entity_code IN (${list}) ORDER BY level DESC, value ${c.direction === 'high' ? 'DESC' : 'ASC'} LIMIT 1`, { id: c.id });
          // 값과 단계가 같은 법인이 여럿이면 어느 쪽을 보여도 된다
          const mine = c.worst && a.mart.get<{ value: number; level: number }>("SELECT value, level FROM kri_values WHERE indicator_id = :id AND month = '2026-11' AND entity_code = :e", { id: c.id, e: c.worst.entity_code });
          assert.deepEqual([c.value, c.level, mine?.value, mine?.level, c.worst && scope.includes(c.worst.entity_code)], worst ? [worst.value, worst.level, worst.value, worst.level, true] : [null, 0, undefined, undefined, null], c.id);
        }
        if (!c.enabled) assert.deepEqual([c.level, c.value, c.worst], [0, null, null], c.id);
      }
    });
  }

  it('Pool에 없는 지표도 꺼진 채로 목록에 있다', async () => {
    const { json } = await a.call<IndicatorCard[]>('vn11', 'GET', '/api/indicators');
    // 국내 하도급법 지표는 베트남 법인의 Pool에 담지 않는다
    const off = json.find((c) => c.id === 'CMP-01');
    assert.deepEqual([off?.enabled, off?.total, off?.level], [0, 1, 0]);
  });

  it('상세에는 볼 수 있는 법인만 나오고 최근 알림은 10건까지다', async () => {
    const all = (await a.call<IndicatorDetail>('admin', 'GET', '/api/indicators/CRD-08')).json;
    assert.equal(all.entities.length, a.mart.all('SELECT 1 FROM entities').length);
    const recent = a.mart.all<{ alert_id: string }>("SELECT alert_id FROM risk_alerts WHERE indicator_id = 'CRD-08'");
    assert.equal(all.recent.length, Math.min(10, recent.length));
    assert.ok(all.recent.every((x) => x.indicator_id === 'CRD-08'));
    assert.match(all.sql, /^(WITH|SELECT)/);
    assert.doesNotMatch(all.sql, /run_scope/);
    assert.ok(all.risks.length > 0);
    assert.doesNotMatch(all.logic ?? '', /[{}]/);
    const mine = (await a.call<IndicatorDetail>('vn11', 'GET', '/api/indicators/CRD-08')).json;
    assert.deepEqual(mine.entities.map((e) => e.entity_code), ['VN11']);
    assert.equal(mine.canEdit, false);
    assert.ok(mine.recent.every((x) => x.entity_code === 'VN11'));
  });

  it('있어야 한다고 적은 열은 그 지표가 실제로 읽는 열이고, 가상 자료에서 도는 지표에는 그런 열이 모두 차 있다', async () => {
    for (const m of INDICATORS) {
      const used = usedColumns(RULE.get(m.id)?.sql ?? '', true);
      for (const one of [...(m.needs ?? []), ...(m.partly ?? [])].flatMap((x) => x.split('|'))) {
        const [t, c, time] = one.split(/[.@]/);
        assert.ok(m.tables.includes(t) && used.has(`${t}.${c}`) && TABLE[t].columns.some((k) => k.name === c && (!time || k.type === 'datetime')), `${m.id} ${one}`);
      }
      const { entities } = (await a.call<IndicatorDetail>('admin', 'GET', `/api/indicators/${m.id}`)).json;
      const lacking = (e: IndicatorEntityRow) => [...e.blank, ...e.missing.filter((x) => x.includes('의 '))];
      assert.deepEqual(entities.filter((e) => e.enabled && e.inPool && e.status === '운영' && lacking(e).length).map((e) => [e.entity_code, lacking(e)]), [], m.id);
    }
  });

  it('꼭 있어야 하는 열을 한 건도 받지 않은 법인은 정상이 아니라 자료 없음이고, 어느 열인지 말한다', async () => {
    const t = testApp();
    seedPools(t.sys, t.mart, { now: '2026-12-01 09:00:00' });
    t.add('ap_invoices', ...['A1', 'A2'].map((invoice_id) => ({ invoice_id, vendor_id: 'V1', posting_date: '2026-12-10', amount_krw: 9_000_000 })));
    t.add('ar_invoices', { ar_id: 'S1', customer_id: 'C1', due_date: '2026-01-31', amount_krw: 90_000_000 });
    t.add('customers', { customer_id: 'C1', customer_name: '가람상사' });
    t.add('card_transactions', { txn_id: 'T1', used_at: '2026-12-10 00:00:00', emp_id: 'E1', card_id: 'C1', merchant_name: '한밭식당', merchant_category: '일반음식점', amount_krw: 90_000 });
    await t.lines('risk', 'POST', '/api/runs', {});
    const see = async (id: string) => { const d = (await t.call<IndicatorDetail>('risk', 'GET', `/api/indicators/${id}`)).json; const r = row(d, 'KR10'); return [r.enabled && r.inPool, r.missing, r.blank, d.card.value]; };
    assert.deepEqual(await see('P2P-02'), [true, [], ['매입 송장의 발주번호'], null]);
    assert.deepEqual(await see('O2C-02'), [true, [], ['매출과 채권의 수금 상태나 수금액(원)'], null]);
    assert.deepEqual(await see('CRD-02'), [true, [], ['법인카드 사용의 사용 시각'], null]);
    assert.deepEqual(await see('CRD-08'), [true, [], ['법인카드 사용의 정산 상태나 영수증 첨부'], null]);
    // 표를 아예 받지 않았으면 열을 하나하나 말하지 않는다
    assert.deepEqual(await see('P2P-06'), [true, ['지급'], [], null]);
    // 한 건이라도 채워지면 다시 점검한다
    t.mart.run("UPDATE ap_invoices SET po_no = 'PO-1' WHERE invoice_id = 'A1'");
    await t.lines('risk', 'POST', '/api/runs', {});
    assert.deepEqual(await see('P2P-02'), [true, [], [], 1]);
  });

  it('없는 지표와 볼 수 없는 법인을 막는다', async () => {
    for (const id of ['NOPE-01', '__proto__', 'constructor', 'AI-PAY']) assert.equal((await a.call('admin', 'GET', `/api/indicators/${id}`)).status, 404, id);
    assert.equal((await a.call('vn11', 'GET', '/api/indicators?scope=KR30')).status, 403);
    assert.equal((await a.call(null, 'GET', '/api/indicators')).status, 401);
  });

  it('응답이 150ms 안에 온다', async () => {
    for (const path of ['/api/indicators', '/api/indicators/P2P-03', '/api/indicators/USR-01']) {
      await a.call('admin', 'GET', path);
      const t = stopwatch();
      await a.call('admin', 'GET', path);
      assert.ok(t() < 150, path);
    }
  });
});

describe('기준 바꾸기', () => {
  const make = () => { const a = testApp(); seedPools(a.sys, a.mart, { now: '2026-12-01 09:00:00' }); return a; };
  const put = (a: ReturnType<typeof make>, body: unknown, id = 'HRM-03', user = 'risk') => a.call<any>(user, 'PUT', `/api/indicators/${id}/config`, body);

  it('그룹 공통, 상위 법인, 자기 법인 순서로 물려받고 되돌릴 수 있다', async () => {
    const a = make();
    let d: IndicatorDetail = (await put(a, { entity_code: '*', params: { hours: 50 } })).json;
    assert.deepEqual(['HQ01', 'KR10', 'VN11', 'KR30'].map((c) => [row(d, c).params.hours, row(d, c).overridden]), [[50, false], [50, false], [50, false], [50, false]]);
    d = (await put(a, { entity_code: 'KR10', params: { hours: 45 } })).json;
    assert.deepEqual(['HQ01', 'KR10', 'VN11', 'KR30'].map((c) => row(d, c).params.hours), [50, 45, 45, 50]);
    d = (await put(a, { entity_code: 'VN11', params: { hours: 40 }, severity: 4 })).json;
    assert.deepEqual([row(d, 'VN11').params.hours, row(d, 'VN11').severity, row(d, 'VN11').inherited?.params.hours, row(d, 'VN11').overridden], [40, 4, 45, true]);
    d = (await put(a, { entity_code: 'VN11', reset: true })).json;
    assert.deepEqual([row(d, 'VN11').params.hours, row(d, 'VN11').overridden], [45, false]);
    d = (await put(a, { entity_code: 'KR10', reset: true })).json;
    d = (await put(a, { entity_code: '*', reset: true })).json;
    assert.equal(row(d, 'VN11').params.hours, 52);
    assert.equal(a.sys.all('SELECT 1 FROM indicator_config').length, 0);
  });

  it('물려받는 값으로 돌아오면 따로 저장하지 않아 그룹 공통을 따라간다', async () => {
    const a = make();
    await put(a, { entity_code: 'KR10', params: { hours: 45 } });
    await put(a, { entity_code: 'KR10', params: { hours: 52 } });
    assert.equal(a.sys.all('SELECT 1 FROM indicator_config').length, 0);
    const d = (await put(a, { entity_code: '*', params: { hours: 48 } })).json;
    assert.equal(row(d, 'KR10').params.hours, 48);
  });

  it('무엇을 어떻게 바꿨는지 남기고, 바뀐 것이 없으면 남기지 않는다', async () => {
    const a = make();
    await put(a, { entity_code: 'KR10', params: { hours: 45 }, enabled: false });
    await put(a, { entity_code: 'KR10', params: { hours: 45 }, enabled: false });
    const logs = a.sys.all<{ action: string; target: string; detail: string; user_id: string }>("SELECT * FROM audit_log WHERE action LIKE '지표%'");
    assert.equal(logs.length, 1);
    assert.equal(logs[0].user_id, 'risk');
    assert.deepEqual(JSON.parse(logs[0].detail), { 법인: 'KR10', 변경: ['사용 여부: 켜짐에서 꺼짐으로', '월 연장근로: 52시간에서 45시간으로'] });
    assert.equal(a.mart.all('SELECT 1 FROM risk_alerts').length, 0);
  });

  it('잘못된 기준값을 거절하고 아무것도 저장하지 않는다', async () => {
    const a = make();
    const bad: [string, unknown][] = [
      ['HRM-03', { params: { hours: -1 } }], ['HRM-03', { params: { hours: 1e9 } }], ['HRM-03', { params: { hours: 40.5 } }], ['HRM-03', { params: { hours: ['40'] } }], ['HRM-03', { params: { hours: '40' } }],
      ['HRM-03', { params: { nope: 1 } }], ['HRM-03', { params: { toString: 1 } }], ['HRM-03', { severity: 5 }], ['HRM-03', { severity: 0 }],
      ['HRM-03', { thresholds: { warn: 5, alert: 3, critical: 6 } }], ['HRM-03', { thresholds: { warn: 0 } }], ['HRM-03', { thresholds: { warn: 1.5 } }],
      ['TRY-04', { thresholds: { warn: 1, alert: 2, critical: 3 } }], ['TRY-04', { severity: 4 }],
      ['R2R-05', { params: { words: [] } }], ['R2R-05', { params: { words: ['  '] } }], ['R2R-05', { params: { words: Array.from({ length: 31 }, (_, i) => `말${i}`) } }], ['R2R-05', { params: { words: ['가'.repeat(41)] } }],
      ['TRY-02', { params: { night_from: 6, night_to: 6 } }], ['TRY-02', { params: { night_from: 25 } }],
    ];
    for (const [id, b] of bad) {
      const r = await put(a, { entity_code: 'KR10', ...(b as object) }, id);
      assert.equal(r.status, 400, `${id} ${JSON.stringify(b)}`);
      assert.ok(r.json.error.message.length > 5);
    }
    assert.equal((await put(a, undefined)).status, 400);
    assert.equal(a.sys.all('SELECT 1 FROM indicator_config').length, 0);
    assert.equal((await put(a, { entity_code: 'KR10' }, 'NOPE-01')).status, 404);
  });

  it('권한과 법인 범위를 지킨다', async () => {
    const a = make();
    a.sys.run(`INSERT INTO users (id, login, name, role, scope, active, created_at) VALUES ('part', 'part', '전자 리스크', 'risk', '["KR10"]', 1, '2026-01-01')`);
    const b = { params: { hours: 45 } };
    for (const u of ['kr10', 'audit', 'vn11']) assert.equal((await put(a, { entity_code: 'KR10', ...b }, 'HRM-03', u)).status, 403, u);
    assert.equal((await put(a, { entity_code: '*', ...b }, 'HRM-03', 'part')).status, 403);
    const [other, none] = [await put(a, { entity_code: 'KR30', ...b }, 'HRM-03', 'part'), await put(a, { entity_code: 'ZZ99', ...b }, 'HRM-03', 'part')];
    assert.deepEqual([other.status, other.json], [none.status, none.json]);
    assert.equal(other.status, 403);
    assert.equal((await a.call('part', 'POST', '/api/indicators/HRM-03/preview', { entity_code: 'KR30', ...b })).status, 403);
    const ok = await put(a, { entity_code: 'VN11', ...b }, 'HRM-03', 'part');
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json.entities.map((e: IndicatorEntityRow) => e.entity_code).sort(), ['KR10', 'VN11']);
    assert.equal(ok.json.common.canEdit, false);
  });
});

describe('미리 계산', () => {
  // 저장하고 탐지한 뒤 최근 90일 알림을 세어 미리 계산한 숫자와 견준다
  const CASES: [string, string, Record<string, unknown>][] = [
    ['P2P-03', '*', { params: { days: 14 } }], ['P2P-03', '*', { params: { days: 0 } }], ['HRM-03', 'VN11', { params: { hours: 60 } }], ['CRD-02', 'KR40', { enabled: false }], ['R2R-05', 'HQ01', { params: { words: ['지시'] } }],
  ];
  for (const [id, entity, patch] of CASES) {
    it(`${id} ${JSON.stringify(patch)}: 저장하고 탐지했을 때와 같다`, async () => {
      const a = await demoApp();
      const state = () => JSON.stringify([a.sys.all('SELECT * FROM indicator_config'), a.mart.get('SELECT count(*) AS n, max(updated_at) AS m FROM risk_alerts'), a.sys.get('SELECT count(*) AS n FROM audit_log')]);
      // 처리를 끝낸 알림은 기준이 바뀌어도 이력으로 남으므로, 비워 놓고 새로 탐지한 결과와 견준다
      const reach = entity === '*' || entity === 'HQ01' ? "SELECT entity_code FROM entities" : `'${entity}'`;
      const detected = async () => {
        a.mart.run(`DELETE FROM risk_alerts WHERE indicator_id = '${id}'`);
        await a.lines('admin', 'POST', '/api/runs', { only: [id] });
        return a.mart.get<{ n: number; w: number }>(`SELECT count(*) AS n, coalesce(sum(abs(coalesce(amount_krw, 0))), 0) AS w FROM risk_alerts WHERE indicator_id = '${id}' AND entity_code IN (${reach})`);
      };
      const kept = state();
      const p = (await a.call<IndicatorPreview>('admin', 'POST', `/api/indicators/${id}/preview`, { entity_code: entity, ...patch })).json;
      assert.equal(state(), kept, '미리 계산이 자료를 바꿨습니다');
      assert.equal(p.after.count, p.before.count + (p.added ?? 0) - (p.removed ?? 0));
      const fresh = p.sample.map((s) => s.fresh);
      assert.deepEqual(fresh, [...fresh].sort((x, y) => Number(y) - Number(x)));
      assert.ok(p.sample.length <= 8);
      const was = await detected();
      assert.equal((await a.call('admin', 'PUT', `/api/indicators/${id}/config`, { entity_code: entity, ...patch })).status, 200);
      const now = await detected();
      assert.deepEqual([p.before.count, p.after.count], [was?.n, now?.n]);
      assert.ok(Math.abs(p.before.amount - Number(was?.w)) < 1 && Math.abs(p.after.amount - Number(now?.w)) < 1);
      assert.notEqual(p.before.count, 0);
      a.close();
    });
  }

  it('비율형은 단계가 바뀌는 법인을 세고, 저장한 뒤의 탐지와 같다', async () => {
    const a = await demoApp();
    const patch = { entity_code: '*', thresholds: { warn: 2, alert: 4, critical: 5 } };
    const p = (await a.call<IndicatorPreview>('admin', 'POST', '/api/indicators/INV-05/preview', patch)).json;
    const level = () => a.mart.all<{ e: string; l: number }>("SELECT entity_code AS e, level AS l FROM kri_values WHERE indicator_id = 'INV-05' AND month = '2026-11' ORDER BY 1");
    const was = level();
    await a.call('admin', 'PUT', '/api/indicators/INV-05/config', patch);
    await a.lines('admin', 'POST', '/api/runs', { only: ['INV-05'] });
    const now = level();
    assert.equal(p.before.count, was.filter((x) => x.l > 0).length);
    assert.equal(p.after.count, now.filter((x) => x.l > 0).length);
    assert.equal(p.changed, now.filter((x) => was.find((y) => y.e === x.e)?.l !== x.l).length);
    assert.ok((p.changed ?? 0) > 0);
    a.close();
  });

  it('탐지가 도는 중에 미리 계산해도 탐지 결과가 달라지지 않는다', async () => {
    const [x, y] = [await demoApp(), await demoApp()];
    const run = (a: DemoApp) => a.lines('admin', 'POST', '/api/runs', {});
    await run(x);
    const going = run(y);
    let same = true;
    for (let i = 0; i < 6; i++) { const r = await y.call('admin', 'POST', '/api/indicators/P2P-03/preview', { entity_code: 'KR30', params: { days: 14 } }); same &&= r.status === 200; }
    await going;
    assert.ok(same);
    const dump = (a: DemoApp) => a.mart.all('SELECT dedupe_key, status, severity, score FROM risk_alerts ORDER BY 1');
    assert.deepEqual(dump(y), dump(x));
    x.close(); y.close();
  });

  it('잘못된 값과 권한을 저장할 때와 똑같이 막는다', async () => {
    const a = testApp();
    seedPools(a.sys, a.mart, { now: '2026-12-01 09:00:00' });
    assert.equal((await a.call('risk', 'POST', '/api/indicators/HRM-03/preview', { entity_code: 'KR10', params: { hours: -3 } })).status, 400);
    assert.equal((await a.call('kr10', 'POST', '/api/indicators/HRM-03/preview', { entity_code: 'KR10', params: { hours: 30 } })).status, 403);
    const empty = await a.call<IndicatorPreview>('risk', 'POST', '/api/indicators/HRM-03/preview', { entity_code: 'KR10', params: { hours: 30 } });
    assert.deepEqual([empty.status, empty.json.before.count, empty.json.after.count, empty.json.sample], [200, 0, 0, []]);
  });
});

describe('질문에서 만든 지표', () => {
  it('만들고, 탐지하고, 지우면 새 알림이 닫힌다', async () => {
    const a = await demoApp();
    const truth = Number(a.mart.get<{ n: number }>("SELECT count(*) AS n FROM payments WHERE amount_krw >= 1300000000 AND substr(paid_at, 1, 10) >= '2026-09-25'")?.n);
    const made = await a.call<IndicatorDetail>('risk', 'POST', '/api/indicators', NEW);
    assert.equal(made.status, 200);
    const id = made.json.meta.id;
    assert.match(id, /^USR-\d\d$/);
    assert.equal(made.json.matched, truth);
    assert.equal(made.json.meta.why, '질문하기에서 "13억 원 넘게 지급한 건"이라고 물은 결과로 만든 지표입니다.');
    assert.equal(made.json.card.value, null);
    await a.lines('risk', 'POST', '/api/runs', { only: [id] });
    const alerts = a.mart.all<{ alert_id: string }>('SELECT alert_id FROM risk_alerts WHERE indicator_id = :id', { id });
    assert.equal(alerts.length, truth);
    const month = Number(a.mart.get<{ n: number }>("SELECT count(*) AS n FROM payments WHERE amount_krw >= 1300000000 AND paid_at LIKE '2026-12%'")?.n);
    assert.equal((await a.call<IndicatorCard[]>('risk', 'GET', '/api/indicators')).json.find((c) => c.id === id)?.value, month);

    a.mart.run("UPDATE risk_alerts SET status = '확인중' WHERE alert_id = :id", { id: alerts[0].alert_id });
    a.sys.run(`INSERT INTO users (id, login, name, role, scope, active, created_at) VALUES ('risk2', 'risk2', '다른 담당', 'risk', '["*"]', 1, '2026-01-01')`);
    assert.equal((await a.call('risk2', 'DELETE', `/api/indicators/${id}`)).status, 403);
    assert.equal((await a.call('kr20', 'DELETE', `/api/indicators/${id}`)).status, 403);
    a.sys.run("INSERT INTO detect_runs (id, started_at, trigger, scope, status, stats) VALUES ('going', '2026-12-24 10:19:00', '예약', '[\"*\"]', '실행중', '{}')");
    assert.equal((await a.call('risk', 'DELETE', `/api/indicators/${id}`)).status, 409);
    a.sys.run("DELETE FROM detect_runs WHERE id = 'going'");
    const gone = await a.call('risk', 'DELETE', `/api/indicators/${id}`);
    assert.deepEqual(gone.json, { ok: true, closed: truth - 1, kept: 1 });
    assert.deepEqual(a.mart.all('SELECT status, verdict, count(*) AS n FROM risk_alerts WHERE indicator_id = :id GROUP BY 1, 2 ORDER BY 3', { id }).map((r) => ({ ...r })), [{ status: '확인중', verdict: null, n: 1 }, { status: '종결', verdict: '조건해소', n: truth - 1 }]);
    assert.equal((await a.call('risk', 'GET', `/api/indicators/${id}`)).status, 404);
    assert.equal((await a.call('risk', 'DELETE', `/api/indicators/${id}`)).status, 404);
    // 지운 번호를 다시 쓰면 예전 알림이 새 지표에 섞인다
    assert.notEqual((await a.call<IndicatorDetail>('risk', 'POST', '/api/indicators', NEW)).json.meta.id, id);
    a.close();
  });

  it('위험하거나 지표가 될 수 없는 SQL을 거절하고 까닭을 알려 준다', async () => {
    const a = await demoApp();
    const n = () => a.sys.all('SELECT id FROM custom_indicators').length;
    const was = n();
    const bad: [string, RegExp][] = [
      ['DROP TABLE payments', /조회/], ['SELECT 1; DELETE FROM payments', /하나/], ['SELECT * FROM _truth', /_truth/], ['SELECT * FROM sqlite_master', /./], ["ATTACH 'x.db' AS x", /조회/],
      ['SELECT entity_code, count(*) AS n FROM payments GROUP BY entity_code', /payment_id 열.*paid_at 열/], ['SELECT payment_id, paid_at FROM payments', /entity_code/], ['SELECT entity_code, payment_id FROM payments', /paid_at/],
      ['SELECT entity_code, alert_id, event_date FROM risk_alerts', /원장/], ['SELECT entity_code, payment_id, paid_at FROM payments', /500건/], ['SELECT entity_code, 없는열 FROM payments', /열이 없습니다/],
      ["SELECT 'ZZ99' AS entity_code, payment_id, paid_at FROM payments LIMIT 1", /entity_code/],
      ['SELECT p.entity_code, p.vendor_id, v.vendor_name, p.paid_at, p.payment_id FROM payments p JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id WHERE p.amount_krw >= 1200000000', /vendor_id 열을 빼 주세요/],
    ];
    for (const [sql, why] of bad) {
      const r = await a.call('admin', 'POST', '/api/indicators', { ...NEW, sql });
      assert.equal(r.status, 400, sql);
      assert.match(r.json.error.message, why, sql);
    }
    for (const b of [{ name: '가' }, { name: '가'.repeat(61) }, { process: 'ZZZ' }, { severity: 9 }, { entities: [] }, { logic: '' }, { sql: `SELECT ${'1,'.repeat(20_000)}1` }]) assert.equal((await a.call('admin', 'POST', '/api/indicators', { ...NEW, ...b })).status, 400, JSON.stringify(b).slice(0, 60));
    const twin = await a.call('admin', 'POST', '/api/indicators', { ...NEW, name: '전결 한도를 피한  분할 발주' });
    assert.equal(twin.status, 409);
    assert.match(twin.json.error.message, /^'전결 한도를 피한 +분할 발주'라는 지표가 이미 있습니다/);
    assert.equal(n(), was);
    assert.ok(a.mart.all('SELECT 1 FROM payments LIMIT 1').length);
    a.close();
  });

  it('법인 범위 밖에는 걸 수 없고, 다른 법인의 지표는 보이지 않는다', async () => {
    const a = await demoApp();
    for (const entities of [['*'], ['KR30'], ['KR10', 'KR30']]) assert.equal((await a.call('kr10', 'POST', '/api/indicators', { ...NEW, entities })).status, 403, entities.join());
    assert.equal((await a.call('kr20', 'POST', '/api/indicators', { ...NEW, entities: ['KR20'] })).status, 403);
    const made = (await a.call<IndicatorDetail>('kr10', 'POST', '/api/indicators', { ...NEW, entities: ['KR10'] })).json;
    assert.equal(made.card.enabled, 1);
    assert.deepEqual((await a.call('kr20', 'GET', `/api/indicators/${made.meta.id}`)).json, (await a.call('kr20', 'GET', '/api/indicators/USR-99')).json);
    assert.ok(!(await a.call<IndicatorCard[]>('kr20', 'GET', '/api/indicators')).json.some((c) => c.id === made.meta.id));
    assert.equal((await a.call('kr20', 'POST', '/api/runs', { only: [made.meta.id] })).status, 403);
    a.close();
  });
});

describe('법인별로 맞춰 둔 기준', () => {
  it('저장된 조정이 모두 실제로 쓰이고 감사 기록과 짝이 맞는다', async () => {
    const a = await demoApp();
    const cfg = a.sys.all<{ indicator_id: string; entity_code: string; updated_at: string; updated_by: string }>('SELECT * FROM indicator_config');
    assert.ok(cfg.length >= 6 && cfg.length <= 12);
    const logs = a.sys.all<{ target: string; detail: string; at: string }>("SELECT * FROM audit_log WHERE action IN ('지표 기준 변경', '탐지기 기준 변경')");
    for (const c of cfg) {
      assert.ok(logs.some((l) => l.target.startsWith(`${c.indicator_id} `) && l.at === c.updated_at && JSON.parse(l.detail).변경.length > 0), c.indicator_id);
      if (c.entity_code === '*' || c.indicator_id.startsWith('AI-')) continue;
      const r = row((await a.call<IndicatorDetail>('admin', 'GET', `/api/indicators/${c.indicator_id}`)).json, c.entity_code);
      assert.deepEqual([r.inPool, r.enabled, r.overridden], [true, true, true], c.indicator_id);
      assert.ok(r.changed_by && r.changed_by !== c.updated_by);
    }
    const custom = a.sys.all<{ id: string }>('SELECT id FROM custom_indicators');
    assert.ok(custom.length >= 1);
    for (const c of custom) assert.ok(Number(a.mart.get<{ n: number }>('SELECT count(*) AS n FROM risk_alerts WHERE indicator_id = :id', c)?.n) <= 5);
    a.close();
  });
});

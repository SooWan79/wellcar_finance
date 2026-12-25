// 데모를 언제 열어도 상황판은 준비한 이야기(베트남 송금)로 시작한다. 그러려고 손댄 처리 이력도 앞뒤가 맞아야 한다.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentReport, AgentReportItem, Dashboard } from '../src/core/api/contract.ts';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';
import { SOURCE_TABLES } from '../src/core/dict/tables.ts';
import { getSetting } from '../src/core/sys/schema.ts';

// 성탄절, 월말과 겹친 일요일, 분기 첫날처럼 자료 모양이 달라지는 날
for (const today of ['2026-12-25', '2027-02-28', '2027-04-01']) describe(`${today}에 만든 데모`, () => {
  let a: DemoApp;
  before(async () => { a = await demoApp({ today }); });
  after(() => a.close());

  test('첫 줄은 바뀐 계좌로 나간 베트남 송금이다', async () => {
    const h = (await a.call<Dashboard>('admin', 'GET', '/api/dashboard')).json.headline;
    assert.equal(h.before + h.mark + h.after, '전자 베트남에서 바뀐 계좌로 3억 8,200만 원이 나갔습니다.');
    assert.equal(a.mart.get<{ s: string }>('SELECT status AS s FROM risk_alerts WHERE alert_id = :id', { id: h.alertId })?.s, '신규');
  });

  test('주간 브리핑이 가장 먼저 꼽는 건도 상황판 첫 줄과 같다', async () => {
    const first = (await a.call<Dashboard>('admin', 'GET', '/api/dashboard')).json.headline.alertId;
    const list = (await a.call<AgentReportItem[]>('admin', 'GET', '/api/agent/reports')).json;
    const brief = list.find((r) => r.title.includes('주간 브리핑'));
    assert.ok(brief);
    const r = (await a.call<AgentReport>('admin', 'GET', `/api/agent/reports/${brief.id}`)).json;
    assert.equal(r.findings[0].alertIds[0], first);
    assert.match(r.headline, /전자 베트남/);
  });

  // 계획한 날, 계약과 휴가의 시작일은 앞날이어도 된다
  test('자료를 마지막으로 받은 때보다 뒤에 생긴 거래가 없다', () => {
    const got = a.sys.all<{ code: string; at: string }>('SELECT entity_code AS code, max(last_sync_at) AS at FROM connectors GROUP BY 1');
    assert.equal(got.length, 12);
    assert.equal(getSetting(a.sys, 'asOf', ''), got.map((g) => g.at).sort().at(-1));
    const zone = new Map(a.mart.all<{ entity_code: string; timezone: string }>('SELECT entity_code, timezone FROM entities').map((e) => [e.entity_code, e.timezone]));
    for (const { code, at } of got) {
      const local = new Date(`${at.replace(' ', 'T')}+09:00`).toLocaleString('sv-SE', { timeZone: zone.get(code) });
      for (const t of SOURCE_TABLES) {
        const c = t.columns.find((x) => x.name === t.dateColumn);
        if (!c || c.type === 'month' || ['safety_inspections', 'contracts', 'leaves', 'business_trips'].includes(t.name) || !t.columns.some((x) => x.name === 'entity_code')) continue;
        const last = a.mart.get<{ v: string | null }>(`SELECT max(${c.name}) AS v FROM ${t.name} WHERE entity_code = :code`, { code })?.v;
        assert.ok(!last || last <= (c.type === 'datetime' ? local : local.slice(0, 10)), `${code} ${t.name}의 ${last}, 받은 때는 ${local}`);
      }
    }
  });

  test('오늘의 기록은 모두 아침 아홉 시 전의 것이다', () => {
    const late: string[] = [];
    for (const db of [a.mart, a.sys]) for (const { t } of db.all<{ t: string }>("SELECT name AS t FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")) {
      for (const c of db.columns(t)) {
        const at = db.get<{ v: string | null }>(`SELECT max(${c}) AS v FROM ${t} WHERE typeof(${c}) = 'text' AND ${c} GLOB '2[0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9] [0-9][0-9]:*'`)?.v;
        if (at && at >= `${today} 09:00:00`) late.push(`${t}.${c} ${at}`);
      }
    }
    assert.deepEqual(late, []);
  });

  test('알림의 처리 상태는 마지막 기록과 같고, 기록은 알림이 생긴 뒤부터 어제 저녁까지다', () => {
    const steps = a.mart.all<{ alert_id: string; at: string; meta: string }>("SELECT alert_id, at, meta FROM alert_events WHERE kind = '상태변경' ORDER BY alert_id, at, event_id");
    assert.ok(steps.length > 200);
    const last = new Map<string, { at: string; to: string }>();
    for (const s of steps) {
      const m = JSON.parse(s.meta) as { from: string; to: string };
      const prev = last.get(s.alert_id);
      assert.equal(m.from, prev?.to ?? '신규', `${s.alert_id} ${s.at}`);
      last.set(s.alert_id, { at: s.at, to: m.to });
    }
    for (const x of a.mart.all<{ alert_id: string; status: string; detected_at: string; updated_at: string }>('SELECT alert_id, status, detected_at, updated_at FROM risk_alerts')) {
      const l = last.get(x.alert_id);
      assert.equal(x.status, l?.to ?? '신규', x.alert_id);
      if (l) { assert.equal(l.at, x.updated_at, x.alert_id); assert.ok(l.at > x.detected_at && l.at < today, `${x.alert_id} ${l.at}`); }
    }
  });
});

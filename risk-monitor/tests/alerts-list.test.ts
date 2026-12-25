// 리스크 알림 목록: 조건, 묶음별 건수, 금액, 권한. 숫자는 여기서 따로 쓴 SQL로 대조한다.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { AlertList, Session } from '../src/core/api/contract.ts';
import { testApp } from './helpers/app.ts';
import { dealAmount } from './helpers/deals.ts';
import { demoApp } from './helpers/demo.ts';
import { TODAY } from './helpers/fixture.ts';
import type { DemoApp } from './helpers/demo.ts';

const enc = encodeURIComponent;
const KR10 = "entity_code IN ('KR10','US13','CN12','VN11','IN14')";

describe('데모 자료의 알림 목록', () => {
  let a: DemoApp;
  before(async () => { a = await demoApp(); });
  after(() => a.close());
  const list = async (query = '', user = 'admin'): Promise<AlertList> => {
    const r = await a.call<AlertList>(user, 'GET', `/api/alerts${query}`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json;
  };
  const n = (where: string, params = {}): number => Number(a.mart.get<{ n: number }>(`SELECT count(*) AS n FROM risk_alerts WHERE ${where}`, params)?.n);
  /** 조건을 저마다 SQL 한 줄로 쓴 것. 어느 묶음을 셀 때는 그 묶음의 조건만 뺀다 */
  const tally = (col: string, conds: Record<string, string>): Record<string, number> => {
    const w = Object.entries(conds).filter(([k]) => k !== col).map(([, sql]) => sql).join(' AND ') || '1';
    return Object.fromEntries(a.mart.all<{ k: string; n: number }>(`SELECT CAST(${col} AS TEXT) AS k, count(*) AS n FROM risk_alerts WHERE ${w} GROUP BY 1`).map((r) => [r.k, r.n]));
  };

  const CASES: [string, string, Record<string, string>][] = [
    ['조건 없음', '', {}],
    ['종결을 뺀 전부', '?status=open', { status: "status <> '종결'" }],
    ['여러 조건을 함께', '?status=open&severity=3,4&process=P2P,O2C,TRY', { status: "status <> '종결'", severity: 'severity IN (3,4)', process: "process IN ('P2P','O2C','TRY')" }],
    ['지표와 출처와 법인', '?source=RULE&indicator=P2P-04,CRD-01&entity=KR10,KR30,KR40', { source: "source = 'RULE'", indicator_id: "indicator_id IN ('P2P-04','CRD-01')", entity_code: "entity_code IN ('KR10','KR30','KR40')" }],
    ['상태 둘과 기간', '?status=신규,종결&from=2026-11-01&to=2026-11-30', { status: "status IN ('신규','종결')", span: "event_date BETWEEN '2026-11-01' AND '2026-11-30'" }],
    ['맡은 사람 없음', '?assignee=none&severity=4', { assignee: 'assignee_id IS NULL', severity: 'severity = 4' }],
    ['내가 맡은 것', '?assignee=me&status=open', { assignee: "assignee_id = 'admin'", status: "status <> '종결'" }],
    ['다른 사람이 맡은 것', '?assignee=kr40&status=open', { assignee: "assignee_id = 'kr40'", status: "status <> '종결'" }],
    ['낱말', `?q=송장&source=RULE`, { q: "(title LIKE '%송장%' OR summary LIKE '%송장%' OR party LIKE '%송장%' OR ref_id LIKE '%송장%' OR indicator_name LIKE '%송장%')", source: "source = 'RULE'" }],
  ];
  for (const [name, query, conds] of CASES) {
    test(`건수, 금액, 묶음별 건수가 원장과 같다: ${name}`, async () => {
      const r = await list(encodeURI(query));
      const w = Object.values(conds).join(' AND ') || '1';
      assert.equal(r.total, n(w));
      assert.equal(r.rows.length, Math.min(50, r.total));
      assert.deepEqual(r.facets.status, tally('status', conds));
      assert.deepEqual(r.facets.severity, tally('severity', conds));
      assert.deepEqual(r.facets.source, tally('source', conds));
      assert.deepEqual(r.facets.process, tally('process', conds));
      assert.deepEqual(Object.fromEntries(r.facets.entity.map((e) => [e.entity_code, e.count])), tally('entity_code', conds));
      assert.deepEqual(Object.fromEntries(r.facets.indicator.map((i) => [i.id, i.count])), tally('indicator_id', conds));
      assert.ok(r.facets.entity.every((e, i, all) => e.short_name && (!i || all[i - 1].count >= e.count)));
      const late = `due_date < '${TODAY}' AND status <> '종결'`;
      const { assignee: _, ...rest } = conds;
      assert.equal(r.late, n(`${w} AND ${late}`));
      assert.deepEqual(Object.fromEntries(r.facets.assignee.map((p) => [String(p.id), p.count])), Object.fromEntries(a.mart.all<{ k: string | null; n: number }>(`SELECT assignee_id AS k, count(*) AS n FROM risk_alerts WHERE ${Object.values(rest).join(' AND ') || '1'} GROUP BY 1`).map((x) => [String(x.k), x.n])));
      assert.deepEqual(r.facets.assignee.reduce((s, p) => s + p.late, 0), n(`${Object.values(rest).join(' AND ') || '1'} AND ${late}`));
      assert.ok(Math.abs(r.amount - dealAmount(a.mart, w)) < 1);
    });
  }

  test('볼 수 있는 법인만 세고, 범위 밖을 고르면 있는지도 알려 주지 않는다', async () => {
    for (const [user, w] of [['kr10', KR10], ['kr40', "entity_code = 'KR40'"], ['vn11', "entity_code = 'VN11'"], ['audit', '1']] as const) assert.equal((await list('', user)).total, n(w));
    const other = await list('?entity=KR10', 'kr20');
    assert.deepEqual([other.total, other.rows.length, other.amount], [0, 0, 0]);
    assert.ok((await list('', 'kr20')).facets.entity.every((e) => e.entity_code !== 'KR10'));
    const hidden = a.mart.get<{ id: string }>("SELECT alert_id AS id FROM risk_alerts WHERE entity_code = 'KR10' LIMIT 1")?.id as string;
    assert.equal((await list(`?q=${hidden}`, 'kr20')).total, 0);
    const [no, none] = [await a.call('kr20', 'GET', '/api/alerts?scope=KR10'), await a.call('kr20', 'GET', '/api/alerts?scope=ZZ99')];
    assert.ok(no.status >= 400);
    assert.deepEqual([no.status, no.json], [none.status, none.json]);
    assert.equal((await list('?scope=KR10')).total, n(KR10));
    assert.equal((await a.call(null, 'GET', '/api/alerts')).status, 401);
  });

  test('메뉴에 적는 건수는 어느 법인을 골라도 눌러 들어간 화면의 진행 중 건수와 같다', async () => {
    const session = async (user: string): Promise<Session> => (await a.call<Session>(user, 'GET', '/api/session')).json;
    for (const user of ['admin', 'kr10', 'vn11', 'audit']) {
      const s = await session(user);
      for (const at of ['ALL', ...s.entities.map((e) => e.entity_code)]) {
        const menu = s.entities.filter((e) => at === 'ALL' || e.path.includes(at)).reduce((t, e) => t + (s.openAlerts[e.entity_code] ?? 0), 0);
        assert.equal(menu, (await list(`?status=open&scope=${at}&size=1`, user)).total, `${user} ${at}`);
      }
      assert.deepEqual(Object.keys(s.openAlerts).filter((c) => !s.entities.some((e) => e.entity_code === c)), []);
    }
    // 끝낸 건은 바로 빠진다
    const { alert_id: id, entity_code: at, status } = (await list('?status=open&size=1')).rows[0];
    const before = (await session('admin')).openAlerts[at];
    a.mart.run("UPDATE risk_alerts SET status = '종결' WHERE alert_id = :id", { id });
    assert.equal((await session('admin')).openAlerts[at], before - 1);
    a.mart.run('UPDATE risk_alerts SET status = :status WHERE alert_id = :id', { id, status });
  });

  test('검색은 번호, 원장 번호, 상대, 지표 이름을 찾고 %와 _는 글자 그대로 본다', async () => {
    const x = a.mart.get<{ alert_id: string; ref_id: string; party: string; indicator_name: string }>("SELECT * FROM risk_alerts WHERE indicator_id = 'P2P-07' LIMIT 1")!;
    for (const q of [x.alert_id, x.alert_id.toLowerCase(), x.ref_id, x.party, x.indicator_name]) {
      const r = await list(`?q=${enc(q)}&size=200`);
      assert.ok(r.rows.some((y) => y.alert_id === x.alert_id), q);
    }
    assert.equal((await list('?q=%25&size=1')).total, n("instr(title || char(10) || summary || char(10) || coalesce(party, '') || ref_id || indicator_name, '%') > 0"));
    assert.equal((await list('?q=_')).total, n("instr(title || summary || coalesce(party, '') || ref_id || indicator_name || indicator_id, '_') > 0"));
    assert.equal((await list(`?q=${enc("' OR 1=1 --")}`)).total, 0);
    // 띄어 쓴 말은 모두 들어 있어야 한다
    assert.equal((await list(`?q=${enc('온새시스템즈 발주')}`)).total, n("title || summary || coalesce(party, '') || indicator_name LIKE '%온새시스템즈%' AND title || summary || coalesce(party, '') || indicator_name LIKE '%발주%'"));
    assert.equal((await list(`?q=${enc('가 '.repeat(5000))}`.slice(0, 6000))).page, 1);
  });

  test('담당자와 상대로 거른다', async () => {
    const who = a.mart.get<{ id: string }>('SELECT assignee_id AS id FROM risk_alerts WHERE assignee_id IS NOT NULL GROUP BY 1 ORDER BY count(*) DESC LIMIT 1')!.id;
    assert.equal((await list(`?assignee=${who}`)).total, n('assignee_id = :who', { who }));
    for (const u of ['risk', 'admin']) assert.equal((await list('?assignee=me', u)).total, n('assignee_id = :u', { u }));
    const party = '(주)타래온토건';
    assert.equal((await list(`?party=${enc(party)}`)).total, n('party = :party', { party }));
  });

  test('쪽을 나눠도 겹치거나 빠지지 않고, 차례가 맞다', async () => {
    for (const [sort, key] of [['priority', (r: AlertList['rows'][number]) => r.priority], ['recent', (r: AlertList['rows'][number]) => r.detected_at], ['amount', (r: AlertList['rows'][number]) => Math.abs(r.amount_krw ?? 0)]] as const) {
      const all: AlertList['rows'] = [];
      for (let p = 1; ; p += 1) { const r = await list(`?sort=${sort}&size=70&page=${p}`); if (!r.rows.length) break; all.push(...r.rows); }
      assert.equal(new Set(all.map((r) => r.alert_id)).size, n('1'));
      for (let i = 1; i < all.length; i += 1) assert.ok(key(all[i - 1]) >= key(all[i]), `${sort} ${i}`);
    }
    const last = await list('?page=999');
    assert.deepEqual([last.rows.length, last.total], [0, n('1')]);
    assert.equal((await list('?size=5000')).rows.length, 200);
    assert.equal((await list('?size=abc&page=-3&sort=drop')).rows.length, 50);
  });

  test('잘못된 날짜는 막고, 모르는 값은 빈 결과가 된다', async () => {
    for (const q of ['from=2026-13-01', 'to=2026-02-30', 'from=어제', 'to=20261201']) {
      const r = await a.call('admin', 'GET', `/api/alerts?${encodeURI(q)}`);
      assert.equal(r.status, 400);
      assert.match(r.json.error.message, /2026-01-31처럼/);
    }
    for (const q of ['status=없는상태', 'severity=9', 'severity=높음', 'process=ZZZ', 'indicator=constructor', 'from=2027-01-01']) {
      const r = await list(`?${encodeURI(q)}`);
      assert.deepEqual([r.total, r.rows, r.amount], [0, [], 0], q);
    }
  });
});

test('알림이 하나도 없어도 빈 목록을 돌려준다', async () => {
  const r = await testApp().call<AlertList>('admin', 'GET', '/api/alerts?status=open');
  assert.deepEqual([r.status, r.json], [200, { rows: [], total: 0, page: 1, size: 50, amount: 0, facets: { status: {}, severity: {}, source: {}, process: {}, entity: [], indicator: [], assignee: [] }, late: 0 }]);
});

// 지표가 읽는 자료가 들어와 있는지. 받지 않은 열은 '0건 정상'도 '비어 있음'도 아니고, 한 법인의 표를 연결 여럿이 채우면 연결마다 따로 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testApp } from './helpers/app.ts';
import type { TestApp } from './helpers/app.ts';
import { demoApp } from './helpers/demo.ts';
import { TODAY } from './helpers/fixture.ts';
import type { CardSummary, CardTxn, IndicatorDetail, IndicatorPreview, Page, PoolView } from '../src/core/api/contract.ts';
import { usedColumns } from '../src/core/connect/needs.ts';
import { openNodeDb } from '../src/core/db/node.ts';
import type { Db } from '../src/core/db/types.ts';
import { DETECTORS, INDICATOR } from '../src/core/detect/catalog.ts';
import { defaults, levelOf } from '../src/core/detect/config.ts';
import { endedMonth, metricValues, prepareTemp, runDetection, runRule } from '../src/core/detect/engine.ts';
import { sourcesIn } from '../src/core/detect/ready.ts';
import type { Gap } from '../src/core/detect/ready.ts';
import { isState } from '../src/core/detect/refs.ts';
import { ALL_RULES } from '../src/core/detect/rules/index.ts';
import type { Rule } from '../src/core/detect/rules/types.ts';
import { TABLE } from '../src/core/dict/tables.ts';
import { BASE_RISKS } from '../src/core/library/index.ts';
import { addDays } from '../src/core/time.ts';

/** 모든 리스크를 Pool에 담은 전자 법인 */
function company(): TestApp {
  const a = testApp();
  for (const r of BASE_RISKS) a.sys.run("INSERT INTO pool_items (entity_code, risk_id, status) VALUES ('KR10', :r, '적용')", { r: r.id });
  return a;
}
/** 파일들을 연결 하나로 올려 저절로 맞춘 그대로 수집한다. 수집을 마치면 점검도 저절로 돈다 */
async function upload(a: TestApp, name: string, files: Record<string, string[]>): Promise<void> {
  const { id } = (await a.call('admin', 'POST', '/api/connectors/upload', { entity_code: 'KR10', name, files: Object.entries(files).map(([file, lines]) => ({ name: `${file}.csv`, data: Buffer.from(lines.join('\n')).toString('base64') })) })).json;
  const { json: mappings } = await a.call('admin', 'POST', `/api/connectors/${id}/automap`, {});
  await a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings });
  const { run } = (await a.lines('admin', 'POST', `/api/connectors/${id}/sync`, {})).events.at(-1);
  assert.equal(run.status, '완료', run.error ?? '');
}
/** 전자 법인에서 이 지표가 어떻게 보이는지 */
async function see(a: Pick<TestApp, 'call'>, id: string) {
  const d = (await a.call<IndicatorDetail>('admin', 'GET', `/api/indicators/${id}`)).json;
  const { missing, blank, leftOut } = d.entities.find((e) => e.entity_code === 'KR10')!;
  return { value: d.card.value, missing, blank, leftOut };
}
const open = (a: TestApp, id: string) => a.mart.all<{ ref_id: string }>("SELECT ref_id FROM risk_alerts WHERE indicator_id = :id AND status = '신규' ORDER BY ref_id", { id }).map((r) => r.ref_id);

// ───────────── 받지 않은 열 ─────────────

test('지표가 쓰는 열을 하나씩 비우면, 잡던 법인은 정상이 아니라 자료 없음이고 없던 건을 새로 알리지도 않는다', { timeout: 120_000 }, async () => {
  const { mart, sys, close } = await demoApp();
  prepareTemp(mart, TODAY);
  const codes = mart.all<{ e: string }>('SELECT entity_code AS e FROM entities').map((r) => r.e);
  const from = addDays(TODAY, -90);
  /** 법인마다 걸린 건수와 알림이 될 건. 비율형은 단계가 오른 달을 센다 */
  const look = (rule: Rule, on: string[], gaps: Gap[] = []) => {
    const meta = INDICATOR[rule.id];
    const rows = on.length ? runRule(mart, rule, on, defaults(meta.params), TODAY, gaps) : [];
    const hits = rule.kind === 'metric'
      ? metricValues(rule, rows.map((row) => ({ row })), (_, v) => levelOf(v, meta.thresholds, meta.direction), endedMonth(TODAY)).filter((x) => x.level > 0).map((x) => ({ entity: x.row.entity_code, key: x.row.month, alert: x.latest }))
      : rows.map((r) => ({ entity: r.entity_code, key: `${r.ref_type}|${r.ref_id}`, alert: isState(rule.id) || String(r.event_date) >= from }));
    return { count: (e: string) => hits.filter((h) => h.entity === e).length, alerts: hits.filter((h) => h.alert).map((h) => `${h.entity}|${h.key}`) };
  };
  const before = new Map(ALL_RULES.map((r) => [r.id, look(r, codes)]));
  const users = new Map<string, Rule[]>();
  // 비율형은 결과의 목록에서 셈하므로 거기서 쓰는 열까지 본다
  for (const r of ALL_RULES) for (const x of usedColumns(r.sql, r.kind === 'metric')) {
    const [t, c] = x.split('.');
    // 법인과 휴일은 받는 자료가 아니고, 번호처럼 꼭 이어야 하는 열은 비어서 들어오지 않는다
    if (t === 'entities' || t === 'holidays' || TABLE[t].key?.includes(c) || TABLE[t].columns.find((k) => k.name === c)!.required) continue;
    users.set(x, [...(users.get(x) ?? []), r]);
  }
  assert.ok(users.size > 100, `${users.size}열`);
  const wrong: string[] = [];
  for (const [x, rules] of users) {
    const [t, c] = x.split('.');
    mart.exec(`SAVEPOINT blank; UPDATE ${t} SET ${c} = NULL`);
    const { fit } = sourcesIn({ mart, sys });
    for (const rule of rules) {
      const at = (e: string) => fit(INDICATOR[rule.id], e);
      const on = codes.filter((e) => at(e).runs);
      const [had, now] = [before.get(rule.id)!, look(rule, on, on.flatMap((e) => at(e).gaps))];
      const quiet = codes.filter((e) => at(e).ready && now.count(e) < had.count(e));
      const fresh = now.alerts.filter((k) => !had.alerts.includes(k));
      if (quiet.length || fresh.length) wrong.push(`${rule.id} ${x} | 줄었는데 정상 ${quiet.join(' ')} | 새로 알림 ${fresh.join(' ')}`);
    }
    mart.exec('ROLLBACK TO blank; RELEASE blank');
  }
  assert.deepEqual(wrong, []);
  close();
});

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
/** 서른 명 가운데 left명이 퇴직한 회사의 인사 자료. date는 퇴사일 열의 값이고, 없으면 열도 없다 */
const people = (left: number, date?: string) => ({
  임직원명부: [`사번,성명,재직구분,입사일${date == null ? '' : ',퇴사일'}`, ...range(30).map((i) => `E${i},직원${i},${i <= left ? '퇴직' : '재직'},2020-01-02${date == null ? '' : `,${i <= left ? date : ''}`}`)],
  급여대장: ['급여년월,사번,지급일,지급총액', ...range(30).map((i) => `2026-12,E${i},2026-12-21,3000000`)],
  시스템계정: ['계정,사번,시스템,상태', ...range(30).map((i) => `U${i},E${i},ERP,활성`)],
});

test('퇴사일을 받지 못했으면 퇴직자를 보는 지표는 0건 정상이 아니라 자료 없음이고, Pool도 점수를 내리지 않는다', async () => {
  const LEFT = ['HRM-01', 'HRM-04', 'ITG-01'];
  const check = async (files: ReturnType<typeof people>) => {
    const a = company();
    await upload(a, '인사', files);
    const pool = (await a.call<PoolView>('admin', 'GET', '/api/pool/KR10')).json.items.find((x) => x.indicators.length === 1 && x.indicators[0].id === 'HRM-01')!;
    return { cards: await Promise.all(LEFT.map(async (id) => { const { value, blank } = await see(a, id); return [value, blank.join()]; })), alerts: open(a, 'HRM-01').concat(open(a, 'ITG-01')).length, moved: Math.sign(pool.current - pool.inherent) };
  };
  const unknown = LEFT.map(() => [null, '임직원의 퇴사일']);
  // 열이 없거나, 열은 있는데 퇴직한 사람 가운데 한 명도 채워져 있지 않다
  for (const files of [people(4), people(4, '')]) assert.deepEqual(await check(files), { cards: unknown, alerts: 0, moved: 0 });
  // 퇴직한 사람이 정말 없는 회사는 정상이다
  assert.deepEqual(await check(people(0, '')), { cards: [[0, ''], [0, ''], [0, '']], alerts: 0, moved: -1 });
  const { alerts, moved } = await check(people(4, '2026-10-31'));
  assert.deepEqual([alerts, moved], [8, 1]);
});

test('A이거나 B를 찾는 지표는 B의 열이 없어도 점검하지만, 0건을 정상이라고 하지 않고 무엇이 빠졌는지 말한다', async () => {
  const a = company();
  a.add('purchase_orders', { po_no: 'PO-1', vendor_id: 'V1', po_date: '2026-12-01', unit_price: 1_000, qty: 10, amount_krw: 10_000_000, currency: 'KRW', status: '발주' });
  const invoice = (invoice_id: string, unit_price: number) => a.add('ap_invoices', { invoice_id, vendor_id: 'V1', po_no: 'PO-1', posting_date: '2026-12-10', unit_price, amount_krw: 10_000_000, currency: 'KRW' });
  invoice('A1', 1_000);
  await runDetection(a.env, { trigger: '직접 실행' });
  assert.deepEqual(await see(a, 'P2P-05'), { value: null, missing: ['입고', '매입 송장의 청구 수량'], blank: [], leftOut: [] });
  invoice('A2', 1_500);
  await runDetection(a.env, { trigger: '직접 실행' });
  assert.deepEqual([(await see(a, 'P2P-05')).value, open(a, 'P2P-05')], [1, ['A2']]);
});

test('AI 탐지기도 꼭 보아야 하는 열을 받지 못했으면 돌지 않은 것으로 세고, 앞서 낸 알림을 닫지 않는다', async () => {
  for (const d of DETECTORS) for (const one of (d.needs ?? []).flatMap((x) => x.split('|'))) {
    const [t, c] = one.split(/[.@]/);
    assert.ok(d.tables.includes(t) && TABLE[t].columns.some((k) => k.name === c), `${d.id} ${one}`);
  }
  const a = await demoApp();
  const { e, n } = a.mart.get<{ e: string; n: number }>("SELECT entity_code AS e, count(*) AS n FROM risk_alerts WHERE indicator_id = 'AI-CRD' AND status = '신규' GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 1")!;
  a.mart.run('UPDATE card_transactions SET emp_id = NULL WHERE entity_code = :e', { e });
  const s = await runDetection({ ...a.ctx, now: a.ctx.now }, { trigger: '직접 실행', only: ['AI-CRD'], codes: [e] });
  assert.deepEqual([s.detectors, s.idle.detectors, s.resolved], [0, 1, 0]);
  assert.equal(a.mart.get<{ n: number }>("SELECT count(*) AS n FROM risk_alerts WHERE indicator_id = 'AI-CRD' AND status = '신규' AND entity_code = :e", { e })!.n, n);
  a.close();
});

// ───────────── 한 법인에 연결이 둘 ─────────────

/** 공장 파일에는 발주번호, 정산 상태, 영수증 열이 없다. 본사 파일에는 있고, 그 가운데 한 건씩만 비어 있다 */
const BOOKS = {
  공장: {
    매입송장: ['송장번호,거래처코드,전기일,송장금액', ...range(5).map((i) => `F${i},V1,2026-12-10,9000000`)],
    법인카드내역: ['승인번호,카드번호,사번,사용일시,가맹점명,업종,승인금액', ...range(5).map((i) => `FC${i},C1,E1,2026-11-0${i} 12:00,한밭식당,일반음식점,90000`)],
  },
  본사: {
    매입송장: ['송장번호,거래처코드,전기일,송장금액,발주번호', ...range(4).map((i) => `H${i},V1,2026-12-10,9000000,${i > 1 ? `PO-${i}` : ''}`)],
    법인카드내역: ['승인번호,카드번호,사번,사용일시,가맹점명,업종,승인금액,정산상태,영수증', ...range(4).map((i) => `HC${i},C2,E2,2026-11-0${i} 12:00,한밭식당,일반음식점,90000,${i > 1 ? '정산완료,Y' : '미정산,N'}`)],
  },
};

test('어떤 열을 준 적이 없는 연결의 거래는 그 열을 보는 지표에서만 빼고, 어느 연결에서 몇 건을 뺐는지 말한다', async () => {
  for (const [first, second] of [['공장', '본사'], ['본사', '공장']] as const) {
    const a = company();
    await upload(a, first, BOOKS[first]);
    if (first === '공장') {
      assert.deepEqual([(await see(a, 'P2P-02')).blank, (await see(a, 'CRD-08')).blank], [['매입 송장의 발주번호'], ['법인카드 사용의 정산 상태나 영수증 첨부']]);
      assert.deepEqual([open(a, 'P2P-02'), open(a, 'CRD-08')], [[], []]);
    }
    await upload(a, second, BOOKS[second]);
    assert.deepEqual([open(a, 'P2P-02'), open(a, 'CRD-08')], [['H1'], ['HC1']], `${first} 다음에 ${second}`);
    assert.deepEqual(await see(a, 'P2P-02'), { value: 1, missing: [], blank: [], leftOut: [{ source: '공장', table: '매입 송장', columns: ['발주번호'], rows: 5 }] });
    assert.deepEqual((await see(a, 'CRD-08')).leftOut, [{ source: '공장', table: '법인카드 사용', columns: ['정산 상태', '영수증 첨부'], rows: 5 }]);
    // 그 열을 보지 않는 지표에서는 빼지 않는다
    assert.deepEqual((await see(a, 'CRD-01')).leftOut, []);

    // 저장하기 전에 미리 계산한 수도 같다
    const now = (await a.call<IndicatorPreview>('admin', 'POST', '/api/indicators/P2P-02/preview', { entity_code: '*', params: { min_krw: 1_000_000 } })).json;
    assert.deepEqual([now.before.count, now.after.count], [1, 1]);
    // 법인카드 화면도 공장 카드를 정산하지 않았다거나 영수증이 없다고 하지 않는다
    assert.deepEqual((await a.call<CardSummary>('admin', 'GET', '/api/cards/summary?month=2026-11')).json.unsettled, { count: 1, amount: 90_000 });
    const { rows } = (await a.call<Page<CardTxn>>('admin', 'GET', '/api/cards/transactions?month=2026-11')).json;
    assert.deepEqual([...new Set(rows.filter((r) => r.txn_id.startsWith('FC')).map((r) => r.receipt_attached))], [null]);
    assert.deepEqual(rows.filter((r) => r.txn_id.startsWith('HC')).map((r) => r.receipt_attached).sort(), [0, 1, 1, 1]);
  }
});

test('연결 하나가 열을 더는 주지 않으면 거기서 난 알림을 조건이 사라졌다고 닫지 않고, 다시 줄 때 본다', async () => {
  const a = company();
  const plant = { 매입송장: BOOKS.본사.매입송장.map((x) => x.replace(/^H/, 'F')) };
  await upload(a, '본사', { 매입송장: BOOKS.본사.매입송장 });
  await upload(a, '공장', plant);
  assert.deepEqual(open(a, 'P2P-02'), ['F1', 'H1']);
  const set = (po: string | null) => a.mart.run("UPDATE ap_invoices SET po_no = :po WHERE invoice_id LIKE 'F%'", { po });
  const events = () => a.mart.all<{ note: string }>("SELECT note FROM alert_events JOIN risk_alerts USING (alert_id) WHERE ref_id = 'F1' ORDER BY event_id").map((r) => r.note).slice(1);
  set(null);
  for (let i = 0; i < 2; i += 1) assert.equal((await runDetection(a.env, { trigger: '직접 실행' })).resolved, 0);
  assert.deepEqual([open(a, 'P2P-02'), events(), (await see(a, 'P2P-02')).leftOut[0].source], [['F1', 'H1'], [], '공장']);
  set('PO-9');
  assert.equal((await runDetection(a.env, { trigger: '직접 실행' })).resolved, 1);
  assert.deepEqual([open(a, 'P2P-02'), events()], [['H1'], ['다시 계산해 보니 조건에 맞지 않아 닫았습니다.']]);
});

// ───────────── 원장을 다시 읽는 때 ─────────────

/** 표를 통째로 읽어 어느 열이 찼는지 본 조회를 모은다 */
function watch(db: Db): string[] {
  const seen: string[] = [];
  const { all } = db;
  db.all = (sql, params) => { const t = /FROM (?:main\.)?(\w+)(?: t WHERE| GROUP BY 1, 2$)/.exec(sql)?.[1]; if (t && sql.includes("<> ''")) seen.push(t); return all(sql, params); };
  return seen;
}

test('알림을 처리하거나 의견을 적었다고 원장을 처음부터 다시 읽지 않고, 원장이 바뀐 표만 다시 읽는다', async () => {
  const d = await demoApp();
  const look = async () => { for (const path of ['/api/dashboard', '/api/indicators', '/api/pool/KR10']) assert.equal((await d.call('admin', 'GET', path)).status, 200, path); };
  await look();
  const seen = watch(d.mart);
  const id = d.mart.get<{ id: string }>("SELECT alert_id AS id FROM risk_alerts WHERE status = '신규' ORDER BY 1 LIMIT 1")!.id;
  assert.equal((await d.call('risk', 'POST', `/api/alerts/${id}/comment`, { note: '담당자에게 물어보겠습니다' })).status, 200);
  await look();
  assert.deepEqual(seen, []);
  d.mart.run('UPDATE payments SET memo = memo WHERE rowid = (SELECT min(rowid) FROM payments)');
  await look();
  assert.deepEqual(seen, ['payments']);

  // 점검하는 프로세스가 읽어 둔 것은 화면을 여는 프로세스가 다시 읽지 않는다
  await runDetection({ ...d.ctx, now: d.ctx.now }, { trigger: '직접 실행' });
  const other = openNodeDb(d.mart.get<{ file: string }>("SELECT file FROM pragma_database_list WHERE name = 'main'")!.file);
  const again = watch(other);
  const { fit } = sourcesIn({ mart: other, sys: d.sys });
  for (const r of ALL_RULES) fit(INDICATOR[r.id], 'KR10');
  assert.deepEqual(again, []);
  other.close();
  d.close();
});

// 알림 상세: 데모에 있는 모든 알림이 오류 없이 나오는지, 원장 자료가 맞는지, 개인정보와 권한
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { AlertDetail, AlertList, RecordBlock } from '../src/core/api/contract.ts';
import { DETECTORS, INDICATORS } from '../src/core/detect/catalog.ts';
import { TABLE } from '../src/core/dict/tables.ts';
import { show } from '../src/core/format.ts';
import { CHECKLISTS, checklistFor } from '../src/core/services/checklists.ts';
import { createAlert } from '../src/core/services/new-alert.ts';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';

const TODAY = '2026-12-24';
const field = (r: RecordBlock, name: string) => r.fields.find((f) => f.name === name);

test('지표 80개와 탐지기 9개, 증빙 7종이 저마다 다른 점검 순서를 갖는다', () => {
  const ids = [...INDICATORS.map((i) => i.id), ...DETECTORS.map((d) => d.id), ...['receipt', 'tax_invoice', 'invoice', 'statement', 'contract', 'bankbook', 'bl'].map((k) => `DOC-${k}`)];
  assert.equal(ids.length, 96);
  const steps = new Map<string, string>();
  for (const id of ids) {
    const c = CHECKLISTS[id];
    assert.ok(c && c.steps.length >= 3 && c.steps.length <= 4, id);
    for (const s of [...c.steps, c.normal]) assert.match(s, /[다요]\.$/, `${id}: ${s}`);
    for (const s of c.steps) { assert.ok(!steps.has(s), `${id}와 ${steps.get(s)}에 같은 문장: ${s}`); steps.set(s, id); }
    for (const s of [...c.steps, c.normal]) assert.doesNotMatch(s, /[→—!]/, s);
  }
  for (const a of [{ indicator_id: 'USR-9', source: 'RULE' }, { indicator_id: 'MANUAL', source: 'MANUAL' }, { indicator_id: 'DOC-memo', source: 'DOC' }]) assert.ok(checklistFor(a).steps.length >= 3, a.indicator_id);
});

describe('데모 자료의 알림 상세', () => {
  let a: DemoApp;
  const all: AlertDetail[] = [];
  before(async () => { a = await demoApp(); for (const { id } of a.mart.all<{ id: string }>('SELECT alert_id AS id FROM risk_alerts ORDER BY alert_id')) { const r = await a.call<AlertDetail>('admin', 'GET', `/api/alerts/${id}`); assert.equal(r.status, 200, `${id} ${JSON.stringify(r.json)}`); all.push(r.json); } });
  after(() => a.close());
  const one = (ind: string): AlertDetail => { const d = all.find((x) => x.alert.indicator_id === ind); assert.ok(d, ind); return d; };
  const idOf = (where: string): string => a.mart.get<{ id: string }>(`SELECT alert_id AS id FROM risk_alerts WHERE ${where} ORDER BY alert_id LIMIT 1`)?.id as string;

  test('모든 알림에 원장 자료와 기준과 점검 순서가 있고 빈 값이 글자로 새지 않는다', () => {
    assert.ok(all.length > 300);
    const shown = new Set(all.map((d) => d.alert.indicator_id));
    assert.ok(INDICATORS.filter((i) => shown.has(i.id)).length >= 70 && DETECTORS.every((d) => shown.has(d.id)));
    for (const d of all) {
      const id = `${d.alert.alert_id} ${d.alert.indicator_id}`;
      assert.ok(d.records.length > 0, id);
      const text = [d.alert.title, d.alert.summary, d.logic, d.why, ...d.checklist, ...d.params.flatMap((p) => [p.label, p.value]), ...d.records.flatMap((r) => [r.label, ...r.fields.flatMap((f) => [f.label, show(f.value, f.format)])]), ...d.timeline.map((e) => e.note ?? '')];
      for (const t of text) assert.ok(t !== '' && !/undefined|NaN|null|\[object|Infinity|\{\w+\}/.test(t), `${id}: ${t}`);
      assert.ok(d.checklist.length >= 3 && d.logic && d.why, id);
      const per = new Map<string, number>();
      for (const r of d.records) { per.set(`${r.table}|${r.label}`, (per.get(`${r.table}|${r.label}`) ?? 0) + 1); assert.ok(TABLE[r.table] || r.table === 'custom', `${id} ${r.table}`); assert.ok(r.fields.length > 0, id); }
      assert.ok(Math.max(...per.values()) <= (d.alert.ref_type === 'kri' ? 13 : 10), `${id} ${JSON.stringify([...per])}`);
      assert.ok(d.records.some((r) => r.fields.some((f) => f.flag)) || d.alert.indicator_id.startsWith('USR') || d.alert.source === 'AI', `${id} 문제가 된 값 표시가 없다`);
    }
  });

  test('첫 자료는 알림이 가리키는 그 원장 건이고 값이 원장과 같다', () => {
    let n = 0;
    for (const d of all) {
      const t = TABLE[d.alert.ref_type];
      if (!t || d.alert.ref_type === 'kri' || d.alert.ref_id.includes('|') || t.key.filter((k) => k !== 'entity_code').length !== 1) continue;
      const key = t.key.find((k) => k !== 'entity_code') as string;
      const row = a.mart.get<Record<string, unknown>>(`SELECT * FROM ${t.name} WHERE entity_code = :e AND ${key} = :id`, { e: d.alert.entity_code, id: d.alert.ref_id });
      assert.ok(row, d.alert.alert_id);
      assert.deepEqual([d.records[0].table, d.records[0].ref_id], [t.name, d.alert.ref_id]);
      for (const f of d.records[0].fields.filter((x) => x.format === 'krw' && row[x.name] != null)) { assert.equal(f.value, row[f.name], `${d.alert.alert_id} ${f.name}`); n += 1; }
    }
    assert.ok(n > 300, String(n));
  });

  test('계좌를 바꾼 뒤 나간 지급은 변경 이력과 송장까지 이어 보인다', () => {
    const d = one('P2P-07');
    const by = (t: string) => d.records.filter((r) => r.table === t);
    for (const t of ['payments', 'ap_invoices', 'purchase_orders', 'goods_receipts', 'vendors', 'vendor_changes', 'bank_transactions']) assert.ok(by(t).length, t);
    assert.equal(field(by('payments')[0], 'payee_account')?.value, field(by('vendor_changes')[0], 'new_value')?.value);
    assert.ok(field(by('payments')[0], 'payee_account')?.flag && field(by('vendor_changes')[0], 'changed_by')?.flag);
    assert.ok(d.related.length && d.related.length <= 6 && d.related.every((r) => r.entity_code === d.alert.entity_code && r.alert_id !== d.alert.alert_id && r.event_date >= '2026-06-27'));
    assert.ok(d.risks.length && d.controls.length && d.controls.length <= 6);
    for (const r of d.risks) assert.ok(a.sys.get("SELECT 1 AS x FROM pool_items WHERE entity_code = :e AND risk_id = :r AND status = '적용'", { e: d.alert.entity_code, r: r.id }));
  });

  test('같은 거래에서 나온 다른 알림은 하나도 빠지지 않고 함께 볼 알림의 맨 앞에 나온다', () => {
    const deal = new Map(a.mart.all<{ id: string; k: string }>("SELECT alert_id AS id, entity_code || '|' || ref_type || '|' || ref_id AS k FROM risk_alerts").map((x) => [x.id, x.k]));
    let twins = 0;
    for (const d of all) {
      const id = d.alert.alert_id;
      const mates = [...deal].filter(([x, k]) => x !== id && k === deal.get(id)).map(([x]) => x);
      const same = d.related.filter((r) => r.same).map((r) => r.alert_id);
      assert.deepEqual(mates.filter((x) => !same.includes(x)), [], id);
      assert.deepEqual(d.related.slice(0, same.length).map((r) => r.alert_id), same, id);
      assert.equal(d.related.length, Math.max(same.length, Math.min(6, d.relatedTotal.all)), id);
      assert.ok(d.related.filter((r) => r.status !== '종결').length <= d.relatedTotal.open && d.relatedTotal.open <= d.relatedTotal.all, id);
      twins += mates.length ? 1 : 0;
    }
    assert.ok(twins > 20, String(twins));
  });

  test("'함께 볼 알림 N건 모두 보기'를 누르면 상세에서 센 그 건들이 그대로 나온다", async () => {
    const list = async (id: string, more = '', user = 'admin') => (await a.call<AlertList>(user, 'GET', `/api/alerts?related=${id}${more}`)).json;
    const cut = all.filter((d) => d.relatedTotal.all > d.related.length);
    // 카드 알림은 같은 직원에게서 나온 것까지 센다. 상대로만 찾으면 그 수가 나오지 않는다
    const byParty = a.mart.all<{ k: string; n: number }>("SELECT entity_code || '|' || coalesce(party, '') AS k, count(*) AS n FROM risk_alerts GROUP BY 1");
    const party = new Map(byParty.map((x) => [x.k, x.n - 1]));
    assert.ok(cut.filter((d) => party.get(`${d.alert.entity_code}|${d.alert.party ?? ''}`) !== d.relatedTotal.all).length > 20, String(cut.length));
    for (const d of cut) {
      const id = d.alert.alert_id;
      // 다른 법인을 고른 채 눌러도 그 알림의 법인에서 찾는다
      const r = await list(id, '&scope=KR60&size=200');
      const ids = r.rows.map((x) => x.alert_id);
      assert.deepEqual([r.total, new Set(ids).size, ids.includes(id), d.related.filter((x) => !ids.includes(x.alert_id)).length], [d.relatedTotal.all, Math.min(200, r.total), false, 0], id);
      assert.equal((await list(id, '&status=open&size=1')).total, d.relatedTotal.open, id);
    }
    // 다른 조건은 그 안에서 거른다
    const [d] = cut;
    const top = await list(d.alert.alert_id, `&severity=${d.related[0].severity}&size=200`);
    assert.ok(top.total > 0 && top.total <= d.relatedTotal.all && top.rows.every((x) => x.severity === d.related[0].severity));
    // 없는 알림과 볼 수 없는 알림은 똑같이 비어 있다
    const far = cut.find((x) => x.alert.entity_code === 'KR60') ?? cut.find((x) => x.alert.entity_code !== 'VN11')!;
    assert.deepEqual([(await list('A-0')).total, (await list(far.alert.alert_id, '', 'vn11')).total], [0, 0]);
  });

  test('비율형 지표는 월별 값과 큰 거래를 함께 보이고, 단계 기준을 알려 준다', () => {
    const d = one('P2P-15');
    const [, month] = d.alert.ref_id.split(':');
    const want = a.mart.all<{ month: string; value: number }>("SELECT month, value FROM kri_values WHERE indicator_id = 'P2P-15' AND entity_code = :e AND month <= :m ORDER BY month DESC LIMIT 13", { e: d.alert.entity_code, m: month });
    assert.deepEqual(d.records.filter((r) => r.table === 'kri_values').map((r) => [field(r, 'month')?.value, field(r, 'value')?.value]), want.map((w) => [w.month, w.value]));
    assert.ok(d.records.some((r) => r.table === 'purchase_orders'));
    assert.deepEqual(d.params.map((p) => p.label), ['주의 단계', '경고 단계', '위험 단계']);
  });

  test('반품률 급변은 탐지기가 본 숫자와 같은 값을 보인다', () => {
    const d = all.find((x) => x.alert.indicator_id === 'AI-TRD' && x.alert.title.includes('반품률'))!;
    const w = a.mart.get<{ v: number }>("SELECT 100.0 * (SELECT sum(amount_krw) FROM sales_returns WHERE entity_code = 'KR60' AND return_date LIKE '2026-11%') / (SELECT sum(amount_krw) FROM ar_invoices WHERE entity_code = 'KR60' AND revenue_date LIKE '2026-11%') AS v")!.v;
    assert.equal(d.alert.entity_code, 'KR60');
    assert.ok(Math.abs(Number(field(d.records[0], 'ratio')?.value) - w) < 1e-9);
    assert.ok(d.alert.summary.includes(`${Math.round(w * 10) / 10}%`), d.alert.summary);
  });

  test('법인마다 다른 기준값을 문장에 채운다', async () => {
    const id = idOf("indicator_id = 'P2P-07'");
    const { entity_code } = a.mart.get<{ entity_code: string }>('SELECT entity_code FROM risk_alerts WHERE alert_id = :id', { id })!;
    const put = await a.call('admin', 'PUT', '/api/indicators/P2P-07/config', { entity_code, params: { days: 30, min_krw: 20_000_000 } });
    if (put.status !== 200) return assert.fail(JSON.stringify(put.json));
    const d = (await a.call<AlertDetail>('admin', 'GET', `/api/alerts/${id}`)).json;
    assert.match(d.logic, /30일 안에.*2,000만 원/);
    assert.deepEqual(d.params.map((p) => p.value), ['30일', '2,000만 원']);
  });

  test('계좌와 연락처는 볼 권한이 있는 사람에게만 그대로 보인다', async () => {
    const id = idOf("indicator_id = 'P2P-08' AND entity_code = 'KR30'");
    const raw = a.mart.get<{ acc: string; phone: string }>("SELECT bank_account AS acc, phone FROM vendors WHERE entity_code = 'KR30' AND vendor_id = (SELECT ref_id FROM risk_alerts WHERE alert_id = :id)", { id })!;
    for (const [user, open] of [['admin', true], ['risk', true], ['kr30', false], ['audit', false]] as const) {
      const r = await a.call<AlertDetail>(user, 'GET', `/api/alerts/${id}`);
      assert.equal(r.status, 200);
      const body = JSON.stringify(r.json);
      assert.deepEqual([body.includes(raw.acc), body.includes(raw.phone)], [open, open], user);
      // 가려도 두 계좌가 같다는 것은 알 수 있다
      if (!open) assert.equal(new Set(r.json.records.filter((x) => x.fields.some((f) => f.name === 'bank_account' && f.flag)).map((x) => field(x, 'bank_account')?.value)).size, 1);
    }
    // 원장 어디에도 가리지 않은 급여 계좌가 남지 않는다
    const accounts = a.mart.all<{ v: string }>("SELECT bank_account AS v FROM employees WHERE entity_code = 'KR30' AND bank_account IS NOT NULL UNION SELECT phone FROM employees WHERE entity_code = 'KR30' AND phone IS NOT NULL").map((r) => r.v);
    for (const { id: x } of a.mart.all<{ id: string }>("SELECT alert_id AS id FROM risk_alerts WHERE entity_code = 'KR30'")) {
      const body = JSON.stringify((await a.call('kr30', 'GET', `/api/alerts/${x}`)).json);
      for (const v of accounts) assert.ok(!body.includes(v), `${x} ${v}`);
    }
  });

  test('볼 수 없는 알림과 없는 알림은 같은 말로 답한다', async () => {
    const mine = idOf("entity_code = 'KR10'");
    const no = await a.call('kr20', 'GET', '/api/alerts/A-99999');
    const other = await a.call('kr20', 'GET', `/api/alerts/${mine}`);
    assert.deepEqual([other.status, other.json], [404, no.json]);
    assert.equal(no.status, 404);
    assert.equal((await a.call('admin', 'GET', "/api/alerts/A-1'%20OR%201=1")).status, 404);
    assert.equal((await a.call(null, 'GET', `/api/alerts/${mine}`)).status, 401);
  });

  test('처리 권한과 담당할 수 있는 사람을 함께 알려 준다', async () => {
    const id = idOf("entity_code = 'VN11' AND status = '신규'");
    for (const [user, act] of [['admin', true], ['kr10', true], ['vn11', true], ['audit', false]] as const) assert.equal((await a.call<AlertDetail>(user, 'GET', `/api/alerts/${id}`)).json.canAct, act);
    const d = (await a.call<AlertDetail>('vn11', 'GET', `/api/alerts/${id}`)).json;
    assert.deepEqual(d.assignees.map((x) => x.id).sort(), ['admin', 'kr10', 'risk', 'vn11']);
    assert.deepEqual(d.transitions, ['확인중', '소명요청', '종결']);
  });

  test('증빙 대사 알림과 지운 직접 지표도 기준이 빈칸이 아니다', async () => {
    const user = { id: 'admin', name: '시험' };
    const pay = a.mart.get<{ id: string }>("SELECT payment_id AS id FROM payments WHERE entity_code = 'KR10' LIMIT 1")!.id;
    const base = { entity_code: 'KR10', process: 'P2P' as const, severity: 2 as const, summary: '문서와 원장의 금액이 다릅니다.', event_date: TODAY };
    const doc = createAlert(a.ctx, user, { ...base, source: 'DOC', indicator_id: 'DOC-bankbook', indicator_name: '통장 사본 대사', title: '통장 사본의 계좌가 다름', ref_type: 'payments', ref_id: pay, evidence: { facts: [{ label: '문서의 계좌번호', value: '110-234-567890', flag: true }, { label: '차이', value: 1000, format: 'krw' }] } }).alert_id;
    const d = (await a.call<AlertDetail>('admin', 'GET', `/api/alerts/${doc}`)).json;
    assert.ok(d.logic && d.why && d.checklist.length >= 3 && d.records[0].ref_id === pay);
    assert.ok(JSON.stringify(d.alert.evidence).includes('110-234-567890'));
    assert.ok(!JSON.stringify((await a.call('audit', 'GET', `/api/alerts/${doc}`)).json).includes('110-234-567890'));
    // 문서와 다른 원장 쪽 칸에도 표시가 붙고, 입고에서 발주와 거래처까지 이어진다
    const gr = a.mart.get<{ id: string; qty: number }>("SELECT gr_no AS id, qty FROM goods_receipts WHERE entity_code = 'KR10' AND qty < 1000 AND po_no IS NOT NULL LIMIT 1")!;
    const st = createAlert(a.ctx, user, { ...base, source: 'DOC', indicator_id: 'DOC-statement', indicator_name: '거래명세서 대사', title: '거래명세서의 수량이 다름', ref_type: 'goods_receipts', ref_id: gr.id, evidence: { facts: [{ label: '문서의 수량', value: gr.qty + 5, format: 'num', flag: true }, { label: '원장의 수량', value: gr.qty, format: 'num' }] } }).alert_id;
    const s = (await a.call<AlertDetail>('admin', 'GET', `/api/alerts/${st}`)).json;
    assert.ok(field(s.records[0], 'qty')?.flag);
    for (const t of ['purchase_orders', 'vendors']) assert.ok(s.records.some((r) => r.table === t), t);
    const usr = idOf("indicator_id = 'USR-02'");
    a.sys.run("DELETE FROM custom_indicators WHERE id = 'USR-02'");
    const gone = (await a.call<AlertDetail>('admin', 'GET', `/api/alerts/${usr}`)).json;
    assert.match(gone.logic, /지금은 지운 지표/);
    assert.ok(gone.why && gone.records.length);
    // 원장에서 사라진 건은 알림을 만들 때 남긴 값으로 보인다
    const lost = idOf("indicator_id = 'P2P-06' AND status = '종결'");
    a.mart.run('DELETE FROM payments WHERE payment_id = (SELECT ref_id FROM risk_alerts WHERE alert_id = :id)', { id: lost });
    const l = (await a.call<AlertDetail>('admin', 'GET', `/api/alerts/${lost}`)).json;
    assert.ok(l.records.length === 1 && l.records[0].fields.length > 3);
    // 깨진 증거가 있어도 열린다
    a.mart.run("UPDATE risk_alerts SET evidence = '{깨짐' WHERE alert_id = :id", { id: lost });
    assert.equal((await a.call('admin', 'GET', `/api/alerts/${lost}`)).status, 200);
  });
});

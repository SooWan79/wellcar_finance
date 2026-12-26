// 법인카드. '취소되지 않은 사용'의 기준은 카드 지표의 SQL을 그대로 옮겨 와 견준다.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { CardPerson, CardSummary, CardTxn, Page } from '../src/core/api/contract.ts';
import { RULE } from '../src/core/detect/rules/index.ts';
import type { Db } from '../src/core/db/types.ts';
import { maskCard } from '../src/core/services/cards.ts';
import { testApp } from './helpers/app.ts';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';
import { stopwatch } from './helpers/clock.ts';

type Used = { entity_code: string; txn_id: string; card_id: string; emp_id: string | null; used_at: string; merchant_name: string; merchant_category: string | null; amount_krw: number; settlement_status: string; memo: string | null };
type Txns = Page<CardTxn> & { amount: number };

/** 카드 지표가 쓰는 used 표 */
function usedRows(mart: Db, codes: string[]): Used[] {
  const sql = String(RULE.get('CRD-01')?.sql);
  const head = sql.slice(0, sql.lastIndexOf('v.txn_id IS NULL') + 'v.txn_id IS NULL'.length);
  return mart.all<Used>(`${head.replace(/\{scope:(\w+)\}/g, `$1.entity_code IN (${codes.map((c) => `'${c}'`).join(',')})`)}) SELECT * FROM used`);
}
const sum = (l: { amount_krw: number }[]): number => l.reduce((n, x) => n + x.amount_krw, 0);
const near = (x: number | null, y: number, what = ''): void => assert.ok(x != null && Math.abs(x - y) < 0.01, `${what} ${x} ${y}`);

describe('데모 자료의 법인카드', () => {
  let a: DemoApp;
  let used: Used[];
  let flagged: Set<string>;
  before(async () => {
    a = await demoApp();
    used = usedRows(a.mart, a.mart.all<{ c: string }>('SELECT entity_code AS c FROM entities').map((r) => r.c));
    flagged = new Set(a.mart.all<{ k: string }>("SELECT entity_code || ref_id AS k FROM risk_alerts WHERE ref_type = 'card_transactions' AND (verdict IS NULL OR verdict IN ('정탐', '예외승인'))").map((r) => r.k));
  });
  after(() => a.close());
  const get = async <T>(user: string, path: string): Promise<T> => { const r = await a.call<T>(user, 'GET', `/api/cards/${path}`); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };

  for (const [user, scope, codes, month] of [['admin', 'ALL', null, '2026-12'], ['admin', 'KR40', ['KR40'], '2026-11'], ['admin', 'KR20', ['KR20', 'DE21'], '2026-10'], ['vn11', 'ALL', ['VN11'], '2026-12'], ['admin', 'ALL', null, '2025-12']] as const) {
    test(`${user} ${scope} ${month} 합계가 지표의 기준과 같다`, async () => {
      const s = await get<CardSummary>(user, `summary?scope=${scope}&month=${month}`);
      const rows = used.filter((r) => !codes || (codes as readonly string[]).includes(r.entity_code));
      const mine = rows.filter((r) => r.used_at.startsWith(month));
      assert.ok(mine.length > 0);
      near(s.amount, sum(mine)); assert.equal(s.count, mine.length);
      assert.equal(s.people, new Set(mine.map((r) => r.entity_code + r.emp_id)).size);
      assert.deepEqual(s.months.length, 13);
      for (const t of s.trend) near(t.amount, sum(rows.filter((r) => r.used_at.startsWith(t.month))), t.month);
      const open = mine.filter((r) => r.settlement_status !== '정산완료');
      assert.equal(s.unsettled.count, open.length); near(s.unsettled.amount, sum(open));

      assert.equal(s.categories.reduce((n, c) => n + c.count, 0), mine.length);
      near(s.categories.reduce((n, c) => n + c.amount, 0), sum(mine));
      assert.ok(s.categories.length <= 9);
      near(s.categories[0].amount, sum(mine.filter((r) => r.merchant_category === s.categories[0].category)));
      assert.deepEqual([s.hours.length, s.hours[0].length], [7, 24]);
      for (const r of [mine[0], mine[mine.length - 1]]) {
        const wd = (new Date(`${r.used_at.slice(0, 10)}T00:00:00Z`).getUTCDay() + 6) % 7;
        const same = mine.filter((x) => (new Date(`${x.used_at.slice(0, 10)}T00:00:00Z`).getUTCDay() + 6) % 7 === wd && x.used_at.slice(11, 13) === r.used_at.slice(11, 13));
        assert.equal(s.hours[wd][+r.used_at.slice(11, 13)].count, same.length);
      }
      assert.equal(s.hours.flat().reduce((n, h) => n + h.count, 0), mine.length);
      assert.ok(s.topPeople.length <= 10 && s.topMerchants.length <= 10);

      // 법인별 합계와 사람 목록은 위의 합계를 나눈 것이다
      const parts = (k: 'count' | 'amount' | 'flagged' | 'open' | 'unsettled'): number => s.entities.reduce((n, e) => n + (e[k] ?? 0), 0);
      near(parts('amount'), s.amount);
      assert.deepEqual([parts('count'), parts('open'), parts('unsettled')], [s.count, s.flagged.open, s.unsettled.count]);
      for (const e of s.entities) near(e.amount, sum(mine.filter((r) => r.entity_code === e.entity_code)), e.entity_code);
      if (s.basis !== 'kri') assert.equal(parts('flagged'), s.flagged.count);
      assert.ok(s.flagged.open <= s.flagged.count);
      assert.ok(s.flaggedPeople.every((p, i, l) => p.flagged > 0 && (i === 0 || l[i - 1].flagged >= p.flagged)), '알림이 많은 사람부터 나와야 한다');
      assert.equal(s.flaggedPeople.length, Math.min(10, s.flagged.people), '알림이 있는 사람만 나온다');
      const [p, m] = [s.topPeople[0], s.topMerchants[0]];
      near(p.amount, sum(mine.filter((r) => r.entity_code === p.entity_code && r.emp_id === p.emp_id)));
      near(m.amount, sum(mine.filter((r) => r.merchant_name === m.merchant_name)));

      if (s.basis === 'alert') {
        const hit = mine.filter((r) => flagged.has(r.entity_code + r.txn_id));
        assert.equal(s.flagged.count, hit.length); near(s.flagged.amount, sum(hit));
        assert.equal(s.hours.flat().reduce((n, h) => n + h.flagged, 0), hit.length);
        assert.equal(s.categories.reduce((n, c) => n + c.flagged, 0), hit.length);
      } else {
        const kri = a.mart.get<{ n: number; s: number }>(`SELECT sum(value) AS n, sum(amount_krw) AS s FROM kri_values WHERE (indicator_id LIKE 'CRD-%' OR indicator_id = 'AI-CRD') AND month = :month`, { month });
        assert.equal(s.flagged.count, kri?.n); near(s.flagged.amount, kri?.s ?? 0);
        assert.equal(s.rules.reduce((n, r) => n + r.count, 0), kri?.n);
      }
      assert.equal(s.trend.find((t) => t.month === month)?.flagged, s.flagged.count);
    });
  }

  test('이번 달은 지난달 같은 날 같은 시각까지, 지난 달은 그 앞 달 전체와 견준다', async () => {
    const newest = a.mart.get<{ at: string }>("SELECT max(used_at) AS at FROM card_transactions WHERE used_at < '2026-12-25'")!.at;
    assert.match(newest, /^2026-12-24 /);
    near((await get<CardSummary>('admin', 'summary')).prevAmount, sum(used.filter((r) => r.used_at >= '2026-11-01' && r.used_at <= newest.replace('2026-12', '2026-11'))));
    near((await get<CardSummary>('admin', 'summary?month=2026-10')).prevAmount, sum(used.filter((r) => r.used_at.startsWith('2026-09'))));
    near((await get<CardSummary>('admin', 'summary?month=2025-12')).prevAmount, sum(used.filter((r) => r.used_at.startsWith('2025-11'))));
  });

  test('내역은 요약과 합계가 같고 거르기와 쪽 넘기기가 맞는다', async () => {
    const dec = used.filter((r) => r.used_at.startsWith('2026-12'));
    const s = await get<CardSummary>('admin', 'summary');
    const seen = new Set<string>();
    let page = 1;
    for (;;) {
      const t = await get<Txns>('admin', `transactions?size=100&page=${page}&sort=amount`);
      assert.equal(t.total, s.count); near(t.amount, s.amount);
      for (const r of t.rows) seen.add(r.entity_code + r.txn_id);
      if (t.rows.length < 100) break;
      page += 1;
    }
    assert.deepEqual([...seen].sort(), dec.map((r) => r.entity_code + r.txn_id).sort());

    const any = await get<Txns>('admin', 'transactions?flag=any&size=100&sort=risk');
    assert.equal(any.total, s.flagged.count);
    assert.ok(any.rows.every((r) => r.flags.length && r.flags.every((f) => a.mart.get('SELECT 1 FROM risk_alerts WHERE alert_id = :id AND ref_id = :r AND entity_code = :e AND verdict IS NOT :v', { id: f.alert_id, r: r.txn_id, e: r.entity_code, v: '오탐' }))));
    const risk = any.rows.map((r) => Math.max(0, ...r.flags.filter((f) => f.status !== '종결').map((f) => f.severity)));
    assert.deepEqual(risk, [...risk].sort((x, y) => y - x));
    for (const r of s.rules) assert.equal((await get<Txns>('admin', `transactions?flag=${r.id}`)).total, r.count, r.id);
    for (const c of s.categories) assert.equal((await get<Txns>('admin', `transactions?category=${encodeURIComponent(c.category)}`)).total, c.count, c.category);
    const [p, m] = [s.topPeople[0], s.topMerchants[0]];
    assert.equal((await get<Txns>('admin', `transactions?emp=${encodeURIComponent(`${p.entity_code}|${p.emp_id}`)}`)).total, p.count);
    assert.equal((await get<Txns>('admin', `transactions?merchant=${encodeURIComponent(m.merchant_name)}`)).total, m.count);
    const h = s.hours[3][12].count;
    assert.equal((await get<Txns>('admin', 'transactions?weekday=3&hour=12')).total, h);
    assert.ok((await get<Txns>('admin', `transactions?q=${encodeURIComponent(p.emp_name)}`)).total >= p.count);
    // LIKE의 특수 글자는 글자 그대로 찾는다
    assert.equal((await get<Txns>('admin', 'transactions?q=%25')).total, dec.filter((r) => r.merchant_name.includes('%') || r.memo?.includes('%')).length);
  });

  test('잘못된 입력은 돌려보낸다', async () => {
    for (const q of ['summary?month=2026-13', 'summary?month=2020-01', "summary?month=2026-12'", 'transactions?sort=x', 'transactions?weekday=7', 'transactions?hour=-1', 'transactions?hour=abc', `transactions?q=${'a'.repeat(101)}`, 'transactions?month=9999-99'])
      assert.equal((await a.call('admin', 'GET', `/api/cards/${q}`)).status, 400, q);
    const t = await get<Txns>('admin', "transactions?merchant=' OR 1=1 --&page=999999999&size=99999");
    assert.deepEqual([t.rows, t.total, t.size], [[], 0, 100]);
  });

  test('권한 밖 법인은 요약에 섞이지 않고, 사람은 없는 것과 똑같이 답한다', async () => {
    assert.ok((await get<Txns>('vn11', 'transactions?size=100')).rows.every((r) => r.entity_code === 'VN11'));
    assert.equal((await a.call('vn11', 'GET', '/api/cards/summary?scope=KR40')).status, 403);
    const hidden = await a.call('vn11', 'GET', '/api/cards/people/KR40/E1010');
    const missing = await a.call('admin', 'GET', '/api/cards/people/KR40/NOPE');
    assert.deepEqual([hidden.status, hidden.json], [404, missing.json]);
    assert.equal((await a.call('admin', 'GET', '/api/cards/people/XX/E1')).status, 404);
  });

  test('한 사람의 달마다 쓴 돈, 동료 중간값, 업종이 원장과 같다', async () => {
    const p = await get<CardPerson>('admin', 'people/KR40/E1010');
    const mine = used.filter((r) => r.entity_code === 'KR40' && r.emp_id === 'E1010');
    for (const m of p.months) { const l = mine.filter((r) => r.used_at.startsWith(m.month)); near(m.amount, sum(l)); assert.equal(m.count, l.length); }
    assert.equal(p.transactions.length, mine.filter((r) => r.used_at.startsWith('2026-12')).length);
    assert.equal(p.alerts.length, a.mart.get<{ n: number }>("SELECT count(*) AS n FROM risk_alerts a JOIN card_transactions t ON t.txn_id = a.ref_id AND t.entity_code = a.entity_code WHERE a.ref_type = 'card_transactions' AND t.entity_code = 'KR40' AND t.emp_id = 'E1010' AND ifnull(a.verdict, '-') NOT IN ('오탐', '조건해소')")?.n);
    assert.match(p.person.card_id ?? '', /\*/);

    // 직무가 법인에 한 명뿐이라 볼 수 있는 모든 법인의 같은 직무와 견준다
    assert.equal(p.peer.basis, 'group');
    const team = a.mart.all<{ k: string }>("SELECT DISTINCT p.entity_code || p.emp_id AS k FROM employees p, cards c WHERE c.entity_code = p.entity_code AND c.emp_id = p.emp_id AND p.status = '재직' AND p.job = (SELECT job FROM employees WHERE entity_code = 'KR40' AND emp_id = 'E1010') AND p.entity_code || p.emp_id <> 'KR40E1010'").map((r) => r.k);
    assert.equal(p.peer.people, team.length);
    const each = team.map((k) => sum(used.filter((r) => r.used_at.startsWith('2026-12') && r.entity_code + r.emp_id === k))).sort((x, y) => x - y);
    const mid = Math.floor(each.length / 2);
    near(p.peer.amount, Math.round(each.length % 2 ? each[mid] : (each[mid - 1] + each[mid]) / 2));
    // 자기 법인만 보는 사람에게는 다른 법인의 동료 값을 주지 않는다
    assert.deepEqual((await get<CardPerson>('kr40', 'people/KR40/E1010')).peer, { amount: 0, count: 0, people: 0, basis: 'entity' });
  });

  test('답하는 데 150ms를 넘지 않는다', async () => {
    for (const p of ['summary', 'transactions?sort=risk', 'people/KR40/E1010']) {
      const ms: number[] = [];
      for (let i = 0; i < 5; i++) { const t = stopwatch(); await get('admin', p); ms.push(t()); }
      assert.ok(ms.sort((x, y) => x - y)[2] < 150, `${p} ${ms.join(', ')}`);
    }
  });
});

describe('작은 자료로 보는 경계', () => {
  const pay = (txn_id: string, used_at: string, amount_krw: number, x: Record<string, string | number | null> = {}) => ({ txn_id, used_at, amount_krw, amount: amount_krw, currency: 'KRW', card_id: 'C1', emp_id: 'E1', merchant_name: '가게', merchant_category: '카페', approval_status: '승인', settlement_status: '정산완료', ...x });

  test('취소 전표와 승인 취소는 지표와 같은 기준으로 빠진다', async () => {
    const a = testApp();
    a.add('card_transactions',
      pay('T1', '2026-11-30 12:00:00', 10_000), pay('T2', '2026-12-01 12:00:00', 10_000), pay('T3', '2026-12-02 12:00:00', -10_000), // 바로 앞의 T2만 지운다
      pay('T4', '2026-12-03 12:00:00', 10_000), // 취소 뒤에 다시 쓴 것
      pay('T5', '2026-12-04 12:00:00', 20_000, { approval_status: '취소' }),
      pay('T6', '2026-12-05 12:00:00', 30_000), pay('T7', '2026-12-06 12:00:00', -5_000), // 일부 취소는 원래 건을 둔다
      pay('T8', '2026-11-20 12:00:00', 7_000, { card_id: 'C2' }), pay('T9', '2026-12-10 12:00:00', -7_000, { card_id: 'C2' }), // 다음 달에 온 취소가 지난달 건을 지운다
      pay('T10', '2026-12-07', 1_000, { emp_id: null, merchant_name: null, merchant_category: null }), pay('T11', '2026-12-25 09:00:00', 9_999)); // 날짜만 온 건, 내일 날짜 건
    const s = (await a.call<CardSummary>('admin', 'GET', '/api/cards/summary')).json;
    const rule = usedRows(a.mart, ['KR10']).filter((r) => r.used_at < '2026-12-25');
    assert.deepEqual(rule.map((r) => r.txn_id).sort(), ['T1', 'T10', 'T4', 'T6']);
    assert.equal(s.amount, 41_000); assert.equal(s.count, 3); assert.equal(s.people, 1);
    assert.equal(s.trend.find((t) => t.month === '2026-11')?.amount, 10_000);
    assert.equal((await a.call<CardSummary>('admin', 'GET', '/api/cards/summary?month=2026-11')).json.amount, 10_000);
    assert.equal(s.hours.flat().reduce((n, h) => n + h.count, 0), 2);
    assert.deepEqual(s.categories.map((c) => c.category), ['카페', '업종 미상']);
    const t = (await a.call<Txns>('admin', 'GET', '/api/cards/transactions?category=업종 미상')).json;
    assert.deepEqual([t.rows[0].txn_id, t.rows[0].merchant_name, t.rows[0].emp_name, t.rows[0].emp_id], ['T10', '가맹점 미상', '사용자 미상', '']);
    assert.equal((await a.call<Txns>('admin', 'GET', '/api/cards/transactions?month=2026-11')).json.total, 1);
    // 인사 자료에 없는 사번
    const p = (await a.call<CardPerson>('admin', 'GET', '/api/cards/people/KR10/E1')).json;
    assert.deepEqual([p.person.emp_name, p.person.card_id, p.peer.people], ['사번 E1', null, 0]);
  });

  test('날짜만 받은 사용은 0시에 쓴 것으로 보이지 않고, 지난달은 같은 날 하루를 다 넣어 견준다', async () => {
    const a = testApp();
    a.add('card_transactions',
      pay('P1', '2026-11-10 00:00:00', 5_000), pay('P2', '2026-11-11 00:00:00', 7_000),
      pay('T1', '2026-12-03 00:00:00', 10_000), pay('T2', '2026-12-10 00:00:00', 20_000), pay('T3', '2026-12-09 19:30:00', 30_000));
    a.mart.run(`INSERT INTO risk_alerts (alert_id, entity_code, source, indicator_id, indicator_name, severity, ref_type, ref_id, status, dedupe_key)
      VALUES ('A-1', 'KR10', 'RULE', 'CRD-09', '접대비 1인당 한도 초과', 2, 'card_transactions', 'T1', '신규', 'a')`);
    const s = (await a.call<CardSummary>('admin', 'GET', '/api/cards/summary')).json;
    assert.deepEqual([s.count, s.untimed, s.prevAmount], [3, 2, 5_000]);
    assert.deepEqual(s.hours.flatMap((h, d) => h.map((x, i) => [d, i, x.count, x.flagged])).filter((x) => x[2] || x[3]), [[2, 19, 1, 0]]);
    const at = async (q: string): Promise<string[]> => (await a.call<Txns>('admin', 'GET', `/api/cards/transactions?${q}`)).json.rows.map((r) => r.txn_id);
    assert.deepEqual([await at('hour=0'), await at('weekday=3'), await at('weekday=2')], [[], [], ['T3']]);
  });

  test('정산이나 영수증 칸을 받지 않은 법인은 끝나지 않았다거나 없다고 하지 않는다', async () => {
    const a = testApp();
    a.add('card_transactions', pay('T1', '2026-12-01 12:00:00', 1_000, { settlement_status: null }), pay('T2', '2026-12-02 12:00:00', 2_000, { settlement_status: null }),
      ...[pay('V1', '2026-12-01 12:00:00', 3_000, { receipt_attached: 1 }), pay('V2', '2026-12-02 12:00:00', 4_000, { settlement_status: null })].map((x) => ({ ...x, entity_code: 'VN11' })));
    const s = (await a.call<CardSummary>('admin', 'GET', '/api/cards/summary')).json;
    assert.deepEqual(s.unsettled, { count: 1, amount: 4_000 });
    assert.deepEqual(Object.fromEntries(s.entities.map((e) => [e.entity_code, e.unsettled])), { KR10: null, VN11: 1 });
    const rows = (await a.call<Txns>('admin', 'GET', '/api/cards/transactions')).json.rows;
    assert.deepEqual(Object.fromEntries(rows.map((r) => [r.txn_id, r.receipt_attached])), { T1: null, T2: null, V1: 1, V2: 0 });
  });

  test('달을 고르지 않으면 볼 것이 쌓인 가장 가까운 달을 열고, 이번 달을 두고 골랐으면 그렇게 알린다', async () => {
    const a = testApp();
    const days = (n: number, month: string, entity_code = 'KR10') => Array.from({ length: n }, (_, i) => ({ ...pay(`${entity_code}${month}-${i}`, `${month}-${String(i + 1).padStart(2, '0')} 12:00:00`, 1_000), entity_code }));
    const open = async (user = 'admin', q = '') => { const s = (await a.call<CardSummary>(user, 'GET', `/api/cards/summary${q}`)).json; return [s.month, s.count, s.insteadOf]; };
    a.add('card_transactions', ...days(9, '2026-10'));
    assert.deepEqual(await open(), ['2026-10', 9, { month: '2026-12', count: 0 }], '10월까지만 자료를 받은 회사');

    a.add('card_transactions', ...days(9, '2026-11'), ...days(1, '2026-12'), ...days(1, '2026-12', 'VN11'));
    assert.deepEqual(await open(), ['2026-11', 9, { month: '2026-12', count: 2 }]);
    assert.deepEqual(await open('admin', '?month=2026-12'), ['2026-12', 2, undefined], '고른 달은 그대로 연다');
    // 법인을 바꿔 보는 사이에 달이 바뀌면 다른 달끼리 견주게 된다
    assert.deepEqual(await open('admin', '?scope=VN11'), ['2026-11', 0, { month: '2026-12', count: 1 }]);
    assert.deepEqual(await open('vn11'), ['2026-12', 1, undefined], '볼 수 있는 법인만 센다');
    // 목록과 사람 창도 같은 달을 연다
    assert.equal((await a.call<Txns>('admin', 'GET', '/api/cards/transactions')).json.total, 9);
    assert.equal((await a.call<CardPerson>('admin', 'GET', '/api/cards/people/KR10/E1')).json.month, '2026-11');

    a.add('card_transactions', { ...pay('T', '2026-12-20 12:00:00', 1_000) });
    assert.deepEqual(await open(), ['2026-12', 3, undefined], '앞 달의 4분의 1이 쌓이면 이번 달이다');
  });

  test('사람 창의 카드 알림은 찾은 날이 아니라 쓴 날의 최근 순서다', async () => {
    const a = testApp();
    const used = ['2026-10-20', '2026-12-10', '2026-12-18'];
    a.add('card_transactions', ...used.map((d, i) => pay(`T${i}`, `${d} 12:00:00`, 1_000)));
    // 10월에 쓴 건을 오늘 찾았다
    a.add('risk_alerts', ...['2026-12-24', '2026-12-11', '2026-12-19'].map((d, i) => ({ alert_id: `A-${i}`, source: 'AI', indicator_id: 'AI-CRD', indicator_name: '법인카드 사용 패턴', severity: 2, ref_type: 'card_transactions', ref_id: `T${i}`, status: '신규', dedupe_key: `k${i}`, event_date: used[i], detected_at: `${d} 06:10:00` })));
    const p = (await a.call<CardPerson>('admin', 'GET', '/api/cards/people/KR10/E1')).json;
    assert.deepEqual(p.alerts.map((x) => x.event_date), [...used].reverse());
  });

  test('자료가 없으면 빈 화면이 된다', async () => {
    const a = testApp();
    const s = (await a.call<CardSummary>('admin', 'GET', '/api/cards/summary')).json;
    assert.deepEqual([s.amount, s.prevAmount, s.count, s.rules, s.categories, s.topPeople], [0, null, 0, [], [], []]);
    assert.equal(s.trend.length, 13);
    assert.deepEqual((await a.call<Txns>('admin', 'GET', '/api/cards/transactions')).json, { rows: [], total: 0, page: 1, size: 30, amount: 0 });
  });

  test('가려지지 않은 카드번호는 권한이 있어야 보인다', async () => {
    const a = testApp();
    a.add('cards', { card_id: '5326661234567890', emp_id: 'E1', status: '사용' });
    a.add('card_transactions', pay('T1', '2026-12-01 12:00:00', 1000, { card_id: '5326661234567890' }));
    const id = async (user: string): Promise<(string | null)[]> => { const p = (await a.call<CardPerson>(user, 'GET', '/api/cards/people/KR10/E1')).json; return [p.person.card_id, p.transactions[0].card_id]; };
    assert.deepEqual(await id('admin'), ['5326661234567890', '5326661234567890']);
    assert.deepEqual(await id('kr10'), ['5326-66**-****-7890', '5326-66**-****-7890']);
    assert.equal(maskCard('5326-66**-****-0001'), '5326-66**-****-0001');
  });
});

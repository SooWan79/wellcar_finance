// 때마다의 증감률('분기별 매출 증감률')과 한 건씩 견주기('송장이 발주보다 큰 건'). 숫자는 직접 쓴 SQL과 견준다
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { asking } from './helpers/ask.ts';
import { monthKo, won } from '../src/core/format.ts';
import type { AskTurn } from '../src/core/api/contract.ts';

const app = await demoApp();
after(() => app.close());
const { ask, chain, sql, one, rowsOf, refused, again } = asking(app);

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const near = (a: unknown, b: number, note: string): void => assert.ok(typeof a === 'number' && Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b)), `${note}: ${b} 대신 ${a}`);
/** 때마다의 합계. 오늘(12월 24일)까지 */
const flow = (table: string, day: string, at: string, where = '1 = 1'): Map<string, number> => new Map(sql(`SELECT ${at.replaceAll('#', day)}, sum(amount_krw) FROM ${table} WHERE ${day} <= '2026-12-24' AND ${where} GROUP BY 1`) as [string, number][]);
const MONTH = 'substr(#, 1, 7)';
const QUARTER = "substr(#, 1, 4) || '년 ' || ((CAST(substr(#, 6, 2) AS INTEGER) + 2) / 3) || '분기'";
/** 줄마다 앞선 때(back개 앞)와의 증감이 맞는지, 끝나지 않은 마지막 때는 비었는지 */
function paced(t: AskTurn, time: string, measure: string, sums: Map<string, number>, back = 1): void {
  const keys = [...sums.keys()].sort();
  const rows = rowsOf(t, time, measure, '증감', '증감률');
  assert.ok(rows.length > 2, t.question);
  for (const [at, value, diff, rate] of rows) {
    const [now, before] = [sums.get(String(at))!, sums.get(keys[keys.indexOf(String(at)) - back] ?? '')];
    assert.equal(value, now, `${t.question}: ${at}`);
    if (at === keys.at(-1) || before === undefined) { assert.deepEqual([diff, rate], [null, null], `${t.question}: ${at}은 견줄 수 없는 때입니다`); continue; }
    near(diff, now - before, `${t.question}: ${at} 증감`);
    near(rate, (100 * (now - before)) / before, `${t.question}: ${at} 증감률`);
  }
}

test("'월별 매출 증감률'은 달마다 앞 달과 견주고, 끝나지 않은 달은 비워 두고 알린다", async () => {
  const sales = flow('ar_invoices', 'revenue_date', MONTH);
  const { turn } = await ask('월별 매출 증감률');
  paced(turn, '월', '매출', sales);
  assert.equal(turn.data!.result.rows.length, 12);
  assert.match(turn.answer, /월별로 앞선 달과 견주었습니다/);
  assert.match(turn.answer, /2026년 12월은 12월 24일까지의 값이라 견주지 않고 비워 두었습니다/);
  // 같은 뜻의 다른 말
  for (const q of ['월별 매출 전월 대비 증감률', '매출 월별 증가율', '월별 매출 추이와 증감률']) assert.equal((await ask(q)).turn.sql, turn.sql, q);
});
test("'분기별 매출 증감률'은 분기마다 앞 분기와 견준다", async () => {
  const { turn } = await ask('분기별 매출 증감률');
  paced(turn, '분기', '매출', flow('ar_invoices', 'revenue_date', QUARTER));
  assert.match(turn.answer, /분기별로 앞선 분기와 견주었습니다/);
});
test('법인과 달로 나누면 법인마다 제 앞 달과 견준다', async () => {
  const { turn } = await ask('법인별 월별 매출 증감률');
  const all = new Map(sql("SELECT e.short_name || substr(r.revenue_date, 1, 7), sum(r.amount_krw) FROM ar_invoices r JOIN entities e USING (entity_code) WHERE r.revenue_date <= '2026-12-24' GROUP BY 1") as [string, number][]);
  const before = (m: string): string => (m === '2026-01' ? '2025-12' : `2026-${String(+m.slice(5) - 1).padStart(2, '0')}`);
  const rows = rowsOf(turn, '월', '법인', '매출', '증감');
  assert.equal(rows.length, 144);
  for (const [m, e, v, d] of rows) {
    assert.equal(v, all.get(`${e}${m}`));
    if (m === '2026-12') assert.equal(d, null); else near(d, Number(v) - all.get(`${e}${before(String(m))}`)!, `${m} ${e}`);
  }
});
test("'전년 대비'는 작년 같은 달과 견주고, 작년 자료가 없는 달은 비운다", async () => {
  const { turn } = await ask('월별 매출 전년 대비 증감률');
  paced(turn, '월', '매출', flow('ar_invoices', 'revenue_date', MONTH), 12);
  assert.match(turn.answer, /작년 같은 달과 견주었습니다/);
  assert.match(turn.answer, /견줄 자료가 없는 9개 달은 비워 두었습니다/);
});
test('이어 물어도 때마다 견준다', async () => {
  const [, only, buy, quarter] = [...(await chain('월별 매출 증감률', '전자만')).slice(0, 2), (await chain('월별 매출 증감률', '매입은?'))[1], (await chain('월별 매출 증감률', '분기별로'))[1]];
  paced(only, '월', '매출', flow('ar_invoices', 'revenue_date', MONTH, "entity_code = 'KR10'"));
  paced(buy, '월', '매입액', flow('ap_invoices', 'posting_date', MONTH));
  assert.equal(quarter.sql, (await ask('분기별 매출 증감률')).turn.sql);
});
test("'가장 많이 늘어난 달'은 금액으로, 증감률은 비율로 고른다", async () => {
  const sums = [...flow('ar_invoices', 'revenue_date', MONTH)].sort().slice(0, -1);
  const moves = sums.slice(1).map(([m, v], i) => ({ m, diff: v - sums[i][1], rate: (v - sums[i][1]) / sums[i][1] })).filter((x) => x.m >= '2026-01');
  const [most, best, worst] = [moves.toSorted((a, b) => b.diff - a.diff)[0], moves.toSorted((a, b) => b.rate - a.rate)[0], moves.toSorted((a, b) => a.rate - b.rate)[0]];
  const up = (await ask('매출이 가장 많이 늘어난 달')).turn;
  assert.ok(up.answer.includes(`가장 많이 늘어난 달은 ${monthKo(most.m)}`) && up.answer.includes(won(most.diff)), up.answer);
  const { turn } = await ask('월별 매출 증감률');
  assert.ok(turn.answer.includes(`가장 큰 비율로 늘어난 달은 ${monthKo(best.m)}`), turn.answer);
  assert.ok(turn.answer.includes(`가장 큰 비율로 줄어든 달은 ${monthKo(worst.m)}`), turn.answer);
});
test('비율은 증감률이 아니라 차이(%포인트)로 견준다', async () => {
  const { turn } = await ask('월별 부채비율 증감');
  const debt = new Map(sql('SELECT month, 100.0 * sum(total_liabilities_krw) / sum(equity_krw) FROM monthly_financials GROUP BY 1') as [string, number][]);
  for (const [m, v, d] of rowsOf(turn, '월', '부채비율', '차이')) {
    near(v, debt.get(String(m))!, String(m));
    near(d, debt.get(String(m))! - debt.get(m === '2026-01' ? '2025-12' : `2026-${String(+String(m).slice(5) - 1).padStart(2, '0')}`)!, `${m} 차이`);
  }
  assert.ok(!turn.data!.result.columns.includes('증감률'));
  assert.match(turn.answer, /%포인트/);
});
test('볼 때를 하나나 둘 적으면 전처럼 그 둘을 견준다', async () => {
  const sales = flow('ar_invoices', 'revenue_date', MONTH);
  const two = (await ask('3월과 5월 매출 증감률')).turn;
  assert.deepEqual(rowsOf(two, '2026년 5월', '2026년 3월', '증감')[0], [sales.get('2026-05'), sales.get('2026-03'), sales.get('2026-05')! - sales.get('2026-03')!]);
  const past = (await ask('지난달 매출 증감률')).turn;
  assert.deepEqual(rowsOf(past, '2026년 11월', '2026년 10월')[0], [sales.get('2026-11'), sales.get('2026-10')]);
});
test('값을 둘 물으면 값마다 증감과 증감률을 말한다. 법인별로 물어도 멈추지 않는다', async () => {
  const of = (table: string, day: string, m: string, by = "''"): Map<string, number> => new Map(sql(`SELECT ${by}, sum(amount_krw) FROM ${table} JOIN entities e USING (entity_code) WHERE ${day} LIKE '${m}-%' GROUP BY 1`) as [string, number][]);
  const VALUES: [label: string, table: string, day: string][] = [['매출', 'ar_invoices', 'revenue_date'], ['매입액', 'ap_invoices', 'posting_date']];
  const all = (await ask('지난달 매출과 매입 증감률')).turn;
  const each = (await ask('법인별 지난달 매출과 매입 증감률')).turn;
  for (const [label, table, day] of VALUES) {
    const [now, before] = ['2026-11', '2026-10'].map((m) => of(table, day, m).get('')!);
    const [[diff, rate]] = rowsOf(all, `${label} 증감`, `${label} 증감률`);
    near(diff, now - before, label);
    near(rate, (100 * (now - before)) / before, label);
    assert.ok(all.answer.includes(`${won(Math.abs(now - before))}(${Math.abs((100 * (now - before)) / before).toFixed(1).replace(/\.0$/, '')}%) ${now > before ? '늘었습니다' : '줄었습니다'}`), all.answer);
    const [news, olds] = ['2026-11', '2026-10'].map((m) => of(table, day, m, 'e.short_name'));
    const rates = rowsOf(each, '법인', `${label} 증감률`);
    assert.equal(rates.length, news.size);
    for (const [name, r] of rates) near(r, (100 * (news.get(String(name))! - olds.get(String(name))!)) / olds.get(String(name))!, `${name} ${label}`);
    const best = [...rates].sort((a, b) => Number(b[1]) - Number(a[1]))[0];
    assert.match(each.answer, new RegExp(`${label}이 가장 큰 비율로 늘어난 곳은 ${best[0]}`));
  }
  // 줄은 앞에 적은 값의 증감률이 큰 것부터 세운다
  const order = rowsOf(each, '매출 증감률').map(([r]) => Number(r));
  assert.deepEqual(order, [...order].sort((a, b) => b - a));
  const more = (await ask('지난달 매출과 매입액이 전월보다 늘어난 법인')).turn;
  for (const [label] of VALUES) assert.ok(more.answer.includes(`${label}이 늘어난 곳은 ${each.data!.result.rows.length}곳 가운데 ${rowsOf(each, `${label} 증감`).filter(([d]) => Number(d) > 0).length}곳입니다`), more.answer);
});
test('한 자료의 두 쪽도 앞선 기간과는 하나씩 견준다', async () => {
  const card = (m: string, where: string, by = "''"): Map<string, number> => new Map(sql(`SELECT ${by}, sum(t.amount_krw) FROM card_transactions t JOIN entities e USING (entity_code) LEFT JOIN employees u ON u.entity_code = t.entity_code AND u.emp_id = t.emp_id LEFT JOIN departments d ON d.entity_code = u.entity_code AND d.dept_code = u.dept_code WHERE (t.approval_status IS NOT '취소' OR t.amount_krw < 0) AND t.used_at LIKE '${m}-%' AND ${where} GROUP BY 1`) as [string, number][]);
  const two = (await ask('지난달 평일과 주말 카드 사용액 전월 대비')).turn;
  for (const [label, days] of [['평일', '1, 2, 3, 4, 5'], ['주말', '0, 6']]) {
    const [now, before] = ['2026-11', '2026-10'].map((m) => card(m, `CAST(strftime('%w', t.used_at) AS INTEGER) IN (${days})`).get('')!);
    assert.deepEqual(rowsOf(two, `${label} 카드 사용액 증감`)[0], [now - before]);
    assert.ok(two.answer.includes(`${won(Math.abs(now - before))}(`), two.answer);
  }
  assert.doesNotMatch(two.answer, /없음|더 많습니다/);
  // 나누어 물어도, 이어 물어도 값마다 증감을 낸다
  const each = (await ask('지난달 부서별 접대비와 출장비 전월 대비')).turn;
  const next = (await chain('지난달 부서별 접대비와 출장비', '전월 대비는?'))[1];
  for (const [label, purpose] of [['접대비', '접대비'], ['출장비', '여비교통비']]) {
    const [now, before] = ['2026-11', '2026-10'].map((m) => card(m, `t.purpose = '${purpose}'`, "d.dept_name || ' ' || e.short_name"));
    const rows = rowsOf(each, '부서', '법인', `${label} 카드 사용액 증감`);
    assert.ok(rows.length > 5);
    for (const [dept, entity, diff] of rows) assert.equal(diff, (now.get(`${dept} ${entity}`) ?? 0) - (before.get(`${dept} ${entity}`) ?? 0), `${entity} ${dept} ${label}`);
  }
  assert.deepEqual(next.data!.result.rows, each.data!.result.rows);
  assert.doesNotMatch(each.answer, /차이를 내지 못했습니다/);
  // 둘의 차이가 얼마나 달라졌는지는 내지 못한다. '전월 대비 차이'의 차이는 증감이다
  for (const q of ['지난달 매출과 매입 차이 전월 대비', '지난달 전자와 케미칼 매출 차이 전월 대비', '지난달 영업팀과 구매팀 카드 사용액 차이 전월 대비']) assert.match((await ask(q)).turn.answer, /둘의 차이가 얼마나 달라졌는지는 내지 못해 하나씩 견주었습니다/, q);
  for (const q of ['지난달 매출과 매입 전월 대비 차이', '지난달 전자와 케미칼 매출 전월 대비', '10월과 11월 매출과 매입 차이']) assert.doesNotMatch((await ask(q)).turn.answer, /둘의 차이/, q);
  const { turn } = await ask('지난달 매출이 매입의 몇 배인지 작년과 비교해줘');
  refused(turn);
  assert.match(turn.answer, /몇 배인지를 앞선 기간과 견주지는 못합니다/);
});
test("견주던 두 값에 '전월 대비는?'을 이어 물으면 둘 다 견준다", async () => {
  const rows = async (q: string): Promise<unknown> => (await ask(q)).turn.data!.result.rows;
  for (const q of ['전월 대비는?', '전월 대비 차이는?']) {
    const next = (await chain('지난달 매출과 매입 차이', q))[1];
    assert.deepEqual(next.data!.result.rows, await rows('지난달 매출과 매입 전월 대비'), q);
    assert.match(next.answer, /매입액은 .*둘의 차이가 얼마나 달라졌는지는 내지 못해 하나씩 견주었습니다/, q);
  }
  const picked = (await chain('지난달 매출이 매입보다 큰 법인', '전월 대비는?'))[1];
  assert.deepEqual(picked.data!.result.rows, await rows('지난달 법인별 매출과 매입 전월 대비'));
  assert.match(picked.answer, /앞 질문에서 견준 기준은 빼고 보았습니다/);
  // 때마다 견주는 것은 한 값만 할 수 있다. 뺀 것은 알린다
  const monthly = (await chain('올해 매출과 매입 차이', '월별 증감률은?'))[1];
  assert.deepEqual(monthly.data!.result.rows, await rows('올해 월별 매출 증감률'));
  assert.match(monthly.answer, /앞 질문에서 견준 기준은 빼고 보았습니다/);
  for (const t of [(await chain('월별 매출과 매입액', '전월 대비는?'))[1], (await ask('월별 매출과 매입액 전월 대비')).turn]) assert.match(t.answer, /월별로는 나누지 못했습니다/, t.question);
});

// ───── 한 건씩 견주기 ─────
const PAIRS: [q: string, text: string, bar: string, say: RegExp][] = [
  ['송장 금액이 발주 금액보다 큰 건', `FROM ap_invoices x JOIN purchase_orders y USING (entity_code, po_no) WHERE x.posting_date ${Y} AND x.amount_krw > y.amount_krw`, '발주 금액', /발주보다 금액이 큰 송장은 모두/],
  ['송장이 발주보다 작은 건', `FROM ap_invoices x JOIN purchase_orders y USING (entity_code, po_no) WHERE x.posting_date ${Y} AND x.amount_krw < y.amount_krw`, '발주 금액', /발주보다 금액이 작은 송장/],
  ['송장 금액과 발주 금액이 다른 건', `FROM ap_invoices x JOIN purchase_orders y USING (entity_code, po_no) WHERE x.posting_date ${Y} AND x.amount_krw <> y.amount_krw`, '발주 금액', /발주와 금액이 다른 송장/],
  ['지급액이 송장 금액보다 큰 건', `FROM payments x JOIN ap_invoices y USING (entity_code, invoice_id) WHERE date(x.paid_at) ${Y} AND x.amount_krw > y.amount_krw`, '송장 금액', /송장보다 금액이 큰 지급/],
  ['매출보다 수주가 큰 건', `FROM ar_invoices x JOIN sales_orders y USING (entity_code, so_no) WHERE x.revenue_date ${Y} AND x.amount_krw < y.amount_krw`, '수주 금액', /수주보다 금액이 작은 매출/],
];
test('번호로 이어지는 문서는 한 건씩 견주고 견준 금액과 차이를 함께 보인다', async () => {
  // 가상 자료에는 송장보다 많이 준 지급과 수주보다 적게 잡은 매출이 없어 하나씩 만들어 둔다
  const [pay] = sql(`SELECT x.payment_id, x.amount_krw FROM payments x JOIN ap_invoices y USING (entity_code, invoice_id) WHERE date(x.paid_at) ${Y} AND x.amount_krw = y.amount_krw LIMIT 1`);
  const [sale] = sql(`SELECT x.ar_id, x.amount_krw FROM ar_invoices x JOIN sales_orders y USING (entity_code, so_no) WHERE x.revenue_date ${Y} AND x.amount_krw = y.amount_krw LIMIT 1`);
  assert.ok(pay && sale);
  app.mart.run(`UPDATE payments SET amount_krw = amount_krw + 7 WHERE payment_id = '${pay[0]}'`, {});
  app.mart.run(`UPDATE ar_invoices SET amount_krw = amount_krw - 5 WHERE ar_id = '${sale[0]}'`, {});
  try {
    for (const [q, text, bar, say] of PAIRS) {
      const { turn } = await ask(q);
      const n = one(`SELECT count(*) ${text}`);
      assert.ok(n > 0, q);
      assert.match(turn.answer, say, q);
      assert.ok(turn.answer.includes(`모두 ${n.toLocaleString('ko-KR')}건`), `${q}: ${n}건 대신 ${turn.answer}`);
      const rows = rowsOf(turn, 'amount_krw', bar, '차이');
      assert.equal(rows.length, Math.min(n, 200), q);
      for (const [a, b, d] of rows) assert.equal(d, Number(a) - Number(b), q);
      const pairs = new Set(sql(`SELECT x.amount_krw || '|' || y.amount_krw ${text}`).flat());
      for (const [a, b] of rows) assert.ok(pairs.has(`${a}|${b}`), `${q}: ${a}, ${b}`);
    }
  } finally {
    app.mart.run(`UPDATE payments SET amount_krw = ${pay[1]} WHERE payment_id = '${pay[0]}'`, {});
    app.mart.run(`UPDATE ar_invoices SET amount_krw = ${sale[1]} WHERE ar_id = '${sale[0]}'`, {});
  }
});
test('건수로 물어도 한 건씩 견주고, 부가세가 들어 있다고 알린다', async () => {
  const { turn } = await ask('발주보다 금액이 큰 송장 건수');
  assert.equal(turn.data!.result.rows[0][0], one(`SELECT count(*) FROM ap_invoices x JOIN purchase_orders y USING (entity_code, po_no) WHERE x.posting_date ${Y} AND x.amount_krw > y.amount_krw`));
  assert.match(turn.answer, /발주번호로 이어진 송장만 한 건씩/);
  assert.match(turn.answer, /부가세/);
});
test('짝지을 번호가 없거나 차이의 크기를 물으면 합계를 답하지 않고 거절한다', async () => {
  for (const q of ['매출이 매입보다 큰 건', '카드 사용액이 급여보다 큰 건', '매출보다 큰 지급', '송장이 발주보다 1천만 원 넘게 큰 건', '송장이 발주보다 10% 넘게 큰 건']) refused((await ask(q)).turn);
  assert.match((await ask('매출이 매입보다 큰 건')).turn.answer, /짝지을 번호가 없어/);
});
test("'거래처, 법인, 달'로 끝나면 전처럼 합계끼리 견준다", async () => {
  const sums = (key: string): number => one(`SELECT count(*) FROM (SELECT ${key}, sum(a) a, sum(b) b FROM (
    SELECT entity_code, vendor_id, substr(posting_date, 1, 7) m, amount_krw a, 0 b FROM ap_invoices WHERE posting_date ${Y}
    UNION ALL SELECT entity_code, vendor_id, substr(po_date, 1, 7), 0, amount_krw FROM purchase_orders WHERE po_date ${Y} AND status <> '취소') GROUP BY ${key}) WHERE a > b`);
  assert.ok((await ask('송장이 발주보다 큰 거래처')).turn.answer.includes(`거래처는 모두 ${sums('entity_code, vendor_id')}곳`));
  assert.ok((await ask('매입이 발주보다 큰 법인')).turn.answer.includes(`법인은 모두 ${sums('entity_code')}곳`));
});

test('되읽은 질문도 같은 답이다', () => again(['월별 매출 증감률', '분기별 매출 증감률', '법인별 월별 매출 증감률', '월별 매출 전년 대비 증감률', '월별 부채비율 증감', '법인별 지난달 매출과 매입 증감률', '지난달 매출과 매입액이 전월보다 늘어난 법인', '지난달 카드 사용액이 전월보다 줄어든 부서', '지난달 부서별 접대비와 출장비 전월 대비', '지난달 평일과 주말 카드 사용액 증감률', '송장 금액이 발주 금액보다 큰 건', '송장 금액과 발주 금액이 다른 건', '지급액이 송장 금액보다 큰 건', '발주보다 금액이 큰 송장 건수']));

// 표에 보이는 이름 그대로 적은 회사 이름, 나라의 거래처, 그리고 법인이 차지하는 비중. 숫자는 직접 쓴 SQL과 견준다
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { asking } from './helpers/ask.ts';
import { josa } from '../src/core/format.ts';
import type { AskTurn } from '../src/core/api/contract.ts';

const app = await demoApp();
after(() => app.close());
const { ask, chain, sql, one, rowsOf, refused, again } = asking(app);

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const first = (t: AskTurn): unknown => { assert.ok(t.data, `${t.question}: ${t.answer}`); return t.data.result.rows[0]?.[0]; };
const q = (s: string): string => s.replaceAll("'", "''");
const bought = (name: string): number => one(`SELECT sum(i.amount_krw) FROM ap_invoices i JOIN vendors v USING (entity_code, vendor_id) WHERE v.vendor_name = '${q(name)}' AND i.posting_date ${Y}`);
const vendor = (where: string): string => String(sql(`SELECT v.vendor_name FROM ap_invoices i JOIN vendors v USING (entity_code, vendor_id) WHERE i.posting_date ${Y} AND ${where} GROUP BY v.entity_code, v.vendor_id ORDER BY sum(i.amount_krw) DESC LIMIT 1`)[0][0]);
// 그룹 안의 거래 상대는 법인 이름과 같아 법인으로 읽는다
const OUTSIDE = "NOT LIKE '누리벨%'";

// ───── 회사 이름 ─────
test('표에 보이는 거래처와 고객 이름을 그대로 적으면 모두 알아듣는다', async () => {
  const vendors = sql(`SELECT DISTINCT vendor_name FROM vendors WHERE vendor_name ${OUTSIDE}`).flat().map(String);
  const customers = sql(`SELECT DISTINCT customer_name FROM customers WHERE customer_name ${OUTSIDE}`).flat().map(String);
  assert.ok(vendors.some((x) => x.includes('(주)')) && vendors.some((x) => x.includes('주식회사')) && customers.some((x) => /Inc\./.test(x)) && vendors.some((x) => /Co\., Ltd\./.test(x)));
  // 회사 꼴 말 없이 적힌 '물오름'은 '(주)물오름'도 함께 보고 그렇다고 답에 적는다
  const both = (name: string): string[] => vendors.filter((x) => x === name || x === `(주)${name}`);
  for (const name of vendors) {
    const { turn } = await ask(`${name} 매입액`);
    assert.ok(turn.sql?.includes(q(name)), `${name}: ${turn.answer}`);
    const sum = both(name).reduce((a, x) => a + bought(x), 0);
    if (sum) assert.equal(first(turn), sum, name);
    if (both(name).length > 1) assert.ok(turn.answer.includes(`이름에 '${name}'${josa(name, '이', '가').slice(name.length)} 들어간 거래처`), turn.answer);
  }
  for (const name of customers) {
    const { turn } = await ask(`${name} 미수금`);
    assert.ok(turn.sql?.includes(q(name)), `${name}: ${turn.answer}`);
    const owed = one(`SELECT sum(r.amount_krw - coalesce(r.collected_krw, 0)) FROM ar_invoices r JOIN customers c USING (entity_code, customer_id) WHERE c.customer_name = '${q(name)}' AND r.status <> '완납'`);
    if (owed) assert.equal(first(turn), owed, name);
  }
});
test('회사 꼴 말은 붙는 자리와 적는 모양이 달라도, 없어도 같은 회사다', async () => {
  const korean = vendor("v.vendor_name LIKE '(주)%'"); const bare = korean.slice(3);
  for (const said of [korean, bare, `㈜${bare}`, `(주) ${bare}`, `주식회사 ${bare}`, `${bare}(주)`, `${bare} 주식회사`]) assert.equal(first((await ask(`${said} 매입액`)).turn), bought(korean), said);
  const english = vendor("v.vendor_name LIKE '%Co., Ltd.'"); const short = english.replace(/ Co\., Ltd\.$/, '');
  for (const said of [english, short, `${short} Co., Ltd`, `${short} co ltd`, english.toUpperCase(), `${short.toLowerCase()} inc.`]) assert.equal(first((await ask(`${said} 매입액`)).turn), bought(english), said);
  // 이름의 알맹이가 같은 다른 회사가 있으면 '(주)'까지 적은 회사만 본다
  const [twin] = sql(`SELECT a.vendor_name FROM vendors a JOIN vendors b ON a.vendor_name = '(주)' || b.vendor_name JOIN ap_invoices i ON i.entity_code = a.entity_code AND i.vendor_id = a.vendor_id WHERE i.posting_date ${Y} LIMIT 1`)[0].map(String);
  assert.equal(first((await ask(`${twin} 매입액`)).turn), bought(twin));
  assert.ok(Number(first((await ask(`${twin.slice(3)} 매입액`)).turn)) > bought(twin));
  // 뒤에 붙은 조사와 다른 조건도 그대로 읽는다
  const kept = one(`SELECT sum(i.amount_krw) FROM ap_invoices i JOIN vendors v USING (entity_code, vendor_id) WHERE v.vendor_name = '${korean}' AND i.posting_date LIKE '2026-11-%'`);
  assert.equal(first((await ask(`지난달 ${korean}의 매입액은?`)).turn), kept);
});
test('이어 물을 때도 이름을 그대로 적을 수 있다', async () => {
  const top = sql(`SELECT v.vendor_name FROM ap_invoices i JOIN vendors v USING (entity_code, vendor_id) WHERE i.posting_date ${Y} AND v.vendor_name ${OUTSIDE} GROUP BY v.entity_code, v.vendor_id ORDER BY sum(i.amount_krw) DESC LIMIT 10`).flat().map(String).find((x) => x.includes('(주)'))!;
  for (const then of [`${top}만`, `${top}은?`]) {
    const [, t] = await chain('거래처별 매입 상위 10곳', then);
    assert.ok(t.data && t.sql!.includes(top), `${then}: ${t.answer}`);
    assert.ok(t.data.result.rows.flat().includes(bought(top)), `${then}: ${t.answer}`);
  }
});
test("'(주)'를 '이번 주'로, '주식회사'를 주식 시세로 듣지 않는다", async () => {
  assert.match((await ask('이번 주 매출')).turn.answer, /이번 주\(/);
  assert.match((await ask('주별 매출')).turn.answer, /주/);
  refused((await ask('우리 회사 주식 시세')).turn);
  refused((await ask('주식 가격')).turn);
});
test('거절하는 말이나 때, 순위 말이 든 이름도 자료에 있으면 이름으로 읽는다', async () => {
  const NAMES = ['미래누리산업', '(주)영화나래기획', '주식회사 전망좋은집', '농담상회', '뉴스가온', '오늘식품', '내일상사', '주말농장나래', '24시나래편의점', '한달음택배', '이천물산', '상위테크', '매출상사', '지급솔루션', '카드나래', '하나상사', '심야나래식당', '해외나래여행사', '1004나래', '대한나래(주)',
    'Top Sales Partners Inc.', 'The House of Cards Ltd', 'Monthly Vendor Services Corp.', '나래&누리', "Nara's Kitchen", 'A.B.C Trading Co., Ltd.', '(유)나래누리상사'];
  NAMES.forEach((name, i) => {
    app.mart.run("INSERT INTO vendors (entity_code, vendor_id, vendor_name, country, status) VALUES ('KR20', :id, :name, 'KR', '정상')", { id: `Z${i}`, name });
    app.mart.run("INSERT INTO ap_invoices (entity_code, invoice_id, vendor_id, posting_date, invoice_date, due_date, amount, currency, amount_krw, status) VALUES ('KR20', :no, :id, '2026-12-01', '2026-12-01', '2026-12-31', :n, 'KRW', :n, '미지급')", { no: `ZZ${i}`, id: `Z${i}`, n: 7_000_001 + i });
  });
  try {
    for (const [i, name] of NAMES.entries()) assert.equal(first((await ask(`${name} 매입액`)).turn), 7_000_001 + i, name);
  } finally { app.mart.run("DELETE FROM ap_invoices WHERE invoice_id LIKE 'ZZ%'", {}); app.mart.run("DELETE FROM vendors WHERE vendor_id LIKE 'Z%'", {}); }
  // 이름이 아니면 그대로 거절한다
  for (const x of ['내일 매출', '미래 매출 예측', '요즘 볼 만한 영화']) refused((await ask(x)).turn);
});

// ───── 나라와 통화 ─────
test('나라의 거래처 수와 목록은 같은 곳을 센다', async () => {
  for (const [name, code] of [['중국', 'CN'], ['베트남', 'VN'], ['미국', 'US']]) {
    const n = one(`SELECT count(*) FROM vendors WHERE country = '${code}'`);
    assert.equal(first((await ask(`${name} 거래처 수`)).turn), n);
    const list = (await ask(`${name} 거래처 목록`)).turn;
    assert.equal(list.data!.result.rows.length, n);
    assert.match(list.answer, new RegExp(`${name}에 있는 거래처로 보았습니다`));
  }
});
test("'달러 발주액'은 매입액으로 바꾸지 않고 이어 물은 '달러만'과 같다", async () => {
  const usd = one(`SELECT sum(amount_krw) FROM purchase_orders WHERE currency = 'USD' AND status <> '취소' AND po_date ${Y}`);
  assert.equal(first((await ask('달러 발주액')).turn), usd);
  assert.equal(first((await chain('발주액', '달러만'))[1]), usd);
});

// ───── 법인이 차지하는 비중 ─────
const sales = (where = '1 = 1', when = Y): number => one(`SELECT sum(r.amount_krw) FROM ar_invoices r JOIN entities e USING (entity_code) WHERE r.revenue_date ${when} AND ${where}`);
const share = (t: AskTurn): number[] => rowsOf(t, t.data!.result.columns[0], t.data!.result.columns[1], '비중')[0].map(Number);
const near = (a: number, b: number, note: string): void => assert.ok(Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b)), `${note}: ${b} 대신 ${a}`);
test("'전자 매출 비중'은 고른 범위 전체에서 전자가 차지하는 몫이다", async () => {
  const wants: [string, number, number, RegExp][] = [
    ['전자 매출 비중', sales("entity_code = 'KR10'"), sales(), /누리벨그룹 전체의 매출에서 전자가 차지하는 비중은/],
    ['전자 매출이 그룹에서 차지하는 비중', sales("entity_code = 'KR10'"), sales(), /매출에서 전자가 차지하는/],
    ['해외 법인 매출 비중', sales("e.entity_type = 'OVERSEAS'"), sales(), /해외 법인이 차지하는/],
    ['국내 법인 매출 비중', sales("e.country = 'KR'"), sales(), /국내 법인이 차지하는/],
    ['지난달 전자 매출 비중', sales("entity_code = 'KR10'", "LIKE '2026-11-%'"), sales('1 = 1', "LIKE '2026-11-%'"), /지난달\(2026년 11월\)/],
    ['케미칼 빼고 전자 매출 비중', sales("entity_code = 'KR10'"), sales("entity_code <> 'KR20'"), /케미칼 제외/],
    ['전자 직원 비중', one("SELECT count(*) FROM employees WHERE status <> '퇴직' AND entity_code = 'KR10'"), one("SELECT count(*) FROM employees WHERE status <> '퇴직'"), /해당 직원 수는 \d+명, 전체 직원 수는 \d+명/],
  ];
  for (const [question, part, all, say] of wants) {
    const { turn } = await ask(question);
    const [a, b, rate] = share(turn);
    assert.deepEqual([a, b], [part, all], `${question}: ${turn.answer}`);
    near(rate, (100 * part) / all, question);
    assert.match(turn.answer, say, question);
  }
});
test('달마다의 비중도 그달 전체에서 차지하는 몫이다', async () => {
  const { turn } = await ask('월별 전자 매출 비중');
  const rows = rowsOf(turn, '월', '해당 매출', '전체 매출', '비중');
  assert.equal(rows.length, 12);
  for (const [m, a, b, rate] of rows) {
    assert.deepEqual([a, b], [sales("entity_code = 'KR10'", `LIKE '${m}-%' AND r.revenue_date <= '2026-12-24'`), sales('1 = 1', `LIKE '${m}-%' AND r.revenue_date <= '2026-12-24'`)]);
    near(Number(rate), (100 * Number(a)) / Number(b), String(m));
  }
});
test('비중을 본 뒤에 법인, 볼 값, 기준을 바꾸어 이어 묻는다', async () => {
  const then = async (next: string): Promise<AskTurn> => (await chain('전자 매출 비중', next))[1];
  assert.deepEqual(share(await then('케미칼은?')).slice(0, 2), [sales("entity_code = 'KR20'"), sales()]);
  assert.deepEqual(share(await then('해외 법인은?')).slice(0, 2), [sales("e.entity_type = 'OVERSEAS'"), sales()]);
  assert.equal((await then('매입은?')).sql, (await ask('전자 매입 비중')).turn.sql);
  assert.equal((await then('월별로')).sql, (await ask('월별 전자 매출 비중')).turn.sql);
  // 법인별로는 모든 법인의 몫, 고객별로는 그 법인 안의 몫이다
  assert.deepEqual(rowsOf(await then('법인별로'), '법인', '매출'), sql(`SELECT e.short_name, sum(r.amount_krw) n FROM ar_invoices r JOIN entities e USING (entity_code) WHERE r.revenue_date ${Y} GROUP BY 1 ORDER BY n DESC`));
  assert.equal(rowsOf(await then('고객별로'), '매출').reduce((a, [v]) => a + Number(v), 0), sales("entity_code = 'KR10'"));
});
test('몫을 말할 수 없으면 100%라 하지 않고 까닭을 말한다', async () => {
  const { events } = await app.lines('admin', 'POST', '/api/ask', { question: '건설 매출 비중', threadId: null, scope: 'KR30' });
  const { turn } = events.at(-1);
  refused(turn);
  assert.match(turn.answer, /비중을 물으신 법인만 있어/);
  // 부채비율처럼 더할 수 없는 값은 비중이 아니라 그 법인의 값을 말한다
  assert.match((await ask('전자 부채비율 비중')).turn.answer, /전자의 부채비율은/);
  // 조건이 함께 있으면 그 법인 안에서 차지하는 몫이다
  assert.match((await ask('전자 접대비 비중')).turn.answer, /전자의 카드 사용액에서 접대비 건이 차지하는/);
});

test('되읽은 질문도 같은 답이다', () => again([`${vendor("v.vendor_name LIKE '(주)%'")} 매입액`, `${vendor("v.vendor_name LIKE '%Co., Ltd.'")} 매입액`, '중국 거래처 수', '중국 거래처 목록', '달러 발주액', '전자 매출 비중', '해외 법인 매출 비중', '월별 전자 매출 비중', '케미칼 빼고 전자 매출 비중']));

// '한 달에 200만 원 넘게 쓴 직원'처럼 때마다 모아 세는 질문과, 모은 값에 거는 기준. 셀 것과 기준을 흘려듣지 않는지 SQL로 셈한 값과 견준다
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { asking } from './helpers/ask.ts';

const app = await demoApp();
after(() => app.close());
const { ask, chain, sql, one, refused, again } = asking(app);

const LIVE = "(t.approval_status <> '취소' OR t.amount_krw < 0)";
const USED = "t.approval_status <> '취소' AND t.amount_krw > 0";
const SPAN = "t.used_at >= '2026-01-01' AND t.used_at < '2026-12-25'";
const DAY = 'substr(t.used_at, 1, 10)';
const MONTH = 'substr(t.used_at, 1, 7)';
/** 카드를 때와 직원으로 묶은 표 */
const cards = (at: string, having: string, also = '1 = 1', of = LIVE): string =>
  `SELECT ${at} AS at, t.entity_code AS e, t.emp_id AS who, sum(t.amount_krw) AS amount, count(*) AS n FROM card_transactions t WHERE ${of} AND ${SPAN} AND ${also} GROUP BY 1, 2, 3 HAVING ${having}`;
const num = (n: number): string => n.toLocaleString('ko-KR');

/** 답이 말한 사람 수와 횟수, 표의 줄 수가 직접 센 값인지 */
async function laps(question: string, text: string, say: RegExp): Promise<void> {
  const [heads, times] = sql(`SELECT count(DISTINCT e || '|' || who), count(*) FROM (${text})`)[0] as number[];
  assert.ok(heads > 0, `${question}: 견줄 값이 없습니다`);
  const { turn } = await ask(question);
  assert.ok(turn.data, `${question}: ${turn.answer}`);
  assert.match(turn.answer, say, question);
  assert.match(turn.answer, new RegExp(`모두 ${num(heads)}(명|곳|개)입니다`), `${question}: ${heads} 대신 ${turn.answer}`);
  if (times > heads) assert.match(turn.answer, new RegExp(`마다 따로 세면 ${num(times)}번입니다`), `${question}: ${times} 대신 ${turn.answer}`);
  assert.equal(turn.data!.result.rows.length, times, question);
}

test('하루, 한 주, 한 달에 쓴 돈을 사람마다 모아 기준과 견준다', async () => {
  await laps('한 달에 200만 원 넘게 쓴 직원', cards(MONTH, 'sum(t.amount_krw) > 2e6'), /한 달에 카드 사용액이 200만 원 넘는 직원/);
  await laps('월 200만 원 이상 쓴 직원', cards(MONTH, 'sum(t.amount_krw) >= 2e6'), /200만 원 이상인 직원/);
  await laps('하루에 50만 원 이상 쓴 직원', cards(DAY, 'sum(t.amount_krw) >= 5e5'), /하루에 카드 사용액이 50만 원 이상인 직원/);
  await laps('하루 카드 사용액 50만 원 이상인 직원', cards(DAY, 'sum(t.amount_krw) >= 5e5'), /하루에/);
  await laps('한 주에 100만 원 이상 쓴 사람', cards(`date(${DAY}, 'weekday 0', '-6 days')`, 'sum(t.amount_krw) >= 1e6'), /한 주에/);
  await laps('한 달에 접대비 100만 원 넘게 쓴 직원', cards(MONTH, 'sum(t.amount_krw) > 1e6', "t.purpose = '접대비'"), /접대비 카드 사용액이 100만 원 넘는/);
  await laps('전자 베트남에서 한 달에 100만 원 넘게 쓴 직원', cards(MONTH, 'sum(t.amount_krw) > 1e6', "t.entity_code = 'VN11'"), /전자 베트남에서 한 달에/);
});
test('때마다 몇 번인지는 결제한 건수로 센다', async () => {
  await laps('하루에 3번 이상 카드 쓴 직원', cards(DAY, 'count(*) >= 3', '1 = 1', USED), /하루에 카드 사용 수가 3건 이상인 직원/);
  await laps('하루에 세 번 결제한 직원', cards(DAY, 'count(*) >= 3', '1 = 1', USED), /3건 이상/);
  await laps('일주일에 5번 이상 카드 쓴 직원', cards(`date(${DAY}, 'weekday 0', '-6 days')`, 'count(*) >= 5', '1 = 1', USED), /한 주에/);
  await laps('하루에 두 번 이상 지급한 거래처', "SELECT substr(paid_at, 1, 10) AS at, entity_code AS e, vendor_id AS who FROM payments WHERE paid_at >= '2026-01-01' AND paid_at < '2026-12-25' GROUP BY 1, 2, 3 HAVING count(*) >= 2", /하루에 지급 수가 2건 이상인 거래처/);
  await laps('하루 3건 이상 수기 전표 입력한 사람', "SELECT substr(entry_at, 1, 10) AS at, entity_code AS e, created_by AS who FROM journal_entries WHERE source = '수기' AND entry_at >= '2026-01-01' AND entry_at < '2026-12-25' GROUP BY 1, 2, 3 HAVING count(*) >= 3", /손으로 입력한 전표 수가 3건 이상/);
});
test('때와 나눌 것을 함께 적으면 그 둘로 묶어 센다', async () => {
  await laps('한 분기에 100억 원 이상 매입한 거래처', "SELECT substr(posting_date, 1, 4) || ((substr(posting_date, 6, 2) + 2) / 3) AS at, entity_code AS e, vendor_id AS who FROM ap_invoices WHERE posting_date BETWEEN '2026-01-01' AND '2026-12-24' GROUP BY 1, 2, 3 HAVING sum(amount_krw) >= 1e10", /한 분기에 매입액이 100억 원 이상인 거래처/);
  await laps('한 달에 10억 원 이상 팔린 제품', "SELECT substr(r.revenue_date, 1, 7) AS at, r.entity_code AS e, s.item_code AS who FROM ar_invoices r JOIN sales_orders s ON s.entity_code = r.entity_code AND s.so_no = r.so_no WHERE r.revenue_date BETWEEN '2026-01-01' AND '2026-12-24' GROUP BY 1, 2, 3 HAVING sum(r.amount_krw) >= 1e9", /한 달에 매출이 10억 원 이상인 품목/);
  // 넘은 때가 많으면 많이 넘은 것부터 보이고, 다 보인 것처럼 말하지 않는다
  const { turn } = await ask('하루에 1억 원 이상 지급한 거래처');
  assert.ok(one("SELECT count(*) FROM (SELECT 1 FROM payments WHERE paid_at >= '2026-01-01' GROUP BY substr(paid_at, 1, 10), entity_code, vendor_id HAVING sum(amount_krw) >= 1e8)") > 1000);
  assert.match(turn.answer, /1,000번이 넘어, 많이 넘은 것부터 1,000번을/);
});
test('이어 물으면 때와 기준을 그대로 두고 나눌 것만 바꾼다', async () => {
  const [, dept, only] = await chain('한 달에 100만 원 넘게 쓴 직원', '부서별로', '전자만');
  const by = (also: string): number => one(`SELECT count(*) FROM (SELECT 1 FROM card_transactions t JOIN employees u ON u.entity_code = t.entity_code AND u.emp_id = t.emp_id WHERE ${LIVE} AND ${SPAN} AND ${also} GROUP BY ${MONTH}, t.entity_code, u.dept_code HAVING sum(t.amount_krw) > 1e6)`);
  assert.equal(dept.data!.result.rows.length, Math.min(by('1 = 1'), 1000), dept.answer);
  assert.equal(only.data!.result.rows.length, by("t.entity_code = 'KR10'"), only.answer);
});
test('기준을 넘은 때가 없으면 없다고 하고 가장 가까운 값을 말한다', async () => {
  const { turn } = await ask('하루에 100건 이상 카드 쓴 직원');
  const most = one(`SELECT max(n) FROM (${cards(DAY, '1 = 1', '1 = 1', USED)})`);
  assert.match(turn.answer, /하루에 카드 사용 수가 100건 이상인 직원은 없습니다/);
  assert.match(turn.answer, new RegExp(`가장 많은 것은 .*${most}건입니다`));
});
test("'하루에 가장 많이 쓴 직원'은 때마다 모은 값이 큰 것부터 보인다", async () => {
  const { turn } = await ask('하루에 가장 많이 쓴 직원');
  const top = sql(`SELECT amount FROM (${cards(DAY, '1 = 1')}) ORDER BY 1 DESC LIMIT 10`).map((r) => r[0]);
  const at = turn.data!.result.columns.indexOf('카드 사용액');
  assert.deepEqual(turn.data!.result.rows.map((r) => r[at]), top);
  assert.match(turn.answer, /하루에 카드 사용액이 가장 큰 것은/);
});
test("'N원 이상 쓴 직원'은 더한 값으로, '한 번에'라고 하면 한 건으로 견준다", async () => {
  const sum = one(`SELECT count(*) FROM (SELECT 1 FROM card_transactions t WHERE ${LIVE} AND ${SPAN} GROUP BY t.entity_code, t.emp_id HAVING sum(t.amount_krw) >= 5e6)`);
  const all = (await ask('500만 원 이상 쓴 직원')).turn;
  assert.match(all.answer, new RegExp(`모두 ${sum}명입니다`));
  assert.match(all.answer, /모두 더해 견주었습니다/);
  const once = (await ask('한 번에 100만 원 이상 쓴 직원')).turn;
  assert.equal(once.data!.result.rows.length, one(`SELECT count(DISTINCT t.entity_code || t.emp_id) FROM card_transactions t WHERE ${USED} AND ${SPAN} AND t.amount_krw >= 1e6`), once.answer);
});
test("'거래처별 매입액 100억 원 이상'의 기준은 한 건이 아니라 모은 값에 건다", async () => {
  const vendors = one("SELECT count(*) FROM (SELECT 1 FROM ap_invoices WHERE posting_date BETWEEN '2026-01-01' AND '2026-12-24' GROUP BY entity_code, vendor_id HAVING sum(amount_krw) >= 1e10)");
  for (const q of ['거래처별 매입액 100억 원 이상', '거래처별 매입액 합계 100억 원 이상', '매입액 100억 원 이상인 거래처']) {
    const { turn } = await ask(q);
    assert.match(turn.answer, new RegExp(`모두 ${vendors}곳입니다`), `${q}: ${vendors} 대신 ${turn.answer}`);
  }
  const months = one("SELECT count(*) FROM (SELECT 1 FROM ar_invoices WHERE revenue_date BETWEEN '2026-01-01' AND '2026-12-24' GROUP BY substr(revenue_date, 1, 7) HAVING sum(amount_krw) >= 240e9)");
  assert.equal((await ask('월별 매출 2400억 원 이상')).turn.data!.result.rows.length, months);
  const items = one("SELECT count(*) FROM (SELECT 1 FROM ar_invoices r JOIN sales_orders s ON s.entity_code = r.entity_code AND s.so_no = r.so_no WHERE r.revenue_date BETWEEN '2026-01-01' AND '2026-12-24' GROUP BY r.entity_code, s.item_code HAVING sum(r.amount_krw) >= 1e9)");
  for (const q of ['매출 10억 원 이상 제품', '매출이 10억 원 넘는 품목']) assert.equal((await ask(q)).turn.data!.result.rows.length, items, q);
});
test('무엇을 세는지 알 수 없으면 답하지 않고 까닭을 말한다', async () => {
  for (const [q, say] of [
    ['한 달에 한 번 이상 카드 쓴 직원', /'한 달에 1번 이상'은 때마다 빠짐없이/], ['한 달에 200만 원 미만 쓴 직원', /그런 때는 자료에 남지 않습니다/],
    ['한 달 카드 사용액', /'한 달'이 언제를 말하는지/], ['하루 매출', /'어제 매출'이나 '하루 평균 매출'처럼/],
    ['1억 이상 제품 매출', /무엇마다 모은 값에 걸지/],
  ] as [string, RegExp][]) {
    const { turn } = await ask(q);
    refused(turn);
    assert.match(turn.answer, say, q);
  }
});
test('다시 쓴 질문을 물어도 같은 답이 나온다', () => {
  again(['한 달에 200만 원 넘게 쓴 직원', '하루에 3번 이상 카드 쓴 직원', '하루에 1억 원 이상 지급한 거래처', '전자 베트남에서 한 달에 200만 원 넘게 쓴 직원', '한 달에 접대비 100만 원 넘게 쓴 직원', '한 분기에 100억 원 이상 매입한 거래처', '하루 3건 이상 수기 전표 입력한 사람', '이번 달 하루에 50만 원 이상 쓴 직원',
    '하루에 가장 많이 쓴 직원', '월별 매출 2400억 원 이상', '거래처별 매입액 100억 원 이상', '매출 10억 원 이상 제품', '한 달에 10억 원 이상 팔린 제품']);
});

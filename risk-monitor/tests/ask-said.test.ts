// 답의 문장이 건 조건과 줄의 순서를 그대로 말하는지, 자른 줄이 모두 몇 곳인지 밝히는지 본다
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { asking } from './helpers/ask.ts';
import { monthKo, won } from '../src/core/format.ts';

const app = await demoApp();
after(() => app.close());
const { ask, sql, one, rowsOf, refused, again } = asking(app);

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const top = (text: string): unknown[] => sql(`${text} ORDER BY 2 DESC LIMIT 1`)[0];

test("찾은 것이 없을 때의 문장에도 건 조건을 적는다: '현금 지급액이 100억 원 넘는 거래처는 없습니다'", async () => {
  const cash = top(`SELECT v.vendor_name, sum(p.amount_krw) FROM payments p JOIN vendors v USING (entity_code, vendor_id) WHERE date(p.paid_at) ${Y} AND p.method = '현금' GROUP BY p.entity_code, p.vendor_id`);
  const sole = top(`SELECT v.vendor_name, sum(o.amount_krw) FROM purchase_orders o JOIN vendors v USING (entity_code, vendor_id) WHERE o.po_date ${Y} AND o.status <> '취소' AND o.contract_method = '수의계약' GROUP BY o.entity_code, o.vendor_id`);
  const abroad = top(`SELECT u.emp_name, sum(t.amount_krw) FROM card_transactions t JOIN entities e USING (entity_code) JOIN employees u ON u.entity_code = t.entity_code AND u.emp_id = t.emp_id WHERE date(t.used_at) ${Y} AND (t.approval_status <> '취소' OR t.amount_krw < 0) AND t.country <> e.country GROUP BY t.entity_code, t.emp_id`);
  const risky = top(`SELECT e.short_name, count(*) FROM risk_alerts a JOIN entities e USING (entity_code) WHERE a.event_date ${Y} AND a.severity = 4 GROUP BY 1`);
  const none: [string, string, unknown[], (v: number) => string][] = [
    ['현금 지급액이 100억 원 넘는 거래처', '현금 지급액', cash, won],
    ['수의계약 발주액이 100억 원 넘는 거래처', '수의계약 발주액', sole, won],
    ['해외에서 카드를 500만 원 이상 쓴 직원', '해외 카드 사용액', abroad, won],
    ['위험 등급 알림이 100건 넘는 법인', '위험 등급 알림', risky, (v) => `${v}건`],
  ];
  for (const [q, said, [name, value], show] of none) {
    const { turn } = await ask(q);
    assert.equal(turn.data!.result.rows.length, 0, q);
    assert.match(turn.answer, new RegExp(`전체에서 ${said}[^.]* 없습니다\\. ${said}[^.]* 가장 [큰많]`), q);
    assert.ok(turn.answer.includes(String(name)) && turn.answer.includes(show(Number(value))), `${q}: ${name} ${show(Number(value))} 대신 ${turn.answer}`);
  }
  // 조건 없이 물으면 있다
  assert.match((await ask('지급액이 100억 원 넘는 거래처')).turn.answer, /전체에서 지급액이 100억 원 넘는 거래처는 모두 \d+곳입니다/);
});

const gap = (group: string): [string, number][] => sql(`SELECT k, sum(a) - sum(b) FROM (
  SELECT ${group} k, r.amount_krw a, 0 b FROM ar_invoices r JOIN entities e USING (entity_code) WHERE r.revenue_date ${Y}
  UNION ALL SELECT ${group.replaceAll('r.revenue_date', 'i.posting_date')}, 0, i.amount_krw FROM ap_invoices i JOIN entities e USING (entity_code) WHERE i.posting_date ${Y}
) GROUP BY 1 ORDER BY abs(sum(a) - sum(b))`) as [string, number][];
test("작은 것을 물으면 '차이가 가장 작은 곳'이라고 말한다", async () => {
  const [low] = gap('e.short_name');
  const { turn } = await ask('매출과 매입의 차이가 가장 작은 법인 3곳');
  assert.deepEqual(rowsOf(turn, '법인', '차이'), gap('e.short_name').slice(0, 3));
  assert.ok(turn.answer.includes(`차이가 가장 작은 곳은 ${low[0]}`) && turn.answer.includes(won(Math.abs(low[1]))), turn.answer);
  assert.doesNotMatch(turn.answer, /차이가 가장 큰 곳/);
  const big = (await ask('매출과 매입의 차이가 가장 큰 법인')).turn;
  assert.ok(big.answer.includes(`차이가 가장 큰 곳은 ${gap('e.short_name').at(-1)![0]}`), big.answer);
});
test('달마다의 차이는 가장 큰 때와 가장 작은 때를 함께 말한다. 끝나지 않은 달은 견주지 않는다', async () => {
  const months = gap('substr(r.revenue_date, 1, 7)').filter(([m]) => m < '2026-12');
  for (const q of ['매출과 매입의 차이가 가장 작은 달', '매출과 매입의 차이가 가장 큰 달', '월별 매출과 매입의 차이']) {
    const { turn } = await ask(q);
    const [low, high] = [months[0], months.at(-1)!];
    assert.ok(turn.answer.includes(`가장 큰 때는 ${monthKo(high[0])}`), `${q}: ${turn.answer}`);
    assert.ok(turn.answer.includes(`가장 작은 때는 ${monthKo(low[0])}`) && turn.answer.includes(won(Math.abs(low[1]))), `${q}: ${turn.answer}`);
  }
});

test('앞선 기간보다 늘거나 줄어든 곳은 모두 몇 곳인지 말하고, 표에 다 담지 못하면 그렇다고 적는다', async () => {
  const month = (m: string): string => `SELECT u.entity_code e, u.dept_code d, sum(t.amount_krw) n FROM card_transactions t JOIN employees u ON u.entity_code = t.entity_code AND u.emp_id = t.emp_id WHERE t.used_at LIKE '${m}-%' AND (t.approval_status <> '취소' OR t.amount_krw < 0) GROUP BY 1, 2`;
  const moved = (sign: string): number => one(`WITH a AS (${month('2026-11')}), b AS (${month('2026-10')}), k AS (SELECT e, d FROM a UNION SELECT e, d FROM b)
    SELECT count(*) FROM k LEFT JOIN a USING (e, d) LEFT JOIN b USING (e, d) WHERE coalesce(a.n, 0) - coalesce(b.n, 0) ${sign} 0`);
  for (const [q, sign, said] of [['지난달 카드 사용액이 전월보다 줄어든 부서', '<', '줄어든'], ['지난달 카드 사용액이 전월보다 늘어난 부서', '>', '늘어난']]) {
    const { turn } = await ask(q);
    assert.ok(moved(sign) > 10);
    assert.equal(turn.data!.result.rows.length, 10, q);
    assert.ok(turn.answer.includes(`${said} 곳은 모두 ${moved(sign)}곳이고, 표에는 앞의 10곳만 보여 드립니다.`), `${q}: ${turn.answer}`);
  }
});

test("'가장 큰 달 3개'의 3개는 달의 수다", async () => {
  const months = sql(`SELECT substr(revenue_date, 1, 7), sum(amount_krw) FROM ar_invoices WHERE revenue_date ${Y} GROUP BY 1 ORDER BY 2 DESC`);
  const { turn } = await ask('매출이 가장 큰 달 3개');
  assert.deepEqual(rowsOf(turn, '월', '매출'), months.slice(0, 3));
  assert.deepEqual(rowsOf((await ask('매출이 가장 작은 달 2개')).turn, '월', '매출'), months.slice(-2).reverse());
});

test('되읽어도 같은 답이고, 맞서는 기준은 거절한다', async () => {
  again(['매출과 매입의 차이가 가장 작은 법인 3곳', '매출과 매입 차이가 큰 분기 2개', '매출이 가장 큰 달 3개', '현금 지급액이 100억 원 넘는 거래처']);
  refused((await ask('평균보다 매출이 큰 법인 중 가장 작은 곳')).turn);
});

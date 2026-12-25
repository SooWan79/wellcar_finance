// 답 문장이 표와 같은 말을 하는지: 가장 큰 건, 날짜와 금액의 기준, 빈 달, 마감, 본 시간대, 기준에 못 미쳐 빠진 건.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';
import type { AskTurn } from '../src/core/api/contract.ts';
import { RULE_WORDS, ruleBase, ruleDay } from '../src/core/ask/rules.ts';
import { INDICATOR } from '../src/core/detect/catalog.ts';
import { describeResult } from '../src/core/ask/present.ts';
import { dateKo, monthKo, won } from '../src/core/format.ts';

const TODAY = '2026-12-24';
let app: DemoApp;
before(async () => { app = await demoApp(); });
after(() => app.close());

async function ask(question: string, user = 'risk'): Promise<AskTurn> {
  const r = await app.lines(user, 'POST', '/api/ask', { question });
  return (r.events.at(-1) as { turn: AskTurn }).turn;
}
const cells = (t: AskTurn, name: string): unknown[] => { const i = t.data!.result.columns.indexOf(name); assert.ok(i >= 0, `${name} 열이 없습니다: ${t.data!.result.columns}`); return t.data!.result.rows.map((x) => x[i]); };
const one = <T>(sql: string): T => app.mart.get<Record<string, T>>(sql) ? Object.values(app.mart.get<Record<string, T>>(sql)!)[0] : (null as T);

/** 문장이 말한 가장 큰 건이 표의 그 금액 열에서 가장 큰 줄이고, 그 줄의 날짜와 이름을 말하는지 */
function biggest(t: AskTurn, money: string, day: string | null): void {
  const m = cells(t, money).map((v) => Math.abs(Number(v ?? 0)));
  const s = /\S+ 가장 큰 .*?(?:니다|습니다)\./.exec(t.answer)?.[0] ?? '';
  if (m.length < 2 || !m.some(Boolean)) return;
  assert.ok(s, `가장 큰 건을 말하지 않습니다: ${t.answer}`);
  const top = Math.max(...m);
  assert.ok(s.includes(won(top)), `${won(top)} 대신: ${s}`);
  const rows = t.data!.result.rows.filter((_, i) => m[i] === top);
  if (day && /가장 큰 것은/.test(s)) {
    const d = t.data!.result.columns.indexOf(day);
    assert.ok(rows.some((x) => s.includes(String(x[d]).length === 7 ? monthKo(String(x[d])) : dateKo(String(x[d]).slice(0, 10), TODAY))), `${day} ${rows.map((x) => x[d])} 대신: ${s}`);
  }
  assert.ok(rows.some((x) => x.some((v) => typeof v === 'string' && !/^\d{4}-/.test(v) && s.includes(`${v} 건으로`) || typeof v === 'string' && new RegExp(`(곳|개|품목|계좌|거래처|고객|상대)은 |는 `).test(s) && s.includes(v))), `이름이 표와 다릅니다: ${s}`);
}

describe('가장 큰 건은 합계에 쓴 금액으로 고른다', () => {
  for (const id of Object.keys(RULE_WORDS)) {
    const b = ruleBase(id);
    if (!b.amount) continue;
    test(`${id} ${INDICATOR[id].name}`, async () => {
      const t = await ask(`${INDICATOR[id].name} 지표`);
      assert.match(t.answer, new RegExp(`'${INDICATOR[id].name}'에 해당해`));
      const bare = b.amount!.replace(/^abs\((.*)\)$/, '$1');
      const money = b.list.find((x) => x.startsWith(`${bare} AS `))?.split(' AS ')[1];
      assert.ok(money, '합계에 쓴 금액이 표에 없습니다');
      const all = cells(t, money).reduce((a: number, v) => a + Math.abs(Number(v ?? 0)), 0);
      assert.ok(t.answer.includes(`더하면 ${won(all)}입니다`), t.answer);
      assert.equal(t.data!.columns.find((c) => c.name === money)?.format, 'krw', '금액으로 보이지 않습니다');
      biggest(t, money, ruleDay(id));
    });
  }
  for (const [q, money, day] of [
    ['지난주 송장 내역', 'amount_krw', 'posting_date'], ['지난주 지급 내역', 'amount_krw', 'paid_at'], ['이번 달 발주 내역', 'amount_krw', 'po_date'], ['지난주 수주 내역', 'amount_krw', 'so_date'], ['이번 달 반품 내역', 'amount_krw', 'return_date'],
    ['지난달 1억 원 이상 수기 전표', 'amount_krw', 'posting_date'], ['지난달 재고 조정 내역', 'value_krw', 'adj_date'], ['올해 클레임 내역', 'claim_amount_krw', 'claim_date'], ['지난달 심야 카드 사용 내역', 'amount_krw', 'used_at'], ['올해 처분한 자산', 'disposal_price_krw', 'disposed_date'],
    ['기한이 지난 매출채권', '미수금', 'revenue_date'],
  ] as const) test(q, async () => {
    const t = await ask(q);
    assert.ok(t.data, t.answer);
    biggest(t, cells(t, t.data!.result.columns.includes(money) ? money : '못 받은 금액').length ? (t.data!.result.columns.includes(money) ? money : '못 받은 금액') : money, day);
  });
  test('줄인 재고 조정은 크기로 견주고 줄였다고 말한다', async () => {
    const t = await ask('전자 쑤저우 고액 재고 조정');
    assert.match(t.answer, /늘린 금액과 줄인 금액을 크기로 더하면/);
    assert.match(t.answer, /건으로 [^.]+원을 (줄였습니다|늘렸습니다)\./);
  });
  test('SQL에서 원화 열에 붙인 별명은 금액으로 보인다', () => {
    const r = { columns: ['미수금', '발주합계', '건수', '한도넘긴금액'], rows: [[1200, 5, 3, 7]], truncated: false };
    const f = describeResult(r, {}, 'SELECT x.open_krw AS 미수금, SUM(o.amount_krw) AS 발주합계, COUNT(o.amount_krw) AS 건수, x.month_krw - x.monthly_limit_krw AS 한도넘긴금액 FROM hits x').map((c) => c.format);
    assert.deepEqual(f, ['krw', 'krw', 'int', 'krw']);
  });
});

describe('값의 기준을 밝힌다', () => {
  test('반품을 빼기 전이라는 말은 매출 전표로 낸 매출에만 붙는다', async () => {
    for (const q of ['지난달 매출', '지난 분기 법인별 매출', '올해 매출과 지급액']) assert.match((await ask(q)).answer, /반품을 빼기 전 금액입니다/, q);
    for (const q of ['고객별 미수금 상위 10', '올해 매입액', '올해 영업이익', '반품률이 높은 고객', '기한이 지난 매출채권']) assert.doesNotMatch((await ask(q)).answer, /반품을 빼기 전/, q);
  });
  test('마감했다는 말은 마감한 달까지만 한다', async () => {
    assert.match((await ask('올해 영업이익')).answer, /2026년 11월까지 마감한 자료입니다/);
    const saved = app.mart.all<{ e: string; d: string }>("SELECT entity_code AS e, closed_date AS d FROM monthly_financials WHERE month = '2026-11'");
    try {
      app.mart.run("UPDATE monthly_financials SET closed_date = NULL WHERE month = '2026-11' AND entity_code IN ('VN11', 'KR30')");
      const some = (await ask('올해 영업이익')).answer;
      assert.match(some, new RegExp(`2026년 11월은 법인 ${saved.length}곳 가운데 2곳이 아직 마감 전이라 바뀔 수 있습니다`));
      assert.doesNotMatch(some, /마감한 자료/);
      assert.match((await ask('전자 베트남 올해 영업이익')).answer, /2026년 11월은 아직 마감 전이라 바뀔 수 있습니다/);
      assert.match((await ask('전자 올해 영업이익')).answer, /2026년 11월까지 마감한 자료입니다/);
      assert.match((await ask('법인별 부채비율')).answer, /2026년 11월은 법인 .*아직 마감 전이라/);
    } finally { for (const x of saved) app.mart.run("UPDATE monthly_financials SET closed_date = :d WHERE month = '2026-11' AND entity_code = :e", x); }
    // 월별 재무가 아닌 자료는 마감을 말하지 않는다
    assert.doesNotMatch((await ask('올해 급여 총액')).answer, /마감/);
  });
  test('함께 보인 값의 날짜 기준이 다르면 값마다 적는다', async () => {
    const t = await ask('올해 매출과 지급액');
    assert.match(t.answer, /매출은 매출로 잡은 날, 지급액은 지급한 날 기준으로/);
    const now = await ask('매출과 미수금');
    assert.match(now.answer, /미수금은 12월 24일 현재의 상태입니다/);
    assert.equal(cells(now, '미수금')[0], one("SELECT SUM(amount_krw - coalesce(collected_krw, 0)) FROM ar_invoices WHERE status <> '수금완료'"));
    assert.equal(cells(now, '매출')[0], one("SELECT SUM(amount_krw) FROM ar_invoices WHERE revenue_date BETWEEN '2026-01-01' AND '2026-12-24'"));
    const stock = await ask('매입액과 재고 금액');
    assert.match(stock.answer, /재고 금액은 가장 최근인 2026년 11월 말의 값입니다/);
  });
});

describe('심야, 새벽, 주말', () => {
  test('새벽은 0시부터 6시까지로 따로 보고, 본 시간대를 적는다', async () => {
    const dawn = await ask('새벽 카드 사용 건수');
    assert.equal(cells(dawn, '카드 사용 건수')[0], one("SELECT COUNT(*) FROM card_transactions WHERE approval_status = '승인' AND amount_krw > 0 AND substr(used_at, 12, 2) < '06' AND used_at >= '2026-01-01'"));
    assert.match(dawn.answer, /새벽은 밤 12시부터 아침 6시까지로 보았습니다/);
    assert.match((await ask('심야 카드 사용 내역')).answer, /심야는 밤 11시부터 새벽 5시까지로 보았습니다/);
    assert.match((await ask('심야 이체 내역')).answer, /심야는 밤 10시부터 아침 6시까지로 보았습니다/);
  });
  test('시각을 말하면 심야로 뭉뚱그리지 않고 그 시각으로 거르고, 못 읽는 시각이면 답하지 않는다', async () => {
    const t = await ask('밤 10시 이후 카드 사용 건수');
    assert.equal(cells(t, '카드 사용 건수')[0], one("SELECT COUNT(*) FROM card_transactions WHERE approval_status = '승인' AND amount_krw > 0 AND substr(used_at, 12, 2) >= '22' AND used_at >= '2026-01-01'"));
    assert.match(t.answer, /자정을 넘긴 건은 들어 있지 않습니다/);
    for (const q of ['새벽 3시 이체', '7시 이후 카드 사용']) assert.equal((await ask(q)).data, null, q);
  });
  test('주말이나 심야 하나만 말하면 그 조건만 건다', async () => {
    for (const q of ['주말에 이체된 건수', '심야 이체 건수', '주말에 입력한 수기 전표']) assert.doesNotMatch((await ask(q)).answer, /찾은 기준은/, q);
    assert.equal(cells(await ask('심야 이체 건수'), '건수')[0], one("SELECT COUNT(*) FROM bank_transactions WHERE direction = '출금' AND length(txn_at) > 10 AND (substr(txn_at, 12, 2) >= '22' OR substr(txn_at, 12, 2) < '06') AND txn_at >= '2026-01-01'"));
    assert.equal(cells(await ask('올해 이체 건수'), '건수')[0], one("SELECT COUNT(*) FROM bank_transactions WHERE direction = '출금' AND txn_at >= '2026-01-01'"));
    for (const [q, name] of [['휴일이나 심야 이체', '휴일이나 심야의 이체'], ['주말 밤에 입력한 수기 전표', '휴일이나 심야의 수기 전표']]) assert.match((await ask(q)).answer, new RegExp(name), q);
  });
});

describe('추이', () => {
  test('거래가 없는 달은 0으로 채워 표와 그림과 문장이 같다', async () => {
    const t = await ask('올해 월별 심야 카드 사용 건수');
    const [months, n] = [cells(t, '월'), cells(t, '카드 사용 건수') as number[]];
    assert.deepEqual(months, Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`));
    const truth = new Map(app.mart.all<{ m: string; n: number }>("SELECT substr(used_at, 1, 7) AS m, COUNT(*) AS n FROM card_transactions WHERE approval_status = '승인' AND amount_krw > 0 AND (substr(used_at, 12, 2) >= '23' OR substr(used_at, 12, 2) < '05') GROUP BY 1").map((x) => [x.m, x.n]));
    assert.deepEqual(n, months.map((m) => truth.get(String(m)) ?? 0));
    const zero = n.slice(0, 11).filter((x) => !x).length;
    assert.ok(zero > 1);
    assert.match(t.answer, new RegExp(`가장 적은 때는 2026년 \\d+월을 포함한 ${zero}개 달로 0건입니다`));
    assert.match(t.answer, /자료가 없는 달은 0으로 채웠습니다/);
  });
  test('비율은 0이 아니라 빈칸으로 두고, 자료가 시작되기 전은 채우지 않는다', async () => {
    const t = await ask('전자 쑤저우 월별 평균 클레임 금액');
    const v = t.data!.result.rows.map((x) => x[1]);
    assert.ok(v.includes(null) && !v.includes(0), JSON.stringify(t.data!.result.rows));
    const old = await ask('2025년 1월부터 2026년 12월까지 월별 사고 건수');
    assert.ok(old.data, old.answer);
    assert.ok(String(cells(old, '월')[0]) >= String(one("SELECT substr(min(occurred_at), 1, 7) FROM safety_incidents")));
  });
  test('견줄 때가 하나뿐이면 크고 작은 때를 말하지 않는다', async () => { assert.doesNotMatch((await ask('연도별 매출')).answer, /가장 큰 때/); });
});

describe('기준을 말하지 않은 일상 말은 모두 보여 준다', () => {
  for (const [user, codes] of [['risk', null], ['kr10', ['KR10', 'VN11', 'CN12', 'US13', 'IN14']], ['vn11', ['VN11']]] as const) test(`${user}의 가지급금과 처분 자산`, async () => {
    const inside = codes ? `AND entity_code IN (${codes.map((c) => `'${c}'`).join(', ')})` : '';
    const adv = await ask('정리 안 된 가지급금', user);
    const truth = app.mart.get<{ n: number; s: number }>(`SELECT COUNT(*) AS n, SUM(amount_krw) AS s FROM journal_entries WHERE account_debit = '1340' AND cleared_date IS NULL ${inside}`)!;
    assert.ok(adv.answer.includes(`모두 ${truth.n}건이고, 금액을 모두 더하면 ${won(truth.s)}입니다`), adv.answer);
    const sold = await ask('장부가보다 싸게 판 자산', user);
    const n = one<number>(`SELECT COUNT(*) FROM fixed_assets WHERE disposal_price_krw < book_value_krw AND disposed_date >= '2026-01-01' ${inside}`);
    if (n) assert.ok(sold.answer.includes(`고정자산은 모두 ${n}건`), sold.answer); else assert.match(sold.answer, /찾지 못했습니다/);
  });
  test('처분한 자산은 처분한 날과 처분 금액으로 본다', async () => {
    const n = one<number>("SELECT COUNT(*) FROM fixed_assets WHERE disposed_date BETWEEN '2026-01-01' AND '2026-12-24'");
    const s = one<number>("SELECT SUM(disposal_price_krw) FROM fixed_assets WHERE disposed_date BETWEEN '2026-01-01' AND '2026-12-24'");
    for (const q of ['처분한 자산', '자산 처분 내역', '처분한 고정자산 내역']) assert.ok((await ask(q)).answer.includes(`모두 ${n}건이고, 처분금액을 모두 더하면 ${won(s)}입니다`), q);
  });
  test('지표로 답하면 기준에 못 미친 건이 빠졌다고 적는다', async () => {
    const t = await ask('오래된 가지급금');
    assert.match(t.answer, /찾은 기준은 '60일이 지나도 정리하지 않은 100만 원 이상 가지급금'입니다\. 이 기준에 못 미치는 건은 들어 있지 않습니다/);
  });
  test('쪼개서 결제한 카드를 물으면 모든 카드 사용으로 답하지 않는다', async () => { assert.match((await ask('쪼개서 결제한 카드')).answer, /'분할 결제'/); });
});

test('뺀 것과 실제로 본 기간을 숫자와 함께 말한다', async () => {
  assert.match((await ask('전자 빼고 올해 법인별 매출')).answer, /전자 제외/);
  const night = await ask('심야 빼고 올해 카드 사용액');
  assert.match(night.answer, /심야 제외/);
  assert.doesNotMatch(night.answer, /의 심야 카드/);
  // 월평균은 끝난 달만 나누므로 12월까지 본 것처럼 적지 않는다
  assert.match((await ask('올해 월평균 매출')).answer, /2026년 1월 1일부터 11월 30일까지의 자료를 보았습니다\. 반품을 빼기 전 금액입니다/);
  assert.match((await ask('지난 분기 주 평균 이체 건수')).answer, /주 평균 이체 건수는/);
});
test("'변경'은 거래처 정보 변경에만 붙는다", async () => {
  assert.match((await ask('폐업한 거래처')).answer, /폐업한 거래처는/);
  assert.match((await ask('원자재 매입액')).answer, /의 원자재 매입액은/);
  assert.match((await ask('거래처 계좌 변경 건수')).answer, /거래처 계좌 변경은/);
});
test('계정은 어느 법인의 계정인지 함께 보인다', async () => {
  const t = await ask('로그인 실패가 많은 계정');
  assert.deepEqual(t.data!.result.columns, ['계정', '법인', '로그인 실패 건수']);
  assert.ok(t.answer.includes(`${t.data!.result.rows[0][1]}의 ${t.data!.result.rows[0][0]}`), t.answer);
});

// 실무에서 입으로 묻는 말. 한글로 쓴 금액, 명절과 '둘째 주', 회수율과 휴면 거래처, 붙여 쓴 질문까지 SQL로 셈한 값과 견준다
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { asking } from './helpers/ask.ts';
import { won } from '../src/core/format.ts';

const app = await demoApp();
after(() => app.close());
const { ask, chain, sql, one, rowsOf, refused, again } = asking(app);

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const LIVE = "(approval_status <> '취소' OR amount_krw < 0)";
const between = (a: string, b = a): string => `BETWEEN '${a}' AND '${b}'`;
const card = (when: string, also = '1 = 1'): number => one(`SELECT sum(amount_krw) FROM card_transactions WHERE ${LIVE} AND date(used_at) ${when} AND ${also}`);
const sales = (when: string): number => one(`SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date ${when}`);
const paid = (when: string): number => one(`SELECT sum(amount_krw) FROM payments WHERE date(paid_at) ${when}`);
/** 답이 말한 금액이 직접 셈한 값인지 */
async function says(question: string, value: number, also?: RegExp): Promise<void> {
  const { turn } = await ask(question);
  assert.ok(value > 0, `${question}: 견줄 값이 없습니다`);
  assert.ok(turn.answer.includes(won(value)), `${question}: ${won(value)} 대신 ${turn.answer}`);
  if (also) assert.match(turn.answer, also, question);
}
/** 표의 첫 값이나 줄 수가 직접 센 값인지 */
async function counts(question: string, text: string): Promise<void> {
  const { turn } = await ask(question);
  assert.ok(turn.data, `${question}: ${turn.answer}`);
  const { rows, columns } = turn.data!.result;
  const n = one(text);
  assert.ok(n > 0, `${question}: 견줄 값이 없습니다`);
  assert.ok(columns.length === 1 ? rows[0][0] === n : rows.length === Math.min(n, 200) && turn.answer.includes(n.toLocaleString('ko-KR')), `${question}: ${n} 대신 ${turn.answer}`);
}
/** 두 질문이 같은 표를 내는지 */
async function same(a: string, b: string): Promise<void> {
  const [x, y] = [(await ask(a)).turn, (await ask(b)).turn];
  assert.ok(x.data && y.data, `${a}: ${x.answer} / ${b}: ${y.answer}`);
  assert.deepEqual(x.data!.result, y.data!.result, `${a} / ${b}`);
}

test('한글로 쓴 금액과 수를 숫자로 읽는다', async () => {
  await counts('천만 원 이상 지급 건수', `SELECT count(*) FROM payments WHERE amount_krw >= 1e7 AND date(paid_at) ${Y}`);
  await counts('2천5백만 원 이상 지급 건수', `SELECT count(*) FROM payments WHERE amount_krw >= 25e6 AND date(paid_at) ${Y}`);
  await counts('백만 원 넘는 카드 사용', `SELECT count(*) FROM card_transactions WHERE ${LIVE} AND amount_krw > 1e6 AND date(used_at) ${Y}`);
  await counts('일억 원 넘는 지급 건수', `SELECT count(*) FROM payments WHERE amount_krw > 1e8 AND date(paid_at) ${Y}`);
  await counts('육십 일 넘게 연체된 채권', "SELECT count(*) FROM ar_invoices WHERE status <> '완납' AND due_date < date('2026-12-24', '-60 days')");
  await same('밤 열 시 이후 카드 사용 건수', '밤 10시 이후 카드 사용 건수');
});
test('명절은 휴일표에서 찾아 앞뒤로 이어진 쉬는 날까지 본다', async () => {
  await says('추석 연휴 카드 사용액', card(between('2026-09-24', '2026-09-27')), /9월 24일부터 9월 27일까지/);
  await says('작년 추석 카드 사용액', card(between('2025-10-03', '2025-10-09')), /2025년 10월 3일부터 10월 9일까지/);
  await says('설날 카드 사용액', card(between('2026-02-14', '2026-02-18')));
  await says('어린이날 지급액', paid(between('2026-05-05')), /2026년 어린이날\(/);
  // 올해 성탄절은 아직 오지 않았다
  await says('크리스마스 카드 사용액', card(between('2025-12-25')), /2025년 크리스마스/);
  await says('추석 연휴 카드 사용액 전년 대비', card(between('2025-10-03', '2025-10-09')), /4일과 7일로 길이가 다릅니다/);
  const [, last, mid] = await chain('추석 매출', '작년에는?', '올해는?');
  assert.ok(last.answer.includes(won(sales(between('2025-10-03', '2025-10-09')))), last.answer);
  assert.ok(mid.answer.includes(won(sales(between('2026-09-24', '2026-09-27')))), mid.answer);
});
test("'둘째 주'는 월요일에 시작하는 주로, 첫 목요일이 든 주를 첫째 주로 본다", async () => {
  await says('11월 둘째 주 카드 사용액', card(between('2026-11-09', '2026-11-15')));
  await says('이번 달 첫째 주 매출', sales(between('2026-11-30', '2026-12-06')));
  await says('지난달 마지막 주 지급액', paid(between('2026-11-23', '2026-11-29')));
  await says('12월 3주차 카드 사용액', card(between('2026-12-14', '2026-12-20')));
});
test('이어진 달을 셋 넘게 적으면 달마다 나누어 보인다', async () => {
  const { turn } = await ask('8월, 9월, 10월 매출');
  assert.deepEqual(rowsOf(turn, '매출').flat(), sql(`SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date ${between('2026-08-01', '2026-10-31')} GROUP BY substr(revenue_date, 1, 7) ORDER BY substr(revenue_date, 1, 7)`).flat());
  assert.equal(turn.data!.result.rows.length, 3);
});
test("'작년과 비교'는 작년 한 해를 더하지 않고 같은 때와 견준다", async () => {
  const [now, then] = [sales(between('2026-12-01', '2026-12-24')), sales(between('2025-12-01', '2025-12-24'))];
  for (const q of ['이번 달 매출 작년과 비교', '이번 달과 작년 매출 비교', '이번 달 매출을 작년이랑 비교해줘', '이번 달 매출 작년하고 비교']) { await says(q, now); await says(q, then); }
  await says('11월 매출 작년하고 비교해줘', sales(between('2025-11-01', '2025-11-30')));
  const [, year] = await chain('지난달 매출', '작년에는?');
  assert.match(year.answer, /작년 한 해를 모두 보았습니다.*'2025년 11월은\?'/);
  const [, month, keep] = await chain('지난달 매출', '작년 같은 달은?', '같은 기간 카드 사용액은?');
  assert.ok(month.answer.includes(won(sales(between('2025-11-01', '2025-11-30')))), month.answer);
  assert.ok(keep.answer.includes(won(card(between('2025-11-01', '2025-11-30')))), keep.answer);
});
test('회수율과 연체율, 영수증 첨부율을 원장으로 셈한다', async () => {
  const near = async (q: string, text: string): Promise<void> => { const { turn } = await ask(q); const v = Number(turn.data!.result.rows[0][0]); assert.ok(Math.abs(v - one(text)) < 1e-6, `${q}: ${v} / ${one(text)}`); };
  await near('회수율', `SELECT 100.0 * sum(coalesce(collected_krw, 0)) / sum(amount_krw) FROM ar_invoices WHERE revenue_date ${Y}`);
  await near('연체율', "SELECT 100.0 * sum(CASE WHEN due_date < '2026-12-24' THEN amount_krw - coalesce(collected_krw, 0) ELSE 0 END) / sum(amount_krw - coalesce(collected_krw, 0)) FROM ar_invoices WHERE status <> '완납'");
  const [yes] = sql(`SELECT 100.0 * sum(receipt_attached = 1) / count(*), 100.0 * sum(receipt_attached = 0) / count(*) FROM card_transactions WHERE ${LIVE} AND date(used_at) ${Y}`) as [number, number][];
  await near('영수증 첨부율', `SELECT ${yes[0]}`);
  await near('영수증 누락률', `SELECT ${yes[1]}`);
  assert.match((await ask('회수율')).turn.answer, /회수 기일이 아직 되지 않은 매출도 들어 있어/);
});
test('거래가 없는 거래처와 지금 유효한 계약을 가려낸다', async () => {
  const idle = (from: string): string => `SELECT count(*) FROM vendors v WHERE NOT EXISTS (SELECT 1 FROM ap_invoices x WHERE x.entity_code = v.entity_code AND x.vendor_id = v.vendor_id AND x.posting_date >= '${from}') AND NOT EXISTS (SELECT 1 FROM payments x WHERE x.entity_code = v.entity_code AND x.vendor_id = v.vendor_id AND x.paid_at >= '${from}') AND NOT EXISTS (SELECT 1 FROM purchase_orders x WHERE x.entity_code = v.entity_code AND x.vendor_id = v.vendor_id AND x.po_date >= '${from}')`;
  for (const q of ['휴면 거래처 수', '거래가 없는 거래처 수', '휴면 거래처']) await counts(q, idle('2026-01-01'));
  await counts('최근 6개월 거래가 없는 거래처 수', idle('2026-06-25'));
  assert.match((await ask('휴면 거래처')).turn.answer, /발주와 송장, 지급이 한 건도 없는/);
  await counts('유효한 계약 건수', "SELECT count(*) FROM contracts WHERE status = '유효'");
  await same('만료되지 않은 계약', '유효한 계약');
  assert.deepEqual(rowsOf((await ask('계약 상태별 건수')).turn, '계약 건수').flat().sort(), sql('SELECT count(*) FROM contracts GROUP BY status').flat().sort());
});
test('입으로 하는 말을 같은 뜻의 질문으로 읽는다', async () => {
  for (const [a, b] of [
    ['어느 법인이 가장 위험해?', '가장 위험한 법인'], ['전자 위험해?', '전자 위험도'], ['요즘 뭐가 문제야', '지금 열려 있는 알림 내역'], ['오래 방치된 알림', '가장 오래된 열려 있는 알림'], ['기일 90일 지난 채권', '기한이 90일 넘게 지난 미수금 내역'],
    ['30일 넘게 안 갚은 송장', '지급 기한이 30일 넘게 지난 미지급 송장'], ['원화가 아닌 지급', '외화 지급 내역'], ['승인자가 작성자와 같은 전표', '작성자와 승인자가 같은 전표'], ['카드 사용엑', '카드 사용액'], ['올해 누적 매출', '올해 매출'],
  ] as const) await same(a, b);
  assert.match((await ask('누적 매출')).turn.answer, /누적은 올해 1월 1일부터 오늘까지/);
});
test('앞에 한 말을 고쳐 말하면 조건을 바꾸고, 국내와 해외는 서로 바꾸어 본다', async () => {
  const [, night, holiday] = await chain('휴일 카드 사용액', '아니 심야만', '아니 휴일만');
  const late = "(cast(substr(used_at, 12, 2) AS INTEGER) >= 23 OR cast(substr(used_at, 12, 2) AS INTEGER) < 5)";
  assert.equal(night.data!.result.rows[0][0], card(Y, late), night.answer);
  assert.doesNotMatch(holiday.answer, /심야/);
  const [all, out, home] = await chain('카드 사용액', '해외만', '국내만');
  const [a, b, c] = [all, out, home].map((t) => Number(t.data!.result.rows[0][0]));
  assert.equal(b + c, a);
  assert.equal(b, one(`SELECT sum(t.amount_krw) FROM card_transactions t JOIN entities e USING (entity_code) WHERE (t.approval_status <> '취소' OR t.amount_krw < 0) AND date(t.used_at) ${Y} AND t.country <> e.country`));
});
test('붙여 쓴 질문은 그대로 읽지 못할 때만 띄어 읽고 그렇다고 밝힌다', async () => {
  for (const [a, b] of [
    ['수기전표건수월별', '수기 전표 건수 월별'], ['미수금많은고객사5곳', '미수금 많은 고객사 5곳'], ['전자베트남매출', '전자 베트남 매출'], ['심야유흥주점카드사용', '심야 유흥주점 카드 사용'], ['카드많이쓴직원', '카드 많이 쓴 직원'],
    ['수의계약비중높은법인', '수의계약 비중 높은 법인'], ['작성자가승인한전표', '작성자가 승인한 전표'], ['접대비많이쓴부서', '접대비 많이 쓴 부서'], ['지난달전자카드사용액', '지난달 전자 카드 사용액'],
  ] as const) await same(a, b);
  assert.match((await ask('전자매출')).turn.answer, /'전자 매출'로 띄어 읽었습니다/);
  // 이미 잘 읽는 말에는 손대지 않는다
  assert.doesNotMatch((await ask('지난분기매출')).turn.answer, /띄어 읽었습니다/);
  for (const q of ['재고자산회전율', '회식비많이쓴부서', '카드깡의심거래']) refused((await ask(q)).turn);
});
test('정해지지 않은 말은 까닭을 말하고 답하지 않는다', async () => {
  for (const [q, why] of [
    ['3천 이상 지급', /3천 원인지 3천만 원인지/], ['월별 누적 매출', /누적/], ['3월 5월 7월 매출', /이어서 적거나 두 때씩/], ['이번 주말 카드 사용액', /아직 오지 않은 때/], ['불량 거래처', /정해진 것이 없어/], ['위험한 거래처', /정해진 것이 없어/],
    ['나머지 매출', /무엇을 뺀 나머지인지/], ['지난 분기와 이번 주 매출 비교', /길이가 다른 두 때/], ['올해 거래가 없는 거래처의 매입액', /./], ['작년에 거래하고 올해 거래하지 않은 거래처', /./], ['몇천만 원 이상 지급', /./],
  ] as const) { const { turn } = await ask(q); refused(turn); assert.match(turn.answer, why, q); }
  for (const q of ['거래처별 알림 건수', '제재 대상 거래처', '휴폐업한 거래처', '입고 불량률이 높은 거래처']) assert.ok((await ask(q)).turn.data, q);
});
test("'전체'나 '금액 상관없이'라고 하면 지표의 최소 금액 없이 모두 센다", async () => {
  const count = (min: number): number => one(`SELECT count(*) FROM ap_invoices WHERE coalesce(trim(po_no), '') = '' AND amount_krw >= ${min}`);
  for (const q of ['발주 없는 송장 전체 건수', '발주번호 없는 송장 건수', '금액 상관없이 발주 없는 송장 건수', '모든 발주 없는 송장 건수']) {
    const { turn } = await ask(q);
    assert.deepEqual(turn.data!.result.rows, [[count(0)]], q);
    assert.match(turn.answer, /금액과 상관없이 모두 보았습니다/, q);
  }
  const { turn } = await ask('발주 없이 들어온 송장 몇 건이야');
  assert.deepEqual(turn.data!.result.rows, [[count(5e6)]]);
  assert.match(turn.answer, /'금액 상관없이'를 붙여 주세요/);
});
test('보던 표를 금액이나 월별로 바꿔 달라는 말은 자료를 고치라는 말이 아니다', async () => {
  const [, money, months] = await chain('수기 전표 건수 법인별', '금액으로 바꿔줘', '월별로 바꿔줘');
  const by = sql(`SELECT e.short_name, sum(j.amount_krw) FROM journal_entries j JOIN entities e USING (entity_code) WHERE j.source = '수기' AND j.posting_date ${Y} GROUP BY 1 ORDER BY 2 DESC`);
  assert.deepEqual(rowsOf(money, '법인', '전표 금액'), by);
  assert.equal(months.data!.result.rows.length, 12, months.answer);
  refused((await ask('이 전표 금액 바꿔줘')).turn);
});
test('점심시간과 빼라는 말, 도시 이름을 조건으로 읽는다', async () => {
  const USED = "approval_status <> '취소' AND amount_krw > 0";
  await counts('점심시간 카드 사용 건수', `SELECT count(*) FROM card_transactions WHERE ${USED} AND substr(used_at, 12, 2) = '12' AND date(used_at) ${Y}`);
  const abroad = 'country <> (SELECT e.country FROM entities e WHERE e.entity_code = card_transactions.entity_code)';
  await says('해외에서 쓴 것 빼고 카드 사용액', card(Y, `NOT (${abroad})`), /해외 사용 제외/);
  await says('해외 빼고 카드 사용액', card(Y, `NOT (${abroad})`));
  await says('심야에 쓴 것 빼고 카드 사용액', card(Y, "NOT (substr(used_at, 12) > '00:00:00' AND (substr(used_at, 12, 2) >= '23' OR substr(used_at, 12, 2) < '05'))"), /심야 제외/);
  await counts('부산 출장 건수', `SELECT count(*) FROM business_trips WHERE city = '부산' AND start_date ${Y}`);
  await says('서울에서 쓴 카드', card(Y, "city = '서울'"), /서울 카드 사용액/);
});
test("'몇 배'는 두 값을 나누어 말하고, 비중은 무엇으로 셈했는지 밝힌다", async () => {
  const of = (code: string): number => one(`SELECT sum(amount_krw) FROM ar_invoices WHERE entity_code = '${code}' AND revenue_date ${Y}`);
  const times = (a: number, b: number): RegExp => new RegExp(`${String(Math.round((a / b) * 100) / 100).replace('.', '\\.')}배입니다`);
  for (const q of ['전자 매출이 케미칼 매출의 몇 배야', '전자 매출이 케미칼 매출의 2배야?']) assert.match((await ask(q)).turn.answer, times(of('KR10'), of('KR20')), q);
  assert.match((await ask('매출이 매입의 몇 배야')).turn.answer, times(sales(Y), one(`SELECT sum(amount_krw) FROM ap_invoices WHERE posting_date ${Y}`)));
  const { turn } = await ask('법인별 수의계약 비율');
  assert.match(turn.answer, /발주 건수가 아니라 금액으로 셈한 비중입니다/);
  const both = (await ask('수의계약과 경쟁입찰 건수')).turn;
  for (const way of ['수의계약', '경쟁입찰']) assert.ok(both.answer.includes(`${one(`SELECT count(*) FROM purchase_orders WHERE contract_method = '${way}' AND status <> '취소' AND po_date ${Y}`).toLocaleString('ko-KR')}건`), both.answer);
});
test('통신비처럼 계정 이름인 비용은 전표로 보고, 카드라고 하면 카드로 본다', async () => {
  await says('통신비 얼마 썼어', one(`SELECT sum(j.amount_krw) FROM journal_entries j JOIN accounts a ON a.account_code = j.account_debit WHERE a.account_name = '통신비' AND j.posting_date ${Y}`), /전표에 적힌 금액으로 보았습니다/);
  await says('통신비 카드 사용액', card(Y, "purpose = '통신비'"));
});
test("'경고 이상 알림'은 그 등급부터 위쪽을 모두 센다", async () => {
  const alerts = (grades: string): string => `SELECT count(*) FROM risk_alerts WHERE severity IN (${grades}) AND event_date ${Y}`;
  for (const [q, grades] of [['경고 이상 알림 건수', '3, 4'], ['경고 등급 이상 알림 몇 건이야', '3, 4'], ['주의 이상 등급 알림 건수', '2, 3, 4'], ['주의 이하 알림 건수', '1, 2'], ['위험 등급이나 주의 등급 알림 건수', '2, 4'], ['참고 등급 알림 건수', '1']]) await counts(q, alerts(grades));
  const { turn } = await ask('지금 열려 있는 경고 이상 알림');
  assert.ok(turn.answer.includes(`경고 등급 이상 알림은 모두 ${one("SELECT count(*) FROM risk_alerts WHERE severity >= 3 AND status <> '종결'")}건`), turn.answer);
});
test('다시 쓴 질문을 물어도 같은 답이 나온다', () => {
  again(['추석 연휴 카드 사용액', '추석 연휴 카드 사용액 전년 대비', '작년 추석 카드 사용액', '11월 둘째 주 카드 사용액', '지난달 마지막 주 지급액', '8월, 9월, 10월 매출', '2천5백만 원 이상 지급 건수', '기일 90일 지난 채권', '30일 넘게 안 갚은 송장', '휴면 거래처', '최근 6개월 거래가 없는 거래처', '유효한 계약 금액',
    '어느 법인이 가장 위험해?', '오래 방치된 알림', '법인별 회수율', '부서별 영수증 첨부율', '누적 매출', '해외만 카드 사용액', '국내만 카드 사용액', '원화가 아닌 지급', '거래 없는 고객 수', '미수금많은고객사5곳', '이번 달 매출 작년과 비교']);
});

// 답을 바꾸는 말을 흘려듣지 않는지: 빼라는 말, 아니라는 말, 단위 평균, 함께 물은 값, 견주기, 순서, 누가, 이어 묻기
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { FILL } from '../src/core/ask/text.ts';
import type { AskTurn } from '../src/core/api/contract.ts';

const app = await demoApp();
after(() => app.close());

async function ask(question: string, threadId: string | null = null, user = 'risk'): Promise<{ turn: AskTurn; id: string }> {
  const r = await app.lines(user, 'POST', '/api/ask', { question, threadId });
  const e = r.events.at(-1);
  assert.equal(e.t, 'done', `${question}: ${JSON.stringify(e)}`);
  return { turn: e.turn, id: e.threadId };
}
/** 앞 질문에 이어 묻고 마지막 답을 돌려준다 */
async function chain(...questions: string[]): Promise<AskTurn> {
  let id: string | null = null; let last: AskTurn | null = null;
  for (const q of questions) { const r = await ask(q, id); id = r.id; last = r.turn; }
  return last as AskTurn;
}
const raw = (sql: string): unknown[][] => app.mart.raw(sql, {}, 5000).rows;
const round = (v: unknown): unknown => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
const rows = (t: AskTurn): unknown[][] => { assert.ok(t.data, `${t.question}: ${t.answer}`); return t.data.result.rows; };
const column = (t: AskTurn, name: string): unknown[] => { const i = (rows(t), t.data!.result.columns.indexOf(name)); assert.ok(i >= 0, `${t.question}: ${name} (${t.data!.result.columns.join(', ')})`); return rows(t).map((r) => round(r[i])); };

const YEAR = "'2026-01-01' AND '2026-12-24'";
const CARD = "FROM card_transactions t WHERE t.approval_status <> '취소' AND substr(t.used_at, 1, 10) BETWEEN " + YEAR;
/** 물음, 답에 있어야 할 숫자를 직접 쓴 SQL, 답 문장에 있어야 할 말 */
const EXACT: [question: string, sql: string, said: RegExp][] = [
  // 빼라는 말
  ['전자 빼고 매출 합계', `SELECT sum(amount_krw) FROM ar_invoices WHERE entity_code <> 'KR10' AND revenue_date BETWEEN ${YEAR}`, /전자 제외/],
  ['전자 제외하고 지난달 매출', "SELECT sum(amount_krw) FROM ar_invoices WHERE entity_code <> 'KR10' AND revenue_date LIKE '2026-11%'", /전자 제외/],
  ['전자랑 건설 빼고 매출', `SELECT sum(amount_krw) FROM ar_invoices WHERE entity_code NOT IN ('KR10', 'KR30') AND revenue_date BETWEEN ${YEAR}`, /전자, 건설 제외/],
  ['베트남 외 해외법인 매출', `SELECT sum(r.amount_krw) FROM ar_invoices r JOIN entities e USING (entity_code) WHERE e.entity_type = 'OVERSEAS' AND r.entity_code <> 'VN11' AND revenue_date BETWEEN ${YEAR}`, /전자 베트남 제외/],
  ['해외법인 빼고 매출', `SELECT sum(r.amount_krw) FROM ar_invoices r JOIN entities e USING (entity_code) WHERE e.entity_type <> 'OVERSEAS' AND revenue_date BETWEEN ${YEAR}`, /국내 법인/],
  // 값이 비어 있는 사용도 접대비가 아닌 것에 든다
  ['접대비 빼고 카드 사용액', `SELECT sum(t.amount_krw) ${CARD} AND coalesce(t.purpose, '') <> '접대비'`, /접대비 제외/],
  ['일반음식점 외 카드 사용액', `SELECT sum(t.amount_krw) ${CARD} AND coalesce(t.merchant_category, '') <> '일반음식점'`, /일반음식점 제외/],
  ['접대비랑 회의비 빼고 카드 사용액', `SELECT sum(t.amount_krw) ${CARD} AND coalesce(t.purpose, '') NOT IN ('접대비', '회의비')`, /접대비, 회의비 제외/],
  ['주말 말고 카드 사용 건수', `SELECT count(*) ${CARD} AND t.amount_krw > 0 AND strftime('%w', t.used_at) NOT IN ('0', '6')`, /주말 제외/],
  ['수의계약이 아닌 발주 건수', `SELECT count(*) FROM purchase_orders WHERE status <> '취소' AND coalesce(contract_method, '') <> '수의계약' AND po_date BETWEEN ${YEAR}`, /수의계약 제외/],
  ['수기 아닌 전표 건수', `SELECT count(*) FROM journal_entries WHERE coalesce(source, '') <> '수기' AND posting_date BETWEEN ${YEAR}`, /수기 전표 제외/],
  ['특수관계자 아닌 거래처 매입액', `SELECT sum(i.amount_krw) FROM ap_invoices i WHERE NOT EXISTS (SELECT 1 FROM vendors v WHERE v.entity_code = i.entity_code AND v.vendor_id = i.vendor_id AND v.related_party = 1) AND i.posting_date BETWEEN ${YEAR}`, /특수관계자 제외/],
  ['위험 등급 아닌 알림 건수', `SELECT count(*) FROM risk_alerts WHERE severity <> 4 AND event_date BETWEEN ${YEAR}`, /위험 등급 제외/],
  ['중대재해 빼고 사고 건수', `SELECT count(*) FROM safety_incidents WHERE coalesce(severity, '') <> '중대재해' AND substr(occurred_at, 1, 10) BETWEEN ${YEAR}`, /중대재해 제외/],
  // 아니라는 말
  ['지급 안 한 송장', "SELECT sum(amount_krw) FROM ap_invoices WHERE status <> '지급완료'", /미지급/],
  ['지급 못 한 송장 합계', "SELECT sum(amount_krw) FROM ap_invoices WHERE status <> '지급완료'", /미지급/],
  ['완납 안 된 매출채권', "SELECT sum(amount_krw - coalesce(collected_krw, 0)) FROM ar_invoices WHERE status <> '완납'", /미수금/],
  ['올해 입고 안 된 발주 건수', `SELECT count(*) FROM purchase_orders o WHERE status <> '취소' AND po_date BETWEEN ${YEAR} AND NOT EXISTS (SELECT 1 FROM goods_receipts g WHERE g.entity_code = o.entity_code AND g.po_no = o.po_no)`, /입고 기록이 없는/],
  ['연체 안 된 미수금 건수', "SELECT count(*) FROM ar_invoices WHERE status <> '완납' AND due_date >= '2026-12-24'", /연체된 건 제외/],
  ['퇴직 안 한 직원 수', "SELECT count(*) FROM employees WHERE status <> '퇴직'", /퇴직 제외/],
  // 단위로 나눈 평균은 온전히 끝난 단위만 센다
  ['월평균 매출', "SELECT sum(amount_krw) / 11.0 FROM ar_invoices WHERE revenue_date BETWEEN '2026-01-01' AND '2026-11-30'", /11개월로 나눈 월평균/],
  ['하루 평균 카드 사용액', "SELECT sum(amount_krw) / 357.0 FROM card_transactions WHERE approval_status <> '취소' AND substr(used_at, 1, 10) BETWEEN '2026-01-01' AND '2026-12-23'", /357일로 나눈 하루 평균/],
  ['분기 평균 영업이익', "SELECT sum(operating_profit_krw) / 3.0 FROM monthly_financials WHERE month BETWEEN '2026-01' AND '2026-09'", /3개 분기로 나눈/],
  ['올해 퇴사자', `SELECT count(*) FROM employees WHERE status = '퇴직' AND resign_date BETWEEN ${YEAR}`, /퇴사한 날 기준/],
];
for (const [q, sql, said] of EXACT) test(`흘려듣지 않는다: ${q}`, async () => {
  const { turn } = await ask(q);
  assert.equal(round(rows(turn)[0][0]), round(raw(sql)[0][0]), `${turn.answer}\n${turn.sql}`);
  assert.match(turn.answer, said);
});

test('뜻이 분명하지 않은 부정과 붙일 곳 없는 제외는 답하지 않는다', async () => {
  for (const q of ['검수 안 한 입고', '수주 안 된 고객', '반품 안 된 매출', '매출 아닌 것', '지난달 빼고 매출', '부가세 포함 매출', '심야 또는 주말 카드 사용', '승인 안 했어요 발주', '거래처 순위', '전자 매출 비교', '제일 큰 창고의 재고 품목별 금액', '주말 하루 평균 카드 사용액', '하루 평균 영업이익', '월별 월평균 매출', '전자랑 접대비 빼고 카드 사용액', '접대비랑 전자 빼고 카드 사용액', '2월 30일 매출', '작년 12월 20일부터 1월 3일까지 매출']) {
    const { turn } = await ask(q);
    assert.equal(turn.data, null, `${q}: ${turn.answer}`);
    assert.doesNotMatch(turn.answer, /'심야'과|답할 수 있는 말/, turn.answer);
  }
});

test('함께 물은 값은 모두 보이고, 영업이익 옆의 매출은 같은 월별 재무에서 온다', async () => {
  const fin = raw("SELECT month, sum(revenue_krw), sum(operating_profit_krw) FROM monthly_financials WHERE month >= '2026-01' GROUP BY month ORDER BY month");
  for (const q of ['올해 월별 매출이랑 영업이익 추이', '올해 매출이랑 영업이익 추이']) {
    const { turn } = await ask(q);
    assert.deepEqual(column(turn, '매출(손익 기준)'), fin.map((r) => round(r[1])), q);
    assert.deepEqual(column(turn, '영업이익'), fin.map((r) => round(r[2])), q);
  }
  const { turn: by } = await ask('지난달 법인별 매출과 영업이익');
  assert.equal(column(by, '매출(손익 기준)').reduce((n: number, v) => n + Number(v), 0), raw("SELECT sum(revenue_krw) FROM monthly_financials WHERE month = '2026-11'")[0][0]);
  assert.equal(column((await ask('법인별 매출 영업이익 순이익')).turn, '순이익').length, 12);
  const { turn: three } = await ask('지난달 매출, 매입, 영업이익');
  assert.deepEqual([column(three, '매입액')[0], column(three, '영업이익')[0]], [raw("SELECT sum(amount_krw) FROM ap_invoices WHERE posting_date LIKE '2026-11%'")[0][0], raw("SELECT sum(operating_profit_krw) FROM monthly_financials WHERE month = '2026-11'")[0][0]]);
  const { turn: card } = await ask('이번 달 카드 사용액이랑 접대비');
  const want = raw("SELECT sum(CASE WHEN purpose = '접대비' THEN amount_krw END), sum(amount_krw) FROM card_transactions WHERE approval_status <> '취소' AND used_at >= '2026-12-01'")[0];
  assert.deepEqual(rows(card)[0].slice(0, 2), want);
});

test('무엇끼리 견줄지 말하지 않으면 법인끼리 견준다', async () => {
  const { turn } = await ask('해외법인 매출 비교');
  assert.deepEqual(column(turn, '매출'), raw(`SELECT sum(r.amount_krw) s FROM ar_invoices r JOIN entities e USING (entity_code) WHERE e.entity_type = 'OVERSEAS' AND revenue_date BETWEEN ${YEAR} GROUP BY r.entity_code ORDER BY s DESC`).map((r) => r[0]));
  for (const q of ['해외법인 알림건수 비교', '법인간 카드 사용액 비교', '법인끼리 매출 비교']) assert.ok(column((await ask(q)).turn, '법인').length >= 4, q);
});

test('묶을 기준 없이 큰 것을 물으면 한 건씩 큰 것부터 보여 준다', async () => {
  const big = raw(`SELECT amount_krw FROM risk_alerts WHERE event_date BETWEEN ${YEAR} AND ref_type <> 'kri' ORDER BY amount_krw DESC LIMIT 10`).map((r) => r[0]);
  assert.deepEqual(column((await ask('금액 큰 이상거래 10개')).turn, 'amount_krw'), big);
  const receipts = column((await ask('영수증 안붙인 카드 금액 큰순')).turn, 'amount_krw') as number[];
  assert.ok(receipts.length > 100 && receipts.every((v, i) => !i || v <= receipts[i - 1]));
  const { turn: paid } = await ask('돈 많이 나간 거래처가 어디더라');
  assert.equal(column(paid, '지급액')[0], raw(`SELECT sum(amount_krw) s FROM payments WHERE substr(paid_at, 1, 10) BETWEEN ${YEAR} GROUP BY entity_code, vendor_id ORDER BY s DESC LIMIT 1`)[0][0]);
  assert.equal(column((await ask('클레임 많은 제품 순위')).turn, '클레임 건수')[0], raw(`SELECT count(*) n FROM quality_claims WHERE claim_date BETWEEN ${YEAR} GROUP BY entity_code, item_code ORDER BY n DESC LIMIT 1`)[0][0]);
  const ten = column(await chain('건설 수의계약 발주', '금액 큰 순으로 10건'), 'amount_krw');
  assert.deepEqual(ten, raw(`SELECT amount_krw FROM purchase_orders WHERE entity_code = 'KR30' AND contract_method = '수의계약' AND status <> '취소' AND po_date BETWEEN ${YEAR} ORDER BY amount_krw DESC LIMIT 10`).map((r) => r[0]));
});

test('누가 했는지 물으면 그 사람으로 답한다', async () => {
  const t = await chain('건설 수의계약 발주', '누가 승인했어?');
  assert.deepEqual(column(t, '발주액'), raw(`SELECT sum(amount_krw) s FROM purchase_orders WHERE entity_code = 'KR30' AND contract_method = '수의계약' AND status <> '취소' AND po_date BETWEEN ${YEAR} GROUP BY approver_id ORDER BY s DESC`).map((r) => r[0]));
  assert.ok(column(t, '승인자').every((v) => v));
  assert.deepEqual(column((await ask('고객정보 시스템 대량 다운로드 누가 했어')).turn, '직원'), ['전혜담']);
});

test('이어 묻기는 앞에서 본 기간과 자료를 잇는다', async () => {
  const month = (m: string): unknown => raw(`SELECT sum(amount_krw) FROM ar_invoices WHERE revenue_date LIKE '${m}%'`)[0][0];
  for (const q of ['그 전달은?', '그 전 달은?', '그 앞 달은?', '그 전은?']) assert.equal(rows(await chain('그룹 매출 지난달', q))[0][0], month('2026-10'), q);
  assert.equal(rows(await chain('그룹 매출 지난달', '그 전달은?', '그 전달은?'))[0][0], month('2026-09'));
  // 단위가 다르거나 앞 기간이 없으면 짐작하지 않는다
  assert.equal((await chain('그룹 매출 지난달', '그 전 분기는?')).data, null);
  assert.equal((await chain('그룹 매출', '그 전달은?')).data, null);
  const p2p = "SELECT count(*) FROM risk_alerts WHERE process = 'P2P' AND event_date BETWEEN '2026-12-01' AND '2026-12-24'";
  assert.equal(rows(await chain('이번 달 알림 업무별', '그중 구매만'))[0][0], raw(p2p)[0][0]);
  assert.equal(rows(await chain('이번 달 알림 업무별', '그중 구매만', '위험 등급만'))[0][0], raw(`${p2p} AND severity = 4`)[0][0]);
  assert.match((await chain('이번 달 매출', '이번 달 매출')).answer, /앞 질문과 같은 답입니다|이번 달/);
});

const MEANT = /^(어디|누구|누군|누가|언제|내역|목록|리스트|명단|건들|자세히|건$|건수|개수|횟수|몇|추이|추세|흐름|변화|동향|순|랭킹|최근|최신|요즘|제일|가장|자주|비중|결제|올라|회사|그룹|월별|날짜)/;
// ───── 답을 바꾸는 말을 붙였는데 SQL이 그대로면 흘려들은 것이다 ─────
const COMMON = ['이번 달 매출', '지난달 매입액', '올해 카드 사용액', '법인별 매출', '거래처별 지급액', '미수금 합계', '알림 건수', '수기 전표 건수', '부서별 카드 사용액', '접대비 합계', '재고 금액', '직원 수', '발주 건수', '월별 매출 추이'];
const TWISTS: ((q: string) => string)[] = [
  (q) => `전자 빼고 ${q}`, (q) => `리테일 말고 ${q}`, (q) => `접대비 제외한 ${q}`, (q) => `주말 아닌 ${q}`, (q) => `새벽 ${q}`, (q) => `하루 평균 ${q}`, (q) => `월평균 ${q}`, (q) => `안 된 ${q}`, (q) => `못 한 ${q}`, (q) => `${q} 아닌 것`, (q) => `${q} 빼고`, (q) => `${q} 안 한 것`, (q) => `${q} 외`, (q) => `${q} 매일`, (q) => `${q} 또는 원자재`, (q) => `부가세 포함 ${q}`, (q) => `${q} 비교`,
  (q) => `확인할 ${q}`, (q) => `기준에 걸린 ${q}`, (q) => `해외 ${q}`, (q) => `개인 ${q}`, (q) => `취소된 ${q}`,
];
test('답을 바꾸는 말을 붙이면 SQL이 바뀌거나 거절한다', async () => {
  const asked = (await app.call('risk', 'GET', '/api/ask/suggestions')).json as { items: string[] }[];
  const ready = asked.flatMap((g) => g.items);
  const all = [...new Set([...COMMON, ...ready])].filter(Boolean);
  assert.ok(all.length >= 30, `${all.length}개`);
  const missed: string[] = [];
  let heard = 0;
  for (const q of all) {
    const { turn } = await ask(q);
    assert.ok(turn.data, `${q}: ${turn.answer}`);
    for (const twist of TWISTS) {
      const { turn: t } = await ask(twist(q));
      if (/^새벽 심야|^(?:확인할|기준에 걸린) .*열려 있는/.test(twist(q))) continue; // 두 말은 겹치는 때라 넓은 쪽 하나로 보고, 열려 있는 알림이 곧 확인할 알림이다
      // '법인별 매출 비교'처럼 이미 나누어 본 것은 그 표가 견준 것이다
      const told = /비교$/.test(twist(q)) && /GROUP BY|LIMIT/.test(turn.sql ?? '');
      if (t.data && t.sql === turn.sql && !told && !/함께 (보지|나누지) 못했습니다/.test(t.answer)) missed.push(twist(q)); else heard += 1;
    }
  }
  assert.deepEqual(missed, [], `${heard}개는 알아들었습니다`);
});

test('그냥 넘기는 말은 붙여도 답이 그대로다', async () => {
  const base = (await ask('지난달 전자 매입액')).turn.sql;
  const words = FILL.split('|').map((w) => w.trim()).filter(Boolean);
  assert.ok(words.every((w) => !/^(안|못|않.*|아니.*|아닌|빼.*|뺀|제외.*|말고|외|비교.*|대비.*|하루|매일|매)$/.test(w)));
  const changed: string[] = [];
  for (const w of words) { const { turn } = await ask(`지난달 전자 매입액 ${w}`); if (turn.data && turn.sql !== base) changed.push(w); }
  // 넘기기 전에 먼저 뜻으로 읽는 말(보여 줄 모양, 순서, 무엇을 묻는지)은 답을 바꾸어도 된다
  assert.deepEqual(changed.filter((w) => !MEANT.test(w)), []);
});

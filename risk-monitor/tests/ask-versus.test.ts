// 둘을 견주는 질문: 'A와 B 중 어느 쪽', 'A보다 큰 B', '매입이 매출보다', '평균보다', '3월과 5월'
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { engineEnv } from '../src/core/services/ask.ts';
import { allowedCodes, entityTree } from '../src/core/scope.ts';
import { parse } from '../src/core/ask/parse.ts';
import { compile } from '../src/core/ask/compile.ts';
import { renderQuestion } from '../src/core/ask/answer.ts';
import { won } from '../src/core/format.ts';
import type { AskTurn } from '../src/core/api/contract.ts';
import type { User } from '../src/core/types.ts';

const app = await demoApp();
after(() => app.close());

async function ask(question: string, threadId: string | null = null, user = 'admin', scope?: string): Promise<{ turn: AskTurn; id: string }> {
  const r = await app.lines(user, 'POST', '/api/ask', { question, threadId, scope });
  assert.equal(r.status, 200, question);
  const e = r.events.at(-1);
  assert.equal(e.t, 'done', `${question}: ${JSON.stringify(e)}`);
  return { turn: e.turn, id: e.threadId };
}
/** 이어서 묻고 마지막 답을 준다 */
async function chain(...questions: string[]): Promise<AskTurn> {
  let last = await ask(questions[0]);
  for (const q of questions.slice(1)) last = await ask(q, last.id);
  return last.turn;
}
const sql = (text: string): unknown[][] => app.mart.raw(text, {}, 5000).rows;
const one = (text: string): number => Number(sql(text)[0][0] ?? 0);
const rowsOf = (t: AskTurn, ...names: string[]): unknown[][] => {
  assert.ok(t.data, `${t.question}: ${t.answer}`);
  const at = names.map((n) => { const i = t.data!.result.columns.indexOf(n); assert.ok(i >= 0, `${t.question}: ${n} 열이 없습니다(${t.data!.result.columns.join(', ')})`); return i; });
  return t.data.result.rows.map((r) => at.map((i) => r[i]));
};
const sorted = (rows: unknown[][]): string[] => rows.map(String).sort();

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const CARD = `approval_status <> '취소' AND amount_krw > 0 AND date(used_at) ${Y}`;
const sales = (code: string, when = Y): number => one(`SELECT sum(amount_krw) FROM ar_invoices WHERE entity_code = '${code}' AND revenue_date ${when}`);
const group = (when: string, table = 'ar_invoices', day = 'revenue_date'): number => one(`SELECT sum(amount_krw) FROM ${table} WHERE ${day} ${when}`);
const month = (m: string): string => `LIKE '${m}-%'`;

// ───── 법인 둘 ─────
test('법인 둘을 견주면 고객이 아니라 두 법인을 나란히 놓고 어느 쪽이 얼마나 큰지 말한다', async () => {
  const [a, b] = [sales('KR10'), sales('KR20')];
  assert.ok(a > b);
  for (const q of ['전자와 케미칼 중 매출이 더 큰 곳', '전자와 케미칼 중 어디가 매출이 커?', '전자랑 케미칼 매출 비교', '전자와 케미칼 매출 차이', '케미칼 매출이 전자보다 높아?', '어느 쪽이 더 커? 전자 매출 케미칼 매출']) {
    const { turn } = await ask(q);
    assert.deepEqual(rowsOf(turn, '법인', '매출'), [['전자', a], ['케미칼', b]], q);
    assert.ok(turn.answer.includes(`전자가 ${won(a)}, 케미칼이 ${won(b)}`) && turn.answer.includes(`전자가 ${won(a - b)} 더 많습니다`), `${q}: ${turn.answer}`);
  }
});
test('셋 이상이거나 해외 법인을 통틀어 물어도 법인끼리 견준다', async () => {
  const top = (where: string): unknown[] => sql(`SELECT e.short_name, sum(r.amount_krw) n FROM ar_invoices r JOIN entities e USING (entity_code) WHERE r.revenue_date ${Y} AND ${where} GROUP BY 1 ORDER BY n DESC`)[0];
  assert.deepEqual(rowsOf((await ask('전자, 케미칼, 건설 중 매출이 가장 큰 곳')).turn, '법인', '매출')[0], top("e.entity_code IN ('KR10', 'KR20', 'KR30')"));
  assert.deepEqual(rowsOf((await ask('해외 법인 중 매출이 가장 큰 곳')).turn, '법인', '매출')[0], top("e.entity_type = 'OVERSEAS'"));
});
test('두 법인 가운데서 사람을 물으면 사람을 견준다', async () => {
  const { turn } = await ask('전자와 케미칼 중 카드 많이 쓴 직원');
  const best = sql(`SELECT u.emp_name, sum(t.amount_krw) n FROM card_transactions t JOIN employees u ON u.entity_code = t.entity_code AND u.emp_id = t.emp_id WHERE t.entity_code IN ('KR10', 'KR20') AND ${CARD.replace(/(?=approval|amount|used)/g, 't.')} GROUP BY t.entity_code, t.emp_id ORDER BY n DESC LIMIT 1`)[0];
  assert.deepEqual(rowsOf(turn, '직원', '카드 사용액')[0], best);
});
test('사고와 알림처럼 건수를 재는 것도 어느 쪽이 많은지 답한다', async () => {
  const n = (c: string): number => one(`SELECT count(*) FROM safety_incidents WHERE entity_code = '${c}' AND occurred_at ${Y}`);
  const { turn } = await ask('베트남이 쑤저우보다 안전사고 많아?');
  assert.deepEqual(sorted(rowsOf(turn, '법인', '사고 건수')), sorted([['전자 베트남', n('VN11')], ['전자 쑤저우', n('CN12')]]));
  assert.match(turn.answer, n('VN11') === n('CN12') ? /같습니다/ : new RegExp(`${Math.abs(n('VN11') - n('CN12'))}건 더 많습니다`));
});
test('때마다 두 법인을 견주면 한 줄에 나란히 놓는다', async () => {
  const text = `SELECT substr(revenue_date, 1, 7) m, sum(CASE WHEN entity_code = 'KR10' THEN amount_krw ELSE 0 END) a, sum(CASE WHEN entity_code = 'KR20' THEN amount_krw ELSE 0 END) b FROM ar_invoices WHERE revenue_date ${Y} GROUP BY 1`;
  assert.deepEqual(sorted(rowsOf((await ask('월별 전자와 케미칼 매출 차이')).turn, '월', '전자 매출', '케미칼 매출')), sorted(sql(text)));
  assert.deepEqual(sorted(rowsOf((await ask('전자가 케미칼보다 매출이 큰 달')).turn, '월')), sorted(sql(`SELECT m FROM (${text}) WHERE a > b`)));
});

// ───── 하나를 기준으로 ─────
test('한 법인보다 큰 법인을 물으면 기준이 된 법인의 값을 밝히고 그보다 큰 곳만 고른다', async () => {
  const all = sql(`SELECT e.short_name, sum(r.amount_krw) n FROM ar_invoices r JOIN entities e USING (entity_code) WHERE r.revenue_date ${Y} GROUP BY 1`) as [string, number][];
  const kr20 = sales('KR20');
  for (const q of ['케미칼보다 매출이 큰 법인', '케미칼 매출보다 매출이 큰 법인']) {
    const { turn } = await ask(q);
    assert.deepEqual(sorted(rowsOf(turn, '법인', '매출')), sorted(all.filter(([, n]) => n >= kr20)), q);
    assert.ok(turn.answer.includes(`매출이 케미칼(${won(kr20)})보다 큰 법인은`), turn.answer);
  }
  const { turn: less } = await ask('케미칼보다 매출이 작은 법인');
  assert.deepEqual(sorted(rowsOf(less, '법인', '매출')), sorted(all.filter(([, n]) => n <= kr20)));
  assert.match(less.answer, /가장 적습니다/);
  // 가장 큰 곳보다 큰 곳은 없다. 기준이 된 곳 하나만 보이고 그 법인만 답으로 내지 않는다
  const { turn: none } = await ask('전자보다 매출이 큰 법인');
  assert.match(none.answer, /매출이 전자\([^)]+\)보다 큰 법인은 없습니다\./);
});
test('한 사람보다 많이 쓴 사람을 고른다', async () => {
  const people = `SELECT t.entity_code, t.emp_id, sum(t.amount_krw) n FROM card_transactions t WHERE ${CARD} GROUP BY 1, 2`;
  const him = one(`SELECT n FROM (${people}) z JOIN employees u USING (entity_code, emp_id) WHERE u.emp_name = '심윤슬' AND u.entity_code = 'KR10'`);
  const { turn } = await ask('심윤슬보다 카드를 많이 쓴 직원');
  assert.equal(turn.data!.result.rows.length, one(`SELECT count(*) FROM (${people}) WHERE n >= ${him}`));
  assert.ok(turn.answer.includes(`심윤슬(${won(him)})보다 큰 직원은`), turn.answer);
});
test('한 달보다 매출이 큰 달을 고른다', async () => {
  const by = `SELECT substr(revenue_date, 1, 7) m, sum(amount_krw) n FROM ar_invoices WHERE revenue_date ${Y} GROUP BY 1`;
  const { turn } = await ask('3월보다 매출이 많은 달');
  assert.deepEqual(sorted(rowsOf(turn, '월', '매출')), sorted(sql(`SELECT m, n FROM (${by}) WHERE n >= (SELECT n FROM (${by}) WHERE m = '2026-03')`)));
});
test('평균보다 큰 곳은 묶음마다의 값을 평균 낸 것과 견준다', async () => {
  const dept = `SELECT u.entity_code, u.dept_code, sum(t.amount_krw) n FROM card_transactions t JOIN employees u ON u.entity_code = t.entity_code AND u.emp_id = t.emp_id WHERE t.${CARD.replace(/ AND (?=amount|date)/g, ' AND ').replace('amount_krw', 't.amount_krw').replace('used_at', 't.used_at')} GROUP BY 1, 2`;
  const avg = one(`SELECT avg(n) FROM (${dept})`);
  const { turn } = await ask('평균보다 카드를 많이 쓴 부서');
  assert.equal(turn.data!.result.rows.length, one(`SELECT count(*) FROM (${dept}) WHERE n > ${avg}`));
  assert.ok(turn.answer.includes(`부서 평균(${won(avg)})보다 큰 부서는`), turn.answer);
  assert.match(turn.answer, /평균은 카드 사용액이 있는 부서마다 값을 구한 뒤 더해서 부서 수로 나눈 것입니다/);
  assert.equal((await ask('평균 매출보다 매출이 큰 법인')).turn.data!.result.rows.length, one(`SELECT count(*) FROM (SELECT sum(amount_krw) n, avg(sum(amount_krw)) OVER () a FROM ar_invoices WHERE revenue_date ${Y} GROUP BY entity_code) WHERE n > a`));
});

// ───── 두 값 ─────
test('매입이 매출보다 큰 법인처럼 두 값을 줄마다 견준다', async () => {
  const pay = (day: string, table: string, more = ''): string => `SELECT entity_code, vendor_id, sum(amount_krw) n FROM ${table} WHERE date(${day}) ${Y}${more} GROUP BY 1, 2`;
  const both = `SELECT p.entity_code, p.vendor_id, p.n a, coalesce(o.n, 0) b FROM (${pay('paid_at', 'payments')}) p LEFT JOIN (${pay('po_date', 'purchase_orders', " AND status <> '취소'")}) o USING (entity_code, vendor_id) WHERE p.n > coalesce(o.n, 0)`;
  const { turn } = await ask('지급액이 발주액보다 많은 거래처');
  assert.equal(turn.data!.result.rows.length, Math.min(100, one(`SELECT count(*) FROM (${both})`)));
  const best = sql(`SELECT v.vendor_name, a, b, a - b FROM (${both}) z JOIN vendors v USING (entity_code, vendor_id) ORDER BY a - b DESC LIMIT 1`)[0];
  assert.deepEqual(rowsOf(turn, '거래처', '지급액', '발주액', '차이')[0], best);
  assert.match((await ask('매입이 매출보다 큰 법인')).turn.answer, /매입액이 매출보다 큰 법인은 없습니다/);
  assert.match((await ask('매입이 매출보다 큰 달')).turn.answer, /매입액이 매출보다 큰 달은 없습니다/);
});
test('매출과 매입의 차이를 낸다', async () => {
  const [a, b] = [group(Y), group(Y, 'ap_invoices', 'posting_date')];
  for (const [q, names, row] of [['매출과 매입 차이', ['매출', '매입액', '차이'], [a, b, a - b]], ['매입이 매출보다 커?', ['매입액', '매출', '차이'], [b, a, b - a]]] as [string, string[], number[]][]) {
    const { turn } = await ask(q);
    assert.deepEqual(rowsOf(turn, ...names), [row], q);
    assert.ok(turn.answer.includes(`매출이 ${won(a - b)} 더 많습니다`), `${q}: ${turn.answer}`);
  }
});

// ───── 같은 종류의 두 가지 ─────
test('연차와 병가, 수의계약과 경쟁입찰, 주말과 평일을 견준다', async () => {
  const leave = `SELECT entity_code, emp_id, sum(leave_type = '병가') a, sum(leave_type = '연차') b FROM leaves WHERE start_date ${Y} GROUP BY 1, 2`;
  const { turn: sick } = await ask('연차보다 병가가 많은 직원');
  assert.equal(sick.data!.result.rows.length, one(`SELECT count(*) FROM (${leave}) WHERE a > b`));
  assert.match(sick.answer, /병가 휴가 건수가 연차 휴가 건수보다 많은 직원은 모두/);
  const week = `SELECT t.entity_code, t.emp_id, sum(CASE WHEN strftime('%w', t.used_at) IN ('0', '6') THEN t.amount_krw ELSE 0 END) a, sum(CASE WHEN strftime('%w', t.used_at) NOT IN ('0', '6') THEN t.amount_krw ELSE 0 END) b FROM card_transactions t WHERE ${CARD} GROUP BY 1, 2`;
  assert.equal((await ask('주말 카드 사용액이 평일보다 많은 직원')).turn.data!.result.rows.length, one(`SELECT count(*) FROM (${week}) WHERE a > b`));
  const way = sql(`SELECT contract_method, count(*), sum(amount_krw) FROM purchase_orders WHERE status <> '취소' AND po_date ${Y} AND contract_method IN ('수의계약', '경쟁입찰') GROUP BY 1`);
  assert.deepEqual(sorted(rowsOf((await ask('수의계약이 경쟁입찰보다 많아?')).turn, '계약 방식', '발주 건수', '발주액')), sorted(way));
  const src = sql(`SELECT source, count(*) FROM journal_entries WHERE posting_date ${Y} AND source IN ('수기', '자동') GROUP BY 1`);
  assert.deepEqual(sorted(rowsOf((await ask('수기 전표와 자동 전표 중 뭐가 더 많아?')).turn, '구분', '전표 건수')), sorted(src));
  assert.match((await ask('수기 전표가 자동 전표보다 많은 법인')).turn.answer, /수기 전표 건수가 자동 전표 건수보다 많은 법인은/);
});
test('여러 법인에 있는 부서 이름은 이름끼리 더해 견준다', async () => {
  const dept = (n: string): number => one(`SELECT sum(t.amount_krw) FROM card_transactions t JOIN employees u ON u.entity_code = t.entity_code AND u.emp_id = t.emp_id JOIN departments d ON d.entity_code = u.entity_code AND d.dept_code = u.dept_code WHERE t.approval_status <> '취소' AND t.amount_krw > 0 AND date(t.used_at) ${Y} AND d.dept_name = '${n}'`);
  for (const q of ['영업팀이 구매팀보다 카드를 많이 썼어?', '영업팀과 구매팀 중 어디가 카드를 많이 써?']) {
    const { turn } = await ask(q);
    assert.deepEqual(rowsOf(turn, '영업팀 카드 사용액', '구매팀 카드 사용액'), [[dept('영업팀'), dept('구매팀')]], q);
    assert.match(turn.answer, /같은 이름의 부서가 여러 법인에 있어 모두 더해 견주었습니다/);
  }
});

// ───── 두 기간 ─────
test('떨어진 두 달은 그 둘만 견준다', async () => {
  const [mar, may] = [group(month('2026-03')), group(month('2026-05'))];
  for (const q of ['3월과 5월 매출 비교', '3월 매출이 5월보다 커?', '3월과 5월 매출 차이']) {
    const { turn } = await ask(q);
    assert.deepEqual(rowsOf(turn, '2026년 5월', '2026년 3월', '증감'), [[may, mar, may - mar]], q);
    assert.match(turn.answer, /비교한 기간은 2026년 5월과 2026년 3월입니다/);
  }
  // 달마다 보라고 하면 사이의 달도 함께 본다
  const { turn } = await ask('3월과 5월 월별 매출');
  assert.equal(turn.data!.result.rows.length, 3);
  assert.match(turn.answer, /두 기간 사이도 함께 보았습니다/);
  // 아직 끝나지 않은 달과 견주면 앞의 달도 같은 날수만 본다
  const { turn: now } = await ask('10월과 12월 매출 비교');
  assert.deepEqual(rowsOf(now, '증감')[0][0], group("BETWEEN '2026-12-01' AND '2026-12-24'") - group("BETWEEN '2026-10-01' AND '2026-10-24'"));
});
test('작년 이맘때보다는 이번 달을 작년 같은 때와 견준다', async () => {
  const { turn } = await ask('작년 이맘때보다 매출이 늘었어?');
  assert.deepEqual(rowsOf(turn, '증감')[0][0], group("BETWEEN '2026-12-01' AND '2026-12-24'") - group("BETWEEN '2025-12-01' AND '2025-12-24'"));
});
test('줄어든 곳을 물으면 몇 곳이 줄었는지부터 말하고 늘어난 곳은 말하지 않는다', async () => {
  const { turn } = await ask('전월보다 매출이 줄어든 법인');
  const down = one(`SELECT count(*) FROM (SELECT entity_code, sum(CASE WHEN revenue_date >= '2026-12-01' THEN amount_krw ELSE -amount_krw END) d FROM ar_invoices WHERE revenue_date BETWEEN '2026-12-01' AND '2026-12-24' OR revenue_date BETWEEN '2026-11-01' AND '2026-11-24' GROUP BY 1) WHERE d < 0`);
  assert.match(turn.answer, new RegExp(`줄어든 곳은 \\d+곳 가운데 ${down}곳입니다`));
  assert.doesNotMatch(turn.answer, /늘어난/);
});

// ───── 이어 묻기 ─────
test('견준 것을 이어 물어도 견주는 뜻이 남는다', async () => {
  assert.match((await chain('전자보다 매출이 큰 법인', '케미칼보다는?')).answer, /매출이 케미칼\([^)]+\)보다 큰 법인은/);
  assert.match((await chain('전자보다 매출이 큰 법인', '작은 법인은?')).answer, /매출이 전자\([^)]+\)보다 작은 법인은/);
  assert.match((await chain('연차보다 병가가 많은 직원', '전자만')).answer, /^전자에서 병가 휴가 건수가 연차 휴가 건수보다 많은 직원은/);
  assert.match((await chain('매출과 매입 차이', '법인별로')).answer, /매출과 매입액의 차이를 법인별로/);
  assert.match((await chain('수의계약이 경쟁입찰보다 많은 법인', '금액으로 보면?')).answer, /수의계약 발주액이 경쟁입찰 발주액보다 큰 법인은/);
  const { answer } = await chain('3월과 5월 매출 비교', '전자만', '월별로');
  assert.match(answer, /2026년 3월부터 2026년 5월까지/);
  // 견준 기준을 더 쓸 수 없으면 뺐다고 알린다
  assert.match((await chain('전자 베트남보다 안전사고가 많은 법인', '월별로')).answer, /앞 질문에서 견준 기준은 빼고 보았습니다/);
});

// ───── 거절 ─────
test('무엇과 견줄지 알 수 없으면 답하지 않는다', async () => {
  for (const [q, why] of [
    ['전자보다 매출이 큰 거래처', /'전자'는 법인이라 거래처별 값과 견줄 수 없습니다/],
    ['부서별 평균 카드 사용액보다 많이 쓴 직원', /무엇의 평균과 견줄지/],
    ['평균보다 매출이 큰 달', /때마다의 값을 평균과 견주는 일은 아직/],
    ['매출이 건수보다 큰 법인', /./],
    ['매출 차이', /무엇과 무엇의 차이인지/],
    ['타래온보다 매입이 많은 거래처', /./],
    ['전자보다 케미칼보다 매출이 큰 법인', /'보다'가 여러 번/],
    ['영업이익률이 매출보다 큰 법인', /단위가 달라 견줄 수 없습니다/],
  ] as [string, RegExp][]) {
    const { turn } = await ask(q);
    assert.equal(turn.data ?? null, null, `${q}: ${turn.answer}`);
    assert.match(turn.answer, why, q);
  }
});
test('볼 수 없는 법인과는 견주지 않는다', async () => {
  const { turn } = await ask('케미칼보다 매출이 큰 법인', null, 'kr10');
  assert.equal(turn.data ?? null, null);
  assert.doesNotMatch(turn.answer, /억/);
});

// ───── 다시 쓴 질문 ─────
test('견주는 질문을 다시 쓴 것도 같은 SQL이 된다', () => {
  const tree = entityTree(app.mart);
  const user = app.sys.get<User & Record<string, never>>("SELECT * FROM users WHERE role = 'admin' LIMIT 1", {}) as User;
  const env = engineEnv({ mart: app.mart, sys: app.sys, today: '2026-12-24' }, tree, user, allowedCodes(tree, user), 'ALL', () => Promise.reject(new Error('쓰지 않음')));
  const names = new Map(tree.map((e) => [e.entity_code, e.short_name]));
  const plan = (q: string) => { const r = parse(q, env); assert.equal(r.type, 'plan', q); return (r as Extract<typeof r, { type: 'plan' }>).plan; };
  for (const q of ['전자보다 매출이 큰 법인', '전자보다 위험한 법인', '매입이 매출보다 큰 달', '지급액이 발주액보다 많은 거래처', '연차보다 병가가 많은 직원', '수기 전표가 자동 전표보다 많은 법인', '평균보다 카드를 많이 쓴 부서', '3월과 5월 매출 비교', '3월과 5월 법인별 매출 비교', '작년 이맘때보다 매출이 늘었어?', '주말 카드 사용액이 평일보다 많은 직원', '전자가 케미칼보다 매출이 큰 달', '월별 전자와 케미칼 매출 차이', '매출과 매입 차이', '법인별 매출과 매입액의 차이', '영업팀과 구매팀 중 어디가 카드를 많이 써?', '영업팀이 구매팀보다 카드를 많이 쓴 법인', '3월보다 매출이 적은 달', '전자보다 매출이 작은 법인 3곳', '지난달 평균보다 매입액이 큰 법인']) {
    const p = plan(q);
    const again = renderQuestion(p, { names });
    assert.equal(compile(plan(again), env).sql, compile(p, env).sql, `${q} → ${again}`);
  }
});

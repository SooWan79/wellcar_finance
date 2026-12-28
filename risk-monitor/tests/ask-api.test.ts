// 질문하기 API: 순서, 권한, 대화 기록, 직접 쓴 SQL, 데이터 사전, 언어 모델(흉내), 데모 대화
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { demoApp } from './helpers/demo.ts';
import type { AskEvent, AskTurn, CatalogTable } from '../src/core/api/contract.ts';
import { numbersHold } from '../src/core/ask/model.ts';
import { seedAsk } from '../src/core/demo/seed/ask.ts';
import { LlmError } from '../src/core/llm/types.ts';
import type { LlmProvider } from '../src/core/llm/types.ts';
import { won } from '../src/core/format.ts';
import { setSetting } from '../src/core/sys/schema.ts';
import { stopwatch } from './helpers/clock.ts';

const app = await demoApp();
after(() => app.close());
const ask = async (user: string, question: string, more: object = {}): Promise<{ events: AskEvent[]; turn: AskTurn; id: string }> => {
  const r = await app.lines(user, 'POST', '/api/ask', { question, ...more });
  assert.equal(r.status, 200, question);
  const e = r.events.at(-1);
  return { events: r.events, turn: e?.turn, id: e?.threadId };
};
const one = (text: string): unknown => app.mart.raw(text, {}, 1).rows[0][0];

test('상태, SQL, 자료, 글, 끝 순서로 흘려보내고 글을 이으면 답이 된다', async () => {
  const { events, turn } = await ask('admin', '지난달 거래처별 매입 상위 10곳');
  assert.deepEqual([...new Set(events.map((e) => e.t))], ['status', 'sql', 'data', 'text', 'done']);
  assert.equal(events.flatMap((e) => (e.t === 'text' ? [e.delta] : [])).join(''), turn.answer);
  const data = events.find((e) => e.t === 'data');
  assert.ok(data?.t === 'data' && data.data.chart?.type === 'hbar');
  assert.equal(data.data.sql, turn.sql);
  assert.equal(turn.engine, '내장 분석 엔진');
  assert.equal(turn.followups.length, 3);
  // 화면에 보인 SQL을 그대로 다시 돌려도 같은 결과다
  const again = await app.call('admin', 'POST', '/api/sql', { sql: turn.sql });
  assert.deepEqual(again.json.result.rows, turn.data!.result.rows);
});

test('빈 질문, 너무 긴 질문, 로그인하지 않은 사람은 받지 않는다', async () => {
  assert.equal((await app.lines('admin', 'POST', '/api/ask', { question: '   ' })).status, 400);
  assert.equal((await app.lines('admin', 'POST', '/api/ask', {})).status, 400);
  assert.equal((await app.lines('admin', 'POST', '/api/ask', { question: '가'.repeat(501) })).status, 400);
  assert.equal((await app.call(null, 'GET', '/api/ask/threads')).status, 401);
  const t0 = stopwatch();
  const { turn } = await ask('admin', '지난달 매입액 '.repeat(62).trim());
  assert.ok(turn.answer);
  const { turn: junk } = await ask('admin', '가나다라마바사 '.repeat(60).trim());
  assert.equal(junk.data, null);
  assert.ok(t0() < 600);
});

test('볼 수 없는 법인은 모르는 이름과 똑같이 답한다', async () => {
  for (const q of ['전자 지난달 매입액', '베트남 법인 매출', '리테일 유흥주점 결제 내역', 'KR10 지급액']) {
    const { turn } = await ask('kr20', q);
    assert.equal(turn.data, null, q);
    assert.match(turn.answer, /볼 수 있는 자료에서 찾지 못했습니다/);
    assert.doesNotMatch(turn.answer, /권한|누리벨전자/);
  }
  const same = async (q: string): Promise<string> => (await ask('kr20', q)).turn.answer.replace(/'[^']+'[가-힣]+/, 'X');
  assert.equal(await same('베트남 매출'), await same('한라상사 매출'));
  const { turn } = await ask('kr20', '지난달 매입액');
  assert.equal(turn.data!.result.rows[0][0], one("SELECT SUM(amount_krw) FROM ap_invoices WHERE posting_date LIKE '2026-11-%' AND entity_code IN ('KR20', 'DE21')"));
  assert.equal((await app.lines('kr20', 'POST', '/api/ask', { question: '지난달 매입액', scope: 'KR10' })).status, 403);
});

test('고른 범위 밖의 법인은 범위를 바꾸라고 알리고, 일부만 밖이면 뺀 것을 밝힌다', async () => {
  const { turn } = await ask('admin', '건설 지난달 매입액', { scope: 'KR20' });
  assert.equal(turn.data, null);
  assert.match(turn.answer, /건설은 지금 고른 범위에 들어 있지 않습니다/);
  const part = (await ask('admin', '케미칼과 건설의 지난달 매입액 비교', { scope: 'KR20' })).turn;
  assert.match(part.answer, /건설은 지금 고른 범위에 없어 뺐습니다/);
  assert.equal(part.data!.result.rows.length, 1);
  const whole = (await ask('admin', '지난달 매입액', { scope: 'KR10' })).turn;
  assert.match(whole.answer, /^전자와 하위 법인의 매입액은/);
});

test('대화는 본인 것만 보고 지운다', async () => {
  const { id } = await ask('kr20', '지난달 매입액');
  const mine = (await app.call('kr20', 'GET', '/api/ask/threads')).json.map((t: { id: string }) => t.id) as string[];
  assert.ok(mine.includes(id));
  assert.equal(app.sys.get<{ n: number }>("SELECT count(*) AS n FROM ask_threads WHERE user_id = 'kr20'")!.n, mine.length);
  for (const u of ['admin', 'kr30']) {
    const other = await app.call(u, 'GET', `/api/ask/threads/${id}`);
    const none = await app.call(u, 'GET', '/api/ask/threads/ask-none');
    assert.equal(other.status, 404);
    assert.deepEqual(other.json, none.json);
    assert.equal((await app.call(u, 'DELETE', `/api/ask/threads/${id}`)).status, 404);
    assert.equal((await app.lines(u, 'POST', '/api/ask', { question: '건수로', threadId: id })).status, 404);
  }
  assert.equal((await app.call('kr20', 'DELETE', `/api/ask/threads/${id}`)).status, 200);
  assert.equal((await app.call('kr20', 'GET', `/api/ask/threads/${id}`)).status, 404);
  assert.equal(app.sys.get<{ n: number }>('SELECT count(*) AS n FROM ask_messages WHERE thread_id = :id', { id })!.n, 0);
});

test('대화와 답의 번호는 잘라 쓰지 않는다', async () => {
  const { turn, id } = await ask('admin', '지난달 매입액');
  // 여덟 자리로 자르면 답이 몇만 개만 쌓여도 같은 번호가 나와 대화를 저장하지 못한다
  for (const x of [turn.id, id]) assert.match(x, /^\w+-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  const src = join(import.meta.dirname, '../src');
  for (const f of readdirSync(src, { recursive: true, encoding: 'utf8' })) if (/\.tsx?$/.test(f)) assert.doesNotMatch(readFileSync(join(src, f), 'utf8'), /randomUUID\(\)\s*\.(?:slice|substring|substr)/, f);
});

test('권한이 줄면 예전 답의 자료를 보이지 않는다', async () => {
  const { id } = await ask('kr40', '이번 달 법인카드 사용액 상위 10명');
  app.sys.run(`UPDATE users SET scope = '["KR50"]' WHERE id = 'kr40'`);
  const old = (await app.call('kr40', 'GET', `/api/ask/threads/${id}`)).json.turns[0] as AskTurn;
  assert.equal(old.data, null);
  assert.equal(old.sql, null);
  assert.match(old.answer, /볼 수 있는 범위가 바뀌어/);
  app.sys.run(`UPDATE users SET scope = '["KR40"]' WHERE id = 'kr40'`);
});

test('저장한 대화에 해석한 계획이 섞여 나오지 않는다', async () => {
  const { id, turn } = await ask('risk', '올해 월별 지급액 추이');
  const r = await app.call('risk', 'GET', `/api/ask/threads/${id}`);
  assert.deepEqual(r.json.turns, [turn]);
  assert.deepEqual(Object.keys(r.json.thread).sort(), ['id', 'title', 'updated_at']);
});

test('직접 쓴 SQL은 내 법인만 보이고, 오류는 쉬운 말로 알린다', async () => {
  const r = await app.call('kr20', 'POST', '/api/sql', { sql: 'SELECT DISTINCT entity_code FROM payments ORDER BY 1' });
  assert.deepEqual(r.json.result.rows, [['DE21'], ['KR20']]);
  for (const [sql, say] of [['DELETE FROM payments', /SELECT/], ['SELECT foo FROM payments', /foo 열이 없습니다/], ['SELECT * FROM _truth', /./], ['', /적어 주세요/]] as const) {
    const e = await app.call('admin', 'POST', '/api/sql', { sql });
    assert.equal(e.status, 400, sql);
    assert.match(e.json.error.message, say);
  }
  const before = app.sys.get<{ n: number }>('SELECT count(*) AS n FROM ask_threads')!.n;
  await app.call('admin', 'POST', '/api/sql', { sql: 'SELECT 1 AS n' });
  assert.equal(app.sys.get<{ n: number }>('SELECT count(*) AS n FROM ask_threads')!.n, before);
});

test('데이터 사전의 행 수는 볼 수 있는 법인의 것이고 숨긴 표는 없다', async () => {
  const all = (await app.call('admin', 'GET', '/api/catalog')).json as CatalogTable[];
  const mine = (await app.call('kr20', 'GET', '/api/catalog')).json as CatalogTable[];
  const rows = (l: CatalogTable[], n: string): number => l.find((t) => t.name === n)!.rows;
  assert.equal(rows(all, 'ap_invoices'), one('SELECT count(*) FROM ap_invoices'));
  assert.equal(rows(mine, 'ap_invoices'), one("SELECT count(*) FROM ap_invoices WHERE entity_code IN ('KR20', 'DE21')"));
  assert.ok(!all.some((t) => t.name.startsWith('_') || t.name === 'mart_meta'));
  assert.ok(all.every((t) => t.group_label && t.columns.length));
});

test('계좌번호는 권한이 있는 사람에게만 그대로 보인다', async () => {
  const sql = 'SELECT payee_account FROM payments ORDER BY payment_id LIMIT 1';
  const [full, hidden] = [await app.call('risk', 'POST', '/api/sql', { sql }), await app.call('audit', 'POST', '/api/sql', { sql })];
  assert.match(String(hidden.json.result.rows[0][0]), /\*/);
  assert.notEqual(full.json.result.rows[0][0], hidden.json.result.rows[0][0]);
});

test('조회 API는 150ms 안에 답한다', async () => {
  for (const path of ['/api/catalog', '/api/ask/suggestions', '/api/ask/threads']) {
    const t0 = stopwatch();
    await app.call('admin', 'GET', path);
    assert.ok(t0() < 150, path);
  }
});

// ───── 언어 모델 ─────
interface Script { json?: (prompt: string, n: number) => unknown; text?: (prompt: string) => string }
function fake(s: Script): { llm: LlmProvider; prompts: string[]; systems: string[]; texts: string[] } {
  const log = { prompts: [] as string[], systems: [] as string[], texts: [] as string[] };
  const llm = {
    kind: 'claude', label: '시험 모델', pdf: false, images: false, agent: async () => '',
    json: async (r: { prompt: string; system: string }) => { log.prompts.push(r.prompt); log.systems.push(r.system); return s.json!(r.prompt, log.prompts.length); },
    text: async (r: { prompt: string }) => { log.texts.push(r.prompt); return s.text!(r.prompt); },
  } as unknown as LlmProvider;
  return { llm, ...log };
}
const use = (llm: LlmProvider | null): void => { app.ctx.llm = () => llm; };
const draft = (sql: string, more: object = {}): object => ({ answerable: true, sql, reason: '', options: [], followups: [], ...more });
/** 지난달 매입액 상위 다섯 곳. 가상 자료가 바뀌어도 시험이 흔들리지 않게 그때그때 구한다 */
const TOP = app.mart.all<{ name: string; sum: number }>("SELECT v.vendor_name AS name, SUM(i.amount_krw) AS sum FROM ap_invoices i JOIN vendors v USING (entity_code, vendor_id) WHERE i.posting_date LIKE '2026-11-%' GROUP BY v.entity_code, v.vendor_id ORDER BY 2 DESC LIMIT 5");
const GOOD = "SELECT v.vendor_name AS 거래처, SUM(i.amount_krw) AS 매입액 FROM ap_invoices i JOIN vendors v ON v.entity_code = i.entity_code AND v.vendor_id = i.vendor_id WHERE i.posting_date LIKE '2026-11-%' GROUP BY v.entity_code, v.vendor_id ORDER BY 2 DESC LIMIT 5";

test('모델이 쓴 SQL도 가드를 거치고, 결과에 있는 숫자만 쓴 글은 그대로 보인다', async () => {
  const f = fake({ json: () => draft(GOOD, { followups: ['법인별 영업이익률'] }), text: () => `지난달에는 ${TOP[0].name}에서 ${won(TOP[0].sum)}을 매입해 가장 많았습니다. 다섯 곳을 더하면 ${won(TOP.reduce((n, x) => n + x.sum, 0))}입니다.` });
  use(f.llm);
  const { turn, id } = await ask('admin', '지난달 거래처별 매입 상위 5곳');
  assert.equal(turn.engine, '시험 모델');
  assert.match(turn.answer, /다섯 곳을 더하면/);
  assert.equal(turn.followups.length, 3);
  assert.match(f.systems[0], /ap_invoices \(매입 송장\)/);
  assert.match(f.systems[0], /오늘은 2026-12-24입니다/);
  assert.doesNotMatch(f.systems[0], /_truth|ask_threads/);
  // 다음 질문에는 앞 질문과 SQL을 함께 준다
  await ask('admin', '그중 케미칼만', { threadId: id });
  assert.match(f.prompts[1], /앞 질문: 지난달 거래처별 매입 상위 5곳/);
});

test('모델이 틀린 숫자를 말하면 계산한 문장으로 답한다', async () => {
  for (const wrong of [`가장 많은 곳은 ${TOP[0].name}로 99억 원입니다.`, '지난달보다 37.5% 늘었습니다.', '거래처는 모두 812곳입니다.']) {
    const f = fake({ json: () => draft(GOOD), text: () => wrong });
    use(f.llm);
    const { turn } = await ask('admin', '지난달 거래처별 매입 상위 5곳');
    assert.doesNotMatch(turn.answer, /99억|37\.5|812/);
    assert.ok(turn.answer.includes(won(TOP[0].sum)), turn.answer);
  }
});

test('SQL이 막히면 오류를 알려 두 번까지 고치게 하고, 그래도 안 되면 내장 엔진이 답한다', async () => {
  const fixed = fake({ json: (_, n) => draft(n < 3 ? `SELECT 없는열${n} FROM ap_invoices` : GOOD), text: () => '(주)도담솔운수가 가장 많습니다.' });
  use(fixed.llm);
  const ok = await ask('admin', '지난달 거래처별 매입 상위 5곳');
  assert.equal(ok.turn.engine, '시험 모델');
  assert.equal(fixed.prompts.length, 3);
  assert.match(fixed.prompts[2], /없는열2 열이 없습니다/);

  const broken = fake({ json: () => draft('DELETE FROM payments') });
  use(broken.llm);
  const r = await ask('admin', '지난달 거래처별 매입 상위 10곳');
  assert.equal(broken.prompts.length, 3);
  assert.equal(r.turn.engine, '내장 분석 엔진');
  assert.match(r.turn.answer, /표에 나온 10곳의 몫은 [\d.]+%입니다/);
  assert.equal(r.events.filter((e) => e.t === 'sql').length, 1);
  assert.ok(r.events.some((e) => e.t === 'status' && /내장 분석 엔진으로/.test(e.text)));
});

test('연결이 끊기거나 형식이 틀리면 내장 엔진이 잇고, 답하지 못한다는 답도 받는다', async () => {
  for (const json of [() => { throw new LlmError('unavailable', '연결이 끊겼습니다.'); }, () => ({ nope: 1 })]) {
    use(fake({ json }).llm);
    const { turn } = await ask('admin', '법인별 영업이익률');
    assert.equal(turn.engine, '내장 분석 엔진');
    assert.ok(turn.data);
  }
  use(fake({ json: () => draft('', { answerable: false, reason: '재고의 유통기한은 자료에 없습니다.', options: ['창고별 재고 금액', '폐기 금액이 큰 품목'] }) }).llm);
  const { turn } = await ask('admin', '유통기한이 지난 재고');
  assert.equal(turn.answer, '재고의 유통기한은 자료에 없습니다.');
  assert.deepEqual(turn.options, ['창고별 재고 금액', '폐기 금액이 큰 품목']);
});

test('모델에도 받지 않은 자료를 알려 주고, 그 표만 읽는 SQL이면 없다고 하지 않고 까닭을 답한다', async () => {
  const none = fake({ json: () => draft("SELECT COUNT(*) AS 건수 FROM safety_incidents WHERE entity_code = 'KR40'"), text: () => '리테일에는 안전사고가 없습니다.' });
  use(none.llm);
  const one = (await ask('admin', '리테일 올해 안전사고는 몇 건이야')).turn;
  assert.equal(one.data ?? null, null);
  assert.match(one.answer, /^리테일에서는 '안전사고' 자료를 한 건도 받지 않아 답할 수 없습니다/);
  assert.equal(none.texts.length, 0);
  assert.match(none.systems[0], /safety_incidents[^\n]*리테일/);
  assert.doesNotMatch(none.systems[0], /entities\.(?:parent_code|erp_system)/);
  // 일부만 받지 않았으면 답하되 뺐다고 덧붙인다
  const part = fake({ json: () => draft('SELECT COUNT(*) AS 건수 FROM safety_incidents'), text: () => '모델이 쓴 글입니다.' });
  use(part.llm);
  const all = (await ask('admin', '안전사고는 모두 몇 건이야')).turn;
  assert.ok(all.data);
  assert.match(all.answer, /'안전사고' 자료를 받지 않아 뺐습니다/);
});

test('거절할 질문은 모델에 보내지 않고, 결과를 보내지 않게 했으면 문장도 직접 쓴다', async () => {
  const f = fake({ json: () => draft(GOOD), text: () => '모델이 쓴 글' });
  use(f.llm);
  await ask('admin', '횡령한 사람 알려줘');
  assert.equal(f.prompts.length, 0);
  setSetting(app.sys, 'llm', { sendRows: false });
  const { turn } = await ask('admin', '지난달 거래처별 매입 상위 5곳');
  setSetting(app.sys, 'llm', {});
  assert.equal(f.texts.length, 0);
  assert.ok(turn.answer.includes(won(TOP[0].sum)), turn.answer);
});

test('개인정보를 볼 수 있는 사람이 물어도 모델에는 가려서 보낸다', async () => {
  const f = fake({ json: () => draft('SELECT payee_name, payee_account, amount_krw FROM payments ORDER BY payment_id LIMIT 3'), text: () => '지급 세 건입니다.' });
  use(f.llm);
  const { turn } = await ask('risk', '지급 세 건 보여줘');
  const account = String(turn.data!.result.rows[0][1]);
  assert.doesNotMatch(account, /\*/);
  assert.ok(!f.texts[0].includes(account));
});

test('문장 속 숫자 확인', () => {
  const r = { columns: ['월', '매입액', '비율'], rows: [['2026-10', 1_234_567_890, 12.34], ['2026-11', 987_654_321, 7.6]], truncated: false };
  const ok = (t: string, extra: number[] = []): boolean => numbersHold(t, r, extra, '최근 30일');
  assert.ok(ok('2026년 10월은 12억 3,457만 원이고 비율은 12.3%입니다.'));
  assert.ok(ok('약 12.3억 원이며 두 달 모두 30일 기준입니다.'));
  assert.ok(ok('1,234,567,890원입니다.'));
  assert.ok(ok('모두 22억 2,222만 원입니다.', [2_222_222_211]));
  assert.ok(!ok('모두 22억 2,222만 원입니다.'));
  assert.ok(!ok('비율은 45.6%입니다.'));
  assert.ok(!ok('314건입니다.'));
});

test('데모 대화는 해석기와 가드를 실제로 거친 결과다', async () => {
  for (const u of ['risk', 'admin', 'kr10']) {
    const id = app.sys.get<{ id: string }>("SELECT id FROM ask_threads WHERE user_id = :u AND created_at < '2026-12-24 10:00:00' ORDER BY created_at LIMIT 1", { u })!.id;
    const turns = (await app.call(u, 'GET', `/api/ask/threads/${id}`)).json.turns as AskTurn[];
    assert.ok(turns.length >= 2);
    for (const t of turns) {
      assert.ok(t.data!.result.rows.length, t.question);
      const again = await app.call(u, 'POST', '/api/sql', { sql: t.sql });
      assert.deepEqual(again.json.result.rows.slice(0, t.data!.result.rows.length), t.data!.result.rows, t.question);
    }
  }
  let n = 0;
  const t0 = stopwatch();
  await seedAsk({ mart: app.mart, sys: app.sys, today: '2026-12-24', now: app.ctx.now, newId: (p) => { n += 1; return `${p}-t${n}`; }, seal: (s) => s });
  assert.ok(t0() < 3000);
});

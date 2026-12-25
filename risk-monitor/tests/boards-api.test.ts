// 내 대시보드: 준비된 위젯이 모두 도는지, 볼 때마다 보는 사람의 범위로 도는지, 남의 것을 바꾸지 못하는지 본다.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { AgentEvent, AlertList, Board, Dashboard, SqlResult, Widget } from '../src/core/api/contract.ts';
import type { LlmProvider } from '../src/core/llm/types.ts';
import { LlmError } from '../src/core/llm/types.ts';
import { setSetting } from '../src/core/sys/schema.ts';
import { TOPICS, topicsFor } from '../src/core/agent/widgets.ts';
import { fitChart } from '../src/core/agent/chart.ts';
import { dealSql } from '../src/core/detect/deal.ts';
import { scoreLevel } from '../src/core/detect/engine.ts';
import { SCORE_FROM } from '../src/core/types.ts';
import { entityTree } from '../src/core/scope.ts';
import { MAX_WIDGETS, fillToday, tryWidget } from '../src/core/services/boards.ts';
import { demoApp } from './helpers/demo.ts';
import { stopwatch } from './helpers/clock.ts';

type Call = (name: string, input: Record<string, unknown>) => Promise<string>;
let script: (call: Call) => Promise<void> = async () => {};
const never = async (): Promise<never> => { throw new LlmError('invalid', '쓰지 않는다'); };
const llm: LlmProvider = {
  kind: 'sample', label: '시험 모델', pdf: false, images: false, json: never, text: never,
  agent: async (req) => {
    await script(async (name, input) => {
      try { return await req.tools.find((t) => t.name === name)!.run(input, req.signal); } catch (e) { if (e instanceof LlmError) throw e; return `오류: ${(e as Error).message}`; }
    });
    return '';
  },
};
const a = await demoApp();
const smart = await demoApp({ llm });
after(() => { a.close(); smart.close(); });
const CODES = entityTree(a.mart).map((e) => e.entity_code);
type Data = Record<string, SqlResult & { error?: string }>;
const list = async (user: string, app = a): Promise<Board[]> => (await app.call(user, 'GET', '/api/boards')).json as Board[];
const data = async (user: string, id: string, scope = 'ALL'): Promise<{ status: number; json: Data }> => a.call(user, 'GET', `/api/boards/${id}/data?scope=${scope}`);
const make = async (user: string, body: object): Promise<Board> => { const r = await a.call(user, 'POST', '/api/boards', body); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json as Board; };
const count: Omit<Widget, 'id'> = { title: '법인 수', sql: 'SELECT count(*) AS 법인수 FROM entities', chart: { type: 'number', y: ['법인수'], format: 'int' }, size: 's' };
const build = async (app: typeof a, user: string, goal: string, scope = 'ALL'): Promise<{ events: AgentEvent[]; last: AgentEvent; board: Board }> => {
  const events = (await app.lines(user, 'POST', '/api/boards/build', { goal, scope })).events as AgentEvent[];
  const last = events.at(-1)!;
  return { events, last, board: (last as { board: Board }).board };
};

test('준비된 위젯은 모두 돌고, 차트가 자료와 맞고, 제목이 겹치지 않는다', async () => {
  const all = TOPICS.flatMap((t) => t.widgets);
  assert.ok(TOPICS.length >= 8 && all.length >= 40);
  assert.equal(new Set(all.map((x) => x.title)).size, all.length);
  for (const x of all) {
    const d = await tryWidget(a.ctx, x.sql, CODES, false, x.chart);
    assert.ok(d.result.rows.length > 0, x.title);
    assert.ok(d.ms < 150, `${x.title} ${d.ms}ms`);
    const fit = fitChart(x.chart, d);
    assert.ok(!('bad' in fit), `${x.title}: ${'bad' in fit ? fit.bad : ''}`);
    for (const y of x.chart.y ?? []) assert.equal(d.columns.find((c) => c.name === y)!.format, x.chart.format, `${x.title}의 ${y}`);
    if (x.chart.type === 'number') assert.equal(d.result.rows.length, 1, x.title);
    if (x.chart.type === 'bar' || x.chart.type === 'hbar') assert.ok(d.result.rows.length <= 15, x.title);
    if (x.chart.type === 'line' && x.chart.series) assert.ok(new Set(d.result.rows.map((r) => r[d.result.columns.indexOf(x.chart.series!)])).size <= 6, x.title);
  }
  for (const type of ['number', 'bar', 'hbar', 'line', 'heat', 'scatter', 'table']) assert.ok(all.some((x) => x.chart.type === type), type);
});

test('먼저 볼 알림 위젯은 알림 화면의 먼저 볼 순서와 차례가 같다', async () => {
  const x = TOPICS.flatMap((t) => t.widgets).find((w) => w.title === '먼저 볼 알림')!;
  // 점수와 날짜가 같은 건이 여럿이어도 차례가 갈리지 않아야 한다. 알림을 바꾸므로 따로 연 자료로 본다
  const tied = await demoApp();
  tied.mart.run("UPDATE risk_alerts SET event_date = '2026-12-20', amount_krw = 1000, status = '신규' WHERE severity = 4 AND ref_type <> 'kri' AND status <> '종결'");
  const page = (await tied.call('admin', 'GET', '/api/alerts?status=open&sort=priority&size=200')).json as AlertList;
  const { result: r } = await tryWidget(tied.ctx, x.sql, CODES, false, x.chart);
  const [no, shown] = [r.columns.indexOf('알림번호'), page.rows.filter((y) => y.severity >= 3).map((y) => y.alert_id)];
  const at = r.rows.map((y) => shown.indexOf(y[no] as string));
  assert.equal(at[0], 0);
  assert.deepEqual(at, [...at].sort((p, q) => p - q));
  assert.equal(at.includes(-1), false);
  // 건너뛴 알림은 앞에 이미 나온 거래의 다른 알림뿐이다
  const deal = (id: string) => tied.mart.get<{ d: string }>(`SELECT entity_code || ${dealSql('a')} AS d FROM risk_alerts a WHERE alert_id = :id`, { id })!.d;
  const seen = new Set<string>();
  for (const [i, id] of shown.slice(0, at.at(-1)! + 1).entries()) { assert.equal(at.includes(i), !seen.has(deal(id)), id); seen.add(deal(id)); }
  tied.close();
});

test('위험도 격자의 법인은 상황판과 같은 순서로 나온다', async () => {
  const x = TOPICS.flatMap((t) => t.widgets).find((w) => w.title === '법인과 업무별 위험도')!;
  const { result: r } = await tryWidget(a.ctx, x.sql, CODES, false, x.chart);
  const order = [...new Set(r.rows.map((y) => y[r.columns.indexOf('법인')] as string))];
  // 상황판은 지주회사와 국내 계열사를 먼저, 해외법인을 그 아래에 적는다
  const { heat } = (await a.call('admin', 'GET', '/api/dashboard')).json as Dashboard;
  const board = [false, true].flatMap((away) => heat.filter((h) => (h.entity.entity_type === 'OVERSEAS') === away)).map((h) => h.entity.short_name);
  assert.ok(order.length > 5);
  assert.deepEqual(order, board.filter((n) => order.includes(n)));
  // 점수의 단계도 상황판과 한 기준으로 나눈다
  assert.deepEqual([0, 19, 20, 44, 45, 69, 70, 100].map(scoreLevel), [0, 0, 1, 1, 2, 2, 3, 3]);
  assert.deepEqual(SCORE_FROM, { 0: 0, 1: 20, 2: 45, 3: 70 });
});

test('준비된 위젯은 자료가 적은 법인에서도 틀리지 않는다', async () => {
  for (const code of ['IN14', 'HQ01']) for (const x of TOPICS.flatMap((t) => t.widgets)) await tryWidget(a.ctx, x.sql, [code], false, x.chart);
});

test('위젯의 값이 따로 구한 값과 같다', async () => {
  const value = async (title: string): Promise<unknown> => { const x = TOPICS.flatMap((t) => t.widgets).find((w) => w.title === title)!; return (await tryWidget(a.ctx, x.sql, CODES, false)).result.rows[0][0]; };
  const one = (sql: string): unknown => Object.values(a.mart.get(sql) as object)[0];
  assert.equal(await value('기한이 지난 알림'), one("SELECT count(*) FROM risk_alerts WHERE status <> '종결' AND due_date < '2026-12-24'"));
  assert.equal(await value('최근 30일 지급'), one("SELECT sum(amount_krw) FROM payments WHERE paid_at BETWEEN '2026-11-25' AND '2026-12-24 23:59:59'"));
  assert.equal(await value('지난달 매출'), one("SELECT sum(revenue_krw) FROM monthly_financials WHERE month = '2026-11'"));
  assert.equal(await value('90일 넘게 받지 못한 돈'), one("SELECT sum(amount_krw - coalesce(collected_krw, 0)) FROM ar_invoices WHERE status <> '완납' AND julianday('2026-12-24') - julianday(due_date) > 90"));
});

test(':today는 따옴표 밖에서만 그날로 바뀐다', () => {
  assert.equal(fillToday("SELECT ':today', date(:today, '-1 day'), :todays", '2026-12-24'), "SELECT ':today', date('2026-12-24', '-1 day'), :todays");
});

test('공유된 대시보드는 보는 사람의 범위로 돈다', async () => {
  const board = (await list('kr20')).find((b) => b.name === '그룹 경영진 보기')!;
  assert.ok(board.shared && !board.mine && board.owner === '임하준');
  const t0 = stopwatch();
  const [mine, all] = [await data('kr20', board.id), await data('admin', board.id)];
  assert.ok(t0() < 1000);
  assert.deepEqual(Object.keys(mine.json), board.widgets.map((w) => w.id));
  for (const d of [...Object.values(mine.json), ...Object.values(all.json)]) assert.equal(d.error, undefined);
  assert.doesNotMatch(JSON.stringify(Object.values(mine.json).map((d) => d.result.rows)), /"(전자|건설|리테일|제약|로지스|홀딩스)"/);
  assert.ok(Object.values(all.json).some((d) => /"건설"/.test(JSON.stringify(d.result.rows))));
  assert.equal((await data('kr20', board.id, 'KR10')).status, 403);
});

test('개인정보는 볼 수 있는 사람에게만 그대로 보인다', async () => {
  const b = await make('admin', { name: '계좌 보기', widgets: [{ ...count, title: '거래처 계좌', sql: 'SELECT vendor_name, bank_account FROM vendors WHERE bank_account IS NOT NULL ORDER BY vendor_id LIMIT 3', chart: { type: 'table' }, size: 'l' }] });
  await a.call('admin', 'PUT', `/api/boards/${b.id}`, { shared: true });
  const seen = async (user: string): Promise<string> => String(Object.values((await data(user, b.id)).json)[0].result.rows[0][1]);
  assert.match(await seen('audit'), /\*/);
  assert.notEqual(await seen('audit'), await seen('admin'));
});

test('하나가 틀려도 나머지는 나온다', async () => {
  const b = await make('risk', { name: '섞인 것', widgets: [count, { ...count, title: '둘째' }] });
  const broken = b.widgets.map((w, i) => (i ? w : { ...w, sql: 'SELECT 없는열 FROM entities' }));
  a.sys.run('UPDATE boards SET widgets = :w WHERE id = :id', { id: b.id, w: JSON.stringify(broken) });
  const d = (await data('risk', b.id)).json;
  assert.match(d[b.widgets[0].id].error!, /없는열/);
  assert.equal(d[b.widgets[1].id].result.rows[0][0], CODES.length);
});

test('만들고 바꾸고 공유하고 복사하고 지운다. 남의 것은 보기만 한다', async () => {
  const b = await make('kr40', { name: '  내 화면 ' });
  assert.deepEqual([b.name, b.mine, b.shared, b.widgets.length], ['내 화면', true, false, 0]);
  for (const user of ['risk', 'admin']) {
    assert.ok(!(await list(user)).some((x) => x.id === b.id));
    assert.equal((await data(user, b.id)).status, 404);
    assert.equal((await a.call(user, 'PUT', `/api/boards/${b.id}`, { name: '바꾸기' })).status, 404);
  }
  const put = await a.call('kr40', 'PUT', `/api/boards/${b.id}`, { name: '리테일 화면', shared: true, widgets: [{ id: '', ...count }] });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  const w = (put.json as Board).widgets[0];
  assert.ok(w.id);
  assert.equal((await a.call('risk', 'PUT', `/api/boards/${b.id}`, { name: '바꾸기' })).status, 403);
  assert.equal((await a.call('admin', 'DELETE', `/api/boards/${b.id}`)).status, 403);
  const copy = await make('risk', { name: '복사본', from: b.id });
  assert.ok(copy.mine && !copy.shared && copy.widgets[0].sql === w.sql && copy.widgets[0].id !== w.id);
  assert.equal((await a.call('risk', 'DELETE', `/api/boards/${copy.id}`)).status, 200);
  assert.equal((await a.call('kr40', 'PUT', `/api/boards/${b.id}`, { shared: false })).status, 200);
  assert.equal((await a.call('risk', 'POST', '/api/boards', { name: '복사', from: b.id })).status, 404);
  assert.equal((await list('kr40'))[0].id, b.id);
  assert.equal((await a.call('kr40', 'DELETE', `/api/boards/${b.id}`)).status, 200);
});

test('저장할 때 SQL과 차트를 확인한다', async () => {
  const b = await make('kr40', { name: '검사' });
  const put = (w: object[]) => a.call('kr40', 'PUT', `/api/boards/${b.id}`, { widgets: w });
  for (const sql of ['DELETE FROM boards', 'SELECT * FROM _truth', 'SELECT * FROM users', 'SELECT 1; SELECT 2', 'SELECT 없는열 FROM entities']) {
    const r = await put([{ id: 'W1', ...count, sql, chart: { type: 'table' } }]);
    assert.equal(r.status, 400, sql);
    assert.match((r.json as { error: { message: string } }).error.message, /'법인 수' 위젯/);
  }
  assert.equal((await put([{ id: 'W1', ...count, chart: { type: 'bar', x: '법인', y: ['법인수'] } }])).status, 400);
  const mixed = await put([{ id: 'W1', ...count, sql: 'SELECT month AS 월, sum(revenue_krw) AS revenue_krw, count(*) AS 법인수 FROM monthly_financials GROUP BY month', chart: { type: 'line', x: '월', y: ['revenue_krw', '법인수'] } }]);
  assert.match((mixed.json as { error: { message: string } }).error.message, /단위가 다른/);
  assert.equal((await put(Array.from({ length: MAX_WIDGETS + 1 }, (_, i) => ({ id: `W${i}`, ...count })))).status, 400);
  const twins = await put([{ id: 'W1', ...count }, { id: 'W1', ...count }]);
  assert.equal(new Set((twins.json as Board).widgets.map((x) => x.id)).size, 2);
  assert.equal((await a.call('kr40', 'POST', '/api/boards', { name: ' ' })).status, 400);
  assert.equal((await a.call(null, 'GET', '/api/boards')).status, 401);
});

test('목표에서 주제를 찾는다', () => {
  for (const [goal, id] of [['법인카드 쓰는 흐름을 보고 싶어요', 'card'], ['채권과 연체를 한눈에', 'sales'], ['퇴직자 계정 점검', 'access'], ['경영진에게 보일 그룹 현황', 'overview'], ['창고 재고와 폐기', 'stock'], ['해외법인 비교', 'overseas']]) assert.equal(topicsFor(goal)[0]?.id, id, goal);
  assert.deepEqual(topicsFor('아무거나'), []);
});

test('모델이 없으면 준비된 위젯으로 대시보드를 만든다', async () => {
  const t0 = stopwatch();
  const { events, board } = await build(a, 'risk', '법인카드와 매출 채권을 함께 볼 대시보드를 만들어 주세요');
  assert.ok(t0() < 500);
  assert.equal(events[0].t, 'plan');
  assert.ok(board.mine && board.widgets.length >= 4 && board.widgets.length <= 8);
  assert.ok(new Set(board.widgets.map((w) => w.chart.type)).size >= 3);
  assert.match(board.name, /법인카드/);
  assert.ok((await list('risk')).some((b) => b.id === board.id));
  assert.equal((await build(a, 'risk', '해외법인 자금과 재고를 함께')).board.widgets.length, 8);
  const odd = await build(a, 'risk', '좋은 것으로 부탁해요');
  assert.ok(odd.events.some((e) => e.t === 'text' && /찾지 못해/.test(e.delta)));
  assert.ok(odd.board.widgets.length >= 4);
  // 자료가 없는 법인에서는 빈 위젯을 담지 않는다
  const bare = await build(a, 'risk', '재고 점검판', 'IN14');
  if (bare.last.t === 'board') for (const d of Object.values((await data('risk', bare.board.id, 'IN14')).json)) assert.equal(d.error, undefined);
  else assert.match((bare.last as { message: string }).message, /담을 자료가 아직 없습니다/);
});

const add = (title: string, o: Record<string, unknown> = {}): Record<string, unknown> => ({ title, note: null, sql: count.sql, chart: { type: 'number', x: null, y: ['법인수'], series: null }, size: 's', ...o });
test('모델이 만든 위젯은 실제로 돌려 본 것만 담는다', async () => {
  const got: string[] = [];
  script = async (call) => {
    got.push(await call('add_widget', add('틀린 것', { sql: 'SELECT 없는열 FROM entities' })));
    got.push(await call('add_widget', add('빈 것', { sql: "SELECT entity_name FROM entities WHERE entity_code = 'X'" })));
    got.push(await call('add_widget', add('없는 축', { chart: { type: 'bar', x: '법인', y: ['법인수'], series: null } })));
    got.push(await call('finish_board', { name: '이른 끝' }));
    for (const t of ['하나', '둘', '셋', '넷']) await call('add_widget', add(t));
    await call('add_widget', add('하나', { note: '볼 수 있는 법인의 수입니다.' }));
    await call('finish_board', { name: '모델이 만든 것' });
  };
  const { events, board } = await build(smart, 'risk', '법인 수를 보여 주세요');
  for (const g of got) assert.match(g, /^오류/);
  assert.deepEqual([board.name, board.widgets.map((w) => w.title)], ['모델이 만든 것', ['하나', '둘', '셋', '넷']]);
  assert.equal(board.widgets[0].note, '볼 수 있는 법인의 수입니다.');
  assert.ok(events.some((e) => e.t === 'step' && e.step.state === 'error'));
});

test('모델이 끊기면 준비된 위젯으로 잇고, 쓸 만큼 만들었으면 그것으로 마친다', async () => {
  script = async () => { throw new LlmError('rate_limited', '언어 모델이 붐빕니다.'); };
  const early = await build(smart, 'risk', '법인카드 점검판');
  assert.ok(early.events.some((e) => e.t === 'text' && /붐빕니다.*준비된 위젯/.test(e.delta)));
  assert.ok(early.board.widgets.length >= 4);
  script = async (call) => { for (const t of ['하나', '둘', '셋', '넷']) await call('add_widget', add(t)); throw new LlmError('unavailable', '연결이 끊겼습니다.'); };
  const late = await build(smart, 'risk', '법인 수를 보여 주세요');
  assert.equal(late.board.widgets.length, 4);
  script = async () => { throw new LlmError('refused', '답할 수 없습니다.'); };
  const n = (await list('risk', smart)).length;
  assert.equal((await build(smart, 'risk', '법인카드 점검판')).last.t, 'error');
  assert.equal((await list('risk', smart)).length, n);
});

test('조회 결과를 보내지 않기로 했으면 모델에는 모양만 간다', async () => {
  let reply = '';
  script = async (call) => { reply = await call('add_widget', add('하나', { sql: 'SELECT entity_name FROM entities', chart: { type: 'table', x: null, y: [], series: null } })); for (const t of ['둘', '셋', '넷']) await call('add_widget', add(t)); await call('finish_board', { name: '끝' }); };
  setSetting(smart.sys, 'llm', { enabled: true, sendRows: false });
  await build(smart, 'risk', '법인을 보여 주세요');
  setSetting(smart.sys, 'llm', { enabled: true, sendRows: true });
  assert.match(reply, /entity_name/);
  assert.doesNotMatch(reply, /누리벨/);
});

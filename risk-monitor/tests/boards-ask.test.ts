// 위젯의 '이어서 질문하기': 준비된 위젯에 적어 둔 말을 물으면 위젯과 같은 수를 답하는지,
// 그런 말이 없는 위젯에는 메뉴가 나오지 않는지 본다.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { AskTurn, Board, SqlResult, Widget } from '../src/core/api/contract.ts';
import { PROCESS_NAME as SAID } from '../src/core/agent/say.ts';
import { TOPICS } from '../src/core/agent/widgets.ts';
import { PROCESS_NAME } from '../src/core/library/axes.ts';
import { descendants, entityTree } from '../src/core/scope.ts';
import { tryWidget } from '../src/core/services/boards.ts';
import type { ProcessCode } from '../src/core/types.ts';
import { demoApp } from './helpers/demo.ts';

type App = Awaited<ReturnType<typeof demoApp>>;
const a = await demoApp();
after(() => a.close());
const ALL = TOPICS.flatMap((t) => t.widgets);

/** 업무 이름은 위젯과 질문하기가 달리 적는 것이 있다('법인카드'와 '법인카드와 경비') */
const PROCESS = new Map(Object.entries(SAID).map(([code, name]) => [name, PROCESS_NAME[code as ProcessCode]]));
const word = (v: unknown): unknown => (typeof v === 'string' ? PROCESS.get(v) ?? v : v);
/** 위젯은 소수 한 자리나 정수로 맺고, 답은 맺지 않은 값을 준다. 위젯의 0은 답에서 빈칸이기도 하다 */
const same = (shown: number, v: unknown): boolean => (typeof v === 'number' ? Math.abs(shown - v) < 0.0501 || (Number.isInteger(shown) && Math.round(v) === shown) : shown === 0 && v == null);

/** 답에서 찾지 못한 위젯의 줄. 위젯은 앞의 몇 개만 보이기도 하므로 답의 줄이 더 많을 수 있다 */
function missing(w: SqlResult, answer: SqlResult): unknown[][] {
  const rows = answer.result.rows.map((r) => r.map(word));
  const said = new Set(rows.flat());
  // 숫자는 모두 같아야 하고, 이름은 답에도 있는 열만 견준다(법인 하나를 보고 있으면 답에 법인 열이 없다)
  const named = w.result.columns.map((_, i) => w.result.rows.some((r) => typeof r[i] === 'string' && said.has(word(r[i]))));
  return w.result.rows.filter((r) => !rows.some((s) => r.every((v, i) => (typeof v === 'number' ? s.some((x) => same(v, x)) : v == null || !named[i] || s.includes(word(v))))));
}
async function check(app: App, scope: string): Promise<void> {
  const tree = entityTree(app.mart);
  const codes = scope === 'ALL' ? tree.map((e) => e.entity_code) : descendants(tree, scope);
  for (const w of ALL) {
    if (!w.question) continue;
    const at = `${app.ctx.today()} ${scope} '${w.title}'에 적은 '${w.question}'`;
    const shown = await tryWidget(app.ctx, w.sql, codes, false, w.chart);
    const last = (await app.lines('admin', 'POST', '/api/ask', { question: w.question, threadId: null, scope })).events.at(-1) as { t: string; turn: AskTurn };
    assert.equal(last.t, 'done', at);
    // 그 업무의 자료가 없는 법인이면 위젯은 비어 있고 답은 까닭을 말한다
    if (!last.turn.data && shown.result.rows.every((r) => r.every((v) => typeof v !== 'number'))) { assert.match(last.turn.answer, /자료를 한 건도 받지 않아 답할 수 없습니다/, at); continue; }
    assert.ok(last.turn.data, `${at}: ${last.turn.answer}`);
    assert.deepEqual(missing(shown, last.turn.data).slice(0, 3), [], `${at}: ${last.turn.answer}`);
    // 숫자 하나인 위젯은 답도 숫자 하나여야 한다. 목록에 우연히 같은 수가 있는 것으로는 모자란다
    if (w.chart.type === 'number') assert.equal(last.turn.data.result.rows.length, 1, at);
  }
}

test('준비된 위젯에 적어 둔 말을 물으면 위젯과 같은 수를 답한다', async () => {
  await check(a, 'ALL');
  // 한 법인만 볼 때도 같다. 인도 법인은 아직 자료가 거의 없다
  await check(a, 'KR40');
  await check(a, 'IN14');
});

test('해가 바뀐 날에도 위젯과 질문의 기간이 같다', async () => {
  const later = await demoApp({ today: '2027-01-01' });
  try { await check(later, 'ALL'); } finally { later.close(); }
});

test('같은 수를 답하는 말이 없는 위젯은 많지 않고, 나머지에는 모두 적혀 있다', () => {
  const none = ALL.filter((w) => !w.question).map((w) => w.title);
  assert.ok(none.length * 4 < ALL.length, none.join(', '));
  // 카드 사용 전체를 답하던 위젯이다. '확인할'이라는 말을 걸러 듣지 못한다
  assert.ok(none.includes('확인할 카드 사용'));
  assert.equal(new Set(ALL.flatMap((w) => w.question ?? [])).size, ALL.length - none.length);
});

test('물을 말은 저장한 대시보드에도 남고, 앞선 판에서 담은 준비된 위젯에도 붙는다', async () => {
  const [good, none] = [ALL.find((w) => w.title === '최근 30일 지급')!, ALL.find((w) => !w.question)!];
  const mine = { title: '카드 건수', sql: 'SELECT count(*) AS 건수 FROM card_transactions', chart: { type: 'number', y: ['건수'], format: 'int' }, size: 's' } as const;
  const made = (await a.call('risk', 'POST', '/api/boards', { name: '이어서 묻기', widgets: [good, none, { ...mine, question: '카드 사용은 모두 몇 건이야?' }, mine] })).json as Board;
  const read = async (): Promise<(string | undefined)[]> => ((await a.call('risk', 'GET', '/api/boards')).json as Board[]).find((b) => b.id === made.id)!.widgets.map((w) => w.question);
  assert.deepEqual(await read(), [good.question, undefined, '카드 사용은 모두 몇 건이야?', undefined]);
  // 앞선 판은 물을 말을 저장하지 않았다
  const old = made.widgets.map(({ question: _, ...w }: Widget) => w);
  a.sys.run('UPDATE boards SET widgets = :w WHERE id = :id', { id: made.id, w: JSON.stringify(old) });
  assert.deepEqual(await read(), [good.question, undefined, undefined, undefined]);
  // 이름만 바꿔 저장해도 지워지지 않는다
  const kept = (await a.call('risk', 'PUT', `/api/boards/${made.id}`, { widgets: made.widgets })).json as Board;
  assert.equal(kept.widgets[2].question, '카드 사용은 모두 몇 건이야?');
});

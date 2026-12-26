// 내 대시보드. 위젯은 SQL을 들고 있고, 볼 때마다 보는 사람의 범위와 권한으로 실행한다.
import type { AppContext } from '../context.ts';
import type { AgentEvent, Board, EntityNode, SqlResult, Widget } from '../api/contract.ts';
import type { User } from '../types.ts';
import { ApiError, badRequest, conflict, notFound } from '../context.ts';
import { GuardError } from '../ask/sqlguard.ts';
import { explainSqlError } from '../ask/execute.ts';
import { hintsOf, runSql } from '../ask/present.ts';
import { LlmError } from '../llm/types.ts';
import { withLlm } from '../llm/use.ts';
import { fitChart } from '../agent/chart.ts';
import { designBoard } from '../agent/board-model.ts';
import { TOPICS, topicsFor } from '../agent/widgets.ts';
import { josa } from '../format.ts';

export const MAX_WIDGETS = 12;
const MAX_BOARDS = 50;
const MAX_ROWS = 500;
/** 한 화면의 위젯을 모두 그리는 데 쓰는 시간. 넘으면 남은 위젯은 쉬었다가 다시 부르게 한다 */
const BUDGET_MS = 8_000;

interface BoardRow { id: string; name: string; owner_id: string; owner: string | null; shared: number; widgets: string; updated_at: string }
/** 준비된 위젯의 SQL로 물을 말을 찾는다. 앞선 판에서 담은 위젯에도 지금 판의 말을 붙인다 */
const ASKS = new Map(TOPICS.flatMap((t) => t.widgets).map((x) => [x.sql, x.question]));
const asked = (x: Widget): Widget => (ASKS.has(x.sql) ? { ...x, question: ASKS.get(x.sql) } : x);
const SELECT = 'SELECT b.id, b.name, b.owner_id, u.name AS owner, b.shared, b.widgets, b.updated_at FROM boards b LEFT JOIN users u ON u.id = b.owner_id';
const view = (r: BoardRow, user: User): Board => ({ id: r.id, name: r.name, owner: r.owner ?? '떠난 사용자', mine: r.owner_id === user.id, shared: !!r.shared, widgets: (JSON.parse(r.widgets) as Widget[]).map(asked), updated_at: r.updated_at });

/** 내 것 먼저, 그다음 공유된 것 */
export const listBoards = (ctx: AppContext, user: User): Board[] =>
  ctx.sys.all<BoardRow & { [k: string]: string | number | null }>(`${SELECT} WHERE b.owner_id = :me OR b.shared = 1 ORDER BY b.owner_id = :me DESC, b.updated_at DESC, b.id`, { me: user.id }).map((r) => view(r, user));

function readBoard(ctx: AppContext, user: User, id: string): Board {
  const r = ctx.sys.get<BoardRow & { [k: string]: string | number | null }>(`${SELECT} WHERE b.id = :id AND (b.owner_id = :me OR b.shared = 1)`, { id, me: user.id });
  if (!r) throw notFound('찾는 대시보드가 없습니다.');
  return view(r, user);
}
/** 바꾸고 지우는 것은 만든 사람만 */
function ownBoard(ctx: AppContext, user: User, id: string): Board {
  const b = readBoard(ctx, user, id);
  if (!b.mine) throw new ApiError(403, '다른 분이 만든 대시보드는 볼 수만 있습니다. 복사하면 내 것으로 고쳐 쓸 수 있습니다.', 'forbidden');
  return b;
}

/** :today를 그날의 날짜로 바꾼다. 따옴표 안의 글자는 건드리지 않는다 */
export const fillToday = (sql: string, today: string): string => sql.replace(/'(?:[^']|'')*'|:today\b/g, (m) => (m === ':today' ? `'${today}'` : m));

/** 가드를 거쳐 실제로 돌려 본다. 저장하는 사람이 볼 수 있는 범위로 돌므로 권한 밖의 것은 나오지 않는다 */
export async function tryWidget(ctx: AppContext, sql: string, codes: string[], pii: boolean, chart?: Widget['chart'], columns?: Widget['columns']): Promise<SqlResult> {
  try { return await runSql(ctx, fillToday(sql, ctx.today()), { codes, pii, maxRows: MAX_ROWS }, chart, hintsOf(columns)); } catch (e) {
    if (e instanceof LlmError || e instanceof ApiError) throw e;
    throw new GuardError(explainSqlError(e));
  }
}

async function checkWidgets(ctx: AppContext, codes: string[], widgets: Widget[], before: Widget[] = []): Promise<Widget[]> {
  if (widgets.length > MAX_WIDGETS) throw badRequest(`위젯은 ${MAX_WIDGETS}개까지 둘 수 있습니다.`);
  const out: Widget[] = [];
  for (const x of widgets) {
    const title = x.title.trim();
    const same = before.find((b) => b.id === x.id && b.sql === x.sql && JSON.stringify(b.chart) === JSON.stringify(x.chart));
    let chart = x.chart;
    if (!same) {
      let d: SqlResult;
      try { d = await tryWidget(ctx, x.sql, codes, false, x.chart, x.columns); } catch (e) {
        if (e instanceof GuardError) throw badRequest(`'${title}' 위젯을 저장하지 못했습니다. ${e.message}`);
        throw e;
      }
      const fit = fitChart(x.chart, d);
      if ('bad' in fit) throw badRequest(`'${title}' 위젯의 차트를 확인해 주세요. ${fit.bad}`);
      chart = { ...fit.chart, ...(x.chart.title ? { title: x.chart.title } : {}) };
    }
    const id = x.id && !out.some((o) => o.id === x.id) ? x.id : ctx.newId('W');
    out.push({ id, title, ...(x.note?.trim() ? { note: x.note.trim() } : {}), sql: x.sql.trim(), chart, size: x.size, ...(x.columns?.length ? { columns: x.columns } : {}), ...(x.question ? { question: x.question } : {}) });
  }
  return out;
}

function insert(ctx: AppContext, user: User, name: string, widgets: Widget[]): Board {
  if ((ctx.sys.get<{ n: number }>('SELECT count(*) AS n FROM boards WHERE owner_id = :me', { me: user.id })?.n ?? 0) >= MAX_BOARDS) throw conflict(`대시보드는 한 사람이 ${MAX_BOARDS}개까지 만들 수 있습니다. 쓰지 않는 것을 지워 주세요.`);
  const id = ctx.newId('BRD');
  ctx.sys.run('INSERT INTO boards (id, name, owner_id, shared, widgets, created_at, updated_at) VALUES (:id, :name, :me, 0, :widgets, :now, :now)', { id, name, me: user.id, widgets: JSON.stringify(widgets), now: ctx.now() });
  return readBoard(ctx, user, id);
}

export async function createBoard(ctx: AppContext, user: User, codes: string[], o: { name: string; from?: string | null; widgets?: Widget[] }): Promise<Board> {
  // 복사본은 원본의 SQL을 그대로 쓴다. 볼 때 보는 사람의 범위로 다시 돌기 때문에 자료가 새지 않는다
  const source = o.from ? readBoard(ctx, user, o.from).widgets : [];
  const added = o.widgets?.length ? await checkWidgets(ctx, codes, o.widgets) : [];
  const all = [...source, ...added].map((x) => ({ ...x, id: ctx.newId('W') }));
  if (all.length > MAX_WIDGETS) throw badRequest(`위젯은 ${MAX_WIDGETS}개까지 둘 수 있습니다.`);
  return insert(ctx, user, o.name, all);
}

export async function changeBoard(ctx: AppContext, user: User, codes: string[], id: string, o: { name?: string; shared?: boolean; widgets?: Widget[] }): Promise<Board> {
  const b = ownBoard(ctx, user, id);
  const widgets = o.widgets ? await checkWidgets(ctx, codes, o.widgets, b.widgets) : b.widgets;
  ctx.sys.run('UPDATE boards SET name = :name, shared = :shared, widgets = :widgets, updated_at = :now WHERE id = :id', { id, name: o.name ?? b.name, shared: o.shared ?? b.shared ? 1 : 0, widgets: JSON.stringify(widgets), now: ctx.now() });
  return readBoard(ctx, user, id);
}

export function removeBoard(ctx: AppContext, user: User, id: string): Board {
  const b = ownBoard(ctx, user, id);
  ctx.sys.run('DELETE FROM boards WHERE id = :id', { id });
  return b;
}

/** 위젯을 차례로 돌린다. 하나가 틀려도 나머지는 나온다 */
export async function boardData(ctx: AppContext, user: User, codes: string[], id: string, pii: boolean): Promise<Record<string, SqlResult | { error: string }>> {
  const out: Record<string, SqlResult | { error: string }> = {};
  const t0 = performance.now();
  for (const x of readBoard(ctx, user, id).widgets) {
    if (performance.now() - t0 > BUDGET_MS) { out[x.id] = { error: '앞의 위젯이 오래 걸려 이 위젯은 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.' }; continue; }
    try { out[x.id] = await tryWidget(ctx, x.sql, codes, pii, x.chart, x.columns); } catch (e) {
      if (!(e instanceof GuardError)) console.error(e);
      out[x.id] = { error: e instanceof GuardError ? e.message : '이 위젯을 불러오지 못했습니다. 잠시 뒤 다시 해 주세요.' };
    }
  }
  return out;
}

// ───────────── 목표를 말하면 만들어 주기 ─────────────
interface Design { name: string; widgets: Omit<Widget, 'id'>[] }
interface BuildOptions { goal: string; entities: EntityNode[]; user: User; send: (e: AgentEvent) => void; signal: AbortSignal }

const [LEAST, MOST] = [4, 8];

export async function buildBoard(ctx: AppContext, o: BuildOptions): Promise<Board> {
  const codes = o.entities.map((e) => e.entity_code);
  const run = (sql: string) => tryWidget(ctx, sql, codes, false);
  const design = await withLlm(ctx, (llm) => designBoard(ctx, llm, { ...o, run }), (notice) => {
    if (notice) o.send({ t: 'text', delta: `${notice} 그래서 준비된 위젯 가운데서 골라 이어서 만듭니다.` });
    return pickBoard(o, run);
  });
  if (o.signal.aborted) throw new LlmError('cancelled', '중단했습니다.');
  return insert(ctx, o.user, design.name, design.widgets.map((x) => ({ id: ctx.newId('W'), ...x })));
}

/** 준비된 위젯에서 목표에 맞는 것을 골라 하나씩 돌려 본다. 이 범위에 자료가 없는 위젯은 뺀다 */
async function pickBoard(o: BuildOptions, run: (sql: string) => Promise<SqlResult>): Promise<Design> {
  const found = topicsFor(o.goal);
  if (!found.length) o.send({ t: 'text', delta: '목표에 꼭 맞는 주제를 찾지 못해 그룹 위험 현황과 알림 처리를 함께 담습니다.' });
  const topics = found.length ? found : TOPICS.slice(0, 2);
  o.send({ t: 'plan', steps: [...topics.map((t) => `${t.name} 위젯 고르기`), '대시보드로 묶기'] });
  // 주제가 하나면 모두 쓰고, 여럿이면 주제마다 앞의 것을 고르게 담는다
  const each = [MOST, 4, 3][topics.length - 1];
  const widgets: Design['widgets'] = [];
  let id = 0;
  const wanted = topics.flatMap((t) => t.widgets.slice(0, each));
  // 이 범위에 자료가 적어 네 개가 안 되면 어느 법인에나 있는 알림 위젯으로 채운다
  const spare = TOPICS.slice(0, 2).flatMap((t) => t.widgets).filter((x) => !wanted.includes(x));
  for (const [i, x] of [...wanted, ...spare].entries()) {
    if (widgets.length === MOST || (i >= wanted.length && widgets.length >= LEAST)) break;
    if (o.signal.aborted) throw new LlmError('cancelled', '중단했습니다.');
    id += 1;
    const step = { id, tool: 'run_sql', title: `${josa(`'${x.title}'`, '을', '를')} 만듭니다`, detail: null };
    o.send({ t: 'step', step: { ...step, summary: null, ms: null, state: 'running' } });
    const d = await run(x.sql);
    const usable = d.result.rows.length > 0 && d.result.rows.some((r) => r.some((v) => typeof v === 'number'));
    if (usable) widgets.push(x);
    o.send({ t: 'step', step: { ...step, summary: usable ? '자료가 나와 담았습니다.' : '이 범위에는 자료가 없어 뺐습니다.', ms: d.ms, state: 'done' } });
  }
  if (!widgets.length) throw badRequest('이 범위에는 대시보드에 담을 자료가 아직 없습니다. 다른 법인을 골라 주세요.');
  return { name: `${topics.map((t) => t.name).join(', ')} 대시보드`, widgets };
}

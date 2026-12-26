// 언어 모델이 목표에 맞는 위젯을 직접 만든다. 위젯마다 실제로 돌려 보고, 틀리면 고치게 한다.
import type { AppContext } from '../context.ts';
import type { AgentEvent, AgentStep, EntityNode, SqlResult, Widget } from '../api/contract.ts';
import type { JsonSchema, LlmProvider, LlmTool } from '../llm/types.ts';
import { LlmError } from '../llm/types.ts';
import { llmSetting } from '../llm/use.ts';
import { CHART_SCHEMA, fitChart } from './chart.ts';
import { DATA_RULE, SQL_RULES, STYLE, describeTable, listTables, pack, scopeText } from './tools.ts';
import { sourcesIn } from '../detect/ready.ts';

const [MIN, MAX] = [4, 8];

const SYSTEM = `당신은 기업 그룹의 리스크 대시보드를 만드는 분석가다. 목표를 읽고 위젯 ${MIN}개에서 ${MAX}개로 이루어진 대시보드를 만든다.

일하는 순서
필요한 표를 describe_table로 확인하고 add_widget으로 위젯을 하나씩 만든다. 도구가 SQL을 실제로 돌려 보고 결과를 알려 준다. 틀렸으면 고쳐서 다시 부른다. 다 만들면 finish_board로 끝낸다.

좋은 대시보드
맨 앞에는 가장 중요한 값 한두 개를 number로 두고, 흐름은 line, 법인이나 항목 비교는 bar나 hbar, 두 기준의 교차는 heat, 확인할 낱개 목록은 table로 보인다. 같은 모양만 되풀이하지 않는다.
한 차트에는 단위가 같은 값만 넣는다. 막대는 12개, 선은 6개를 넘기지 않게 ORDER BY와 LIMIT을 쓴다.
:today라고 쓰면 볼 때마다 그날의 날짜로 바뀐다. '최근 90일'은 오늘을 넣어 세므로 used_at >= date(:today, '-89 day')처럼 써서 날이 지나도 맞게 한다. 날짜를 숫자로 적어 넣지 않는다.
보는 사람마다 볼 수 있는 법인이 다르므로 법인 코드를 조건에 적어 넣지 않는다. 목표에서 법인을 콕 집은 경우에만 적는다.

${SQL_RULES}

${DATA_RULE}

${STYLE}`;

const obj = (properties: Record<string, JsonSchema>): JsonSchema => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });

export async function designBoard(ctx: AppContext, llm: LlmProvider, o: { goal: string; entities: EntityNode[]; send: (e: AgentEvent) => void; signal: AbortSignal; run: (sql: string) => Promise<SqlResult> }): Promise<{ name: string; widgets: Omit<Widget, 'id'>[] }> {
  const widgets: Omit<Widget, 'id'>[] = [];
  let name = '';
  let id = 0;
  const showRows = llmSetting(ctx).sendRows;
  const step = async (tool: string, title: string, work: () => Promise<{ value: string; summary: string }>): Promise<string> => {
    if (o.signal.aborted) throw new LlmError('cancelled', '중단했습니다.');
    id += 1;
    const t0 = performance.now();
    const base = { id, tool, title: title.slice(0, 120), detail: null };
    const send = (state: AgentStep['state'], summary: string | null): void => o.send({ t: 'step', step: { ...base, state, summary, ms: state === 'running' ? null : Math.round(performance.now() - t0) } });
    send('running', null);
    try { const r = await work(); send('done', r.summary); return r.value; } catch (e) { send('error', e instanceof Error ? e.message : '알 수 없는 오류'); throw e; }
  };
  const look = (t: LlmTool, title: (i: Record<string, unknown>) => string): LlmTool => ({ ...t, run: (i) => step(t.name, title(i), async () => ({ value: await t.run(i), summary: '자료의 모양을 확인했습니다.' })) });
  const held = { ready: sourcesIn(ctx).ready, entities: o.entities };
  const tools: LlmTool[] = [
    look(listTables(held), () => '어떤 자료가 있는지 봅니다'),
    look(describeTable(held), (i) => `${String(i.table)} 표에 무엇이 담겼는지 봅니다`),
    {
      name: 'add_widget', description: '위젯 하나를 만들고 돌려 본다. 같은 제목으로 다시 부르면 먼저 만든 것을 바꾼다.',
      input: obj({ title: { type: 'string', description: '위젯 제목. 짧은 명사구' }, note: { type: ['string', 'null'], description: '기간이나 세는 법처럼 꼭 알아야 할 것 한 문장' }, sql: { type: 'string' }, chart: CHART_SCHEMA, size: { type: 'string', enum: ['s', 'm', 'l'], description: 's 숫자 하나, m 보통 차트, l 표나 넓은 차트' } }),
      run: (i) => step('add_widget', `'${String(i.title).trim()}' 위젯을 만듭니다`, async () => {
        const title = String(i.title).trim().slice(0, 80);
        if (!title) throw new Error('위젯 제목을 적어 주세요.');
        const at = widgets.findIndex((w) => w.title === title);
        if (at < 0 && widgets.length >= MAX) throw new Error(`위젯은 ${MAX}개까지입니다. finish_board로 끝내 주세요.`);
        const d = await o.run(String(i.sql));
        if (!d.result.rows.length) throw new Error('결과가 한 행도 없습니다. 조건이나 기간을 고쳐 주세요.');
        const fit = fitChart(i.chart as Parameters<typeof fitChart>[0], d);
        if ('bad' in fit) throw new Error(fit.bad);
        const w = { title, ...(i.note ? { note: String(i.note).trim().slice(0, 200) } : {}), sql: String(i.sql).trim(), chart: fit.chart, size: i.size as Widget['size'] };
        if (at < 0) widgets.push(w); else widgets[at] = w;
        const seen = { ...d, result: { ...d.result, rows: d.result.rows.slice(0, 20) } };
        return { value: showRows ? pack(seen, { ok: true, total_rows: d.result.rows.length }) : JSON.stringify({ ok: true, total_rows: d.result.rows.length, columns: d.columns }), summary: `${d.result.rows.length}행이 나와 담았습니다.` };
      }),
    },
    {
      name: 'finish_board', description: '대시보드의 이름을 정하고 끝낸다.', final: true,
      input: obj({ name: { type: 'string', description: "대시보드 이름. 예: '해외법인 자금 점검판'" } }),
      run: async (i) => {
        if (widgets.length < MIN) throw new Error(`위젯이 ${widgets.length}개뿐입니다. 적어도 ${MIN}개를 만들어 주세요.`);
        name = String(i.name).trim().slice(0, 60) || '새 대시보드';
        return '저장했습니다.';
      },
    },
  ];
  try {
    await llm.agent({ system: SYSTEM, prompt: `목표: ${o.goal.trim()}\n\n오늘은 ${ctx.today()}이다.\n\n볼 수 있는 법인\n${scopeText(o.entities)}`, tools, maxSteps: 24, signal: o.signal, effort: 'medium', onNote: (s) => { if (s.trim()) o.send({ t: 'text', delta: s.trim() }); } });
  } catch (e) {
    // 쓸 만큼 만든 뒤에 끊겼으면 만든 것까지로 마친다
    if (!name && widgets.length >= MIN && e instanceof LlmError && !['cancelled', 'refused'].includes(e.code)) o.send({ t: 'text', delta: `${e.message} 지금까지 만든 위젯 ${widgets.length}개로 대시보드를 마칩니다.` });
    else if (!name) throw e instanceof LlmError && e.code === 'too_large' ? new LlmError('invalid', e.message) : e;
  }
  if (!name && widgets.length < MIN) throw new LlmError('invalid', '위젯을 다 만들지 못했습니다.');
  return { name: name || o.goal.trim().slice(0, 40), widgets };
}

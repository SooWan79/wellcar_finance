// 언어 모델이 도구를 부르며 스스로 조사하는 길. 보고서의 근거 번호, 알림 번호, 숫자를 모두 확인한 뒤에만 받아들인다.
import type { AgentFinding, AgentReport, SqlResult } from '../api/contract.ts';
import type { ProcessCode, Severity } from '../types.ts';
import type { JsonSchema, LlmProvider, LlmTool } from '../llm/types.ts';
import type { Evidence } from '../types.ts';
import { LlmError } from '../llm/types.ts';
import { DETECTOR, INDICATOR } from '../detect/catalog.ts';
import { maskPii } from '../db/functions.ts';
import { show } from '../format.ts';
import { addMonths, monthOf } from '../time.ts';
import { RATIO_ITEMS, blindIn, ratioSql } from './books/business.ts';
import { CHART_SCHEMA, fitChart } from './chart.ts';
import { looseNumbers } from './check.ts';
import { finding, inList, lit } from './inquiry.ts';
import type { Inquiry } from './inquiry.ts';
import { assemble } from './run.ts';
import type { Job } from './run.ts';
import { METRIC_IDS, PROCESS_NAME, SEVERITY_SQL, VALUE_SQL } from './say.ts';
import { DATA_RULE, SQL_RULES, STYLE, describeTable, listTables, lostIn, pack, scopeText } from './tools.ts';
import { sqlTables } from '../detect/ready.ts';
import { TABLE } from '../dict/tables.ts';

const MAX_STEPS = 20;
const PROCESSES = Object.keys(PROCESS_NAME) as ProcessCode[];

const obj = (properties: Record<string, JsonSchema>): JsonSchema => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const text = (description: string): JsonSchema => ({ type: 'string', description });
const maybe = (type: string, description: string): JsonSchema => ({ type: [type, 'null'], description });
const list = (items: JsonSchema, description: string): JsonSchema => ({ type: 'array', items, description });
const TITLE = text("화면에 보일 이 단계의 제목. 사람이 하는 말로 쓴다. 예: '바뀐 계좌로 나간 지급을 찾습니다'");

export async function runModel(job: Job, llm: LlmProvider): Promise<AgentReport> {
  const { q, book, request } = job;
  let report: AgentReport | null = null;
  const tools = toolsFor(q, (input) => { report = write(job, input, llm.label); });
  try {
    await llm.agent({ system: SYSTEM, prompt: promptFor(job), tools, maxSteps: MAX_STEPS, signal: request.signal, effort: 'medium', onNote: (s) => { if (s.trim()) request.emit?.({ t: 'text', delta: s.trim() }); } });
  } catch (e) {
    if (report) return report;
    // 조사가 길어져 넘친 것은 목표가 잘못된 것이 아니므로 내장 절차로 이어 간다
    if (e instanceof LlmError && e.code === 'too_large') throw new LlmError('invalid', e.message);
    throw e;
  }
  q.check();
  if (!report) throw new LlmError('invalid', `${book.id === 'overall' ? '이 목표' : book.title}의 보고서를 끝까지 쓰지 못했습니다.`);
  return report;
}

const SYSTEM = `당신은 기업 그룹의 내부통제와 리스크를 조사하는 분석가다. 목표를 받으면 자료를 직접 조회해 확인하고 보고서를 쓴다.

일하는 순서
먼저 무엇을 볼지 두세 문장으로 말하고 시작한다. 넓게 견줘 눈에 띄는 곳을 찾고, 거기서 원장까지 내려가 까닭을 확인한다. 결과를 보고 다음에 볼 것을 정한다. 눈에 띄는 것이 없으면 없다고 쓴다.
조회는 스무 번까지 할 수 있다. 다 쓰기 전에 write_report로 끝낸다.

근거
run_sql, get_alerts, get_alert, get_kri, compare_entities의 결과에는 E1, E2 같은 근거 번호가 붙는다. 보고서의 발견마다 그 번호를 적는다.
보고서에 쓰는 숫자는 모두 근거 표에 있는 값이거나 그 열의 합계, 행 수여야 한다. 직접 셈한 숫자가 필요하면 SQL로 구해 근거를 남긴다. 어림한 숫자나 기억에서 꺼낸 숫자는 쓰지 않는다.
차트가 이해에 도움이 되면 make_chart로 근거의 차트를 바꾼다.

받지 않은 자료(not_received)로는 있는지 없는지 알 수 없다. 그 때문에 확인하지 못한 것은 '없다'고 쓰지 않고 limits에 무엇을 받지 않아 못 봤는지 적는다.

사람을 단정하지 않는다. 누가 잘못했다고 쓰지 않고 '확인이 필요한 건'이라고 쓴다. 정상일 수 있는 까닭이 있으면 함께 적는다.

${SQL_RULES}

${DATA_RULE}

${STYLE}`;

function promptFor({ request, q, book }: Job): string {
  return `목표: ${request.goal.trim()}

오늘은 ${q.today}이다. ${q.periodGiven ? '볼 기간은' : '목표에 기간이 없으니 우선'} ${q.period.from}부터 ${q.period.to}까지${q.periodGiven ? '다' : ' 본다'}.

볼 수 있는 법인
${scopeText(q.entities)}

비슷한 조사를 할 때 쓰는 차례다. 도움이 될 때만 참고한다: ${book.plan.join(', ')}`;
}

interface ReportInput {
  title: string; headline: string; summary: string[];
  findings: { title: string; detail: string; severity: number; amount_krw: number | null; evidence: string[]; alert_ids: string[] }[];
  actions: { what: string; entity_code: string; process: string | null; days: number }[];
  limits: string[];
}
const REPORT_SCHEMA = obj({
  title: text('보고서 제목. 짧은 명사구'),
  headline: text('가장 중요한 발견을 숫자와 함께 한 문장으로'),
  summary: list({ type: 'string' }, '세 문장에서 다섯 문장. 한 칸에 한 문장'),
  findings: list(obj({
    title: text('무엇을 찾았는지 한 문장'), detail: text('무엇이, 얼마나, 왜 확인해야 하는지'), severity: { type: 'integer', enum: [1, 2, 3, 4], description: '4 위험, 3 경고, 2 주의, 1 참고' },
    amount_krw: maybe('number', '관련 금액(원). 없으면 null'), evidence: list({ type: 'string' }, "근거 번호. 예: ['E2', 'E5']"), alert_ids: list({ type: 'string' }, '이어지는 알림 번호. 없으면 빈 배열'),
  }), '두 개에서 다섯 개. 중요한 것부터'),
  actions: list(obj({ what: text('할 일 한 문장'), entity_code: text('맡을 법인 코드'), process: { type: ['string', 'null'], enum: [...PROCESSES, null], description: '맡을 업무. 담당자를 찾는 데 쓴다' }, days: { type: 'integer', description: '며칠 안에(영업일). 1에서 30' } }), '담당자와 날짜는 시스템이 채운다'),
  limits: list({ type: 'string' }, '확인하지 못한 것과 이 자료로는 알 수 없는 것'),
});

const bad = (m: string): Error => new Error(m);

/** 보고서를 받아들일지 정한다. 틀린 곳은 모두 모아 한 번에 알려 준다 */
function write(job: Job, raw: Record<string, unknown>, engine: string): AgentReport {
  const { q } = job;
  const r = raw as unknown as ReportInput;
  const wrong: string[] = [];
  const clean = (s: string): string => s.replace(/\s+/g, ' ').trim();
  if (!clean(r.title) || !clean(r.headline)) wrong.push('title과 headline은 비울 수 없습니다.');
  if (r.summary.length < 1 || r.summary.length > 6) wrong.push('summary는 세 문장에서 다섯 문장으로 적어 주세요.');
  if (r.findings.length < 1 || r.findings.length > 6) wrong.push('findings는 두 개에서 다섯 개로 적어 주세요.');
  const known = new Set(q.evidence.map((e) => e.id));
  const cited = [...new Set(r.findings.flatMap((f) => f.alert_ids))];
  const real = new Set(q.env.mart.all<{ id: string }>('SELECT alert_id AS id FROM risk_alerts WHERE alert_id IN (SELECT value FROM json_each(:ids)) AND entity_code IN (SELECT value FROM json_each(:codes))', { ids: JSON.stringify(cited), codes: JSON.stringify(q.codes) }).map((x) => x.id));
  const findings: AgentFinding[] = r.findings.map((f, i) => {
    const gone = f.evidence.filter((e) => !known.has(e));
    if (gone.length) wrong.push(`${i + 1}번째 발견에 적은 근거 번호 가운데 없는 것이 있습니다: ${gone.slice(0, 5).join(', ')}. 지금 있는 근거: ${[...known].join(', ') || '없음'}.`);
    else if (!f.evidence.length) wrong.push(`${i + 1}번째 발견에 근거 번호가 없습니다.`);
    const lost = f.alert_ids.filter((a) => !real.has(a));
    if (lost.length) wrong.push(`${i + 1}번째 발견에 적은 알림 번호 가운데 없는 것이 있습니다: ${lost.slice(0, 5).join(', ')}. get_alerts로 번호를 확인해 주세요.`);
    return finding(clean(f.title), clean(f.detail), f.severity as Severity, f.amount_krw, f.evidence, f.alert_ids);
  });
  const outside = r.actions.filter((a) => !q.codes.includes(a.entity_code));
  if (outside.length) wrong.push(`할 일의 법인 코드 ${outside.map((a) => a.entity_code).join(', ')}는 이번 범위에 없습니다.`);
  const said = [r.title, r.headline, ...r.summary, ...r.limits, ...findings.flatMap((f) => [f.title, f.detail]), ...r.actions.map((a) => a.what)];
  const money = r.findings.flatMap((f) => (f.amount_krw ? [`${Math.round(Math.abs(f.amount_krw))}원`] : []));
  const loose = looseNumbers([...said, ...money], q.evidence, `${job.request.goal} ${q.period.label}`);
  if (loose.length) wrong.push(`다음 숫자는 근거 표에서 찾지 못했습니다: ${loose.slice(0, 12).join(', ')}. 근거에 있는 값으로 고치거나, SQL로 구해 근거를 남기거나, 빼 주세요.`);
  if (wrong.length) throw bad(`보고서를 고쳐서 다시 보내 주세요.\n${wrong.join('\n')}`);
  for (const a of r.actions.slice(0, 6)) q.act(a.entity_code, a.process as ProcessCode | null, Math.min(30, Math.max(1, a.days)), clean(a.what));
  return assemble(job, { title: clean(r.title), headline: clean(r.headline), summary: r.summary.map(clean).filter(Boolean), findings, limits: r.limits.map(clean).filter(Boolean).slice(0, 6) }, engine);
}

function toolsFor(q: Inquiry, done: (input: Record<string, unknown>) => void): LlmTool[] {
  /** 조회 하나를 단계와 근거로 남기고 모델에게는 줄인 표를 준다 */
  const ask = async (tool: string, title: string, why: string | null, sql: string, tell: (n: number) => string, hints?: Parameters<Inquiry['sql']>[1]): Promise<string> =>
    q.step({ tool, title: title.slice(0, 120), detail: why?.slice(0, 300) || null }, async () => {
      const data = await q.sql(sql, hints);
      const n = data.result.rows.length;
      const evidence = n ? q.addEvidence(title.slice(0, 120).replace(/(를|을)? ?(찾|봅|셉|견줍|나눕|읽)[가-힣]*니다[.]?$/, ''), data) : undefined;
      const lost = sqlTables(sql).flatMap((t) => { const { not_received: who } = lostIn(q, t); return who ? [`${t}(${TABLE[t].label}): ${who}`] : []; });
      const gone = lost.length ? { not_received: lost } : {};
      return { value: n ? pack(data, { evidence: evidence!.id, ...gone }) : JSON.stringify({ row_count: 0, note: '맞는 행이 없습니다.', ...gone }), summary: tell(n), evidence };
    });
  /** 표를 살피는 도구도 화면에 단계로 보인다 */
  const quiet = (t: LlmTool, title: (i: Record<string, unknown>) => string): LlmTool => ({ ...t, run: (i) => q.step({ tool: t.name, title: title(i) }, async () => ({ value: await t.run(i), summary: '자료의 모양을 확인했습니다.' })) });
  const codes = (v: unknown): string[] => {
    if (!v) return q.codes;
    if (!q.codes.includes(String(v))) throw bad(`${String(v)} 법인은 이번 범위에 없습니다. 볼 수 있는 법인은 ${q.codes.join(', ')}입니다.`);
    return [String(v)];
  };
  const ENTITY = maybe('string', '법인 코드 하나. 모두 보려면 null');
  const count = (n: number): string => (n ? `${n}건을 찾았습니다.` : '맞는 것이 없습니다.');
  return [
    quiet(listTables(q), () => '어떤 자료가 있는지 봅니다'),
    quiet(describeTable(q), (i) => `${String(i.table)} 표에 무엇이 담겼는지 봅니다`),
    {
      name: 'run_sql', description: '읽기 전용 SQL 한 문장을 실행한다. 결과가 있으면 근거 번호(evidence)가 붙는다. 최대 200행이므로 많으면 묶어서 조회한다.',
      input: obj({ title: TITLE, why: maybe('string', '앞에서 무엇을 보고 이것을 조회하는지 한 문장'), sql: text('SELECT 또는 WITH 한 문장') }),
      run: (i) => ask('run_sql', String(i.title), i.why as string | null, String(i.sql), (n) => (n ? `${n}행을 찾았습니다.` : '맞는 자료가 없습니다.')),
    },
    {
      name: 'get_alerts', description: '이미 탐지된 리스크 알림을 찾는다. 심각도와 발생일이 앞선 것부터 40건까지.',
      input: obj({ title: TITLE, entity_code: ENTITY, process: { type: ['string', 'null'], enum: [...PROCESSES, null], description: Object.entries(PROCESS_NAME).map(([k, v]) => `${k} ${v}`).join(', ') }, indicator_id: maybe('string', '지표나 탐지기 번호. 예: P2P-07'), min_severity: { type: 'integer', enum: [1, 2, 3, 4] }, open_only: { type: 'boolean', description: '끝나지 않은 알림만' }, from: maybe('string', '이 날짜부터 발생한 것만') }),
      run: (i) => ask('get_alerts', String(i.title), null, `SELECT a.alert_id AS 알림번호, a.entity_code AS 법인코드, e.short_name AS 법인, a.indicator_id AS 지표번호, a.indicator_name AS 지표, a.title AS 제목, a.summary AS 설명, ${SEVERITY_SQL('a.severity')} AS 심각도, a.party AS 상대, a.amount_krw AS 관련금액, a.event_date AS 발생일, a.status AS 처리상태
FROM risk_alerts a JOIN entities e ON e.entity_code = a.entity_code WHERE a.entity_code IN ${inList(codes(i.entity_code))} AND a.severity >= ${Number(i.min_severity) || 1}${i.process ? ` AND a.process = ${lit(String(i.process))}` : ''}${i.indicator_id ? ` AND a.indicator_id = ${lit(String(i.indicator_id))}` : ''}${i.open_only ? " AND a.status <> '종결'" : ''}${i.from ? ` AND a.event_date >= ${lit(String(i.from))}` : ''} ORDER BY a.severity DESC, a.event_date DESC, a.alert_id LIMIT 40`, count),
    },
    {
      name: 'get_alert', description: '알림 하나를 자세히 본다. 왜 걸렸는지 근거로 남은 값이 모두 나온다.',
      input: obj({ alert_id: text('알림 번호. 예: A-10326') }),
      run: (i) => q.step({ tool: 'get_alert', title: `알림 ${String(i.alert_id).slice(0, 20)}의 근거를 읽습니다` }, async () => {
        const a = q.env.mart.get<{ title: string; summary: string; evidence: string | null; ref_type: string | null; ref_id: string | null }>('SELECT title, summary, evidence, ref_type, ref_id FROM risk_alerts WHERE alert_id = :id AND entity_code IN (SELECT value FROM json_each(:codes))', { id: String(i.alert_id), codes: JSON.stringify(q.codes) });
        if (!a) throw bad('찾는 알림이 없습니다. get_alerts로 번호를 확인해 주세요.');
        const facts = (JSON.parse(a.evidence ?? '{}') as Evidence).facts ?? [];
        const rows = [['제목', a.title], ['설명', a.summary], ...facts.map((f) => [f.label, /계좌|전화|이메일|IP 주소/.test(f.label) ? maskPii(f.value) : show(f.value, f.format)])] as string[][];
        const data: SqlResult = {
          sql: `SELECT title, summary, evidence FROM risk_alerts WHERE alert_id = ${lit(String(i.alert_id))}`, ms: 0, chart: { type: 'table' },
          result: { columns: ['항목', '값'], rows, truncated: false }, columns: [{ name: '항목', label: '항목', format: 'text' }, { name: '값', label: '값', format: 'text' }],
        };
        const evidence = q.addEvidence(`알림 ${String(i.alert_id)}: ${a.title}`, data);
        return { value: pack(data, { evidence: evidence.id, ref_table: a.ref_type, ref_id: a.ref_id }), summary: a.title, evidence };
      }),
    },
    {
      name: 'get_kri', description: '법인별 월 지표 값과 단계(0 정상, 1 주의, 2 경고, 3 위험)를 본다. indicator_ids를 비우면 비율형 지표 모두를 본다.',
      input: obj({ title: TITLE, indicator_ids: list({ type: 'string' }, "지표 번호. 예: ['O2C-07']. 모두 보려면 빈 배열"), entity_code: ENTITY, months: { type: 'integer', description: '최근 몇 달. 1에서 24' }, only_over: { type: 'boolean', description: '주의 이상만' } }),
      run: (i) => {
        const ids = ((i.indicator_ids as string[]).length ? (i.indicator_ids as string[]) : METRIC_IDS).slice(0, 40);
        const name = (id: string): string => { const m = INDICATOR[id]; return m ? `${m.name}${m.unit ? `(${m.unit})` : ''}` : DETECTOR[id]?.name ?? id; };
        return ask('get_kri', String(i.title), null, `SELECT k.month AS 월, e.short_name AS 법인, k.indicator_id AS 지표번호, CASE k.indicator_id ${ids.map((x) => `WHEN ${lit(x)} THEN ${lit(name(x))}`).join(' ')} END AS 지표, ${VALUE_SQL('k', 2)} AS 값, k.level AS 단계
FROM kri_values k JOIN entities e ON e.entity_code = k.entity_code WHERE k.entity_code IN ${inList(codes(i.entity_code))} AND k.indicator_id IN ${inList(ids)} AND k.month > ${lit(addMonths(monthOf(q.today), -Math.min(24, Math.max(1, Number(i.months) || 1)) - 1))}${i.only_over ? ' AND k.level >= 1' : ''} ORDER BY k.level DESC, k.month DESC, 법인, 지표`, (n) => (n ? `지표 값 ${n}개를 찾았습니다.` : '맞는 지표 값이 없습니다.'), { hints: { 값: { format: 'num' }, 단계: { format: 'int' } } });
      },
    },
    {
      name: 'compare_entities', description: `규모가 다른 법인을 매출이나 지급 1억 원당 금액으로 맞춰 견주고, 다른 법인 평균의 몇 배인지 준다. 항목: ${RATIO_ITEMS.join(', ')}`,
      input: obj({ title: TITLE, items: list({ type: 'string', enum: RATIO_ITEMS }, '견줄 항목. 모두 보려면 빈 배열'), from_month: text('YYYY-MM'), to_month: text('YYYY-MM') }),
      run: (i) => {
        const [a, b] = [String(i.from_month), String(i.to_month)];
        if (![a, b].every((m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m)) || a > b) throw bad("from_month와 to_month는 '2026-09'처럼 적고 앞선 달이 먼저여야 합니다.");
        const items = i.items as string[];
        return ask('compare_entities', String(i.title), null, ratioSql(q.codes, a, b, items.length ? items : RATIO_ITEMS, blindIn(q, q.codes)), (n) => (n ? '법인끼리 견준 값을 구했습니다.' : '견줄 자료가 없습니다.'), { hints: { 일억당금액: { label: '1억 원당 금액', format: 'krw' }, 다른법인평균: { label: '다른 법인 평균', format: 'krw' }, 배수: { label: '다른 법인의 몇 배', format: 'num' } } });
      },
    },
    {
      name: 'make_chart', description: '이미 있는 근거의 제목과 차트를 바꾼다. 보고서에서 이 모양으로 보인다.',
      input: obj({ evidence: text('근거 번호. 예: E3'), title: text('근거의 제목. 짧은 명사구'), chart: CHART_SCHEMA }),
      run: (i) => q.step({ tool: 'make_chart', title: `근거 ${String(i.evidence).slice(0, 8)}의 표를 보기 좋게 다듬습니다` }, async () => {
        const e = q.evidence.find((x) => x.id === i.evidence);
        if (!e) throw bad(`${String(i.evidence)} 근거가 없습니다. 있는 근거는 ${q.evidence.map((x) => x.id).join(', ') || '아직 없습니다'}.`);
        const fit = fitChart(i.chart as Parameters<typeof fitChart>[0], e.data);
        if ('bad' in fit) throw bad(fit.bad);
        e.title = String(i.title).trim().slice(0, 120) || e.title;
        e.data = { ...e.data, chart: fit.chart };
        return { value: '차트를 바꿨습니다.', summary: `'${e.title}'로 정리했습니다.`, evidence: e };
      }),
    },
    {
      name: 'write_report', description: '조사를 끝내고 보고서를 낸다. 근거 번호, 알림 번호, 숫자를 확인해 틀린 곳이 있으면 알려 주니 고쳐서 다시 부른다.', final: true, input: REPORT_SCHEMA,
      run: async (i) => { q.check(); done(i); return '보고서를 저장했습니다.'; },
    },
  ];
}

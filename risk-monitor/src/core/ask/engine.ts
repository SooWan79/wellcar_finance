// 언어 모델 없이 질문 하나에 답한다: 거절할 것 고르기, 해석, 실행, 답 문장, 이어서 물을 것.
import type { Db } from '../db/types.ts';
import type { ResultSet } from '../types.ts';
import type { EntityNode, SqlResult } from '../api/contract.ts';
import { INDICATOR } from '../detect/catalog.ts';
import type { DetectConfig } from '../detect/config.ts';
import type { Ready } from '../detect/ready.ts';
import { int, josa } from '../format.ts';
import { nextPlans, renderQuestion, writeAnswer } from './answer.ts';
import type { AnswerEnv, Near, Total } from './answer.ts';
import { PlanError, chartFor, compile } from './compile.ts';
import { fillTimes, monthNotes } from './complete.ts';
import { explainSqlError } from './execute.ts';
import { Names } from './names.ts';
import { parse } from './parse.ts';
import type { ParseEnv } from './parse.ts';
import { isTime } from './plan.ts';
import type { Plan } from './plan.ts';
import { describeResult } from './present.ts';
import { received } from './received.ts';
import { refuse } from './refuse.ts';
import { DIMS, MEASURES } from './semantic.ts';
import { GuardError } from './sqlguard.ts';
import { samples } from './suggest.ts';
import { Reading, normalize } from './text.ts';

export interface EngineEnv {
  mart: Db;
  today: string;
  /** 이번에 볼 법인 */
  codes: string[];
  /** 볼 수 있는 모든 법인과 볼 수 없는 법인 */
  entities: EntityNode[];
  hidden: EntityNode[];
  /** 범위를 부르는 말 */
  scope: string;
  users: Map<string, string>;
  cfg: () => DetectConfig;
  /** 어느 법인이 어느 표와 열을 받았는지 */
  ready: () => Ready;
  /** 차변이나 대변이 여러 줄이라 계정의 짝마다 나뉜 전표가 있는지 */
  paired: () => boolean;
  /** 가드를 거쳐 실행한다 */
  query(sql: string, maxRows: number): Promise<ResultSet>;
}
export interface Answer {
  sql: string | null;
  data: SqlResult | null;
  text: string;
  followups: string[];
  options?: string[];
  error?: string;
  /** 이어 묻기에 쓴다 */
  plan: Plan | null;
}
export interface Progress { status(text: string): void; sql(sql: string): void; data(d: SqlResult): void }

export const MAX_ROWS = 1000;
const parseEnv = (env: EngineEnv): ParseEnv => ({ mart: env.mart, today: env.today, codes: env.codes, entities: env.entities, hidden: env.hidden });
const answerEnv = (env: EngineEnv): AnswerEnv => ({ today: env.today, scope: env.scope, cfg: env.cfg, names: new Map(env.entities.filter((e) => env.codes.includes(e.entity_code)).map((e) => [e.entity_code, e.short_name])) });
const compileEnv = (env: EngineEnv) => ({ today: env.today, codes: env.codes, users: env.users, cfg: env.cfg, paired: env.paired });

/** 답하지 않는 물음인지. '미래상사 매입액'의 미래를 앞날을 묻는 말로 보지 않게, 자료에 있는 이름은 지우고 다시 본다 */
function barred(q: string, env: EngineEnv, prev: Plan | null): ReturnType<typeof refuse> {
  const t = new Reading(normalize(q));
  if (!refuse(t.s, !!prev?.due)) return null;
  new Names(env.mart, env.codes, env.entities).take(t, false, true);
  return refuse(t.s, !!prev?.due);
}
/** 해석기가 되묻지 않고 답할 수 있는 질문인지 */
export function answerable(q: string, env: EngineEnv, prev: Plan | null = null): Plan | null {
  if (barred(q, env, prev)) return null;
  try {
    const r = parse(q, parseEnv(env), prev);
    if (r.type !== 'plan') return null;
    // 받지 않은 자료를 물으면 되물을 것이므로 권하지 않는다
    compile(received(r.plan, env, compileEnv(env)), compileEnv(env));
    return r.plan;
  } catch (e) { if (e instanceof PlanError) return null; throw e; }
}
/** 권하는 질문은 새로 물어도 이어 물어도 답이 같게 적는다. '전자 직원 수' 뒤의 '올해 퇴직자 명단'은 전자만 보므로 전자를 넣어 권한다. prev는 이어 물을 때 앞 질문이 될 계획 */
function onward(q: string, env: EngineEnv, prev: Plan | null): string | null {
  const sql = (p: Plan | null): string | null => p && compile(p, compileEnv(env)).sql;
  const alone = sql(answerable(q, env));
  const next = prev && answerable(q, env, prev);
  if (!next || sql(next) === alone) return alone && q;
  const said = renderQuestion(next, answerEnv(env));
  return sql(answerable(said, env)) === sql(next) && sql(answerable(said, env, prev)) === sql(next) ? said : null;
}
/** 정말 답할 수 있는 것만 max개까지 모은다 */
function gather(list: string[], from: string[], env: EngineEnv, max: number, not: string[] = [], prev: Plan | null = null): string[] {
  for (const x of from) {
    if (list.length >= max) break;
    const q = onward(x, env, prev);
    if (q && !list.includes(q) && !not.includes(q)) list.push(q);
  }
  return list;
}
const questions = (plans: Plan[], env: EngineEnv, max: number, not?: string[], prev?: Plan | null): string[] => gather([], plans.map((p) => renderQuestion(p, answerEnv(env))), env, max, not, prev);
const fillUp = (list: string[], env: EngineEnv, max: number, near?: string, not?: string[], prev?: Plan | null): string[] => gather(list, samples(env, near), env, max, not, prev);

const reply = (text: string, options: string[], plan: Plan | null = null): Answer => ({ sql: null, data: null, text, followups: [], options: options.slice(0, 4), plan });

/** 답하지 않을 물음이면 까닭과 대신 할 수 있는 것을 돌려준다. 모델이 있어도 먼저 거친다 */
export function refusal(q: string, env: EngineEnv, prev: Plan | null): Answer | null {
  const r = barred(q, env, prev);
  return r && reply(r.message, fillUp(gather([], r.options, env, 3, [], prev), env, 3, undefined, [], prev), prev);
}

export async function answer(question: string, prev: Plan | null, env: EngineEnv, on: Progress): Promise<Answer> {
  const no = refusal(question, env, prev);
  if (no) return no;
  const r = parse(question, parseEnv(env), prev);
  const more = (list: string[], near?: string): string[] => fillUp(list, env, 3, near, [], prev);
  if (r.type === 'define') {
    const m = MEASURES[r.key];
    return { ...reply(`${josa(m.label, '은', '는')} ${m.desc}`, []), options: undefined, followups: more(gather([], [`법인별 ${m.label}`, `월별 ${m.label} 추이`], env, 3, [], prev), m.base), plan: prev };
  }
  if (r.type === 'unknown') {
    const said = [...new Set(r.words)].slice(0, 3).map((w) => `'${w}'`).join(', ');
    // '매입액'처럼 한 낱말뿐이면 권할 질문이 되지 못한다
    const near = r.plan ? questions([r.plan], env, 1, [], prev).filter((q) => q.includes(' ')) : [];
    const options = more(near, r.plan?.base ?? r.near);
    if (r.reason) return reply(r.reason, options, prev);
    if (said) return reply(`${josa(said, '이라는', '라는')} 말을 볼 수 있는 자료에서 찾지 못했습니다. 이름이라면 정확한 이름인지 확인해 주시고, 다른 말로 바꾸어 물어봐 주셔도 됩니다. 아래 질문에는 바로 답할 수 있습니다.`, options, prev);
    return reply(r.plan && prev ? '앞 질문에서 무엇을 바꾸어 볼지 알아듣지 못했습니다. 기간이나 법인, 나누어 볼 기준을 말씀해 주세요.' : '무엇을 보고 싶으신지 알아듣지 못했습니다. 매입, 지급, 매출, 카드, 전표, 재고, 알림처럼 볼 자료와 기간을 함께 적어 주세요.', options, prev);
  }
  let plan = r.plan;
  // 볼 수는 있지만 지금 고른 범위에는 없는 법인
  const { entities } = plan.part ?? plan;
  const inside = entities.filter((c) => env.codes.includes(c));
  if (entities.length > inside.length) {
    const out = entities.filter((c) => !inside.includes(c)).map((c) => env.entities.find((e) => e.entity_code === c)?.short_name ?? c).join(', ');
    if (!inside.length) return reply(`${josa(out, '은', '는')} 지금 고른 범위에 들어 있지 않습니다. 화면 위쪽에서 범위를 넓힌 뒤 다시 물어봐 주세요.`, more(questions([{ ...plan, entities: [], part: undefined, share: undefined }], env, 1, [], prev), plan.base), prev);
    plan = { ...plan, ...(plan.part ? { part: { ...plan.part, entities: inside } } : { entities: inside }), notes: [...plan.notes, `${josa(out, '은', '는')} 지금 고른 범위에 없어 뺐습니다.`] };
  }
  try { return await run(plan, question, env, on); } catch (e) {
    if (e instanceof PlanError) return reply(e.message, more(questions(nextPlans({ ...plan, dims: [], values: [], conds: [] }, env.codes), env, 3, [], prev), plan.base), prev);
    // 지표의 규칙을 다시 돌리기에 자료가 너무 많으면 이미 찾아 둔 알림으로 답한다
    if (plan.base.startsWith('rule:') && (e instanceof GuardError || /시간/.test(explainSqlError(e)))) return run(fromAlerts(plan), question, env, on);
    const why = explainSqlError(e);
    return { ...reply(why, more([], plan.base), prev), error: why };
  }
}

const fromAlerts = (p: Plan): Plan => {
  const name = INDICATOR[p.base.slice(5)].name;
  return { ...p, base: 'risk_alerts', measures: [p.kind === 'agg' && p.measures[0] === 'rule_amount' ? 'alert_amount' : 'alert_count'], dims: p.dims.filter((d) => isTime(d) || d === 'entity'), conds: [], values: [], limits: [], rule: undefined, names: [{ dim: 'indicator', names: [name], say: name }], notes: [...p.notes, '원장을 모두 다시 훑기에는 자료가 많아, 이 지표가 이미 찾아 둔 알림으로 답했습니다. 오래된 거래는 빠져 있을 수 있습니다.'] };
};

async function run(asked: Plan, question: string, env: EngineEnv, on: Progress): Promise<Answer> {
  let plan = received(asked, env, compileEnv(env));
  let c = compile(plan, compileEnv(env));
  on.status('자료를 조회하고 있습니다');
  if (plan.topPct && c.groups) {
    // 몇 %가 몇 곳인지는 세어 보아야 안다. 이어 물으면 다시 센다
    const all = Number((await env.query(c.groups, 1)).rows[0]?.[0] ?? 0);
    const last = plan.dims[plan.dims.length - 1];
    const [noun, unit] = plan.kind === 'list' ? ['', '건'] : [`${DIMS[last].label} `, DIMS[last].unit ?? '개'];
    const n = Math.max(1, Math.round((all * plan.topPct) / 100));
    plan = { ...plan, top: Math.min(n, MAX_ROWS) };
    c = compile(plan, compileEnv(env));
    if (all) plan = { ...plan, notes: [`자료가 있는 ${noun}${int(all)}${unit} 가운데 ${plan.sort === 'asc' ? '하위' : '상위'} ${plan.topPct}%인 ${josa(`${int(n)}${unit}`, '을', '를')} 골랐습니다.${n > MAX_ROWS ? ` 표에는 앞의 ${int(MAX_ROWS)}${unit}만 보여 드립니다.` : ''}`, ...plan.notes] };
  }
  const t0 = performance.now();
  const { result, note } = fillTimes(plan, c, await env.query(c.sql, MAX_ROWS), env);
  const no = plan.base === 'journal_entries' && plan.kind === 'list' ? result.columns.indexOf('je_no') : -1;
  if (no >= 0 && result.rows.some((r) => String(r[no]).endsWith(']'))) note.push('차변이나 대변이 여러 줄인 전표는 계정의 짝마다 한 줄로 나옵니다.');
  const { amountAt } = c;
  const all = amountAt !== undefined && result.rows.length > 0 && result.rows.length < c.limit && !result.truncated;
  const sums = c.totals && !all ? await env.query(c.totals, 1) : null;
  const columns = describeResult(result, c.hints, c.sql);
  const data: SqlResult = { sql: c.sql, result, columns, chart: chartFor(plan, c, result), ms: Math.round(performance.now() - t0) };
  on.sql(c.sql);
  on.data(data);
  const row = sums?.rows[0];
  const total: Total | null = all ? { n: result.rows.length, total: result.rows.every((r) => r[amountAt] == null) ? null : result.rows.reduce((a, r) => a + Number(r[amountAt] ?? 0), 0) } : row ? { n: Number(row[0] ?? 0), total: row[1] == null ? null : Number(row[1]) } : null;
  const near = result.rows.length ? null : await nearest(plan, env);
  // 기준에 맞는 곳이 표보다 많으면 모두 몇 곳인지 따로 센다
  const groups = c.groups && !plan.topPct && result.rows.length >= c.limit ? Number((await env.query(c.groups, 1)).rows[0]?.[0] ?? 0) : undefined;
  const text = writeAnswer({ ...plan, notes: [...note, ...monthNotes(plan, env), ...plan.notes] }, c, result, columns, total, answerEnv(env), near, groups);
  // 찾은 것이 없으면 조건을 푼 질문을 권한다
  const none = !result.rows.length || (!plan.dims.length && result.rows[0].every((v) => !v)) || total?.n === 0;
  const from = none ? { ...plan, conds: [], limits: [], values: [], names: [], ...(plan.kind === 'list' ? { period: null } : {}) } : plan;
  const last = { ...plan, without: asked.without, blank: undefined };
  const not = [question, renderQuestion(last, answerEnv(env))];
  return { sql: c.sql, data, text, followups: fillUp(questions(nextPlans({ ...from, without: asked.without }, env.codes), env, 3, not, last), env, 3, plan.base, not, last), plan: last };
}

/** 기준에 맞는 것이 하나도 없을 때 기준에 가장 가까운 것 하나를 찾는다. '70점 넘는 곳은 없고, 가장 높은 곳은 62점' */
async function nearest(plan: Plan, env: EngineEnv): Promise<Near | null> {
  const l = plan.limits.length === 1 ? plan.limits[0] : null;
  const grouped = l?.on === 'group' || l?.on === 'count';
  if (!l || plan.than || (l.min != null && l.max != null) || (grouped && (plan.compare || plan.share || !plan.dims.length))) return null;
  // 때마다 모은 값은 무엇을 세었는지가 기준에 적혀 있으므로 기준을 0으로 낮추어 둔다
  const p: Plan = { ...plan, limits: plan.lap ? [{ on: l.on, kind: l.kind, min: 0 }] : [], top: 1, topPct: undefined, share: undefined, sort: l.min != null ? 'desc' : 'asc', notes: [], ...(grouped ? {} : { kind: 'list' as const, dims: [] }) };
  try {
    const c = compile(p, compileEnv(env));
    const result = await env.query(c.sql, 1);
    return result.rows.length ? { plan: p, result, cols: describeResult(result, c.hints, c.sql) } : null;
  } catch { return null; }
}

/** 모델이 답한 뒤에도 이어서 물을 것은 해석기가 답할 수 있는 것으로 채운다 */
export function followupsOf(plan: Plan | null, env: EngineEnv, own: string[]): string[] {
  const list = plan ? questions(nextPlans(plan, env.codes), env, 3, [], plan) : gather([], own, env, 3);
  return fillUp(list, env, 3, plan?.base, [], plan);
}

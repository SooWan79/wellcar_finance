// 조사 한 번을 처음부터 끝까지 돌린다. 목표를 읽어 절차와 범위를 정하고, 끝나면 보고서 한 벌로 묶는다.
import type { AgentEvent, AgentReport, EntityNode } from '../api/contract.ts';
import type { ProcessCode } from '../types.ts';
import { TABLE } from '../dict/tables.ts';
import { josa } from '../format.ts';
import { BUILTIN } from '../llm/use.ts';
import { addDays } from '../time.ts';
import { BOOK, BOOKS } from './books/index.ts';
import type { Book } from './books/book.ts';
import { readGoal } from './goal.ts';
import { Inquiry, finding, inList } from './inquiry.ts';
import type { AgentEnv, Draft } from './inquiry.ts';
import { PROCESS_NAME, names } from './say.ts';

export interface Request {
  env: AgentEnv;
  goal: string;
  /** 화면에서 고른 절차. 비우면 목표를 읽어 고른다 */
  book?: string | null;
  /** 고른 범위의 법인과 그 이름 */
  entities: EntityNode[];
  scope: string;
  label: string;
  /** 볼 수 있는 법인 모두. 목표에 적은 법인이 고른 범위 밖일 때 알려 주려고 쓴다 */
  visible?: EntityNode[];
  author: string;
  emit?: (e: AgentEvent) => void;
  signal?: AbortSignal;
}

/** 조사를 시작하기 전에 정한 것 */
export interface Job {
  request: Request;
  q: Inquiry;
  book: Book;
  fields: ProcessCode[];
  scope: string;
  label: string;
  /** 범위와 절차를 어떻게 정했는지. 보고서의 한계에 함께 적는다 */
  notes: string[];
}

export function prepare(r: Request): Job {
  const notes: string[] = [];
  const chosen = r.book ? BOOK[r.book] : undefined;
  // 준비된 목표를 그대로 두었으면 그 안의 말로 기간이나 범위를 다시 정하지 않는다
  const read = chosen && r.goal.trim() === chosen.goal ? { book: chosen.id, fields: [], entities: [], period: null } : readGoal(r.goal, r.entities, r.env.today());
  const book = chosen ?? BOOK[read.book ?? 'overall'];
  if (!chosen && !read.book) {
    const field = read.fields.map((f) => PROCESS_NAME[f]);
    notes.push(field.length ? `이 목표에 맞춰 둔 절차가 없어 종합 점검을 ${names(field, '가지')} 업무로 좁혀 살폈습니다.` : '목표에 꼭 맞는 절차를 찾지 못해 모든 업무를 넓게 보는 종합 점검으로 살폈습니다.');
  }
  const entities = read.entities.length ? r.entities.filter((e) => read.entities.includes(e.entity_code)) : r.entities;
  const outside = r.visible && !read.entities.length ? readGoal(r.goal, r.visible, r.env.today()).entities : [];
  if (outside.length && (!chosen || r.goal.trim() !== chosen.goal)) notes.push(`목표에 적은 ${josa(names(outside.map((c) => r.visible!.find((e) => e.entity_code === c)!.short_name)), '은', '는')} 화면에서 고른 범위 밖이라 보지 않았습니다. 범위를 바꾸고 다시 시작하면 볼 수 있습니다.`);
  const today = r.env.today();
  const period = read.period ?? { from: addDays(today, 1 - book.days), to: today, label: `최근 ${book.days}일` };
  const narrowed = entities.length < r.entities.length;
  return {
    request: r, book, notes, fields: read.fields,
    q: new Inquiry({ env: r.env, entities, period, periodGiven: !!read.period, emit: r.emit, signal: r.signal }),
    scope: entities.length === 1 ? entities[0].entity_code : r.scope, label: narrowed ? names(entities.map((e) => e.entity_name), '곳', 4) : r.label,
  };
}

/** 내장 절차로 끝까지 조사한다. notice는 모델이 도중에 멈춰 이어받았을 때 알릴 말 */
export async function runBook(job: Job, notice: string | null = null): Promise<AgentReport> {
  const { q, book } = job;
  if (notice) job.notes.unshift(notice);
  for (const delta of job.notes) job.request.emit?.({ t: 'text', delta });
  q.plan(book.plan);
  const { label } = TABLE[book.needs];
  const bare = q.env.mart.all<{ code: string }>(`SELECT e.entity_code AS code FROM entities e WHERE e.entity_code IN (SELECT value FROM json_each(:codes)) AND NOT EXISTS (SELECT 1 FROM ${book.needs} t WHERE t.entity_code = e.entity_code)`, { codes: JSON.stringify(q.codes) }).map((x) => x.code);
  if (bare.length === q.codes.length) return assemble(job, await nothing(q, book, label), BUILTIN);
  q.bare = bare;
  const draft = await book.run(q, job.fields);
  for (const s of q.unreceived()) q.limit(s);
  const out = names(bare.map((c) => q.name(c)));
  if (bare.length) q.limit(RESULT(book) ? `${josa(out, '은', '는')} 지표로 점검한 결과가 없어 이 점검에서 빠졌습니다. 알릴 것이 없다는 뜻은 아닙니다.` : `${out}에는 '${label}' 자료가 없어 이 점검에서 빠졌습니다.`);
  return assemble(job, draft, BUILTIN);
}

/** 받은 자료가 아니라 점검한 결과를 모아 쓰는 절차인지. 결과가 없는 까닭은 연결이 아니라 아직 점검하지 않은 것이다 */
const RESULT = (book: Book): boolean => TABLE[book.needs].group === 'RESULT';

/** 볼 자료가 아예 없을 때. '문제가 없다'로 읽히지 않게 따로 답한다 */
async function nothing(q: Inquiry, book: Book, label: string): Promise<Draft> {
  if (RESULT(book)) return unchecked(q, book);
  const r = await q.look<{ 법인: string; 행수: number; 연결: string }>({
    title: `'${label}' 자료가 들어와 있는지 봅니다`, as: `'${label}' 자료의 유무`, chart: { type: 'table' }, hints: { 행수: { label: '자료 행 수', format: 'int' }, 연결: { label: '법인 상태' } },
    sql: `SELECT e.short_name AS 법인, (SELECT count(*) FROM ${book.needs} t WHERE t.entity_code = e.entity_code) AS 행수, e.status AS 연결 FROM entities e WHERE e.entity_code IN ${inList(q.codes)}`,
    tell: (rows) => `${names(rows.map((x) => x.법인))}에 들어온 자료가 없습니다.`,
  });
  const who = names(q.codes.map((c) => q.name(c)));
  return {
    title: book.title, headline: `${who}에는 '${label}' 자료가 없어 살펴볼 것이 없습니다.`,
    summary: [`이 점검은 '${label}' 자료를 바탕으로 하는데, ${who}에는 아직 한 건도 들어와 있지 않습니다.`, '문제가 없다는 뜻이 아니라 아직 알 수 없다는 뜻입니다.', '이 업무를 하지 않는 법인이라면 그대로 두어도 됩니다.'],
    findings: [finding(`${who}에 '${label}' 자료가 없습니다`, '데이터 연결 화면에서 이 법인의 연결과 마지막 수집을 확인해 주세요. 자료가 들어오면 같은 점검을 다시 돌릴 수 있습니다.', 1, null, r.ids)],
  };
}

/** 지표로 점검한 결과가 아직 없을 때 */
async function unchecked(q: Inquiry, book: Book): Promise<Draft> {
  const r = await q.look<{ 법인: string; 점검결과: number; 상태: string }>({
    title: '지표로 점검한 결과가 있는지 봅니다', as: '법인마다 점검한 결과', chart: { type: 'table' }, hints: { 점검결과: { label: '점검한 지표 값', format: 'int' }, 상태: { label: '법인 상태' } },
    sql: `SELECT e.short_name AS 법인, (SELECT count(*) FROM ${book.needs} t WHERE t.entity_code = e.entity_code) AS 점검결과, e.status AS 상태 FROM entities e WHERE e.entity_code IN ${inList(q.codes)}`,
    tell: (rows) => `${josa(names(rows.map((x) => x.법인)), '은', '는')} 점검한 결과가 없습니다.`,
  });
  const who = names(q.codes.map((c) => q.name(c)));
  return {
    title: book.title, headline: `${josa(who, '은', '는')} 지표로 점검한 결과가 없어 정리할 것이 없습니다.`,
    summary: [`이 보고서는 지표로 점검한 결과를 모아 쓰는데, ${josa(who, '은', '는')} 아직 그 결과가 없습니다.`, '문제가 없다는 뜻이 아니라 아직 알 수 없다는 뜻입니다.', '탐지 엔진 화면에서 점검을 마치면 같은 보고서를 다시 만들 수 있습니다.'],
    findings: [finding(`${josa(who, '을', '를')} 점검한 결과가 없습니다`, '자료를 수집하고 리스크 Pool을 정한 법인이면 탐지 엔진 화면에서 바로 점검할 수 있습니다. 준비 중인 법인은 법인 관리 화면에서 운영을 시작해야 점검합니다.', 1, null, r.ids)],
  };
}

export function assemble(job: Job, d: Draft, engine: string): AgentReport {
  const { q, request: r } = job;
  return {
    id: r.env.newId('RPT'), title: d.title, goal: r.goal.trim(), scope: job.scope, scope_label: job.label, engine, created_at: r.env.now(), author: r.author,
    headline: d.headline, summary: d.summary.filter(Boolean).join(' ') || BLIND, findings: [...d.findings].sort((a, b) => b.severity - a.severity),
    actions: q.actions, limits: [...job.notes, ...q.limits, ...(d.limits ?? [])], evidence: q.evidence, steps: q.steps,
  };
}

/** 볼 수 있는 것이 하나도 없어 요약할 말이 없을 때 */
const BLIND = '이 점검에 필요한 자료를 거의 받지 않아 답할 수 있는 것이 없었습니다. 문제가 없다는 뜻이 아니라 아직 알 수 없다는 뜻입니다.';

export { BOOKS };

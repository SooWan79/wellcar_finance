// 조사 한 번의 기록장. 조회할 때마다 단계와 근거를 남기고 화면에 흘려보낸다.
// 내장 절차와 언어 모델이 함께 쓴다. 조회는 모두 ctx.query(가드)를 거치므로 볼 수 있는 법인 밖으로 나가지 못한다.
import type { AppContext } from '../context.ts';
import type { AgentEvent, AgentEvidence, AgentFinding, AgentReport, AgentStep, EntityNode, ResultColumn, SqlResult } from '../api/contract.ts';
import type { ChartSpec, ProcessCode, Severity } from '../types.ts';
import type { Row, SqlValue } from '../db/types.ts';
import { LlmError } from '../llm/types.ts';
import { explainSqlError } from '../ask/execute.ts';
import { runSql } from '../ask/present.ts';
import { maskPii } from '../db/functions.ts';
import { TABLES } from '../dict/tables.ts';
import { dateKo, josa } from '../format.ts';
import { addDays, isWeekend } from '../time.ts';

/** 조사에 필요한 만큼의 실행 환경. 데모 자료를 만들 때는 앱 없이 이것만 채워 부른다 */
export type AgentEnv = Pick<AppContext, 'mart' | 'sys' | 'now' | 'today' | 'newId' | 'query'>;

export interface Period { from: string; to: string; label: string }

/** 근거 표 하나에 담는 최대 행 */
export const EVIDENCE_ROWS = 200;

export interface LookOptions<T extends Row> {
  tool?: string;
  /** 지금 하는 일. 사람이 하는 말로 */
  title: string;
  /** 왜 이것을 보는지. 앞 단계에서 무엇을 보고 정했는지 */
  why?: string;
  sql: string;
  /** 화면에 보일 근거의 제목 */
  as: string;
  /** 다음 단계에 쓰려고 함께 꺼낸 열. 근거 표에서는 뺀다 */
  keys?: string[];
  chart?: ChartSpec;
  hints?: Record<string, Partial<Omit<ResultColumn, 'name'>>>;
  /** 계좌번호나 전화번호가 같은지 맞춰 볼 때만 켠다. 가린 값끼리는 다른 계좌도 같아 보이기 때문이다. 결과에는 그 값을 꺼내지 않는다 */
  exact?: boolean;
  /** 무엇을 알았는지 한 문장 */
  tell: (rows: T[]) => string;
}
export interface Look<T extends Row> { id: string; ids: string[]; rows: T[]; ok: boolean; truncated: boolean }

export interface Draft {
  title: string;
  headline: string;
  summary: string[];
  findings: AgentFinding[];
  limits?: string[];
}

export const lit = (v: SqlValue): string => (v == null ? 'NULL' : typeof v === 'number' ? String(v) : `'${v.replace(/\0/g, '').replace(/'/g, "''")}'`);
export const inList = (v: string[]): string => `(${v.length ? v.map(lit).join(', ') : 'NULL'})`;

export class Inquiry {
  readonly env: AgentEnv;
  readonly entities: EntityNode[];
  readonly codes: string[];
  readonly period: Period;
  /** 목표에 기간이 적혀 있었는지. 아니면 절차마다 알맞은 기간을 쓴다 */
  readonly periodGiven: boolean;
  readonly steps: AgentStep[] = [];
  readonly evidence: AgentEvidence[] = [];
  readonly actions: AgentReport['actions'] = [];
  readonly limits: string[] = [];
  private readonly emit: (e: AgentEvent) => void;
  private readonly signal: AbortSignal | undefined;

  constructor(o: { env: AgentEnv; entities: EntityNode[]; period: Period; periodGiven: boolean; emit?: (e: AgentEvent) => void; signal?: AbortSignal }) {
    this.env = o.env;
    this.entities = o.entities;
    this.codes = o.entities.map((e) => e.entity_code);
    this.period = o.period;
    this.periodGiven = o.periodGiven;
    this.emit = o.emit ?? (() => {});
    this.signal = o.signal;
  }

  get today(): string { return this.env.today(); }
  /** 볼 법인이 하나뿐이면 법인끼리 견주는 말을 쓰지 않는다 */
  get single(): boolean { return this.codes.length === 1; }
  name(code: string): string { return this.entities.find((e) => e.entity_code === code)?.short_name ?? code; }
  day(s: string | null | undefined): string { return dateKo(s, this.today); }
  /** 기간 조건. 일시 열에도 날짜 열에도 맞는다 */
  within(col: string, p: Period = this.period): string { return `${col} >= ${lit(p.from)} AND ${col} < ${lit(addDays(p.to, 1))}`; }

  check(): void { if (this.signal?.aborted) throw new LlmError('cancelled', '중단했습니다.'); }
  plan(steps: string[]): void { this.emit({ t: 'plan', steps }); }

  /** 단계 하나를 돌리고 시작과 끝을 알린다 */
  async step<T>(o: { tool: string; title: string; detail?: string | null }, work: () => Promise<{ value: T; summary: string; evidence?: AgentEvidence }>): Promise<T> {
    this.check();
    const step: AgentStep = { id: this.steps.length + 1, tool: o.tool, title: o.title, detail: o.detail ?? null, summary: null, ms: null, state: 'running' };
    this.steps.push(step);
    this.emit({ t: 'step', step: { ...step } });
    const t0 = performance.now();
    const end = (state: AgentStep['state'], summary: string, evidence?: AgentEvidence): void => {
      Object.assign(step, { state, summary, ms: Math.round(performance.now() - t0) });
      this.emit({ t: 'step', step: { ...step }, ...(evidence ? { evidence } : {}) });
    };
    try {
      const r = await work();
      this.check();
      end('done', r.summary, r.evidence);
      return r.value;
    } catch (e) {
      end('error', e instanceof LlmError ? e.message : explainSqlError(e));
      throw e;
    }
  }

  addEvidence(title: string, data: SqlResult): AgentEvidence {
    const e: AgentEvidence = { id: `E${this.evidence.length + 1}`, title, data };
    this.evidence.push(e);
    return e;
  }

  /** 가드를 거쳐 조회한다. 개인정보는 언제나 가린다. 보고서를 보는 사람의 권한이 만든 사람보다 낮을 수 있기 때문이다 */
  async sql(sql: string, o: { chart?: ChartSpec; hints?: LookOptions<Row>['hints']; exact?: boolean } = {}): Promise<SqlResult> {
    const r = await runSql(this.env as AppContext, sql, { codes: this.codes, pii: o.exact ?? false, maxRows: EVIDENCE_ROWS }, o.chart, o.hints);
    const secret = o.exact ? r.result.columns.map((c, i) => (PII.has(c) ? i : -1)).filter((i) => i >= 0) : [];
    if (secret.length) for (const row of r.result.rows) for (const i of secret) row[i] = maskPii(row[i]);
    return r;
  }

  /** 조회 한 번이 한 단계다. 틀린 단계는 기록만 남기고 다음으로 넘어간다 */
  async look<T extends Row>(o: LookOptions<T>): Promise<Look<T>> {
    try {
      return await this.step({ tool: o.tool ?? 'run_sql', title: o.title, detail: o.why }, async () => {
        const data = await this.sql(o.sql, o);
        const rows = data.result.rows.map((r) => Object.fromEntries(data.result.columns.map((c, i) => [c, r[i]])) as T);
        const shown = without(data, o.keys ?? []);
        const evidence = rows.length ? this.addEvidence(o.as, shown) : undefined;
        if (data.result.truncated) this.limit(`'${o.as}' 표에는 앞의 ${EVIDENCE_ROWS}행만 담았습니다.`);
        return { value: { id: evidence?.id ?? '', ids: evidence ? [evidence.id] : [], rows, ok: true, truncated: data.result.truncated }, summary: o.tell(rows), evidence };
      });
    } catch (e) {
      if (e instanceof LlmError) throw e;
      this.limit(`${josa(`'${o.as}'`, '은', '는')} 조회하지 못했습니다. 이 항목에 문제가 없다는 뜻이 아니므로 따로 확인해야 합니다.`);
      return { id: '', ids: [], rows: [], ok: false, truncated: false };
    }
  }

  limit(s: string): void { if (!this.limits.includes(s)) this.limits.push(s); }

  /** 할 일을 더한다. 담당자는 그 법인의 리스크 Pool에서 그 업무를 맡은 사람이다 */
  act(code: string, process: ProcessCode | null, days: number, what: string): void {
    this.actions.push({ what, who: this.owner(code, process), when: `${this.day(this.due(code, days))}까지` });
  }

  owner(code: string, process: ProcessCode | null): string {
    const r = this.env.sys.get<{ name: string; title: string | null }>(`SELECT u.name, u.title FROM pool_items p JOIN users u ON u.id = p.owner_id AND u.active = 1
      WHERE p.entity_code = :code AND p.status = '적용' GROUP BY p.owner_id ORDER BY sum(p.risk_id LIKE :like) DESC, count(*) DESC, p.owner_id LIMIT 1`, { code, like: `R-${process ?? ''}-%` })
      ?? this.env.sys.get<{ name: string; title: string | null }>("SELECT name, title FROM users WHERE active = 1 AND role IN ('risk', 'admin') AND scope LIKE '%\"*\"%' ORDER BY role DESC, id LIMIT 1");
    return r ? (r.title ? `${r.name} (${r.title})` : r.name) : `${this.name(code)} 담당자`;
  }

  /** 그 나라의 휴일과 주말을 뺀 며칠 뒤 */
  due(code: string, days: number): string {
    const country = this.entities.find((e) => e.entity_code === code)?.country ?? 'KR';
    const off = new Set(this.env.mart.all<{ d: string }>('SELECT holiday_date AS d FROM holidays WHERE country = :country AND holiday_date > :today AND holiday_date <= :end', { country, today: this.today, end: addDays(this.today, 60) }).map((r) => r.d));
    let d = this.today;
    for (let left = days; left > 0;) { d = addDays(d, 1); if (!isWeekend(d) && !off.has(d)) left -= 1; }
    return d;
  }

  /** 원장의 건이나 지표로 이어지는 알림 번호. 열린 것을 먼저 준다 */
  alertIds(o: { refs?: { table: string; entity: string; id: string }[]; indicators?: string[]; entity?: string; since?: string; limit?: number }): string[] {
    const refs = (o.refs ?? []).filter((r) => this.codes.includes(r.entity));
    if (o.refs && !refs.length) return [];
    const from = o.refs
      ? "json_each(:refs) j JOIN risk_alerts a ON a.ref_type = json_extract(j.value, '$.table') AND a.ref_id = json_extract(j.value, '$.id') AND a.entity_code = json_extract(j.value, '$.entity')"
      : 'risk_alerts a';
    return this.env.mart.all<{ id: string }>(`SELECT DISTINCT a.alert_id AS id, a.status = '종결' AS closed, a.severity FROM ${from}
      WHERE a.entity_code IN (SELECT value FROM json_each(:codes)) ${o.indicators ? 'AND a.indicator_id IN (SELECT value FROM json_each(:indicators))' : ''} ${o.since ? 'AND a.event_date >= :since' : ''}
      ORDER BY closed, a.severity DESC, a.event_date DESC, a.alert_id LIMIT :limit`,
    { refs: JSON.stringify(refs), indicators: JSON.stringify(o.indicators ?? []), codes: JSON.stringify(o.entity ? this.codes.filter((c) => c === o.entity) : this.codes), since: o.since, limit: o.limit ?? 12 }).map((r) => r.id);
  }
}

/** 데이터 사전에서 개인정보로 정한 열 이름 */
const PII = new Set(TABLES.flatMap((t) => t.columns.filter((c) => c.pii).map((c) => c.name)));

function without(d: SqlResult, keys: string[]): SqlResult {
  const keep = d.result.columns.map((c, i) => (keys.includes(c) ? -1 : i)).filter((i) => i >= 0);
  if (keep.length === d.result.columns.length) return d;
  const columns = keep.map((i) => d.columns[i]);
  return { ...d, columns, result: { ...d.result, columns: keep.map((i) => d.result.columns[i]), rows: d.result.rows.map((r) => keep.map((i) => r[i])) } };
}

export const finding = (title: string, detail: string, severity: Severity, amount: number | null, evidence: string[], alertIds: string[] = []): AgentFinding =>
  ({ title, detail, severity, amount_krw: amount == null ? null : Math.round(amount), evidence: [...new Set(evidence.filter(Boolean))], alertIds });

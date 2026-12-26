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
import { TABLE, TABLES } from '../dict/tables.ts';
import { lacking, sourcesIn } from '../detect/ready.ts';
import type { Ready } from '../detect/ready.ts';
import { dateKo, int, josa } from '../format.ts';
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
  /**
   * 이 단계가 답하려면 한 건이라도 받았어야 하는 자료. '표'나 '표.열'로 적고, 하나만 있으면 되는 것은 '|'로 잇는다(지표의 needs와 같다).
   * 받은 적이 없는 법인은 이 단계에서 빼고, 모두 그러면 조회하지 않는다. 받지 않은 것의 0건을 '없다'고 말하지 않으려는 것이다
   */
  needs?: string[];
  /**
   * 한 단계가 함께 보는 것과 저마다 받았어야 하는 자료. 이름은 보고서의 한계에 그대로 적힌다. 받지 않은 것만 보지 못했다고 적고 나머지는 본다.
   * needs가 없으면 여기 적은 것을 하나도 볼 수 없을 때만 조회하지 않는다
   */
  parts?: Record<string, string[]>;
  /** 이 단계가 보는 법인. 적지 않으면 조사 범위 전부다 */
  of?: string[];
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
/** ok가 false면 보지 못한 것이다. rows가 비어 있어도 '없다'고 적지 않는다. what은 그때 받지 않은 자료의 이름이고, partial은 일부 법인만 보았다는 뜻이다 */
export interface Look<T extends Row> { id: string; ids: string[]; rows: T[]; ok: boolean; truncated: boolean; what?: string; partial?: boolean }
/** 일부 법인만 받은 자료로 '없다'고 말할 때 그 앞에 붙인다 */
const AMONG = '자료를 받은 법인에서는 ';

export interface Draft {
  title: string;
  headline: string;
  summary: string[];
  findings: AgentFinding[];
  limits?: string[];
}

/** 보지 못한 까닭. 받지 않은 것과 조회하지 못한 것을 가려 적는다 */
export const because = (...looks: { what?: string }[]): string => {
  const what = [...new Set(looks.flatMap((x) => x.what?.split(', ') ?? []))].join(', ');
  return what ? `${josa(what, '을', '를')} 받지 않아` : '조회하지 못해';
};
/** 이으면 볼 수 있다는 안내 */
export const LINKABLE = '원천에 있는 값이면 데이터 연결 화면에서 이어 두면 다음부터 볼 수 있습니다.';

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
  /** 이 점검의 바탕이 되는 자료가 아예 없는 법인. 보고서의 한계에 따로 적으므로 단계마다 다시 말하지 않는다 */
  bare: string[] = [];
  /** 받지 않은 자료마다 그 때문에 보지 못한 것 */
  private readonly unseen = new Map<string, Set<string>>();
  /** 일부 법인만 받지 않은 자료 */
  private readonly partly = new Map<string, Set<string>>();
  private received: Ready | undefined;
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
  async sql(sql: string, o: { chart?: ChartSpec; hints?: LookOptions<Row>['hints']; exact?: boolean } = {}, codes = this.codes): Promise<SqlResult> {
    const r = await runSql(this.env as AppContext, sql, { codes, pii: o.exact ?? false, maxRows: EVIDENCE_ROWS }, o.chart, o.hints);
    const secret = o.exact ? r.result.columns.map((c, i) => (PII.has(c) ? i : -1)).filter((i) => i >= 0) : [];
    if (secret.length) for (const row of r.result.rows) for (const i of secret) row[i] = maskPii(row[i]);
    return r;
  }

  /** 어느 법인이 무엇을 받았는지. 조사하는 동안은 한 번만 읽는다 */
  get ready(): Ready { return (this.received ??= sourcesIn(this.env).ready); }
  /** 그 법인이 한 번도 받지 않은 자료의 이름. 표가 없으면 표만, 표는 있는데 열이 통째로 비었으면 열을 적는다 */
  private lacks(needs: string[], code: string): string[] {
    const { ready } = this;
    const tables = needs.flatMap((x) => { const all = [...new Set(x.split('|').map((one) => one.split(/[.@]/)[0]))]; return all.some((t) => ready(t, code)) ? [] : all.slice(0, 1); });
    return [...new Set([...tables.map((t) => `${TABLE[t].label} 자료`), ...lacking(needs.filter((x) => x.includes('.')), ready, code).columns])];
  }
  /** 이 자료를 모두 받은 법인. 하나라도 받은 적이 없는 법인에서 0건은 '없다'가 아니라 '모른다'이다 */
  having(...needs: string[]): string[] { return this.codes.filter((c) => !this.lacks(needs, c).length); }

  /** 이 자료를 받은 법인만 남긴다. 나머지는 as를 보지 못한 것으로 적어 두었다가 보고서의 한계에 쓴다. what은 아무도 받지 않았을 때 그 자료의 이름, partial은 일부만 받았다는 뜻 */
  able(needs: string[], as: string, of = this.codes): { codes: string[]; what: string; partial: boolean } {
    const lost = new Map(of.map((c) => [c, this.lacks(needs, c)] as const).filter(([, what]) => what.length));
    const codes = this.codes.filter((c) => !lost.has(c));
    const told = [...lost].filter(([c]) => !this.bare.includes(c));
    if (!told.length || told.length < of.filter((c) => !this.bare.includes(c)).length) {
      for (const [c, what] of told) this.partly.set(c, new Set([...(this.partly.get(c) ?? []), ...what]));
      return { codes, what: '', partial: told.length > 0 };
    }
    // 표는 있는데 열만 없는 법인의 까닭이 더 도움이 된다
    const what = told.map(([, x]) => x).sort((a, b) => Number(b.some((x) => !x.endsWith(' 자료'))) - Number(a.some((x) => !x.endsWith(' 자료'))))[0].join(', ');
    this.unseen.set(what, (this.unseen.get(what) ?? new Set()).add(as));
    return { codes: [], what, partial: false };
  }

  /** '없다'고 말하기 전에 붙이는 말. 일부 법인만 받은 자료로 본 것이면 그렇다고 밝힌다. 단계의 결과나, 그 문장이 기대는 자료를 넘긴다 */
  among(x: { partial?: boolean } | string[]): string {
    if (!Array.isArray(x)) return x.partial ? AMONG : '';
    const of = this.codes.filter((c) => !this.bare.includes(c));
    const got = of.filter((c) => !this.lacks(x, c).length).length;
    return got && got < of.length ? AMONG : '';
  }

  /** 받지 않은 자료 때문에 보지 못한 것을 까닭마다 한 줄로 적는다 */
  unreceived(): string[] {
    const who = new Map<string, string[]>();
    for (const [code, what] of this.partly) { const k = [...what].join(', '); who.set(k, [...(who.get(k) ?? []), this.name(code)]); }
    return [
      ...[...this.unseen].map(([what, list]) => `${josa(what, '을', '를')} 받지 않아 ${josa([...list].map((x) => `'${x}'`).join(', '), '은', '는')} 확인하지 못했습니다. 문제가 없다는 뜻은 아닙니다.`),
      ...[...who].map(([what, list]) => `${josa(list.join(', '), '은', '는')} ${josa(what, '을', '를')} 받지 않아, 그 자료로 보는 항목에서 뺐습니다.`),
    ];
  }

  /** 찾은 것이 없을 때의 근거. 무엇을 얼마나 보았는지 법인마다 센다. where는 t로 적는다. 그 기간의 것이 없으면 rows는 비고, 지금까지 받은 것을 근거로 남긴다 */
  async count(table: string, title: string, as: string, where: string): Promise<Look<{ 법인: string; 건수: number }>> {
    const of = (t: string, a: string, cond: string, none: string) => this.look<{ 법인: string; 건수: number }>({
      title: t, as: a, chart: { type: 'table' }, hints: { 건수: { format: 'int' } },
      sql: `SELECT e.short_name AS 법인, count(*) AS 건수 FROM ${table} t JOIN entities e ON e.entity_code = t.entity_code WHERE ${cond} GROUP BY t.entity_code ORDER BY 건수 DESC, 법인`,
      tell: (r) => (r.length ? `모두 ${int(r.reduce((x, y) => x + y.건수, 0))}건입니다.` : none),
    });
    const got = await of(title, as, where, '이 기간의 자료가 없습니다.');
    if (got.rows.length) return got;
    return { ...got, ids: (await of('지금까지 받은 자료를 셉니다', `지금까지 받은 ${TABLE[table].label}`, '1 = 1', '받은 자료가 없습니다.')).ids };
  }

  /** 조회 한 번이 한 단계다. 틀린 단계는 기록만 남기고 다음으로 넘어간다 */
  async look<T extends Row>(o: LookOptions<T>): Promise<Look<T>> {
    const main = this.able(o.needs ?? [], o.as, o.of);
    const parts = main.what ? [] : Object.entries(o.parts ?? {}).map(([as, needs]) => this.able(needs, as, (o.of ?? this.codes).filter((c) => main.codes.includes(c))));
    const blind = !o.needs && parts.length > 0 && parts.every((p) => p.what);
    const what = main.what || (blind ? [...new Set(parts.map((p) => p.what))].join(', ') : '');
    if (what) return await this.step({ tool: o.tool ?? 'run_sql', title: o.title, detail: o.why }, async () => ({ value: { id: '', ids: [], rows: [], ok: false, truncated: false, what }, summary: `${josa(what, '을', '를')} 받지 않아 보지 못했습니다.` }));
    const codes = o.needs || !parts.length ? main.codes : this.codes.filter((c) => parts.some((p) => p.codes.includes(c)));
    const partial = o.needs ? main.partial : parts.some((p) => p.partial);
    try {
      return await this.step({ tool: o.tool ?? 'run_sql', title: o.title, detail: o.why }, async () => {
        const data = await this.sql(o.sql, o, codes);
        const rows = data.result.rows.map((r) => Object.fromEntries(data.result.columns.map((c, i) => [c, r[i]])) as T);
        const shown = without(data, o.keys ?? []);
        const evidence = rows.length ? this.addEvidence(o.as, shown) : undefined;
        if (data.result.truncated) this.limit(`'${o.as}' 표에는 앞의 ${EVIDENCE_ROWS}행만 담았습니다.`);
        return { value: { id: evidence?.id ?? '', ids: evidence ? [evidence.id] : [], rows, ok: true, truncated: data.result.truncated, partial }, summary: `${rows.length ? '' : this.among({ partial })}${o.tell(rows)}`, evidence };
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

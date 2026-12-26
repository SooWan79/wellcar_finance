// 리스크 알림 처리: 상태 바꾸기, 의견과 소명, 담당자, 여러 건 한꺼번에, 직접 등록
import type { AppContext } from '../context.ts';
import { badRequest, conflict } from '../context.ts';
import type { EntityNode } from '../api/contract.ts';
import type { AlertStatus, Evidence, Fact, ProcessCode, Severity, User, Verdict } from '../types.ts';
import { allowedCodes } from '../scope.ts';
import { DUE_DAYS, refreshScores } from '../detect/engine.ts';
import { parseRef } from '../detect/refs.ts';
import { TABLE, hasEntity } from '../dict/tables.ts';
import { dateKo, josa } from '../format.ts';
import { addDays } from '../time.ts';
import { checkDate, findAlert, readEvidence } from './alerts.ts';
import { ANSWER_DAYS, NEXT, STATUS_TEXT } from './flow.ts';
import type { RelayMeta, StatusMeta } from './flow.ts';
import { addEvent, createAlert } from './new-alert.ts';
import { notifyUsers, usersFor } from './notify.ts';
import type { NewNotice } from './notify.ts';
import { findUser } from './users.ts';

/** 한 번에 처리할 수 있는 건수 */
export const BULK_MAX = 200;

type HumanVerdict = Exclude<Verdict, '조건해소'>;
export interface StatusChange { status: AlertStatus; verdict?: HumanVerdict | null; note?: string | null; due_date?: string | null }

interface Target { alert_id: string; entity_code: string; source: string; indicator_id: string; severity: Severity; status: AlertStatus; title: string; assignee_id: string | null; evidence: string }
const TARGET = 'SELECT alert_id, entity_code, source, indicator_id, severity, status, title, assignee_id, evidence FROM risk_alerts';

/** 바꾼 뒤에 보낼 소식. 여러 건을 한꺼번에 처리하면 사람마다 묶어 보낸다 */
interface Mail { to: string; kind: '배정' | '소명요청' | '소명'; a: Target; due?: string }

// ───────────── 조건 확인 ─────────────

/** 지금 상태와 상관없이 지켜야 하는 것 */
function checkChange(ctx: AppContext, c: StatusChange): void {
  if (c.status === '종결') {
    if (!c.verdict) throw badRequest('종결하려면 정탐, 오탐, 예외승인 가운데 하나를 골라 주세요.');
    if (c.verdict !== '정탐' && !c.note) throw badRequest(`${josa(c.verdict, '으로', '로')} 종결하려면 이유를 적어 주세요.`);
    if (c.due_date) throw badRequest('종결할 때는 기한을 정할 수 없습니다.');
  } else if (c.verdict) throw badRequest('정탐, 오탐, 예외승인은 종결할 때만 고를 수 있습니다.');
  if (c.due_date) {
    checkDate(c.due_date, '기한을');
    if (c.due_date < ctx.today()) throw badRequest('기한은 오늘이거나 오늘보다 뒤여야 합니다.');
    if (c.due_date > addDays(ctx.today(), 365)) throw badRequest('기한은 1년 안으로 정해 주세요.');
  }
}

function moved(now: AlertStatus): never {
  throw conflict(`그사이 다른 사람이 처리해 지금은 '${now}' 상태입니다. 내용을 다시 확인한 뒤 처리해 주세요.`);
}

// ───────────── 한 건 바꾸기(트랜잭션 안에서 부른다) ─────────────

/** 이 알림을 소명요청으로 옮긴 사람. 이력에는 이름만 남아 이름으로 찾는다 */
function askersOf(ctx: AppContext, a: Target): string[] {
  const name = ctx.mart.get<{ actor: string }>("SELECT actor FROM alert_events WHERE alert_id = :id AND kind = '상태변경' AND json_extract(meta, '$.to') = '소명요청' ORDER BY event_id DESC LIMIT 1", { id: a.alert_id })?.actor;
  const people = usersFor(ctx, a.entity_code);
  const same = people.filter((u) => u.name === name);
  const holder = people.filter((u) => u.id === a.assignee_id);
  return (same.length ? same : holder.length ? holder : people.filter((u) => u.role === 'risk')).map((u) => u.id);
}
/** 소명을 받을 사람. 담당자가 없거나 요청한 본인이거나 이제 이 법인을 맡을 수 없는 사람이면 그 법인의 담당자들에게 간다 */
function answerersOf(ctx: AppContext, a: Target, user: User): string[] {
  const others = usersFor(ctx, a.entity_code).filter((u) => u.id !== user.id);
  if (a.assignee_id && others.some((u) => u.id === a.assignee_id)) return [a.assignee_id];
  const local = others.filter((u) => u.role === 'entity');
  return (local.length ? local : others).map((u) => u.id);
}

function move(ctx: AppContext, user: User, a: Target, c: StatusChange): Mail[] {
  const now = ctx.now();
  const closing = c.status === '종결';
  const due = closing ? null : c.due_date ?? (c.status === '소명요청' ? addDays(ctx.today(), ANSWER_DAYS) : a.status === '종결' ? addDays(ctx.today(), DUE_DAYS[a.severity]) : null);
  // 서버에서는 탐지가 다른 연결로 함께 돈다. 읽은 뒤에 상태가 바뀌었으면 덮어쓰지 않는다
  const { changes } = ctx.mart.run(`UPDATE risk_alerts SET status = :to, verdict = :verdict, closed_at = :closed, updated_at = :now${due ? ', due_date = :due' : ''} WHERE alert_id = :id AND status = :from`,
    { id: a.alert_id, from: a.status, to: c.status, verdict: closing ? c.verdict : null, closed: closing ? now : null, now, due });
  if (!changes) moved(ctx.mart.get<{ status: AlertStatus }>('SELECT status FROM risk_alerts WHERE alert_id = :id', { id: a.alert_id })?.status ?? a.status);
  addEvent(ctx, a, user.name, '상태변경', c.note || STATUS_TEXT[c.status], { from: a.status, to: c.status, ...(closing && c.verdict ? { verdict: c.verdict } : {}) } satisfies StatusMeta);
  if (c.status === '소명요청') return answerersOf(ctx, a, user).map((to) => ({ to, kind: '소명요청', a, due: due ?? undefined }));
  if (c.status === '소명완료') return askersOf(ctx, a).filter((id) => id !== user.id).map((to) => ({ to, kind: '소명', a }));
  return [];
}

function comment(ctx: AppContext, user: User, a: Target, kind: '의견' | '소명', note: string, relay?: NewComment['relay']): void {
  addEvent(ctx, a, user.name, kind, note, kind === '소명' && relay ? { relayed: true, from: relay.from ?? null } satisfies RelayMeta : undefined);
  ctx.mart.run('UPDATE risk_alerts SET updated_at = :now WHERE alert_id = :id', { now: ctx.now(), id: a.alert_id });
}

function handOver(ctx: AppContext, user: User, a: Target, to: Pick<User, 'id' | 'name'> | null): Mail[] {
  ctx.mart.run('UPDATE risk_alerts SET assignee_id = :to, updated_at = :now WHERE alert_id = :id', { id: a.alert_id, to: to?.id ?? null, now: ctx.now() });
  addEvent(ctx, a, user.name, '배정', to ? `담당자를 ${josa(to.name, '으로', '로')} 정했습니다.` : '담당자를 비웠습니다.');
  a.assignee_id = to?.id ?? null;
  return to && to.id !== user.id ? [{ to: to.id, kind: '배정', a }] : [];
}

// ───────────── 바꾼 뒤에 할 일 ─────────────

/** 사람이 내린 판단을 AI 탐지기가 배우게 남긴다. 다시 열면 거둔다. 엔진은 정탐이면 점수를 올리고 오탐이면 내리므로 예외승인은 남기지 않는다 */
function learn(ctx: AppContext, user: User, a: Target, c: StatusChange): void {
  if (a.source !== 'AI' || (a.status !== '종결' && c.status !== '종결')) return;
  ctx.sys.run('DELETE FROM detector_feedback WHERE alert_id = :id', { id: a.alert_id });
  const pattern = readEvidence(a.evidence).pattern;
  if (c.status !== '종결' || !pattern || (c.verdict !== '정탐' && c.verdict !== '오탐')) return;
  ctx.sys.run('INSERT INTO detector_feedback (detector_id, entity_code, pattern, verdict, alert_id, at, user_id) VALUES (:detector, :ent, :pattern, :verdict, :id, :at, :user)', { detector: a.indicator_id, ent: a.entity_code, pattern, verdict: c.verdict, id: a.alert_id, at: ctx.now(), user: user.id });
}

const NOTICE: Record<Mail['kind'], { one: string; many: (n: number) => string; link: string }> = {
  배정: { one: '알림을 맡게 되었습니다', many: (n) => `알림 ${n}건을 맡게 되었습니다`, link: '#alerts?assignee=me' },
  소명요청: { one: '소명을 요청받았습니다', many: (n) => `소명을 ${n}건 요청받았습니다`, link: '#alerts?status=소명요청' },
  소명: { one: '소명이 도착했습니다', many: (n) => `소명이 ${n}건 도착했습니다`, link: '#alerts?status=소명완료' },
};
function post(ctx: AppContext, mails: Mail[]): void {
  const boxes = new Map<string, Mail[]>();
  for (const m of mails) boxes.set(`${m.to}|${m.kind}`, [...(boxes.get(`${m.to}|${m.kind}`) ?? []), m]);
  for (const box of boxes.values()) {
    const { to, kind } = box[0];
    const text = NOTICE[kind];
    const send = (n: Omit<NewNotice, 'kind'>) => notifyUsers(ctx, [to], { kind: kind === '배정' ? '배정' : '소명', ...n });
    if (box.length > 3) send({ title: text.many(box.length), body: box.slice(0, 3).map((m) => m.a.title).join(', '), link: text.link });
    else for (const m of box) send({ title: text.one, body: m.due ? `${m.a.title} (${dateKo(m.due, ctx.today())}까지)` : m.a.title, link: `#alert-${m.a.alert_id}` });
  }
}

// ───────────── 한 건 ─────────────

const readTarget = (ctx: AppContext, id: string): Target => ctx.mart.get<Target>(`${TARGET} WHERE alert_id = :id`, { id }) as Target;

/** seen은 화면이 보고 있던 상태. 그사이 바뀌었으면 막는다 */
export function changeStatus(ctx: AppContext, tree: EntityNode[], user: User, id: string, c: StatusChange, seen?: AlertStatus): void {
  findAlert(ctx, tree, user, id);
  checkChange(ctx, c);
  const { a, mails } = ctx.mart.tx(() => {
    const a = readTarget(ctx, id);
    if (seen && seen !== a.status) moved(a.status);
    if (c.status === a.status) throw conflict(`이미 '${a.status}' 상태입니다.`);
    if (!NEXT[a.status].includes(c.status)) throw conflict(`지금은 '${a.status}' 상태라 '${c.status}'${josa(c.status, '으로', '로').slice(c.status.length)} 바로 옮길 수 없습니다. ${NEXT[a.status].map((s) => `'${s}'`).join(', ')} 가운데에서 골라 주세요.`);
    const mails = move(ctx, user, a, c);
    refreshScores(ctx.mart, ctx.today(), [a.entity_code]);
    return { a, mails };
  });
  learn(ctx, user, a, c);
  post(ctx, mails);
}

export interface NewComment { note: string; kind: '의견' | '소명'; /** 남에게 받은 소명을 옮겨 적을 때 */ relay?: { from?: string | null } | null }
/** 소명을 기다리던 건에 소명이 들어오면 소명완료로 옮긴다. 옮겼는지를 돌려준다 */
export function addComment(ctx: AppContext, tree: EntityNode[], user: User, id: string, b: NewComment): boolean {
  findAlert(ctx, tree, user, id);
  const { moves, mails } = ctx.mart.tx(() => {
    const a = readTarget(ctx, id);
    if (b.kind === '소명' && a.status === '종결') throw conflict("이미 종결한 건이라 소명을 받지 않습니다. 남길 말이 있으면 '의견'으로 적어 주세요.");
    comment(ctx, user, a, b.kind, b.note, b.relay);
    const moves = b.kind === '소명' && a.status === '소명요청';
    const mails = moves ? move(ctx, user, a, { status: '소명완료' }) : [];
    if (moves) refreshScores(ctx.mart, ctx.today(), [a.entity_code]);
    return { moves, mails };
  });
  post(ctx, mails);
  return moves;
}

const canTake = (ctx: AppContext, entity: string, userId: string): User | undefined => usersFor(ctx, entity).find((u) => u.id === userId);

/** 담당자를 정한다. userId가 null이면 비운다. 바뀐 것이 없으면 false */
export function assignAlert(ctx: AppContext, tree: EntityNode[], user: User, id: string, userId: string | null): boolean {
  const { entity_code } = findAlert(ctx, tree, user, id);
  const to = userId ? canTake(ctx, entity_code, userId) : null;
  if (to === undefined) throw badRequest('이 법인을 맡을 수 있는 사용자를 골라 주세요.');
  const mails = ctx.mart.tx(() => {
    const a = readTarget(ctx, id);
    if (a.status === '종결') throw conflict('종결한 건은 담당자를 바꿀 수 없습니다. 먼저 다시 열어 주세요.');
    return a.assignee_id === userId ? null : handOver(ctx, user, a, to);
  });
  if (!mails) return false;
  post(ctx, mails);
  return true;
}

// ───────────── 여러 건 ─────────────

export interface BulkChange { ids: string[]; status?: AlertStatus; verdict?: HumanVerdict | null; note?: string | null; assignee_id?: string | null }

/** 바꿀 수 없는 건은 건너뛴다. 볼 수 없는 알림도 없는 알림과 똑같이 건너뛴 것으로 센다 */
export function changeMany(ctx: AppContext, tree: EntityNode[], user: User, b: BulkChange): { ids: string[]; skipped: number } {
  const ids = [...new Set(b.ids)];
  const c: StatusChange | null = b.status ? { status: b.status, verdict: b.verdict, note: b.note } : null;
  const assign = b.assignee_id !== undefined;
  if (c) checkChange(ctx, c);
  else if (b.verdict) throw badRequest('정탐, 오탐, 예외승인은 종결할 때만 고를 수 있습니다.');
  if (!c && !assign && !b.note) throw badRequest('바꿀 상태나 담당자, 의견 가운데 하나는 보내 주세요.');
  const to = b.assignee_id ? findUser(ctx.sys, b.assignee_id) : null;
  if (b.assignee_id && !to) throw badRequest('담당자로 정할 사용자를 찾지 못했습니다.');
  const takes = new Map<string, boolean>();
  const taking = (entity: string): boolean => { if (!takes.has(entity)) takes.set(entity, !to || !!canTake(ctx, entity, to.id)); return takes.get(entity) as boolean; };

  const mails: Mail[] = [];
  const done = ctx.mart.tx(() => {
    const list = ctx.mart.all<Target>(`${TARGET} WHERE alert_id IN (SELECT value FROM json_each(:ids)) AND entity_code IN (SELECT value FROM json_each(:codes)) ORDER BY alert_id`, { ids: JSON.stringify(ids), codes: JSON.stringify(allowedCodes(tree, user)) });
    const ok = list.filter((a) => {
      if (c && !NEXT[a.status].includes(c.status)) return false;
      if (!assign) return true;
      // 다시 열면서 맡기는 것은 되지만, 종결한 채로 담당자만 바꾸지는 않는다
      return taking(a.entity_code) && (c ? true : a.status !== '종결' && a.assignee_id !== (to?.id ?? null));
    });
    for (const a of ok) {
      if (assign && a.assignee_id !== (to?.id ?? null)) mails.push(...handOver(ctx, user, a, to));
      if (c) mails.push(...move(ctx, user, a, c));
      else if (b.note) comment(ctx, user, a, '의견', b.note);
    }
    if (c && ok.length) refreshScores(ctx.mart, ctx.today(), [...new Set(ok.map((a) => a.entity_code))]);
    return ok;
  });
  if (c) for (const a of done) learn(ctx, user, a, c);
  post(ctx, mails);
  return { ids: done.map((a) => a.alert_id), skipped: ids.length - done.length };
}

// ───────────── 직접 등록 ─────────────

export interface ManualAlert { entity_code: string; process: ProcessCode; severity: Severity; title: string; summary: string; amount_krw?: number | null; party?: string | null; ref_type?: string | null; ref_id?: string | null }

export function registerAlert(ctx: AppContext, user: User, b: ManualAlert): string {
  const facts: Fact[] = [{ label: '등록한 사람', value: user.name }, { label: '등록한 날', value: ctx.today(), format: 'date' }];
  let event_date = ctx.today();
  let amount = b.amount_krw ?? null;
  if (!b.ref_type !== !b.ref_id) throw badRequest('관련 원장은 자료 종류와 번호를 함께 보내 주세요.');
  if (b.ref_type && b.ref_id) {
    const table = Object.hasOwn(TABLE, b.ref_type) ? TABLE[b.ref_type] : undefined;
    if (!table || table.hidden || table.group === 'RESULT' || table.name === 'entities' || !hasEntity(table)) throw badRequest('알림에 이을 수 없는 자료 종류입니다.');
    const key = parseRef(table.name, b.ref_id);
    const row = key && ctx.mart.get(`SELECT * FROM ${table.name} WHERE entity_code = :ent AND ${Object.keys(key).map((k) => `${k} = :${k}`).join(' AND ')}`, { ...key, ent: b.entity_code });
    if (!row) throw badRequest(`이 법인의 ${table.label} 자료에서 ${b.ref_id} 번호를 찾지 못했습니다. 번호를 확인해 주세요.`);
    const date = String((table.dateColumn && row[table.dateColumn]) ?? '').slice(0, 10);
    if (date.length === 10 && date < event_date) event_date = date;
    if (amount == null && table.amountColumn && row[table.amountColumn] != null) amount = Number(row[table.amountColumn]);
    facts.push({ label: '관련 원장', value: `${table.label} ${b.ref_id}` });
  }
  if (b.party) facts.push({ label: '상대', value: b.party });
  if (amount != null) facts.push({ label: '관련 금액', value: amount, format: 'krw' });
  const evidence: Evidence = { facts };
  const { alert_id, created } = createAlert(ctx, user, { ...b, source: 'MANUAL', indicator_id: 'MANUAL', indicator_name: '직접 등록', event_date, amount_krw: amount, evidence });
  if (!created) throw conflict(`같은 원장 건으로 등록한 알림 ${josa(alert_id, '이', '가')} 아직 열려 있습니다. 새로 등록하지 말고 그 알림에 의견을 남겨 주세요.`);
  return alert_id;
}

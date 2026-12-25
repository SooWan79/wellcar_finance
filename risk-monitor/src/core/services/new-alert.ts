// 탐지 엔진 밖에서 만드는 알림(증빙 대사, 직접 등록)과 이력 남기기
import type { AppContext } from '../context.ts';
import type { AlertSource, Evidence, ProcessCode, Severity, User } from '../types.ts';
import { DUE_DAYS, ownerFinder, refreshScores } from '../detect/engine.ts';
import { sameRef } from '../dict/voucher.ts';
import { getSetting } from '../sys/schema.ts';
import { addDays } from '../time.ts';
import { won } from '../format.ts';
import type { EventKind } from './flow.ts';
import { notifyUsers, usersFor } from './notify.ts';

export interface NewAlert {
  entity_code: string;
  source: Extract<AlertSource, 'DOC' | 'MANUAL'>;
  /** 증빙 대사는 'DOC-receipt'처럼 문서 종류, 직접 등록은 'MANUAL' */
  indicator_id: string;
  indicator_name: string;
  process: ProcessCode;
  severity: Severity;
  title: string;
  summary: string;
  event_date: string;
  amount_krw?: number | null;
  party?: string | null;
  /** 원장의 어느 건인지. 가리킬 건이 없으면 비운다 */
  ref_type?: string | null;
  ref_id?: string | null;
  evidence: Evidence;
}

export function addEvent(ctx: AppContext, a: { alert_id: string; entity_code: string }, actor: string, kind: EventKind, note: string | null, meta?: unknown): void {
  ctx.mart.run('INSERT INTO alert_events (alert_id, entity_code, at, actor, kind, note, meta) VALUES (:id, :ent, :at, :actor, :kind, :note, :meta)', { id: a.alert_id, ent: a.entity_code, at: ctx.now(), actor, kind, note, meta: meta == null ? null : JSON.stringify(meta) });
}

/** 같은 원장 건으로 이미 만든 알림이 열려 있으면 새로 만들지 않고 그 번호를 돌려준다 */
export function createAlert(ctx: AppContext, user: Pick<User, 'id' | 'name'>, a: NewAlert): { alert_id: string; created: boolean } {
  const ref = { type: a.ref_type || 'custom', id: a.ref_id || ctx.newId('M') };
  const key = `${a.indicator_id}|${a.entity_code}|${ref.type}|${sameRef(ref.type, ref.id)}`;
  const out = ctx.mart.tx(() => {
    // 끝낸 건과 같은 원장 건이 다시 문제가 되면 새 알림으로 남긴다. 앞선 판단 기록을 지우지 않기 위해서다
    const same = ctx.mart.all<{ alert_id: string; status: string }>("SELECT alert_id, status FROM risk_alerts WHERE dedupe_key = :key OR substr(dedupe_key, 1, length(:key) + 3) = :key || '|A-'", { key });
    const open = same.find((x) => x.status !== '종결');
    if (open) return { alert_id: open.alert_id, created: false };
    const seq = Number(ctx.mart.get<{ n: number }>('SELECT coalesce(max(CAST(substr(alert_id, 3) AS INTEGER)), 10000) AS n FROM risk_alerts')?.n ?? 10000) + 1;
    const id = `A-${seq}`;
    const now = ctx.now();
    ctx.mart.run(`INSERT INTO risk_alerts (alert_id, entity_code, source, indicator_id, indicator_name, process, severity, score, title, summary, event_date, detected_at, amount_krw, party, ref_type, ref_id, evidence, status, assignee_id, due_date, updated_at, dedupe_key)
      VALUES (:id, :entity_code, :source, :indicator_id, :indicator_name, :process, :severity, 100, :title, :summary, :event_date, :now, :amount, :party, :ref_type, :ref_id, :evidence, '신규', :assignee, :due, :now, :key)`, {
      id, entity_code: a.entity_code, source: a.source, indicator_id: a.indicator_id, indicator_name: a.indicator_name, process: a.process, severity: a.severity, title: a.title, summary: a.summary, event_date: a.event_date, now,
      amount: a.amount_krw == null ? null : Math.round(a.amount_krw), party: a.party ?? null, ref_type: ref.type, ref_id: ref.id, evidence: JSON.stringify(a.evidence), assignee: ownerFinder(ctx)(a.indicator_id, a.entity_code, a.process), due: addDays(now.slice(0, 10), DUE_DAYS[a.severity]), key: same.length ? `${key}|${id}` : key,
    });
    addEvent(ctx, { alert_id: id, entity_code: a.entity_code }, user.name, '탐지', a.source === 'DOC' ? '증빙을 원장과 비교하다가 만들었습니다.' : '직접 등록했습니다.');
    refreshScores(ctx.mart, ctx.today(), [a.entity_code]);
    return { alert_id: id, created: true };
  });
  if (out.created && a.severity >= getSetting(ctx.sys, 'notifySeverity', 4)) {
    notifyUsers(ctx, usersFor(ctx, a.entity_code).map((u) => u.id).filter((id) => id !== user.id), { kind: '알림', title: a.title, body: a.amount_krw ? won(a.amount_krw) : null, link: `#alert-${out.alert_id}` });
  }
  return out;
}

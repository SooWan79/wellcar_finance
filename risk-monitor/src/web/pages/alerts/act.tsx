// 처리 면: 지금 상태, 다음에 할 일, 담당자, 의견. 소명을 요청받은 사람에게는 소명 쓰기를 먼저 보인다.
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AlertDetail } from '../../../core/api/contract.ts';
import { dateKo, dateTimeKo, josa } from '../../../core/format.ts';
import { STATUS_TEXT } from '../../../core/services/flow.ts';
import { addDays } from '../../../core/time.ts';
import type { AlertStatus, User } from '../../../core/types.ts';
import { ApiFail, api } from '../../lib/api.ts';
import { useDraft } from '../../lib/draft.ts';
import type { Draft } from '../../lib/draft.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, toast, useAction } from '../../lib/store.ts';
import { Area, Btn, Field, Input, Notice, Select, Sheet, Stamp, StatusTag, askDiscard, useInline } from '../../ui/index.ts';
import { VerdictFields } from './choice.tsx';
import { NEXT_BEST, dueLong, isLate, moveLabel, movedText, relayOf, stateText } from './text.ts';
import type { HumanVerdict } from './text.ts';

interface Move { status: AlertStatus; verdict?: HumanVerdict; note?: string; due_date?: string }
/** 처리 양식에 적던 것. 다른 화면에 다녀와도 남는다 */
interface Form { to: AlertStatus | null; note: string; verdict: HumanVerdict | ''; /** null이면 처음 채워 준 기한 그대로 */ due: string | null; /** 받은 소명을 적을 때 답한 사람 */ from: string }
const BLANK: Form = { to: null, note: '', verdict: '', due: null, from: '' };
const LEFT = '저장하지 않은 처리 내용을 남겨 두었습니다. 돌아가면 이어서 쓸 수 있습니다.';
export interface Acts {
  form: Draft<Form>;
  /** 지금 적고 있는 일. null이면 버튼만 보인다 */
  doing: AlertStatus | null;
  choose(s: AlertStatus | null): void;
  move(m: Move): Promise<boolean>;
  /** relay는 남에게 받은 소명을 옮겨 적을 때만 넘긴다 */
  comment(note: string, kind: '의견' | '소명', relay?: { from: string }): Promise<boolean>;
  assign(userId: string | null): Promise<boolean>;
  busy: boolean;
  /** 방금 종결했으면 도장에 찍을 판단 */
  stamped: HumanVerdict | null;
  notice: ReactNode;
}

export function useActs(d: AlertDetail, set: (d: AlertDetail) => void, reload: () => void): Acts {
  const a = d.alert;
  const form = useDraft<Form>(`alert ${a.alert_id}`, BLANK, LEFT);
  const [doing, setDoing] = useState<AlertStatus | null>(form.value.to);
  // 적은 글은 다른 일로 바꿔도 가져간다
  const choose = (s: AlertStatus | null) => { if (!s) form.clear(); else if (form.dirty) form.put({ ...BLANK, to: s, note: form.value.note }); setDoing(s); };
  const [stamped, setStamped] = useState<HumanVerdict | null>(null);
  const [clash, setClash] = useState<string | null>(null);
  const lost = useRef(false);
  const [send, busy] = useAction(async (path: string, body: object, done: () => void) => {
    lost.current = false;
    try {
      set(await api.post<AlertDetail>(`/api/alerts/${encodeURIComponent(a.alert_id)}/${path}`, body));
      setClash(null);
      done();
      refreshAll();
    } catch (e) {
      // 다른 사람이 먼저 바꿨다. 까닭을 남겨 두고 지금 내용으로 다시 읽는다
      if (!(e instanceof ApiFail && e.status === 409)) throw e;
      lost.current = true; setClash(e.message); setDoing(null); reload();
    }
  });
  const run = async (...x: Parameters<typeof send>) => await send(...x) && !lost.current;
  return {
    form, doing, choose, busy, stamped,
    move: (m) => run('status', { ...m, from: a.status }, () => { toast(movedText(a.status, m.status, m.verdict)); choose(null); setStamped(m.status === '종결' ? m.verdict ?? null : null); }),
    comment: (note, kind, relay) => run('comment', { note, kind, relay }, () => { toast(relay ? movedText(a.status, '소명완료') : kind === '소명' ? '소명을 보냈습니다.' : '의견을 남겼습니다.'); choose(null); }),
    assign: (userId) => run('assign', { userId }, () => toast(userId ? `담당자를 ${josa(d.assignees.find((p) => p.id === userId)?.name ?? '고른 사람', '으로', '로')} 정했습니다.` : '담당자를 비웠습니다.')),
    notice: clash && <Notice tone="warn">{clash}</Notice>,
  };
}

/** 마지막으로 소명을 요청한 일 */
const askedOf = (d: AlertDetail) => [...d.timeline].reverse().find((e) => e.kind === '상태변경' && e.meta?.to === '소명요청');
/** 소명을 써야 하는 사람인지. 요청한 본인에게는 묻지 않는다 */
export function wantsAnswer(d: AlertDetail, me: User): boolean {
  if (!d.canAct || d.alert.status !== '소명요청') return false;
  return me.role === 'entity' || (d.alert.assignee_id === me.id && askedOf(d)?.actor !== me.name);
}

export function Answer({ d, acts }: { d: AlertDetail; acts: Acts }) {
  const { session } = useSession();
  const { value: note, put: setNote, clear, back } = useDraft(`answer ${d.alert.alert_id}`, '', LEFT);
  const asked = askedOf(d);
  const said = asked?.note && asked.note !== STATUS_TEXT.소명요청 ? asked.note : null;
  const late = isLate(d.alert, session.today);
  return (
    <Sheet className="al-answer" title="이 건에 대한 소명을 기다리고 있습니다" sub={<span className={late ? 'red' : undefined}>{dueLong(d.alert, session.today)}</span>}>
      {asked && <blockquote><p>{said ?? '무슨 일이었는지 설명해 주세요.'}</p><footer>{asked.actor === session.user!.name ? `${dateKo(asked.at, session.today)}에 담당 부서에 요청했습니다.` : `${asked.actor} 님이 ${dateKo(asked.at, session.today)}에 요청했습니다.`}</footer></blockquote>}
      <form className="stack-s" onSubmit={async (e) => { e.preventDefault(); if (await acts.comment(note.trim(), '소명')) clear(); }}>
        <Field label="소명 내용" hint={back ? '전에 적던 소명입니다. 아직 보내지 않았습니다.' : '누가, 무엇을, 왜 했는지와 확인할 수 있는 서류 이름을 적어 주세요.'}><Area rows={4} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <div className="row"><Btn type="submit" kind="primary" icon="send" busy={acts.busy} disabled={!note.trim()}>소명 보내기</Btn></div>
      </form>
    </Sheet>
  );
}

export const lastSaid = (d: AlertDetail) => (d.alert.status === '소명완료' ? [...d.timeline].reverse().find((e) => e.kind === '소명' && e.note) : undefined);
/** 마지막으로 받은 소명. 이것을 읽고 나서 종결을 고르게 처리하는 자리 가까이에 둔다 */
export function Said({ d }: { d: AlertDetail }) {
  const { session } = useSession();
  const e = lastSaid(d);
  if (!e) return null;
  const relay = relayOf(e);
  const when = dateTimeKo(e.at, session.today);
  return <blockquote className="al-quote"><p>{e.note}</p><footer>{relay?.from ? `${relay.from}에게 받아 ${e.actor} 님이 ${when}에 적은 소명입니다.` : `${e.actor} 님이 ${when}에 ${relay ? '받아 적은' : '남긴'} 소명입니다.`}</footer></blockquote>;
}

/** 지금 상태, 기한. 조회 전용에게는 담당자까지 글로 보인다 */
export function StatusView({ d }: { d: AlertDetail }) {
  const { session } = useSession();
  const a = d.alert;
  return (
    <div className="al-state">
      <StatusTag value={a.status} verdict={a.verdict} />
      <h2 tabIndex={-1}>{stateText(a)}</h2>
      <p className={isLate(a, session.today) ? 'red' : 'muted'}>{dueLong(a, session.today)}</p>
      {!d.canAct && <p className="muted">{a.assignee_name ? `담당자는 ${a.assignee_name} 님입니다.` : '아직 담당자가 없습니다.'}</p>}
    </div>
  );
}

/** 고른 일에 필요한 것만 묻는다 */
function MoveForm({ d, to, acts }: { d: AlertDetail; to: AlertStatus; acts: Acts }) {
  const { session } = useSession();
  const f = acts.form.value;
  const { note, verdict, from } = f;
  const due = f.due ?? (to === '소명요청' ? addDays(session.today, 7) : '');
  const put = (x: Partial<Form>) => acts.form.put({ ...f, to, ...x });
  const setNote = (v: string) => put({ note: v });
  const close = async () => { if (!(note.trim() || verdict || from.trim() || f.due != null) || await askDiscard('적은 내용을 버릴까요?')) acts.choose(null); };
  const box = useInline(acts.busy ? undefined : () => void close(), [`.al-moves [data-to="${to}"]`, '.al-act h2', '.al-dock button']);
  const text = note.trim();
  const ok = to === '종결' ? !!verdict && (verdict === '정탐' || !!text) : to === '소명완료' ? !!text : true;
  const send = () => {
    // 받은 소명을 적으면 서버가 소명완료로 함께 옮긴다
    if (to === '소명완료') void acts.comment(text, '소명', { from: from.trim() });
    else void acts.move({ status: to, note: text || undefined, ...(to === '종결' && verdict ? { verdict } : {}), ...(due ? { due_date: due } : {}) });
  };
  const hasDue = to === '소명요청' || to === '조치중';
  return (
    <form className="al-move" ref={box.ref} onKeyDown={box.onKeyDown} onSubmit={(e) => { e.preventDefault(); if (ok) send(); }}>
      <h3 tabIndex={-1}>{moveLabel(d.alert.status, to)}</h3>
      {acts.form.back && <p className="hint">전에 적던 내용입니다. 아직 저장하지 않았습니다.</p>}
      {to === '종결' && <VerdictFields verdict={verdict} onVerdict={(v) => put({ verdict: v })} note={note} onNote={setNote} ai={d.alert.source === 'AI'} />}
      {to === '소명요청' && <Field label="무엇을 설명해 달라고 할까요" optional><Area value={note} maxLength={2000} placeholder="예: 계좌를 바꾼 까닭과 변경 요청 공문을 보내 주세요." onChange={(e) => setNote(e.target.value)} /></Field>}
      {to === '소명완료' && <>
        <Field label="답한 사람" optional><Input value={from} maxLength={60} placeholder="예: 구매팀 김하늘 대리" onChange={(e) => put({ from: e.target.value })} /></Field>
        <Field label="받은 소명" hint="메일이나 전화로 받은 답을 옮겨 적습니다."><Area value={note} maxLength={4000} onChange={(e) => setNote(e.target.value)} /></Field>
      </>}
      {(to === '조치중' || to === '확인중') && <Field label={to === '조치중' ? '어떤 조치를 하나요' : '남길 말'} optional><Area value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} /></Field>}
      {hasDue && <Field label="기한" optional={to === '조치중'} hint={to === '소명요청' ? undefined : '비우면 지금 기한을 그대로 둡니다.'}><Input type="date" value={due} min={session.today} max={addDays(session.today, 365)} onChange={(e) => put({ due: e.target.value })} /></Field>}
      <div className="row"><Btn type="submit" kind="primary" busy={acts.busy} disabled={!ok}>{moveLabel(d.alert.status, to)}</Btn><Btn kind="quiet" disabled={acts.busy} onClick={() => void close()}>그만두기</Btn></div>
    </form>
  );
}

export function ActPanel({ d, acts, next, calm }: { d: AlertDetail; acts: Acts; next: (() => void) | null; /** 소명 쓰기가 따로 있어 이 면에는 파란 버튼을 두지 않는다 */ calm?: boolean }) {
  const { session } = useSession();
  const { value: note, put: setNote, clear, back } = useDraft(`comment ${d.alert.alert_id}`, '', LEFT);
  const a = d.alert;
  const best = NEXT_BEST[a.status];
  const list = [...d.transitions].filter((t) => !(calm && t === '소명완료')).sort((x, y) => Number(y === best) - Number(x === best));
  const pick = (t: AlertStatus) => { if (t === '확인중' && a.status !== '종결') void acts.move({ status: t }); else acts.choose(t); };
  return (
    <Sheet className="al-act">
      {acts.notice}
      <div className="al-act-top"><StatusView d={d} />{acts.stamped && a.status === '종결' && <Stamp top={session.today.slice(2).replace(/-/g, '.')} main={acts.stamped === '예외승인' ? '예외' : acts.stamped} bottom={session.user!.name.split(' ').pop()!} />}</div>
      <Said d={d} />
      {acts.stamped && next ? <Btn kind="primary" onClick={next}>다음 알림 보기</Btn> : null}
      {acts.doing && d.transitions.includes(acts.doing) ? <MoveForm key={acts.doing} d={d} to={acts.doing} acts={acts} /> : (
        <div className="al-moves">{list.map((t) => <Btn key={t} data-to={t} kind={t === best && !calm ? 'primary' : 'plain'} busy={acts.busy && t === '확인중' && a.status !== '종결'} disabled={acts.busy} onClick={() => pick(t)}>{moveLabel(a.status, t)}</Btn>)}</div>
      )}
      {a.status !== '종결' && <Field label="담당자"><Select value={a.assignee_id ?? ''} onPick={(v) => void acts.assign(v || null)} options={[{ value: '', label: '담당자 없음' }, ...d.assignees.map((p) => ({ value: p.id, label: p.id === session.user!.id ? `${p.name} (나)` : p.name })), ...(a.assignee_id && !d.assignees.some((p) => p.id === a.assignee_id) ? [{ value: a.assignee_id, label: `${a.assignee_name ?? '이름 없는 사용자'} (이제 맡을 수 없음)` }] : [])]} /></Field>}
      {!acts.doing && (
        <form className="stack-s al-say" onSubmit={async (e) => { e.preventDefault(); if (note.trim() && await acts.comment(note.trim(), '의견')) clear(); }}>
          <Field label="의견" hint={back ? '전에 적던 의견입니다. 아직 남기지 않았습니다.' : undefined}><Area rows={2} maxLength={4000} placeholder="확인한 내용을 남겨 주세요." value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <div className="row"><Btn size="sm" type="submit" disabled={!note.trim() || acts.busy}>의견 남기기</Btn></div>
        </form>
      )}
    </Sheet>
  );
}

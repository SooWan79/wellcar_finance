// 여러 건을 골라 담당자 지정, 상태 바꾸기, 종결. 바꾸지 못하는 건은 누르기 전과 뒤에 까닭을 보인다.
import { useEffect, useMemo, useState } from 'react';
import type { AlertDetail, AlertItem } from '../../../core/api/contract.ts';
import { int, josa } from '../../../core/format.ts';
import { NEXT } from '../../../core/services/flow.ts';
import type { AlertStatus } from '../../../core/types.ts';
import { api } from '../../lib/api.ts';
import { messageOf, refreshAll, toast, useAction } from '../../lib/store.ts';
import { Area, Btn, Dialog, Field, Notice, Select, Skeleton, useLeave } from '../../ui/index.ts';
import { Choice, VerdictFields } from './choice.tsx';
import type { HumanVerdict } from './text.ts';

export type Picks = Map<string, AlertItem>;
type Mode = 'assign' | 'status' | 'close';
const TITLE: Record<Mode, string> = { assign: '담당자 정하기', status: '상태 바꾸기', close: '종결하기' };
/** 서버가 한 번에 받는 건수 */
const CHUNK = 200;
const NONE = 'none';

export function BulkBar({ picks, clear }: { picks: Picks; clear: () => void }) {
  const [mode, setMode] = useState<Mode | null>(null);
  return (
    <div className="al-bulk" role="region" aria-label="고른 알림 처리">
      <strong>{int(picks.size)}건 고름</strong>
      <Btn size="sm" onClick={() => setMode('assign')}>담당자 정하기</Btn>
      <Btn size="sm" onClick={() => setMode('status')}>상태 바꾸기</Btn>
      <Btn size="sm" onClick={() => setMode('close')}>종결하기</Btn>
      <Btn size="sm" kind="quiet" icon="close" aria-label="고른 것 풀기" onClick={clear} />
      {mode && <BulkDialog mode={mode} items={[...picks.values()]} onClose={() => setMode(null)} onDone={clear} />}
    </div>
  );
}

interface Person { id: string; name: string; entities: Set<string> }
/** 맡을 수 있는 사람은 법인마다 다르다. 고른 건의 법인마다 상세 하나를 읽어 모은다 */
function usePeople(items: AlertItem[], on: boolean): { list: Person[] | null; error: string | null } {
  const [st, setSt] = useState<{ list: Person[] | null; error: string | null }>({ list: null, error: null });
  useEffect(() => {
    if (!on) return;
    let live = true;
    const one = [...new Map(items.map((a) => [a.entity_code, a.alert_id])).entries()];
    Promise.all(one.map(async ([code, id]) => ({ code, who: (await api.get<AlertDetail>(`/api/alerts/${encodeURIComponent(id)}`)).assignees }))).then((all) => {
      const by = new Map<string, Person>();
      for (const { code, who } of all) for (const p of who) { const x = by.get(p.id) ?? { ...p, entities: new Set<string>() }; x.entities.add(code); by.set(p.id, x); }
      if (live) setSt({ list: [...by.values()], error: null });
    }, (e) => { if (live) setSt({ list: null, error: messageOf(e) }); });
    return () => { live = false; };
  }, [on]);
  return st;
}

/** 바꾸지 못하는 건을 까닭마다 센다 */
const reasons = (items: AlertItem[], why: (a: AlertItem) => string | null): { ok: AlertItem[]; no: [string, number][] } => {
  const no = new Map<string, number>();
  const ok = items.filter((a) => { const w = why(a); if (w) no.set(w, (no.get(w) ?? 0) + 1); return !w; });
  return { ok, no: [...no].sort((x, y) => y[1] - x[1]) };
};
const cantMove = (a: AlertItem, to: AlertStatus): string | null => (a.status === to ? `이미 ${to} 상태입니다.` : NEXT[a.status].includes(to) ? null : `${a.status} 상태에서는 ${josa(to, '으로', '로')} 바로 옮길 수 없습니다.`);

function BulkDialog({ mode, items, onClose, onDone }: { mode: Mode; items: AlertItem[]; onClose: () => void; onDone: () => void }) {
  const [who, setWho] = useState('');
  const [to, setTo] = useState<AlertStatus | ''>(mode === 'close' ? '종결' : '');
  const [verdict, setVerdict] = useState<HumanVerdict | ''>('');
  const [note, setNote] = useState('');
  const [end, setEnd] = useState<{ text: string; no: [string, number][] } | null>(null);
  const leave = useLeave({ who, to, verdict, note }, onClose);
  const people = usePeople(items, mode === 'assign');
  const person = people.list?.find((p) => p.id === who);
  const chosen = mode === 'assign' ? !!who : !!to;
  const { ok, no } = useMemo(() => reasons(items, (a) => {
    if (mode !== 'assign') return to ? cantMove(a, to) : null;
    if (a.status === '종결') return '종결한 알림은 담당자를 바꿀 수 없습니다.';
    if (!who) return null;
    if ((a.assignee_id ?? NONE) === who) return who === NONE ? '이미 담당자가 없습니다.' : '이미 그 담당자가 맡고 있습니다.';
    return who === NONE || person?.entities.has(a.entity_code) ? null : `${person?.name ?? '이 담당자'} 님이 볼 수 없는 법인의 알림입니다.`;
  }), [items, mode, to, who, person]);

  const needNote = verdict === '오탐' || verdict === '예외승인';
  const full = chosen && ok.length > 0 && (mode !== 'close' || (!!verdict && (!needNote || !!note.trim())));
  const [run, busy] = useAction(async () => {
    let updated = 0;
    let skipped = 0;
    const ids = ok.map((a) => a.alert_id);
    try {
      for (let i = 0; i < ids.length; i += CHUNK) {
        const r = await api.post<{ updated: number; skipped: number }>('/api/alerts/bulk', { ids: ids.slice(i, i + CHUNK), note: note.trim() || null, ...(mode === 'assign' ? { assignee_id: who === NONE ? null : who } : { status: to, ...(mode === 'close' ? { verdict } : {}) }) });
        updated += r.updated; skipped += r.skipped;
      }
    } finally { if (updated) refreshAll(); }
    const what = mode === 'assign' ? (who === NONE ? '담당자를 비웠습니다' : `담당자를 ${josa(person!.name, '으로', '로')} 정했습니다`) : mode === 'close' ? `${josa(verdict, '으로', '로')} 종결했습니다` : `${josa(to, '으로', '로')} 바꿨습니다`;
    const left: [string, number][] = [...no, ...(skipped ? [['그사이 다른 사람이 처리해 상태가 달라졌습니다.', skipped] as [string, number]] : [])];
    const text = updated ? `${int(updated)}건을 ${what}.`.replace(/건을 담당자를/, '건의 담당자를') : '바꾼 알림이 없습니다.';
    if (left.length) setEnd({ text, no: left }); else { toast(text); onDone(); onClose(); }
  });
  const finish = () => { onClose(); if (end) onDone(); };
  const why = (list: [string, number][]) => <ul className="al-why-not">{list.map(([t, n]) => <li key={t}><b>{int(n)}건</b><span>{t}</span></li>)}</ul>;

  if (end) return <Dialog open size="sm" onClose={finish} title={end.text.replace(/\.$/, '')} foot={<Btn kind="primary" onClick={finish}>확인</Btn>}><p>{int(end.no.reduce((n, [, k]) => n + k, 0))}건은 그대로 두었습니다.</p>{why(end.no)}</Dialog>;
  const label = mode === 'assign' ? '담당자 정하기' : mode === 'close' ? '종결하기' : '상태 바꾸기';
  return (
    <Dialog open size="sm" busy={busy} onClose={leave} title={TITLE[mode]} sub={`고른 알림 ${int(items.length)}건`}
      foot={<><Btn disabled={busy} onClick={leave}>그만두기</Btn><Btn kind="primary" busy={busy} disabled={!full} onClick={() => void run()}>{chosen ? `${int(ok.length)}건 ${label}` : label}</Btn></>}>
      {mode === 'assign' && (people.error ? <Notice tone="bad">{people.error}</Notice> : !people.list ? <Skeleton lines={2} /> : (
        <Field label="담당자" hint="맡은 사람에게 소식을 보냅니다."><Select value={who} onPick={setWho} options={[{ value: '', label: '담당자를 골라 주세요' }, ...people.list.map((p) => { const n = items.filter((a) => p.entities.has(a.entity_code)).length; return { value: p.id, label: n < items.length ? `${p.name} (${int(n)}건만 맡을 수 있음)` : p.name }; }), { value: NONE, label: '담당자 비우기' }]} /></Field>
      ))}
      {mode === 'status' && <Choice label="바꿀 상태" value={to} onPick={(v) => setTo(v as AlertStatus)} options={(['확인중', '소명요청', '소명완료', '조치중'] as const).map((s) => { const n = items.filter((a) => !cantMove(a, s)).length; return { value: s, label: s, text: n ? `${int(n)}건을 바꿀 수 있습니다.${s === '소명요청' ? ' 기한은 7일 뒤입니다.' : ''}` : '바꿀 수 있는 알림이 없습니다.', disabled: !n }; })} />}
      {mode === 'close' ? <VerdictFields verdict={verdict} onVerdict={setVerdict} note={note} onNote={setNote} /> : <Field label="함께 남길 말" optional><Area value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} /></Field>}
      {chosen && no.length > 0 && <div className="al-skip"><p>{ok.length ? `${int(ok.length)}건만 바꿉니다. 나머지는 그대로 둡니다.` : '고른 알림 가운데 바꿀 수 있는 것이 없습니다.'}</p>{why(no)}</div>}
    </Dialog>
  );
}

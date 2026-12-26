// 가상 자료로 돌 때만 보이는 도구: 새 거래 넣어 보기, 역할 바꿔 보기, 처음 상태로
import { useState } from 'react';
import type { AlertItem, LiveItem, Session } from '../../core/api/contract.ts';
import { ROLE_LABEL } from '../../core/types.ts';
import { won } from '../../core/format.ts';
import { api } from '../lib/api.ts';
import { go, patchQuery } from '../lib/router.ts';
import { useSession } from '../lib/session.tsx';
import { messageOf, ownedBy, refreshAll, startOver, toast, useAction, useApi } from '../lib/store.ts';
import { Btn, Dialog, Icon, Load, Notice, Progress, Sev, Tag } from '../ui/index.ts';

export function LiveDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const q = useApi<LiveItem[]>(open ? '/api/demo/live' : null);
  const [busy, setBusy] = useState<string | null>(null);
  const [made, setMade] = useState<Record<string, AlertItem[]>>({});
  const run = async (it: LiveItem) => {
    setBusy(it.id);
    try {
      const r = await api.post<{ alerts: AlertItem[] }>('/api/demo/live', { id: it.id });
      setMade((m) => ({ ...m, [it.id]: r.alerts }));
      q.set(q.data!.map((x) => (x.id === it.id ? { ...x, done: true } : x)));
      refreshAll();
    } catch (e) { toast(messageOf(e), 'bad'); q.reload(); } finally { setBusy(null); }
  };
  return (
    <Dialog open={open} onClose={onClose} title="새 거래 넣어 보기" sub="법인의 ERP에서 방금 들어온 것처럼 거래를 하나 넣고 바로 탐지합니다." size="md">
      <Load q={q}>{(items) => (
        <ul className="live">
          {items.map((it) => {
            // 넣었는지는 서버가 아는 대로만 보인다. 그사이 누가 처음 상태로 되돌렸으면 앞의 결과는 없는 알림이다
            const alerts = it.done ? made[it.id] : undefined;
            return (
              <li key={it.id}>
                <div><strong>{it.title}</strong><p>{it.story}</p>
                  {alerts?.map((a) => <button type="button" key={a.alert_id} className="live-hit" onClick={() => { onClose(); go('alert', {}, a.alert_id); }}><Sev value={a.severity} /><span>{a.title}{a.amount_krw && !a.title.includes(won(a.amount_krw)) ? `, ${won(a.amount_krw)}` : ''}</span><Icon name="right" size={16} /></button>)}
                  {alerts && !alerts.length && <p className="hint">새로 생긴 알림이 없습니다. 이 지표가 이 법인의 리스크 Pool에 있는지 확인해 주세요.</p>}
                </div>
                {it.done ? <Tag tone="blue" icon="check">넣음</Tag> : <Btn size="sm" icon="play" busy={busy === it.id} disabled={!!busy} onClick={() => run(it)}>넣기</Btn>}
              </li>
            );
          })}
        </ul>
      )}</Load>
    </Dialog>
  );
}

export function RoleDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { session, replace } = useSession();
  const [pick, busy] = useAction(async (id: string) => {
    const s = await api.post<Session>('/api/demo/user', { userId: id });
    // 앞 사람이 적던 글과 고른 줄을 넘겨주지 않는다. 볼 수 있는 자료가 달라지므로 목록은 첫 쪽부터 본다
    ownedBy(id);
    replace(s);
    patchQuery({ page: null, related: null });
    onClose();
    toast(`${s.user?.name}(${s.user ? ROLE_LABEL[s.user.role] : ''}) 화면으로 바꿨습니다.`);
  });
  return (
    <Dialog open={open} onClose={onClose} title="역할 바꿔 보기" sub="역할과 담당 법인에 따라 보이는 자료와 할 수 있는 일이 달라집니다.">
      <DemoUsers session={session} busy={busy} onPick={pick} />
    </Dialog>
  );
}
export function DemoUsers({ session, onPick, busy }: { session: Session; onPick: (id: string) => void; busy: boolean }) {
  return (
    <ul className="roles">
      {session.demoUsers.map((u) => (
        <li key={u.id}><button type="button" disabled={busy} aria-current={session.user?.id === u.id || undefined} onClick={() => onPick(u.id)}>
          <span className="avatar">{u.name.slice(0, 1)}</span><span><strong>{u.name}</strong><small>{u.title}</small></span><span className="role-scope">{ROLE_LABEL[u.role]}<small>{u.scopeLabel}</small></span>
        </button></li>
      ))}
    </ul>
  );
}

export function ResetDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [p, setP] = useState<{ done: number; total: number; label: string } | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const run = async () => {
    setFail(null);
    setP({ done: 0, total: 1, label: '자료를 비우는 중' });
    try {
      await api.stream<{ t: 'progress'; done: number; total: number; label: string } | { t: 'done' } | { t: 'error'; message: string }>('/api/demo/reset', {}, (e) => {
        if (e.t === 'progress') setP(e);
        if (e.t === 'error') throw new Error(e.message);
      });
      go('board');
      startOver();
      toast('처음 상태로 되돌렸습니다.');
    } catch (e) { setFail(messageOf(e)); } finally { setP(null); }
  };
  return (
    <Dialog open={open} onClose={onClose} busy={!!p} size="sm" title="처음 상태로 되돌리기" foot={!p && <><Btn onClick={onClose}>그만두기</Btn><Btn kind="danger" onClick={run}>되돌리기</Btn></>}>
      {fail && <Notice tone="bad">{fail}</Notice>}
      {p ? <><p>{p.label}</p><Progress value={p.done / Math.max(1, p.total)} /></> : <p className="dlg-text">처리한 알림, 올린 문서, 만든 대시보드가 모두 지워지고 가상 자료를 새로 만듭니다.</p>}
    </Dialog>
  );
}

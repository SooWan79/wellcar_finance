// 사용자 추가와 고치기, 비밀번호 정하기
import { useState } from 'react';
import type { UserRow } from '../../../core/api/contract.ts';
import { ROLE_LABEL } from '../../../core/types.ts';
import type { Role } from '../../../core/types.ts';
import { PASSWORD_MIN } from '../../../core/auth/password.ts';
import { int, josa } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { go } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { messageOf, refreshAll, toast, useAction } from '../../lib/store.ts';
import { Btn, Check, Dialog, Field, Input, Notice, Switch, ToFix, cx, toFirstError, useLeave } from '../../ui/index.ts';
import { ROLES, ROLE_DESC } from './roles.ts';

/** 법인 나무. 위를 고르면 아래는 함께 보이므로 따로 고르지 못한다 */
function ScopeTree({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const { session } = useSession();
  return (
    <ul className="ad-tree">{session.entities.map((e) => {
      const above = e.path.some((p) => p !== e.entity_code && value.includes(p));
      const on = above || value.includes(e.entity_code);
      // 위를 고르면 이미 골라 둔 아래는 뜻이 없어 지운다
      const toggle = (v: boolean) => onChange(v ? [...value.filter((c) => !session.entities.find((x) => x.entity_code === c)?.path.includes(e.entity_code)), e.entity_code] : value.filter((c) => c !== e.entity_code));
      return <li key={e.entity_code} className={`ad-d${Math.min(3, e.path.length - 1)}`}><Check checked={on} disabled={above} onToggle={toggle}>{e.short_name}</Check></li>;
    })}</ul>
  );
}

function Password({ user, pw, setPw, error }: { user: UserRow; pw: string; setPw: (v: string) => void; error: string | null }) {
  const { session } = useSession();
  const [fail, setFail] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const me = user.id === session.user?.id;
  const [save, busy] = useAction(async () => {
    setFail(null);
    try {
      await api.post(`/api/users/${user.id}/password`, { password: pw });
      setPw(''); setOpen(false); refreshAll();
      toast(`${user.name} 님의 비밀번호를 정했습니다. 쓰던 기기에서는 다시 로그인해야 합니다.`);
    } catch (e) { setFail(messageOf(e)); }
  });
  if (!open) return <div className="ad-line"><span>비밀번호<small>{user.has_password === false ? '아직 정하지 않았습니다.' : '정해 두었습니다. 다시 볼 수는 없습니다.'}</small></span><Btn size="sm" onClick={() => setOpen(true)}>{user.has_password === false ? '비밀번호 정하기' : '새로 정하기'}</Btn></div>;
  return (
    <form className="stack-s" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Field label="새 비밀번호" error={fail ?? error} hint={me ? '저장하면 이 화면에서도 다시 로그인해야 합니다.' : `${PASSWORD_MIN}자 이상으로 정하고, 본인에게 직접 알려 주세요.`}><Input type="password" autoComplete="new-password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
      <div className="row"><Btn type="submit" busy={busy} disabled={!pw}>비밀번호 저장</Btn><Btn kind="quiet" onClick={() => { setOpen(false); setPw(''); setFail(null); }}>그만두기</Btn></div>
    </form>
  );
}

/** 볼 수 있는 법인이나 역할을 바꾼 뒤, 이제 맡을 수 없는데 이 사람 앞으로 남은 일을 알려 준다 */
const leftText = ({ alerts, risks }: NonNullable<UserRow['left']>): string =>
  `이제 맡을 수 없는 ${josa([alerts && `알림 ${int(alerts)}건`, risks && `Pool 리스크 ${int(risks)}개`].filter(Boolean).join('과 '), '이', '가')} 이 사람 앞으로 남아 있습니다. 새 담당자를 정해 주세요.`;

export function UserDialog({ user, onClose }: { user: UserRow | null; onClose: () => void }) {
  const { session } = useSession();
  const [d, setD] = useState({ login: user?.login ?? '', name: user?.name ?? '', title: user?.title ?? '', role: (user?.role ?? 'entity') as Role, active: user?.active ?? true, password: '' });
  // 전체를 볼 수 있는 사람은 가장 위 법인을 고른 것과 같다
  const top = session.entities.filter((e) => e.parent_code === null).map((e) => e.entity_code);
  const [scope, setScope] = useState<string[]>(!user ? [] : user.scope.includes('*') ? top : user.scope);
  const [pw, setPw] = useState('');
  const [tried, setTried] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const leave = useLeave({ d, scope, pw }, onClose);
  const set = (x: Partial<typeof d>) => { setD({ ...d, ...x }); setFail(null); };
  const all = top.length > 0 && top.every((c) => scope.includes(c));
  const err = { login: !d.login.trim() && '로그인할 때 쓸 아이디를 적어 주세요.', name: !d.name.trim() && '이름을 적어 주세요.', scope: d.role !== 'admin' && !scope.length && '볼 수 있는 법인을 하나 이상 골라 주세요.', password: !user && !d.password && '처음 쓸 비밀번호를 적어 주세요.', pw: pw && '비밀번호는 따로 저장합니다. 비밀번호 저장을 먼저 눌러 주세요.' };
  const wrong = Object.values(err).filter(Boolean).length;
  const save = async () => {
    setTried(true); setFail(null);
    if (busy) return;
    if (wrong) { toFirstError(); return; }
    setBusy(true);
    const body = { name: d.name.trim(), title: d.title.trim(), role: d.role, scope: d.role === 'admin' || all ? ['*'] : scope };
    try {
      const { left } = user ? await api.put<UserRow>(`/api/users/${user.id}`, { ...body, active: d.active }) : await api.post<UserRow>('/api/users', { ...body, login: d.login.trim(), password: d.password });
      refreshAll();
      if (user && left) toast(`${d.name.trim()} 님의 정보를 고쳤습니다. ${leftText(left)}`, 'info', left.alerts ? { label: '알림 보기', run: () => go('alerts', { assignee: user.id }) } : { label: 'Pool 보기', run: () => go('pool') });
      else toast(user ? `${d.name.trim()} 님의 정보를 고쳤습니다.` : `${josa(`${d.name.trim()} 님`, '을', '를')} 추가했습니다. 아이디와 비밀번호를 알려 주세요.`);
      onClose();
    } catch (e) { setFail(messageOf(e)); toFirstError(); } finally { setBusy(false); }
  };
  return (
    <Dialog side open busy={busy} onClose={leave} title={user ? user.name : '사용자 추가'} sub={user ? `아이디 ${user.login}` : undefined} foot={<><ToFix n={tried ? wrong : 0} /><Btn onClick={leave} disabled={busy}>그만두기</Btn><Btn kind="primary" busy={busy} onClick={() => void save()}>{user ? '저장' : '사용자 추가'}</Btn></>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {!user && <Field label="아이디" error={(tried && err.login) || null}><Input autoComplete="off" value={d.login} onChange={(e) => set({ login: e.target.value })} /></Field>}
        <div className="ad-two">
          <Field label="이름" error={(tried && err.name) || null}><Input autoComplete="off" value={d.name} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label="직책" optional><Input autoComplete="off" value={d.title} placeholder="예: 내부통제팀장" onChange={(e) => set({ title: e.target.value })} /></Field>
        </div>
        {!user && <Field label="처음 쓸 비밀번호" error={(tried && err.password) || null} hint={`${PASSWORD_MIN}자 이상으로 정하고, 본인에게 직접 알려 주세요.`}><Input type="password" autoComplete="new-password" value={d.password} onChange={(e) => set({ password: e.target.value })} /></Field>}
        <fieldset className="ad-role"><legend>역할</legend>{ROLES.map((r) => <label key={r} className={cx(d.role === r && 'on')}><input type="radio" name="role" checked={d.role === r} onChange={() => set({ role: r })} /><span><strong>{ROLE_LABEL[r]}</strong><small>{ROLE_DESC[r]}</small></span></label>)}</fieldset>
        <div className={cx('field', tried && err.scope && 'field-bad')}><label>볼 수 있는 법인</label>{d.role === 'admin' ? <p className="hint">시스템 관리자는 늘 모든 법인을 봅니다.</p> : <><p className="hint">위 법인을 고르면 그 아래 법인도 함께 보입니다.</p><ScopeTree value={scope} onChange={(v) => { setScope(v); setFail(null); }} />{tried && err.scope && <p className="hint" role="alert">{err.scope}</p>}</>}</div>
        {fail && <Notice tone="bad">{fail}</Notice>}
        <button type="submit" hidden />
      </form>
      {user && <div className="stack ad-access"><div className="ad-line"><span>시스템 사용<small>끄면 바로 로그아웃되고 다시 들어올 수 없습니다. 지난 기록은 남습니다.</small></span><Switch hideLabel label="시스템 사용" on={d.active} onToggle={(v) => set({ active: v })} /></div><Password user={user} pw={pw} setPw={setPw} error={(tried && err.pw) || null} /></div>}
    </Dialog>
  );
}

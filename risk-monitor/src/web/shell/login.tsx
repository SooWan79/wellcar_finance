// 로그인과 처음 사용 설정. 가상 자료로 돌면 사용자를 골라 바로 들어간다.
import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { Session } from '../../core/api/contract.ts';
import { PASSWORD_MIN } from '../../core/auth/password.ts';
import { api } from '../lib/api.ts';
import { messageOf } from '../lib/store.ts';
import { Btn, Dialog, Field, Fold, Input, Notice, ToFix, toFirstError, useLeave } from '../ui/index.ts';
import { DemoUsers } from './demo.tsx';
import { Logo } from './logo.tsx';

function Gate({ title, sub, children }: { title: string; sub: ReactNode; children: ReactNode }) {
  return <main className="gate"><div className="gate-box"><Logo /><h1>{title}</h1><p>{sub}</p>{children}</div></main>;
}
export function Login({ session, onDone }: { session: Session; onDone: (s: Session) => void }) {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const enter = async (path: string, body: unknown) => {
    setBusy(true);
    setError(null);
    try { onDone(await api.post<Session>(path, body)); } catch (e) { setError(messageOf(e)); setBusy(false); toFirstError(); }
  };
  const form = (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); void enter('/api/login', { login, password }); }}>
      <Field label="아이디"><Input value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" autoCapitalize="none" required /></Field>
      <Field label="비밀번호"><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
      <Btn kind="primary" type="submit" busy={busy}>로그인</Btn>
    </form>
  );
  if (session.demoUsers.length) {
    return (
      <Gate title="누구의 화면으로 볼까요" sub={`가상의 회사 ${session.groupName}의 자료입니다. 역할마다 보이는 법인과 할 수 있는 일이 다릅니다.`}>
        {error && <Notice tone="bad">{error}</Notice>}
        <DemoUsers session={session} busy={busy} onPick={(id) => void enter('/api/demo/user', { userId: id })} />
        <Fold title="아이디와 비밀번호로 들어가기">{form}</Fold>
      </Gate>
    );
  }
  return <Gate title="로그인" sub={session.groupName}>{error && <Notice tone="bad">{error}</Notice>}{form}<p className="hint">비밀번호를 잊었다면 시스템 관리자에게 다시 설정해 달라고 알려 주세요.</p></Gate>;
}

export function Setup({ onDone }: { onDone: (s: Session) => void }) {
  const [v, setV] = useState({ code: '', groupName: '', name: '', login: '', password: '', again: '' });
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    setError(null);
    if (v.password !== v.again) { toFirstError(); return; }
    setBusy(true);
    try { onDone(await api.post<Session>('/api/setup', { code: v.code, groupName: v.groupName, name: v.name, login: v.login, password: v.password })); } catch (x) { setError(messageOf(x)); setBusy(false); toFirstError(); }
  };
  return (
    <Gate title="처음 사용 설정" sub="첫 번째 관리자 계정을 만듭니다. 다른 사용자는 들어간 뒤에 추가할 수 있습니다.">
      {error && <Notice tone="bad">{error}</Notice>}
      <form onSubmit={submit}>
        <Field label="설정 코드" hint="서버를 켠 화면(콘솔)에 찍힌 8자리 코드입니다."><Input value={v.code} onChange={set('code')} autoCapitalize="characters" required /></Field>
        <Field label="회사 또는 그룹 이름"><Input value={v.groupName} onChange={set('groupName')} required /></Field>
        <Field label="이름"><Input value={v.name} onChange={set('name')} autoComplete="name" required /></Field>
        <Field label="아이디"><Input value={v.login} onChange={set('login')} autoComplete="username" autoCapitalize="none" required /></Field>
        <Field label="비밀번호" hint={`${PASSWORD_MIN}자 이상. 기억하기 쉬운 짧은 문장을 권합니다.`}><Input type="password" value={v.password} onChange={set('password')} autoComplete="new-password" required /></Field>
        <Field label="비밀번호 다시" error={tried && v.password !== v.again ? '비밀번호를 두 번 똑같이 적어 주세요.' : null}><Input type="password" value={v.again} onChange={set('again')} autoComplete="new-password" required /></Field>
        <Btn kind="primary" type="submit" busy={busy}>관리자 만들고 시작하기</Btn>
      </form>
    </Gate>
  );
}

export function PasswordDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ current: '', next: '', again: '' });
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const need = { current: v.current ? null : '지금 쓰는 비밀번호를 적어 주세요.', next: v.next ? null : '새 비밀번호를 적어 주세요.', again: v.next === v.again ? null : '새 비밀번호를 두 번 똑같이 적어 주세요.' };
  const wrong = Object.values(need).filter(Boolean).length;
  const clear = () => { setV({ current: '', next: '', again: '' }); setError(null); setTried(false); };
  const save = async () => {
    setTried(true);
    setError(null);
    if (wrong) { toFirstError(); return; }
    setBusy(true);
    try { await api.put('/api/me/password', { current: v.current, next: v.next }); clear(); onDone(); } catch (e) { setError(messageOf(e)); toFirstError(); } finally { setBusy(false); }
  };
  const leave = useLeave(v, () => { clear(); onClose(); });
  return (
    <Dialog open={open} onClose={leave} busy={busy} size="sm" title="비밀번호 바꾸기" sub="바꾸면 다른 기기에서는 다시 로그인해야 합니다." foot={<><ToFix n={tried ? wrong : 0} to="바꿀" /><Btn disabled={busy} onClick={leave}>그만두기</Btn><Btn kind="primary" busy={busy} onClick={save}>바꾸기</Btn></>}>
      {error && <Notice tone="bad">{error}</Notice>}
      <Field label="지금 비밀번호" error={tried ? need.current : null}><Input type="password" autoComplete="current-password" value={v.current} onChange={(e) => setV({ ...v, current: e.target.value })} /></Field>
      <Field label="새 비밀번호" hint={`${PASSWORD_MIN}자 이상`} error={tried ? need.next : null}><Input type="password" autoComplete="new-password" value={v.next} onChange={(e) => setV({ ...v, next: e.target.value })} /></Field>
      <Field label="새 비밀번호 다시" error={tried ? need.again : null}><Input type="password" autoComplete="new-password" value={v.again} onChange={(e) => setV({ ...v, again: e.target.value })} /></Field>
    </Dialog>
  );
}

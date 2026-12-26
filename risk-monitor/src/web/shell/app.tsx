// 전체 틀: 옆 메뉴, 상단 줄, 휴대폰 아래 메뉴, 화면 바꾸기
import { Component, Suspense, createElement, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { Notice as NoticeRow, Session } from '../../core/api/contract.ts';
import { dateTimeKo, int } from '../../core/format.ts';
import { ROLE_LABEL } from '../../core/types.ts';
import { api, whenUnauthorized } from '../lib/api.ts';
import { go, goTo, href, useRoute } from '../lib/router.ts';
import { SessionProvider, useSession } from '../lib/session.tsx';
import { ownedBy, refreshAll, rounds, startOver, themeStore, toast, useAction, useApi, usePhone, useMedia } from '../lib/store.ts';
import type { Query } from '../lib/store.ts';
import { AskHost, Btn, Dialog, Empty, Fail, Icon, Load, Popover, Segment, Skeleton, ToastHost, cx } from '../ui/index.ts';
import { RunHost } from '../views/run.tsx';
import { LiveDialog, ResetDialog, RoleDialog } from './demo.tsx';
import { Login, PasswordDialog, Setup } from './login.tsx';
import { Logo } from './logo.tsx';
import { LoadError, PAGES, menuOf } from './nav.ts';
import { ScopePicker } from './scope.tsx';
import { GlobalSearch } from './search.tsx';

function useTheme(): void {
  const t = themeStore.use();
  useEffect(() => { if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t; }, [t]);
}
type Tool = 'live' | 'role' | 'reset' | 'password' | null;

function ThemePick() {
  const t = themeStore.use();
  return <Segment label="화면 밝기" value={t} onPick={themeStore.set} options={[{ value: 'auto', label: '자동' }, { value: 'light', label: '밝게' }, { value: 'dark', label: '어둡게' }]} />;
}
function useMenu(): { key: string; name: string; group: string }[] {
  const { can } = useSession();
  return useMemo(() => Object.entries(PAGES).filter(([, p]) => !p.needs || can(p.needs)).map(([key, p]) => ({ key, name: p.name, group: p.group })), [can]);
}
function NavList({ onPick }: { onPick?: () => void }) {
  const { openAlerts } = useSession();
  const now = menuOf(useRoute().page);
  const items = useMenu();
  return (
    <>{['', 'AI 분석', '기준과 연결'].map((g) => (
      <div key={g} className="nav-group">{g && <h2>{g}</h2>}
        {items.filter((i) => i.group === g).map((i) => <a key={i.key} href={href(i.key)} aria-current={now === i.key ? 'page' : undefined} onClick={onPick}><Icon name={PAGES[i.key].icon} /><span>{i.name}</span>{i.key === 'alerts' && openAlerts > 0 && <b title="진행 중인 알림">{int(openAlerts)}</b>}</a>)}
      </div>
    ))}</>
  );
}
function DemoBox({ open }: { open: (t: Tool) => void }) {
  const { session, can } = useSession();
  if (!session.demoData) return null;
  return (
    <div className="demo-box">
      <p>가상의 회사 자료로 둘러보는 중입니다.</p>
      <Btn size="sm" icon="bolt" onClick={() => open('live')}>새 거래 넣어 보기</Btn>
      <div><button type="button" onClick={() => open('role')}>역할 바꾸기</button>{can('setting.edit') && <button type="button" onClick={() => open('reset')}>처음 상태로</button>}</div>
    </div>
  );
}
function Bell() {
  const { session, reload } = useSession();
  const [seen, setSeen] = useState(false);
  const q = useApi<NoticeRow[]>(seen ? '/api/notifications' : null);
  const [readAll] = useAction(async () => { await api.post('/api/notifications/read', {}); q.reload(); reload(); });
  return (
    <Popover align="right" width={360} button={({ open, toggle }) => <button type="button" className="bell" aria-label={`새 소식 ${session.unread}건`} aria-expanded={open} onClick={() => { setSeen(true); toggle(); }}><Icon name="bell" size={20} />{session.unread > 0 && <b>{session.unread > 99 ? '99+' : session.unread}</b>}</button>}>
      {(close) => (
        <div className="notices">
          <div className="notices-head"><strong>새 소식</strong>{session.unread > 0 && <button type="button" onClick={() => void readAll()}>모두 읽음</button>}</div>
          <Load q={q}>{(list) => (list.length ? <ul>{list.slice(0, 30).map((n) => <li key={n.id} className={n.read ? 'read' : undefined}><button type="button" onClick={() => { close(); if (!n.read) void api.post('/api/notifications/read', { ids: [n.id] }).then(() => { q.reload(); reload(); }).catch(() => {}); if (n.link) goTo(n.link); }}><strong>{n.title}</strong>{n.body && <span>{n.body}</span>}<small>{dateTimeKo(n.at, session.today)}</small></button></li>)}</ul> : <Empty title="새 소식이 없습니다" />)}</Load>
        </div>
      )}
    </Popover>
  );
}
function UserMenu({ open }: { open: (t: Tool) => void }) {
  const { session, replace } = useSession();
  const u = session.user!;
  const [logout] = useAction(async () => { await api.post('/api/logout'); const s = await api.get<Session>('/api/session'); startOver(); replace(s); });
  return (
    <Popover align="right" width={280} button={({ open: o, toggle }) => <button type="button" className="avatar" aria-label={`${u.name} 메뉴`} aria-expanded={o} onClick={toggle}>{u.name.slice(0, 1)}</button>}>
      {(close) => (
        <div className="usermenu">
          <div><strong>{u.name}</strong><small>{u.title ? `${u.title}, ` : ''}{ROLE_LABEL[u.role]}</small></div>
          <ThemePick />
          <div className="menu">
            {session.demoData && <button type="button" onClick={() => { close(); open('role'); }}><Icon name="user" /><span>역할 바꿔 보기</span></button>}
            {session.mode === 'server' && !session.demoUsers.some((d) => d.id === u.id) && <button type="button" onClick={() => { close(); open('password'); }}><Icon name="lock" /><span>비밀번호 바꾸기</span></button>}
            {session.mode === 'server' && <button type="button" onClick={() => { close(); void logout(); }}><Icon name="out" /><span>로그아웃</span></button>}
          </div>
        </div>
      )}
    </Popover>
  );
}
function Fresh() {
  const { session } = useSession();
  if (!session.asOf) return null;
  const old = session.asOf.slice(0, 10) < session.today;
  return <span className={cx('fresh', old && 'fresh-old')} title="ERP 자료를 마지막으로 받은 시각"><Icon name={old ? 'warn' : 'clock'} size={15} />{dateTimeKo(session.asOf, session.today)} 자료</span>;
}

/** 데모 링크에서 함께 보는 사람, 댓글, 공유 버튼. claude.ai가 채워 주는 자리라 다른 곳에서는 아무것도 보이지 않는다 */
const HostTools = () => <span className="host-tools">{['claude-people', 'claude-comment', 'claude-share'].map((t) => createElement(t, { key: t }))}</span>;

/** 한 화면이 깨져도 메뉴는 살아 있게 한다 */
class Guard extends Component<{ children: ReactNode; at: string }, { e: Error | null }> {
  state = { e: null as Error | null };
  static getDerivedStateFromError(e: Error) { return { e }; }
  componentDidUpdate(p: { at: string }) { if (p.at !== this.props.at && this.state.e) this.setState({ e: null }); }
  componentDidCatch(e: Error) { console.error(e); }
  render() {
    const { e } = this.state;
    if (!e) return this.props.children;
    if (e instanceof LoadError) return <Fail error={e} retry={() => location.reload()} />;
    return <Fail error={new Error('화면을 그리는 중에 문제가 생겼습니다.')} retry={() => { refreshAll(); this.setState({ e: null }); }} />;
  }
}

/** 휴대폰 아래 메뉴의 높이를 --nav에 적는다. 글자를 키우면 높아지므로 그 위에 붙는 단추들이 이 값만큼 떨어진다 */
function useNavHeight(on: boolean): RefObject<HTMLElement | null> {
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = nav.current;
    if (!el) return;
    const { style } = document.documentElement;
    const o = new ResizeObserver(() => style.setProperty('--nav', `${el.offsetHeight}px`));
    o.observe(el, { box: 'border-box' });
    return () => { o.disconnect(); style.removeProperty('--nav'); };
  }, [on]);
  return nav;
}

function Shell() {
  const { session, can, openAlerts } = useSession();
  const route = useRoute();
  const phone = usePhone();
  const wide = useMedia('(min-width: 1081px)');
  const nav = useNavHeight(phone);
  const [more, setMore] = useState(false);
  const [find, setFind] = useState(false);
  const [tool, setTool] = useState<Tool>(null);
  const key = menuOf(route.page);
  const def = PAGES[key];
  const View = def.View;
  useEffect(() => { window.scrollTo(0, 0); setMore(false); setFind(false); }, [route.page, route.id]);
  useEffect(() => { document.title = `${def.name} | 리스크 상시모니터링`; }, [def.name]);
  // 누른 링크가 앞 화면과 함께 사라졌으면 새 화면의 본문에서 이어 가게 한다
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!document.activeElement || document.activeElement === document.body) document.getElementById('main')?.focus({ preventScroll: true });
  }, [route.page, route.id]);
  const allowed = !def.needs || can(def.needs);
  const bottom: [string, string][] = [['board', '상황판'], ['alerts', '알림'], ['docs', '증빙 촬영'], ['ask', '질문']];
  return (
    <div className="app">
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>본문으로 건너뛰기</a>
      <p className="sr" aria-live="polite">{def.name} 화면</p>
      {wide && <nav className="side" aria-label="주 메뉴"><a className="side-logo" href={href('board')}><Logo /></a><NavList /><DemoBox open={setTool} /></nav>}
      <div className="body">
        <header className="topbar">
          {!wide && !phone && <Btn kind="quiet" icon="menu" aria-label="메뉴" onClick={() => setMore(true)} />}
          <ScopePicker />
          {phone ? <Btn kind="quiet" icon="search" aria-label="찾기와 질문" onClick={() => setFind(true)} /> : <GlobalSearch />}
          <span className="topbar-end">{!phone && <Fresh />}{!phone && session.mode === 'demo' && <HostTools />}<Bell /><UserMenu open={setTool} /></span>
        </header>
        <main id="main" tabIndex={-1}>
          <Guard at={route.raw}>
            {allowed ? <Suspense fallback={<Skeleton lines={8} />}><View /></Suspense> : <Empty icon="lock" title="이 화면을 볼 권한이 없습니다">필요하면 시스템 관리자에게 권한을 요청해 주세요.</Empty>}
          </Guard>
        </main>
      </div>
      {phone && (
        <nav ref={nav} className="bottom" aria-label="주 메뉴">
          {bottom.map(([k, n]) => <a key={k} href={k === 'docs' ? href('docs', { shoot: 1 }) : href(k)} className={k === 'docs' ? 'shoot' : undefined} aria-current={key === k ? 'page' : undefined}><Icon name={k === 'docs' ? 'camera' : PAGES[k].icon} size={k === 'docs' ? 24 : 21} /><span>{n}</span>{k === 'alerts' && openAlerts > 0 && <b title="진행 중인 알림">{int(openAlerts)}</b>}</a>)}
          <button type="button" aria-expanded={more} onClick={() => setMore(true)}><Icon name="menu" size={21} /><span>전체</span></button>
        </nav>
      )}
      <Dialog open={more} onClose={() => setMore(false)} title="전체 메뉴" size="sm"><div className="more">{phone && session.mode === 'demo' && <HostTools />}<NavList onPick={() => setMore(false)} /><DemoBox open={(t) => { setMore(false); setTool(t); }} /></div></Dialog>
      <Dialog open={find} onClose={() => setFind(false)} title="찾기와 질문"><GlobalSearch autoFocus onDone={() => setFind(false)} /></Dialog>
      <LiveDialog open={tool === 'live'} onClose={() => setTool(null)} />
      <RoleDialog open={tool === 'role'} onClose={() => setTool(null)} />
      <ResetDialog open={tool === 'reset'} onClose={() => setTool(null)} />
      <PasswordDialog open={tool === 'password'} onClose={() => setTool(null)} onDone={() => { setTool(null); toast('비밀번호를 바꿨습니다.'); }} />
    </div>
  );
}

export function App() {
  useTheme();
  const q = useApi<Session>('/api/session');
  const round = rounds.use();
  // 로그아웃하지 않고도 사람이 바뀐다: 다른 탭에서 다른 사람으로 들어왔거나 로그인이 풀린 뒤 다른 사람이 들어왔을 때
  const user = q.data?.user?.id;
  useLayoutEffect(() => { if (user) ownedBy(user); }, [user]);
  useEffect(() => { whenUnauthorized(q.reload); }, [q.reload]);
  // 알림 수와 자료 시각이 화면을 열어 둔 채로도 바뀌게 가끔 다시 읽는다
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === 'visible') q.reload(); }, 90_000); return () => clearInterval(t); }, [q.reload]);
  const enter = (s: Session) => { refreshAll(); q.set(s); if (!s.user) return; go('board'); };
  if (!q.data) return q.error ? <main className="gate"><Fail error={q.error} retry={q.reload} /></main> : <main className="gate"><Skeleton lines={3} /></main>;
  return (
    <>
      {q.data.needsSetup ? <Setup onDone={enter} /> : !q.data.user ? <Login session={q.data} onDone={enter} /> : <SessionProvider q={q as Query<Session> & { data: Session }}><Shell key={`${user} ${round}`} /><RunHost /></SessionProvider>}
      <AskHost /><ToastHost />
    </>
  );
}

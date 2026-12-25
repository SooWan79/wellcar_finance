// 질문하기: 우리말로 물으면 자료를 조회해 답하고, 묻고 답한 것을 노트로 쌓는다. #ask?t=대화 번호, #ask?q=바로 물을 말
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AskThread, AskTurn } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';
import { go, href, patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { useApi, useMedia, usePhone } from '../../lib/store.ts';
import { Btn, Empty, Fail, Icon, LinkBtn, Menu, Sheet, Skeleton } from '../../ui/index.ts';
import { QuestionBox } from './box.tsx';
import { EntryView } from './entry.tsx';
import { Home } from './home.tsx';
import { askAgain, askNow, closeNote, draftStore, noteStore, openNote } from './note.ts';
import type { Entry, Note } from './note.ts';
import { Rail, RailButtons, useErase } from './rail.tsx';
import './ask.css';

const calm = (): ScrollBehavior => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
const place = (key: string): HTMLElement | null => document.querySelector(`[data-key="${key}"]`);
/** 다른 화면에 다녀왔을 때 읽던 자리로 돌려놓는다 */
let left: { id: string | null; y: number } | null = null;

/** 저장된 대화를 읽어 노트로 연다 */
function Opening({ id }: { id: string }) {
  const { session } = useSession();
  const q = useApi<{ thread: AskThread; turns: AskTurn[] }>(`/api/ask/threads/${encodeURIComponent(id)}`);
  const ready = !q.loading && q.data?.thread.id === id ? q.data : null;
  useEffect(() => { if (ready) openNote(session.user!.id, id, ready.thread.title, ready.turns); }, [ready, id, session.user]);
  if (!q.error) return <Sheet><Skeleton lines={7} /></Sheet>;
  return q.error.status === 404
    ? <Sheet><Empty icon="ask" title="찾는 대화가 없습니다" action={<LinkBtn href={href('ask')}>새로 묻기</LinkBtn>}>지웠거나 다른 분의 대화일 수 있습니다.</Empty></Sheet>
    : <Fail error={q.error} retry={q.reload} />;
}

function NoteView({ n, wide, onAsk }: { n: Note; wide: boolean; onAsk: (q: string) => void }) {
  const { session, scope } = useSession();
  const erase = useErase();
  const phone = usePhone();
  const [below, setBelow] = useState(false);
  const last = n.entries.at(-1);
  const running = last?.state === 'running';
  const again = useCallback((e: Entry) => askAgain(e, { user: session.user!.id, scope }), [session.user, scope]);
  const rephrase = useCallback((q: string) => { draftStore.set(q); document.querySelector<HTMLElement>('.ak-box textarea')?.focus(); }, []);

  // 물은 사람은 그 답의 처음을 보게 한다. 답이 길어지는 동안에는 화면을 움직이지 않는다
  const asked = useRef<string | null>(running ? null : n.asked);
  useEffect(() => {
    if (!n.asked || asked.current === n.asked) return;
    asked.current = n.asked;
    if (n.entries.length > 1) place(n.asked)?.scrollIntoView({ block: 'start', behavior: calm() });
    else window.scrollTo(0, 0);
  }, [n.asked, n.entries.length]);
  // 기다리는 사이에 다른 답을 읽고 있으면 끌고 가지 않고 알리기만 한다
  const was = useRef(running);
  useEffect(() => {
    const seen = () => { const r = n.asked && place(n.asked)?.getBoundingClientRect(); return !r || (r.top < innerHeight - 160 && r.bottom > 90); };
    if (was.current && !running && !seen()) setBelow(true);
    was.current = running;
    if (!below) return;
    const f = () => { if (seen()) setBelow(false); };
    addEventListener('scroll', f, { passive: true });
    return () => removeEventListener('scroll', f);
  }, [running, below, n.asked]);
  useLayoutEffect(() => {
    const at = left;
    left = null;
    if (at && at.id === n.id && at.y > 0) requestAnimationFrame(() => window.scrollTo(0, at.y));
    return () => { left = { id: noteStore.get()?.id ?? null, y: window.scrollY }; };
  }, [n.id]);

  const menu = n.id ? [{ label: '대화 지우기', icon: 'trash' as const, danger: true, run: () => void erase({ id: n.id!, title: n.title }) }] : [];
  return (
    <>
      <div className="ak-head">
        <div className="ak-tools"><a className="back" href={href('ask')} onClick={closeNote}><Icon name="left" size={16} />질문하기</a>
          <span className="row">{!wide && !phone && <RailButtons />}<Btn size="sm" icon="plus" onClick={() => { closeNote(); go('ask'); }}>새 질문</Btn>{phone ? <RailButtons menu={menu} /> : menu.length > 0 && <Menu size="sm" label="이 대화 메뉴" items={menu} />}</span></div>
        <h1>{n.entries[0]?.question ?? n.title}</h1>
        {n.entries.length > 1 && <p className="muted">질문 {int(n.entries.length)}개를 이어서 물었습니다.</p>}
      </div>
      <div className="ak-list">{n.entries.map((e, i) => <EntryView key={e.key} e={e} first={i === 0} last={e === last} room={e.key === n.asked && i > 0} onAsk={onAsk} onAgain={again} onRephrase={rephrase} />)}</div>
      <div className="ak-foot">
        {below && <Btn size="sm" icon="ask" className="ak-new" onClick={() => { setBelow(false); place(n.asked!)?.scrollIntoView({ block: 'start', behavior: calm() }); }}>답이 나왔습니다. 보러 가기</Btn>}
        <QuestionBox running={running} onAsk={onAsk} />
      </div>
    </>
  );
}

export default function Ask() {
  const { session, scope } = useSession();
  const { q } = useRoute();
  const user = session.user!.id;
  const wide = useMedia('(min-width: 961px)');
  const kept = noteStore.use();
  const n = kept?.user === user ? kept : null;
  const [given, t] = [q.get('q'), q.get('t')];
  // 새로 고쳤을 때 두 번 묻지 않게 주소에서 먼저 지우고 묻는다
  useEffect(() => { if (given) { patchQuery({ q: null, t: null }); void askNow(given.slice(0, 500), { user, scope }, true); } }, [given, user, scope]);
  const showing = t ? (n?.id === t ? n : null) : n && n.id === null ? n : null;
  const inNote = !!showing;
  const onAsk = useCallback((text: string) => void askNow(text, { user, scope }, !inNote), [user, scope, inNote]);
  return (
    <div className={wide ? 'split ak' : 'ak'}>
      <div className="stack ak-main">
        {showing ? <NoteView key={showing.entries[0]?.key} n={showing} wide={wide} onAsk={onAsk} /> : t ? <Opening key={t} id={t} /> : given ? <Skeleton lines={7} /> : <Home wide={wide} onAsk={onAsk} />}
      </div>
      {wide && <Rail />}
    </div>
  );
}

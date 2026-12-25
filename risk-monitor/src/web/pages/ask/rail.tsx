// 옆 칸: 지난 노트와 데이터 사전. 좁은 화면에서는 단추를 눌러 창으로 연다.
import { useEffect, useRef, useState } from 'react';
import type { AskThread } from '../../../core/api/contract.ts';
import { dateKo, dateTimeKo } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { go, href, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { toast, useAction, useApi } from '../../lib/store.ts';
import type { Query } from '../../lib/store.ts';
import { Btn, Dialog, Fail, Menu, Segment, Skeleton, ask, cx } from '../../ui/index.ts';
import type { MenuItem } from '../../ui/index.ts';
import { closeNote, noteStore } from './note.ts';
import { Words } from './words.tsx';

type Tab = 'past' | 'words';

/** 새 답이 저장되면 목록도 새로 읽는다. 읽는 동안 목록을 흐리게 하지 않으려고 Load를 쓰지 않는다 */
function useThreads(): Query<AskThread[]> {
  const q = useApi<AskThread[]>('/api/ask/threads');
  const n = noteStore.use();
  const saved = `${n?.id ?? ''}:${n?.entries.filter((e) => e.turn).length ?? 0}`;
  const { reload } = q;
  const seen = useRef(saved);
  useEffect(() => { if (seen.current !== saved) { seen.current = saved; reload(); } }, [saved, reload]);
  return q;
}
export function useErase(): (t: { id: string; title: string }) => Promise<boolean> {
  const open = useRoute().q.get('t');
  const [erase] = useAction(async (t: { id: string; title: string }) => {
    if (!(await ask({ title: '이 대화를 지울까요?', text: `'${t.title}'에서 묻고 받은 답이 모두 사라집니다. 대시보드에 담은 것과 만든 지표는 그대로 남습니다.`, ok: '대화 지우기', danger: true }))) return;
    await api.del(`/api/ask/threads/${encodeURIComponent(t.id)}`);
    if (noteStore.get()?.id === t.id) closeNote();
    if (open === t.id) go('ask');
    toast('대화를 지웠습니다.');
  });
  return erase;
}

function Past({ onDone }: { onDone?: () => void }) {
  const { session } = useSession();
  const q = useThreads();
  const now = useRoute().q.get('t');
  const n = noteStore.use();
  const erase = useErase();
  const remove = async (t: AskThread) => { if (await erase(t)) q.reload(); };
  const jump = (key: string) => { onDone?.(); requestAnimationFrame(() => document.querySelector(`[data-key="${key}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })); };
  if (!q.data) return q.error ? <Fail error={q.error} retry={q.reload} /> : <Skeleton lines={5} />;
  if (!q.data.length) return <p className="none">아직 물어본 것이 없습니다. 물어본 것은 본인에게만 보입니다.</p>;
  return (
    <ul className="ak-past">{q.data.map((t) => {
      const on = t.id === now;
      const list = on && n?.id === t.id ? n.entries : [];
      return (
        <li key={t.id} className={cx(on && 'on')}>
          <div><a href={href('ask', { t: t.id })} aria-current={on ? 'page' : undefined} onClick={onDone}><span>{t.title}</span><small title={dateTimeKo(t.updated_at, session.today)}>{t.updated_at.slice(0, 10) === session.today ? `오늘 ${t.updated_at.slice(11, 16)}` : dateKo(t.updated_at, session.today)}</small></a>
            <Btn size="sm" kind="quiet" icon="trash" aria-label={`${t.title} 지우기`} onClick={() => void remove(t)} /></div>
          {list.length > 1 && <ol>{list.slice(1).map((e) => <li key={e.key}><button type="button" onClick={() => jump(e.key)}>{e.question}</button></li>)}</ol>}
        </li>
      );
    })}</ul>
  );
}

export function Rail() {
  const [tab, setTab] = useState<Tab>('past');
  return (
    <aside className="sheet ak-rail" aria-label="지난 질문과 데이터 사전">
      <Segment label="옆 칸에 볼 것" value={tab} onPick={setTab} options={[{ value: 'past', label: '지난 질문' }, { value: 'words', label: '데이터 사전' }]} />
      <div className="ak-rail-body">{tab === 'past' ? <Past /> : <Words />}</div>
    </aside>
  );
}
/** 옆 칸이 없는 폭에서 같은 내용을 단추로 연다. 메뉴를 주면 단추 대신 그 안에 넣는다(휴대폰) */
export function RailButtons({ menu }: { menu?: MenuItem[] }) {
  const [open, setOpen] = useState<Tab | null>(null);
  const close = () => setOpen(null);
  return (
    <>
      {menu ? <Menu size="sm" label="이 대화 메뉴" items={[{ label: '지난 질문', icon: 'clock', run: () => setOpen('past') }, { label: '데이터 사전', icon: 'books', run: () => setOpen('words') }, ...menu]} /> : <>
        <Btn size="sm" icon="clock" onClick={() => setOpen('past')}>지난 질문</Btn>
        <Btn size="sm" icon="books" onClick={() => setOpen('words')}>데이터 사전</Btn>
      </>}
      <Dialog side size="sm" open={open === 'past'} onClose={close} title="지난 질문"><Past onDone={close} /></Dialog>
      <Dialog side size="sm" open={open === 'words'} onClose={close} title="데이터 사전"><Words onDone={close} /></Dialog>
    </>
  );
}

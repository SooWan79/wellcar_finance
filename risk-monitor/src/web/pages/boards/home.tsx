// 대시보드 고르기와 만들기
import type { Board } from '../../../core/api/contract.ts';
import { dateKo, int } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { go, href } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, useAction } from '../../lib/store.ts';
import { Btn, PageHead, Sheet, Table, Tag } from '../../ui/index.ts';
import { GoalBox } from '../agent/goal.tsx';
import { buildJob, buildText } from './store.ts';

const EXAMPLES = ['해외법인의 지급과 접대비를 한눈에 보고 싶어요', '이번 달 법인카드에서 확인할 것을 모아 주세요', '재고와 받지 못한 돈의 흐름을 보여 주세요'];

function List({ list, title, empty, shared }: { list: Board[]; title: string; empty: string; shared?: boolean }) {
  const { session } = useSession();
  return (
    <Sheet title={title}>
      <Table label={title} rows={list} rowKey={(b) => b.id} name={(b) => b.name} onRow={(b) => go('boards', {}, b.id)} empty={<p className="muted">{empty}</p>} cols={[
        { key: 'name', label: '이름', phone: 'title', wrap: true, render: (b) => <a className="bo-item" href={href('boards', {}, b.id)} tabIndex={-1}><strong>{b.name}</strong><small>{b.widgets.length ? `${b.widgets.slice(0, 3).map((w) => w.title).join(', ')}${b.widgets.length > 3 ? ` 등 ${int(b.widgets.length)}개` : ''}` : '아직 담은 위젯이 없습니다.'}</small></a> },
        shared ? { key: 'owner', label: '만든 사람', render: (b) => b.owner } : { key: 'shared', label: '공유', render: (b) => (b.shared ? <Tag tone="blue">공유 중</Tag> : <span className="muted">나만 봄</span>) },
        { key: 'at', label: '고친 날', align: 'right', render: (b) => dateKo(b.updated_at, session.today) },
      ]} />
    </Sheet>
  );
}

export function Home({ boards }: { boards: Board[] }) {
  const { session, scope, scopeLabel } = useSession();
  const goal = buildText.use();
  const mine = boards.filter((b) => b.mine);
  const theirs = boards.filter((b) => !b.mine);
  const [blank, making] = useAction(async () => { const b = await api.post<Board>('/api/boards', { name: '새 대시보드' }); refreshAll(); go('boards', { edit: 'add' }, b.id); });
  return (
    <div className="stack bo">
      <PageHead title="내 대시보드" sub={mine.length ? `내가 만든 것이 ${int(mine.length)}개, 공유받은 것이 ${int(theirs.length)}개 있습니다.` : `아직 만든 것이 없습니다.${theirs.length ? ` 공유받은 ${int(theirs.length)}개를 열어 보거나 복사해서 쓸 수 있습니다.` : ''}`} actions={<Btn icon="plus" busy={making} onClick={() => void blank()}>빈 대시보드 만들기</Btn>} />
      <Sheet>
        <GoalBox label="목표를 말하면 만들어 드립니다" placeholder="예: 해외법인의 지급과 접대비를 한눈에 보고 싶어요" rows={2} value={goal} onChange={buildText.set} action="대시보드 만들기" icon="layout" hint="위젯을 4개에서 8개까지 골라 담습니다."
          onStart={() => buildJob.start({ goal: goal.trim(), scope, scopeLabel, user: session.user!.id })}>
          <div className="bo-try">{EXAMPLES.map((t) => <button key={t} type="button" className="chip" aria-pressed={goal === t} onClick={() => buildText.set(t)}>{t}</button>)}</div>
        </GoalBox>
      </Sheet>
      <List list={mine} title="내가 만든 대시보드" empty="위에 보고 싶은 것을 적거나, 공유받은 대시보드를 복사해 시작해 보세요." />
      {theirs.length > 0 && <List list={theirs} title="공유받은 대시보드" empty="" shared />}
    </div>
  );
}

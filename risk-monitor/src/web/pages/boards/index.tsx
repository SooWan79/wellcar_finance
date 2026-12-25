// 내 대시보드: #boards는 고르기와 만들기, #boards-번호는 하나 보기와 고치기
import { useEffect } from 'react';
import type { Board } from '../../../core/api/contract.ts';
import { href, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { useApi } from '../../lib/store.ts';
import { Empty, LinkBtn, Load, Skeleton } from '../../ui/index.ts';
import { Build } from './build.tsx';
import { Home } from './home.tsx';
import { buildJob } from './store.ts';
import { BoardPage } from './view.tsx';
import '../agent/agent.css';
import './boards.css';

export default function Boards() {
  const { id } = useRoute();
  const { session } = useSession();
  const q = useApi<Board[]>('/api/boards');
  const job = buildJob.use();
  const mine = job?.ask.user === session.user!.id;
  useEffect(() => { if (job && !mine) buildJob.clear(); }, [job, mine]);
  if (!id && job && mine) return <Build job={job} />;
  return (
    <Load q={q} lines={8}>{(boards) => {
      if (!id) return <Home boards={boards} />;
      const b = boards.find((x) => x.id === id);
      // 방금 만든 것은 목록을 다시 받을 때까지 잠깐 보이지 않는다
      if (!b) return q.loading ? <Skeleton lines={8} /> : <Empty icon="layout" title="이 대시보드를 볼 수 없습니다" action={<LinkBtn href={href('boards')}>내 대시보드로 가기</LinkBtn>}>이미 지웠거나, 만든 분이 공유를 끝냈습니다.</Empty>;
      return <BoardPage key={b.id} b={b} all={boards} />;
    }}</Load>
  );
}

// 실행 기록
import type { RunSummary } from '../../../core/api/contract.ts';
import { dateTimeKo, dec, int } from '../../../core/format.ts';
import { patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { Empty, Health, Pager, Sheet, Table } from '../../ui/index.ts';
import { RunButton } from '../../views/run.tsx';

const SIZE = 15;
/** 무엇이 점검을 시작했는지 */
const WHY: Record<string, string> = { 예약: '정해진 시각에 자동으로', '직접 실행': '담당자가 직접', '데이터 수집': '새 자료를 받은 뒤', 데모: '가상 거래를 넣은 뒤', '설정 변경': '기준을 바꾼 뒤' };
const whyText = (r: RunSummary): string => (r.by_name && r.trigger === '직접 실행' ? `${r.by_name}님이 직접` : r.by_name && r.trigger === '데이터 수집' ? `${r.by_name}님이 새 자료를 받은 뒤` : WHY[r.trigger] ?? r.trigger);
const count = (n: number) => (n ? <strong>{int(n)}건</strong> : <span className="muted">없음</span>);

export function Runs({ list }: { list: RunSummary[] }) {
  const { session } = useSession();
  const { q } = useRoute();
  if (!list.length) return <Sheet><Empty icon="clock" title="아직 점검한 기록이 없습니다" action={<RunButton />} /></Sheet>;
  const page = Math.min(Math.max(1, Number(q.get('page')) || 1), Math.ceil(list.length / SIZE));
  const bad = list.filter((r) => r.status === '실패').length;
  const made = list.reduce((a, r) => a + r.created, 0);
  return (
    <Sheet flush title={`최근 점검 ${int(list.length)}번에서 새 알림 ${int(made)}건이 나왔습니다`} sub={bad ? `${int(bad)}번은 끝까지 돌지 못했습니다.` : '모두 끝까지 돌았습니다. 저절로 풀린 알림은 자료가 바뀌어 조건에 더는 맞지 않는 건입니다.'}>
      <Table label="실행 기록" rows={list.slice((page - 1) * SIZE, page * SIZE)} rowKey={(r) => r.id} cols={[
        { key: 'at', label: '시작한 때', phone: 'title', render: (r) => <span className="num">{dateTimeKo(r.started_at, session.today)}</span> },
        { key: 'why', label: '시작 방법', wrap: true, render: (r) => <span>{whyText(r)}{r.error && <small className="eg-error">{r.error}</small>}</span> },
        { key: 'created', label: '새 알림', align: 'right', render: (r) => count(r.created + r.reopened) },
        { key: 'resolved', label: '저절로 풀림', align: 'right', render: (r) => count(r.resolved) },
        { key: 'open', label: '남은 알림', align: 'right', phone: 'hide', render: (r) => (r.status === '완료' ? `${int(r.open)}건` : '-') },
        { key: 'ms', label: '걸린 시간', align: 'right', phone: 'hide', render: (r) => (r.finished_at ? `${dec(r.ms / 1000)}초` : '-') },
        { key: 'status', label: '결과', phone: 'side', render: (r) => <Health value={r.status} /> },
      ]} />
      <Pager page={page} size={SIZE} total={list.length} unit="번" onPage={(p) => patchQuery({ page: p === 1 ? null : p })} />
    </Sheet>
  );
}

// 목표를 적거나 준비된 조사를 고르고, 지난 보고서로 간다
import type { AgentReportItem, Playbook } from '../../../core/api/contract.ts';
import { dateKo, dateTimeKo, int } from '../../../core/format.ts';
import { go, href, patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { useApi, usePhone } from '../../lib/store.ts';
import { Icon, Load, PageHead, Pager, SearchBox, Sheet, Table } from '../../ui/index.ts';
import { GoalBox } from './goal.tsx';
import { agentJob, goalText } from './text.tsx';

const SIZE = 10;

function Books({ list, goal }: { list: Playbook[]; goal: string }) {
  const phone = usePhone();
  return (
    <section className="ag-books">
      <h2>준비된 조사에서 고르기</h2>
      <ul>
        {list.map((b) => {
          const on = goal === b.goal;
          return (
            <li key={b.id}>
              <button type="button" aria-pressed={on} onClick={() => { goalText.set(on ? '' : b.goal); if (!on) document.querySelector('.ag-goal')?.scrollIntoView({ block: phone ? 'start' : 'nearest' }); }}>
                <strong>{on && <Icon name="check" size={15} />}{b.title}</strong><span>{b.desc}</span><small>{b.minutes}분 안에</small>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Reports({ list }: { list: AgentReportItem[] }) {
  const { session } = useSession();
  const { q } = useRoute();
  const word = q.get('q') ?? '';
  const hits = word.trim() ? list.filter((r) => [r.title, r.headline, r.goal, r.scope_label, r.author].join(' ').toLowerCase().includes(word.trim().toLowerCase())) : list;
  const page = Math.min(Math.max(1, Number(q.get('page')) || 1), Math.max(1, Math.ceil(hits.length / SIZE)));
  return (
    <Sheet title={list.length ? `지난 보고서가 ${int(list.length)}건 있습니다` : '아직 만든 보고서가 없습니다'} sub={list.length ? undefined : '위에서 조사를 고르고 시작하면 결과가 여기에 쌓입니다.'} className="ag-past"
      actions={(list.length > SIZE || word) && <SearchBox value={word} placeholder="보고서 찾기" onChange={(v) => patchQuery({ q: v, page: null })} />}>
      {list.length > 0 && (
        <Table label="지난 보고서" rows={hits.slice((page - 1) * SIZE, page * SIZE)} rowKey={(r) => r.id} onRow={(r) => go('report', {}, r.id)} empty={<p className="none">'{word}'에 맞는 보고서가 없습니다. 다른 말로 찾아 주세요.</p>} cols={[
          { key: 'what', label: '알아낸 것', phone: 'title', wrap: true, render: (r) => <a className="ag-item" href={href('report', {}, r.id)} tabIndex={-1}><strong>{r.headline}</strong><small>{r.title}</small></a> },
          { key: 'scope', label: '살펴본 곳', render: (r) => r.scope_label },
          { key: 'who', label: '만든 사람', phone: 'hide', render: (r) => r.author },
          { key: 'at', label: '만든 때', align: 'right', render: (r) => <span title={dateTimeKo(r.created_at, session.today)}>{dateKo(r.created_at, session.today)}</span> },
        ]} />
      )}
      <Pager page={page} size={SIZE} total={hits.length} onPage={(p) => patchQuery({ page: p === 1 ? null : p })} />
    </Sheet>
  );
}

export function Home() {
  const { session, scope, scopeLabel } = useSession();
  const goal = goalText.use();
  const books = useApi<Playbook[]>('/api/agent/playbooks');
  const reports = useApi<AgentReportItem[]>('/api/agent/reports');
  const start = () => agentJob.start({ goal: goal.trim(), scope, scopeLabel, user: session.user!.id, playbook: books.data?.find((b) => b.goal === goal.trim())?.id });
  return (
    <div className="stack ag">
      <PageHead title="심층 분석" sub="알고 싶은 것을 적으면 자료를 여러 단계로 나누어 조사하고, 근거와 할 일을 보고서로 정리합니다." />
      <Sheet>
        <GoalBox label="무엇을 살펴볼까요?" placeholder="예: 최근 계좌를 바꾼 거래처에 나간 지급을 찾아 주세요." value={goal} onChange={goalText.set} action="분석 시작" icon="play" onStart={start} hint="법인이나 기간을 목표에 적으면 그만큼 좁혀서 봅니다." />
        <Load q={books} lines={6}>{(list) => <Books list={list} goal={goal} />}</Load>
      </Sheet>
      <Load q={reports}>{(list) => <Reports list={list} />}</Load>
    </div>
  );
}

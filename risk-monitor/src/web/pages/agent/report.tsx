// 보고서: 결론, 할 일, 발견과 근거, 보지 못한 것, 조사한 과정
import type { AgentReport } from '../../../core/api/contract.ts';
import { dateTimeKo, int } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { saveFile } from '../../lib/host.ts';
import { go, href } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, toast, useAction, useApi, usePhone } from '../../lib/store.ts';
import { Btn, Empty, Fold, Icon, LinkBtn, Load, Menu, Sheet, Table, ask } from '../../ui/index.ts';
import { reportHtml } from './export.tsx';
import { Finding, Proof } from './finding.tsx';
import { Step } from './live.tsx';
import { agentJob, marked, place, withAlerts } from './text.tsx';

function Todo({ r }: { r: AgentReport }) {
  if (!r.actions.length) return null;
  return (
    <Sheet title={`할 일 ${int(r.actions.length)}가지`} className="ag-todo">
      <Table label="할 일" rows={r.actions} rowKey={(a) => a.what} cols={[
        { key: 'what', label: '무엇을', phone: 'title', wrap: true, render: (a) => withAlerts(a.what) },
        { key: 'who', label: '누가', render: (a) => a.who },
        { key: 'when', label: '언제까지', align: 'right', render: (a) => <strong>{a.when}</strong> },
      ]} />
    </Sheet>
  );
}

function Report({ r }: { r: AgentReport }) {
  const { session, nameOf, entity } = useSession();
  const user = session.user!;
  const phone = usePhone();
  const { of, left } = place(r);
  const [save, saving] = useAction(async () => {
    await saveFile(`심층 분석 ${r.title} ${r.created_at.slice(0, 10)}.html`, reportHtml(r, session.demoData), 'text/html;charset=utf-8');
  });
  const [remove, removing] = useAction(async () => {
    if (!(await ask({ title: '이 보고서를 지울까요?', text: '지운 보고서는 되돌릴 수 없습니다. 관련 알림과 원장 자료는 그대로 남습니다.', ok: '보고서 지우기', danger: true }))) return;
    await api.del(`/api/agent/reports/${r.id}`);
    go('agent');
    refreshAll();
    toast('보고서를 지웠습니다.');
  });
  const again = () => { agentJob.start({ goal: r.goal, scope: r.scope, scopeLabel: r.scope === 'ALL' || entity(r.scope) ? r.scope_label : nameOf(r.scope), user: user.id }); go('agent'); };
  const mine = r.author === user.name || user.role === 'admin';
  const acts = (
    <div className="acts">
      <Btn icon="refresh" onClick={again}>{phone ? '다시 분석' : '같은 목표로 다시 분석'}</Btn>
      <Btn kind="primary" icon="download" busy={saving} onClick={() => void save()}>HTML 파일로 저장</Btn>
      {mine && <Menu label="보고서 메뉴" items={[{ label: '보고서 지우기', icon: 'trash', danger: true, disabled: removing, run: () => void remove() }]} />}
    </div>
  );
  return (
    <div className="stack ag">
      <div className="ag-top">
        <a className="back" href={href('agent')}><Icon name="left" size={16} />심층 분석</a>
        {!phone && acts}
      </div>
      <section className="sheet ag-lead">
        <p className="ag-meta">{r.title}</p>
        <h1>{marked(r.headline, r.findings.map((f) => f.amount_krw))}</h1>
        <p className="ag-sum">{withAlerts(r.summary)}</p>
        <p className="muted small">{r.scope_label}의 자료로 {r.author} 님이 {dateTimeKo(r.created_at, session.today)}에 만들었습니다. 그 뒤에 바뀐 자료는 담겨 있지 않습니다.</p>
        {phone && acts}
      </section>
      <Todo r={r} />
      {r.findings.map((f, i) => <Finding key={i} f={f} proof={of[i]} />)}
      {r.limits.length > 0 && <Sheet title="이 분석이 보지 못한 것"><ul className="ag-limits">{r.limits.map((x) => <li key={x}>{x}</li>)}</ul></Sheet>}
      <Sheet className="ag-how">
        <Fold title={`어떻게 조사했는지 보기 (${int(r.steps.length)}단계)`}>
          <p className="muted small">목표: {r.goal}</p>
          <ol className="ag-log">{r.steps.map((s) => <Step key={s.id} step={s} />)}</ol>
          {left.length > 0 && <div className="ag-more"><h3>발견에 싣지 않은 근거</h3>{left.map((e) => <Fold key={e.id} title={e.title}><Proof e={e} /></Fold>)}</div>}
          <p className="hint">{r.engine === '내장 분석 엔진' ? '내장 분석 엔진이 정해 둔 절차에 따라 조사했습니다.' : `언어 모델 ${r.engine}이 조사 순서를 정했습니다.`}</p>
        </Fold>
      </Sheet>
    </div>
  );
}

export function ReportPage({ id }: { id: string }) {
  const q = useApi<AgentReport>(`/api/agent/reports/${encodeURIComponent(id)}`);
  if (q.error?.status === 404) return <Empty icon="trace" title="이 보고서를 볼 수 없습니다" action={<LinkBtn href={href('agent')}>심층 분석으로 가기</LinkBtn>}>이미 지웠거나, 맡지 않은 법인의 자료로 만든 보고서입니다.</Empty>;
  // 앞에 보던 보고서가 잠깐 남아 보이지 않게 번호가 맞을 때만 그린다
  return <Load q={q.data && q.data.id !== id ? { ...q, data: undefined } : q} lines={9}>{(r) => <Report key={r.id} r={r} />}</Load>;
}

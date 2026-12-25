// 조사하는 동안: 왼쪽에 단계, 오른쪽에 방금 찾은 근거. 휴대폰에서는 그 단계 바로 아래에 근거를 편다.
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AgentEvidence, AgentStep } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';
import { usePhone } from '../../lib/store.ts';
import { Btn, Icon, Notice, PageHead, Sheet, cx } from '../../ui/index.ts';
import { ResultView } from '../../views/result.tsx';
import type { Entry, Job } from './job.ts';
import { agentJob, goalText, speed } from './text.tsx';

/** 조사 단계 하나. 무엇을, 왜 했고, 무엇을 알아냈는지 */
export function Step({ step, stopped, on, onPick, children }: { step: AgentStep; /** 도는 중에 멈췄다 */ stopped?: boolean; on?: boolean; onPick?: () => void; children?: ReactNode }) {
  const run = step.state === 'running' && !stopped;
  const body = (
    <>
      <span className="ag-dot">{run ? <span className="spin" /> : step.state === 'done' ? <Icon name="check" size={16} /> : <Icon name={step.state === 'error' ? 'warn' : 'stop'} size={16} />}</span>
      <span className="ag-step-main">
        <strong>{step.title}</strong>
        {step.detail && <span className="ag-why">{step.detail}</span>}
        {step.summary && <span className={cx('ag-found', step.state === 'error' && 'red')}>{step.summary}</span>}
      </span>
      {step.ms != null && <small className="num">{speed(step.ms)}</small>}
    </>
  );
  return <li className={cx('ag-step', run && 'ag-now')}>{onPick ? <button type="button" aria-pressed={on} title="이 단계에서 찾은 근거 보기" onClick={onPick}>{body}</button> : <div>{body}</div>}{children}</li>;
}

const evidenceOf = (log: Entry[], id: number | null): AgentEvidence | null => {
  const steps = log.filter((x) => x.k === 'step');
  if (id != null) return steps.find((x) => x.step.id === id)?.evidence ?? null;
  return steps.findLast((x) => x.evidence)?.evidence ?? null;
};

export function Live({ job }: { job: Job<unknown> }) {
  const phone = usePhone();
  const [pin, setPin] = useState<number | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const steps = job.log.filter((x) => x.k === 'step');
  const done = steps.filter((x) => x.step.state === 'done').length;
  const running = job.state === 'running';
  const shown = evidenceOf(job.log, pin);
  const at = steps.find((x) => x.evidence && x.evidence === shown)?.step.id;
  // 새 단계가 화면 아래로 조금 벗어났을 때만 따라 내려간다. 위로 올려 읽는 중이면 그대로 둔다
  useEffect(() => {
    const top = end.current?.getBoundingClientRect().top ?? 0;
    if (running && pin == null && top > innerHeight - 90 && top < innerHeight + 520) end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [job.log, running, pin]);
  const again = () => agentJob.start(job.ask);
  const back = () => { goalText.set(job.ask.goal); agentJob.clear(); };
  const view = shown && <ResultView key={shown.id} data={shown.data} title={shown.title} height={phone ? 210 : 300} />;
  return (
    <div className="stack ag">
      <PageHead title={running ? '조사하고 있습니다' : job.state === 'stopped' ? '조사를 멈췄습니다' : '조사를 마치지 못했습니다'} sub={job.ask.goal}
        actions={running
          ? <>{job.ready != null && <Btn icon="right" onClick={agentJob.skip}>바로 보고서 보기</Btn>}<Btn icon="stop" onClick={agentJob.stop}>멈추기</Btn></>
          : <><Btn onClick={back}>목표 고치기</Btn><Btn kind="primary" icon="refresh" onClick={again}>다시 분석하기</Btn></>} />
      {job.state === 'error' && <Notice tone="bad">{job.message}</Notice>}
      {job.state === 'stopped' && <Notice>보고서는 만들지 않았습니다.{done > 0 && ' 멈추기 전까지 찾은 근거는 아래에서 볼 수 있습니다.'}</Notice>}
      <div className="ag-live">
        <Sheet title={!steps.length ? (running ? '무엇부터 볼지 정하고 있습니다' : '시작한 단계가 없습니다') : `${int(done)}단계를 마쳤습니다`} sub={`${job.ask.scopeLabel}의 자료를 봅니다. 앞에서 알아낸 것에 따라 다음에 볼 것을 스스로 정합니다.`}>
          {job.plan.length > 0 && !steps.length && <div className="ag-plan"><p>먼저 세운 계획입니다. 결과에 따라 바뀝니다.</p><ul>{job.plan.map((p) => <li key={p}>{p}</li>)}</ul></div>}
          <ol className="ag-log" aria-live="polite">
            {job.log.map((x, i) => (x.k === 'text' ? <li key={i} className="ag-say">{x.text}</li> : (
              <Step key={i} step={x.step} stopped={!running} on={x.step.id === at} onPick={x.evidence && (() => setPin(x.step.id === at && pin != null ? null : x.step.id))}>
                {phone && x.step.id === at && <div className="ag-inline"><h3>{shown!.title}</h3>{view}</div>}
              </Step>
            )))}
          </ol>
          <div ref={end} className="ag-end" />
        </Sheet>
        {!phone && (
          <Sheet className="ag-look" title={shown ? shown.title : '아직 찾은 근거가 없습니다'} sub={shown ? (pin != null ? '고른 단계에서 찾은 근거입니다.' : '방금 찾은 근거입니다. 단계를 누르면 그때의 근거를 봅니다.') : '단계가 끝날 때마다 찾은 자료가 여기에 나옵니다.'}
            actions={pin != null && running && <Btn size="sm" onClick={() => setPin(null)}>방금 찾은 근거로</Btn>}>{view}</Sheet>
        )}
      </div>
    </div>
  );
}

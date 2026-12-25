// 목표를 말하면 만들어 주는 동안: 왼쪽에 하는 일, 오른쪽에 위젯이 하나씩 놓인다
import type { Board, Widget } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';
import { useApi } from '../../lib/store.ts';
import { url } from '../../lib/api.ts';
import { Btn, Notice, PageHead, Sheet } from '../../ui/index.ts';
import type { Job } from '../agent/job.ts';
import { Step } from '../agent/live.tsx';
import { spans } from './pack.ts';
import { buildJob, buildText } from './store.ts';
import type { Data } from './store.ts';
import { Body, Title } from './widget.tsx';

/** 단계 제목의 따옴표 안이 위젯 이름이다 */
const named = (t: string): string => /'(.+)'/.exec(t)?.[1] ?? t;

export function Build({ job }: { job: Job<Board> }) {
  const running = job.state === 'running';
  const ready = job.ready;
  const data = useApi<Data>(ready ? url(`/api/boards/${ready.id}/data`, { scope: job.ask.scope }) : null);
  const steps = job.log.flatMap((x) => (x.k === 'step' ? [x.step] : []));
  // 서버가 끝냈으면 진짜 위젯을, 아직이면 이름만 놓는다
  const placed = steps.filter((s) => s.state === 'done').flatMap((s): (Partial<Widget> & { title: string })[] => {
    const title = named(s.title);
    if (ready) { const w = ready.widgets.find((x) => x.title === title); return w ? [w] : []; }
    return /담았습니다/.test(s.summary ?? '') ? [{ title }] : [];
  });
  const span = spans(placed.map((w) => w.size ?? 'm'));
  return (
    <div className="stack bo">
      <PageHead title={running ? '대시보드를 만들고 있습니다' : job.state === 'stopped' ? '만들기를 멈췄습니다' : '대시보드를 만들지 못했습니다'} sub={job.ask.goal}
        actions={running
          ? <>{ready && <Btn icon="right" onClick={buildJob.skip}>바로 완성본 보기</Btn>}<Btn icon="stop" onClick={buildJob.stop}>멈추기</Btn></>
          : <><Btn onClick={() => { buildText.set(job.ask.goal); buildJob.clear(); }}>목표 고치기</Btn><Btn kind="primary" icon="refresh" onClick={() => buildJob.start(job.ask)}>다시 만들기</Btn></>} />
      {job.state === 'error' && <Notice tone="bad">{job.message}</Notice>}
      {job.state === 'stopped' && <Notice>만들던 대시보드는 저장하지 않았습니다.</Notice>}
      <div className="bo-build">
        <Sheet title={placed.length ? `위젯 ${int(placed.length)}개를 담았습니다` : '어떤 위젯이 맞을지 고르고 있습니다'} sub={`${job.ask.scopeLabel}의 자료로 하나씩 돌려 보고 담습니다.`}>
          <ol className="ag-log" aria-live="polite">{job.log.map((x, i) => (x.k === 'text' ? <li key={i} className="ag-say">{x.text}</li> : <Step key={i} step={x.step} stopped={!running} />))}</ol>
        </Sheet>
        <ul className="bo-grid" aria-label="담은 위젯">
          {placed.map((w, i) => <li key={w.title} className={`sheet bo-w bo-${span[i]}`}><header><Title w={w} /></header>{w.sql ? <Body w={w as Widget} data={data.data?.[w.id!]} /> : <p className="hint">다 만들면 여기에 그립니다.</p>}</li>)}
          {running && <li className="bo-w bo-12 bo-next" aria-hidden="true" />}
        </ul>
      </div>
    </div>
  );
}

// 탐지 엔진: 마지막 점검의 결과, AI 탐지기, 성능, 실행 기록
import type { RunSummary } from '../../../core/api/contract.ts';
import { dateTimeKo, dec, int } from '../../../core/format.ts';
import { patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { useApi } from '../../lib/store.ts';
import { Load, PageHead, Skeleton, Tabs } from '../../ui/index.ts';
import { RunButton } from '../../views/run.tsx';
import { Detectors } from './detectors.tsx';
import { PerformanceTab } from './performance.tsx';
import { Runs } from './runs.tsx';
import './engine.css';

/** 점검 하나가 무엇을 바꿨는지 */
export function runResult(r: RunSummary): string {
  const parts = [r.created && `새 알림 ${int(r.created)}건`, r.reopened && `다시 열린 알림 ${int(r.reopened)}건`, r.resolved && `저절로 풀린 알림 ${int(r.resolved)}건`].filter(Boolean);
  return parts.length ? parts.join(', ') : '새로 생긴 알림 없음';
}

function Head({ runs }: { runs: RunSummary[] }) {
  const { session, scope } = useSession();
  const [r, before] = [runs[0], runs.find((x) => x.status === '완료')];
  const at = (s: string): string => dateTimeKo(s, session.today);
  const title = !r ? '아직 점검한 적이 없습니다'
    : r.status === '실행중' ? `${at(r.started_at)}에 시작한 점검이 돌고 있습니다`
    : r.status === '실패' ? `${at(r.started_at)}에 시작한 점검이 끝나지 못했습니다`
    : r.created + r.reopened ? `${at(r.finished_at ?? r.started_at)} 점검에서 알림 ${int(r.created + r.reopened)}건이 새로 나왔습니다`
    : `${at(r.finished_at ?? r.started_at)} 점검에서 새로 나온 알림은 없습니다`;
  const sub = !r ? '지금 점검을 누르면 리스크 Pool에 담긴 지표와 AI 탐지기를 모두 돌립니다.'
    : r.status === '완료' ? `${scope === 'ALL' ? '' : '그룹 전체에서 '}지표 ${int(r.indicators)}개와 AI 탐지기 ${int(r.detectors)}개를 ${dec(r.ms / 1000)}초 만에 돌렸습니다.${r.resolved ? ` 조건이 풀린 알림 ${int(r.resolved)}건은 저절로 닫았습니다.` : ''}`
    : `${r.error ?? ''} ${before ? `마지막으로 끝난 점검은 ${at(before.finished_at ?? before.started_at)}입니다.` : ''}`.trim();
  return <PageHead title={title} sub={sub} actions={<RunButton kind="primary" />} />;
}

type Tab = 'ai' | 'score' | 'runs';
export default function Engine() {
  const { q } = useRoute();
  const tab = (['score', 'runs'].includes(q.get('tab') ?? '') ? q.get('tab') : 'ai') as Tab;
  const runs = useApi<RunSummary[]>('/api/runs');
  return (
    <>
      {runs.data ? <Head runs={runs.data} /> : runs.error ? <PageHead title="탐지 엔진" actions={<RunButton kind="primary" />} /> : <Skeleton lines={2} />}
      <Tabs label="탐지 엔진" value={tab} onPick={(t) => patchQuery({ tab: t === 'ai' ? null : t, page: null })} options={[{ value: 'ai', label: 'AI 탐지기' }, { value: 'score', label: '탐지 성능' }, { value: 'runs', label: '실행 기록' }]} />
      {tab === 'ai' ? <Detectors /> : tab === 'score' ? <PerformanceTab /> : <Load q={runs} lines={8}>{(list) => <Runs list={list} />}</Load>}
    </>
  );
}

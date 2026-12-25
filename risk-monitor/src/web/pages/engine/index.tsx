// 탐지 엔진: 마지막 점검의 결과, AI 탐지기, 성능, 실행 기록
import type { RunSummary } from '../../../core/api/contract.ts';
import { dateTimeKo, dec, int, josa } from '../../../core/format.ts';
import { href, patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { useApi } from '../../lib/store.ts';
import { LinkBtn, Load, PageHead, Skeleton, Tabs } from '../../ui/index.ts';
import { RunButton } from '../../views/run.tsx';
import { pickFirst } from '../entities/data.ts';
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
  const { session, scope, entity, can, whole } = useSession();
  const mine = session.entities.filter((e) => scope === 'ALL' || e.path.includes(scope));
  const live = mine.filter((e) => e.status === '운영').length;
  const [ready, stopped] = [mine.filter((e) => e.status === '준비'), mine.filter((e) => e.status === '중단')];
  const wait = ready.length ? ` 준비 중인 법인 ${int(ready.length)}곳은 점검하지 않습니다.` : '';
  // 운영 중인 법인이 없으면 점검해도 도는 곳이 없다. 지난 기록보다 그 까닭과 할 일을 먼저 말한다
  if (!live) {
    const one = pickFirst(ready) ?? stopped[0];
    const who = (list: typeof mine) => (list.length > 1 ? `${list[0].short_name} 등 ${int(list.length)}곳` : list[0].short_name);
    const to = one ? { label: ready.length ? '운영 시작하러 가기' : '상태 바꾸러 가기', href: href('entities', {}, scope !== 'ALL' && entity(scope)?.status === one.status ? scope : one.entity_code) } : { label: '법인 등록하기', href: href('entities', { new: 1 }) };
    return <PageHead title={one ? '점검할 법인이 없습니다' : '점검할 회사를 먼저 등록해 주세요'}
      sub={ready.length ? `${josa(who(ready), '은', '는')} 아직 준비 중입니다. 법인 관리에서 운영을 시작해야 점검합니다.` : one ? `${josa(who(stopped), '은', '는')} 점검을 중단한 상태입니다. 법인 관리에서 상태를 운영으로 바꾸면 다시 점검합니다.` : '법인을 등록하고 리스크와 자료를 정한 뒤 운영을 시작하면 점검합니다.'}
      actions={can('entity.edit') && <LinkBtn kind="primary" href={to.href}>{to.label}</LinkBtn>} />;
  }
  const [r, before] = [runs[0], runs.find((x) => x.status === '완료')];
  const at = (s: string): string => dateTimeKo(s, session.today);
  // 점검 기록은 그룹 전체를 한 번에 센 것이다. 일부 법인만 보는 사람이 자기 알림 수로 읽지 않게 한다
  const group = whole && scope === 'ALL' ? '' : '그룹 전체에 ';
  const title = !r ? '아직 점검한 적이 없습니다'
    : r.status === '실행중' ? `${at(r.started_at)}에 시작한 점검이 돌고 있습니다`
    : r.status === '실패' ? `${at(r.started_at)}에 시작한 점검이 끝나지 못했습니다`
    : r.created + r.reopened ? `${at(r.finished_at ?? r.started_at)} 점검에서 ${group}알림 ${int(r.created + r.reopened)}건이 새로 나왔습니다`
    : `${at(r.finished_at ?? r.started_at)} 점검에서 ${group}새로 나온 알림은 없습니다`;
  const sub = !r ? `지금 점검을 누르면 운영 중인 법인 ${int(live)}곳에서 리스크 Pool에 담긴 지표와 AI 탐지기를 돌립니다.${wait}`
    : r.status === '완료' ? `지표 ${int(r.indicators)}개와 AI 탐지기 ${int(r.detectors)}개를 ${dec(r.ms / 1000)}초 만에 돌렸습니다.${r.resolved ? ` 조건이 풀린 알림 ${int(r.resolved)}건은 저절로 닫았습니다.` : ''}${whole || !(r.created + r.reopened) ? '' : ' 담당 법인의 알림은 알림 목록에서 볼 수 있습니다.'}${wait}`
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

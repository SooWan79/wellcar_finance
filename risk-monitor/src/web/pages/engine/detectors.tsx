// AI 탐지기 아홉 개와, 고른 탐지기 하나의 설명과 설정
import { useRef, useState } from 'react';
import type { DetectorCard } from '../../../core/api/contract.ts';
import { dateTimeKo, int, josa } from '../../../core/format.ts';
import { href, patchQuery, useRoute } from '../../lib/router.ts';
import { useScoped, useSession } from '../../lib/session.tsx';
import { useMedia } from '../../lib/store.ts';
import { Btn, Empty, Fold, LinkBtn, Load, Notice, Sheet, Table, Tag } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';
import { RunButton } from '../../views/run.tsx';
import { STATE_WHY, paramText, stateOf } from '../kri/text.ts';
import type { RunState } from '../kri/text.ts';
import { TunePanel } from './tune.tsx';
import type { Tuned } from './tune.tsx';

const sum = (list: DetectorCard[], f: 'flagged' | 'open' | 'confirmed' | 'dismissed'): number => list.reduce((a, d) => a + d[f], 0);

/** 담당자가 맞다고 한 몫과 아니라고 한 몫 */
function Verdicts({ d }: { d: DetectorCard }) {
  const n = d.confirmed + d.dismissed;
  if (!n) return <span className="muted">아직 없음</span>;
  return <span className="eg-verdict"><i aria-hidden="true">{d.confirmed > 0 && <b style={{ flexGrow: d.confirmed }} />}{d.dismissed > 0 && <em style={{ flexGrow: d.dismissed }} />}</i><span>맞음 {int(d.confirmed)}, 아님 {int(d.dismissed)}</span></span>;
}

type Row = NonNullable<DetectorCard['entities']>[number];
function One({ d, onTune }: { d: DetectorCard; onTune: (entity: string) => void }) {
  const { session, scope, scopeLabel, can } = useSession();
  const { meta } = d;
  const all = d.entities ?? [];
  const on = all.filter((e) => stateOf(e) === '켬').sort((a, b) => b.open - a.open || b.confirmed + b.dismissed - a.confirmed - a.dismissed);
  const off = (['꺼 둠', 'Pool에 없음', '준비 중', '운영 멈춤'] as Exclude<RunState, '켬'>[]).map((s) => ({ s, list: all.filter((e) => stateOf(e) === s) })).filter((x) => x.list.length);
  // 전체를 골라도 담당 법인만 보는 사람에게는 그룹 전체가 아니다
  const where = scope !== 'ALL' ? scopeLabel : session.entities.some((e) => e.depth === 0) ? '그룹 전체' : '담당 법인';
  return (
    <Sheet className="eg-one" title={meta.name} sub={d.lastRunAt ? `${dateTimeKo(d.lastRunAt, session.today)}에 그룹 전체 자료 ${int(d.scored)}건을 살펴봤습니다.` : '아직 돌린 적이 없습니다.'}
      actions={d.canEdit && all.length > 0 && <Btn size="sm" icon="sliders" onClick={() => onTune(scope === 'ALL' && d.basis === '*' ? '*' : on[0]?.entity_code ?? all[0].entity_code)}>민감도 바꾸기</Btn>}>
      <div className="eg-say">
        <p>{meta.logic}</p>
        <p className="muted">{meta.why}</p>
        <p className="muted small">계산 방법은 {josa(meta.method, '이고', '고')}, {meta.params.map((p) => `${josa(p.label, '은', '는')} ${paramText(p, d.params[p.key])}`).join(', ')}입니다.</p>
      </div>
      <h3>{d.flagged ? <>최근 90일 동안 {where}에서 {int(d.flagged)}건을 찾았습니다</> : `최근 90일 동안 ${where}에서 찾은 건이 없습니다`}</h3>
      {d.open > 0 && <p><a href={href('alerts', { status: 'open', indicator: meta.id })}>아직 닫지 않은 알림 {int(d.open)}건 보기</a></p>}
      <p className="eg-learn">{d.confirmed + d.dismissed ? `담당자가 ${int(d.confirmed)}건은 문제가 맞다고, ${int(d.dismissed)}건은 아니라고 판단했습니다. ` : ''}{d.muted ? <strong>아니라고 판단한 유형 {int(d.muted)}가지는 점수를 낮춰 덜 찾습니다.</strong> : '알림을 오탐으로 닫으면 비슷한 건의 점수를 낮춰 다음부터 덜 찾습니다.'}</p>
      {on.length > 0 && all.length > 1 && (
        <Table label={`${meta.name}의 법인별 설정`} dense rows={on} rowKey={(e) => e.entity_code} onRow={d.canEdit ? (e) => onTune(e.entity_code) : undefined} cols={[
          { key: 'name', label: '법인', phone: 'title', render: (e: Row) => <span>{e.short_name} {e.overridden && <Tag title="그룹 공통과 다른 기준을 씁니다">기준 따로</Tag>}</span> },
          { key: 'cut', label: '기준 점수', align: 'right', render: (e: Row) => paramText(meta.params[0], e.params[meta.params[0].key]) },
          { key: 'open', label: '열린 알림', align: 'right', render: (e: Row) => (e.open ? `${int(e.open)}건` : <span className="muted">없음</span>) },
          { key: 'judged', label: '담당자 판단', align: 'right', render: (e: Row) => (e.confirmed + e.dismissed ? `맞음 ${int(e.confirmed)}, 아님 ${int(e.dismissed)}` : <span className="muted">없음</span>) },
        ]} />
      )}
      {!on.length && <Empty title={`${where}에서는 돌지 않습니다`} action={off[0]?.s === 'Pool에 없음' && scope !== 'ALL' ? <LinkBtn size="sm" href={href('pool', {}, scope)}>{can('pool.edit') ? '리스크 Pool에서 담기' : '리스크 Pool 보기'}</LinkBtn> : undefined}>{off[0] && STATE_WHY[off[0].s]}</Empty>}
      {on.length > 0 && off.length > 0 && <Fold title="돌지 않는 법인" count={off.reduce((a, x) => a + x.list.length, 0)}><dl className="eg-off">{off.map(({ s, list }) => <div key={s}><dt><Tag>{s}</Tag> {STATE_WHY[s]}</dt><dd>{list.map((e) => e.short_name).join(', ')}</dd></div>)}</dl></Fold>}
    </Sheet>
  );
}

function Body({ list }: { list: DetectorCard[] }) {
  const { q } = useRoute();
  const { session, scope, can } = useSession();
  const narrow = useMedia('(max-width: 1240px)');
  const box = useRef<HTMLDivElement>(null);
  const [tune, setTune] = useState<string | null>(null);
  const [done, setDone] = useState<Tuned | null>(null);
  const rows = [...list].sort((a, b) => Number(b.enabled > 0) - Number(a.enabled > 0) || b.flagged - a.flagged);
  const d = rows.find((x) => x.meta.id === q.get('detector')) ?? rows[0];
  const [yes, no, found] = [sum(list, 'confirmed'), sum(list, 'dismissed'), sum(list, 'flagged')];
  const live = session.entities.filter((e) => e.status === '운영');
  const hit = done ? live.filter((e) => done.entity === '*' || e.path.includes(done.entity)).map((e) => e.entity_code) : [];
  const cols: Col<DetectorCard>[] = [
    { key: 'name', label: '탐지기', phone: 'title', wrap: true, render: (x) => <span className="eg-name"><strong>{x.meta.name}</strong><small>{x.meta.logic}</small></span> },
    { key: 'flagged', label: '찾은 건', align: 'right', render: (x) => (x.enabled ? <strong>{int(x.flagged)}건</strong> : <span className="muted">안 돎</span>) },
    { key: 'verdict', label: '담당자 판단', render: (x) => <Verdicts d={x} /> },
    ...(scope === 'ALL' ? [{ key: 'scored', label: '살펴본 자료', align: 'right' as const, phone: 'hide' as const, render: (x: DetectorCard) => <span className="muted">{int(x.scored)}건</span> }] : []),
    ...(list[0]?.total === 1 ? [] : [{ key: 'on', label: '켠 법인', align: 'right' as const, phone: 'hide' as const, render: (x: DetectorCard) => <span className="muted">{x.total}곳 중 {x.enabled}</span> }]),
  ];
  const pick = (id: string) => { patchQuery({ detector: id }); if (narrow) setTimeout(() => box.current?.scrollIntoView({ behavior: 'smooth' }), 0); };
  return (
    <div className="stack eg-ai-tab">
      {done && <Notice tone="ok" action={<span className="eg-after">{hit.length > 0 && done.changes.length > 0 && can('run') && <RunButton size="sm" codes={scope === 'ALL' && hit.length === live.length ? undefined : hit} why="바꾼 민감도로 다시 점검합니다. 이미 처리한 알림은 그대로 둡니다." />}<Btn size="sm" kind="quiet" icon="close" aria-label="알림 닫기" onClick={() => setDone(null)} /></span>}><strong>{done.name}의 {done.where} 기준을 {done.back ? '되돌렸습니다' : '저장했습니다'}.</strong> {done.changes.join(' ')}{hit.length > 0 && done.changes.length > 0 && ' 지금 점검하면 새 기준으로 알림을 만듭니다.'}</Notice>}
      <div className="eg-main">
        <Sheet flush title={found ? `AI 탐지기가 최근 90일 동안 ${int(found)}건을 찾았습니다` : '최근 90일 동안 AI 탐지기가 찾은 건이 없습니다'} sub={yes + no ? (yes ? `지금까지 담당자가 판단한 ${int(yes + no)}건 가운데 ${int(yes)}건이 실제 문제였습니다.` : `지금까지 담당자가 판단한 ${int(no)}건은 모두 문제가 아니었습니다.`) : '정해진 기준 없이 평소와 다른 점을 스스로 찾습니다.'}>
          <Table label="AI 탐지기" cols={cols} rows={rows} rowKey={(x) => x.meta.id} active={d.meta.id} onRow={(x) => pick(x.meta.id)} />
        </Sheet>
        <div ref={box} className="eg-side"><One d={d} onTune={setTune} /></div>
      </div>
      {tune && <TunePanel d={d} first={tune} onClose={() => setTune(null)} onSaved={(t) => { setTune(null); setDone(t); window.scrollTo(0, 0); }} />}
    </div>
  );
}
export function Detectors() {
  const q = useScoped<DetectorCard[]>('/api/detectors');
  return <Load q={q} lines={10}>{(list) => <Body list={list} />}</Load>;
}

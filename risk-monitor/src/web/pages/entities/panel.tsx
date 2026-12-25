// 고른 법인의 옆 창. 운영 중이면 지금 상태를, 준비 중이면 남은 일을 먼저 보인다.
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ConnectorView, EntityRow, PoolView } from '../../../core/api/contract.ts';
import { dateTimeKo, dec, int, josa, won } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { go, href, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { messageOf, refreshAll, toast, useAction, useApi } from '../../lib/store.ts';
import { Btn, Dialog, Health, Icon, Kv, LevelTag, LinkBtn, Load, Notice, Tag, ask, cx } from '../../ui/index.ts';
import { RunButton } from '../../views/run.tsx';
import { INDUSTRY_SHORT } from './data.ts';

interface Step { name: string; done: boolean; text: ReactNode; act?: { label: string; href: string } }

function useSteps(e: EntityRow, pool: PoolView, links: ConnectorView[]): Step[] {
  const { can, session } = useSession();
  const items = pool.items.filter((i) => i.status === '적용');
  const owned = items.filter((i) => i.owner_id).length;
  const synced = links.some((l) => l.last_sync_at) && e.rows > 0;
  const last = links.map((l) => l.last_sync_at ?? '').sort().at(-1);
  return [
    { name: '자료 연결', done: synced, text: synced ? `표 ${int(e.tables)}개에 ${int(e.rows)}건이 들어왔습니다. ${dateTimeKo(last, session.today)}에 받았습니다.` : links.length ? '연결은 만들었지만 아직 자료를 받지 않았습니다.' : can('connector.edit') ? '회계, 구매, 카드 자료를 읽어 올 곳을 정합니다.' : '연결은 시스템 관리자가 만듭니다.',
      act: synced || !links.length ? (can('connector.edit') ? { label: synced ? '연결 더하기' : '자료 연결하기', href: href('connect', { new: 1, entity: e.entity_code }) } : { label: '연결 상태 보기', href: href('connect', { entity: e.entity_code }) }) : { label: '연결 열기', href: href('connect', {}, links[0].id) } },
    { name: '리스크 Pool', done: items.length > 0, text: items.length ? `점검할 리스크 ${int(items.length)}개를 담았습니다.` : '업종과 나라에 맞는 리스크를 골라 담습니다. 담은 리스크의 지표만 이 법인에서 돕니다.', act: { label: items.length ? '담은 리스크 보기' : '리스크 담기', href: href('pool', {}, e.entity_code) } },
    { name: '담당자', done: items.length > 0 && owned === items.length, text: !items.length ? '리스크를 담은 뒤 리스크마다 담당자를 정합니다.' : owned === items.length ? '모든 리스크에 담당자를 정했습니다.' : `리스크 ${int(items.length)}개 가운데 ${int(owned)}개에 담당자를 정했습니다. 새 알림은 담당자에게 갑니다.`, act: items.length ? { label: '담당자 정하기', href: href('pool', {}, e.entity_code) } : undefined },
  ];
}

/** 준비 중인 법인의 남은 일. 다 하지 않아도 시작할 수는 있지만 무엇이 빠졌는지 묻는다 */
function Start({ e, pool, links }: { e: EntityRow; pool: PoolView; links: ConnectorView[] }) {
  const { can } = useSession();
  const steps = useSteps(e, pool, links);
  const next = steps.findIndex((s) => !s.done);
  const left = steps.filter((s) => !s.done).map((s) => s.name);
  const [start, busy] = useAction(async () => {
    if (left.length && !(await ask({ title: '이대로 운영을 시작할까요?', text: `${josa(left.join(', '), '이', '가')} 아직 끝나지 않았습니다. 시작하면 지금 들어온 자료와 담은 리스크만으로 점검합니다.`, ok: '운영 시작' }))) return;
    await api.put(`/api/entities/${e.entity_code}`, { status: '운영' });
    refreshAll();
    toast(`${e.short_name} 점검을 시작했습니다. 날마다 정한 시각에 점검합니다.`);
  });
  return (
    <section className="en-start">
      <h3>{next < 0 ? '점검을 시작할 준비를 마쳤습니다' : `점검을 시작하려면 ${int(left.length + 1)}가지가 남았습니다`}</h3>
      <ol>
        {steps.map((s, i) => (
          <li key={s.name} className={cx(s.done && 'done', i === next && 'next')}>
            <span className="en-dot">{s.done && <Icon name="check" size={14} />}</span>
            <div><strong>{s.name}{s.done && <small> 마침</small>}</strong><p>{s.text}</p>{s.act && (i === next ? <LinkBtn kind="primary" href={s.act.href}>{s.act.label}</LinkBtn> : <a href={s.act.href}>{s.act.label}</a>)}</div>
          </li>
        ))}
        <li className={next < 0 ? 'next' : undefined}>
          <span className="en-dot" />
          <div><strong>운영 시작</strong><p>날마다 정한 시각에 이 법인의 자료를 점검합니다.</p>{can('entity.edit') && <Btn kind={next < 0 ? 'primary' : 'plain'} size={next < 0 ? 'md' : 'sm'} busy={busy} onClick={() => void start()}>운영 시작</Btn>}</div>
        </li>
      </ol>
    </section>
  );
}
function StartBox({ e }: { e: EntityRow }) {
  const pool = useApi<PoolView>(`/api/pool/${e.entity_code}`);
  const links = useApi<{ items: ConnectorView[] }>(`/api/connectors?scope=${e.entity_code}`);
  return <Load q={pool}>{(p) => <Load q={links}>{(l) => <Start e={e} pool={p} links={l.items.filter((x) => x.entity_code === e.entity_code)} />}</Load>}</Load>;
}

function Now({ e }: { e: EntityRow }) {
  const { session } = useSession();
  const line = (label: string, value: ReactNode, to: string, sub?: ReactNode) => <li><a href={to}><span>{label}</span><strong>{value}</strong>{sub && <small>{sub}</small>}<Icon name="right" size={16} /></a></li>;
  return (
    <ul className="en-now">
      {line('열린 알림', `${int(e.open)}건`, href('alerts', { status: 'open', entity: e.entity_code }), e.status === '운영' && <>위험 점수 {int(e.score)}점 <LevelTag value={e.level} /></>)}
      {line('담은 리스크', `${int(e.risks)}개`, href('pool', {}, e.entity_code))}
      {line('자료 연결', e.connector_status ? <Health value={e.connector_status} /> : '없음', href('connect', { entity: e.entity_code }), e.last_sync_at ? `${dateTimeKo(e.last_sync_at, session.today)}에 받음` : '아직 받은 자료가 없음')}
    </ul>
  );
}

export function EntityPanel({ e, tree, onClose }: { e: EntityRow; tree: EntityRow[]; onClose: () => void }) {
  const { can } = useSession();
  const { q } = useRoute();
  const [fail, setFail] = useState<string | null>(null);
  const parent = tree.find((x) => x.entity_code === e.parent_code);
  const [remove, busy] = useAction(async () => {
    setFail(null);
    if (!(await ask({ title: `${josa(e.entity_name, '을', '를')} 지울까요?`, text: '자료, 알림, 연결, 리스크가 하나도 없는 법인만 지울 수 있습니다.', ok: '지우기', danger: true }))) return;
    try { await api.del(`/api/entities/${e.entity_code}`); } catch (x) { setFail(messageOf(x)); return; }
    onClose();
    refreshAll();
    toast(`${josa(e.entity_name, '을', '를')} 지웠습니다.`);
  });
  const edit = () => go('entities', { ...Object.fromEntries(q), edit: 1 }, e.entity_code);
  return (
    <Dialog side open onClose={onClose} busy={busy} title={e.entity_name} sub={<>{e.country_name}, {INDUSTRY_SHORT[e.industry]} 업종{e.status !== '운영' && <> <Tag tone={e.status === '준비' ? 'blue' : 'gray'}>{e.status === '준비' ? '준비 중' : '중단'}</Tag></>}</>}
      foot={can('entity.edit') ? <>{e.status === '운영' && <RunButton codes={[e.entity_code]} />}<Btn icon="edit" onClick={edit}>정보 고치기</Btn></> : e.status === '운영' && can('run') ? <RunButton codes={[e.entity_code]} /> : undefined}>
      {e.status === '준비' ? <StartBox e={e} /> : <>{e.status === '중단' && <Notice tone="warn">점검을 중단한 법인입니다. 아래는 중단하기 전까지의 자료입니다.</Notice>}<Now e={e} /></>}
      <Kv className="en-kv" items={[
        { label: '법인 코드', value: e.entity_code },
        { label: '상위 법인', value: parent ? <a href={href('entities', Object.fromEntries(q), parent.entity_code)}>{parent.entity_name}</a> : e.parent_code ? '볼 수 없는 법인' : '없음(최상위)' },
        { label: '지분율', value: `${dec(e.ownership_pct, 2)}%` },
        { label: 'ERP', value: e.erp_system ?? '아직 정하지 않음' },
        { label: '전결 한도', value: won(e.approval_limit_krw) },
        { label: '중요성 금액', value: won(e.materiality_krw) },
        { label: '통화', value: e.currency },
        { label: '시간대', value: e.timezone },
        { label: '휴일 기준', value: `${e.country_name} 공휴일` },
      ]} />
      <p className="hint">전결 한도 바로 아래로 나눈 발주를 찾고, 중요성 금액을 넘는 건은 심각도를 한 단계 올립니다.</p>
      {can('entity.edit') && <div className="row"><LinkBtn size="sm" icon="plus" href={href('entities', { new: 1, parent: e.entity_code })}>하위 법인 더하기</LinkBtn>{e.parent_code !== null && <Btn size="sm" kind="danger" icon="trash" onClick={() => void remove()}>법인 지우기</Btn>}</div>}
      {fail && <Notice tone="warn">{fail}</Notice>}
    </Dialog>
  );
}

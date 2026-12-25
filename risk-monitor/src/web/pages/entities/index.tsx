// 법인 관리. 어느 법인을 점검하고 있는지 나무 모양 표로 보이고, 고른 법인은 옆 창에서 다룬다.
import type { EntityRow } from '../../../core/api/contract.ts';
import { dateTimeKo, dec, int, josa } from '../../../core/format.ts';
import { href, patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { useApi, usePhone } from '../../lib/store.ts';
import { Btn, Dialog, Empty, Health, Icon, LevelTag, Load, PageHead, Sheet, Table, Tag } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';
import { INDUSTRY_SHORT, headline, nextOf, pickFirst, show, unfolded } from './data.ts';
import { EntityForm } from './form.tsx';
import { EntityPanel } from './panel.tsx';
import './entities.css';

const StateTag = ({ e }: { e: EntityRow }) => (e.status === '운영' ? <span className="muted">운영</span> : <Tag tone={e.status === '준비' ? 'blue' : 'gray'}>{e.status === '준비' ? '준비 중' : '중단'}</Tag>);

function Tree({ rows, active }: { rows: EntityRow[]; active: string | null }) {
  const { session } = useSession();
  const { q } = useRoute();
  const phone = usePhone();
  const folded = new Set((q.get('fold') ?? '').split(',').filter(Boolean));
  const base = Math.min(...rows.map((e) => e.depth));
  const kids = (e: EntityRow) => rows.filter((x) => x.parent_code === e.entity_code).length;
  const toggle = (code: string) => { if (!folded.delete(code)) folded.add(code); patchQuery({ fold: [...folded].join(',') }); };
  const shown = unfolded(rows, folded);
  const cols: Col<EntityRow>[] = [
    { key: 'name', label: '법인', phone: 'title', render: (e) => (
      <span className="en-name" style={{ paddingLeft: (e.depth - base) * 22 }}>
        {kids(e) > 0 ? <button type="button" aria-expanded={!folded.has(e.entity_code)} aria-label={`${e.short_name} 하위 법인 ${folded.has(e.entity_code) ? '펴기' : '접기'}`} onClick={() => toggle(e.entity_code)}><Icon name="down" size={16} /></button> : <i />}
        <span><strong>{e.entity_name}</strong><small>{e.entity_code}{folded.has(e.entity_code) && `, 하위 ${kids(e)}곳 접음`}</small></span>
      </span>
    ) },
    { key: 'country', label: '나라', render: (e) => e.country_name },
    { key: 'industry', label: '업종', phone: 'hide', render: (e) => INDUSTRY_SHORT[e.industry] },
    { key: 'own', label: '지분율', wide: true, align: 'right', phone: 'hide', render: (e) => `${dec(e.ownership_pct, 2)}%` },
    { key: 'score', label: '위험 점수', align: 'right', phone: 'side', render: (e) => (e.status === '운영' ? <span className="en-score"><b>{int(e.score)}</b><LevelTag value={e.level} /></span> : phone ? <StateTag e={e} /> : <span className="muted">없음</span>) },
    { key: 'open', label: '열린 알림', align: 'right', render: (e) => (e.open ? <a href={href('alerts', { status: 'open', entity: e.entity_code })}>{int(e.open)}건</a> : <span className="muted">없음</span>) },
    { key: 'risks', label: '담은 리스크', align: 'right', phone: 'hide', render: (e) => <a href={href('pool', {}, e.entity_code)}>{e.risks ? `${int(e.risks)}개` : '담기'}</a> },
    { key: 'link', label: '자료 연결', render: (e) => (e.connector_status ? <a className="en-link" href={href('connect', { entity: e.entity_code })}><Health value={e.connector_status} /></a> : <span className="muted">없음</span>) },
    { key: 'last', label: '마지막 수집', wide: true, phone: 'hide', render: (e) => (e.last_sync_at ? <span className="num">{dateTimeKo(e.last_sync_at, session.today)}</span> : <span className="muted">아직 없음</span>) },
    { key: 'status', label: '상태', phone: 'hide', render: (e) => <StateTag e={e} /> },
  ];
  return <Table label="법인 목록" rows={shown} rowKey={(e) => e.entity_code} name={(e) => e.entity_name} cols={cols} active={active} onRow={(e) => show(Object.fromEntries(q), e.entity_code)} />;
}

export default function Entities() {
  const { id, q: params } = useRoute();
  const { scope, can } = useSession();
  const q = useApi<EntityRow[]>('/api/entities?scope=ALL');
  const edit = can('entity.edit');
  const back = (patch: Record<string, string | null> = {}) => show({ ...Object.fromEntries(params), edit: null, new: null, parent: null, ...patch });
  return (
    <Load q={q} lines={9}>{(all) => {
      const rows = scope === 'ALL' ? all : all.filter((e) => e.path.includes(scope));
      const one = id ? all.find((e) => e.entity_code === id) : undefined;
      const parents = all.filter((e) => all.some((x) => x.parent_code === e.entity_code));
      const folded = (params.get('fold') ?? '').split(',').filter(Boolean).length;
      const branch = rows.length > 4 ? parents.filter((e) => e.depth > 0 && rows.includes(e)) : [];
      const waiting = rows.filter((e) => e.status === '준비');
      const full = waiting.find((e) => nextOf(e, can).step === 'start');
      const ready = full ?? pickFirst(waiting);
      if (!all.length) return <Sheet><Empty icon="tree" title="등록한 법인이 없습니다" action={edit && <Btn kind="primary" icon="plus" onClick={() => show({ new: 1 })}>최상위 회사 등록</Btn>}>지주회사나 본사부터 등록하고 그 아래에 계열사를 더해 주세요.</Empty>{params.get('new') && <EntityForm open tree={[]} onClose={back} onSaved={() => back()} />}</Sheet>;
      return (
        <div data-here>
          <PageHead title={headline(rows)} sub={full ? <>{josa(full.short_name, '은', '는')} 리스크를 담고 자료도 받았습니다. 운영을 시작해야 점검합니다. <a href={href('entities', Object.fromEntries(params), full.entity_code)}>운영 시작하러 가기</a></> : ready ? <>남은 준비를 마치면 점검을 시작할 수 있습니다. <a href={href('entities', Object.fromEntries(params), ready.entity_code)}>{ready.short_name} 준비하기</a></> : undefined} actions={<>{branch.length > 0 && <Btn onClick={() => patchQuery({ fold: folded ? null : branch.map((e) => e.entity_code).join(',') })}>{folded ? '모두 펴기' : '하위 법인 접기'}</Btn>}{edit && <Btn kind="primary" icon="plus" onClick={() => show({ ...Object.fromEntries(params), new: 1 })}>법인 추가</Btn>}</>} />
          <Sheet flush className="en-list">
            <Tree rows={rows} active={id} />
          </Sheet>
          {id && !one && <Dialog side open onClose={back} title="법인을 찾을 수 없습니다"><Empty title="지웠거나 볼 수 없는 법인입니다">목록에서 다시 골라 주세요.</Empty></Dialog>}
          {one && !params.get('edit') && <EntityPanel key={one.entity_code} e={one} tree={all} onClose={() => back()} />}
          {one && params.get('edit') && edit && <EntityForm open key={`edit${one.entity_code}`} e={one} tree={all} onClose={() => show({ ...Object.fromEntries(params), edit: null }, one.entity_code)} onSaved={(r) => show({ ...Object.fromEntries(params), edit: null }, r.entity_code)} />}
          {!id && params.get('new') && edit && <EntityForm open tree={all} onClose={() => back()} onSaved={(r) => show({ ...Object.fromEntries(params), new: null, parent: null }, r.entity_code)} parent={params.get('parent')} />}
        </div>
      );
    }}</Load>
  );
}

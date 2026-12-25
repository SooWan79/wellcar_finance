// 지표 상세: 무엇을 찾는지, 법인마다 어떤지, 기준은 얼마인지
import { useState } from 'react';
import type { IndicatorDetail, IndicatorEntityRow } from '../../../core/api/contract.ts';
import { dateKo, int } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { goTo, href, patchQuery, useRoute } from '../../lib/router.ts';
import { useScoped, useSession } from '../../lib/session.tsx';
import { refreshAll, toast, useAction } from '../../lib/store.ts';
import { Btn, Empty, Fold, LevelTag, Load, Notice, PageHead, Sheet, Tag, ask } from '../../ui/index.ts';
import { AlertLines } from '../../views/alerts.tsx';
import { SqlText } from '../../views/result.tsx';
import { RunButton } from '../../views/run.tsx';
import { EditPanel } from './edit.tsx';
import type { Saved } from './edit.tsx';
import { Entities, Idle, One, orderRows } from './entity.tsx';
import { backToList } from './list.tsx';
import { findsText, stateOf } from './text.ts';

function Custom({ d }: { d: IndicatorDetail }) {
  const { nameOf } = useSession();
  const c = d.custom!;
  const [remove, busy] = useAction(async () => {
    const yes = await ask({ title: `'${d.meta.name}' 지표를 지울까요?`, text: '아직 아무도 보지 않은 알림은 함께 닫습니다. 처리하고 있는 알림은 맡은 사람이 끝낼 수 있게 남겨 둡니다. 지운 지표는 되살릴 수 없습니다.', ok: '지표 지우기', danger: true });
    if (!yes) return;
    const r = await api.send<{ closed: number; kept: number }>('DELETE', `/api/indicators/${d.meta.id}`);
    goTo(backToList());
    refreshAll();
    toast(`지표를 지웠습니다.${r.closed ? ` 새 알림 ${int(r.closed)}건을 닫았습니다.` : ''}${r.kept ? ` 처리 중인 알림 ${int(r.kept)}건은 남겼습니다.` : ''}`);
  });
  return (
    <Sheet title="직접 만든 지표입니다" sub={`${c.created_by ?? '지금은 없는 사용자'}${c.created_at ? `, ${dateKo(c.created_at)}에 만듦` : ''}`} actions={c.canDelete && <Btn size="sm" kind="danger" icon="trash" busy={busy} onClick={() => void remove()}>지우기</Btn>}>
      {c.question && <p className="kr-ask">{c.question}</p>}
      <p className="muted small">{c.question ? '질문하기에서 이렇게 물어 얻은 조회를 지표로 저장했습니다. ' : ''}{c.entities.includes('*') ? '모든 법인에서 돕니다.' : `${c.entities.map(nameOf).join(', ')}에서 돕니다.`}</p>
    </Sheet>
  );
}

function headline(running: IndicatorEntityRow[]): string {
  // 자료가 없는 법인을 '기준 안'으로 세지 않는다
  const known = running.filter((r) => r.month != null);
  const [over, blind] = [known.filter((r) => r.level > 0).length, running.length - known.length];
  if (!known.length) return running.every((r) => r.missing.length || r.blank.length) ? '아직 이 지표를 잴 자료가 들어온 법인이 없습니다' : '아직 계산한 값이 없습니다';
  return over ? `법인 ${known.length}곳 가운데 ${over}곳이 기준을 벗어났습니다` : `${blind ? '자료가 있는 ' : ''}법인 ${known.length}곳이 모두 기준 안에 있습니다`;
}

function Body({ d }: { d: IndicatorDetail }) {
  const { session, scope, can } = useSession();
  const { q } = useRoute();
  const [edit, setEdit] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const { meta } = d;
  const rows = orderRows(d.entities, meta);
  const running = rows.filter((r) => stateOf(r) === '켬');
  const picked = rows.find((r) => r.entity_code === q.get('entity')) ?? running[0] ?? rows[0];
  const many = d.entities.length > 1;
  // 그룹 공통을 바꿀 수 있으면 거기서, 아니면 지금 보는 법인에서 시작한다
  const start = d.common?.canEdit && scope === 'ALL' ? '*' : picked?.entity_code;
  const live = session.entities.filter((e) => e.status === '운영');
  // 바꾼 기준이 닿는 법인만 다시 점검한다. 모두면 비워 둔다
  const hit = saved ? live.filter((e) => saved.entity === '*' || e.path.includes(saved.entity)).map((e) => e.entity_code) : [];
  // 도는 법인이 둘은 되어야 표로 견줄 것이 있다
  const list = running.length > 1;
  // 표가 짧으면 알림을 표 아래에 두어 두 단의 길이를 맞춘다
  const few = running.length <= 7;
  const idle = rows.filter((r) => stateOf(r) !== '켬');
  const recent = (
    <Sheet title={d.recent.length ? '최근 알림' : '이 지표로 만들어진 알림이 없습니다'} actions={d.recent.length > 0 && <a href={href('alerts', { indicator: meta.id, status: 'all' })}>모두 보기</a>}>
      {d.recent.length ? <AlertLines list={d.recent.slice(0, 6)} status hideEntity={!many} /> : <p className="muted">점검에서 조건에 맞는 건이 나오면 여기에 보입니다.</p>}
    </Sheet>
  );
  const about = d.custom ? <Custom d={d} /> : (
    <Sheet title="이어진 리스크" sub="이 리스크를 Pool에 담은 법인에서만 지표가 돕니다.">
      {d.risks.length ? <ul className="kr-risks">{d.risks.map((r) => <li key={r.id}><a href={href('library', { q: r.name })}>{r.name}</a></li>)}</ul> : <p className="muted">이어진 리스크가 없습니다.</p>}
    </Sheet>
  );
  const sql = d.sql && <Sheet className="kr-sql"><Fold title="이 지표를 계산하는 SQL"><SqlText sql={d.sql} /></Fold></Sheet>;
  return (
    <div className="stack">
      <div className="kr-head">
        <PageHead back={{ href: backToList(), label: '지표 목록' }}
          title={<span className="kr-title">{meta.name}{running.length > 0 && (d.card.value == null ? <Tag>자료 없음</Tag> : <LevelTag value={d.card.level} />)}{meta.custom && <Tag tone="blue">직접 만듦</Tag>}</span>}
          sub={<>{findsText(meta.kind, d.logic ?? meta.logic)}{!meta.custom && meta.why && <span className="kr-why">{meta.why}</span>}</>}
          actions={d.canEdit && start && <Btn kind="primary" icon="sliders" onClick={() => setEdit(start)}>기준 바꾸기</Btn>} />
        {saved && (
          <Notice tone="ok" action={<span className="kr-after">{saved.changes.length > 0 && hit.length > 0 && can('run') && <RunButton size="sm" codes={scope === 'ALL' && hit.length === live.length ? undefined : hit} why="바꾼 기준으로 다시 점검합니다. 이미 처리한 알림은 그대로 둡니다." />}<Btn size="sm" kind="quiet" icon="close" aria-label="알림 닫기" onClick={() => setSaved(null)} /></span>}>
            <strong>{saved.where} 기준을 {saved.back ? '되돌렸습니다' : '저장했습니다'}.</strong> {saved.changes.join(' ')} {hit.length > 0 && saved.changes.length > 0 ? '지금 점검하면 새 기준으로 알림을 만듭니다.' : ''}
          </Notice>
        )}
      </div>
      <div className="kr-main">
        {picked && (
          <div className="stack kr-side">
            {(running.length > 0 || !many || q.get('entity')) && <One d={d} row={picked} onEdit={setEdit} />}
            {list ? !few && recent : idle.length > 0 && many && <Sheet title={running.length ? `다른 법인 ${idle.length}곳에서는 돌지 않습니다` : '이 범위의 어느 법인에서도 돌지 않습니다'}><Idle rows={idle} canEdit={d.canEdit} onEdit={setEdit} /></Sheet>}
          </div>
        )}
        <div className="stack">
          {list && <Entities d={d} title={headline(running)} rows={rows} picked={picked?.entity_code ?? null} onPick={(code) => patchQuery({ entity: code })} onEdit={setEdit} />}
          {(!list || few) && recent}
          {!list && <>{about}{sql}</>}
        </div>
      </div>
      {list && <div className="cols-2">{about}{sql}</div>}
      {edit && <EditPanel d={d} first={edit} onClose={() => setEdit(null)} onSaved={(s) => { setEdit(null); setSaved(s); window.scrollTo(0, 0); }} />}
    </div>
  );
}

export function Detail({ id }: { id: string }) {
  const q = useScoped<IndicatorDetail>(`/api/indicators/${encodeURIComponent(id)}`);
  if (q.error?.status === 404) return <><PageHead back={{ href: backToList(), label: '지표 목록' }} title="지표를 찾지 못했습니다" /><Sheet><Empty icon="gauge" title="지워졌거나 볼 수 없는 지표입니다">다른 법인에서만 도는 지표이거나 만든 사람이 지웠을 수 있습니다.</Empty></Sheet></>;
  return <Load q={q} lines={10}>{(d) => <Body d={d} />}</Load>;
}

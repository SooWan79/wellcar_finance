// 알림 목록. 지금 조건에서 계산한 사실로 시작하고, 상태별 건수로 하루 일을 나눈다.
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AlertFacets, AlertItem, AlertList, EntityNode } from '../../../core/api/contract.ts';
import { int, josa, won } from '../../../core/format.ts';
import { ALERT_STATUSES, SEVERITY_LABEL, SOURCE_LABEL } from '../../../core/types.ts';
import type { AlertStatus } from '../../../core/types.ts';
import { toPage, useInPage } from '../../lib/pages.ts';
import { go, href, useRoute } from '../../lib/router.ts';
import { useScoped, useSession } from '../../lib/session.tsx';
import { saveSheets } from '../../lib/sheet.ts';
import { useKept } from '../../lib/draft.ts';
import { toast, useAction, useMedia, usePhone } from '../../lib/store.ts';
import { ageText } from '../../views/alerts.tsx';
import { Btn, Circle, Empty, LinkBtn, Load, PageHead, Pager, Sev, Sheet, SourceTag, StatusTag, Table, Tabs } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';
import { pickFirst } from '../entities/data.ts';
import { useNext } from '../entities/start.tsx';
import { BulkBar } from './bulk.tsx';
import type { Picks } from './bulk.tsx';
import { Create } from './create.tsx';
import { SIZE, clearAll, enter, fetchAll, isNarrowed, narrow, trail, useConditions, useWhole } from './data.ts';
import type { Conditions } from './data.ts';
import { FilterBar } from './filters.tsx';
import { COUNTED, dueShort, isLate, processShort } from './text.ts';

const openOne = (id: string): void => { enter(id); go('alert', {}, id); };
const sum = (f: AlertFacets['status'], skip?: AlertStatus): number => ALERT_STATUSES.reduce((n, s) => n + (s === skip ? 0 : f[s] ?? 0), 0);

/** 지금 조건에서 세어 본 사실 */
function Lead({ d, c, filtered, actions }: { d: AlertList; c: Conditions; filtered: boolean; actions: ReactNode }) {
  const { session, scope, scopeLabel } = useSession();
  // 한 알림과 함께 볼 것은 고른 법인이 아니라 그 알림의 법인에서 찾는다
  const beside = c.get('related');
  const where = scope === 'ALL' || beside ? '' : `${scopeLabel}에 `;
  const name = beside && c.status === 'all' ? '함께 볼 알림' : COUNTED[c.status as AlertStatus] ?? COUNTED.all;
  const mine = c.get('assignee') === 'me' ? '내가 맡은 ' : '';
  const { late } = d;
  // 다른 담당자로 걸러 보는 중이면 내 건수는 이 목록의 일이 아니다
  const my = c.get('assignee') ? undefined : d.facets.assignee.find((p) => p.id === session.user!.id);
  const title = !d.total && filtered ? '조건에 맞는 알림이 없습니다' : !d.total ? <>{where}{mine}{name.replace(/^확인할/, '지금 확인할')}이 없습니다</>
    : late > 0 && late === d.total ? <>{where}{mine}{name}이 {int(d.total)}건이고, <Circle>모두</Circle> 기한이 지났습니다</>
    : late > 0 ? <>{where}{mine}{name}이 {int(d.total)}건이고, 그중 <Circle>{int(late)}건</Circle>은 기한이 지났습니다</>
    : <>{where}{mine}{name}이 {int(d.total)}건 있습니다</>;
  const sub = [d.amount > 0 && `관련 금액은 모두 ${won(d.amount)}입니다.`, my && my.count < d.total && `내가 맡은 것은 ${int(my.count)}건${my.late ? `이고, 그중 ${int(my.late)}건의 기한이 지났습니다` : '입니다'}.`].filter(Boolean).join(' ') || undefined;
  return <PageHead title={title} sub={sub} actions={actions} />;
}

const EXPORT = ['알림 번호', '심각도', '제목', '내용', '법인', '업무', '찾은 방법', '지표', '발생일', '찾은 시각', '금액(원)', '상대', '처리 상태', '판단', '담당자', '기한', '닫은 시각'];
const exportRow = (a: AlertItem): (string | number | null)[] => [a.alert_id, SEVERITY_LABEL[a.severity], a.title, a.summary, a.entity_name, processShort(a.process), SOURCE_LABEL[a.source], a.indicator_name, a.event_date, a.detected_at, a.amount_krw, a.party, a.status, a.verdict, a.assignee_name, a.due_date, a.closed_at];

function useCols(): Col<AlertItem>[] {
  const { session, scope, entity } = useSession();
  const phone = usePhone();
  const tight = useMedia('(max-width: 1000px), (min-width: 1081px) and (max-width: 1160px)');
  const due = (a: AlertItem) => { const t = dueShort(a, session.today); return t && <small className={isLate(a, session.today) ? 'red' : undefined}>{t}</small>; };
  const link = (a: AlertItem) => <a className="al-title" href={href('alert', {}, a.alert_id)} tabIndex={-1} onClick={() => enter(a.alert_id)}><strong>{a.title}</strong></a>;
  if (phone) return [
    { key: 'title', label: '알림', phone: 'title', render: (a) => (
      <span className="al-card">
        <span className="al-card-top"><Sev value={a.severity} /><StatusTag value={a.status} verdict={a.verdict} /><small>{ageText(a.age_days)}</small></span>
        {link(a)}
        <span className="al-card-sub"><span>{a.short_name}</span>{a.amount_krw != null && <b className="num">{won(a.amount_krw)}</b>}{a.source !== 'RULE' && <SourceTag value={a.source} />}</span>
        <span className="al-card-sub"><small>{a.assignee_name ?? '담당자 없음'}</small>{due(a)}</span>
      </span>
    ) },
  ];
  const single = scope !== 'ALL' && !entity(scope)?.children.length;
  // 좁으면 담당자를 법인 아래에 적어 기한이 잘리지 않게 한다
  const under = tight && !single;
  return [
    { key: 'severity', label: '심각도', width: 66, render: (a) => <Sev value={a.severity} /> },
    { key: 'title', label: '알림', phone: 'title', wrap: true, render: (a) => <span className="al-two">{link(a)}<small>{a.source === 'RULE' ? `Rule 지표, ${a.indicator_name}` : <><SourceTag value={a.source} /> {a.source === 'AI' ? a.indicator_name : ''}</>}</small></span> },
    ...(single ? [] : [{ key: 'entity', label: '법인', render: (a: AlertItem) => (under ? <span className="al-two al-under"><span>{a.short_name}</span><small title={a.assignee_name ?? undefined}>{a.assignee_name ?? '담당자 없음'}</small></span> : a.short_name) }]),
    { key: 'amount', label: '금액', align: 'right', render: (a) => (a.amount_krw == null ? <span className="muted">-</span> : <strong>{won(a.amount_krw)}</strong>) },
    { key: 'status', label: '상태', render: (a) => <StatusTag value={a.status} verdict={a.verdict} /> },
    ...(under ? [] : [{ key: 'who', label: '담당자', render: (a: AlertItem) => (a.assignee_name ? <span className="al-who" title={a.assignee_name}>{a.assignee_name}</span> : <span className="muted">없음</span>) }]),
    { key: 'age', label: '지난 날', align: 'right', render: (a) => <span className="al-two"><span>{ageText(a.age_days)}</span>{due(a)}</span> },
  ];
}

/** 아직 점검을 시작하지 않은 범위. 알림이 없는 까닭과 다음 할 일을 말한다 */
function Idle({ ready, actions }: { ready?: EntityNode; actions: ReactNode }) {
  const { scope, scopeLabel, can } = useSession();
  const next = useNext(ready?.entity_code ?? '');
  if (!ready) return <><PageHead title="아직 점검할 회사가 없습니다" /><Sheet><Empty icon="tree" title="회사를 먼저 등록해 주세요" action={can('entity.edit') && <LinkBtn kind="primary" href={href('entities', { new: 1 })}>법인 등록하기</LinkBtn>}>법인을 등록하고 리스크와 자료를 정한 뒤 운영을 시작하면 확인할 알림이 여기에 쌓입니다.</Empty></Sheet></>;
  const who = scope === 'ALL' ? '아직 운영을 시작한 법인이 없습니다' : `${josa(scopeLabel, '은', '는')} 아직 점검을 시작하지 않았습니다`;
  return <><PageHead title={who} actions={actions} /><Sheet><Empty icon="pool" title={next?.text ?? '리스크 Pool을 정하고 자료를 연결한 뒤 운영을 시작하면 점검합니다.'} action={<div className="row"><LinkBtn kind="primary" href={href('entities', {}, ready.entity_code)}>{ready.short_name}의 남은 준비 보기</LinkBtn>{next && next.href !== href('entities', {}, ready.entity_code) && <LinkBtn href={next.href}>{next.label}</LinkBtn>}</div>} /></Sheet></>;
}

export function List() {
  const { raw } = useRoute();
  const { session, can, scope } = useSession();
  const phone = usePhone();
  const c = useConditions();
  const q = useInPage(useScoped<AlertList>('/api/alerts', { ...c.params, page: c.page, size: SIZE }));
  const whole = useWhole(q.data, c.params, raw);
  const cols = useCols();
  const box = useRef<HTMLDivElement>(null);
  // 고른 건은 상세에 다녀와도 남는다. 조건이 바뀌면 보이지 않는 건이 골라진 채 남지 않게 한다(쪽을 넘길 때는 그대로)
  const key = JSON.stringify(c.params);
  const [picks, setPicks] = useKept<Picks>('alerts', `${key} ${c.page}`, new Map());
  const [picking, setPicking] = useState(picks.size > 0);
  const was = useRef(key);
  useEffect(() => { if (was.current !== key) { was.current = key; setPicks(new Map()); } }, [key]);
  // 다녀오는 사이에 처리해 이 목록에서 빠진 건은 고른 것에서도 뺀다
  useEffect(() => { if (whole && picks.size) setPicks(new Map(whole.filter((a) => picks.has(a.alert_id)).map((a) => [a.alert_id, a]))); }, [whole]);
  const act = can('alert.act');
  const pick = act && (!phone || picking);

  // 상세에서 돌아오면 보던 줄로 간다. 틀이 맨 위로 올린 다음에 옮긴다
  const back = useRef(trail.get()?.hash === raw ? trail.get()?.last ?? null : null);
  const ready = !!q.data;
  useEffect(() => {
    if (!ready || !back.current) return;
    const t = setTimeout(() => box.current?.querySelector('tr.on, li.on')?.scrollIntoView({ block: 'center' }), 60);
    return () => clearTimeout(t);
  }, [ready]);

  const onPick = (next: Set<string>, rows: AlertItem[]) => { const m: Picks = new Map(); for (const id of next) { const a = rows.find((r) => r.alert_id === id) ?? picks.get(id); if (a) m.set(id, a); } setPicks(m); };
  const all = (rows: AlertItem[]) => setPicks(new Map(rows.map((a) => [a.alert_id, a])));
  const [save, saving] = useAction(async () => {
    const { rows, total } = await fetchAll(c.params);
    await saveSheets(`리스크 알림 ${session.today}`, [{ name: '알림', columns: EXPORT.map((header) => ({ header })), rows: rows.map(exportRow) }]);
    toast(rows.length < total ? `앞의 ${int(rows.length)}건을 엑셀로 저장했습니다. 조건을 좁히면 나머지도 받을 수 있습니다.` : `${int(rows.length)}건을 엑셀로 저장했습니다.`);
  });
  const [reg, setReg] = useState(false);
  const actions = <><Btn icon="download" busy={saving} disabled={!q.data?.total} onClick={() => void save()}>엑셀로 받기</Btn>{act && <Btn icon="plus" onClick={() => setReg(true)}>직접 등록</Btn>}</>;
  const mine = session.entities.filter((e) => scope === 'ALL' || e.path.includes(scope));
  const waiting = mine.find((e) => e.entity_code === scope && e.status === '준비') ?? pickFirst(mine.filter((e) => e.status === '준비'));
  /** 운영 중인 법인이 하나도 없어 알림이 생길 수 없는 범위 */
  const idle = !mine.some((e) => e.status === '운영') && (!mine.length || !!waiting);
  const filtered = isNarrowed(c);

  return (
    <div className="al" ref={box}>
      <Load q={q} lines={10}>{(d) => {
        const never = !sum(d.facets.status) && !filtered;
        if (never && idle) return <Idle ready={waiting} actions={actions} />;
        const f = d.facets;
        const tabs = [{ value: 'open', label: '진행 중', count: sum(f.status, '종결') }, ...ALERT_STATUSES.map((s) => ({ value: s as string, label: s as string, count: f.status[s] ?? 0 })), { value: 'all', label: '모두', count: sum(f.status) }];
        const pageAll = d.rows.length > 0 && d.rows.every((r) => picks.has(r.alert_id));
        return (
          <>
            <Lead d={d} c={c} filtered={filtered} actions={actions} />
            <Sheet className="al-list">
              <Tabs label="처리 상태" value={c.status} options={tabs} onPick={(v) => narrow({ status: v === 'open' ? null : v })} />
              <FilterBar f={f} c={c} total={d.total} />
              {act && phone && d.total > 0 && <div className="al-tools">{picking && whole && picks.size < d.total && <Btn size="sm" kind="quiet" onClick={() => all(whole)}>{int(whole.length)}건 모두 고르기</Btn>}<Btn size="sm" kind="quiet" onClick={() => { setPicking(!picking); setPicks(new Map()); }}>{picking ? '고르기 끝내기' : '여러 건 고르기'}</Btn></div>}
              {pick && !phone && whole && pageAll && picks.size < d.total && <p className="al-all">이 쪽의 {int(d.rows.length)}건을 골랐습니다. <button type="button" onClick={() => all(whole)}>조건에 맞는 {int(whole.length)}건 모두 고르기</button></p>}
              <Table<AlertItem> label="알림 목록" rows={d.rows} rowKey={(a) => a.alert_id} cols={cols} name={(a) => `${a.title}, ${a.alert_id}`} onRow={(a) => openOne(a.alert_id)} active={trail.get()?.last ?? null}
                {...(pick ? { picked: new Set(picks.keys()), onPick: (s: Set<string>) => onPick(s, d.rows) } : {})}
                empty={<Empty title={filtered ? '조건에 맞는 알림이 없습니다' : never ? '점검에서 찾은 알림이 아직 없습니다' : c.status === 'open' ? '확인할 알림을 모두 처리했습니다' : '이 상태의 알림이 없습니다'} action={filtered ? <Btn onClick={clearAll}>조건 모두 지우기</Btn> : never ? undefined : c.status !== 'all' ? <Btn onClick={() => narrow({ status: 'all' })}>종결한 알림까지 보기</Btn> : undefined} />} />
              <Pager page={d.page} size={d.size} total={d.total} onPage={(p) => { toPage(p); window.scrollTo(0, 0); }} />
              {act && picks.size > 0 && <BulkBar picks={picks} clear={() => { setPicks(new Map()); setPicking(false); }} />}
            </Sheet>
          </>
        );
      }}</Load>
      {act && reg && <Create onClose={() => setReg(false)} />}
    </div>
  );
}

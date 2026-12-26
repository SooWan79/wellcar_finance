// 법인별 표와, 고른 법인의 월별 추이
import { useRef } from 'react';
import type { IndicatorDetail, IndicatorEntityRow } from '../../../core/api/contract.ts';
import { dateKo, int, josa } from '../../../core/format.ts';
import { LEVEL_LABEL, SEVERITY_LABEL } from '../../../core/types.ts';
import type { IndicatorMeta } from '../../../core/types.ts';
import { href } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { useMedia } from '../../lib/store.ts';
import { Btn, Columns, Empty, Fold, Kv, LevelTag, Lines, LinkBtn, Notice, Sheet, Spark, Table, Tag, refInView } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';
import { LIMITS, STATE_WHY, isWiped, kriText, limitText, paramText, stateOf } from './text.ts';

const lastAt = (r: IndicatorEntityRow): number => r.values.findIndex((v) => v.month === r.month);
const now = (r: IndicatorEntityRow): number | null => r.values[lastAt(r)]?.value ?? null;
const prev = (r: IndicatorEntityRow): number | null => r.values[(r.month ? lastAt(r) : r.values.length - 1) - 1]?.value ?? null;
/** 지난달 자료가 아직 없어 그 앞 달 값을 보이는지 */
const older = (r: IndicatorEntityRow): boolean => r.month != null && r.month !== r.values[r.values.length - 1].month;
const monthNo = (m: string): string => `${+m.slice(5)}월`;
const quoted = (names: string[]): string => names.map((n) => `'${n}'`).join(', ');
/** 도는 법인을 앞에, 그 안에서는 나쁜 순서로 */
export function orderRows(rows: IndicatorEntityRow[], m: IndicatorMeta): IndicatorEntityRow[] {
  const sign = m.direction === 'high' ? 1 : -1;
  return [...rows].sort((a, b) => Number(stateOf(b) === '켬') - Number(stateOf(a) === '켬') || b.level - a.level || sign * ((now(b) ?? 0) - (now(a) ?? 0)) || b.open - a.open);
}

/** 돌지 않는 법인을 까닭별로 모아 이름만 적는다. 누르면 켤 수 있는 곳으로 간다 */
export function Idle({ rows, canEdit, onEdit }: { rows: IndicatorEntityRow[]; canEdit: boolean; onEdit: (code: string) => void }) {
  const states = (['꺼 둠', 'Pool에 없음', '준비 중', '운영 멈춤'] as const).map((s) => ({ s, list: rows.filter((r) => stateOf(r) === s) })).filter((x) => x.list.length);
  return (
    <dl className="kr-off">{states.map(({ s, list }) => (
      <div key={s}><dt><Tag>{s}</Tag><span>{STATE_WHY[s]}</span></dt>
        <dd>{list.map((r) => (s === '운영 멈춤' || (s === '꺼 둠' && !canEdit) ? <span key={r.entity_code}>{r.short_name}</span> : s === '꺼 둠' ? <button key={r.entity_code} type="button" onClick={() => onEdit(r.entity_code)}>{r.short_name}</button> : <a key={r.entity_code} href={href('pool', {}, r.entity_code)}>{r.short_name}</a>))}</dd></div>
    ))}</dl>
  );
}

export function Entities({ d, title, rows, picked, onPick, onEdit }: { d: IndicatorDetail; title: string; rows: IndicatorEntityRow[]; picked: string | null; onPick: (code: string) => void; onEdit: (code: string) => void }) {
  const narrow = useMedia('(max-width: 1240px)');
  const box = useRef<HTMLDivElement>(null);
  const { meta } = d;
  const running = rows.filter((r) => stateOf(r) === '켬');
  const idle = rows.filter((r) => stateOf(r) !== '켬');
  const cols: Col<IndicatorEntityRow>[] = [
    { key: 'name', label: '법인', phone: 'title', render: (r) => <span className="kr-ent"><strong>{r.short_name}</strong>{r.overridden && <Tag title="그룹 공통과 다른 기준을 씁니다">기준 따로</Tag>}</span> },
    { key: 'level', label: '단계', phone: 'side', render: (r) => (now(r) == null ? <span className="muted">자료 없음</span> : <LevelTag value={r.level} />) },
    { key: 'value', label: meta.kind === 'metric' ? '지난달' : '이번 달', align: 'right', render: (r) => <><strong className={now(r) || meta.kind === 'metric' ? undefined : 'kr-zero'}>{kriText(meta, now(r))}</strong>{older(r) && <small className="kr-older">{monthNo(r.month!)} 값</small>}</> },
    { key: 'prev', label: meta.kind === 'metric' ? '그 앞달' : '지난달', align: 'right', render: (r) => <span className="muted">{kriText(meta, prev(r))}</span> },
    { key: 'spark', label: '최근 13개월', phone: 'hide', render: (r) => <Spark values={r.values.map((v) => (isWiped(meta.id, v.value) ? null : v.value))} level={r.level} limit={meta.kind === 'metric' ? r.thresholds.warn : null} width={96} label={`${r.short_name} 13개월 추이`} /> },
    { key: 'open', label: '열린 알림', align: 'right', render: (r) => (r.open ? <a href={href('alerts', { status: 'open', indicator: meta.id, entity: r.entity_code })}>{int(r.open)}건</a> : <span className="muted">없음</span>) },
  ];
  // 좁은 화면에서는 추이가 표보다 위에 있어, 누른 결과가 보이도록 그리로 올린다
  const pick = (code: string) => { onPick(code); if (narrow) box.current?.closest('.kr-main')?.scrollIntoView({ behavior: 'smooth' }); };
  return (
    <div ref={box}>
      <Sheet title={title} sub="법인을 누르면 월별 추이와 쓰는 기준을 보입니다." className="kr-ents">
        <Table label="법인별 지표 값" cols={cols} rows={running} rowKey={(r) => r.entity_code} active={picked} onRow={(r) => pick(r.entity_code)} />
        {idle.length > 0 && <Fold title="돌지 않는 법인" count={idle.length}><Idle rows={idle} canEdit={d.canEdit} onEdit={onEdit} /></Fold>}
      </Sheet>
    </div>
  );
}

function chartTitle(d: IndicatorDetail, r: IndicatorEntityRow): string {
  const [v, m] = [now(r), d.meta];
  const who = r.short_name;
  if (v == null) return r.missing.length || r.blank.length ? `${who}에는 이 지표를 잴 자료가 없습니다` : `${who}에는 아직 계산한 값이 없습니다`;
  if (isWiped(m.id, v)) return `${josa(who, '은', '는')} 자본잠식 상태입니다`;
  if (m.kind === 'exception') return v ? `${who}에서 이번 달 ${kriText(m, v)}이 나왔습니다` : `${who}에서는 이번 달에 나온 건이 없습니다`;
  return r.level ? `${josa(who, '은', '는')} ${josa(kriText(m, v), '으로', '로')} ${LEVEL_LABEL[r.level]} 단계입니다` : `${josa(who, '은', '는')} ${josa(kriText(m, v), '으로', '로')} 기준 안에 있습니다`;
}

/** 고른 법인 하나 */
export function One({ d, row: r, onEdit }: { d: IndicatorDetail; row: IndicatorEntityRow; onEdit: (code: string) => void }) {
  const { can, session } = useSession();
  const { meta } = d;
  const state = stateOf(r);
  const own = d.canEdit && <Btn size="sm" kind="quiet" icon="edit" onClick={() => onEdit(r.entity_code)}>이 법인만 바꾸기</Btn>;
  if (state !== '켬') return (
    <Sheet className="kr-one">
      <Empty icon="gauge" title={`${r.short_name}에서는 이 지표가 돌지 않습니다`} action={state === '꺼 둠' ? own || undefined : state === '운영 멈춤' ? undefined : <LinkBtn href={href('pool', {}, r.entity_code)}>{can('pool.edit') ? '리스크 Pool에서 담기' : '리스크 Pool 보기'}</LinkBtn>}>{STATE_WHY[state]}{state === '꺼 둠' && r.changed_by && ` ${dateKo(r.changed_at, session.today)}에 ${josa(r.changed_by, '이', '가')} 껐습니다.`}</Empty>
    </Sheet>
  );
  const wiped = r.values.some((v) => isWiped(meta.id, v.value));
  const refs = LIMITS.map((l) => ({ label: l.label, value: r.thresholds[l.key] }));
  const chart = {
    title: `${r.short_name} ${meta.name} 월별 추이`, labels: r.values.map((v) => v.month), height: 236, refs, format: meta.format,
    series: [{ name: meta.name, values: r.values.map((v) => (isWiped(meta.id, v.value) ? null : v.value)) }],
    note: (i: number) => { const v = r.values[i]; return isWiped(meta.id, v.value) ? '자본잠식' : v.value == null ? '자료 없음' : LEVEL_LABEL[v.level]; },
  };
  const has = r.values.some((v) => v.value != null);
  const lack = [
    r.missing.length > 0 && `${josa(`${quoted(r.missing)} 자료`, '이', '가')} 아직 들어오지 않았습니다. ${has ? '이 자료가 있어야 찾을 수 있는 건은 빠져 있습니다.' : '자료를 받고 점검하면 값이 나옵니다.'}`,
    r.blank.length > 0 && `${josa(r.blank.join(', '), '이', '가')} ${r.leftOut.length ? '빠진 자료가 있어' : '한 건도 없어'} 점검하지 않습니다.`,
    ...r.leftOut.map((x) => `${x.source ? `${quoted([x.source])}에서 받은` : '연결 없이 들어온'} ${x.table} ${int(x.rows)}건에 ${josa(x.columns.join(', '), '이', '가')} 한 건도 ${r.blank.length ? '없습니다.' : '없어 이 지표에서는 빼고 점검합니다.'}`),
    (r.blank.length > 0 || r.leftOut.length > 0) && '원천에 있는 값이면 데이터 연결에서 그 열을 이어 주세요.',
  ].filter(Boolean).join(' ');
  // 차트가 그리지 않는 기준선을 있다고 하지 않는다
  const top = Math.max(0, ...chart.series[0].values.map((v) => v ?? 0));
  const lines = refs.some((x) => refInView(x.value, top)) ? '점선이 단계 기준입니다.' : `${refs[0].label} 단계의 기준은 ${kriText(meta, refs[0].value)}이고, 값보다 훨씬 높아 차트에는 그리지 않았습니다.`;
  return (
    <Sheet className="kr-one" title={chartTitle(d, r)} sub={meta.kind === 'exception' ? `한 달 건수입니다. 이번 달은 ${+session.today.slice(8)}일까지 셌습니다.` : `한 달 값입니다. ${meta.format === 'num' ? `단위는 ${meta.unit}입니다. ` : ''}${lines}`}>
      {has ? (meta.kind === 'exception' ? <Columns {...chart} partial /> : <Lines {...chart} />) : lack ? null : <p className="none">다음 점검이 끝나면 값이 채워집니다.</p>}
      {older(r) && <p className="hint">{monthNo(r.values[r.values.length - 1].month)} 자료가 아직 없어 {monthNo(r.month!)} 값을 지금 값으로 봅니다.</p>}
      {lack && <Notice tone="warn" action={can('connector.sync') ? <LinkBtn size="sm" href={href('connect', { entity: r.entity_code })}>데이터 연결로 가기</LinkBtn> : undefined}>{lack}</Notice>}
      {wiped && <p className="hint">자본잠식인 달은 비율을 낼 수 없어 선에서 뺐습니다.</p>}
      <div className="kr-now">
        <div className="kr-now-head"><h3>지금 쓰는 기준</h3>{r.overridden ? <Tag tone="blue">이 법인만 따로 둠</Tag> : <span className="muted small">물려받은 기준</span>}<span className="push">{own}</span></div>
        <Kv items={[
          ...meta.params.map((p) => ({ label: p.label, value: paramText(p, r.params[p.key]) })),
          ...LIMITS.map((l) => ({ label: `${l.label} 단계`, value: `${meta.kind === 'exception' ? '한 달 ' : ''}${limitText(meta, r.thresholds[l.key])}` })),
          ...(meta.kind === 'exception' ? [{ label: '알림의 심각도', value: SEVERITY_LABEL[r.severity] }] : []),
        ]} />
        {r.overridden && r.changed_at && <p className="hint">{dateKo(r.changed_at, session.today)}에 {r.changed_by ? josa(r.changed_by, '이', '가') : '다른 사용자가'} 바꿨습니다.</p>}
      </div>
    </Sheet>
  );
}

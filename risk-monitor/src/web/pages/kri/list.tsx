// 지표 목록. 업무별로 묶고, 묶음 안에서는 심한 것부터 보인다.
import { useEffect, useMemo, useState } from 'react';
import type { IndicatorCard } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';
import { PROCESSES } from '../../../core/library/axes.ts';
import { LEVEL_LABEL } from '../../../core/types.ts';
import type { Level } from '../../../core/types.ts';
import { currentRoute, go, href, patchQuery, useRoute } from '../../lib/router.ts';
import { useScoped, useSession } from '../../lib/session.tsx';
import { useMedia, useSettled } from '../../lib/store.ts';
import { Btn, Chips, Circle, Empty, LevelTag, LinkBtn, Load, PageHead, SearchBox, Segment, Select, Sheet, Spark, Table, Tag, cx } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';
import { useNext } from '../entities/start.tsx';
import { kriText, worstFirst } from './text.ts';

/** 상세에 다녀와도 조건과 보던 자리가 그대로이게 기억한다 */
const last = { raw: 'kri', y: 0 };
export const backToList = (): string => `#${last.raw}`;
const open = (c: IndicatorCard): void => { last.raw = currentRoute().raw || 'kri'; last.y = window.scrollY; go('kri', {}, c.id); };

const LEVELS: Level[] = [3, 2, 1, 0];
const monthNo = (m: string | null): string => (m ? `${+m.slice(5)}월` : '');
/** 켰지만 바탕 자료가 없거나 아직 점검하지 않아 값이 없는 지표. '정상'으로 세지 않는다 */
const blank = (c: IndicatorCard): boolean => c.enabled > 0 && c.value == null;

function Head({ all, picked }: { all: IndicatorCard[]; picked: string }) {
  const { scope, scopeLabel } = useSession();
  const { can } = useSession();
  const on = all.filter((c) => c.enabled > 0 && !blank(c));
  const none = all.filter(blank);
  const waiting = none.filter((c) => c.ready > 0).length;
  const over = on.filter((c) => c.level > 0);
  const top = [...over].sort(worstFirst)[0];
  const high = on.filter((c) => c.level === 3).length;
  const where = scope === 'ALL' ? '' : `${scopeLabel}에서 `;
  const count = (l: Level): number => on.filter((c) => c.level === l).length;
  return (
    <section className="sheet kr-lead">
      <div>
        <h1>{!on.length ? `${where}아직 값이 나온 지표가 없습니다`
          : !over.length ? `${where}지표 ${int(on.length)}개가 모두 기준 안에 있습니다`
          : high ? <>{where}기준을 벗어난 지표 {int(over.length)}개 가운데 <Circle>{int(high)}개</Circle>가 위험 단계입니다</>
          : <>{where}기준을 벗어난 지표가 <Circle>{int(over.length)}개</Circle>입니다</>}</h1>
        {top?.worst && <p>가장 심한 것은 {top.total > 1 && `${top.worst.short_name}의 `}<a href={href('kri', {}, top.id)}>{top.name}</a>입니다. {top.kind === 'exception' ? `이번 달에 ${kriText(top, top.worst.value)} 나왔습니다.` : `${monthNo(top.month)} 값이 ${kriText(top, top.worst.value)}입니다.`}</p>}
        {none.length > 0 && <p>{waiting === none.length ? `지표 ${int(waiting)}개는 자료는 있지만 아직 점검하지 않았습니다. 다음 점검이 끝나면 값이 나옵니다.` : `지표 ${int(none.length - waiting)}개는 필요한 자료가 들어오지 않아 재지 못했습니다.`}{waiting < none.length && can('connector.sync') && <> <a href={href('connect')}>데이터 연결에서 자료 받기</a></>}</p>}
      </div>
      <div className="kr-levels">
        <div className="kr-bar" aria-hidden="true">{LEVELS.filter((l) => count(l)).map((l) => <i key={l} className={`kr-l${l}`} style={{ flexGrow: count(l) }} />)}</div>
        <ul>{LEVELS.map((l) => <li key={l}><button type="button" aria-pressed={picked === String(l)} onClick={() => patchQuery({ level: picked === String(l) ? null : l })}><i className={`kr-l${l}`} />{LEVEL_LABEL[l]}<b>{int(count(l))}</b></button></li>)}
          {none.length > 0 && <li><button type="button" aria-pressed={picked === 'none'} onClick={() => patchQuery({ level: picked === 'none' ? null : 'none' })}><i className="kr-none" />자료 없음<b>{int(none.length)}</b></button></li>}</ul>
      </div>
    </section>
  );
}

/** 좁으면 지표 이름이 꺾이지 않게 상세에서도 볼 수 있는 열을 뺀다 */
function columns(one: boolean, tight: boolean): Col<IndicatorCard>[] {
  const off = (c: IndicatorCard): boolean => c.enabled === 0;
  const list: Col<IndicatorCard>[] = [
    { key: 'name', label: '지표', phone: 'title', wrap: true, render: (c) => <span className="kr-name"><strong>{c.name}</strong>{c.custom && <Tag tone="blue">직접 만듦</Tag>}</span> },
    { key: 'level', label: '단계', phone: 'side', width: 74, render: (c) => (off(c) ? <span className="muted">안 돎</span> : blank(c) ? <span className="muted">자료 없음</span> : <LevelTag value={c.level} />) },
    ...(one ? [] : [{ key: 'worst', label: '가장 심한 법인', width: tight ? 140 : 176, render: (c: IndicatorCard) => (c.worst && c.level > 0 ? <span>{c.worst.short_name}{c.kind === 'exception' && c.worst.value !== c.value && <span className="muted"> {kriText(c, c.worst.value)}</span>}</span> : <span className="muted">없음</span>) }]),
    { key: 'value', label: '최근 값', align: 'right', width: 92, render: (c) => (off(c) ? '-' : <strong className={c.value ? undefined : 'kr-zero'}>{kriText(c, c.value)}</strong>) },
    { key: 'prev', label: '그 앞달', phone: 'hide', align: 'right', width: 84, render: (c) => <span className="muted">{off(c) ? '-' : kriText(c, c.prev)}</span> },
    { key: 'spark', label: '최근 13개월', phone: 'hide', width: 128, render: (c) => (off(c) || blank(c) ? null : <Spark values={c.spark.map((s) => (kriText(c, s.value) === '자본잠식' ? null : s.value))} level={c.level} width={106} label={`${c.name} 13개월 추이`} />) },
    { key: 'open', label: '열린 알림', align: 'right', width: 78, render: (c) => (c.open ? `${int(c.open)}건` : <span className="muted">없음</span>) },
    ...(one ? [] : [{ key: 'on', label: '켠 법인', phone: 'hide' as const, align: 'right' as const, width: 86, render: (c: IndicatorCard) => <span className="muted">{c.total}곳 중 {c.enabled}</span> }]),
  ];
  return tight ? list.filter((c) => !['prev', 'spark', 'on'].includes(c.key)) : list;
}

function Rows({ all }: { all: IndicatorCard[] }) {
  const { session } = useSession();
  const { q } = useRoute();
  const get = (k: string): string => q.get(k) ?? '';
  const [text, setText] = useState(get('q'));
  const settled = useSettled(text, 250);
  useEffect(() => { if (settled !== (currentRoute().q.get('q') ?? '')) patchQuery({ q: settled }); }, [settled]);
  // 목록으로 돌아왔을 때만 보던 자리로 옮긴다. 틀이 맨 위로 올린 다음이어야 한다
  useEffect(() => { if (!last.y || currentRoute().raw !== last.raw) return; const y = last.y; last.y = 0; const t = setTimeout(() => window.scrollTo(0, y), 0); return () => clearTimeout(t); }, []);

  const [word, process, kind, level] = [get('q').trim().toLowerCase(), get('process'), get('kind'), get('level')];
  const one = all[0]?.total === 1;
  const found = useMemo(() => all.filter((c) =>
    (!word || `${c.name} ${c.id}`.toLowerCase().includes(word)) && (!process || c.process === process) && (!kind || c.kind === kind) && (!get('custom') || c.custom)
    && (!level || (level === 'none' ? blank(c) : c.enabled > 0 && !blank(c) && (level === 'over' ? c.level > 0 : String(c.level) === level)))), [all, word, process, kind, level, q]);
  const idle = found.filter((c) => c.enabled === 0).length;
  // 찾는 말이 있으면 돌지 않는 지표도 바로 보인다
  const shown = get('off') || word ? found : found.filter((c) => c.enabled > 0);
  const groups = PROCESSES.map((p) => ({ ...p, rows: shown.filter((c) => c.process === p.code).sort((a, b) => Number(b.enabled > 0) - Number(a.enabled > 0) || worstFirst(a, b)) })).filter((g) => g.rows.length);
  // 1081px부터는 옆 메뉴가 자리를 차지해 표가 다시 좁아진다
  const tight = useMedia('(max-width: 1000px), (min-width: 1081px) and (max-width: 1200px)');
  const cols = useMemo(() => columns(one, tight), [one, tight]);
  const dirty = !!(word || process || kind || level || get('custom'));
  const clear = () => { setText(''); patchQuery({ q: null, process: null, kind: null, level: null, custom: null }); };
  const metric = all.find((c) => c.kind === 'metric' && c.month);

  return (
    <Sheet flush className="kr-list">
      <div className="kr-tools">
        <SearchBox value={text} onChange={setText} placeholder="지표 이름 찾기" />
        <Select aria-label="업무" value={process} onPick={(v) => patchQuery({ process: v })} options={[{ value: '', label: '모든 업무' }, ...PROCESSES.map((p) => ({ value: p.code, label: p.name }))]} />
        <Segment label="지표 종류" value={kind} onPick={(v) => patchQuery({ kind: v })} options={[{ value: '', label: '모두' }, { value: 'exception', label: '거래에서 찾는 지표' }, { value: 'metric', label: '비율로 재는 지표' }]} />
        <Chips label="더 좁히기" value={[level === 'over' ? 'over' : '', get('custom') && 'custom'].filter(Boolean)} onChange={(v) => patchQuery({ level: v.includes('over') ? 'over' : level === 'over' ? null : level, custom: v.includes('custom') ? 1 : null })} options={[{ value: 'over', label: '기준을 벗어난 것만' }, { value: 'custom', label: '직접 만든 것' }]} />
      </div>
      <p className="kr-note">거래에서 찾는 지표는 이번 달 {+session.today.slice(8)}일까지의 건수{one ? '' : ' 합'}이고, 비율로 재는 지표는 {metric ? `${monthNo(metric.month)} 값` : '지난달 값'}{one ? '입니다' : ' 가운데 가장 나쁜 법인의 것입니다'}.</p>
      {!groups.length && (get('custom') && !all.some((c) => c.custom)
        ? <Empty title="직접 만든 지표가 없습니다" action={<LinkBtn href={href('ask')} icon="ask">질문하기로 가기</LinkBtn>}>질문하기에서 얻은 조회 결과를 지표로 저장하면 여기에 보입니다.</Empty>
        : <Empty title={dirty ? '조건에 맞는 지표가 없습니다' : '이 범위에서 도는 지표가 없습니다'} action={dirty ? <Btn onClick={clear}>조건 모두 지우기</Btn> : undefined}>{idle && !dirty ? '리스크 Pool에 리스크를 담으면 이어진 지표가 돌기 시작합니다.' : undefined}</Empty>)}
      {groups.map((g, i) => (
        <section key={g.code} className={cx('kr-group', i > 0 && 'kr-more')} aria-label={g.name}>
          <h2>{g.name}<small>{!level && g.rows.some((c) => c.level > 0) ? `${int(g.rows.length)}개 가운데 ${int(g.rows.filter((c) => c.level > 0).length)}개가 기준을 벗어남` : `${int(g.rows.length)}개`}</small></h2>
          <Table label={`${g.name} 지표`} cols={cols} rows={g.rows} rowKey={(c) => c.id} onRow={open} />
        </section>
      ))}
      {idle > 0 && !word && <div className="kr-idle"><Btn kind="quiet" size="sm" onClick={() => patchQuery({ off: get('off') ? null : 1 })}>{get('off') ? '도는 지표만 보기' : `돌지 않는 지표 ${int(idle)}개도 보기`}</Btn></div>}
    </Sheet>
  );
}

export function List() {
  const q = useScoped<IndicatorCard[]>('/api/indicators');
  const { q: query } = useRoute();
  const { entity, scope } = useSession();
  const e = entity(scope);
  const next = useNext(scope);
  return (
    <Load q={q} lines={12}>{(all) => (all[0]?.total === 0
      ? <><PageHead title="리스크 지표" /><Sheet><Empty icon="gauge" title={e?.status === '중단' ? '운영을 멈춘 법인입니다' : '아직 점검을 시작하지 않은 법인입니다'} action={e?.status === '중단' ? undefined : <LinkBtn href={next?.href ?? href('entities')}>{next?.label ?? '남은 준비 보기'}</LinkBtn>}>{e?.status === '중단' ? '다른 법인을 골라 주세요.' : next?.text ?? '리스크 Pool을 정하고 자료를 연결한 뒤 운영을 시작하면 점검합니다.'}</Empty></Sheet></>
      : <div className="stack"><Head all={all} picked={query.get('level') ?? ''} /><Rows all={all} /></div>)}</Load>
  );
}

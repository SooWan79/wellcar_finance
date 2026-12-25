// 한 회사의 Pool: 위험 지도, 업무별 막대, 리스크 목록, 준비 상태
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PoolItem, PoolView, Recommendation } from '../../../core/api/contract.ts';
import { int, josa } from '../../../core/format.ts';
import { LIB_PROCESSES, PROCESS_SHORT } from '../../../core/library/axes.ts';
import { LEVEL_LABEL } from '../../../core/types.ts';
import type { Level } from '../../../core/types.ts';
import { href, patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { useAction, useApi, usePhone, useSettled } from '../../lib/store.ts';
import { saveSheets } from '../../lib/sheet.ts';
import { Btn, Circle, Empty, HBars, LevelTag, Load, Menu, Notice, PageHead, Pager, SearchBox, Select, Sheet, Table, Tabs, Tag } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';
import { SIZE, matches, readFilter, sorted } from './filter.ts';
import type { Filter } from './filter.ts';
import { CopyDialog } from './copy.tsx';
import { ExcelDialog } from './excel.tsx';
import { ItemPanel } from './item.tsx';
import { RiskMap } from './map.tsx';
import { StartButton } from '../entities/start.tsx';
import { Ready, ReadyNotice, lacking } from './ready.tsx';
import { Recommend } from './recommend.tsx';
import { ScoreTag, Stopped, processName, running, usePanel } from './shared.tsx';

const WAY: Record<PoolItem['coverage'], string> = { auto: '지표로 점검', partial: '일부만 점검', manual: '사람이 평가' };
type Add = 'recommend' | 'copy' | 'excel';
/** 자료가 하나라도 들어온 준비 법인. 일부가 빠졌어도 들어온 만큼은 점검할 수 있다 */
const canStart = (v: PoolView): boolean => v.entity.status === '준비' && v.summary.total > 0 && lacking(v).length < v.readiness.length;

function Lead({ v, alone, add }: { v: PoolView; alone: boolean; add: (a: Add) => void }) {
  const { entity: e, summary: s, items } = v;
  const [excel, busy] = useAction(async () => {
    const { rcmSheet } = await import('../../../core/pool/rcm.ts');
    await saveSheets(`${e.entity_name} 통제기술서`, rcmSheet(v));
  });
  const top = items.find((x) => x.status === '적용');
  const same = items.filter((x) => x.status === '적용' && x.current === top?.current).length;
  const title = !s.total ? `${josa(e.entity_name, '은', '는')} 아직 담은 리스크가 없습니다`
    : s.high && top ? <>{e.short_name}에 담은 리스크 {int(s.total)}개 가운데 <Circle>{int(s.high)}개</Circle>가 위험 단계입니다</> : `${e.short_name}에 담은 리스크 ${int(s.total)}개 가운데 위험 단계인 것은 없습니다`;
  const sub = !s.total ? (e.status === '준비' ? '점검을 준비하고 있는 법인입니다. 리스크를 담고 자료를 연결하면 점검을 시작할 수 있습니다.' : '리스크를 담아야 이 법인의 지표가 돌기 시작합니다.')
    : [top && s.high ? same > 1 ? `가장 높은 ${top.current}점이 ${int(same)}개 있습니다.` : `가장 높은 것은 '${top.risk.name}'(${top.current}점)입니다.` : '', s.manual ? `${int(s.manual)}개는 사람이 직접 평가해야 합니다.` : '모두 지표로 날마다 점검합니다.'].filter(Boolean).join(' ');
  return (
    <PageHead back={alone ? undefined : { href: href('pool'), label: '회사별 Pool' }} title={title} sub={sub} actions={<>
      {items.length > 0 && <Btn icon="download" busy={busy} onClick={() => void excel()}>엑셀로 받기</Btn>}
      {v.canEdit && s.total > 0 && <Menu button="리스크 더하기" kind={canStart(v) ? 'plain' : 'primary'} items={[
        { label: '추천에서 고르기', sub: '업종과 나라에 맞춰 골라 줍니다', icon: 'check', run: () => add('recommend') },
        { label: '라이브러리에서 고르기', sub: '전체 목록에서 직접 찾습니다', icon: 'books', href: href('library', { to: e.entity_code, is: 'new', industry: e.industry }) },
        { label: '다른 회사 Pool에서 가져오기', sub: '점수와 메모까지 옮깁니다', icon: 'copy', run: () => add('copy') },
        { label: '엑셀 통제기술서 올리기', sub: '받아서 고친 파일을 반영합니다', icon: 'upload', run: () => add('excel') },
      ]} />}
    </>} />
  );
}

function Start({ v, add }: { v: PoolView; add: (a: Add) => void }) {
  const e = v.entity;
  const q = useApi<Recommendation[]>(v.canEdit ? `/api/pool/${encodeURIComponent(e.entity_code)}/recommend` : null);
  if (!v.canEdit) return <Sheet><Empty icon="pool" title="아직 담은 리스크가 없습니다">Pool을 고칠 수 있는 담당자가 리스크를 담으면 여기에 나옵니다.</Empty></Sheet>;
  const list = (q.data ?? []).filter((r) => !r.inPool && !r.excluded);
  const must = list.filter((r) => r.mandatory);
  return (
    <Sheet><Empty icon="pool" title={list.length ? `이 법인의 업종과 나라에 맞는 리스크가 ${int(list.length)}개 있고, 그 가운데 ${int(must.length)}개는 꼭 필요합니다` : '업종과 나라에 맞는 리스크를 추천해 드립니다'} action={<>{must.length > 0 && <ul className="pl-first">{must.slice(0, 5).map((r) => <li key={r.risk.id}><span>{r.risk.name}</span><span className="muted">{processName(r.risk.process)}</span></li>)}</ul>}<div className="pl-start"><Btn kind="primary" onClick={() => add('recommend')}>추천으로 시작하기</Btn><Btn icon="copy" onClick={() => add('copy')}>다른 회사 Pool에서 가져오기</Btn><Btn icon="upload" onClick={() => add('excel')}>엑셀 통제기술서 올리기</Btn></div></>}>
      담은 뒤에도 언제든 더하거나 뺄 수 있습니다. <a href={href('library', { to: e.entity_code, industry: e.industry })}>라이브러리에서 직접 고르기</a>
    </Empty></Sheet>
  );
}

/** 이어진 지표를 한 칸에 줄여 보인다. 가장 나쁜 단계를 앞에 둔다 */
function Signals({ x }: { x: PoolItem }) {
  if (!x.indicators.length) return <span className="muted">지표 없음</span>;
  const on = x.indicators.filter(running);
  const idle = x.indicators.length - on.length;
  if (!on.length) return <span className="pl-signals"><Stopped i={x.indicators.find((i) => !i.ready) ?? x.indicators[0]} /><span className="muted">{x.indicators.length}개</span></span>;
  const level = Math.max(...on.map((i) => i.level)) as Level;
  return <span className="pl-signals"><LevelTag value={level} /><span className="muted">{x.indicators.length}개</span>{idle > 0 && <Tag tone="amber">{idle}개 멈춤</Tag>}</span>;
}

function Narrow({ v, f }: { v: PoolView; f: Filter }) {
  const [text, setText] = useState(f.q);
  const settled = useSettled(text, 250);
  useEffect(() => { if (settled !== f.q) patchQuery({ q: settled, page: null }); }, [settled]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (f.q !== settled) setText(f.q); }, [f.q]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (p: Parameters<typeof patchQuery>[0]) => patchQuery({ ...p, page: null });
  const mine = v.items.filter((x) => (x.status === '제외') === f.off);
  const owners = [...new Map(mine.map((x) => [x.owner_id ?? 'none', x.owner_name ?? '담당자 없음'])).entries()];
  return (
    <div className="pl-narrow">
      <SearchBox value={text} onChange={setText} placeholder="리스크나 지표 이름" />
      <Select aria-label="단계" value={f.level} onPick={(x) => set({ level: x })} options={[{ value: '', label: '모든 단계' }, ...([3, 2, 1, 0] as Level[]).map((l) => ({ value: String(l), label: LEVEL_LABEL[l] }))]} />
      <Select aria-label="업무" value={f.process} onPick={(x) => set({ process: x })} options={[{ value: '', label: '모든 업무' }, ...LIB_PROCESSES.filter((p) => mine.some((x) => x.risk.process === p.code)).map((p) => ({ value: p.code, label: processName(p.code) }))]} />
      <Select aria-label="점검 방식" value={f.way} onPick={(x) => set({ way: x })} options={[{ value: '', label: '모든 점검 방식' }, { value: 'auto', label: '지표로 점검' }, { value: 'partial', label: '일부만 점검' }, { value: 'manual', label: '사람이 평가' }]} />
      <Select aria-label="담당자" value={f.owner} onPick={(x) => set({ owner: x })} options={[{ value: '', label: '모든 담당자' }, ...owners.map(([value, label]) => ({ value, label }))]} />
    </div>
  );
}

function List({ v, f, onOpen, active }: { v: PoolView; f: Filter; onOpen: (id: string) => void; active: string | null }) {
  const found = useMemo(() => sorted(v.items.filter((x) => matches(x, f)), f.sort), [v.items, f]);
  const page = Math.min(f.page, Math.max(1, Math.ceil(found.length / SIZE)));
  const off = v.items.filter((x) => x.status === '제외').length;
  const narrowed = !!(f.at || f.level || f.process || f.way || f.owner || f.q);
  const clear = { at: null, level: null, process: null, way: null, owner: null, q: null, page: null };
  const [l, i] = f.at.split('x');
  const cols: Col<PoolItem>[] = [
    { key: 'name', label: '리스크', phone: 'title', wrap: true, render: (x) => <span className="pl-two"><strong>{x.risk.name}</strong>{f.off ? <small>{x.note}</small> : <small>{x.risk.subprocess}</small>}</span> },
    { key: 'process', label: '업무', render: (x) => processName(x.risk.process) },
    { key: 'inherent', label: '고유위험', align: 'right', phone: 'hide', render: (x) => <span className="muted">{x.inherent}점</span> },
    { key: 'current', label: '현재 위험', align: 'right', phone: 'side', render: (x) => <ScoreTag score={x.current} /> },
    { key: 'way', label: '점검 방식', render: (x) => WAY[x.coverage] },
    { key: 'signals', label: '지표 상태', phone: 'hide', render: (x) => <Signals x={x} /> },
    { key: 'open', label: '열린 알림', align: 'right', render: (x) => (x.open ? <strong>{int(x.open)}건</strong> : <span className="muted">없음</span>) },
    { key: 'owner', label: '담당자', render: (x) => x.owner_name ?? <span className="muted">없음</span> },
  ];
  return (
    <Sheet flush>
      <div className="pl-listhead">
        <Tabs label="적용 여부" value={f.off ? 'off' : 'on'} onPick={(x) => patchQuery({ state: x === 'off' ? x : null, ...clear })} options={[{ value: 'on', label: '적용 중', count: v.items.length - off }, { value: 'off', label: '제외함', count: off }]} />
        <Narrow v={v} f={f} />
        <div className="row"><strong>{narrowed ? `조건에 맞는 리스크 ${int(found.length)}개` : f.off ? '이 회사에서 보지 않기로 한 리스크입니다' : `리스크 ${int(found.length)}개`}</strong>{f.at && <span className="muted">지도에서 발생가능성 {l}점, 영향 {i}점을 골랐습니다.</span>}{narrowed && <Btn size="sm" onClick={() => patchQuery(clear)}>조건 모두 풀기</Btn>}
          <span className="push"><Select aria-label="늘어놓는 순서" value={f.sort} onPick={(x) => patchQuery({ sort: x === 'current' ? null : x, page: null })} options={[{ value: 'current', label: '현재 위험 높은 순' }, { value: 'inherent', label: '고유위험 높은 순' }, { value: 'rise', label: '점수가 많이 오른 순' }, { value: 'open', label: '열린 알림 많은 순' }, { value: 'name', label: '이름 순' }]} /></span></div>
      </div>
      <Table label="Pool에 담은 리스크" rows={found.slice((page - 1) * SIZE, page * SIZE)} rowKey={(x) => x.risk.id} cols={cols} onRow={(x) => onOpen(x.risk.id)} active={active}
        empty={<Empty title={narrowed ? '조건에 맞는 리스크가 없습니다' : f.off ? '제외한 리스크가 없습니다' : '적용 중인 리스크가 없습니다'} action={narrowed ? <Btn onClick={() => patchQuery(clear)}>조건 모두 풀기</Btn> : undefined} />} />
      <Pager page={page} size={SIZE} total={found.length} onPage={(p) => { patchQuery({ page: p }); document.querySelector('.pl-list')?.scrollIntoView({ block: 'start' }); }} unit="개" />
    </Sheet>
  );
}

function ByProcess({ items, f }: { items: PoolItem[]; f: Filter }) {
  const rows = LIB_PROCESSES.map((p) => { const mine = items.filter((x) => x.risk.process === p.code); return { p, n: mine.length, high: mine.filter((x) => x.level === 3).length }; }).filter((r) => r.n).sort((a, b) => b.high - a.high || b.n - a.n);
  const top = rows[0];
  // 같은 수인 업무가 여럿이면 하나만 가장 많다고 하지 않는다
  const same = rows.filter((r) => r.high === top?.high).map((r) => r.p.short);
  const title = !top?.high ? '업무별 리스크 수' : same.length === 1 ? `위험 단계는 ${josa(processName(top.p.code), '이', '가')} ${int(top.high)}개로 가장 많습니다`
    : same.length <= 3 ? `위험 단계는 ${josa(same.join(', '), '이', '가')} ${int(top.high)}개씩으로 가장 많습니다` : `위험 단계가 업무 ${int(same.length)}곳에 ${int(top.high)}개씩 있습니다`;
  return (
    <Sheet className="pl-byproc" title={title} sub={top?.high ? '빨간 부분이 위험 단계입니다. 누르면 그 업무만 봅니다.' : '누르면 그 업무만 봅니다.'}>
      <HBars label="업무별 리스크 수" format="int" rows={rows.map((r) => ({ key: r.p.code, label: PROCESS_SHORT[r.p.code], value: r.n, flagged: r.high, title: `${processName(r.p.code)} ${r.n}개 가운데 위험 ${r.high}개`, onClick: () => patchQuery({ process: f.process === r.p.code ? null : r.p.code, page: null }) }))} />
    </Sheet>
  );
}

export function Company({ code, alone }: { code: string; alone: boolean }) {
  const q = useApi<PoolView>(`/api/pool/${encodeURIComponent(code)}`);
  const route = useRoute();
  const phone = usePhone();
  const { can } = useSession();
  const f = useMemo(() => readFilter(route.q), [route.q]);
  const panel = usePanel();
  const adding = usePanel('add');
  const list = useRef<HTMLDivElement>(null);
  // 휴대폰에서는 목록이 지도 아래 멀리 있어, 칸을 누르면 목록으로 내려간다
  const toList = () => { if (phone) setTimeout(() => list.current?.scrollIntoView({ block: 'start' }), 60); };
  return (
    <Load q={q} lines={12}>{(v) => {
      const add = v.canEdit ? adding.value : null;
      const filled = v.items.length > 0;
      const shown = v.items.filter((x) => matches(x, f, ['at']));
      return (
        <>
          <Lead v={v} alone={alone} add={adding.open} />
          <div className="stack">
            {canStart(v) && <Notice action={can('entity.edit') ? <StartButton e={v.entity} /> : <a href={href('entities', {}, code)}>법인 관리에서 보기</a>}>리스크와 자료를 갖췄지만 아직 준비 중인 법인이라 점검하지 않습니다. 운영을 시작하면 점검합니다.</Notice>}
            <ReadyNotice v={v} />
            {filled ? (
              <>
                <div className="pl-top"><RiskMap items={shown} f={f} onPicked={toList} /><ByProcess items={v.items.filter((x) => matches(x, f, ['process']))} f={f} /></div>
                <div className="pl-list" ref={list}><List v={v} f={f} onOpen={panel.open} active={panel.value} /></div>
                <Ready v={v} />
              </>
            ) : <Start v={v} add={adding.open} />}
          </div>
          <ItemPanel v={v} id={panel.value} onClose={panel.close} />
          <Recommend v={v} open={add === 'recommend'} onClose={adding.close} />
          <CopyDialog v={v} open={add === 'copy'} onClose={adding.close} />
          <ExcelDialog v={v} open={add === 'excel'} onClose={adding.close} />
        </>
      );
    }}</Load>
  );
}

// 리스크 라이브러리. 산업, 밸류체인, 업무 프로세스로 좁혀 고르고 회사 Pool에 담는다.
import { useEffect, useMemo, useRef, useState } from 'react';
import { INDUSTRIES, CHAINS, LIB_PROCESSES } from '../../../core/library/axes.ts';
import { int } from '../../../core/format.ts';
import type { LibraryRisk } from '../../../core/types.ts';
import { goTo, href, patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { useApi, useSettled } from '../../lib/store.ts';
import { Btn, Check, Chips, Empty, Load, PageHead, Pager, SearchBox, Select, Sheet, Table, Tag } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';
import { ChangeHost, chainName, industryName, plain, processName, usePanel } from '../pool/shared.tsx';
import '../pool/pool.css';
import './library.css';
import { PickBar } from './bar.tsx';
import { Detail } from './detail.tsx';
import { Editor } from './edit.tsx';
import type { Draft } from './edit.tsx';
import { SIZE, inIndustry, inherent, linkCount, matches, readFilter, sorted } from './filter.ts';
import type { Filter, Mark } from './filter.ts';
import { Matrix } from './matrix.tsx';
import { usePlaces } from './places.ts';
import type { Places } from './places.ts';

const TYPES = ['부정', '재무보고', '운영', '컴플라이언스', '전략'];
const reset = { chain: null, process: null, type: null, q: null, is: null, only: null, industry: null, page: null };

function Lead({ all, f, onNew }: { all: LibraryRisk[]; f: Filter; onNew: () => void }) {
  const { can, nameOf } = useSession();
  const mine = all.filter((r) => inIndustry(r, f.industry, f.only));
  const auto = mine.filter((r) => linkCount(r)).length;
  const who = !f.industry ? '라이브러리의' : f.industry === 'COMMON' ? '모든 업종에 공통인' : `${industryName(f.industry as LibraryRisk['industries'][number])} 업종에 해당하는`;
  const fact = `${who} 리스크 ${int(mine.length)}개 가운데 ${int(auto)}개는 지표로 날마다 점검할 수 있습니다`;
  const act = can('library.edit') && <Btn icon="plus" onClick={onNew}>직접 만들기</Btn>;
  return f.to
    ? <PageHead back={{ href: href('pool', {}, f.to), label: `${nameOf(f.to)} Pool로 돌아가기` }} title={`${nameOf(f.to)} Pool에 담을 리스크를 고르세요`} sub={`${fact}. 줄 앞의 칸을 눌러 고른 뒤 아래에서 한꺼번에 담습니다.`} actions={act} />
    : <PageHead title={fact} sub={`나머지 ${int(mine.length - auto)}개는 담당자가 직접 평가해야 합니다.${can('pool.edit') ? ' 회사에 맞는 것을 골라 Pool에 담으면 그 회사에서 점검을 시작합니다.' : ''}`} actions={act} />;
}

function Narrow({ all, f, places }: { all: LibraryRisk[]; f: Filter; places: Places | undefined }) {
  const { nameOf } = useSession();
  // 글자를 치는 동안 주소를 매번 바꾸지 않는다
  const [text, setText] = useState(f.q);
  const settled = useSettled(text, 250);
  useEffect(() => { if (settled !== f.q) patchQuery({ q: settled, page: null }); }, [settled]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (f.q !== settled) setText(f.q); }, [f.q]); // eslint-disable-line react-hooks/exhaustive-deps
  const count = (skip: Parameters<typeof matches>[3], test: (r: LibraryRisk) => boolean) => all.filter((r) => matches(r, f, places, skip) && test(r)).length;
  const set = (p: Parameters<typeof patchQuery>[0]) => patchQuery({ ...p, page: null });
  const marks: { value: Mark; label: string }[] = [{ value: 'auto', label: '지표로 점검' }, { value: 'manual', label: '사람이 평가' }, { value: 'overseas', label: '해외법인에 중요' }, { value: 'custom', label: '직접 만든 것' }, ...(f.to ? [{ value: 'new' as const, label: `${nameOf(f.to)}에 새로 담을 만한 것` }] : [])];
  const with1 = (m: Mark): Filter => ({ ...f, is: f.is.includes(m) ? f.is : [...f.is.filter((x) => !(m === 'auto' && x === 'manual') && !(m === 'manual' && x === 'auto')), m] });
  return (
    <div className="lb-narrow">
      <SearchBox value={text} onChange={setText} placeholder="리스크 이름, 원인, 법규로 찾기" />
      <Select aria-label="밸류체인" value={f.chain} onPick={(v) => set({ chain: v })} options={[{ value: '', label: '모든 밸류체인' }, ...CHAINS.map((c) => ({ value: c.code, label: `${chainName(c.code)} (${count(['chain'], (r) => r.chains.includes(c.code))})`, group: c.kind === 'primary' ? '본원 활동' : '지원 활동' }))]} />
      <Select aria-label="업무 프로세스" value={f.process} onPick={(v) => set({ process: v })} options={[{ value: '', label: '모든 업무' }, ...LIB_PROCESSES.map((p) => ({ value: p.code, label: `${processName(p.code)} (${count(['process'], (r) => r.process === p.code)})` }))]} />
      <Select aria-label="리스크 유형" value={f.type} onPick={(v) => set({ type: v })} options={[{ value: '', label: '모든 유형' }, ...TYPES.map((t) => ({ value: t, label: `${t} (${count(['type'], (r) => r.type === t)})` }))]} />
      <Chips label="더 좁히기" value={f.is} onChange={(v) => { const added = v.find((x) => !f.is.includes(x as Mark)) as Mark | undefined; set({ is: (added ? with1(added).is : v).join(',') }); }} options={marks.map((m) => ({ ...m, count: all.filter((r) => matches(r, with1(m.value), places)).length }))} />
    </div>
  );
}

function List({ all, f, places, failed, picked, setPicked, onOpen, active }: { all: LibraryRisk[]; f: Filter; places: Places | undefined; failed: boolean; picked: Set<string>; setPicked: (s: Set<string>) => void; onOpen: (id: string) => void; active: string | null }) {
  const { can, nameOf } = useSession();
  const found = useMemo(() => sorted(all.filter((r) => matches(r, f, places)), f.sort, places), [all, f, places]);
  const page = Math.min(f.page, Math.max(1, Math.ceil(found.length / SIZE)));
  const box = useRef<HTMLDivElement>(null);
  // Table의 고르기 칸에는 이름이 없어, 읽어 주는 프로그램이 어느 줄인지 알 수 있게 줄의 제목을 붙인다
  useEffect(() => { box.current?.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach((x) => { const name = x.closest('tbody tr, li')?.querySelector('strong')?.textContent; x.setAttribute('aria-label', name ? `${name} 고르기` : '이 쪽의 리스크 모두 고르기'); }); });
  const cols: Col<LibraryRisk>[] = [
    { key: 'name', label: '리스크', phone: 'title', wrap: true, render: (r) => <span className="lb-name"><strong>{r.name}</strong><small>{r.statement}</small></span> },
    { key: 'process', label: '업무', render: (r) => <span className="pl-two">{processName(r.process)}<small>{r.subprocess}</small></span> },
    { key: 'type', label: '유형', render: (r) => r.type, phone: 'hide' },
    { key: 'risk', label: '고유위험', align: 'right', phone: 'side', render: (r) => <span className="pl-two"><strong>{inherent(r)}점</strong><small>가능성 {r.likelihood}, 영향 {r.impact}</small></span> },
    { key: 'links', label: '이어진 지표', align: 'right', render: (r) => (linkCount(r) ? `${linkCount(r)}개` : <span className="muted">없음</span>) },
    { key: 'used', label: '담은 회사', align: 'right', render: (r) => { const at = places?.get(r.id); const mine = f.to && at?.on.includes(f.to); return mine ? <Tag tone="blue" icon="check">{nameOf(f.to)}에 담김</Tag> : <span title={at?.on.map(nameOf).join(', ') || undefined}>{!places ? (failed ? '모름' : '읽는 중') : at?.on.length ? `${at.on.length}곳` : <span className="muted">없음</span>}</span>; } },
  ];
  return (
    <div className="lb-list" ref={box}><Sheet flush title={`조건에 맞는 리스크 ${int(found.length)}개`} sub={f.chain || f.process ? [f.chain && chainName(f.chain as LibraryRisk['chains'][number]), f.process && processName(f.process as LibraryRisk['process'])].filter(Boolean).join(' 단계의 ') + (f.process ? ' 업무' : ' 단계') : undefined}
      actions={<Select aria-label="늘어놓는 순서" value={f.sort} onPick={(v) => patchQuery({ sort: v === 'score' ? null : v, page: null })} options={[{ value: 'score', label: '고유위험 높은 순' }, { value: 'used', label: '담은 회사 많은 순' }, { value: 'name', label: '이름 순' }]} />}>
      <Table label="리스크 목록" rows={found.slice((page - 1) * SIZE, page * SIZE)} rowKey={(r) => r.id} cols={cols} onRow={(r) => onOpen(r.id)} active={active} {...(can('pool.edit') ? { picked, onPick: setPicked } : {})}
        empty={<Empty title="조건에 맞는 리스크가 없습니다" action={<Btn onClick={() => patchQuery(reset)}>조건 모두 풀기</Btn>}>조건을 줄이거나 다른 말로 찾아 보세요.</Empty>} />
      <Pager page={page} size={SIZE} total={found.length} onPage={(p) => { patchQuery({ page: p }); document.querySelector('.lb-list')?.scrollIntoView({ block: 'start' }); }} unit="개" />
    </Sheet></div>
  );
}

export default function Library() {
  const q = useApi<LibraryRisk[]>('/api/library');
  const route = useRoute();
  const { can, session, scope } = useSession();
  const f = useMemo(() => { const x = readFilter(route.q); const e = session.entities.find((y) => y.entity_code === x.to); return e ? { ...x, abroad: e.entity_type === 'HQ' ? null : e.entity_type === 'OVERSEAS' } : { ...x, to: '', is: x.is.filter((m) => m !== 'new') }; }, [route.q, session.entities]);
  const { places, failed } = usePlaces();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState<Draft | null>(null);
  const panel = usePanel();
  const at = panel.value ?? route.id;
  const close = () => { if (panel.value) panel.close(); else goTo(href('library', Object.fromEntries(route.q)), { replace: true }); };
  // 상단에서 법인 하나를 골라 두었으면 그 회사에 담으려는 것으로 본다
  const one = session.entities.length === 1 ? session.entities[0].entity_code : session.entities.find((e) => e.entity_code === scope && !e.children.length)?.entity_code ?? '';
  return (
    <>
      <Load q={q} lines={10}>{(all) => (
        <>
          <Lead all={all} f={f} onNew={() => setDraft({ mode: 'new' })} />
          <div className="stack">
            <div className="lb-industry">
              <Chips label="산업" value={[f.industry || 'ALL']} onChange={(v) => { const next = v.find((x) => x !== (f.industry || 'ALL')); patchQuery({ industry: !next || next === 'ALL' ? null : next, only: !next || next === 'ALL' || next === 'COMMON' ? null : f.only ? 1 : null, page: null }); }}
                options={[{ value: 'ALL', label: '모든 산업', count: all.length }, ...INDUSTRIES.map((i) => ({ value: i.code, label: i.code === 'COMMON' ? '전 산업 공통' : i.short, count: all.filter((r) => inIndustry(r, i.code, f.only)).length }))]} />
              {f.industry && f.industry !== 'COMMON' && <Check checked={f.only} onToggle={(v) => patchQuery({ only: v ? 1 : null, page: null })}>전 산업 공통은 빼고 {plain(INDUSTRIES.find((i) => i.code === f.industry)?.short ?? '')} 고유의 것만 보기</Check>}
            </div>
            <Matrix f={f} list={all.filter((r) => matches(r, f, places, ['chain', 'process']))} />
            <Narrow all={all} f={f} places={places} />
            <List all={all} f={f} places={places} failed={failed} picked={picked} setPicked={setPicked} onOpen={panel.open} active={at} />
            {can('pool.edit') && picked.size > 0 && <PickBar all={all} places={places} picked={picked} setPicked={setPicked} to={f.to || one} />}
          </div>
          <Detail open={!!at} risk={all.find((r) => r.id === at)} missing={!!at && !all.some((r) => r.id === at)} places={places} to={f.to || one} onClose={close} onEdit={(base, copy) => setDraft({ mode: copy ? 'copy' : 'edit', base })} />
        </>
      )}</Load>
      {draft && <Editor draft={draft} onClose={() => setDraft(null)} onSaved={(r) => { setDraft(null); goTo(href('library', { ...Object.fromEntries(route.q), risk: r.id }), { replace: true }); }} />}
      <ChangeHost />
    </>
  );
}

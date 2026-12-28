// 표 맞추기. 자동으로 맞춘 결과를 보고 고칠 곳만 고친다. 저장하기 전에는 아무것도 바뀌지 않는다.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ConnectorDetail, ConnectorView, MapReview, SourceTable, TableMapping } from '../../../core/api/contract.ts';
import { companyValues, mixedIn } from '../../../core/connect/company.ts';
import { joinSheets, sourcesOf } from '../../../core/connect/heads.ts';
import { int, josa } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { go, href, patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { messageOf, onStartOver, refreshAll, toast, useAction, useApi } from '../../lib/store.ts';
import { Btn, Dialog, Empty, Fail, Field, Fold, Load, PageHead, Select, Sheet, Skeleton, Switch, Table, Tag, ToFix, ask, toFirstError } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';
import { ColumnDialog } from './columns.tsx';
import { TARGETS, kinText, problems, review, targetOf } from './data.ts';
import type { Review } from './data.ts';
import { WhoseSheet } from './whose.tsx';
import { Steps } from './wizard.tsx';

/** 저장하지 않고 다른 화면에 다녀와도 고치던 것이 남아 있게 한다 */
const drafts = new Map<string, TableMapping[]>();
/** 이 법인을 적은 값으로 고른 코드. 저장할 때 연결에 적어 두면 다음에 올리는 파일도 저절로 가린다 */
const codes = new Map<string, string>();
onStartOver(() => { drafts.clear(); codes.clear(); });
const byOrder = (list: TableMapping[]): TableMapping[] => { const at = new Map(TARGETS.map((t, i) => [t.name, i])); return [...list].sort((a, b) => at.get(a.target)! - at.get(b.target)!); };

/** 번호 앞에 붙인 글자는 그 번호를 가리키는 다른 표의 열에도 똑같이 붙어야 서로 이어진다 */
function spreadPrefix(list: TableMapping[], was: TableMapping | undefined, m: TableMapping): TableMapping[] {
  const changed = targetOf(m).key.filter((k) => was && m.columns[k]?.from?.length && was.columns[k]?.prefix !== m.columns[k].prefix);
  if (!changed.length) return list;
  return list.map((x) => ({ ...x, columns: Object.fromEntries(Object.entries(x.columns).map(([name, c]) => {
    const key = changed.find((k) => targetOf(x).columns.find((y) => y.name === name)?.ref === `${m.target}.${k}`);
    return [name, key && c.from?.length ? { ...c, prefix: m.columns[key].prefix } : c];
  })) }));
}

/** 저장하기 전에 확인할 것을 서버에 묻는다. 읽는 곳이 바뀔 때만 다시 묻는다. 파일은 함께 받을 수 있는지가 읽는 열에 달려 있어 열이 바뀔 때도 묻는다 */
function useReview(id: string, list: TableMapping[] | null, on: boolean, file: boolean, /** 바뀌면 다시 묻는다 */ tick: number, company?: string): MapReview | null {
  const [seen, setSeen] = useState<MapReview | null>(null);
  const now = useRef(0);
  const key = list && on ? JSON.stringify([company, ...list.map((m) => [m.target, m.enabled, m.source, m.more, m.lookups, m.filter, m.whole, targetOf(m).columns.filter((c) => file || c.enum || c.name === 'entity_code').map((c) => m.columns[c.name]?.from)])]) : null;
  useEffect(() => {
    if (!key) return;
    const my = ++now.current;
    // 읽지 못해도 표는 맞출 수 있다. 그때는 모두 맞췄다고 말하지 않는다
    api.post<MapReview>(`/api/connectors/${id}/review`, { mappings: list, company }).then((r) => { if (my === now.current) setSeen(r); }).catch(() => { if (my === now.current) setSeen(null); });
  }, [id, key, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return seen;
}

function AddDialog({ id, used, first, from, onClose, onAdd }: { id: string; used: string[]; first: string; from?: string; onClose: () => void; onAdd: (m: TableMapping) => void }) {
  const q = useApi<SourceTable[]>(`/api/connectors/${id}/tables`);
  const free = TARGETS.filter((t) => !used.includes(t.name));
  const [target, setTarget] = useState(first);
  const [source, setSource] = useState(from ?? '');
  const [add, busy] = useAction(async () => {
    const found = await api.post<TableMapping[]>(`/api/connectors/${id}/automap`, { tables: [source], target });
    onAdd(found.find((m) => m.target === target) ?? { target, source, columns: {}, mode: 'replace', enabled: true, origin: '직접 지정' });
  });
  return (
    <Dialog open onClose={onClose} busy={busy} title="받을 표 더하기" sub="원천 표를 고르면 이름이 비슷한 열을 먼저 이어 드립니다." foot={<><Btn onClick={onClose}>그만두기</Btn><Btn kind="primary" busy={busy} disabled={!source || !target} onClick={() => void add()}>열 맞추기</Btn></>}>
      <Load q={q}>{(tables) => (tables.length ? <div className="stack">
        <Field label="어디에 넣을까요" hint={TARGETS.find((t) => t.name === target)?.desc}><Select value={target} onPick={setTarget} options={[...(first ? [] : [{ value: '', label: '넣을 곳을 골라 주세요' }]), ...free.map((t) => ({ value: t.name, label: t.label }))]} /></Field>
        <Field label="원천 표"><Select value={source} onPick={setSource} options={[{ value: '', label: '표를 골라 주세요' }, ...tables.map((t) => ({ value: t.name, label: `${t.name}${t.label ? ` (${t.label})` : ''}${t.rows != null ? `, ${int(t.rows)}행` : ''}` }))]} /></Field>
      </div> : <Empty title="원천에 읽을 수 있는 표가 없습니다">접속 정보와 조회 권한을 확인해 주세요.</Empty>)}</Load>
    </Dialog>
  );
}

function Look({ m, r, known }: { m: TableMapping; r: Review; known: boolean }) {
  if (!m.enabled) return <span className="muted">받지 않음</span>;
  const tag = r.missing.length ? <Tag tone="red">꼭 필요한 열 {r.missing.length}개 비어 있음</Tag> : r.mixed ? <Tag tone="amber">{companyValues(m).length ? '빠지는 줄이 있을 수 있음' : '다른 회사의 자료가 섞일 수 있음'}</Tag> : r.left.length ? <Tag tone="amber">{r.left.some((x) => x.n) ? `읽지 않는 줄 ${int(r.left.reduce((n, x) => n + x.n, 0))}개` : '읽을 것이 없는 파일'} 확인</Tag> : r.undated.length ? <Tag tone="amber">{r.undated[0].label} 비어 있음</Tag> : r.weak.length ? <Tag tone="amber">{r.weak.slice(0, 2).map((x) => x.label).join(', ')}{r.weak.length > 2 && ` 외 ${r.weak.length - 2}개`} 확인</Tag> : null;
  const blind = r.blind.length > 0 && <span className={tag ? 'cn-under muted' : undefined} title={`비어 있음: ${r.blind.map((x) => x.label).join(', ')}`}>지표가 쓰는 열 {r.blind.length}개 비어 있음</span>;
  return tag || blind ? <span>{tag}{blind}</span> : <span className="muted">{known ? '없음' : '이은 열은 모두 맞음'}</span>;
}

export function MapPage({ d }: { d: ConnectorDetail }) {
  const c = d.connector;
  const { can, entity } = useSession();
  const { q } = useRoute();
  const edit = can('connector.edit');
  const first = !c.last_sync_at;
  const [code, setCode] = useState(() => codes.get(c.id));
  const company = c.config.company ? String(c.config.company) : code;
  const [list, setList] = useState<TableMapping[] | null>(() => drafts.get(c.id) ?? (d.mappings.length ? d.mappings : null));
  const [error, setError] = useState<Error | null>(null);
  const [adding, setAdding] = useState<{ target: string; source?: string } | null>(null);
  const [tick, setTick] = useState(0);
  const seen = useReview(c.id, list, can('connector.sync'), c.kind === 'file', tick, company);
  const [tried, setTried] = useState(false);
  const [all, setAll] = useState(false);
  const saved = useMemo(() => JSON.stringify(d.mappings), [d.mappings]);
  const dirty = !!list && JSON.stringify(list) !== saved;
  const change = (next: TableMapping[]) => { drafts.set(c.id, next); setList(next); };
  const [auto, making] = useAction(async () => {
    setError(null);
    try { change(await api.post<TableMapping[]>(`/api/connectors/${c.id}/automap`, {})); } catch (e) { if (list) throw e; setError(new Error(messageOf(e))); }
  });
  useEffect(() => { if (!list && edit) void auto(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const again = async () => { if (await ask({ title: '처음부터 다시 맞출까요?', text: '지금까지 고친 것을 버리고 원천의 표와 열 이름을 다시 읽어 맞춥니다. 저장하기 전에는 수집에 영향이 없습니다.', ok: '다시 맞추기' })) void auto(); };
  const [skip, skipping] = useAction(async (sheet: string, off: boolean) => { await api.post(`/api/connectors/${c.id}/unused`, { sheets: [sheet], off }); setTick((n) => n + 1); });
  const [save, saving] = useAction(async () => {
    // 뺀 표에 남은 자료는 잘못 이은 것일 수 있어 다음 수집 때 지운다. 자료를 남기려면 받기만 끄면 된다
    const out = c.last_sync_at ? d.mappings.filter((m) => !list!.some((x) => x.target === m.target)).map((m) => targetOf(m).label) : [];
    if (out.length && !(await ask({ title: `${josa(out.join(', '), '을', '를')} 받을 표에서 뺄까요?`, text: '다음 수집 때 이 연결로 받았던 그 자료를 지우고, 그 자료로 만든 알림은 닫습니다. 자료를 남기고 더 받지만 않으려면, 그만두고 목록에서 받기를 꺼 주세요.', ok: '빼고 저장', danger: true }))) return;
    if (code && !c.config.company) await api.put(`/api/connectors/${c.id}`, { name: c.name, config: { ...c.config, company: code }, schedule: c.schedule });
    await api.put(`/api/connectors/${c.id}/mappings`, { mappings: list });
    drafts.delete(c.id);
    codes.delete(c.id);
    refreshAll();
    if (!first) toast('맞춘 표를 저장했습니다. 다음 수집부터 이대로 받습니다.');
    go('connect', first ? { sync: 1 } : {}, c.id);
  });
  const back = { href: href('connect', {}, c.id), label: c.name };
  // 회사가 섞인 표는 표마다 묻지 않고 한 번만 묻는다
  const mixed = edit && list && seen ? mixedIn(list, seen.companies) : [];
  const others = useApi<{ items: ConnectorView[] }>(mixed.length ? '/api/connectors?scope=ALL' : null).data?.items ?? [];

  if (!list) return (
    <>
      <PageHead back={back} title={error ? '원천의 표를 읽지 못했습니다' : edit ? '원천의 표와 열을 읽어 맞추고 있습니다' : '아직 맞춘 표가 없습니다'} />
      <div className="stack">{edit && <Steps now={2} file={c.kind === 'file'} />}<Sheet>{error ? <Fail error={error} retry={() => void auto()} /> : edit ? <Skeleton lines={8} /> : <Empty title="표 맞추기는 시스템 관리자가 합니다" />}</Sheet></div>
    </>
  );

  const on = list.filter((m) => m.enabled);
  const rows = list.map((m) => ({ m, r: review(m, seen) }));
  const todo = rows.filter((x) => x.m.enabled && problems(x.r) > 0);
  // 이대로는 저장할 수 없는 표. 꼭 필요한 열이 비었거나, 새것을 가려낼 열을 고르지 않았다
  const stuck = rows.filter((x) => x.m.enabled && (x.r.missing.length > 0 || (x.m.mode === 'append' && !x.m.watermarkColumn)));
  const taken = others.flatMap((x) => (x.entity_code !== c.entity_code && x.config.company ? [{ value: String(x.config.company), name: x.short_name }] : []));
  const sorted = [...rows].sort((a, b) => Number(b.m.enabled && problems(b.r) > 0) - Number(a.m.enabled && problems(a.r) > 0));
  const rest = TARGETS.filter((t) => !list.some((m) => m.target === t.name));
  const put = (m: TableMapping) => change(byOrder([...spreadPrefix(list, list.find((x) => x.target === m.target), m).filter((x) => x.target !== m.target), m]));
  const blind = rows.reduce((n, x) => n + (x.m.enabled ? x.r.blind.length : 0), 0);
  // 큰 전산에는 상관없는 표가 많다. 이름이 비슷한 것을 먼저, 그다음 자료가 많은 것부터 보인다
  const using = new Set(list.flatMap(sourcesOf));
  const left = (seen?.unused ?? []).filter((t) => t.rows !== 0 && !using.has(t.name));
  // 이미 받는 자료와 같아 보이는 파일. 모르고 두면 그 파일의 거래는 점검하지 않으므로 따로 앞에 보인다
  const kin = left.filter((t) => !t.off && (t.like || t.same?.length));
  const join = (t: MapReview['unused'][number]) => change(list.map((m) => t.same!.filter((s) => s.target === m.target).reduce((to, s) => joinSheets(to, s.source, [t.name]), m)));
  const unused = left.filter((t) => !kin.includes(t)).sort((a, b) => Number(!a.guess) - Number(!b.guess) || (b.rows ?? 0) - (a.rows ?? 0));
  const open = list.find((m) => m.target === q.get('table'));
  const cols: Col<(typeof rows)[number]>[] = [
    { key: 'target', label: '넣을 곳', phone: 'title', render: ({ m }) => <><strong className="cn-strong">{targetOf(m).label}</strong>{seen?.shared[m.target] && <small className="cn-under">'{seen.shared[m.target].join("', '")}' 연결도 채움</small>}</> },
    { key: 'source', label: '원천 표', render: ({ m }) => <span className="cn-src clip" title={m.source}>{m.source}{sourcesOf(m).length > 1 && <small> 외 {sourcesOf(m).length - 1}개</small>}</span> },
    { key: 'cols', label: '이은 열', align: 'right', render: ({ r }) => <span className="num">{r.total}개 가운데 {r.done}개</span> },
    { key: 'sure', label: '확신', align: 'right', render: ({ r }) => (r.low == null ? <span className="muted">직접 고름</span> : <span className="num" title="이은 열 가운데 가장 낮은 값">{r.low}%</span>) },
    { key: 'look', label: '확인할 것', render: ({ m, r }) => <Look m={m} r={r} known={!!seen} /> },
    ...(edit ? [{ key: 'on', label: '받기', align: 'right', phone: 'side', render: ({ m }) => <Switch hideLabel label={`${targetOf(m).label} 받기`} on={m.enabled} onToggle={(v) => put({ ...m, enabled: v })} /> } as Col<(typeof rows)[number]>] : []),
  ];
  const title = !list.length ? '저절로 맞춘 표가 없습니다' : mixed.length ? `표 ${int(on.length)}개를 맞췄습니다. 어느 회사의 자료를 받을지 골라 주세요` : todo.length ? `표 ${int(on.length)}개를 맞췄고, ${todo.length === 1 ? `${josa(targetOf(todo[0].m).label, '은', '는')} 한 번 확인해 주세요` : `${int(todo.length)}개는 한 번 확인해 주세요`}` : kin.length ? `표 ${int(on.length)}개를 맞췄습니다. 같은 자료로 보이는 파일 ${int(kin.length)}개는 받지 않고 있습니다` : blind ? `표 ${int(on.length)}개를 맞췄습니다. 지표가 쓰는 열 ${int(blind)}개는 비어 있습니다` : !seen || unused.length ? `표 ${int(on.length)}개를 맞췄습니다${unused.length ? `. 원천 표 ${int(unused.length)}개는 쓰지 않습니다` : ''}` : `표 ${int(on.length)}개를 모두 맞췄습니다`;
  return (
    <>
      <PageHead back={back} title={title} sub={edit ? (dirty ? '아직 저장하지 않았습니다. 저장해야 다음 수집부터 이대로 받습니다.' : '줄을 누르면 열마다 무엇을 이었는지 보고 고칠 수 있습니다.') : '줄을 누르면 열마다 무엇을 이었는지 볼 수 있습니다.'}
        actions={edit && <><ToFix n={stuck.length + (mixed.length ? 1 : 0)} /><Btn icon="refresh" busy={making} onClick={() => void again()}>다시 맞추기</Btn><Btn kind="primary" busy={saving} disabled={(!dirty && !first) || !on.length} onClick={() => {
          if (mixed.length) { setTried(true); toFirstError(); return; }
          if (!stuck.length) { void save(); return; }
          // 원천의 열 목록을 받아 온 뒤에야 칸이 나온다
          patchQuery({ table: stuck[0].m.target }); toFirstError(120);
        }}>{first ? '저장하고 첫 수집' : '맞춘 표 저장'}</Btn></>} />
      <div className="stack">
        {edit && first && <Steps now={2} file={c.kind === 'file'} />}
        {mixed.length > 0 && <WhoseSheet taken={taken} name={entity(c.entity_code)?.entity_name ?? c.short_name} names={[c.entity_code, c.short_name, entity(c.entity_code)?.entity_name ?? '']} list={list} seen={seen!} tried={tried} onPick={(next, say, own) => { if (own && !c.config.company) { codes.set(c.id, own); setCode(own); } change(next); toast(say); }} />}
        {list.length ? <Sheet flush><Table label="맞춘 표" rows={sorted} rowKey={({ m }) => m.target} cols={cols} active={open?.target} onRow={({ m }) => patchQuery({ table: m.target })} /></Sheet>
          : <Sheet><Empty icon="table" title="이름이 비슷한 표를 찾지 못했습니다" action={edit && <Btn icon="plus" onClick={() => setAdding({ target: TARGETS[0].name })}>표 직접 고르기</Btn>}>원천 표와 넣을 곳을 직접 골라 주세요.</Empty></Sheet>}
        {kin.length > 0 && <Sheet title={`같은 자료로 보이는데 받지 않는 파일 ${int(kin.length)}개`} sub="그대로 두면 이 파일의 거래는 점검하지 않습니다.">
          <ul className="cn-unused">{kin.map((t) => <li key={t.name}><span><strong className="cn-strong">{t.name}</strong>{t.rows != null && <small> {int(t.rows)}행</small>}<small className="cn-under">{kinText(t)}</small></span>{edit && <span className="cn-acts"><Btn size="sm" aria-label={`${t.name} 쓰지 않기`} disabled={skipping} onClick={() => void skip(t.name, true)}>쓰지 않기</Btn>{t.same?.length ? <Btn size="sm" kind="primary" aria-label={`${t.name} 함께 받기`} onClick={() => join(t)}>함께 받기</Btn> : rest.length > 0 && <Btn size="sm" aria-label={`${t.name} 다른 표에 넣기`} onClick={() => setAdding({ target: rest.find((x) => x.name === t.guess)?.name ?? '', source: t.name })}>다른 표에 넣기</Btn>}</span>}</li>)}</ul>
        </Sheet>}
        {unused.length > 0 && <Sheet title={`쓰지 않은 원천 표 ${int(unused.length)}개`} sub="이름이 달라 알아보지 못했을 수 있습니다. 점검에 쓸 자료가 있으면 골라 이어 주세요.">
          <ul className="cn-unused">{unused.slice(0, all ? 200 : 6).map((t) => { const to = rest.find((x) => x.name === t.guess); return <li key={t.name}><span><strong className="cn-strong">{t.label ?? t.name}</strong>{t.label && t.label !== t.name && <small> {t.name}</small>}<small className="cn-under">{t.rows == null ? '행 수를 알 수 없음' : `${int(t.rows)}행`}{t.off ? ', 쓰지 않기로 함' : t.away ? ', 이름을 보면 다른 회사의 시트' : to && `, ${to.label} 자료로 보임`}</small></span>{edit && t.off && (t.same?.length || t.like) ? <Btn size="sm" aria-label={`${t.label ?? t.name} 다시 보기`} disabled={skipping} onClick={() => void skip(t.name, false)}>다시 보기</Btn> : edit && rest.length > 0 && <Btn size="sm" aria-label={`${t.label ?? t.name} 이어 주기`} onClick={() => setAdding({ target: to?.name ?? '', source: t.name })}>이어 주기</Btn>}</li>; })}</ul>
          {unused.length > 6 && <Btn size="sm" kind="quiet" className="cn-more" onClick={() => setAll(!all)}>{all ? '줄여 보기' : '모두 보기'}</Btn>}
        </Sheet>}
        {edit && list.length > 0 && rest.length > 0 && <Sheet className="cn-rest"><Fold title="받지 않는 표" count={rest.length}><p className="hint cn-gap">이 자료를 쓰는 지표는 자료가 들어올 때까지 쉬거나 다른 연결의 자료로 돕니다. 원천에 있으면 골라 이어 주세요.</p><div className="chips">{rest.map((t) => <button key={t.name} type="button" className="chip" onClick={() => setAdding({ target: t.name })}>{t.label}</button>)}</div></Fold></Sheet>}
      </div>
      {open && <ColumnDialog key={open.target} id={c.id} company={company} m={open} seen={seen} edit={edit} onChange={put} onDrop={() => { patchQuery({ table: null }); change(list.filter((x) => x.target !== open.target)); }} onClose={() => patchQuery({ table: null })} />}
      {adding && <AddDialog id={c.id} first={adding.target} from={adding.source} used={list.map((m) => m.target)} onClose={() => setAdding(null)} onAdd={(m) => { put(m); setAdding(null); patchQuery({ table: m.target }); }} />}
    </>
  );
}

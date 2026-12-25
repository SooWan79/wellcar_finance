// 표 맞추기. 자동으로 맞춘 결과를 보고 고칠 곳만 고친다. 저장하기 전에는 아무것도 바뀌지 않는다.
import { useEffect, useMemo, useState } from 'react';
import type { ConnectorDetail, SourceTable, TableMapping } from '../../../core/api/contract.ts';
import { int, josa } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { go, href, patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { messageOf, refreshAll, toast, useAction, useApi } from '../../lib/store.ts';
import { Btn, Dialog, Empty, Fail, Field, Fold, Load, PageHead, Select, Sheet, Skeleton, Switch, Table, Tag, ask } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';
import { ColumnDialog } from './columns.tsx';
import { TARGETS, problems, review, targetOf } from './data.ts';
import { Steps } from './wizard.tsx';

/** 저장하지 않고 다른 화면에 다녀와도 고치던 것이 남아 있게 한다 */
const drafts = new Map<string, TableMapping[]>();
const byOrder = (list: TableMapping[]): TableMapping[] => { const at = new Map(TARGETS.map((t, i) => [t.name, i])); return [...list].sort((a, b) => at.get(a.target)! - at.get(b.target)!); };

function AddDialog({ id, used, first, onClose, onAdd }: { id: string; used: string[]; first: string; onClose: () => void; onAdd: (m: TableMapping) => void }) {
  const q = useApi<SourceTable[]>(`/api/connectors/${id}/tables`);
  const free = TARGETS.filter((t) => !used.includes(t.name));
  const [target, setTarget] = useState(first || free[0]?.name);
  const [source, setSource] = useState('');
  const [add, busy] = useAction(async () => {
    const found = await api.post<TableMapping[]>(`/api/connectors/${id}/automap`, { tables: [source] });
    onAdd(found.find((m) => m.target === target) ?? { target, source, columns: {}, mode: 'replace', enabled: true, origin: '직접 지정' });
  });
  return (
    <Dialog open onClose={onClose} busy={busy} title="받을 표 더하기" sub="원천 표를 고르면 이름이 비슷한 열을 먼저 이어 드립니다." foot={<><Btn onClick={onClose}>그만두기</Btn><Btn kind="primary" busy={busy} disabled={!source || !target} onClick={() => void add()}>열 맞추기</Btn></>}>
      <Load q={q}>{(tables) => (tables.length ? <div className="stack">
        <Field label="어디에 넣을까요" hint={TARGETS.find((t) => t.name === target)?.desc}><Select value={target} onPick={setTarget} options={free.map((t) => ({ value: t.name, label: t.label }))} /></Field>
        <Field label="원천 표"><Select value={source} onPick={setSource} options={[{ value: '', label: '표를 골라 주세요' }, ...tables.map((t) => ({ value: t.name, label: `${t.name}${t.label ? ` (${t.label})` : ''}${t.rows != null ? `, ${int(t.rows)}행` : ''}` }))]} /></Field>
      </div> : <Empty title="원천에 읽을 수 있는 표가 없습니다">접속 정보와 조회 권한을 확인해 주세요.</Empty>)}</Load>
    </Dialog>
  );
}

export function MapPage({ d }: { d: ConnectorDetail }) {
  const c = d.connector;
  const { can } = useSession();
  const { q } = useRoute();
  const edit = can('connector.edit');
  const first = !c.last_sync_at;
  const [list, setList] = useState<TableMapping[] | null>(() => drafts.get(c.id) ?? (d.mappings.length ? d.mappings : null));
  const [error, setError] = useState<Error | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const saved = useMemo(() => JSON.stringify(d.mappings), [d.mappings]);
  const dirty = !!list && JSON.stringify(list) !== saved;
  const change = (next: TableMapping[]) => { drafts.set(c.id, next); setList(next); };
  const [auto, making] = useAction(async () => {
    setError(null);
    try { change(await api.post<TableMapping[]>(`/api/connectors/${c.id}/automap`, {})); } catch (e) { if (list) throw e; setError(new Error(messageOf(e))); }
  });
  useEffect(() => { if (!list && edit) void auto(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const again = async () => { if (await ask({ title: '처음부터 다시 맞출까요?', text: '지금까지 고친 것을 버리고 원천의 표와 열 이름을 다시 읽어 맞춥니다. 저장하기 전에는 수집에 영향이 없습니다.', ok: '다시 맞추기' })) void auto(); };
  const [save, saving] = useAction(async () => {
    await api.put(`/api/connectors/${c.id}/mappings`, { mappings: list });
    drafts.delete(c.id);
    refreshAll();
    if (!first) toast('맞춘 표를 저장했습니다. 다음 수집부터 이대로 받습니다.');
    go('connect', first ? { sync: 1 } : {}, c.id);
  });
  const back = { href: href('connect', {}, c.id), label: c.name };

  if (!list) return (
    <>
      <PageHead back={back} title={error ? '원천의 표를 읽지 못했습니다' : edit ? '원천의 표와 열을 읽어 맞추고 있습니다' : '아직 맞춘 표가 없습니다'} />
      <div className="stack">{edit && <Steps now={2} file={c.kind === 'file'} />}<Sheet>{error ? <Fail error={error} retry={() => void auto()} /> : edit ? <Skeleton lines={8} /> : <Empty title="표 맞추기는 시스템 관리자가 합니다" />}</Sheet></div>
    </>
  );

  const on = list.filter((m) => m.enabled);
  const rows = list.map((m) => ({ m, r: review(m) }));
  const todo = rows.filter((x) => x.m.enabled && problems(x.r) > 0);
  const missing = todo.filter((x) => x.r.missing.length).length;
  const sorted = [...rows].sort((a, b) => Number(b.m.enabled && problems(b.r) > 0) - Number(a.m.enabled && problems(a.r) > 0));
  const rest = TARGETS.filter((t) => !list.some((m) => m.target === t.name));
  const put = (m: TableMapping) => change(byOrder([...list.filter((x) => x.target !== m.target), m]));
  const open = list.find((m) => m.target === q.get('table'));
  const cols: Col<(typeof rows)[number]>[] = [
    { key: 'target', label: '넣을 곳', phone: 'title', render: ({ m }) => <strong className="cn-strong">{targetOf(m).label}</strong> },
    { key: 'source', label: '원천 표', render: ({ m }) => <span className="cn-src clip" title={m.source}>{m.source}{!!m.lookups?.length && <small> 외 {m.lookups.length}개</small>}</span> },
    { key: 'cols', label: '이은 열', align: 'right', render: ({ r }) => <span className="num">{r.total}개 가운데 {r.done}개</span> },
    { key: 'sure', label: '확신', align: 'right', render: ({ r }) => (r.low == null ? <span className="muted">직접 고름</span> : <span className="num" title="이은 열 가운데 가장 낮은 값">{r.low}%</span>) },
    { key: 'look', label: '확인할 것', render: ({ m, r }) => (!m.enabled ? <span className="muted">받지 않음</span> : r.missing.length ? <Tag tone="red">꼭 필요한 열 {r.missing.length}개 비어 있음</Tag> : r.weak.length ? <Tag tone="amber">{r.weak.slice(0, 2).map((x) => x.label).join(', ')}{r.weak.length > 2 && ` 외 ${r.weak.length - 2}개`} 확인</Tag> : <span className="muted">없음</span>) },
    ...(edit ? [{ key: 'on', label: '받기', align: 'right', phone: 'side', render: ({ m }) => <Switch hideLabel label={`${targetOf(m).label} 받기`} on={m.enabled} onToggle={(v) => put({ ...m, enabled: v })} /> } as Col<(typeof rows)[number]>] : []),
  ];
  const title = !list.length ? '저절로 맞춘 표가 없습니다' : todo.length ? `표 ${int(on.length)}개를 맞췄고, ${todo.length === 1 ? `${josa(targetOf(todo[0].m).label, '은', '는')} 한 번 확인해 주세요` : `${int(todo.length)}개는 한 번 확인해 주세요`}` : `표 ${int(on.length)}개를 모두 맞췄습니다`;
  return (
    <>
      <PageHead back={back} title={title} sub={edit ? (dirty ? '아직 저장하지 않았습니다. 저장해야 다음 수집부터 이대로 받습니다.' : '줄을 누르면 열마다 무엇을 이었는지 보고 고칠 수 있습니다.') : '줄을 누르면 열마다 무엇을 이었는지 볼 수 있습니다.'}
        actions={edit && <><Btn icon="refresh" busy={making} onClick={() => void again()}>다시 맞추기</Btn><Btn kind="primary" busy={saving} disabled={(!dirty && !first) || !on.length || missing > 0} title={missing ? '꼭 필요한 열을 먼저 이어 주세요.' : undefined} onClick={() => void save()}>{first ? '저장하고 첫 수집' : '맞춘 표 저장'}</Btn></>} />
      <div className="stack">
        {edit && first && <Steps now={2} file={c.kind === 'file'} />}
        {list.length ? <Sheet flush><Table label="맞춘 표" rows={sorted} rowKey={({ m }) => m.target} cols={cols} active={open?.target} onRow={({ m }) => patchQuery({ table: m.target })} /></Sheet>
          : <Sheet><Empty icon="table" title="이름이 비슷한 표를 찾지 못했습니다" action={edit && <Btn icon="plus" onClick={() => setAdding(TARGETS[0].name)}>표 직접 고르기</Btn>}>원천 표와 넣을 곳을 직접 골라 주세요.</Empty></Sheet>}
        {edit && list.length > 0 && rest.length > 0 && <Sheet className="cn-rest"><Fold title="받지 않는 표" count={rest.length}><p className="hint cn-gap">이 자료를 쓰는 지표는 자료가 들어올 때까지 쉬거나 다른 연결의 자료로 돕니다. 원천에 있으면 골라 이어 주세요.</p><div className="chips">{rest.map((t) => <button key={t.name} type="button" className="chip" onClick={() => setAdding(t.name)}>{t.label}</button>)}</div></Fold></Sheet>}
      </div>
      {open && <ColumnDialog key={open.target} id={c.id} m={open} edit={edit} onChange={put} onDrop={() => { patchQuery({ table: null }); change(list.filter((x) => x.target !== open.target)); }} onClose={() => patchQuery({ table: null })} />}
      {adding && <AddDialog id={c.id} first={adding} used={list.map((m) => m.target)} onClose={() => setAdding(null)} onAdd={(m) => { put(m); setAdding(null); patchQuery({ table: m.target }); }} />}
    </>
  );
}

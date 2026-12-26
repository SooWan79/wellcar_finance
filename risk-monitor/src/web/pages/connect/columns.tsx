// 표 하나의 열 맞추기와 미리 보기. 고친 것은 바로 초안에 담기고, 저장은 앞 화면에서 한다.
import { useEffect, useRef, useState } from 'react';
import type { MapReview, Ref, ResultColumn, SourceColumn, SourceTable, TableMapping } from '../../../core/api/contract.ts';
import type { ColumnDef, TableDef } from '../../../core/dict/tables.ts';
import type { ColumnMapping, DateOrder, Lookup, RowFilter, TransformName } from '../../../core/connect/types.ts';
import type { Unread } from '../../../core/connect/unread.ts';
import { companyFilter, companyRows, companyValues, filterBy, joinedCompany, sameCompany } from '../../../core/connect/company.ts';
import { readsNumber } from '../../../core/connect/dots.ts';
import { isPaired, offers, pairOff } from '../../../core/connect/lines.ts';
import { canMake, contentOf } from '../../../core/connect/made.ts';
import { markColumn, pairMarks } from '../../../core/connect/marks.ts';
import { ORDER_LABEL, isShortDate } from '../../../core/connect/parse.ts';
import { hasEntity } from '../../../core/dict/tables.ts';
import { dec, int } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { messageOf, useApi } from '../../lib/store.ts';
import { Btn, Check, DataGrid, Dialog, Fail, Field, Fold, Input, Notice, Segment, Select, Skeleton, Tag } from '../../ui/index.ts';
import type { Option } from '../../ui/index.ts';
import { PAIR, SURE, TWO, UNITS, defaultTransform, editable, filled, halfway, heardValues, mustHave, problems, refText, review, targetOf, transformLabel, unknownValues, valueText, ways } from './data.ts';
import type { Left } from './data.ts';
import { PairForm, pairName, pairSay, withPairs } from './pair.tsx';

const NONE = '';
const KEEP = '\u0001now';
const FIXED = '\u0001fix';
const RATE = '\u0001rate';
const MAKE = '\u0001make';
const WHOLE = '\u0001whole';
export type Source = SourceColumn & { ref: string; table: string };

/** 주 표와 함께 읽는 표의 열. 함께 읽는 표의 열은 '표이름.열'로 가리킨다 */
function useSources(id: string, m: TableMapping): { list: Source[]; error: Error | null; ready: boolean } {
  const [state, setState] = useState<{ list: Source[]; error: Error | null; ready: boolean }>({ list: [], error: null, ready: false });
  const key = [m.source, ...(m.lookups ?? []).map((l) => l.source)].join('\n');
  useEffect(() => {
    let on = true;
    const get = (table: string) => api.get<SourceColumn[]>(`/api/connectors/${id}/columns?table=${encodeURIComponent(table)}`);
    // 함께 읽는 표 하나를 못 읽어도 나머지는 고칠 수 있게 한다
    Promise.all([get(m.source), ...(m.lookups ?? []).map((l) => get(l.source).catch(() => [] as SourceColumn[]))]).then(([main, ...more]) => {
      if (on) setState({ list: [...main.map((x) => ({ ...x, ref: x.name, table: m.source })), ...more.flatMap((cols, i) => { const as = m.lookups![i].as ?? m.lookups![i].source; return cols.map((x) => ({ ...x, ref: `${as}.${x.name}`, table: as })); })], error: null, ready: true });
    }).catch((e) => { if (on) setState({ list: [], error: new Error(messageOf(e)), ready: false }); });
    return () => { on = false; };
  }, [id, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

const nameOf = (list: Source[], ref: string): string => { const s = list.find((x) => x.ref === ref); return pairName(ref, (r) => nameOf(list, r)) ?? (s?.label && s.label !== s.name ? `${s.label} (${ref})` : ref); };
function sayMap(x: ColumnMapping | undefined, list: Source[]): string {
  if (!filled(x)) return '넣지 않음';
  const from = x!.from?.map((f) => nameOf(list, f)) ?? [];
  if (x!.transform === 'made') return `${from.join(', ')} 값으로 지은 번호`;
  if (x!.transform === 'side') return `${from[0]}에 적히면 출금, ${from[1]}에 적히면 입금`;
  if (from.length) return from.join(x!.transform === 'either' || x!.transform === 'fx_either' ? ' 또는 ' : ', ');
  return x!.transform === 'fx_krw' ? '거래 금액에 환율을 곱함' : `모든 행에 '${x!.value}'`;
}

type Seen = { value: string; n: number }[];
/** 원천의 값을 정해진 값으로 바꾸는 표. 원천을 읽어 봤으면 모르는 값을 건수와 함께 먼저 늘어놓는다 */
function Codes({ t, col, x, seen, onChange, edit }: { t: TableDef; col: ColumnDef; x: ColumnMapping; seen?: Seen; onChange: (x: ColumnMapping) => void; edit: boolean }) {
  const codes = x.transform === 'code' ? x.codes ?? {} : {};
  const pairs = Object.entries(codes);
  const unknown = unknownValues(t, col, x, seen);
  const times = new Map(seen?.map((v) => [v.value, v.n]));
  const heard = heardValues(t, col, x, seen);
  const set = (next: [string, string][]) => {
    const to: ColumnMapping = { ...x, transform: 'code', codes: Object.fromEntries(next) };
    // 모르는 값을 모두 이었으면 다 확인한 것이다
    onChange(unknown.length && !unknownValues(t, col, to, seen).length ? { ...to, confidence: undefined } : to);
  };
  const [from, setFrom] = useState('');
  // 뜻을 고르면 '모르는 값'에서 '이은 값'이 된다. 그때 줄이 옮겨 가면 같은 자리를 다시 눌러 다른 값을 바꾸게 되므로 처음 본 순서를 지킨다
  const order = useRef<string[]>([]);
  const asked = useRef(false);
  if (unknown.length && !asked.current) { asked.current = true; order.current = []; }
  const rows = [...unknown.map((v) => ({ k: v.value, v: null as string | null, n: v.n as number | undefined })), ...[...pairs.filter(([k, v]) => (v || !col.enum) && !unknown.some((u) => u.value === k)), ...heard].map(([k, v]) => ({ k, v: v as string | null, n: times.get(k) }))];
  const put = (k: string, to: string) => set([...pairs.filter(([p]) => p !== k), [k, to]]);
  /** 정해진 값 가운데 맞는 것이 없으면 원천에 적힌 대로 넣는다 */
  const asIs = (k: string) => ({ value: k, label: '이 가운데 없음' });
  for (const r of rows) if (!order.current.includes(r.k)) order.current.push(r.k);
  rows.sort((a, b) => order.current.indexOf(a.k) - order.current.indexOf(b.k));
  const say = (k: string) => (k === '' ? '빈칸' : k === '*' ? '나머지 모두' : k.split('|').join(', '));
  if (!edit) return <p className="hint">{[...[...pairs, ...heard].map(([k, v]) => `${say(k)}: ${v}`), ...unknown.map((v) => `${say(v.value)}: 모르는 값 ${int(v.n)}건`)].join(', ')}</p>;
  return (
    <div className="cn-codes">
      {asked.current && <p className="hint">{unknown.length ? `원천에 모르는 값이 ${int(unknown.length)}가지 있습니다. 무슨 뜻인지 골라 주세요. 잇지 않으면 이 열을 보는 지표가 엉뚱하게 셀 수 있습니다.` : '원천에 있던 모르는 값의 뜻을 모두 골랐습니다. 잘못 고른 것이 있으면 여기에서 바로 바꿀 수 있습니다.'}</p>}
      {rows.map(({ k, v, n }) => (
        <div key={k}><span className="num">{say(k)}{n != null && <small> {int(n)}건</small>}</span>
          {v == null ? <Select aria-label={`${say(k)}의 뜻`} value="" onPick={(to) => to && put(k, to)} options={[{ value: '', label: '뜻을 골라 주세요' }, ...col.enum!.map((o) => ({ value: o, label: o })), ...(k && k !== '*' ? [asIs(k)] : [])]} />
            : col.enum ? <Select aria-label={`${say(k)}의 뜻`} value={v} onPick={(to) => put(k, to)} options={[...(v === k || col.enum.includes(v) ? [] : [{ value: v, label: v }]), ...col.enum.map((o) => ({ value: o, label: o })), ...(k && k !== '*' && !col.enum.includes(k) ? [asIs(k)] : [])]} />
            : <Input aria-label={`${say(k)}의 뜻`} value={v} onChange={(e) => set(pairs.map((p) => (p[0] === k ? [k, e.target.value] : p)))} />}
          {v != null && pairs.some((p) => p[0] === k) && <Btn size="sm" kind="quiet" icon="close" aria-label={`${say(k)} 빼기`} onClick={() => set(pairs.filter((p) => p[0] !== k))} />}</div>
      ))}
      <div><Input aria-label="원천의 값" placeholder="원천의 다른 값" value={from} onChange={(e) => setFrom(e.target.value)} /><Btn size="sm" icon="plus" disabled={!from.trim() || pairs.some(([k]) => k === from.trim())} onClick={() => { set([...pairs, [from.trim(), col.enum?.[0] ?? '']]); setFrom(''); }}>값 더하기</Btn></div>
    </div>
  );
}

/** 자주 쓰지 않는 것: 금액 단위, 함께 읽는 열, 날짜의 순서, 숫자에 찍힌 점의 뜻, 번호 앞에 붙이는 글자 */
function Extra({ col, isKey, x, sources, dots, onChange }: { col: ColumnDef; isKey: boolean; x: ColumnMapping; sources: Source[]; dots?: Source['dots']; onChange: (x: ColumnMapping) => void }) {
  const pair = PAIR[x.transform!];
  const unit = ['num', 'krw', 'int'].includes(col.type) && x.transform !== 'fx_rate';
  const prefix = isKey && col.type === 'text';
  // 12/01/2026처럼 어느 것이 월인지 적히지 않은 날짜에만 순서를 묻는다
  const order = ['date', 'datetime', 'month'].includes(col.type) && (!!x.order || !!sources.find((s) => s.ref === x.from![0])?.sample?.some(isShortDate));
  const guessed = order && (x.confidence ?? 100) < SURE;
  const unclear = dots === 'maybe' && !x.dots;
  const [open, setOpen] = useState(unclear || !!x.dots || !!x.factor || !!x.prefix || (x.from?.length ?? 0) > 1 || guessed || x.transform === 'fx_rate' || x.transform === 'fx_krw' || TWO.includes(x.transform));
  if (!pair && !unit && !prefix && !order && !dots) return null;
  if (!open) return <Btn size="sm" kind="quiet" className="cn-extra-open" onClick={() => setOpen(true)}>{prefix ? '번호 앞에 글자 붙이기' : order ? `날짜의 순서: ${x.order ? ORDER_LABEL[x.order] : '값을 보고 정함'}` : pair ? pair.label.replace('적힌 열', '따로 있으면 고르기') : '금액 단위 정하기'}</Btn>;
  const factor = x.factor ?? 1;
  return (
    <div className="cn-extra">
      {order && <Field label="날짜를 적은 순서" hint={guessed ? '값만 봐서는 어느 것이 월인지 알 수 없어 이 법인의 나라에서 흔한 순서로 읽습니다. 맞는지 확인해 주세요.' : undefined}><Select value={x.order ?? ''} onPick={(v) => onChange({ ...x, order: (v || undefined) as DateOrder | undefined, confidence: undefined })} options={[{ value: '', label: '값을 보고 정하기' }, ...(Object.keys(ORDER_LABEL) as DateOrder[]).map((o) => ({ value: o, label: ORDER_LABEL[o] }))]} /></Field>}
      {pair && <Field label={pair.label} error={halfway(x) ? '한 열만으로는 읽을 수 없습니다.' : null}><Select value={x.from![1] ?? ''} onPick={(v) => onChange({ ...x, from: v ? [x.from![0], v] : [x.from![0]], confidence: undefined })} options={[{ value: '', label: pair.none }, ...sources.filter((s) => s.ref !== x.from![0]).map((s) => ({ value: s.ref, label: nameOf(sources, s.ref), group: s.table }))]} /></Field>}
      {(dots || x.dots) && <Field label="점의 뜻" hint={unclear ? "값이 '500.000'처럼 점 뒤가 모두 세 자리여서 어느 쪽인지 값만 봐서는 알 수 없습니다. 미리 보기에서 금액이 맞는지 보고 골라 주세요." : undefined}><Select value={x.dots ?? ''} onPick={(v) => onChange({ ...x, dots: (v || undefined) as ColumnMapping['dots'], confidence: undefined })} options={[{ value: '', label: '값을 보고 정하기' }, { value: 'group', label: '천 단위를 나눈 점 (500.000은 500,000)' }, { value: 'decimal', label: '소수점 (500.000은 500)' }]} /></Field>}
      {unit && <Field label="원천에 적힌 단위"><Select value={String(factor)} onPick={(v) => onChange({ ...x, factor: Number(v) === 1 ? undefined : Number(v), confidence: undefined })} options={[...UNITS, ...(UNITS.some((u) => u.value === factor) ? [] : [{ value: factor, label: `${dec(factor, 4)}배` }])].map((u) => ({ value: String(u.value), label: u.label }))} /></Field>}
      {prefix && <Field label="번호 앞에 붙일 글자" hint="다른 연결의 번호와 겹칠 때만 적습니다. 이 번호를 가리키는 다른 표의 열에도 함께 붙습니다."><Input value={x.prefix ?? ''} maxLength={20} placeholder="예: P2-" onChange={(e) => onChange({ ...x, prefix: e.target.value.trim() || undefined })} /></Field>}
    </div>
  );
}

interface RowProps { t: TableDef; m: TableMapping; col: ColumnDef; x: ColumnMapping | undefined; /** 창을 열 때의 짝. 바꿨다가 되돌릴 수 있게 한다 */ first: ColumnMapping | undefined; sources: Source[]; seen?: Seen; needs?: Ref[]; edit: boolean; onChange: (x: ColumnMapping | undefined) => void }
function Row({ t, m, col, x, first, sources, seen, needs, edit, onChange }: RowProps) {
  const has = filled(x);
  const must = mustHave(t, col);
  const undated = !has && !must && col.name === t.dateColumn;
  const rate = col.name === 'amount_krw' && t.columns.some((c) => c.name === 'amount');
  const isRate = (y: ColumnMapping | undefined) => rate && y?.transform === 'fx_krw' && !y.from?.length;
  const single = editable(col, x);
  const fixed = !!x && !x.from?.length && x.transform !== 'fx_krw';
  const isMade = x?.transform === 'made';
  const content = canMake(t, col.name) && !m.pair ? contentOf(t, m.columns) : [];
  const special = (y: ColumnMapping | undefined) => filled(y) && !!y && y.transform !== 'made' && !editable(col, y) && !isRate(y) && (y.from?.length || y.transform === 'fx_krw');
  const value = !x ? NONE : isMade ? MAKE : isRate(x) ? RATE : single ? x.from![0] : fixed ? FIXED : KEEP;
  const keep = special(x) ? x : special(first) ? first : undefined;
  const pick = (v: string) => {
    if (v === NONE) return onChange(undefined);
    if (v === KEEP) return onChange(keep);
    if (v === RATE) return onChange({ transform: 'fx_krw' });
    if (v === FIXED) return onChange({ value: '' });
    if (v === MAKE) return onChange(first?.transform === 'made' ? first : { from: content, transform: 'made' });
    if (first?.from?.length === 1 && first.from[0] === v) return onChange(first);
    const second = single && PAIR[x!.transform!] ? x!.from!.slice(1).filter((f) => f !== v) : [];
    onChange({ from: [v, ...second], transform: single ? x!.transform : defaultTransform(col), ...(x?.codes && single ? { codes: x.codes } : {}) });
  };
  const usable = sources.filter((s) => offers(m, col.name, s.ref) || s.ref === first?.from?.[0]);
  const known = !single || usable.some((s) => s.ref === x!.from![0]);
  const options: Option[] = [{ value: NONE, label: '넣지 않음' }, ...(rate ? [{ value: RATE, label: '환율로 원화 계산' }] : []), ...(isMade || content.length > 1 ? [{ value: MAKE, label: '내용으로 번호 지어 붙이기' }] : []), ...(keep ? [{ value: KEEP, label: sayMap(keep, sources) }] : []), ...(isMade ? [] : [{ value: FIXED, label: '모든 행에 같은 값' }]), ...(known ? [] : [{ value: x!.from![0], label: nameOf(sources, x!.from![0]) }]), ...usable.map((s) => ({ value: s.ref, label: nameOf(sources, s.ref), group: s.table }))];
  const sample = x?.from?.map((f) => sources.find((s) => s.ref === f)?.sample?.slice(0, 2).join(', ')).filter(Boolean).join(' / ');
  const sure = x?.confidence;
  const unknown = unknownValues(t, col, x, seen);
  // 묶은 분개장의 금액은 차변 열과 대변 열에서 온다
  const dotted = has && readsNumber(col, x!) ? [...(x!.from ?? []), ...(m.pair && col.name === 'amount_krw' ? [m.pair.debit, m.pair.credit] : [])].flatMap((f) => sources.find((s) => s.ref === f)?.dots ?? []) : [];
  const way = (to: TransformName) => onChange({ ...x, from: PAIR[to] && (x!.transform === to || (TWO.includes(to) && TWO.includes(x!.transform))) ? x!.from : [x!.from![0]], transform: to, ...(to === 'code' ? { codes: x!.codes ?? {} } : {}) });
  return (
    <li className="cn-col">
      <div className="cn-col-name"><strong>{col.label}</strong>{must && <small> 꼭 필요</small>}{col.pii && <small> 개인정보</small>}{!has && must ? <Tag tone="red">비어 있음</Tag> : halfway(x) ? <Tag tone="red">열이 하나 더 필요함</Tag> : undated ? <Tag tone="amber">비어 있음</Tag> : unknown.length ? <Tag tone="amber">모르는 값 {int(unknown.length)}가지</Tag> : has && sure != null && sure < SURE ? <><Tag tone="amber">확인해 주세요</Tag>{edit && <Btn size="sm" className="cn-sure" aria-label={`${col.label} 짝이 맞습니다`} onClick={() => onChange({ ...x!, confidence: undefined })}>맞습니다</Btn>}</> : null}</div>
      {edit ? <Select aria-label={`${col.label}에 넣을 원천 열`} aria-invalid={(!has && must) || undefined} value={value} onPick={pick} options={options} /> : <span>{sayMap(x, sources)}</span>}
      {fixed && edit ? <Input aria-label={`${col.label}에 넣을 값`} placeholder="넣을 값" value={String(x.value ?? '')} onChange={(e) => onChange({ value: e.target.value })} />
        : single ? (edit ? <Select aria-label={`${col.label} 바꾸는 방법`} value={x!.transform ?? 'none'} onPick={(v) => way(v as TransformName)} options={ways(col).map((w) => ({ value: w, label: transformLabel(w) }))} /> : <span className="muted">{transformLabel(x!.transform)}</span>)
        : <span className="muted cn-way">{isRate(x) ? '거래 금액에 그달 환율을 곱함' : has && !fixed && !isMade ? transformLabel(x!.transform) : ''}</span>}
      <small className="cn-sample">{has && (sure != null ? <span className="num">확신 {sure}%</span> : !fixed && '직접 고름')}{sample && <span className="clip" title={sample}>예: {sample}</span>}</small>
      {isMade && <p className="hint">{x!.from!.map((f) => nameOf(sources, f)).join(', ')} 값으로 번호를 지어 붙입니다. 원천에 번호가 없거나 달마다 1번부터 다시 매길 때 고릅니다. 같은 자료를 다시 받으면 번호도 같습니다. 이 값이 나중에 고쳐지면 새 거래로 봅니다.</p>}
      {undated && <p className="hint">날짜가 없으면 기간을 보는 지표가 이 자료를 보지 못합니다. 원천에 날짜가 있으면 골라 이어 주세요.</p>}
      {!has && needs && <p className="hint">비어 있으면 제대로 점검하지 못하는 지표: {refText(needs, 4)}</p>}
      {(x?.transform === 'code' || unknown.length > 0) && <Codes t={t} col={col} x={x!} seen={seen} edit={edit} onChange={onChange} />}
      {edit && (single || isMade) && <Extra key={`${x!.transform} ${x!.from![0]}`} col={col} isKey={t.key.includes(col.name)} x={x!} sources={sources.filter((s) => !isPaired(s.ref))} dots={dotted.includes('sure') ? 'sure' : dotted[0]} onChange={onChange} />}
    </li>
  );
}

const colName = (s: Source): string => s.label && s.label !== s.name ? `${s.label} (${s.name})` : s.name;

/** 다른 원천 표를 열쇠로 이어 함께 읽게 한다 */
function JoinForm({ id, company, m, main, onAdd, onClose }: { id: string; company?: string; m: TableMapping; main: Source[]; onAdd: (l: Lookup) => void; onClose: () => void }) {
  const tables = useApi<SourceTable[]>(`/api/connectors/${id}/tables`);
  const [source, setSource] = useState('');
  const theirs = useApi<SourceColumn[]>(source ? `/api/connectors/${id}/columns?table=${encodeURIComponent(source)}` : null);
  const [on, setOn] = useState<[string, string]>(['', '']);
  const [only, setOnly] = useState<[string, string]>(['', '']);
  const list = theirs.data ?? [];
  // 이름이 같은 열이 있으면 그것으로 잇는 일이 대부분이다
  useEffect(() => { const same = list.find((c) => main.some((x) => x.name === c.name)); setOn([same?.name ?? '', same?.name ?? '']); setOnly(['', '']); }, [theirs.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const opts = (cols: { name: string; label?: string }[], none: string) => [{ value: '', label: none }, ...cols.map((c) => ({ value: c.name, label: colName(c as Source) }))];
  const add = () => {
    const values = only[1].split(',').map((v) => v.trim()).filter(Boolean);
    const taken = new Set([m.source, ...(m.lookups ?? []).map((l) => l.as ?? l.source)]);
    let as = `${source}${only[0] && values.length ? ` ${values.join(' ')}` : ''}`.replaceAll('.', ' ');
    for (let i = 2; taken.has(as); i += 1) as = `${source.replaceAll('.', ' ')} ${i}`;
    // 회사마다 같은 번호를 쓰는 표에서 다른 회사의 행이 붙지 않게 한다
    const own = company ? companyRows(list, company) : undefined;
    const filter = [...(only[0] && values.length ? [{ column: only[0], values }] : []), ...(own && own.column !== only[0] ? [own] : [])];
    onAdd({ source, ...(as === source ? {} : { as }), on: { [on[0]]: on[1] }, ...(filter.length ? { filter } : {}) });
  };
  return (
    <div className="cn-join">
      <Field label="함께 읽을 원천 표"><Select value={source} onPick={setSource} options={[{ value: '', label: tables.data ? '표를 골라 주세요' : '원천의 표를 읽고 있습니다' }, ...(tables.data ?? []).filter((t) => t.name !== m.source).map((t) => ({ value: t.name, label: t.label ? `${t.label} (${t.name})` : t.name }))]} /></Field>
      {source && theirs.data && <>
        <div className="cn-form">
          <Field label="그 표의 번호 열"><Select value={on[0]} onPick={(v) => setOn([v, on[1]])} options={opts(list, '열을 골라 주세요')} /></Field>
          <Field label={`${m.source}에서 같은 번호가 있는 열`}><Select value={on[1]} onPick={(v) => setOn([on[0], v])} options={opts(main, '열을 골라 주세요')} /></Field>
          <Field label="이 열의 값이" optional><Select value={only[0]} onPick={(v) => setOnly([v, only[1]])} options={opts(list, '모든 행을 읽기')} /></Field>
          <Field label="이 값인 행만" optional><Input value={only[1]} disabled={!only[0]} placeholder="예: S" onChange={(e) => setOnly([only[0], e.target.value])} /></Field>
        </div>
      </>}
      {theirs.error && <Notice tone="bad">{theirs.error.message}</Notice>}
      <div className="row"><Btn size="sm" onClick={onClose}>그만두기</Btn><Btn size="sm" kind="primary" disabled={!on[0] || !on[1]} onClick={add}>함께 읽기</Btn></div>
    </div>
  );
}

/** 읽을 값 고르기. 읽지 않는 값에는 몇 줄인지 적는다. 목록을 보고 고른 것이므로 남긴 값은 읽지 않기로 정한 것이다 */
function Picks({ picked, list, unread, last, onPick }: { picked: string[]; list: string[]; unread?: Unread; /** 하나는 남겨야 하는지 */ last?: boolean; onPick: (values: string[], skip: string[]) => void }) {
  const rows = (v: string) => unread?.values.find((x) => x.value === v)?.n;
  const has = (v: string) => picked.some((x) => x === v || (!!v && sameCompany(x, v)));
  const toggle = (v: string, on: boolean) => { const values = on ? [...picked, v] : picked.filter((x) => x !== v && !(v && sameCompany(x, v))); onPick(values, list.filter((x) => !values.includes(x))); };
  return <div>{list.map((v) => <Check key={v} checked={has(v)} disabled={last && picked.length === 1 && has(v)} onToggle={(on) => toggle(v, on)}>{valueText(v)}{!has(v) && rows(v) ? <small> {int(rows(v)!)}줄</small> : null}</Check>)}</div>;
}
const settle = (f: RowFilter, values: string[]): RowFilter => ({ ...f, skip: [...new Set([...(f.skip ?? []), ...values])] });

/** 회사와 상관없이 일부 줄만 읽는 조건. 매입과 매출이 섞인 장부를 나눌 때 저절로 생기기도 한다 */
function OnlyForm({ m, main, left, unread, onChange }: { m: TableMapping; main: Source[]; left: Left[]; unread: Unread[]; onChange: (m: TableMapping) => void }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<[string, string]>(['', '']);
  const own = companyFilter(m);
  const list = (m.filter ?? []).filter((f) => f !== own);
  const put = (f: RowFilter, next: RowFilter | null) => { const filter = m.filter!.flatMap((x) => (x !== f ? [x] : next ? [next] : [])); onChange({ ...m, filter: filter.length ? filter : undefined }); };
  const values = draft[1].split(',').map((v) => v.trim()).filter(Boolean);
  const free = main.filter((s) => !m.filter?.some((f) => f.column === s.name));
  const add = () => { onChange({ ...m, filter: [...(m.filter ?? []), { column: draft[0], values: [...new Set(values)] }] }); setAdding(false); setDraft(['', '']); };
  return (
    <>
      {list.map((f) => {
        const x = unread.find((y) => y.column === f.column);
        const open = left.find((y) => y.column === f.column);
        return (
          <fieldset key={f.column} className="cn-who"><legend>{nameOf(main, f.column)} 열에서 읽을 값</legend>
            <Picks picked={f.values} list={[...new Set([...f.values, ...(x?.values ?? []).map((v) => v.value)])]} unread={x} last onPick={(picked, skip) => put(f, { ...f, values: picked, skip })} />
            <p className="hint">{open ? `읽지 않는 줄이 ${int(open.n)}개 있습니다. 필요한 값이 있으면 표시하고, 없으면 고른 값만 읽는다고 정해 주세요.` : '표시한 값이 적힌 줄만 읽습니다. 모두 읽으려면 조건을 빼 주세요.'}</p>
            <span className="row">{open && <Btn size="sm" kind="primary" onClick={() => put(f, settle(f, open.values))}>고른 값만 읽기</Btn>}<Btn size="sm" onClick={() => put(f, null)}>조건 빼기</Btn></span>
          </fieldset>
        );
      })}
      {adding ? <div className="cn-join">
        <div className="cn-form">
          <Field label="이 열의 값이"><Select value={draft[0]} onPick={(v) => setDraft([v, draft[1]])} options={[{ value: '', label: '열을 골라 주세요' }, ...free.map((s) => ({ value: s.name, label: colName(s) }))]} /></Field>
          <Field label="이 값인 줄만" hint="여럿이면 쉼표로 나눠 적습니다."><Input value={draft[1]} disabled={!draft[0]} placeholder={main.find((s) => s.name === draft[0])?.sample?.[0] ? `예: ${main.find((s) => s.name === draft[0])!.sample![0]}` : '예: 정상'} onChange={(e) => setDraft([draft[0], e.target.value])} /></Field>
        </div>
        <div className="row"><Btn size="sm" onClick={() => setAdding(false)}>그만두기</Btn><Btn size="sm" kind="primary" disabled={!draft[0] || !values.length} onClick={add}>이 값만 읽기</Btn></div>
      </div> : <div><Btn size="sm" icon="plus" disabled={!free.length} onClick={() => setAdding(true)}>일부 줄만 읽기</Btn><p className="hint cn-gap-t">구분이나 상태가 적힌 열의 값으로 필요한 줄만 골라 읽습니다.</p></div>}
    </>
  );
}

/** 한 표에 여러 회사의 자료가 함께 있을 때 이 법인의 행만 읽게 한다 */
function CompanyForm({ m, main, company, found, left, unread, onChange }: { m: TableMapping; main: Source[]; company?: string; /** 고른 열에 있는 값. 많이 적힌 것부터 */ found: string[]; left?: Left; unread?: Unread; onChange: (m: TableMapping) => void }) {
  const [other, setOther] = useState('');
  const column = m.columns.entity_code?.from?.[0] ?? '';
  const own = companyFilter(m);
  const picked = companyValues(m);
  // 모양만 다른 이름은 하나로 보인다. 회사가 빈 줄이 있으면 그것도 고를 수 있다
  const list = [...new Set([...found, ...picked.filter((v) => !v || !found.some((x) => sameCompany(x, v))), ...(company && ![...found, ...picked].some((v) => sameCompany(v, company)) ? [company] : []), ...(unread?.values.some((v) => !v.value) ? [''] : [])])];
  const set = (values: string[], skip?: string[]) => onChange(filterBy(m, column, values, skip));
  // 표준 ERP나 전표 머리처럼 회사 열이 함께 읽는 표에 있을 때도 있다
  const joined = joinedCompany(m)?.lookup ?? m.lookups?.find((l) => l.required && company && l.filter?.some((f) => f.values.includes(company)));
  const ours = picked.length ? picked : company ? [company] : [];
  const pick = (v: string) => onChange(v === WHOLE ? { ...filterBy(m, null), whole: true } : v ? filterBy(m, v, main.find((s) => s.name === v)?.sample?.filter((x) => company && sameCompany(x, company))) : filterBy(m, null));
  return (
    <>
      <Field label="회사가 적힌 열" hint={joined?.required && ours.length ? `함께 읽는 ${joined.source} 표에서 ${ours.join(', ')}의 행만 붙입니다.` : column ? undefined : '한 표에 여러 회사의 자료가 함께 있을 때 고릅니다.'}><Select value={m.whole ? WHOLE : column} onPick={pick} options={[{ value: '', label: '고르지 않음' }, { value: WHOLE, label: '모두 이 법인의 자료' }, ...(!column || main.some((s) => s.name === column) ? [] : [{ value: column, label: column }]), ...main.map((s) => ({ value: s.name, label: colName(s) }))]} /></Field>
      {column && <fieldset className="cn-who"><legend>이 법인을 적은 값</legend>
        {list.length > 0 && <Picks picked={picked} list={list} unread={unread} onPick={set} />}
        <span className="row"><Input aria-label="이 법인을 적은 다른 값" placeholder="목록에 없는 값" value={other} maxLength={100} onChange={(e) => setOther(e.target.value)} /><Btn size="sm" icon="plus" disabled={!other.trim() || picked.includes(other.trim())} onClick={() => { set([...picked, other.trim()], own?.skip); setOther(''); }}>값 더하기</Btn></span>
        <p className="hint">{left ? `${left.values.includes('') ? '회사가 빈 줄이 있습니다' : '이 법인의 줄이 한 건도 없는 파일이 있습니다'}. 이 법인의 자료면 그 값에도 표시하고, 아니면 고른 값만 읽는다고 정해 주세요.` : picked.length ? '고른 값이 적힌 행만 읽습니다. 다른 회사의 행은 넣지 않습니다.' : '고르지 않으면 회사가 하나인지만 확인하고, 둘 이상이면 수집을 멈춥니다.'}</p>
        {left && own && <span className="row"><Btn size="sm" kind="primary" onClick={() => set(picked, settle(own, left.values).skip)}>고른 값만 읽기</Btn></span>}
      </fieldset>}
    </>
  );
}

/** 받는 방식. 대부분은 그대로 두면 되므로 접어 둔다 */
function HowTo({ id, company, currency, m, sources, mixed, found, left, unread, onChange }: { id: string; company?: string; currency: string; m: TableMapping; /** 묶기 전의 열 */ sources: Source[]; /** 다른 회사의 자료가 섞이거나 빠질 수 있는지 */ mixed: boolean; found: string[]; left: Left[]; unread: Unread[]; onChange: (m: TableMapping) => void }) {
  const [joining, setJoining] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [open, setOpen] = useState(m.mode === 'append' || !!m.lookups?.length || !!m.more?.length || !!m.pair);
  const ask = mixed || left.length > 0;
  if (ask && !open) setOpen(true);
  const t = targetOf(m);
  const main = sources.filter((s) => s.table === m.source);
  const marks = m.pair ? pairMarks(m) : null;
  const mode = (v: 'replace' | 'append') => onChange({ ...m, mode: v, ...(v === 'append' && (!m.watermarkColumn || (marks && !marks.includes(m.watermarkColumn))) ? { watermarkColumn: markColumn(t, m, main) } : {}) });
  const drop = (l: Lookup) => {
    const p = `${l.as ?? l.source}.`;
    const lookups = m.lookups!.filter((x) => x !== l && !Object.values(x.on).some((f) => f.startsWith(p)));
    onChange({ ...m, lookups: lookups.length ? lookups : undefined, columns: Object.fromEntries(Object.entries(m.columns).filter(([, x]) => !x.from?.some((f) => f.startsWith(p)))) });
  };
  return (
    <Fold title="받는 방식과 함께 읽는 표" open={open}>
      <div className="stack-s cn-how">
        <Field label="수집할 때마다" hint={m.pair?.down ? '번호가 첫 줄에만 있는 분개장은 새것만 가려 읽을 수 없어 전부 새로 받습니다.' : undefined}><Select value={m.mode} onPick={(v) => mode(v as 'replace' | 'append')} options={[{ value: 'replace', label: '전부 새로 받기 (권장)' }, { value: 'append', label: '지난번 뒤에 생긴 것만 더하기', disabled: m.pair?.down }]} /></Field>
        {m.mode === 'append' && <Field label="새것을 가려낼 열" error={m.watermarkColumn ? null : '열을 골라야 저장할 수 있습니다.'} hint="마지막으로 받은 값과 같거나 뒤인 행만 읽습니다. 수정 일시처럼 고칠 때마다 커지는 열이면 고친 자료도 다시 받습니다. 거래일로 고르면 마감 뒤에 앞 날짜로 넣은 자료는 읽지 못해 몇 건인지 알려 드립니다. 지운 자료는 알아채지 못합니다."><Select value={m.watermarkColumn ?? ''} onPick={(v) => onChange({ ...m, watermarkColumn: v || undefined })} options={[{ value: '', label: '열을 골라 주세요' }, ...main.filter((s) => !marks || marks.includes(s.name)).map((s) => ({ value: s.name, label: colName(s) }))]} /></Field>}
        {hasEntity(t) && <CompanyForm m={m} main={main} company={company} found={found} left={left.find((x) => x.column === companyFilter(m)?.column)} unread={unread.find((x) => x.column === companyFilter(m)?.column)} onChange={onChange} />}
        <OnlyForm m={m} main={main} left={left} unread={unread} onChange={onChange} />
        {m.target === 'journal_entries' && (pairing ? <PairForm m={m} sources={sources} currency={currency} name={(ref) => nameOf(sources, ref)} onClose={() => setPairing(false)} onDone={(next) => { onChange(next); setPairing(false); }} />
          : m.pair ? <ul className="cn-joins"><li><span><strong>차변 줄과 대변 줄 묶어 읽기</strong><small>{pairSay(m.pair, (ref) => nameOf(sources, ref))}</small></span><Btn size="sm" onClick={() => setPairing(true)}>고치기</Btn><Btn size="sm" kind="quiet" icon="close" aria-label="묶지 않고 줄마다 읽기" onClick={() => onChange(pairOff(m))} /></li></ul>
          : <div><Btn size="sm" icon="plus" onClick={() => setPairing(true)}>차변 줄과 대변 줄 묶기</Btn><p className="hint cn-gap-t">전표 한 건이 계정마다 한 줄씩 여러 줄로 적혀 있을 때 씁니다. 금액이 전표마다 하나로 모입니다.</p></div>)}
        {(!!m.more?.length || !!m.lookups?.length) && <ul className="cn-joins">
          {m.more?.map((n) => <li key={n}><span><strong>{n}</strong><small>열 이름이 같아 이어서 읽습니다.</small></span><Btn size="sm" kind="quiet" icon="close" aria-label={`${n} 빼기`} onClick={() => { const more = m.more!.filter((x) => x !== n); onChange({ ...m, more: more.length ? more : undefined }); }} /></li>)}
          {m.lookups?.map((l) => <li key={l.as ?? l.source}><span><strong>{l.as ? `${l.as} (${l.source})` : l.source}</strong><small>{Object.entries(l.on).map(([a, b]) => (a === b ? a : `그 표의 ${a}, 이 표의 ${b}`)).join(', ')} 값이 같은 행을 붙입니다.{l.more?.length ? ` ${l.more.join(', ')}에서도 찾습니다.` : ''}{l.filter?.length ? ` ${l.filter.map((f) => `${f.column} 값이 ${f.values.map(valueText).join(', ')}`).join(', ')}인 행만 봅니다.` : ''}</small></span><Btn size="sm" kind="quiet" icon="close" aria-label={`${l.as ?? l.source} 빼기`} onClick={() => drop(l)} /></li>)}
        </ul>}
        {joining ? <JoinForm id={id} company={company} m={m} main={main} onClose={() => setJoining(false)} onAdd={(l) => { onChange({ ...m, lookups: [...(m.lookups ?? []), l] }); setJoining(false); }} />
          : <div><Btn size="sm" icon="plus" onClick={() => setJoining(true)}>다른 표 함께 읽기</Btn><p className="hint cn-gap-t">전표의 머리와 줄처럼 한 건이 여러 표로 나뉘어 있을 때 씁니다. 더한 표의 열은 아래에서 고를 수 있습니다.</p></div>}
      </div>
    </Fold>
  );
}

interface PreviewData { columns: ResultColumn[]; rows: (string | number | null)[][]; issues: string[] }
function Preview({ id, m }: { id: string; m: TableMapping }) {
  const [state, setState] = useState<{ data?: PreviewData; error?: Error; busy: boolean }>({ busy: false });
  const load = async () => {
    setState({ busy: true });
    try { setState({ data: await api.post<PreviewData>(`/api/connectors/${id}/preview`, { mapping: m }), busy: false }); } catch (e) { setState({ error: new Error(messageOf(e)), busy: false }); }
  };
  const [asked, setAsked] = useState(false);
  if (!asked) { setAsked(true); void Promise.resolve().then(load); }
  if (state.error) return <Fail error={state.error} retry={() => void load()} />;
  if (!state.data) return <Skeleton lines={6} />;
  const { data: p } = state;
  return (
    <div className="stack">
      {p.issues.length > 0 ? <Notice tone="warn"><strong>살펴볼 것이 {int(p.issues.length)}가지 있습니다.</strong><ul className="cn-issues">{p.issues.map((t) => <li key={t}>{t}</li>)}</ul></Notice> : <Notice tone="ok">처음 {int(p.rows.length)}행을 문제없이 바꿨습니다.</Notice>}
      {p.rows.length > 0 && <DataGrid label="미리 보기" maxHeight={460} columns={p.columns.filter((c) => c.name !== 'entity_code')} result={{ columns: p.columns.map((c) => c.name).filter((n) => n !== 'entity_code'), truncated: false, rows: p.rows.map((r) => r.filter((_, i) => p.columns[i].name !== 'entity_code')) }} />}
    </div>
  );
}

export function ColumnDialog({ id, company, m, seen, edit, onChange, onDrop, onClose }: { id: string; company?: string; m: TableMapping; seen: MapReview | null; edit: boolean; onChange: (m: TableMapping) => void; onDrop: () => void; onClose: () => void }) {
  const [view, setView] = useState<'cols' | 'look'>('cols');
  const [first, setFirst] = useState(m);
  const t = targetOf(m);
  const src = useSources(id, m);
  const sources = withPairs(src.list, m);
  const cols = t.columns.filter((c) => c.name !== 'entity_code');
  const r = review(m, seen);
  const own = companyFilter(m);
  const needs = seen?.needs[t.name];
  // 고르는 동안 줄이 자리를 옮기지 않게, 어디에 둘지는 창을 열 때 정한다
  const pickWeak = (x = r) => new Set([...x.missing, ...x.undated, ...x.weak].map((c) => c.name));
  const [weak, setWeak] = useState(() => pickWeak());
  // 원천의 값은 창을 연 뒤에 도착하기도 한다
  useEffect(() => { if (seen) setWeak((old) => new Set([...old, ...pickWeak()])); }, [seen]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickEmpty = (x: TableMapping, no: Set<string>) => new Set(cols.filter((c) => !no.has(c.name) && !filled(x.columns[c.name])).map((c) => c.name));
  const [empty, setEmpty] = useState(() => pickEmpty(m, weak));
  // 줄을 묶거나 풀면 넣을 열이 한꺼번에 바뀌므로 자리를 다시 정한다
  const change = (next: TableMapping) => {
    if (next.pair !== m.pair) { const no = pickWeak(review(next, seen)); setFirst(next); setWeak(no); setEmpty(pickEmpty(next, no)); }
    onChange(next);
  };
  const set = (name: string, x: ColumnMapping | undefined) => {
    const columns = { ...m.columns };
    if (x) columns[name] = x; else delete columns[name];
    // 번호를 짓는 데 쓰던 열을 바꾸면 번호도 새 열로 짓는다
    const was = m.columns[name]?.from ?? [];
    for (const k of t.key) if (k !== name && columns[k]?.transform === 'made' && columns[k].from!.some((f) => was.includes(f))) { const from = contentOf(t, columns); if (from.length > 1) columns[k] = { ...columns[k], from }; }
    onChange({ ...m, columns });
  };
  const rows = (list: ColumnDef[]) => <ul className="cn-cols">{list.map((c) => <Row key={c.name} t={t} m={m} col={c} x={m.columns[c.name]} first={first.columns[c.name]} sources={sources} seen={seen?.values[t.name]?.[c.name]} needs={needs?.[c.name]} edit={edit} onChange={(x) => set(c.name, x)} />)}</ul>;
  const check = cols.filter((c) => weak.has(c.name));
  const plain = cols.filter((c) => !weak.has(c.name) && !empty.has(c.name));
  const none = cols.filter((c) => empty.has(c.name) && !weak.has(c.name));
  const off = none.filter((c) => !needs?.[c.name]);
  const blind = none.filter((c) => needs?.[c.name]);
  const shared = seen?.shared[t.name];
  const how = [
    m.pair ? '차변 줄과 대변 줄을 전표마다 묶어 읽습니다.' : '',
    m.more?.length ? `${m.more.join(', ')}도 이어서 읽습니다.` : '',
    m.lookups?.length ? `${[...new Set(m.lookups.map((l) => l.source))].join(', ')} 표를 함께 읽습니다.` : '',
    m.filter?.length ? `${m.filter.map((f) => `${f.column} 값이 ${f.values.map(valueText).join(', ')}`).join(', ')}인 행만 읽습니다.` : '',
    m.mode === 'append' ? '지난번 뒤에 생긴 행만 더합니다.' : '수집할 때마다 전부 새로 바꿔 넣습니다.',
  ].filter(Boolean).join(' ');
  return (
    <Dialog side size="lg" open onClose={onClose} title={`${t.label}에 넣을 열`} sub={<>원천 표 <strong>{m.source}</strong>. {how}</>}
      foot={<>{edit && <Btn kind="danger" className="cn-left" onClick={onDrop}>이 표 빼기</Btn>}<Btn kind="primary" onClick={onClose}>{edit ? '다 봤습니다' : '닫기'}</Btn></>}>
      <div className="cn-view"><Segment label="보기" value={view} onPick={setView} options={[{ value: 'cols', label: '열 맞추기' }, { value: 'look', label: '미리 보기' }]} /></div>
      {view === 'look' ? <Preview id={id} m={m} /> : src.error ? <><Notice tone="bad">원천의 열을 읽지 못했습니다. {src.error.message}</Notice>{rows([...check, ...plain])}</> : !src.ready ? <Skeleton lines={8} /> : (
        <>
          {shared && <Notice>{shared.map((n) => `'${n}'`).join(', ')} 연결도 {t.label} 자료를 넣습니다. 서로가 넣은 자료는 건드리지 않습니다. 번호가 겹치면 수집을 멈추니, 그때는 번호 앞에 붙일 글자를 정해 주세요.</Notice>}
          {r.mixed && <Notice tone="warn" action={edit ? <span className="cn-acts">{own?.values.length ? <Btn size="sm" kind="primary" onClick={() => onChange(filterBy(m, own.column, own.values, settle(own, (seen?.companies[t.name] ?? []).filter((v) => !own.values.some((x) => sameCompany(x, v)))).skip))}>고른 값만 읽기</Btn> : null}<Btn size="sm" onClick={() => onChange({ ...filterBy(m, null), whole: true })}>모두 이 법인의 자료입니다</Btn></span> : undefined}>{r.mixed}</Notice>}
          {edit && <HowTo id={id} company={company} currency={seen?.currency ?? 'KRW'} m={m} sources={src.list} mixed={!!r.mixed} found={seen?.companies[t.name] ?? []} left={r.left} unread={seen?.unread[t.name] ?? []} onChange={change} />}
          {check.length > 0 && <section><h3 className="cn-h">{r.missing.length + r.undated.length + r.weak.length ? '먼저 확인할 열' : '확인한 열'}</h3>{rows(check)}</section>}
          {blind.length > 0 && <section><h3 className="cn-h">비어 있는 열 가운데 지표가 쓰는 열</h3>{rows(blind)}</section>}
          {plain.length > 0 && <section>{check.length + blind.length > 0 && <h3 className="cn-h">나머지 열</h3>}{rows(plain)}</section>}
          {off.length > 0 && <Fold title="넣지 않은 열" count={off.length} open={!plain.length && !check.length}>{rows(off)}</Fold>}
        </>
      )}
    </Dialog>
  );
}

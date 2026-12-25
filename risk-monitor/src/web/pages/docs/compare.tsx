// 대사표: 문서에 적힌 값과 원장 값을 나란히 놓고, 다른 글자에만 빨간 줄을 긋는다
import { Fragment } from 'react';
import type { DocCompare, DocDetail, DocField } from '../../../core/api/contract.ts';
import { int, show } from '../../../core/format.ts';
import { usePhone } from '../../lib/store.ts';
import { Fold, Icon, PencilMark, Table, Tag } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';
import { diffParts, isUnsure, reasonOf, sortRows, valueText } from './text.ts';

const Unsure = () => <Tag tone="amber" title="글자가 흐려 잘못 읽었을 수 있습니다">다시 볼 값</Tag>;

const Mark = ({ r }: { r: DocCompare }) => (r.verdict === '문서에 없음' || r.verdict === '원장에 없음' ? <span className="dc-skip" role="img" aria-label="견주지 않음" /> : <PencilMark ok={r.verdict !== '불일치'} />);

/** 번호와 날짜는 한 줄로 둔다. 회사 이름처럼 긴 것과, 날짜 뒤에 시각이 붙은 것은 자리가 좁으면 줄을 바꾼다 */
const short = (v: string): string => (v.length <= 20 && !/[가-힣]{3,}|\d:\d/.test(v) ? 'num-w one' : 'num-w');
/** 억 원이 안 되는 금액과 날짜는 휴대폰에서도 가운데를 끊지 않는다 */
const whole = (v: string): string | undefined => (/^[-\d.,:]{1,10}원?$/.test(v) ? 'nowrap' : undefined);
const words = (v: string) => v.split(' ').map((w, i) => <Fragment key={i}>{i > 0 && ' '}<span className={whole(w)}>{w}</span></Fragment>);
function Value({ r, side }: { r: DocCompare; side: 'doc' | 'erp' }) {
  const v = valueText(r[side], r.format);
  if (r[side] == null || r[side] === '') return <span className="muted">없음</span>;
  if (r.verdict !== '불일치') return <span className={short(v)}>{words(v)}</span>;
  if (side === 'erp') return <strong className={short(v)}>{words(v)}</strong>;
  return <strong className={short(v)}><span className={whole(v)}>{diffParts(v, valueText(r.erp, r.format)).map((p, i) => (p.off ? <mark key={i}>{p.text}</mark> : p.text))}</span></strong>;
}

export function CompareTable({ d }: { d: DocDetail }) {
  const phone = usePhone();
  if (!d.match) return null;
  const field = (key: string) => d.fields.find((f) => f.key === key);
  const extra = (r: DocCompare) => <>{isUnsure(d, r.key) && <Unsure />}{field(r.key)?.edited && <small>사람이 고친 값입니다.</small>}</>;
  const cols: Col<DocCompare>[] = [
    { key: 'item', label: '항목', wrap: true, render: (r) => <span className="dc-item"><Mark r={r} />{r.label}</span> },
    { key: 'doc', label: '문서에 적힌 값', wrap: true, render: (r) => <span className="dc-val"><Value r={r} side="doc" />{extra(r)}{phone && reasonOf(r) && <small>{reasonOf(r)}</small>}</span> },
    { key: 'erp', label: '원장 값', wrap: true, render: (r) => <Value r={r} side="erp" /> },
  ];
  if (!phone && d.match.rows.some(reasonOf)) cols.push({ key: 'why', label: '까닭', wrap: true, render: (r) => <span className="dc-why">{reasonOf(r)}</span> });
  return <div className="dc-cmp"><Table label="문서와 원장을 견준 표" keepTable rows={sortRows(d.match.rows)} rowKey={(r) => r.key} cols={cols} /></div>;
}

/** 견줄 거래가 아직 없을 때는 읽은 값만 보인다 */
export function FieldTable({ d }: { d: DocDetail }) {
  const rows = d.fields.filter((f) => f.value != null || f.key !== 'currency');
  return (
    <div className="dc-cmp"><Table<DocField> label="문서에서 읽은 값" keepTable rows={rows} rowKey={(f) => f.key} cols={[
      { key: 'item', label: '항목', render: (f) => f.label },
      { key: 'doc', label: '문서에서 읽은 값', wrap: true, render: (f) => <span className="dc-val">{f.value == null ? <span className="muted">읽지 못했습니다</span> : <span className="num-w">{show(f.value, f.format)}</span>}{isUnsure(d, f.key) && <Unsure />}{f.edited && <small>사람이 고친 값입니다.</small>}</span> },
    ]} /></div>
  );
}

export function Lines({ d }: { d: DocDetail }) {
  if (!d.lines.length) return null;
  const n = (v: number | null) => (v == null ? '' : show(v, 'num'));
  return (
    <Fold title="문서에 적힌 품목" count={d.lines.length}><div className="dc-cmp"><Table label="문서에 적힌 품목" dense keepTable rows={d.lines.map((l, i) => ({ ...l, i }))} rowKey={(l) => String(l.i)} cols={[
      { key: 'name', label: '품목', wrap: true, render: (l) => l.name }, { key: 'qty', label: '수량', align: 'right', render: (l) => n(l.qty) },
      { key: 'price', label: '단가', align: 'right', render: (l) => n(l.unit_price) }, { key: 'amount', label: '금액', align: 'right', render: (l) => n(l.amount) },
    ]} /></div></Fold>
  );
}

/** 문서와 원장을 함께 보아 알게 된 것. 확인이 필요한 것이 먼저 */
export function Findings({ d }: { d: DocDetail }) {
  if (!d.findings.length) return null;
  const list = [...d.findings].sort((a, b) => b.level - a.level);
  const heavy = list.filter((f) => f.level >= 2).length;
  return (
    <section className="dc-find" aria-label={heavy ? `확인할 점 ${int(heavy)}가지` : '참고할 점'}>
      <ul>{list.map((f, i) => <li key={i} className={f.level >= 2 ? 'hot' : undefined}><Icon name={f.level >= 2 ? 'warn' : 'info'} size={17} label={f.level >= 2 ? '확인 필요' : '참고'} /><span>{f.text}</span></li>)}</ul>
    </section>
  );
}

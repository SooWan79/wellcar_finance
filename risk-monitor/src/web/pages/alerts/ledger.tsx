// 근거가 된 원장 자료. 장부처럼 줄을 그어 보이고 문제가 된 값에 빨간 표시를 한다.
import type { ReactNode } from 'react';
import type { RecordBlock, RecordField } from '../../../core/api/contract.ts';
import { int, show } from '../../../core/format.ts';
import type { ValueFormat } from '../../../core/types.ts';
import { Fold, Kv, Lines, Sheet, Table } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';

interface Group { key: string; table: string; label: string; rows: RecordBlock[] }
const NUM: ValueFormat[] = ['krw', 'num', 'int', 'pct', 'days', 'hours'];
const empty = (f: RecordField | undefined): boolean => !f || f.value == null || f.value === '';
const labelOf = (f: RecordField): string => f.label.replace('(원)', '');
const text = (f: RecordField | undefined): string => (empty(f) ? '없음' : show(f!.value, f!.format));
const value = (f: RecordField | undefined): ReactNode => (f?.flag ? <b className="al-mark">{text(f)}</b> : empty(f) ? <span className="muted">-</span> : text(f));
const hasFlag = (g: Group): boolean => g.rows.some((r) => r.fields.some((f) => f.flag));
/** 합쳐 만든 열쇠(2026-11|KR10|채권)는 사람이 읽을 번호가 아니다 */
const refText = (id: string): string => (id.includes('|') ? '' : id);

function groupsOf(records: RecordBlock[]): Group[] {
  const by = new Map<string, Group>();
  for (const r of records) { const key = `${r.table}|${r.label}`; const g = by.get(key) ?? { key, table: r.table, label: r.label, rows: [] }; g.rows.push(r); by.set(key, g); }
  return [...by.values()];
}

/** 같은 원장의 두세 건은 나란히 놓고 견준다. 서로 다른 값만 짙게 보인다 */
function Compare({ list }: { list: Group[] }) {
  const heads = list.map((g) => g.rows[0]);
  const names = [...new Map(heads.flatMap((h) => h.fields.map((f) => [f.name, labelOf(f)] as const)))].filter(([n]) => heads.some((h) => !empty(h.fields.find((f) => f.name === n))));
  const cell = (h: RecordBlock, n: string) => h.fields.find((f) => f.name === n);
  const rows = names.map(([name, label]) => ({ name, label, same: heads.every((h) => text(cell(h, name)) === text(cell(heads[0], name))) }));
  return (
    <div className="al-compare"><Table label={list.map((g) => g.label).join(', ')} dense keepTable rows={rows} rowKey={(r) => r.name} cols={[
      { key: 'label', label: '항목', render: (r) => <span className="muted">{r.label}</span> },
      ...list.map((g, i): Col<(typeof rows)[number]> => ({ key: g.key, label: <>{g.label} {refText(heads[i].ref_id)}</>, wrap: true, render: (r) => <span className={r.same ? 'muted' : undefined}>{value(cell(heads[i], r.name))}</span> })),
    ]} /></div>
  );
}

function Many({ g }: { g: Group }) {
  const fields = [...new Map(g.rows.flatMap((r) => r.fields).filter((f) => !empty(f) || f.flag).map((f) => [f.name, f] as const)).values()];
  return <div className="al-many"><Table label={g.label} dense keepTable rows={g.rows} rowKey={(r) => r.ref_id} cols={fields.map((c): Col<RecordBlock> => ({ key: c.name, label: labelOf(c), align: NUM.includes(c.format) ? 'right' : undefined, render: (r) => value(r.fields.find((f) => f.name === c.name)) }))} /></div>;
}
const One = ({ r }: { r: RecordBlock }) => <Kv className="al-book" items={r.fields.filter((f) => !empty(f) || f.flag).map((f) => ({ label: labelOf(f), value: text(f), flag: f.flag }))} />;

/** 달마다 하나씩 있는 지표 값은 추이로 보인다 */
function Months({ g, params }: { g: Group; params: { label: string; value: string }[] }) {
  const rows = [...g.rows].reverse();
  const at = (r: RecordBlock, n: string) => r.fields.find((f) => f.name === n);
  const main = rows[0].fields.find((f) => f.name !== 'month' && f.name !== 'level' && NUM.includes(f.format));
  if (!main) return <Many g={g} />;
  const refs = params.flatMap((p) => { const n = Number(/^-?[\d,.]+/.exec(p.value)?.[0].replace(/,/g, '')); return / 단계$/.test(p.label) && Number.isFinite(n) && !/[만억]/.test(p.value) ? [{ label: p.label.replace(/ 단계$/, ''), value: n }] : []; });
  return <Lines title={`${main.label} 월별 추이`} height={210} format={main.format} labels={rows.map((r) => String(at(r, 'month')?.value ?? ''))} series={[{ name: labelOf(main), values: rows.map((r) => { const v = at(r, main.name)?.value; return v == null ? null : Number(v); }) }]} refs={refs} note={(i) => { const l = at(rows[i], 'level')?.value; return l ? `${l} 단계` : null; }} />;
}

export function Ledger({ records, params }: { records: RecordBlock[]; params: { label: string; value: string }[] }) {
  const all = groupsOf(records);
  if (!all.length) return null;
  const single = (g: Group) => g.rows.length === 1;
  const parts: { key: string; title: string; ref: string; count: number; open: boolean; body: ReactNode }[] = [];
  const used = new Set<string>();
  for (const [i, g] of all.entries()) {
    if (used.has(g.key)) continue;
    const twins = single(g) ? all.filter((x) => x.table === g.table && single(x)) : [];
    if (twins.length > 1 && twins.length < 4) {
      twins.forEach((t) => used.add(t.key));
      parts.push({ key: g.key, title: `${twins.map((t) => t.label).join(', ')} 견주기`, ref: '', count: twins.length, open: i === 0 || twins.some(hasFlag), body: <Compare list={twins} /> });
    } else {
      const months = g.rows.length > 2 && g.rows[0].fields[0]?.name === 'month' && all[0] === g;
      parts.push({ key: g.key, title: g.label, ref: single(g) ? refText(g.rows[0].ref_id) : '', count: months ? 0 : g.rows.length, open: i === 0 || hasFlag(g), body: months ? <Months g={g} params={params} /> : single(g) ? <One r={g.rows[0]} /> : <Many g={g} /> });
    }
  }
  const [open, rest] = [parts.filter((p) => p.open), parts.filter((p) => !p.open)];
  return (
    <Sheet className="al-ledger" title="근거가 된 원장 자료" sub={all[0].table === 'kri_values' ? '원장에서 계산한 달마다의 값과 그 바탕이 된 자료입니다.' : 'ERP에서 받은 그대로입니다.'}>
      {open.map((p) => <section key={p.key} className="al-part"><h3>{p.title}{p.ref && <span>{p.ref}</span>}{!p.ref && p.count > 1 && <span>{int(p.count)}건</span>}</h3>{p.body}</section>)}
      {rest.map((p) => <Fold key={p.key} title={p.ref ? `${p.title} ${p.ref}` : p.title} count={p.count > 1 ? p.count : undefined}>{p.body}</Fold>)}
    </Sheet>
  );
}

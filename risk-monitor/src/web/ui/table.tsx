// 표. 휴대폰에서는 줄마다 카드로 바뀐다.
import { useMemo, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { ResultColumn } from '../../core/api/contract.ts';
import { int, show } from '../../core/format.ts';
import type { ResultSet, ValueFormat } from '../../core/types.ts';
import { usePhone } from '../lib/store.ts';
import { Btn, cx } from './basic.tsx';
import { Check } from './form.tsx';
import { Icon } from './icon.tsx';

export interface Col<T> {
  key: string;
  label: ReactNode;
  render: (row: T, i: number) => ReactNode;
  align?: 'right' | 'center';
  width?: number | string;
  /** 넣으면 머리글을 눌러 정렬할 수 있다 */
  sort?: (row: T) => string | number | null;
  /** 휴대폰 카드에서의 자리. title 첫 줄, side 첫 줄 오른쪽, hide 숨김. 비우면 '이름표 값' */
  phone?: 'title' | 'side' | 'hide';
  /** 길면 줄이지 않고 줄을 바꾼다 */
  wrap?: boolean;
}
export interface TableProps<T> {
  cols: Col<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  /** 줄을 누르면 하는 일 */
  onRow?: (row: T) => void;
  /** 고르기 칸을 붙인다 */
  picked?: Set<string>;
  onPick?: (next: Set<string>) => void;
  /** 고르기 칸을 읽어 줄 이름. 그 줄을 알아볼 수 있는 말을 돌려준다 */
  pickLabel?: (row: T) => string;
  empty?: ReactNode;
  /** 표의 내용(읽어 주는 프로그램용) */
  label: string;
  dense?: boolean;
  /** 지금 열려 있는 줄 */
  active?: string | null;
  /** 휴대폰에서도 표로 두고 옆으로 민다 */
  keepTable?: boolean;
  maxHeight?: number | string;
  defaultSort?: TableSort;
  /** 정렬을 바깥에서 들고 있을 때(주소에 두는 경우). onSort와 함께 쓴다 */
  sort?: TableSort | null;
  onSort?: (next: TableSort | null) => void;
}
export interface TableSort { key: string; dir: 1 | -1 }

export function Table<T>({ cols, rows, rowKey, onRow, picked, onPick, pickLabel, empty, label, dense, active, keepTable, maxHeight, defaultSort, sort: given, onSort }: TableProps<T>) {
  const phone = usePhone();
  const [own, setOwn] = useState<TableSort | null>(defaultSort ?? null);
  const sort = onSort ? given ?? null : own;
  const setSort = onSort ?? setOwn;
  const list = useMemo(() => {
    const f = cols.find((c) => c.key === sort?.key)?.sort;
    if (!sort || !f) return rows;
    return [...rows].sort((a, b) => {
      const [x, y] = [f(a), f(b)];
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1; // 빈 값은 늘 아래
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'ko')) * sort.dir;
    });
  }, [rows, cols, sort]);
  if (!rows.length) return <>{empty ?? <p className="none">해당하는 자료가 없습니다.</p>}</>;
  const pickName = (r: T) => `${pickLabel ? pickLabel(r) : rowKey(r)} 고르기`;
  const toggle = (id: string) => { const n = new Set(picked); if (!n.delete(id)) n.add(id); onPick?.(n); };
  const rowProps = (r: T) => (onRow ? { onClick: (e: { target: EventTarget }) => { if (!(e.target as HTMLElement).closest('a,button,input,label')) onRow(r); }, onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' && e.target === e.currentTarget) onRow(r); }, tabIndex: 0 } : {});

  if (phone && !keepTable) {
    const [title, side] = [cols.find((c) => c.phone === 'title') ?? cols[0], cols.find((c) => c.phone === 'side')];
    const rest = cols.filter((c) => c !== title && c !== side && c.phone !== 'hide');
    return (
      <ul className="cards" aria-label={label}>
        {list.map((r, i) => {
          const id = rowKey(r);
          return (
            <li key={id} className={cx(onRow && 'tap', active === id && 'on')} {...rowProps(r)}>
              <div className="card-top">{picked && <Check checked={picked.has(id)} label={pickName(r)} onToggle={() => toggle(id)} />}<div className="card-title">{title.render(r, i)}</div>{side && <div className="card-side">{side.render(r, i)}</div>}</div>
              {rest.length > 0 && <dl>{rest.map((c) => <div key={c.key}><dt>{c.label}</dt><dd>{c.render(r, i)}</dd></div>)}</dl>}
            </li>
          );
        })}
      </ul>
    );
  }
  const all = picked ? list.every((r) => picked.has(rowKey(r))) : false;
  return (
    <div className="table-wrap" style={maxHeight ? { maxHeight } : undefined} tabIndex={maxHeight ? 0 : undefined}>
      <table className={cx('table', dense && 'table-dense')} aria-label={label}>
        <thead><tr>
          {picked && <th className="pick"><Check checked={all} label="보이는 줄 모두 고르기" some={list.some((r) => picked.has(rowKey(r)))} onToggle={(v) => onPick?.(v ? new Set([...picked, ...list.map(rowKey)]) : new Set([...picked].filter((id) => !list.some((r) => rowKey(r) === id))))} /></th>}
          {cols.map((c) => (
            <th key={c.key} style={{ width: c.width }} className={cx(c.align === 'right' && 'r', c.align === 'center' && 'c')} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
              {c.sort ? <button type="button" onClick={() => setSort(sort?.key === c.key ? (sort.dir === -1 ? { key: c.key, dir: 1 } : null) : { key: c.key, dir: -1 })}>{c.label}<Icon name={sort?.key === c.key ? (sort.dir === 1 ? 'up' : 'down') : 'sort'} size={13} /></button> : c.label}
            </th>
          ))}
        </tr></thead>
        <tbody>
          {list.map((r, i) => {
            const id = rowKey(r);
            return (
              <tr key={id} className={cx(onRow && 'tap', active === id && 'on', picked?.has(id) && 'picked')} {...rowProps(r)}>
                {picked && <td className="pick"><Check checked={picked.has(id)} label={pickName(r)} onToggle={() => toggle(id)} /></td>}
                {cols.map((c) => <td key={c.key} className={cx(c.align === 'right' && 'r', c.align === 'center' && 'c', c.wrap && 'wrap')}>{c.render(r, i)}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function Pager({ page, size, total, onPage, unit = '건' }: { page: number; size: number; total: number; onPage: (p: number) => void; unit?: string }) {
  const last = Math.max(1, Math.ceil(total / size));
  if (total <= size && page === 1) return null;
  return (
    <nav className="pager" aria-label="쪽 이동">
      <span>{int(total)}{unit} 가운데 {int((page - 1) * size + 1)}~{int(Math.min(total, page * size))}</span>
      <Btn size="sm" icon="left" aria-label="앞쪽" disabled={page <= 1} onClick={() => onPage(page - 1)} />
      <b>{page} / {last}</b>
      <Btn size="sm" icon="right" aria-label="뒤쪽" disabled={page >= last} onClick={() => onPage(page + 1)} />
    </nav>
  );
}

const NUMERIC: ValueFormat[] = ['krw', 'num', 'int', 'pct', 'days', 'hours'];
/** SQL 결과처럼 열이 정해지지 않은 표 */
export function DataGrid({ result, columns, label, maxHeight = 420, step = 100 }: { result: ResultSet; columns: ResultColumn[]; label: string; maxHeight?: number; step?: number }) {
  const [limit, setLimit] = useState(step);
  const cols = useMemo<Col<{ i: number; r: ResultSet['rows'][number] }>[]>(() => columns.map((c, k) => ({
    key: `${k}`, label: <span title={c.name}>{c.label}</span>,
    align: NUMERIC.includes(c.format) || result.rows.some((r) => typeof r[k] === 'number') ? 'right' : undefined,
    render: ({ r }) => show(r[k], c.format), sort: ({ r }) => r[k],
  })), [columns, result]);
  const rows = useMemo(() => result.rows.slice(0, limit).map((r, i) => ({ i, r })), [result, limit]);
  return (
    <div className="grid">
      <Table cols={cols} rows={rows} rowKey={(x) => String(x.i)} label={label} dense keepTable maxHeight={maxHeight} empty={<p className="none">조건에 맞는 자료가 없습니다.</p>} />
      {result.rows.length > limit && <Btn size="sm" kind="quiet" onClick={() => setLimit((n) => n + step * 5)}>{int(result.rows.length)}행 가운데 {int(limit)}행을 보고 있습니다. 더 보기</Btn>}
      {result.truncated && <p className="hint">결과가 많아 처음 {int(result.rows.length)}행만 가져왔습니다. 조건을 좁히면 모두 볼 수 있습니다.</p>}
    </div>
  );
}

// 표. 휴대폰에서는 줄마다 카드로 바뀐다.
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ResultColumn } from '../../core/api/contract.ts';
import { int, show } from '../../core/format.ts';
import type { ResultSet, ValueFormat } from '../../core/types.ts';
import { href } from '../lib/router.ts';
import { useEdges, usePhone } from '../lib/store.ts';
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
  /** 표가 좁아지는 폭(761~900, 옆 메뉴가 생기는 1081~1160)에서는 뺀다. 상세에서도 볼 수 있는 열에만 붙인다 */
  wide?: boolean;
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
  /** 줄을 알아볼 이름. 줄을 여는 버튼과 고르기 칸이 이 이름으로 읽힌다. 비우면 제목 칸의 글을 쓴다 */
  name?: (row: T) => string;
  empty?: ReactNode;
  /** 표의 내용(읽어 주는 프로그램용) */
  label: string;
  dense?: boolean;
  /** 지금 열려 있는 줄 */
  active?: string | null;
  /** 휴대폰에서도 표로 두고 옆으로 민다 */
  keepTable?: boolean;
  maxHeight?: number | string;
  /** 정렬한 뒤 이만큼만 그린다 */
  limit?: number;
  defaultSort?: TableSort;
  /** 정렬을 바깥에서 들고 있을 때(주소에 두는 경우). onSort와 함께 쓴다 */
  sort?: TableSort | null;
  onSort?: (next: TableSort | null) => void;
}
export interface TableSort { key: string; dir: 1 | -1 }
/** 눌러서 다른 화면으로 간 줄. 돌아오면 그 줄에서 이어 가게 한다 */
let left: { at: string; label: string; id: string } | null = null;

export function Table<T>({ cols, rows, rowKey, onRow, picked, onPick, name, empty, label, dense, active, keepTable, maxHeight, limit, defaultSort, sort: given, onSort }: TableProps<T>) {
  const phone = usePhone();
  const [own, setOwn] = useState<TableSort | null>(defaultSort ?? null);
  const sort = onSort ? given ?? null : own;
  const setSort = onSort ?? setOwn;
  const list = useMemo(() => {
    const f = cols.find((c) => c.key === sort?.key)?.sort;
    if (!sort || !f) return rows.slice(0, limit);
    return [...rows].sort((a, b) => {
      const [x, y] = [f(a), f(b)];
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1; // 빈 값은 늘 아래
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'ko')) * sort.dir;
    }).slice(0, limit);
  }, [rows, cols, sort, limit]);
  const box = useRef<HTMLDivElement & HTMLUListElement>(null);
  useEdges(box, phone);
  useLayoutEffect(() => {
    if (!left || left.at !== location.hash || left.label !== label) return;
    const row = list.findIndex((r) => rowKey(r) === left!.id);
    left = null;
    // 사람이 이미 다른 곳을 누르고 있으면 초점을 빼앗지 않는다
    const now = document.activeElement;
    if (row >= 0 && (!now || now === document.body || now.id === 'main')) box.current?.querySelectorAll<HTMLElement>('.row-open')[row]?.focus({ preventScroll: true });
  }, []);
  const ids = useId();
  if (!rows.length) return <>{empty ?? <p className="none">해당하는 자료가 없습니다.</p>}</>;
  const pickName = (r: T) => `${name ? name(r) : rowKey(r)} 고르기`;
  const toggle = (id: string) => { const n = new Set(picked); if (!n.delete(id)) n.add(id); onPick?.(n); };
  // 줄 어디를 눌러도 열리지만, 자판과 화면 낭독기로는 첫 칸의 버튼 하나로 연다
  const rowProps = (r: T) => (onRow ? { onClick: (e: { target: EventTarget }) => {
    if ((e.target as HTMLElement).closest('a,button:not(.row-open),input,label,.pick')) return;
    left = { at: location.hash, label, id: rowKey(r) };
    onRow(r);
  } } : {});
  const head = cols.find((c) => c.phone === 'title') ?? cols[0];
  // 칸 안에 다른 버튼이 있을 수 있어 감싸지 않고 칸 위에 겹쳐 둔다
  const opener = (r: T, i: number) => onRow && <button type="button" className="row-open" {...(name ? { 'aria-label': name(r) } : { 'aria-labelledby': `${ids}${i}` })} />;

  if (phone && !keepTable) {
    const side = cols.find((c) => c.phone === 'side');
    const rest = cols.filter((c) => c !== head && c !== side && c.phone !== 'hide');
    return (
      <ul className="cards" aria-label={label} ref={box}>
        {list.map((r, i) => {
          const id = rowKey(r);
          return (
            <li key={id} className={cx(onRow && 'tap', active === id && 'on')} {...rowProps(r)}>
              <div className="card-top">{picked && <Check checked={picked.has(id)} label={pickName(r)} onToggle={() => toggle(id)} />}<div className="card-title" id={`${ids}${i}`}>{opener(r, i)}{head.render(r, i)}</div>{side && <div className="card-side">{side.render(r, i)}</div>}</div>
              {rest.length > 0 && <dl>{rest.map((c) => <div key={c.key}><dt>{c.label}</dt><dd>{c.render(r, i)}</dd></div>)}</dl>}
            </li>
          );
        })}
      </ul>
    );
  }
  const all = picked ? list.every((r) => picked.has(rowKey(r))) : false;
  return (
    <div className="table-wrap" ref={box} style={maxHeight ? { maxHeight } : undefined} tabIndex={maxHeight ? 0 : undefined}>
      <table className={cx('table', dense && 'table-dense')} aria-label={label}>
        <thead><tr>
          {picked && <th className="pick"><Check checked={all} label="보이는 줄 모두 고르기" some={list.some((r) => picked.has(rowKey(r)))} onToggle={(v) => onPick?.(v ? new Set([...picked, ...list.map(rowKey)]) : new Set([...picked].filter((id) => !list.some((r) => rowKey(r) === id))))} /></th>}
          {cols.map((c) => (
            <th key={c.key} style={{ width: c.width }} className={cx(c.align === 'right' && 'r', c.align === 'center' && 'c', c.wide && 'wide')} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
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
                {cols.map((c) => <td key={c.key} id={c === head ? `${ids}${i}` : undefined} className={cx(c.align === 'right' && 'r', c.align === 'center' && 'c', c.wrap && 'wrap', c.wide && 'wide')}>{c === head && opener(r, i)}{c.render(r, i)}</td>)}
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

/** 알림 번호인지. 품목 코드도 'A-1001'처럼 생길 수 있어 열 이름까지 본다 */
const isAlert = (c: ResultColumn, v: unknown): v is string => typeof v === 'string' && /^A-\d+$/.test(v) && /알림 ?번호|alert_id/.test(`${c.name} ${c.label}`);
const NUMERIC: ValueFormat[] = ['krw', 'num', 'int', 'pct', 'days', 'hours'];
/** SQL 결과처럼 열이 정해지지 않은 표 */
export function DataGrid({ result, columns, label, maxHeight = 420, step = 100 }: { result: ResultSet; columns: ResultColumn[]; label: string; maxHeight?: number; step?: number }) {
  const [limit, setLimit] = useState(step);
  const [sort, setSort] = useState<TableSort | null>(null);
  const cols = useMemo<Col<{ i: number; r: ResultSet['rows'][number] }>[]>(() => columns.map((c, k) => ({
    key: `${k}`, label: <span title={c.name}>{c.label}</span>,
    align: NUMERIC.includes(c.format) || result.rows.some((r) => typeof r[k] === 'number') ? 'right' : undefined,
    render: ({ r }) => { const v = r[k]; return isAlert(c, v) ? <a href={href('alert', {}, v)}>{v}</a> : show(v, c.format); }, sort: ({ r }) => r[k],
  })), [columns, result]);
  const rows = useMemo(() => result.rows.map((r, i) => ({ i, r })), [result]);
  return (
    <div className="grid">
      <Table cols={cols} rows={rows} rowKey={(x) => String(x.i)} label={label} dense keepTable limit={limit} sort={sort} onSort={setSort} maxHeight={maxHeight} empty={<p className="none">조건에 맞는 자료가 없습니다.</p>} />
      {result.rows.length > limit && <Btn size="sm" kind="quiet" onClick={() => setLimit((n) => n + step * 5)}>{int(result.rows.length)}행 가운데 {int(limit)}행을 보고 있습니다. 더 보기</Btn>}
      {result.truncated && <p className="hint">결과가 많아 처음 {int(result.rows.length)}행만 가져왔습니다. {sort ? '지금 순서는 가져온 행 안에서 매긴 것이라, 전체에서 가장 크거나 작은 값이 빠져 있을 수 있습니다. ' : ''}조건을 좁히면 모두 볼 수 있습니다.</p>}
    </div>
  );
}

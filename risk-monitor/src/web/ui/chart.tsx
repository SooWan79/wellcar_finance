// 차트. 흑연(회색)이 보통 값, 빨강이 예외, 여러 계열은 정해진 순서의 색.
// 모든 차트에 풍선 도움말과 '표로 보기'가 있다. 세로축은 하나만 쓴다.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode, RefObject } from 'react';
import type { ResultColumn } from '../../core/api/contract.ts';
import { dec, int, pct, show, unitOf, won, wonShort } from '../../core/format.ts';
import { LEVEL_LABEL, SCORE_FROM } from '../../core/types.ts';
import type { ChartSpec, Level, ResultSet, ValueFormat } from '../../core/types.ts';
import { LIB_PROCESSES } from '../../core/library/axes.ts';
import { Btn, cx } from './basic.tsx';
import { Icon } from './icon.tsx';
import { DataGrid } from './table.tsx';

export const SERIES = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)', 'var(--c8)'];
export const PENCIL = 'var(--pencil)';
export const LEVEL_COLOR: Record<Level, string> = { 0: 'var(--l0)', 1: 'var(--l1)', 2: 'var(--l2)', 3: 'var(--l3)' };

export interface Series { name: string; values: (number | null)[]; color?: string }
/** 기준선. 이름과 숫자를 함께 적는다 */
export interface RefLine { label: string; value: number }

const axisText = (v: number, f?: ValueFormat): string => (f === 'krw' ? wonShort(v) : f === 'pct' ? pct(v) : Math.abs(v) >= 1_0000 ? wonShort(v) : dec(v, 2));
/** 풍선과 표에 쓰는 정확한 값 */
export const fullText = (v: number | null | undefined, f?: ValueFormat): string => (v == null ? '-' : f === 'krw' ? won(v) : f === 'days' ? `${dec(v)}일` : f ? show(v, f) : dec(v, 2));

/** 지표 값처럼 단위가 따로 있는 수. 형식에 단위가 들어 있으면 붙이지 않는다 */
export const unitText = (v: number | null | undefined, f: ValueFormat | undefined, unit?: string): string => (v == null ? '-' : fullText(v, f) + (f && ['krw', 'pct', 'days', 'hours'].includes(f) ? '' : unit ?? ''));

/** '2026-11' → '11월'(첫 칸과 1월에는 연도도), '2026-12-22' → '12/22' */
export function tickText(s: string, i: number): string {
  if (/^\d{4}-\d{2}$/.test(s)) return i === 0 || s.endsWith('-01') ? `${s.slice(2, 4)}년 ${+s.slice(5)}월` : `${+s.slice(5)}월`;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
  return s;
}
/** 이어지는 때인지. 때는 이름을 몇 개 걸러도 읽히지만, 법인이나 업무는 하나라도 빠지면 무엇인지 알 수 없다 */
const isTime = (labels: string[]): boolean => labels.every((s) => /^\d{4}-\d{2}(-\d{2})?/.test(s) || /^\d{1,2}(~\d{1,2})?시$/.test(s));
const headText = (s: string): string => (/^\d{4}-\d{2}$/.test(s) ? `${s.slice(0, 4)}년 ${+s.slice(5)}월` : /^\d{4}-\d{2}-\d{2}/.test(s) ? `${s.slice(0, 4)}년 ${+s.slice(5, 7)}월 ${+s.slice(8, 10)}일` : s);

export function niceTicks(min: number, max: number, n = 4): number[] {
  if (!(max > min)) max = min + 1;
  const raw = (max - min) / n;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * p >= raw) ?? 10) * p;
  const out: number[] = [];
  for (let v = Math.floor(min / step) * step; v <= max + step * 0.999; v += step) { out.push(Math.abs(v) < step / 1e6 ? 0 : +v.toPrecision(12)); if (v >= max) break; }
  return out;
}
export function useWidth(ref: RefObject<HTMLElement | null>, first = 640): number {
  const [w, setW] = useState(first);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => { const x = Math.round(el.clientWidth); if (x > 0) setW(x); };
    read();
    const o = new ResizeObserver(read);
    o.observe(el);
    return () => o.disconnect();
  }, [ref]);
  return w;
}
/** 마우스는 벗어나면 값을 지우고, 손가락은 떼도 남긴다 */
const onLeave = (close: () => void) => (e: PointerEvent): void => { if (e.pointerType === 'mouse') close(); };
/** 눌러서 남겨 둔 값은 차트 밖을 누르거나 화면을 넘기면 지운다 */
function useAway(box: RefObject<HTMLElement | null>, on: boolean, close: () => void): void {
  useEffect(() => {
    if (!on) return;
    const out = (e: globalThis.PointerEvent) => { if (!box.current?.contains(e.target as Node)) close(); };
    const touch = matchMedia('(hover: none)').matches;
    document.addEventListener('pointerdown', out);
    if (touch) window.addEventListener('scroll', close, { capture: true, passive: true });
    return () => { document.removeEventListener('pointerdown', out); window.removeEventListener('scroll', close, { capture: true }); };
  }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
}
/** 자판으로 값을 하나씩 본다. 화살표로 앞뒤를 옮기고 Enter로 고른다 */
const byArrow = (n: number, at: number | null, go: (i: number | null) => void, pick?: (i: number) => void) => (e: KeyboardEvent): void => {
  const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
  if (d) { e.preventDefault(); go(Math.min(n - 1, Math.max(0, at == null ? (d === 1 ? 0 : n - 1) : at + d))); }
  if (e.key === 'Enter' && at != null) pick?.(at);
  if (e.key === 'Escape') go(null);
};
// 글자 폭 어림: 한글은 한 글자가 크기만큼, 숫자와 영문은 절반 남짓
export const textW = (s: string, size = 12): number => [...s].reduce((a, c) => a + (c.charCodeAt(0) > 0x2e80 ? size : size * 0.58), 0);

/** 자료보다 훨씬 높은 기준선까지 담으면 자료가 바닥에 눌린다. 그런 기준선은 풍선과 표에만 적는다 */
export const refInView = (value: number, top: number): boolean => top <= 0 || value <= top * 2.2;

interface PlotProps {
  /** 무엇을 그린 차트인지 한 문장(읽어 주는 프로그램과 표의 이름) */
  title: string;
  labels: string[];
  series: Series[];
  format?: ValueFormat;
  height?: number;
  refs?: RefLine[];
  /** 누르면 그 칸의 번호를 준다 */
  onPick?: (i: number) => void;
  /** 풍선에 덧붙일 한 줄 */
  note?: (i: number) => string | null;
  /** 아직 끝나지 않은 마지막 칸(이번 달)을 흐리게 */
  partial?: boolean;
}
interface Geo { x: (i: number) => number; band: number; y: (v: number) => number; y0: number; hover: number | null; colors: string[] }

function Plot({ title, labels, series, format, height = 220, refs = [], onPick, note, line, stacked, draw }: PlotProps & { line?: boolean; stacked?: boolean; draw: (g: Geo) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const w = useWidth(box);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const tipId = useId();
  useAway(box, hover != null, () => setHover(null));
  const colors = series.map((s, i) => s.color ?? (series.length === 1 ? PENCIL : SERIES[i % SERIES.length]));

  const sums = stacked ? labels.map((_, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0)) : series.flatMap((s) => s.values.filter((v): v is number => v != null));
  const top = Math.max(0, ...sums);
  const shownRefs = refs.filter((r) => refInView(r.value, top));
  const ticks = niceTicks(Math.min(0, ...sums), Math.max(top, ...shownRefs.map((r) => r.value)) || 1, height < 170 ? 3 : 4);
  const [lo, hi] = [ticks[0], ticks[ticks.length - 1]];
  const left = Math.min(72, Math.max(24, ...ticks.map((t) => textW(axisText(t, format)) + 10)));
  // 기준선 이름은 마지막 값과 겹치지 않게 오른쪽 바깥에 적는다. 폭이 좁으면 선 위에 적는다
  const refText = (r: RefLine): string => `${r.label} ${axisText(r.value, format)}`;
  const refW = shownRefs.length ? Math.max(...shownRefs.map((r) => textW(refText(r)))) + 10 : 0;
  const outside = refW > 0 && refW <= w * 0.2;
  const [mt, mb, mr] = [16, 24, outside ? refW : 10];
  const [iw, ih] = [Math.max(40, w - left - mr), height - mt - mb];
  const band = iw / Math.max(1, labels.length);
  const x = (i: number) => left + band * (i + 0.5);
  const y = (v: number) => mt + ih * (1 - (v - lo) / (hi - lo));
  const texts = labels.map(tickText);
  const every = Math.max(1, Math.ceil((Math.max(...texts.map((t) => textW(t)), 10) + 10) / band));
  // 마지막 칸에서 거꾸로 세어 가장 최근 이름이 늘 보이게 한다
  const showTick = (i: number) => (labels.length - 1 - i) % every === 0;

  const pick = (e: PointerEvent<SVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.floor((e.clientX - r.left) / band); setHover(i >= 0 && i < labels.length ? i : null); };
  const g: Geo = { x, band, y, y0: y(Math.max(lo, 0)), hover, colors };
  let lastLabel = -99;
  return (
    <div className="chart" ref={box}>
      <div className="chart-bar">
        {series.length > 1 && <ul className="legend">{series.map((s, i) => <li key={s.name}><i className={line ? 'key-line' : 'key-box'} style={{ background: colors[i] }} />{s.name}</li>)}</ul>}
        <button type="button" className="chart-table" aria-pressed={table} onClick={() => setTable((v) => !v)}><Icon name={table ? 'chart' : 'table'} size={15} />{table ? '차트로 보기' : '표로 보기'}</button>
      </div>
      {table ? (
        <div className="table-wrap" style={{ maxHeight: height + 40 }} tabIndex={0}>
          <table className="table table-dense" aria-label={title}>
            <thead><tr><th>구분</th>{series.map((s) => <th key={s.name} className="r">{s.name}</th>)}</tr></thead>
            <tbody>{labels.map((l, i) => <tr key={i}><td>{headText(l)}</td>{series.map((s) => <td key={s.name} className="r">{fullText(s.values[i], format)}</td>)}</tr>)}{refs.map((r) => <tr key={r.label} className="ref"><td>기준: {r.label}</td>{series.map((s, k) => <td key={s.name} className="r">{k === 0 ? fullText(r.value, format) : ''}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="chart-plot" style={{ height }}>
          <svg width={w} height={height} role="img" aria-label={`${title}. 화살표 키로 값을 하나씩 볼 수 있습니다.`} aria-describedby={tipId} tabIndex={0} onKeyDown={byArrow(labels.length, hover, setHover, onPick)} onBlur={() => setHover(null)}>
            {ticks.map((t) => <g key={t}><line x1={left} x2={w - mr} y1={y(t)} y2={y(t)} className={t === 0 ? 'axis' : 'gridline'} /><text x={left - 7} y={y(t) + 4} textAnchor="end">{axisText(t, format)}</text></g>)}
            {labels.map((l, i) => showTick(i) && <text key={i} x={x(i)} y={height - 6} textAnchor={i === labels.length - 1 && band < 30 ? 'end' : 'middle'} dx={i === labels.length - 1 && band < 30 ? band / 2 : 0}>{texts[i]}</text>)}
            {!line && draw(g)}
            {[...shownRefs].sort((a, b) => b.value - a.value).map((r) => {
              const at = y(r.value);
              if (outside) {
                // 선이 가까우면 이름이 겹치지 않을 만큼 내려 적는다
                const ty = Math.max(at + 4, lastLabel + 14);
                lastLabel = ty;
                return <g key={r.label} className="refline"><line x1={left} x2={w - mr} y1={at} y2={at} /><text x={w - mr + 7} y={ty}>{refText(r)}</text></g>;
              }
              const below = at - lastLabel < 15;
              lastLabel = at;
              return <g key={r.label} className="refline"><line x1={left} x2={w - mr} y1={at} y2={at} /><text x={w - mr} y={below ? at + 13 : at - 5} textAnchor="end">{refText(r)}</text></g>;
            })}
            {line && draw(g)}
            {hover != null && line && <line className="cross" x1={x(hover)} x2={x(hover)} y1={mt} y2={mt + ih} />}
            <rect x={left} y={mt} width={iw} height={ih + mb} fill="transparent" style={{ cursor: onPick ? 'pointer' : undefined }} onPointerMove={pick} onPointerDown={pick} onPointerLeave={onLeave(() => setHover(null))} onClick={() => { if (hover != null) onPick?.(hover); }} />
          </svg>
          <div id={tipId} aria-live="polite">
            {hover != null && (
              <Tip x={x(hover)} width={w} title={headText(labels[hover])}>
                {series.map((s, i) => <p key={s.name}><i style={{ background: colors[i] }} /><b>{fullText(s.values[hover], format)}</b>{series.length > 1 && s.name}</p>)}
                {stacked && series.length > 1 && <p><i /><b>{fullText(sums[hover], format)}</b>합계</p>}
                {refs.filter((r) => !shownRefs.includes(r)).map((r) => <p key={r.label}><i /><b>{fullText(r.value, format)}</b>{r.label} 기준</p>)}
                {note?.(hover) && <small>{note(hover)}</small>}
              </Tip>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
function Tip({ x, width, title, children, y = 0 }: { x: number; width: number; title: string; children: ReactNode; y?: number }) {
  return <div className="tip" style={{ top: y, ...(x > width / 2 ? { right: width - x + 12 } : { left: x + 12 }) }}><strong>{title}</strong>{children}</div>;
}
/** 위쪽 모서리만 둥근 막대 */
const barPath = (x: number, y: number, w: number, h: number, r: number): string => { const k = Math.min(r, w / 2, h); return `M${x} ${y + h}V${y + k}q0 ${-k} ${k} ${-k}h${w - 2 * k}q${k} 0 ${k} ${k}V${y + h}z`; };

export function Columns({ stacked, ...p }: PlotProps & { stacked?: boolean }) {
  return (
    <Plot {...p} stacked={stacked} draw={({ x, band, y, y0, hover, colors }) => p.labels.map((l, i) => {
      const n = stacked ? 1 : p.series.length;
      const bw = Math.max(2, Math.min(24, (band - 6) / n - (n > 1 ? 2 : 0)));
      const start = x(i) - (bw * n + 2 * (n - 1)) / 2;
      const last = p.partial && i === p.labels.length - 1;
      let acc = 0;
      const tops = p.series.map((s, k) => ((s.values[i] ?? 0) > 0 ? k : -1));
      const cap = Math.max(...tops);
      return (
        <g key={`${l}${i}`} opacity={hover == null || hover === i ? 1 : 0.55}>
          {p.series.map((s, k) => {
            const v = s.values[i];
            if (!v) return null;
            if (!stacked) { const h = Math.abs(y(v) - y0); return <path key={s.name} d={v >= 0 ? barPath(start + k * (bw + 2), y(v), bw, h, 4) : `M${start + k * (bw + 2)} ${y0}h${bw}v${h}h${-bw}z`} fill={colors[k]} fillOpacity={last ? 0.5 : 1} />; }
            const [a, b] = [y(acc), y(acc + v)];
            const gap = acc > 0 ? 2 : 0; // 쌓은 조각 사이를 바탕색으로 뗀다
            acc += v;
            const h = Math.max(1, a - b - gap);
            return k === cap ? <path key={s.name} d={barPath(start, b, bw, h, 4)} fill={colors[k]} fillOpacity={last ? 0.5 : 1} /> : <rect key={s.name} x={start} y={b} width={bw} height={h} fill={colors[k]} fillOpacity={last ? 0.5 : 1} />;
          })}
        </g>
      );
    })} />
  );
}

export function Lines({ area, ...p }: PlotProps & { area?: boolean }) {
  return (
    <Plot {...p} line draw={({ x, y, y0, hover, colors }) => p.series.map((s, k) => {
      const segs: { i: number; v: number }[][] = [[]];
      s.values.forEach((v, i) => { if (v == null) segs.push([]); else segs[segs.length - 1].push({ i, v }); });
      const all = segs.flat();
      const end = all[all.length - 1];
      const d = (pts: { i: number; v: number }[]) => pts.map((q, n) => `${n ? 'L' : 'M'}${x(q.i).toFixed(1)} ${y(q.v).toFixed(1)}`).join('');
      return (
        <g key={s.name}>
          {area && p.series.length === 1 && segs.filter((q) => q.length > 1).map((q, n) => <path key={n} d={`${d(q)}L${x(q[q.length - 1].i)} ${y0}L${x(q[0].i)} ${y0}z`} fill={colors[k]} opacity={0.1} />)}
          {segs.filter((q) => q.length).map((q, n) => (q.length === 1 ? <circle key={n} cx={x(q[0].i)} cy={y(q[0].v)} r={3} fill={colors[k]} /> : <path key={n} d={d(q)} fill="none" stroke={colors[k]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />))}
          {end && hover == null && <circle className="dot" cx={x(end.i)} cy={y(end.v)} r={4.5} fill={colors[k]} />}
          {hover != null && s.values[hover] != null && <circle className="dot" cx={x(hover)} cy={y(s.values[hover]!)} r={5} fill={colors[k]} />}
        </g>
      );
    })} />
  );
}

/** 마우스를 올리면 나오는 줄 설명(title)을 손가락으로 눌러도 보게 한다 */
function useRowTip() {
  const box = useRef<HTMLUListElement>(null);
  const [at, setAt] = useState<string | number | null>(null);
  useAway(box, at != null, () => setAt(null));
  return {
    box,
    on: (key: string | number, text?: string) => (text ? { onClick: () => setAt(at === key ? null : key) } : {}),
    show: (key: string | number, text?: string) => at === key && text && <span className="tip hb-tip" role="status">{text}</span>,
  };
}
export interface HBarRow { key: string; label: ReactNode; value: number; /** 이 가운데 예외인 몫(빨간 막대) */ flagged?: number; /** 견줄 값(동료 평균 등). 막대 위에 세로 눈금으로 긋는다. 무엇인지는 화면이 글로 적는다 */ mark?: number; sub?: ReactNode; onClick?: () => void; /** 지금 고른 줄 */ on?: boolean; title?: string }
/** 가로 막대 순위. 값은 막대 끝에 적는다 */
export function HBars({ rows, format, label, color = PENCIL, max }: { rows: HBarRow[]; format?: ValueFormat; label: string; color?: string; max?: number }) {
  const top = max ?? Math.max(1e-9, ...rows.map((r) => Math.max(Math.abs(r.value), r.mark ?? 0)));
  const tip = useRowTip();
  return (
    <ul className="hbars" aria-label={label} ref={tip.box}>
      {rows.map((r) => {
        const bad = Math.min(r.flagged ?? 0, r.value);
        const inner = (
          <>
            <span className="hb-label">{r.label}{r.sub && <small>{r.sub}</small>}</span>
            <span className="hb-track"><span className="hb-fill" style={{ width: `${Math.max(0.5, (Math.abs(r.value) / top) * 100)}%` }}>{bad > 0 && <i style={{ flexGrow: bad, background: 'var(--l3)' }} />}{r.value - bad > 0 && <i style={{ flexGrow: r.value - bad, background: color }} />}</span>{r.mark != null && r.mark > 0 && <s style={{ left: `${Math.min(100, (r.mark / top) * 100)}%` }} />}</span>
            <span className="hb-value">{fullText(r.value, format)}</span>
          </>
        );
        return <li key={r.key} title={r.title}>{r.onClick ? <button type="button" aria-pressed={r.on} onClick={r.onClick}>{inner}</button> : <div {...tip.on(r.key, r.title)}>{inner}</div>}{tip.show(r.key, r.title)}</li>;
      })}
    </ul>
  );
}

/** 눕힌 막대. 이름을 하나도 빼지 않고, 계열이 여럿이면 이름마다 막대를 겹쳐 놓는다 */
function SideBars({ title, labels, series, format, refs = [], stacked }: PlotProps & { stacked?: boolean }) {
  const [all, setAll] = useState(false);
  const tip = useRowTip();
  const parts = (i: number) => (stacked ? series.filter((s) => s.values[i]).map((s) => `${s.name} ${fullText(s.values[i], format)}`).join(', ') : undefined);
  const colors = series.map((s, i) => s.color ?? (series.length === 1 ? PENCIL : SERIES[i % SERIES.length]));
  const sum = (i: number) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0);
  const ends = [0, ...(stacked ? labels.map((_, i) => sum(i)) : series.flatMap((s) => s.values.map((v) => v ?? 0)))];
  const [lo, top] = [Math.min(...ends), Math.max(...ends)];
  const near = refs.filter((r) => refInView(r.value, top));
  const hi = Math.max(top, ...near.map((r) => r.value));
  const at = (v: number) => `${((v - lo) / (hi - lo || 1)) * 100}%`;
  const wide = (v: number) => `${Math.max(0.5, (Math.abs(v) / (hi - lo || 1)) * 100)}%`;
  const shown = all ? labels.length : Math.min(labels.length, 20);
  return (
    <div className="chart">
      {series.length > 1 && <div className="chart-bar"><ul className="legend">{series.map((s, i) => <li key={s.name}><i className="key-box" style={{ background: colors[i] }} />{s.name}</li>)}</ul></div>}
      <ul className="hbars hbars-side" aria-label={title} ref={tip.box}>
        {labels.slice(0, shown).map((l, i) => (
          <li key={i} title={parts(i)}><div {...tip.on(i, parts(i))}>
            <span className="hb-label">{headText(l)}</span>
            <span className="hb-lines">{stacked
              ? <span className="hb-track"><span className="hb-fill" style={{ width: wide(sum(i)) }}>{series.map((s, k) => (s.values[i] ? <i key={s.name} style={{ flexGrow: s.values[i]!, background: colors[k] }} /> : null))}</span></span>
              : series.map((s, k) => <span key={s.name} className="hb-track">{s.values[i] != null && <i style={{ left: at(Math.min(0, s.values[i]!)), width: wide(s.values[i]!), background: colors[k] }} />}{near.map((r) => <s key={r.label} style={{ left: at(r.value) }} />)}</span>)}</span>
            <span className="hb-lines">{stacked ? <span className="hb-value">{fullText(sum(i), format)}</span> : series.map((s) => <span key={s.name} className="hb-value">{series.length > 1 && <span className="sr">{s.name} </span>}{fullText(s.values[i], format)}</span>)}</span>
          </div>{tip.show(i, parts(i))}</li>
        ))}
      </ul>
      {refs.length > 0 && <p className="hint">{refs.map((r) => `${r.label} 기준은 ${fullText(r.value, format)}`).join(', ')}입니다.{near.length > 0 && ' 막대 위의 세로 눈금이 그 자리입니다.'}</p>}
      {shown < labels.length && <Btn size="sm" kind="quiet" onClick={() => setAll(true)}>나머지 {int(labels.length - shown)}개도 보기</Btn>}
    </div>
  );
}
/** 이름이 모두 들어갈 때만 세운 막대로, 하나라도 빠질 것 같으면 눕힌 막대로 그린다 */
function Bars(p: PlotProps & { stacked?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const w = useWidth(box);
  const room = (w - 72) / Math.max(1, p.labels.length);
  const side = !isTime(p.labels) && (p.labels.length > 8 || p.labels.some((l) => textW(l) + 10 > room));
  return <div ref={box}>{side ? <SideBars {...p} /> : <Columns {...p} />}</div>;
}

/** 표 안의 작은 추이. 끝점 색이 지금 단계다 */
export function Spark({ values, level = 0, limit, width = 92, height = 26, label }: { values: (number | null)[]; level?: Level; limit?: number | null; width?: number; height?: number; label?: string }) {
  const nums = values.filter((v): v is number => v != null);
  if (nums.length < 2) return <span className="spark-none">자료 부족</span>;
  const hi = Math.max(...nums, limit != null && limit <= Math.max(...nums) * 2 ? limit : 0) || 1;
  const lo = Math.min(0, ...nums);
  const x = (i: number) => 3 + (i * (width - 9)) / Math.max(1, values.length - 1);
  const y = (v: number) => height - 4 - ((v - lo) / (hi - lo || 1)) * (height - 8);
  let pen = false;
  const d = values.map((v, i) => { if (v == null) { pen = false; return ''; } const c = pen ? 'L' : 'M'; pen = true; return `${c}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; }).join('');
  const li = values.reduce<number>((a, v, i) => (v != null ? i : a), 0);
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label ?? `추이, 최근 값 ${dec(nums[nums.length - 1], 1)}`}>
      {limit != null && limit <= hi && limit >= lo && <line x1={0} x2={width} y1={y(limit)} y2={y(limit)} className="spark-limit" />}
      <path d={d} fill="none" stroke="var(--pencil)" strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
      <circle className="dot" cx={x(li)} cy={y(values[li]!)} r={3.6} fill={level ? LEVEL_COLOR[level] : 'var(--pencil)'} />
    </svg>
  );
}

// 자료 사전은 카드 업무를 조금 다르게 부른다
const SHORT = new Map([...LIB_PROCESSES.map((p) => [p.name, p.short] as const), ['법인카드', '카드']]);
/** 업무 이름이면 상황판과 같은 차례로 놓는다. 보고서는 '안전과 환경'을 '안전'으로 줄여 부르기도 한다 */
const byProcess = (names: string[]): string[] => {
  const at = (s: string) => LIB_PROCESSES.findIndex((p) => p.name.startsWith(s));
  return names.every((s) => at(s) >= 0) ? [...names].sort((a, b) => at(a) - at(b)) : names;
};
/** 글자를 키운 사람에게는 칸도 그만큼 넓고 높게 잡는다 */
const zoom = (): number => parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
const LEVELS: Level[] = [0, 1, 2, 3];
/**
 * 칸 색으로 크기를 보이는 표(요일×시간 등). 탭으로 한 번 들어와 화살표로 칸을 옮긴다.
 * 위험도 점수는 상황판과 같은 단계의 색으로, 그 밖의 값은 한 가지 색의 짙기로 칠한다. 값은 칸 안에 적고, 적을 자리가 없으면 짙기마다 얼마인지 아래에 적는다.
 */
export function HeatGrid({ rows, cols, values, format, label, onPick, mark, cell = 26, unit, score, picked }: { rows: string[]; cols: string[]; values: (number | null)[][]; format?: ValueFormat; label: string; onPick?: (r: number, c: number) => void; /** 예외가 있는 칸에 빨간 점을 찍는다 */ mark?: (r: number, c: number) => number; cell?: number; /** 값 뒤에 붙일 단위 */ unit?: string; /** 0점에서 100점 사이의 위험도 점수인지 */ score?: boolean; /** 지금 고른 칸인지 */ picked?: (r: number, c: number) => boolean }) {
  const flat = values.flat().filter((v): v is number => v != null && v > 0).sort((a, b) => a - b);
  // 큰 값 하나가 나머지를 모두 옅게 만들지 않도록 순위로 단계를 나눈다
  const cuts = [0.2, 0.4, 0.6, 0.8].map((q) => flat[Math.floor(q * (flat.length - 1))] ?? 0);
  const step = (v: number | null) => (!v || v <= 0 ? 0 : 1 + cuts.filter((c) => v > c).length);
  const levelOf = (v: number): Level => LEVELS.findLast((l) => v >= SCORE_FROM[l]) ?? 0;
  const tone = (v: number | null): string => (!score ? `q${step(v)}` : v == null ? 'hg-none' : `lv-${levelOf(v)}`);
  const say = (v: number | null | undefined): string => (v == null ? (score ? '열린 알림 없음' : '값 없음') : score ? `${int(v)}점 ${LEVEL_LABEL[levelOf(v)]}` : unitText(v, format, unit));
  const [tip, setTip] = useState<{ r: number; c: number; x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const w = useWidth(box);
  const k = zoom();
  const long = rows.some((r) => textW(r, 12.5 * k) > 50 * k);
  const room = Math.max(1, (w - (long ? 116 : 60) * k) / cols.length);
  const need = Math.max(...cols.map((c) => textW(c, 12 * k))) + 4;
  const time = isTime(cols);
  const every = time ? Math.ceil(need / room) : 1;
  // 업무 이름은 정해 둔 짧은 이름으로 줄이고, 그 밖의 긴 이름은 줄을 바꿔 다 적는다
  const head = (c: string, i: number): string => (time ? (i % every === 0 ? c : '') : need > room ? SHORT.get(c) ?? c : c);
  const wide = Math.max(0, ...flat.map((v) => textW(show(v, format), 13 * k)));
  const write = !!score || (!mark && wide + 4 <= room);
  const able = (r: number, c: number): boolean => { const v = values[r]?.[c]; return v != null && (v > 0 || !!score); };
  const [spot, setSpot] = useState<[number, number] | null>(null);
  const first = useMemo(() => {
    const list = rows.flatMap((_, r) => cols.map((__, c) => [r, c] as [number, number])).filter(([r, c]) => able(r, c));
    return list.find(([r, c]) => picked?.(r, c)) ?? list[0] ?? null;
  }, [rows, cols, values, picked]); // eslint-disable-line react-hooks/exhaustive-deps
  const stop = spot && able(...spot) ? spot : first;
  const move = (e: KeyboardEvent, r: number, c: number) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols.length, ArrowUp: -cols.length }[e.key];
    if (!step) return;
    e.preventDefault();
    // 값이 없는 칸은 건너뛴다
    for (let k = r * cols.length + c + step; k >= 0 && k < rows.length * cols.length; k += step) {
      const to: [number, number] = [Math.floor(k / cols.length), k % cols.length];
      if (able(...to)) { setSpot(to); box.current?.querySelector<HTMLElement>(`[data-at="${to}"]`)?.focus(); return; }
    }
  };
  useAway(box, !!tip, () => setTip(null));
  const over = (r: number, c: number, el: HTMLElement) => { const [a, b] = [el.getBoundingClientRect(), box.current!.getBoundingClientRect()]; setTip({ r, c, x: a.left - b.left + a.width / 2, y: a.bottom - b.top + 4 }); };
  const steps = [1, 2, 3, 4, 5].map((s) => flat.filter((v) => step(v) === s)).filter((l) => l.length);
  const empty = values.some((r) => r.some((v) => (score ? v == null : !v)));
  return (
    <div className="heatgrid-box" ref={box} onPointerLeave={onLeave(() => setTip(null))}>
      <div className="heatgrid-scroll">
        <table className={cx('heatgrid', write && 'heatgrid-n', long && 'heatgrid-long', !time && 'heatgrid-names', !onPick && 'heatgrid-view')} style={write ? { minWidth: (long ? 80 : 52) * k + cols.length * (wide + 4) } : undefined} aria-label={`${label}. 화살표 키로 칸을 옮길 수 있습니다.`}>
          <thead><tr><td />{cols.map((c, i) => <th key={c + i} scope="col" aria-label={c} title={head(c, i) === c ? undefined : c}>{head(c, i)}</th>)}</tr></thead>
          <tbody>{rows.map((r, ri) => (
            <tr key={r + ri}><th scope="row">{r}</th>{cols.map((c, ci) => {
              const v = values[ri]?.[ci] ?? null;
              const m = mark?.(ri, ci) ?? 0;
              const none = write && !able(ri, ci);
              return <td key={ci}><button type="button" tabIndex={stop?.[0] === ri && stop[1] === ci ? 0 : -1} data-at={`${ri},${ci}`} onKeyDown={(e) => move(e, ri, ci)} disabled={none || undefined} aria-pressed={picked && !none ? picked(ri, ci) : undefined} className={tone(v)} style={{ height: `${cell / 16}rem` }} aria-label={`${r} ${c} ${say(v)}${m ? `, 예외 ${m}건` : ''}`} onPointerEnter={(e) => over(ri, ci, e.currentTarget)} onFocus={(e) => { over(ri, ci, e.currentTarget); if (able(ri, ci)) setSpot([ri, ci]); }} onBlur={() => setTip(null)} onClick={(e) => { over(ri, ci, e.currentTarget); onPick?.(ri, ci); }}>{write && !none ? show(v, format) : null}{m > 0 && <i />}</button></td>;
            })}</tr>
          ))}</tbody>
        </table>
      </div>
      {score ? <ul className="hg-key" aria-label="칸의 색">{LEVELS.map((l) => <li key={l}><i className={`lv-${l}`} />{LEVEL_LABEL[l]}{l > 0 && ` ${SCORE_FROM[l]}점부터`}</li>)}{empty && <li><i className="hg-none" />열린 알림 없음</li>}</ul>
        : !write && steps.length > 0 && <ul className="hg-key" aria-label="칸의 색">{empty && <li><i className="q0" />없음</li>}{steps.map((l) => <li key={l[0]}><i className={`q${step(l[0])}`} />{l[0] < l[l.length - 1] && `${fullText(l[0], format)}~`}{unitText(l[l.length - 1], format, unit)}</li>)}</ul>}
      {tip && <Tip x={tip.x} y={tip.y} width={w} title={`${rows[tip.r]} ${cols[tip.c]}`}><p><b>{say(values[tip.r]?.[tip.c])}</b></p>{(mark?.(tip.r, tip.c) ?? 0) > 0 && <p><i style={{ background: 'var(--l3)' }} /><b>{mark?.(tip.r, tip.c)}건</b>예외</p>}</Tip>}
    </div>
  );
}

export interface Dot { key: string; name: string; x: number; y: number; hot?: boolean }
/** 두 값의 관계. 가까운 점을 잡아 풍선을 띄운다. 자판으로는 가로축을 따라 하나씩 본다 */
export function Scatter({ dots, xLabel, yLabel, xFormat, yFormat, title, height = 300, onPick }: { dots: Dot[]; xLabel: string; yLabel: string; xFormat?: ValueFormat; yFormat?: ValueFormat; title: string; height?: number; onPick?: (d: Dot) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const w = useWidth(box);
  const [on, setOn] = useState<Dot | null>(null);
  const tipId = useId();
  useAway(box, !!on, () => setOn(null));
  const xt = niceTicks(Math.min(0, ...dots.map((d) => d.x)), Math.max(...dots.map((d) => d.x), 0) || 1, 5);
  const yt = niceTicks(Math.min(0, ...dots.map((d) => d.y)), Math.max(...dots.map((d) => d.y), 0) || 1, 4);
  const left = Math.max(30, ...yt.map((t) => textW(axisText(t, yFormat)) + 10));
  const [mt, mb, mr] = [24, 40, 14];
  const X = (v: number) => left + ((v - xt[0]) / (xt[xt.length - 1] - xt[0])) * (w - left - mr);
  const Y = (v: number) => mt + (height - mt - mb) * (1 - (v - yt[0]) / (yt[yt.length - 1] - yt[0]));
  const near = (e: PointerEvent<SVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    let best: Dot | null = null;
    let bd = 34 ** 2;
    for (const d of dots) { const q = (X(d.x) - (e.clientX - r.left)) ** 2 + (Y(d.y) - (e.clientY - r.top)) ** 2; if (q < bd) { bd = q; best = d; } }
    setOn(best);
  };
  const order = useMemo(() => [...dots].sort((a, b) => a.x - b.x || a.y - b.y), [dots]);
  const at = order.findIndex((d) => d.key === on?.key);
  const key = byArrow(order.length, at < 0 ? null : at, (i) => setOn(i == null ? null : order[i]), (i) => onPick?.(order[i]));
  return (
    <div className="chart" ref={box}><div className="chart-plot" style={{ height }}>
      <svg width={w} height={height} role="img" aria-label={`${title}. 화살표 키로 점을 하나씩 볼 수 있습니다.`} aria-describedby={tipId} tabIndex={0} onKeyDown={key} onBlur={() => setOn(null)} onPointerMove={near} onPointerDown={near} onPointerLeave={onLeave(() => setOn(null))} onClick={() => { if (on) onPick?.(on); }}>
        {yt.map((t) => <g key={t}><line x1={left} x2={w - mr} y1={Y(t)} y2={Y(t)} className="gridline" /><text x={left - 7} y={Y(t) + 4} textAnchor="end">{axisText(t, yFormat)}</text></g>)}
        {xt.map((t) => <text key={t} x={X(t)} y={height - 22} textAnchor="middle">{axisText(t, xFormat)}</text>)}
        <text x={left} y={12}>{yLabel}</text><text x={w - mr} y={height - 5} textAnchor="end">{xLabel}</text>
        {dots.map((d) => <circle key={d.key} className="dot" cx={X(d.x)} cy={Y(d.y)} r={on?.key === d.key ? 6 : 4.5} fill={d.hot ? 'var(--l3)' : PENCIL} />)}
      </svg>
      <div id={tipId} aria-live="polite">{on && <Tip x={X(on.x)} y={Math.max(0, Y(on.y) - 30)} width={w} title={on.name}><p><b>{fullText(on.x, xFormat)}</b>{xLabel}</p><p><b>{fullText(on.y, yFormat)}</b>{yLabel}</p></Tip>}</div>
    </div></div>
  );
}

// ───────────── ChartSpec 그리기 ─────────────
interface Shaped { labels: string[]; series: Series[]; format?: ValueFormat }
/** 조회 결과를 차트가 쓸 모양으로 바꾼다. 계열이 8개를 넘으면 나머지는 '그 외'로 더한다 */
export function shape(spec: ChartSpec, result: ResultSet, columns: ResultColumn[]): Shaped | null {
  const at = (n?: string) => (n ? result.columns.indexOf(n) : -1);
  const xi = at(spec.x) >= 0 ? at(spec.x) : 0;
  const ys = (spec.y ?? []).map(at).filter((i) => i >= 0);
  if (!ys.length) { const n = result.columns.findIndex((_, i) => i !== xi && result.rows.some((r) => typeof r[i] === 'number')); if (n < 0) return null; ys.push(n); }
  const num = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const own = columns[ys[0]]?.format;
  const format = own ? unitOf(own, spec.format) : spec.format;
  const si = at(spec.series);
  if (si >= 0 && si !== xi) {
    const labels = [...new Set(result.rows.map((r) => String(r[xi] ?? '-')))];
    const total = new Map<string, number>();
    for (const r of result.rows) total.set(String(r[si] ?? '-'), (total.get(String(r[si] ?? '-')) ?? 0) + Math.abs(num(r[ys[0]]) ?? 0));
    const names = [...total].sort((a, b) => b[1] - a[1]).map(([k]) => k);
    const keep = names.length > 8 ? names.slice(0, 7) : names;
    const series: Series[] = keep.map((name) => ({ name, values: labels.map(() => null) }));
    if (names.length > 8) series.push({ name: '그 외', values: labels.map(() => null), color: 'var(--mute)' });
    const pos = new Map(labels.map((l, i) => [l, i]));
    for (const r of result.rows) {
      const s = series[keep.indexOf(String(r[si] ?? '-'))] ?? series[series.length - 1];
      const i = pos.get(String(r[xi] ?? '-'))!;
      const v = num(r[ys[0]]);
      if (v != null) s.values[i] = (s.values[i] ?? 0) + v;
    }
    return { labels, series, format };
  }
  return { labels: result.rows.map((r) => String(r[xi] ?? '-')), series: ys.map((i) => ({ name: columns[i]?.label ?? result.columns[i], values: result.rows.map((r) => num(r[i])) })), format };
}

/** 교차표의 줄과 칸. 업무 말고는 SQL이 정한 차례대로 모두 보인다(월요일부터, 적은 법인을 '그 외'로 묶지 않고) */
function cross(spec: ChartSpec, result: ResultSet): { rows: string[]; cols: string[]; values: (number | null)[][] } | null {
  const [x, y, v] = [spec.x, spec.series, spec.y?.[0]].map((n) => result.columns.indexOf(n ?? ''));
  if (x < 0 || y < 0 || v < 0) return null;
  const names = (i: number) => byProcess([...new Set(result.rows.map((r) => String(r[i] ?? '-')))]);
  const [rows, cols] = [names(y), names(x)];
  const cell = new Map<string, number>();
  for (const r of result.rows) { const k = `${r[y] ?? '-'}\u0001${r[x] ?? '-'}`; if (typeof r[v] === 'number') cell.set(k, (cell.get(k) ?? 0) + r[v]); }
  return { rows, cols, values: rows.map((r) => cols.map((c) => cell.get(`${r}\u0001${c}`) ?? null)) };
}

/** 저장된 차트 정의와 결과로 알맞은 차트를 그린다. 그릴 수 없으면 표로 보인다 */
export function ChartView({ spec, result, columns, title, height = 240, refs }: { spec: ChartSpec; result: ResultSet; columns: ResultColumn[]; title: string; height?: number; refs?: RefLine[] }) {
  const data = useMemo(() => (spec.type === 'table' ? null : shape(spec, result, columns)), [spec, result, columns]);
  if (!result.rows.length) return <p className="none">조건에 맞는 자료가 없습니다.</p>;
  if (spec.type === 'number' || (result.rows.length === 1 && data && spec.type !== 'table')) {
    const row = result.rows[0];
    const idx = (spec.y?.length ? spec.y.map((n) => result.columns.indexOf(n)) : result.columns.map((_, i) => i).filter((i) => typeof row[i] === 'number')).filter((i) => i >= 0).slice(0, 4);
    if (idx.length) return <div className="figures">{idx.map((i) => <div key={i} className={cx(idx.length === 1 && 'figure-one')}><span>{columns[i]?.label ?? result.columns[i]}</span><strong>{typeof row[i] === 'number' ? fullText(row[i], columns[i]?.format ?? spec.format) : show(row[i], columns[i]?.format)}</strong></div>)}</div>;
  }
  const grid = spec.type === 'heat' ? cross(spec, result) : null;
  const shade = columns[result.columns.indexOf(spec.y?.[0] ?? '')];
  if (grid) return <HeatGrid label={title} rows={grid.rows} cols={grid.cols.map(tickText)} values={grid.values} format={shade.format} score={/^위험 ?(도|점수)$/.test(shade.label)} />;
  if (!data || !data.labels.length || spec.type === 'heat') return <DataGrid result={result} columns={columns} label={title} maxHeight={height + 60} />;
  const p = { title, labels: data.labels, series: data.series, format: data.format, height, refs };
  if (spec.type === 'line') return <Lines {...p} area />;
  if (spec.type === 'hbar') return <SideBars {...p} stacked={!!spec.series && data.series.length > 1} />;
  if (spec.type === 'scatter') {
    const [xi, yi] = [result.columns.indexOf(spec.x ?? ''), result.columns.indexOf(spec.y?.[0] ?? '')];
    const ni = result.columns.findIndex((_, i) => i !== xi && i !== yi && typeof result.rows[0][i] === 'string');
    if (xi >= 0 && yi >= 0) return <Scatter title={title} height={height + 60} xLabel={columns[xi].label} yLabel={columns[yi].label} xFormat={columns[xi].format} yFormat={columns[yi].format} dots={result.rows.filter((r) => typeof r[xi] === 'number' && typeof r[yi] === 'number').map((r, i) => ({ key: `${i}`, name: ni >= 0 ? String(r[ni]) : int(i + 1), x: Number(r[xi]), y: Number(r[yi]) }))} />;
  }
  return <Bars {...p} stacked={!!spec.series && data.series.length > 1} />;
}

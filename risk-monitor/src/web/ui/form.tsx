// 입력 부품. 모두 이름표가 붙고, 도움말과 오류를 같은 자리에 보인다.
import { cloneElement, useId, useRef, useState } from 'react';
import type { InputHTMLAttributes, KeyboardEvent, ReactElement, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { useEdges } from '../lib/store.ts';
import { cx } from './basic.tsx';
import { Icon } from './icon.tsx';

/** 이름표 + 입력칸 + 도움말. children은 입력 요소 하나 */
export function Field({ label, hint, error, children, className, optional }: { label: ReactNode; hint?: ReactNode; error?: string | null; children: ReactElement<{ id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }>; className?: string; optional?: boolean }) {
  const id = useId();
  const note = hint || error;
  return (
    <div className={cx('field', error && 'field-bad', className)}>
      <label htmlFor={id}>{label}{optional && <small> 선택</small>}</label>
      {cloneElement(children, { id, 'aria-describedby': note ? `${id}-n` : undefined, 'aria-invalid': error ? true : undefined })}
      {note && <p id={`${id}-n`} className="hint" role={error ? 'alert' : undefined}>{error || hint}</p>}
    </div>
  );
}
/** 저장이 막혔을 때 첫 오류 칸으로 옮겨 가 초점을 준다. 오류 칸이 없으면 서버가 거절한 까닭을 적은 띠를 보인다.
 *  오류 모양은 다음 그리기에 나온다. 서버가 거절한 뒤에는 그보다 늦게 나올 때가 있어 보일 때까지 몇 번 더 찾는다 */
export function toFirstError(left = 10): void {
  requestAnimationFrame(() => {
    const root = [...document.querySelectorAll('dialog[open]')].pop() ?? document.querySelector('main');
    const el = root?.querySelector<HTMLElement>('[aria-invalid=true], .field-bad :is(button, input, select, textarea):not(:disabled)') ?? root?.querySelector<HTMLElement>('.notice-bad');
    if (!el) { if (left) toFirstError(left - 1); return; }
    for (let d = el.closest('details'); d; d = d.parentElement?.closest('details') ?? null) d.open = true;
    if (el.matches('.notice')) el.tabIndex = -1;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'center' });
  });
}
/** 저장 단추 옆에 몇 곳을 고쳐야 하는지 적는다. 저장 단추는 끄지 않고, 누르면 toFirstError로 그 칸에 데려간다 */
export const ToFix = ({ n, to = '저장할' }: { n: number; to?: string }) => (n > 0 ? <span className="red small tofix">{n}곳을 고쳐야 {to} 수 있습니다.</span> : null);
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input autoComplete="off" {...p} className={cx('input', className)} />;
export const Area = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea rows={3} {...p} className={cx('input', className)} />;

export interface Option { value: string; label: string; group?: string; disabled?: boolean }
export function Select({ options, className, value, onPick, ...p }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange'> & { options: Option[]; onPick: (v: string) => void }) {
  const groups = [...new Set(options.map((o) => o.group ?? ''))];
  const opt = (o: Option) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>;
  return (
    <span className={cx('select', className)}>
      <select {...p} value={value} onChange={(e) => onPick(e.target.value)}>
        {groups.map((g) => (g ? <optgroup key={g} label={g}>{options.filter((o) => o.group === g).map(opt)}</optgroup> : options.filter((o) => !o.group).map(opt)))}
      </select>
      <Icon name="down" size={16} />
    </span>
  );
}
export function Check({ checked, onToggle, children, disabled, some, label }: { checked: boolean; onToggle: (v: boolean) => void; children?: ReactNode; disabled?: boolean; /** 일부만 고른 상태 */ some?: boolean; /** 옆에 글이 없을 때 읽어 줄 이름 */ label?: string }) {
  return (
    <label className={cx('check', disabled && 'off')}>
      <input type="checkbox" checked={checked} disabled={disabled} aria-label={label} ref={(el) => { if (el) el.indeterminate = !!some && !checked; }} onChange={(e) => onToggle(e.target.checked)} />
      {children && <span>{children}</span>}
    </label>
  );
}
export function Switch({ on, onToggle, label, disabled, hideLabel }: { on: boolean; onToggle: (v: boolean) => void; label: string; disabled?: boolean; hideLabel?: boolean }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={hideLabel ? label : undefined} disabled={disabled} className="switch" onClick={() => onToggle(!on)}><i />{!hideLabel && <span>{label}</span>}</button>;
}

/** 두세 가지 가운데 하나를 고르는 묶음 버튼 */
export function Segment<T extends string>({ value, options, onPick, label }: { value: T; options: { value: T; label: ReactNode; count?: number }[]; onPick: (v: T) => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = (options.findIndex((o) => o.value === value) + d + options.length) % options.length;
    onPick(options[i].value);
    ref.current?.querySelectorAll<HTMLButtonElement>('button')[i]?.focus();
  };
  useEdges(ref);
  return (
    <div className="seg" role="radiogroup" aria-label={label} ref={ref} onKeyDown={move}>
      {options.map((o) => <button key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={o.value === value ? 0 : -1} onClick={() => onPick(o.value)}>{o.label}{o.count != null && <b>{o.count.toLocaleString('ko-KR')}</b>}</button>)}
    </div>
  );
}
/** 화면 안의 갈래. 고른 것에 파란 밑줄을 긋는다 */
export function Tabs<T extends string>({ value, options, onPick, label }: { value: T; options: { value: T; label: ReactNode; count?: number }[]; onPick: (v: T) => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = (options.findIndex((o) => o.value === value) + d + options.length) % options.length;
    onPick(options[i].value);
    ref.current?.querySelectorAll<HTMLButtonElement>('button')[i]?.focus();
  };
  useEdges(ref);
  return (
    <div className="tabs" role="tablist" aria-label={label} ref={ref} onKeyDown={move}>
      {options.map((o) => <button key={o.value} type="button" role="tab" aria-selected={o.value === value} tabIndex={o.value === value ? 0 : -1} onClick={() => onPick(o.value)}>{o.label}{o.count != null && <b>{o.count.toLocaleString('ko-KR')}</b>}</button>)}
    </div>
  );
}
/** 여러 개를 켜고 끄는 조건 */
export function Chips({ options, value, onChange, label }: { options: { value: string; label: ReactNode; count?: number }[]; value: string[]; onChange: (v: string[]) => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEdges(ref);
  return (
    <div className="chips" ref={ref} role="group" aria-label={label}>
      {options.map((o) => { const on = value.includes(o.value); return <button key={o.value} type="button" className="chip" aria-pressed={on} onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}>{on && <Icon name="check" size={14} />}{o.label}{o.count != null && <b>{o.count.toLocaleString('ko-KR')}</b>}</button>; })}
    </div>
  );
}
export function SearchBox({ value, onChange, placeholder, label, onEnter }: { value: string; onChange: (v: string) => void; placeholder: string; label?: string; onEnter?: () => void }) {
  return (
    <span className="searchbox"><Icon name="search" size={16} />
      <input type="search" value={value} aria-label={label ?? placeholder} placeholder={placeholder} autoComplete="off" onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) onEnter?.(); }} />
      {value && <button type="button" aria-label="지우기" onClick={() => onChange('')}><Icon name="close" size={14} /></button>}
    </span>
  );
}
/** 금액·건수처럼 자리 쉼표가 필요한 숫자 칸. 비우면 null */
export function NumberInput({ value, onChange, unit, id, ...p }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { value: number | null; onChange: (v: number | null) => void; unit?: string }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value == null ? '' : value.toLocaleString('ko-KR', { maximumFractionDigits: 6 }));
  const commit = (raw: string) => { const t = raw.replace(/[,\s]/g, ''); if (t === '') onChange(null); else if (Number.isFinite(Number(t))) onChange(Number(t)); };
  return <span className="numbox"><input {...p} id={id} className="input" inputMode="decimal" autoComplete="off" value={shown} onChange={(e) => { setText(e.target.value); commit(e.target.value); }} onBlur={() => setText(null)} />{unit && <span>{unit}</span>}</span>;
}
/** 끌어다 놓거나 눌러서 파일을 고른다 */
export function FileDrop({ accept, multiple, onFiles, children, capture, disabled }: { accept: string; multiple?: boolean; onFiles: (f: File[]) => void; children: ReactNode; capture?: boolean; disabled?: boolean }) {
  const [over, setOver] = useState(false);
  return (
    <label className={cx('drop', over && 'over', disabled && 'off')} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); if (!disabled) { const f = [...e.dataTransfer.files]; if (f.length) onFiles(multiple ? f : f.slice(0, 1)); } }}>
      <input type="file" accept={accept} multiple={multiple} disabled={disabled} {...(capture ? { capture: 'environment' as const } : {})} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) onFiles(f); }} />
      {children}
    </label>
  );
}

// 위에 뜨는 것: 창, 옆 서랍, 메뉴, 확인 묻기, 알림 띠
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { closeToast, store, toasts } from '../lib/store.ts';
import { Btn, cx } from './basic.tsx';
import type { BtnProps } from './basic.tsx';
import { Icon } from './icon.tsx';
import type { IconName } from './icon.tsx';

/** 가운데 창(dialog)과 오른쪽 서랍(drawer). 휴대폰에서는 화면을 채운다 */
export function Dialog({ open, onClose, title, sub, children, foot, size = 'md', side, busy }: { open: boolean; onClose: () => void; title: ReactNode; sub?: ReactNode; children: ReactNode; foot?: ReactNode; size?: 'sm' | 'md' | 'lg'; /** 오른쪽에서 나오는 서랍 */ side?: boolean; /** 일하는 중에는 닫히지 않는다 */ busy?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  // 열린 채로 화면이 바뀌어도 뒤쪽이 잠긴 채 남지 않게 한다
  useEffect(() => { const d = ref.current; return () => { if (d?.open) d.close(); }; }, []);
  const down = useRef(false);
  return (
    <dialog ref={ref} className={cx('dlg', side ? 'dlg-side' : 'dlg-mid', `dlg-${size}`)} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }} onMouseDown={(e) => { down.current = e.target === ref.current; }} onClick={(e) => { if (down.current && e.target === ref.current && !busy) onClose(); }}>
      {open && (
        <div className="dlg-box">
          <div className="dlg-head"><div><h2 id={id}>{title}</h2>{sub && <p>{sub}</p>}</div><Btn kind="quiet" icon="close" aria-label="닫기" disabled={busy} onClick={onClose} /></div>
          <div className="dlg-body">{children}</div>
          {foot && <div className="dlg-foot">{foot}</div>}
        </div>
      )}
    </dialog>
  );
}

// ───────────── 확인 묻기 ─────────────
interface Ask { title: string; text?: ReactNode; ok: string; danger?: boolean; done: (v: boolean) => void }
const asks = store<Ask | null>(null);
/** 되돌리기 어려운 일 앞에서 묻는다. if (!(await ask({...}))) return; */
export const ask = (o: Omit<Ask, 'done'>): Promise<boolean> => new Promise((done) => asks.set({ ...o, done }));
export function AskHost() {
  const a = asks.use();
  const end = (v: boolean) => { asks.set(null); a?.done(v); };
  return (
    <Dialog open={!!a} onClose={() => end(false)} title={a?.title ?? ''} size="sm" foot={<><Btn onClick={() => end(false)}>그만두기</Btn><Btn kind={a?.danger ? 'danger' : 'primary'} onClick={() => end(true)} autoFocus>{a?.ok ?? '확인'}</Btn></>}>
      {a?.text && <div className="dlg-text">{a.text}</div>}
    </Dialog>
  );
}

// ───────────── 알림 띠 ─────────────
export function ToastHost() {
  const list = toasts.use();
  const ref = useRef<HTMLDivElement>(null);
  // 열려 있는 창 위에도 보이도록 맨 위 층에 올린다
  useLayoutEffect(() => { const el = ref.current; if (!el?.showPopover) return; try { if (el.matches(':popover-open')) el.hidePopover(); if (list.length) el.showPopover(); } catch { /* 지원하지 않으면 z-index로 보인다 */ } }, [list]);
  return (
    <div className="toasts" ref={ref} popover="manual" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={cx('toast', `toast-${t.tone}`)}>
          <Icon name={t.tone === 'ok' ? 'check' : t.tone === 'bad' ? 'warn' : 'info'} />
          <span>{t.text}</span>
          {t.action && <button type="button" onClick={() => { t.action?.run(); closeToast(t.id); }}>{t.action.label}</button>}
          <button type="button" aria-label="닫기" onClick={() => closeToast(t.id)}><Icon name="close" size={15} /></button>
        </div>
      ))}
    </div>
  );
}

// ───────────── 펼침(메뉴, 고르는 칸) ─────────────
/** 버튼 아래에 펼쳐지는 판. 바깥을 누르거나 Esc로 닫힌다 */
export function Popover({ button, children, align = 'left', width, className }: { button: (p: { open: boolean; toggle: () => void }) => ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right'; width?: number; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); ref.current?.querySelector<HTMLElement>('button')?.focus(); } };
    document.addEventListener('pointerdown', out);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', esc, true); };
  }, [open]);
  return (
    <div className={cx('pop', className)} ref={ref}>
      {button({ open, toggle: () => setOpen((v) => !v) })}
      {open && <div className={cx('pop-box', align === 'right' && 'pop-right')} style={width ? { width } : undefined}>{children(close)}</div>}
    </div>
  );
}
export interface MenuItem { label: ReactNode; icon?: IconName; run?: () => void; href?: string; danger?: boolean; disabled?: boolean; sub?: ReactNode }
export function Menu({ items, label = '더 보기', button, align = 'right', kind = 'quiet', size }: { items: (MenuItem | null | false | undefined)[]; label?: string; button?: ReactNode; align?: 'left' | 'right'; kind?: BtnProps['kind']; size?: 'md' | 'sm' }) {
  const list = items.filter((x): x is MenuItem => !!x);
  return (
    <Popover align={align} button={({ open, toggle }) => <Btn kind={kind} size={size} icon={button ? undefined : 'more'} aria-haspopup="menu" aria-expanded={open} aria-label={button ? undefined : label} onClick={toggle}>{button}</Btn>}>
      {(close) => (
        <div className="menu" role="menu" onKeyDown={(e) => {
          const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
          if (!d) return;
          e.preventDefault();
          const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]')];
          all[(all.indexOf(document.activeElement as HTMLElement) + d + all.length) % all.length]?.focus();
        }}>
          {list.map((m, i) => {
            const inner = <>{m.icon && <Icon name={m.icon} />}<span>{m.label}{m.sub && <small>{m.sub}</small>}</span></>;
            return m.href
              ? <a key={i} role="menuitem" href={m.href} onClick={close}>{inner}</a>
              : <button key={i} role="menuitem" type="button" autoFocus={i === 0} disabled={m.disabled} className={m.danger ? 'danger' : undefined} onClick={() => { close(); m.run?.(); }}>{inner}</button>;
          })}
        </div>
      )}
    </Popover>
  );
}
/** 접었다 펴는 부분 */
export function Fold({ title, children, open, count }: { title: ReactNode; children: ReactNode; open?: boolean; count?: number }) {
  return <details className="fold" open={open}><summary><Icon name="right" size={16} />{title}{count != null && <b>{count}</b>}</summary><div>{children}</div></details>;
}

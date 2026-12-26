// 위에 뜨는 것: 창, 옆 서랍, 메뉴, 확인 묻기, 알림 띠
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { onBack } from '../lib/router.ts';
import { closeToast, store, toasts } from '../lib/store.ts';
import { Btn, cx } from './basic.tsx';
import type { BtnProps } from './basic.tsx';
import { Icon } from './icon.tsx';
import type { IconName } from './icon.tsx';

/** 휴대폰에서는 창을 열자마자 자판이 올라오지 않게 입력칸에 초점을 주지 않는다 */
const onPhone = (): boolean => matchMedia('(max-width: 760px)').matches;
/** 초점이 사라졌으면 눌렀던 자리로, 그 자리도 없어졌으면 본문으로 옮긴다. 자판과 화면 낭독기로 쓰는 사람이 처음부터 다시 찾아가지 않게 한다 */
function giveBack(to: Element | null): void {
  if (document.activeElement && document.activeElement !== document.body) return;
  const el = to instanceof HTMLElement && to !== document.body && to.isConnected ? to : document.getElementById('main');
  el?.focus({ preventScroll: true });
}
/** 다음 건으로 넘어가거나 상태가 바뀌어(at) 누르던 단추가 사라졌으면 바뀐 내용의 제목(to)으로 초점을 옮긴다. 읽거나 보내는 동안에는 at을 비워 기다린다 */
export function useRefocus(at: string | undefined, to: string): void {
  const seen = useRef(at);
  useEffect(() => {
    if (at === undefined || seen.current === at) return;
    // 잠긴 단추의 초점은 브라우저가 다음 그림을 그릴 때 버리고, 함께 사라진 창은 본문 전체로 돌려준다. 그다음에 본다
    if (seen.current !== undefined) setTimeout(() => {
      const el = document.querySelector<HTMLElement>(to);
      if (el && document.activeElement?.id === 'main') el.focus({ preventScroll: true }); else giveBack(el);
    }, 50);
    seen.current = at;
  }, [at]);
}
/** 가운데 창(dialog)과 오른쪽 서랍(drawer). 휴대폰에서는 화면을 채운다 */
export function Dialog({ open, onClose, title, sub, children, foot, size = 'md', side, busy }: { open: boolean; onClose: () => void; title: ReactNode; sub?: ReactNode; children: ReactNode; foot?: ReactNode; size?: 'sm' | 'md' | 'lg'; /** 오른쪽에서 나오는 서랍 */ side?: boolean; /** 일하는 중에는 닫히지 않는다 */ busy?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const from = useRef<Element | null>(null);
  const id = useId();
  const leave = useRef(() => {});
  leave.current = () => { if (!busy) onClose(); };
  useEffect(() => (open ? onBack(() => leave.current()) : undefined), [open]);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      from.current = document.activeElement;
      d.showModal();
      // 브라우저는 맨 앞의 닫기 단추에 초점을 준다. data-focus가 붙은 것, 없으면 첫 입력칸, 그것도 없으면 창으로 옮긴다
      if (document.activeElement?.closest('.dlg-head')) {
        const first = d.querySelector<HTMLElement>('[data-focus]') ?? (side || onPhone() ? null : d.querySelector<HTMLElement>('.dlg-body :is(input:not([type=checkbox], [type=radio], [type=file]), textarea):not(:disabled)'));
        (first ?? d).focus({ preventScroll: true });
      }
    }
    if (!open && d.open) { d.close(); giveBack(from.current); }
  }, [open, side]);
  // 열린 채로 화면이 바뀌어도 뒤쪽이 잠긴 채 남지 않게 한다. 사라지는 창은 브라우저가 초점을 돌려주지 않는다
  useEffect(() => { const d = ref.current; return () => { if (d?.open) { d.close(); queueMicrotask(() => giveBack(from.current)); } }; }, []);
  const down = useRef(false);
  return (
    <dialog ref={ref} tabIndex={-1} className={cx('dlg', side ? 'dlg-side' : 'dlg-mid', `dlg-${size}`)} aria-labelledby={id} onCancel={(e) => { if (e.target !== e.currentTarget /* 파일 고르기를 그만둔 것도 올라온다 */ || !e.nativeEvent.cancelable) return; e.preventDefault(); leave.current(); }} onClose={(e) => {
      // Esc나 안드로이드의 뒤로 단추를 잇달아 누르면 브라우저가 묻지 않고 닫는다. 다시 띄우고 닫기 단추와 같은 길로 간다
      if (e.target !== e.currentTarget || !open || ref.current?.open) return;
      ref.current?.showModal(); leave.current();
    }} onMouseDown={(e) => { down.current = e.target === ref.current; }} onClick={(e) => { if (down.current && e.target === ref.current) leave.current(); }}>
      {open && (
        <div className="dlg-box">
          <div className="dlg-head"><div><h2 id={id}>{title}</h2>{sub && <p>{sub}</p>}</div><Btn kind="quiet" icon="close" aria-label="닫기" disabled={busy} onClick={() => leave.current()} /></div>
          <div className="dlg-body">{children}</div>
          {foot && <div className="dlg-foot">{foot}</div>}
        </div>
      )}
    </dialog>
  );
}

/** 창을 띄우지 않고 화면 안에서 버튼 자리에 펼치는 양식. 열리면 첫 칸으로(휴대폰은 제목으로), Esc로 닫고, 닫히면 눌렀던 버튼으로 초점을 옮긴다.
 * back은 돌아갈 자리의 선택자. 앞의 것이 없으면 다음 것으로 간다 */
export function useInline<T extends HTMLElement = HTMLFormElement>(onEsc: (() => void) | undefined, back: string[]) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !onEsc) return;
    el.querySelector<HTMLElement>(onPhone() ? 'h2, h3' : 'input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')?.focus({ preventScroll: true });
    // 닫히면서 버튼이 다시 그려진 다음에 옮긴다
    return () => { setTimeout(() => { if (!el.isConnected) giveBack(back.map((s) => document.querySelector(s)).find((x) => x) ?? null); }); };
  }, []);
  const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing && onEsc) { e.preventDefault(); e.stopPropagation(); onEsc(); } };
  return { ref, onKeyDown };
}

// ───────────── 확인 묻기 ─────────────
interface Ask { title: string; text?: ReactNode; ok: string; /** 그대로 두는 버튼. 비우면 '그만두기' */ cancel?: string; danger?: boolean; done: (v: boolean) => void }
const asks = store<Ask | null>(null);
/** 되돌리기 어려운 일 앞에서 묻는다. if (!(await ask({...}))) return; danger면 Enter로 바로 실행되지 않게 그대로 두는 버튼에 초점을 둔다 */
export const ask = (o: Omit<Ask, 'done'>): Promise<boolean> => new Promise((done) => asks.set({ ...o, done }));
/** 적던 것을 버릴지 묻는다. 무엇을 하다 만 것인지만 넘긴다 */
export const askDiscard = (title: string, text = '저장하지 않은 내용은 사라집니다.'): Promise<boolean> => ask({ title, text, ok: '버리기', cancel: '계속 고치기', danger: true });
/** 적는 창을 닫는 길. 처음 값에서 달라졌으면(now) 버릴지 묻는다. Dialog의 onClose와 '그만두기'에 함께 넘기고, 저장한 뒤에는 묻지 않게 onClose를 바로 부른다 */
export function useLeave(now: unknown, onClose: () => void): () => Promise<void> {
  const text = JSON.stringify(now);
  const [first] = useState(text);
  return async () => { if (text === first || await askDiscard('적은 내용을 버릴까요?')) onClose(); };
}
export function AskHost() {
  const a = asks.use();
  const end = (v: boolean) => { asks.set(null); a?.done(v); };
  return (
    <Dialog open={!!a} onClose={() => end(false)} title={a?.title ?? ''} size="sm" foot={<><Btn onClick={() => end(false)} data-focus={a?.danger || undefined}>{a?.cancel ?? '그만두기'}</Btn><Btn kind={a?.danger ? 'danger' : 'primary'} onClick={() => end(true)} data-focus={!a?.danger || undefined}>{a?.ok ?? '확인'}</Btn></>}>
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
/** 버튼 아래에 펼쳐지는 판. 바깥을 누르거나 초점이 밖으로 나가거나 Esc로 닫힌다 */
export function Popover({ button, children, align = 'left', width, className }: { button: (p: { open: boolean; toggle: () => void }) => ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right'; width?: number; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // 판 안의 것을 눌러 닫으면 그것이 사라지므로 초점을 먼저 버튼으로 옮긴다. 이어서 창이 열려도 닫은 뒤 이 버튼으로 돌아온다
  const toButton = () => ref.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  const close = useCallback(() => { if (box.current?.contains(document.activeElement)) toButton(); setOpen(false); }, []);
  useLayoutEffect(() => {
    const el = box.current;
    if (!open || !el) return;
    // 옆으로 넘치면 넘친 만큼 안으로 민다. 창 안에 있으면 창의 폭을 기준으로 본다
    const host = ref.current?.closest('.dlg-box')?.getBoundingClientRect() ?? { left: 0, right: document.documentElement.clientWidth };
    const r = el.getBoundingClientRect();
    const shift = r.right > host.right - 8 ? host.right - 8 - r.right : r.left < host.left + 8 ? host.left + 8 - r.left : 0;
    if (shift) el.style.translate = `${Math.max(shift, host.left + 8 - r.left)}px 0`;
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); toButton(); } };
    document.addEventListener('pointerdown', out);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', esc, true); };
  }, [open]);
  return (
    // 자판으로 지나가면 닫고 초점은 간 자리에 둔다. tabIndex가 없으면 판 안의 글을 눌러도 본문이 초점을 받아 판이 닫힌다
    <div className={cx('pop', className)} ref={ref} tabIndex={-1} onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      {button({ open, toggle: () => setOpen((v) => !v) })}
      {open && <div ref={box} className={cx('pop-box', align === 'right' && 'pop-right')} style={width ? { width } : undefined}>{children(close)}</div>}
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

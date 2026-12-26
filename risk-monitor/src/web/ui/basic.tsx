// 화면을 이루는 기본 부품
import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from 'react';
import { useId } from 'react';
import type { ApiFail } from '../lib/api.ts';
import type { Query } from '../lib/store.ts';
import type { AlertSource, AlertStatus, Level, Severity, Verdict } from '../../core/types.ts';
import { LEVEL_LABEL, SEVERITY_LABEL, SOURCE_LABEL } from '../../core/types.ts';
import { Icon } from './icon.tsx';
import type { IconName } from './icon.tsx';

export const cx = (...a: (string | false | null | undefined)[]): string => a.filter(Boolean).join(' ');

// ───────────── 버튼 ─────────────
export interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** primary는 화면에 하나. quiet은 테두리 없이, danger는 지우는 일에만 */
  kind?: 'plain' | 'primary' | 'quiet' | 'danger';
  size?: 'md' | 'sm';
  icon?: IconName;
  busy?: boolean;
}
export function Btn({ kind = 'plain', size = 'md', icon, busy, children, className, disabled, onClick, type = 'button', ...rest }: BtnProps) {
  // 일하는 동안 disabled로 두면 브라우저가 초점을 버린다. 눌러도 아무 일이 없게만 한다
  const state = busy ? { 'aria-busy': true, 'aria-disabled': true, onClick: (e: MouseEvent) => e.preventDefault() } : { disabled, onClick };
  return (
    <button {...rest} {...state} type={type} className={cx('btn', `btn-${kind}`, size === 'sm' && 'btn-sm', !children && 'btn-icon', className)}>
      {busy ? <span className="spin" /> : icon && <Icon name={icon} size={size === 'sm' ? 16 : 18} />}
      {children && <span>{children}</span>}
    </button>
  );
}
/** 버튼처럼 보이는 링크(다른 화면으로 갈 때) */
export function LinkBtn({ href, kind = 'plain', size = 'md', icon, children, className }: { href: string; kind?: BtnProps['kind']; size?: 'md' | 'sm'; icon?: IconName; children: ReactNode; className?: string }) {
  return <a href={href} className={cx('btn', `btn-${kind}`, size === 'sm' && 'btn-sm', className)}>{icon && <Icon name={icon} size={size === 'sm' ? 16 : 18} />}<span>{children}</span></a>;
}

// ───────────── 종이(면)와 제목 ─────────────
export function Sheet({ title, sub, actions, children, className, flush, id }: { title?: ReactNode; sub?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string; /** 표처럼 안쪽 여백 없이 붙일 때 */ flush?: boolean; id?: string }) {
  const auto = useId();
  return (
    <section className={cx('sheet', flush && 'sheet-flush', className)} aria-labelledby={title ? auto : undefined} id={id}>
      {(title || actions) && (
        <div className="sheet-head">
          <div>{title && <h2 id={auto}>{title}</h2>}{sub && <p className="sub">{sub}</p>}</div>
          {actions && <div className="acts">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
export function PageHead({ title, sub, actions, back }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="page-head">
      <div>
        {back && <a className="back" href={back.href}><Icon name="left" size={16} />{back.label}</a>}
        <h1 tabIndex={-1}>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions && <div className="acts">{actions}</div>}
    </div>
  );
}

// ───────────── 단계와 상태 ─────────────
/** 알림의 심각도. 위험만 짙은 빨강으로 채운다 */
export function Sev({ value, big }: { value: Severity; big?: boolean }) {
  return <span className={cx('sev', `lv-${value - 1}`, big && 'sev-big')}>{SEVERITY_LABEL[value]}</span>;
}
/** 지표와 점수의 상태(정상·주의·경고·위험) */
export function LevelTag({ value, children }: { value: Level; children?: ReactNode }) {
  return <span className={cx('sev', `lv-${value}`)}>{children ?? LEVEL_LABEL[value]}</span>;
}
export function Tag({ tone = 'gray', children, icon, title }: { tone?: 'gray' | 'blue' | 'red' | 'amber'; children: ReactNode; icon?: IconName; title?: string }) {
  return <span className={cx('tag', `tag-${tone}`)} title={title}>{icon && <Icon name={icon} size={14} />}{children}</span>;
}
export function SourceTag({ value }: { value: AlertSource }) {
  return <Tag tone={value === 'AI' ? 'blue' : 'gray'}>{SOURCE_LABEL[value]}</Tag>;
}
const STATUS_TONE: Record<AlertStatus, 'gray' | 'blue' | 'red' | 'amber'> = { 신규: 'red', 확인중: 'blue', 소명요청: 'amber', 소명완료: 'blue', 조치중: 'blue', 종결: 'gray' };
export function StatusTag({ value, verdict }: { value: AlertStatus; verdict?: Verdict | null }) {
  return <Tag tone={STATUS_TONE[value]}>{value}{verdict ? ` (${verdict})` : ''}</Tag>;
}
/** 연결·수집처럼 되고 안 되고를 보이는 표시 */
export function Health({ value, title }: { value: string; title?: string }) {
  const ok = ['정상', '완료', '통과', '일치', '운영'].includes(value);
  const bad = ['오류', '실패', '불일치', '중단'].includes(value);
  return <span className={cx('health', ok && 'health-ok', bad && 'health-bad')} title={title}><Icon name={ok ? 'check' : bad ? 'close' : value === '수집중' || value === '읽는 중' ? 'refresh' : 'info'} size={15} />{value === '미확인' ? '수집 전' : value}</span>;
}

// ───────────── 색연필 표시 ─────────────
/** 가장 중요한 값 하나에 치는 빨간 동그라미. 한 화면에 하나만 */
export function Circle({ children, still }: { children: ReactNode; still?: boolean }) {
  return (
    <span className="circle">{children}
      <svg viewBox="8 4 185 52" preserveAspectRatio="none" aria-hidden="true" className={still ? undefined : 'draw'}><path pathLength={1} vectorEffect="non-scaling-stroke" d="M12 34C8 14 60 4 108 5c52 1 86 10 84 27-2 18-46 25-98 24C44 55 6 48 9 29c1-9 14-16 30-20" /></svg>
    </span>
  );
}
/** 맞으면 파란 색연필 표시, 다르면 빨간 색연필 표시 */
export function PencilMark({ ok }: { ok: boolean }) {
  return (
    <svg className={cx('pmark', ok ? 'pmark-ok' : 'pmark-bad')} viewBox="0 0 24 24" width="22" height="22" role="img" aria-label={ok ? '일치' : '불일치'}>
      {ok ? <path d="M4.500 13.200c1.700 1.300 3 3.100 4 5.300C11 12 14.600 7.500 20 4.500" /> : <><path d="M5.500 6c4.500 3.300 9 7.600 13.200 12.300" /><path d="M18.300 5.200C13.500 9 9.300 13.300 5.700 18.800" /></>}
    </svg>
  );
}
/** 종결된 건에 찍는 결재 도장 */
export function Stamp({ top, main, bottom }: { top: string; main: string; bottom: string }) {
  return <span className="stamp" role="img" aria-label={`${top} ${main} ${bottom}`}><span>{top}</span><strong>{main}</strong><span>{bottom}</span></span>;
}

// ───────────── 비어 있음·오류·읽는 중 ─────────────
export function Empty({ title, children, action, icon }: { title: ReactNode; children?: ReactNode; action?: ReactNode; icon?: IconName }) {
  return <div className="empty">{icon && <Icon name={icon} size={26} />}<strong>{title}</strong>{children && <p>{children}</p>}{action}</div>;
}
export function Fail({ error, retry }: { error: ApiFail | Error; retry?: () => void }) {
  return <div className="empty fail" role="alert"><Icon name="warn" size={26} /><strong>{error.message}</strong>{retry && <Btn icon="refresh" onClick={retry}>다시 읽기</Btn>}</div>;
}
export function Skeleton({ lines = 4 }: { lines?: number }) {
  return <div className="skel" role="status" aria-label="읽는 중">{Array.from({ length: lines }, (_, i) => <i key={i} style={{ width: `${92 - ((i * 23) % 47)}%` }} />)}</div>;
}
/** 읽는 중·오류·내용을 한곳에서 가른다. 다시 읽을 때는 앞 내용을 흐리게 둔다 */
export function Load<T>({ q, children, lines }: { q: Query<T>; children: (data: T) => ReactNode; lines?: number }) {
  if (q.data !== undefined) return <div className={cx('load', q.loading && 'load-again')} aria-busy={q.loading || undefined}>{q.error && <Notice tone="bad">{q.error.message} 아래는 마지막으로 읽은 내용입니다.</Notice>}{children(q.data)}</div>;
  if (q.error) return <Fail error={q.error} retry={q.reload} />;
  return <Skeleton lines={lines} />;
}
export function Notice({ tone = 'info', children, action }: { tone?: 'info' | 'warn' | 'bad' | 'ok'; children: ReactNode; action?: ReactNode }) {
  return <div className={cx('notice', `notice-${tone}`)} role={tone === 'bad' ? 'alert' : undefined}><Icon name={tone === 'ok' ? 'check' : tone === 'info' ? 'info' : 'warn'} /><div>{children}</div>{action}</div>;
}

// ───────────── 글과 값 ─────────────
export function Kv({ items, className }: { items: { label: ReactNode; value: ReactNode; flag?: boolean }[]; className?: string }) {
  return <dl className={cx('kv', className)}>{items.map((x, i) => <div key={i} className={x.flag ? 'flag' : undefined}><dt>{x.label}</dt><dd>{x.value}</dd></div>)}</dl>;
}
export function Progress({ value, label }: { /** 0~1. 비우면 얼마나 남았는지 모르는 일 */ value?: number; label?: string }) {
  return (
    <div className="prog" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value == null ? undefined : Math.round(value * 100)} aria-label={label ?? '진행'}>
      <i className={value == null ? 'any' : undefined} style={value == null ? undefined : { width: `${Math.max(2, Math.min(100, value * 100))}%` }} />
    </div>
  );
}
/** 언어 모델이 쓴 글. 문단, 목록, 굵은 글씨만 알아본다(HTML은 그대로 글자로 보인다) */
export function Prose({ text }: { text: string }) {
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((p, i) => (p.startsWith('**') && p.length > 4 ? <strong key={i}>{p.slice(2, -2)}</strong> : p.startsWith('`') && p.length > 2 ? <code key={i}>{p.slice(1, -1)}</code> : p));
  const blocks: ReactNode[] = [];
  let list: { ol: boolean; items: string[] } | null = null;
  const flush = () => { if (list) { const L = list.ol ? 'ol' : 'ul'; const items = list.items; blocks.push(<L key={blocks.length}>{items.map((x, i) => <li key={i}>{inline(x)}</li>)}</L>); list = null; } };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const m = /^(?:([-*•])|(\d+)[.)])\s+(.*)$/.exec(line);
    if (m) { const ol = !!m[2]; if (list && (list as { ol: boolean }).ol !== ol) flush(); list ??= { ol, items: [] }; list.items.push(m[3]); continue; }
    flush();
    if (!line) continue;
    const h = /^#{1,4}\s+(.*)$/.exec(line);
    blocks.push(h ? <h4 key={blocks.length}>{inline(h[1])}</h4> : <p key={blocks.length}>{inline(line)}</p>);
  }
  flush();
  return <div className="prose">{blocks}</div>;
}

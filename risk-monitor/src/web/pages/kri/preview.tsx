// 저장하기 전에 새 기준으로 다시 세어 본 결과
import { useEffect, useRef, useState } from 'react';
import type { IndicatorPreview } from '../../../core/api/contract.ts';
import { dateKo, int, won } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { useSession } from '../../lib/session.tsx';
import { messageOf } from '../../lib/store.ts';
import { Notice, Skeleton, Tag, cx } from '../../ui/index.ts';
import './preview.css';

export interface Try { data: IndicatorPreview | null; error: string | null; busy: boolean }
/** 고치는 손이 멈추면 다시 센다. 늦게 온 답이 새 답을 덮지 않게 번호를 매긴다 */
export function usePreview(path: string, entity: string, patch: object | null): Try {
  const body = patch && JSON.stringify({ entity_code: entity, ...patch });
  const [st, setSt] = useState<Try>({ data: null, error: null, busy: false });
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    if (!body) { setSt({ data: null, error: null, busy: false }); return; }
    setSt((s) => ({ ...s, busy: true }));
    const t = setTimeout(() => {
      api.post<IndicatorPreview>(`${path}/preview`, JSON.parse(body)).then(
        (data) => { if (my === seq.current) setSt({ data, error: null, busy: false }); },
        (e: unknown) => { if (my === seq.current) setSt({ data: null, error: messageOf(e), busy: false }); },
      );
    }, 350);
    return () => clearTimeout(t);
  }, [path, body]);
  return st;
}

/** 무엇이 달라지는지 한마디로 */
export type Kind = 'exception' | 'metric' | 'ai';
export function say(kind: Kind, p: IndicatorPreview): string {
  if (kind === 'metric') return p.changed ? `법인 ${int(p.changed)}곳의 단계가 바뀝니다` : '단계가 바뀌는 법인이 없습니다';
  const [a, r] = [p.added ?? 0, p.removed ?? 0];
  return a && r ? `${int(a)}건이 새로 잡히고 ${int(r)}건이 빠집니다` : a ? `${int(a)}건이 새로 잡힙니다` : r ? `${int(r)}건이 빠집니다` : '잡히는 건이 그대로입니다';
}

export function PreviewBox({ kind, t }: { kind: Kind; t: Try }) {
  const { session } = useSession();
  const p = t.data;
  if (t.error) return <Notice tone="warn">{t.error}</Notice>;
  if (!p) return <div className="kr-try"><Skeleton lines={3} /></div>;
  const top = Math.max(p.before.count, p.after.count, 1);
  const unit = kind === 'metric' ? '곳' : '건';
  const bar = (label: string, x: { count: number; amount: number }, now: boolean) => (
    <div><dt>{label}</dt><dd><i className={now ? 'on' : undefined} style={{ width: `${(x.count / top) * 100}%` }} /></dd><dd><strong>{int(x.count)}{unit}</strong>{x.amount > 0 && <small>{won(x.amount)}</small>}</dd></div>
  );
  return (
    <section className={cx('kr-try', t.busy && 'load-again')} aria-label="미리 보기" aria-live="polite" aria-busy={t.busy}>
      <h3>{say(kind, p)}</h3>
      <p className="hint">{kind === 'metric' ? '마지막으로 끝난 달에 주의 이상인 법인 수입니다.' : '최근 90일 거래로 세었습니다. 이미 처리한 건도 들어 있습니다.'}</p>
      <dl className="kr-ab">{bar('지금 기준', p.before, false)}{bar('새 기준', p.after, true)}</dl>
      {p.sample.length > 0 && (
        <ul className="kr-sample">{p.sample.slice(0, 5).map((s, i) => (
          <li key={i} className={s.gone ? 'gone' : undefined}><span><strong>{s.title}</strong><small>{s.short_name}{kind !== 'metric' && `, ${dateKo(s.event_date, session.today)}`}</small></span>{s.fresh ? <Tag tone="blue">{kind === 'metric' ? '새로 벗어남' : '새로 잡힘'}</Tag> : s.gone && <Tag>빠짐</Tag>}</li>
        ))}</ul>
      )}
      {p.after.count > 5 && p.sample.length > 5 && <p className="hint">{kind === 'metric' ? `${int(p.after.count)}곳 가운데 5곳만 보였습니다.` : '달라지는 건부터 5건만 보였습니다.'}</p>}
    </section>
  );
}

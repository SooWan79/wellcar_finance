// 지금 점검: 켜 둔 지표와 AI 탐지기를 바로 돌리고 결과를 보인다. 기준이나 Pool을 바꾼 화면에서 함께 쓴다.
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { RunEvent, RunSummary } from '../../core/api/contract.ts';
import { dec, int, josa } from '../../core/format.ts';
import { api } from '../lib/api.ts';
import { href } from '../lib/router.ts';
import { useSession } from '../lib/session.tsx';
import { messageOf, refreshAll, store } from '../lib/store.ts';
import { Btn, Dialog, LinkBtn, Notice, Progress } from '../ui/index.ts';
import type { BtnProps } from '../ui/index.ts';

const resultText = (s: RunSummary): string => {
  const parts = [s.created && `새 알림 ${int(s.created)}건`, s.reopened && `다시 열린 알림 ${int(s.reopened)}건`, s.resolved > s.lost && `저절로 닫힌 알림 ${int(s.resolved - s.lost)}건`, s.lost && `가리키던 자료가 없어져 닫힌 알림 ${int(s.lost)}건`].filter(Boolean);
  return parts.length ? `${parts.join(', ')}이 있습니다.` : '새로 생기거나 사라진 알림이 없습니다.';
};

const both = (n: { indicators: number; detectors: number }): string => [n.indicators && `지표 ${int(n.indicators)}개`, n.detectors && `AI 탐지기 ${int(n.detectors)}개`].filter(Boolean).join('와 ');
/** 실제로 돈 지표와 걸린 시간. 켜 두었지만 자료가 없어 돌지 않은 것은 따로 말한다 */
export function ranText(s: RunSummary): string {
  const [ran, idle] = [both(s), both(s.idle)];
  return [ran && `${ran}를 돌리는 데 ${dec(s.ms / 1000)}초 걸렸습니다.`, idle && `자료가 없어 돌지 않은 ${idle}가 있습니다.`].filter(Boolean).join(' ') || '켜 둔 지표가 없습니다.';
}

/** codes를 비우면 지금 고른 법인 범위에서 돌린다 */
export function RunDialog({ open, onClose, codes, why, title }: { open: boolean; onClose: () => void; codes?: string[]; /** 무엇을 바꿔서 다시 점검하는지 */ why?: ReactNode; /** 점검을 권하는 창이면 방금 한 일 */ title?: string }) {
  const { session, scope, scopeLabel, nameOf } = useSession();
  const [p, setP] = useState<{ done: number; total: number; label: string } | null>(null);
  const [end, setEnd] = useState<RunSummary | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  const target = codes ?? (scope === 'ALL' ? undefined : session.entities.filter((e) => e.path.includes(scope)).map((e) => e.entity_code));
  const where = codes ? codes.map(nameOf).slice(0, 3).join(', ') + (codes.length > 3 ? ` 외 ${codes.length - 3}곳` : '') : scopeLabel;
  // 준비 중인 법인은 함께 골라도 점검하지 않으므로 끝난 뒤에 알린다
  const waiting = session.entities.filter((e) => e.status === '준비' && (!target || target.includes(e.entity_code)));
  const close = () => { onClose(); setEnd(null); setFail(null); };
  const run = async () => {
    setFail(null); setEnd(null); setP({ done: 0, total: 1, label: '자료를 준비하는 중' });
    stop.current = new AbortController();
    try {
      let last: RunSummary | null = null;
      await api.stream<RunEvent>('/api/runs', { codes: target }, (e) => {
        if (e.t === 'progress') setP(e);
        if (e.t === 'done') last = e.summary;
        if (e.t === 'error') throw new Error(e.message);
      }, stop.current.signal);
      if (last) setEnd(last);
      refreshAll();
    } catch (e) { setFail(messageOf(e)); } finally { setP(null); }
  };
  return (
    <Dialog open={open} onClose={close} busy={!!p} size="sm" title={end ? '점검을 마쳤습니다' : p ? '점검하고 있습니다' : title ?? '지금 점검하기'} sub={end || p || title ? undefined : where}
      foot={p ? null : end ? <><Btn onClick={close}>닫기</Btn>{(end.created > 0 || end.reopened > 0) && <LinkBtn kind="primary" href={href('alerts', { status: 'open', sort: 'recent' })}>새 알림 보기</LinkBtn>}</> : <><Btn onClick={close}>{title ? '나중에' : '그만두기'}</Btn><Btn kind="primary" icon="play" onClick={() => void run()}>{title ? '지금 점검' : '점검 시작'}</Btn></>}>
      {fail && <Notice tone="bad">{fail}</Notice>}
      {end?.error && <Notice tone="warn">{end.error}</Notice>}
      {p ? <div className="run-now"><p>{p.label}</p><Progress value={p.done / Math.max(1, p.total)} /></div>
        : end ? <p>{resultText(end)} {ranText(end)}{waiting.length > 0 && ` 운영을 시작하지 않은 ${waiting.length > 1 ? `법인 ${int(waiting.length)}곳은` : josa(waiting[0].short_name, '은', '는')} 점검하지 않았습니다.`}</p>
        : <p className="dlg-text">{why ?? '리스크 Pool에 담긴 지표와 AI 탐지기를 지금 자료로 다시 돌립니다. 이미 처리한 알림은 그대로 둡니다.'}</p>}
    </Dialog>
  );
}
/** 누르면 사라지는 단추(운영 시작)를 누른 뒤처럼 점검 단추를 둘 자리가 없을 때 창으로 권한다. 창은 틀에 하나만 둔다 */
const offered = store<{ codes: string[]; title: string; why: ReactNode } | null>(null);
export const offerRun = (codes: string[], title: string, why: ReactNode): void => offered.set({ codes, title, why });
export function RunHost() {
  const a = offered.use();
  // 닫히는 동안에도 글이 바뀌지 않게 마지막 것을 둔다
  const last = useRef(a);
  if (a) last.current = a;
  return <RunDialog open={!!a} onClose={() => offered.set(null)} codes={last.current?.codes} why={last.current?.why} title={last.current?.title} />;
}

export function RunButton({ codes, why, kind, size, children = '지금 점검' }: { codes?: string[]; why?: ReactNode; kind?: BtnProps['kind']; size?: 'md' | 'sm'; children?: ReactNode }) {
  const { can } = useSession();
  const [open, setOpen] = useState(false);
  if (!can('run')) return null;
  return <><Btn kind={kind} size={size} icon="play" onClick={() => setOpen(true)}>{children}</Btn><RunDialog open={open} onClose={() => setOpen(false)} codes={codes} why={why} /></>;
}

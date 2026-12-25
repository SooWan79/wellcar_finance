// 심층 분석 화면이 함께 쓰는 글과 작은 계산
import type { ReactNode } from 'react';
import type { AgentEvidence, AgentReport } from '../../../core/api/contract.ts';
import { dec, won } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { currentRoute, go, href } from '../../lib/router.ts';
import { refreshAll, store, toast } from '../../lib/store.ts';
import { Circle } from '../../ui/index.ts';
import { runner } from './job.ts';

export const MAX_GOAL = 1000;
/** 적던 목표. 보고서를 보고 돌아와도 남아 있게 한다 */
export const goalText = store('');

export const agentJob = runner<AgentReport>('/api/agent', {
  result: (e) => (e.t === 'report' ? e.report : null),
  finish: (r) => {
    goalText.set('');
    refreshAll();
    if (currentRoute().page === 'agent') go('report', {}, r.id);
    else toast('심층 분석 보고서가 나왔습니다.', 'ok', { label: '보고서 보기', run: () => go('report', {}, r.id) });
  },
  discard: (r) => api.del(`/api/agent/reports/${r.id}`),
  cut: '조사가 도중에 끊겼습니다. 다시 시작해 주세요.',
});

export const speed = (ms: number): string => (ms < 100 ? '0.1초 안에' : `${dec(ms / 1000)}초`);
export const drawable = (e: AgentEvidence): boolean => !!e.data.chart && e.data.chart.type !== 'table' && e.data.result.rows.length > 1;

/** 첫 문장에서 가장 중요한 숫자(발견한 금액, 없으면 건수나 점수) 하나에 동그라미를 친다 */
export function marked(text: string, amounts: (number | null)[]): ReactNode {
  const hit = amounts.map((a) => (a == null ? '' : won(a))).find((s) => s && text.includes(s)) ?? /\d[\d,.]*(?:건|점|배|%|일 만)/.exec(text)?.[0];
  if (!hit) return text;
  const at = text.indexOf(hit);
  return <>{text.slice(0, at)}<Circle>{hit}</Circle>{text.slice(at + hit.length)}</>;
}
/** 글에 나온 알림 번호를 누를 수 있게 한다 */
export const withAlerts = (text: string): ReactNode => text.split(/(A-\d{4,})/).map((p, i) => (i % 2 ? <a key={i} href={href('alert', {}, p)}>{p}</a> : p));

export interface Placed { main: AgentEvidence | null; rest: AgentEvidence[] }
/** 발견마다 바로 보일 근거 하나를 고른다. 차트를 먼저 고르고, 앞의 발견에서 펼친 것은 되풀이하지 않는다 */
export function place(r: AgentReport): { of: Placed[]; left: AgentEvidence[] } {
  const by = new Map(r.evidence.map((e) => [e.id, e]));
  const used = new Set<string>();
  const of = r.findings.map((f) => {
    const list = [...new Set(f.evidence)].map((id) => by.get(id)).filter((e): e is AgentEvidence => !!e);
    const fresh = list.filter((e) => !used.has(e.id));
    const main = fresh.find(drawable) ?? fresh[0] ?? null;
    if (main) used.add(main.id);
    return { main, rest: list.filter((e) => e !== main) };
  });
  const cited = new Set(r.findings.flatMap((f) => f.evidence));
  return { of, left: r.evidence.filter((e) => !cited.has(e.id)) };
}

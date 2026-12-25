// 한 회사 Pool의 조건. 지도, 업무별 막대, 목록이 같은 함수로 걸러진다.
import type { PoolItem } from '../../../core/api/contract.ts';

export const SIZE = 20;
export interface Filter { off: boolean; view: 'current' | 'inherent'; at: string; level: string; process: string; way: string; owner: string; q: string; sort: string; page: number }
export function readFilter(p: URLSearchParams): Filter {
  const s = (k: string) => p.get(k) ?? '';
  return { off: s('state') === 'off', view: s('view') === 'inherent' ? 'inherent' : 'current', at: /^[1-5]x[1-5]$/.test(s('at')) ? s('at') : '', level: /^[0-3]$/.test(s('level')) ? s('level') : '', process: s('process'), way: s('way'), owner: s('owner'), q: s('q'), sort: s('sort') || 'current', page: Math.max(1, Math.floor(Number(s('page'))) || 1) };
}
/** 지도에서의 자리. 현재 점수는 발생가능성만 바꾸므로 영향으로 나누면 지금의 발생가능성이 나온다 */
export const spot = (x: PoolItem, view: Filter['view']): [likelihood: number, impact: number] => [view === 'inherent' ? x.likelihood : Math.round(x.current / x.impact), x.impact];

export function matches(x: PoolItem, f: Filter, skip: ('at' | 'process' | 'way')[] = []): boolean {
  if ((x.status === '제외') !== f.off) return false;
  if (f.at && !skip.includes('at') && spot(x, f.view).join('x') !== f.at) return false;
  if (f.level && x.level !== Number(f.level)) return false;
  if (f.process && !skip.includes('process') && x.risk.process !== f.process) return false;
  if (f.way && !skip.includes('way') && (f.way === 'auto' ? x.coverage === 'manual' : x.coverage !== f.way)) return false;
  if (f.owner && (x.owner_id ?? 'none') !== f.owner) return false;
  const text = [x.risk.id, x.risk.name, x.risk.statement, x.risk.subprocess, x.note ?? '', ...x.indicators.map((i) => i.name)].join(' ').toLowerCase();
  return !f.q.trim() || f.q.trim().toLowerCase().split(/\s+/).every((w) => text.includes(w));
}
export function sorted(list: PoolItem[], sort: string): PoolItem[] {
  if (sort === 'current') return list; // 서버가 현재 점수 순으로 준다
  return [...list].sort((a, b) => (sort === 'name' ? a.risk.name.localeCompare(b.risk.name, 'ko') : sort === 'open' ? b.open - a.open : sort === 'rise' ? (b.current - b.inherent) - (a.current - a.inherent) : b.inherent - a.inherent) || b.current - a.current);
}

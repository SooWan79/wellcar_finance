// 한 회사 Pool의 조건. 지도, 업무별 막대, 목록이 같은 함수로 걸러진다.
import type { PoolItem, PoolView } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';

export const SIZE = 20;
export interface Filter { off: boolean; view: 'current' | 'inherent'; at: string; level: string; process: string; way: string; owner: string; q: string; sort: string; page: number }
export function readFilter(p: URLSearchParams): Filter {
  const s = (k: string) => p.get(k) ?? '';
  return { off: s('state') === 'off', view: s('view') === 'inherent' ? 'inherent' : 'current', at: /^[1-5]x[1-5]$/.test(s('at')) ? s('at') : '', level: /^[0-3]$/.test(s('level')) ? s('level') : '', process: s('process'), way: s('way'), owner: s('owner'), q: s('q'), sort: s('sort') || 'current', page: Math.max(1, Math.floor(Number(s('page'))) || 1) };
}
/** 지도에서의 자리. 현재 점수는 발생가능성만 바꾸므로 영향으로 나누면 지금의 발생가능성이 나온다 */
export const spot = (x: PoolItem, view: Filter['view']): [likelihood: number, impact: number] => [view === 'inherent' ? x.likelihood : Math.round(x.current / x.impact), x.impact];

/** 점검 방식 조건. auto에는 일부만 도는 것이, waiting에는 무엇을 기다리든 모두 들어가 요약의 수와 같다 */
const inWay = (x: PoolItem, way: string): boolean => (way === 'auto' ? ['auto', 'partial'] : way === 'waiting' ? ['start', 'data'] : [way]).includes(x.coverage);

/** 첫머리에서 점검 방식을 말하는 문장. 저절로 돌지 않는 까닭이 다르면 할 일도 달라 나누어 센다 */
export function waysText(items: PoolItem[]): string {
  const n = (c: PoolItem['coverage']) => items.filter((x) => x.status === '적용' && x.coverage === c).length;
  const [start, data, manual] = [n('start'), n('data'), n('manual')];
  const hand = `${int(manual)}개는 사람이 직접 평가해야 합니다.`;
  if (!start && !data) return manual ? hand : '모두 지표로 날마다 점검합니다.';
  const wait = start && data ? `${int(start)}개는 운영을 시작하면, ${int(data)}개는 자료를 더 연결하면` : start ? `${int(start)}개는 운영을 시작하면` : `${int(data)}개는 자료를 연결하면`;
  return manual ? `${wait} 저절로 점검하고, ${hand}` : `${wait} 저절로 점검합니다.`;
}

/** 운영을 시작하면 바로 도는 것이 있는 준비 법인. 휴일이나 계정과목은 처음부터 들어 있어, 자료가 있는지로 보면 받은 것이 없어도 시작하라고 하게 된다 */
export const canStart = (v: Pick<PoolView, 'entity' | 'items'>): boolean => v.entity.status === '준비' && v.items.some((x) => x.status === '적용' && x.coverage === 'start');

/** 추천 창에서 고른 것을 무엇으로 점검하게 되는지. 담은 뒤 첫머리에서 말하는 수와 이어진다 */
export const pickedText = (auto: number, manual: number): string => (!manual ? '모두 지표로 점검합니다.' : !auto ? '모두 사람이 평가합니다.' : `${int(auto)}개는 지표로 점검하고, ${int(manual)}개는 사람이 평가합니다.`);

export function matches(x: PoolItem, f: Filter, skip: ('at' | 'process' | 'way')[] = []): boolean {
  if ((x.status === '제외') !== f.off) return false;
  if (f.at && !skip.includes('at') && spot(x, f.view).join('x') !== f.at) return false;
  if (f.level && x.level !== Number(f.level)) return false;
  if (f.process && !skip.includes('process') && x.risk.process !== f.process) return false;
  if (f.way && !skip.includes('way') && !inWay(x, f.way)) return false;
  if (f.owner && (x.owner_id ?? 'none') !== f.owner) return false;
  const text = [x.risk.id, x.risk.name, x.risk.statement, x.risk.subprocess, x.note ?? '', ...x.indicators.map((i) => i.name)].join(' ').toLowerCase();
  return !f.q.trim() || f.q.trim().toLowerCase().split(/\s+/).every((w) => text.includes(w));
}
export function sorted(list: PoolItem[], sort: string): PoolItem[] {
  if (sort === 'current') return list; // 서버가 현재 점수 순으로 준다
  return [...list].sort((a, b) => (sort === 'name' ? a.risk.name.localeCompare(b.risk.name, 'ko') : sort === 'open' ? b.open - a.open : sort === 'rise' ? (b.current - b.inherent) - (a.current - a.inherent) : b.inherent - a.inherent) || b.current - a.current);
}

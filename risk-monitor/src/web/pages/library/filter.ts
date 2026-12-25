// 라이브러리의 조건. 모두 주소에 두고, 표와 매트릭스와 건수가 같은 함수로 걸러진다.
import type { LibraryRisk } from '../../../core/types.ts';
import type { Places } from './places.ts';

export const SIZE = 20;
export const MARKS = ['auto', 'manual', 'overseas', 'custom', 'new'] as const;
export type Mark = (typeof MARKS)[number];
export interface Filter { industry: string; only: boolean; chain: string; process: string; type: string; q: string; is: Mark[]; to: string; /** 담을 회사가 해외법인인지. 회사를 정하지 않았으면 null */ abroad: boolean | null; sort: string; page: number }

export function readFilter(p: URLSearchParams): Filter {
  const s = (k: string) => p.get(k) ?? '';
  return { industry: s('industry'), only: s('only') === '1', chain: s('chain'), process: s('process'), type: s('type'), q: s('q'), is: s('is').split(',').filter((x): x is Mark => (MARKS as readonly string[]).includes(x)), to: s('to'), abroad: null, sort: s('sort') || 'score', page: Math.max(1, Math.floor(Number(s('page'))) || 1) };
}
export const inherent = (r: LibraryRisk): number => r.likelihood * r.impact;
export const linkCount = (r: LibraryRisk): number => r.indicators.length + r.detectors.length;
/** 고른 업종의 것과 전 산업 공통을 함께 본다. '공통 빼기'를 켜면 그 업종 것만 남는다 */
export const inIndustry = (r: LibraryRisk, industry: string, only: boolean): boolean => !industry || (r.industries as string[]).includes(industry) || (!only && r.industries.includes('COMMON'));

type Key = 'industry' | 'chain' | 'process' | 'type' | 'q' | 'is';
/** skip에 적은 조건은 보지 않는다. 고르는 칸 옆의 건수를 셀 때 쓴다 */
export function matches(r: LibraryRisk, f: Filter, places: Places | undefined, skip: Key[] = []): boolean {
  const use = (k: Key) => !skip.includes(k);
  if (use('industry') && !inIndustry(r, f.industry, f.only)) return false;
  if (use('chain') && f.chain && !(r.chains as string[]).includes(f.chain)) return false;
  if (use('process') && f.process && r.process !== f.process) return false;
  if (use('type') && f.type && r.type !== f.type) return false;
  if (use('is')) {
    if (f.is.includes('auto') && !linkCount(r)) return false;
    if (f.is.includes('manual') && linkCount(r)) return false;
    if (f.is.includes('overseas') && !r.overseas) return false;
    if (f.is.includes('custom') && !r.custom) return false;
    // 담을 만한 것: 아직 없고, 국내 법령이나 해외 사정 때문에 맞지 않는 것이 아닌 것
    if (f.is.includes('new') && f.to && (places?.get(r.id)?.on.includes(f.to) || (f.abroad ? r.domestic : f.abroad === false && r.overseas))) return false;
  }
  if (use('q') && f.q.trim()) {
    const text = [r.id, r.name, r.statement, r.subprocess, ...r.causes, ...r.impacts, ...r.regulations].join(' ').toLowerCase();
    if (!f.q.trim().toLowerCase().split(/\s+/).every((w) => text.includes(w))) return false;
  }
  return true;
}
export function sorted(list: LibraryRisk[], sort: string, places: Places | undefined): LibraryRisk[] {
  const used = (r: LibraryRisk) => places?.get(r.id)?.on.length ?? 0;
  return [...list].sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name, 'ko') : sort === 'used' ? used(b) - used(a) || inherent(b) - inherent(a) : inherent(b) - inherent(a) || linkCount(b) - linkCount(a)) || a.id.localeCompare(b.id));
}

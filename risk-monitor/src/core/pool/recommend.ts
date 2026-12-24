// 법인 특성에 맞는 리스크를 라이브러리에서 골라 준다. 왜 골랐는지 이유를 함께 남긴다.
import { INDUSTRY_NAME } from '../library/axes.ts';
import type { Entity, LibraryRisk } from '../types.ts';

export interface Scored { risk: LibraryRisk; score: number; reasons: string[]; mandatory: boolean }

/** 추천으로 보여 주는 최소 점수 */
export const RECOMMEND_CUT = 45;

export function scoreRisk(e: Pick<Entity, 'industry' | 'entity_type' | 'country' | 'country_name'>, r: LibraryRisk): Scored {
  const reasons: string[] = [];
  let score = 0;
  const common = r.industries.includes('COMMON');
  const fit = r.industries.includes(e.industry);
  if (fit) { score += 40; reasons.push(`${INDUSTRY_NAME[e.industry]} 업종의 주요 리스크`); }
  else if (common) { score += 28; reasons.push('업종과 관계없이 점검하는 리스크'); }
  const overseas = e.entity_type === 'OVERSEAS';
  if (r.domestic && e.country !== 'KR') return { risk: r, score: 0, reasons: ['국내 법인에만 해당'], mandatory: false };
  if (r.overseas) {
    if (overseas) { score += 25; reasons.push(`해외법인(${e.country_name})에서 자주 생기는 유형`); } else score -= 25;
  }
  if (!fit && !common) return { risk: r, score: Math.max(0, score), reasons, mandatory: false };
  const inherent = r.likelihood * r.impact;
  score += inherent;
  if (inherent >= 15) reasons.push(`고유위험 ${inherent}점(발생가능성 ${r.likelihood}, 영향 ${r.impact})`);
  const auto = r.indicators.length + r.detectors.length;
  if (auto) { score += 8; reasons.push(`지표 ${auto}개로 바로 상시 점검 가능`); }
  if (r.type === '부정') { score += 4; reasons.push('부정 위험'); }
  return { risk: r, score: Math.min(100, score), reasons, mandatory: (common || fit) && inherent >= 16 };
}

export function recommendFor(e: Entity, risks: LibraryRisk[]): Scored[] {
  return risks.map((r) => scoreRisk(e, r)).filter((s) => s.score >= RECOMMEND_CUT).sort((a, b) => b.score - a.score || a.risk.id.localeCompare(b.risk.id));
}

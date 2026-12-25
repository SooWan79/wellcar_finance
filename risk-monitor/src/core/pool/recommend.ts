// 법인 특성에 맞는 리스크를 라이브러리에서 골라 준다. 왜 골랐는지 이유를 함께 남긴다.
import { INDUSTRY_NAME } from '../library/axes.ts';
import type { Entity, IndustryCode, LibProcessCode, LibraryRisk } from '../types.ts';

export interface Scored { risk: LibraryRisk; score: number; reasons: string[]; mandatory: boolean }

/** 추천 목록에 넣는 최소 점수. 지표가 없어 사람이 평가하는 항목도 후보로 보이도록 낮게 잡았다 */
export const RECOMMEND_CUT = 38;
/** 이 점수부터는 '권장', 아래는 '골라 담을 것'으로 나눠 보여 준다 */
export const STRONG_CUT = 55;

/** 업종에 보통 없는 업무. 전 산업 공통 리스크라도 이 업무의 것은 권하지 않는다(지주회사에 재고, 물류회사에 연구개발). 필요하면 라이브러리에서 직접 담는다 */
const NOT_THEIRS: Partial<Record<IndustryCode, LibProcessCode[]>> = {
  HOLD: ['O2C', 'INV', 'EHS', 'RND', 'CSV', 'LOG'],
  FIN: ['INV', 'EHS', 'RND', 'CSV', 'LOG'],
  IT: ['INV', 'EHS', 'CSV', 'LOG'],
  RETAIL: ['RND'],
  LOGIS: ['RND', 'CSV'],
};

export function scoreRisk(e: Pick<Entity, 'industry' | 'entity_type' | 'country' | 'country_name'>, r: LibraryRisk): Scored {
  const reasons: string[] = [];
  let score = 0;
  const common = r.industries.includes('COMMON');
  const fit = r.industries.includes(e.industry);
  if (fit) { score += 40; reasons.push(`${INDUSTRY_NAME[e.industry]} 업종의 주요 리스크`); }
  else if (common) { score += 28; reasons.push('업종과 관계없이 점검하는 리스크'); }
  const overseas = e.entity_type === 'OVERSEAS';
  if (r.domestic && e.country !== 'KR') return { risk: r, score: 0, reasons: ['국내 법인에만 해당'], mandatory: false };
  if (!fit && NOT_THEIRS[e.industry]?.includes(r.process)) return { risk: r, score: 0, reasons: [`${INDUSTRY_NAME[e.industry]} 업종에 드문 업무`], mandatory: false };
  // 본사는 해외법인을 관리하는 쪽이라 자회사 관리 리스크를 함께 봐야 한다
  const supervises = e.entity_type === 'HQ' && r.process === 'SUB';
  if (r.overseas) {
    if (overseas) { score += 25; reasons.push(`해외법인(${e.country_name})에서 자주 생기는 유형`); }
    else if (supervises) { score += 10; reasons.push('해외법인을 관리하는 본사가 함께 볼 리스크'); }
    else score -= 25;
  }
  if (!fit && !common) return { risk: r, score: Math.max(0, score), reasons, mandatory: false };
  const inherent = r.likelihood * r.impact;
  score += inherent;
  if (inherent >= 15) reasons.push(`고유위험 ${inherent}점(발생가능성 ${r.likelihood}, 영향 ${r.impact})`);
  const auto = r.indicators.length + r.detectors.length;
  if (auto) { score += 8; reasons.push(`연결된 지표 ${auto}개로 상시 점검 가능`); }
  if (r.type === '부정') { score += 4; reasons.push('부정 위험'); }
  return { risk: r, score: Math.min(100, score), reasons, mandatory: inherent >= 16 && (!r.overseas || overseas || supervises) };
}

export function recommendFor(e: Entity, risks: LibraryRisk[]): Scored[] {
  return risks.map((r) => scoreRisk(e, r)).filter((s) => s.mandatory || s.score >= RECOMMEND_CUT).sort((a, b) => b.score - a.score || a.risk.id.localeCompare(b.risk.id));
}

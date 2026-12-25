// 데모 법인의 리스크 Pool. 추천 화면이 미리 골라 두는 것(꼭 필요한 것과 저절로 점검하는 것)을 담고, 사람이 평가할 것을 점수 순으로 더한다.
import type { Db } from '../db/types.ts';
import type { Entity, LibProcessCode, LibraryRisk } from '../types.ts';
import { allRisks } from '../library/index.ts';
import { RECOMMEND_CUT, scoreRisk } from '../pool/recommend.ts';
import type { Scored } from '../pool/recommend.ts';
import { addDays } from '../time.ts';
import { LIVE_EVENTS, SCENARIOS } from './scenarios.ts';

/** 이어진 지표가 없어 사람이 평가하는 항목의 수. 업종이 복잡하고 현지 사정을 따로 살펴야 할수록 많다. 준비 중인 법인(IN14)은 비워 둔다 */
const BY_HAND: Record<string, number> = { HQ01: 5, KR10: 11, KR20: 8, KR30: 11, KR40: 9, KR50: 9, KR60: 6, VN11: 13, CN12: 12, US13: 8, DE21: 7, ID61: 8 };

/** 업종으로는 있을 법하지만 이 법인은 하지 않아 견줄 자료가 나오지 않는 업무 */
const NO_WORK: Record<string, LibProcessCode[]> = { KR40: ['EHS'], US13: ['EHS'], DE21: ['EHS'] };

/** 추천에 있지만 담지 않은 항목. 판매법인에는 공장 이야기가 맞지 않는다. 전자 아메리카의 R-SUB-05는 데모에서 담아 보라고 남겼다(담고 점검하면 AI가 매출총이익률 급락을 새로 찾는다) */
const LEFT: Record<string, string[]> = { US13: ['R-SUB-05', 'R-CSV-03', 'R-FAM-03', 'R-ITG-09'], DE21: ['R-ITG-09'] };

/** 추천됐지만 이 회사에는 맞지 않아 뺀 항목과 그 까닭 */
const EXCLUDED: Record<string, [string, string][]> = {
  HQ01: [['R-P2P-12', '물건을 만들거나 팔지 않아 끊기면 안 되는 핵심 품목이 없습니다.'], ['R-MKT-02', '그룹 광고는 계열사가 저마다 냅니다. 브랜드 광고를 시작하면 다시 넣기로 했습니다.']],
  KR10: [['R-RND-02', '지금 수행하는 정부 과제가 없습니다. 과제를 따면 다시 넣기로 했습니다.']],
  KR20: [['R-TRY-07', '파생상품을 거래하지 않습니다.']],
  KR30: [['R-O2C-06', '발주처와 공사 도급 계약을 맺고 일해서 신규 고객 외상 판매가 없습니다.']],
  KR40: [['R-LOG-01', '직접 수입하지 않고 국내 수입사에서 사 옵니다.']],
  KR50: [['R-LOG-07', '저온 보관 품목을 취급하지 않습니다.']],
  KR60: [['R-MKT-02', '기업 고객만 상대해 소비자 광고를 하지 않습니다.']],
  VN11: [['R-RND-01', '설계와 연구는 본사가 맡아 현지에는 자료가 없습니다.']],
  US13: [['R-INV-04', '판매법인이라 생산하지 않습니다.'], ['R-EHS-05', '생산 시설이 없습니다.'], ['R-TRY-09', '미국은 해외 송금을 막는 규제가 없어 자금이 묶일 일이 없습니다.']],
  DE21: [['R-TRY-09', '유로 지역은 해외 송금을 막는 규제가 없어 자금이 묶일 일이 없습니다.']],
  ID61: [['R-MKT-02', '기업 고객만 상대해 소비자 광고를 하지 않습니다.']],
};

/** 회사 사정에 맞춰 라이브러리 점수를 고친 항목 */
const ADJUSTED: Record<string, { risk: string; likelihood?: number; impact?: number; note: string }[]> = {
  VN11: [{ risk: 'R-P2P-01', likelihood: 4, note: '올해 그룹 안에서 비슷한 사기 메일이 두 번 있어 발생가능성을 한 단계 올렸습니다.' }],
  CN12: [{ risk: 'R-INV-02', likelihood: 4, note: '작년 연말 실사 차이가 그룹에서 가장 커서 발생가능성을 올렸습니다.' }],
  US13: [{ risk: 'R-O2C-01', likelihood: 4, note: '총판 두 곳의 비중이 커서 분기 말에 매출이 몰리기 쉽습니다.' }],
  ID61: [{ risk: 'R-P2P-08', likelihood: 4, note: '현지 거래처 심사 절차가 아직 자리 잡지 않았습니다.' }],
  KR20: [{ risk: 'R-EHS-06', likelihood: 3, note: '지난해 배관 누출이 한 번 있어 발생가능성을 올렸습니다.' }],
  KR30: [{ risk: 'R-P2P-04', likelihood: 5, note: '현장마다 급히 발주하는 일이 많아 발생가능성을 올렸습니다.' }],
  KR40: [{ risk: 'R-CRD-01', impact: 3, note: '작년 내부감사에서 지적받은 항목이라 영향을 한 단계 올렸습니다.' }],
  KR60: [{ risk: 'R-HRM-10', likelihood: 3, note: '배차 시스템이 휴식 시간을 지키지 않은 배차를 막고 있어 발생가능성을 낮췄습니다.' }],
};

const covers = (r: LibraryRisk): string[] => [...r.indicators, ...r.detectors];

/** 이 법인의 이야기에 나오는 지표와 탐지기 */
function planted(entity: string): Set<string> {
  return new Set([...SCENARIOS.flatMap((s) => s.plants), ...LIVE_EVENTS].filter((p) => p.entity === entity).map((p) => p.indicator));
}

/** 한 법인에 담을 항목을 고른다 */
export function pickPool(e: Entity, risks: LibraryRisk[]): Scored[] {
  const out = new Set((EXCLUDED[e.entity_code] ?? []).map(([id]) => id));
  const ranked = risks.filter((r) => !out.has(r.id)).map((r) => scoreRisk(e, r)).filter((s) => s.score > 0).sort((a, b) => b.score - a.score || a.risk.id.localeCompare(b.risk.id));
  const skip = (r: LibraryRisk): boolean => !!NO_WORK[e.entity_code]?.includes(r.process) || !!LEFT[e.entity_code]?.includes(r.id);
  const picked = new Map(ranked.filter((s) => s.mandatory || (s.score >= RECOMMEND_CUT && covers(s.risk).length && !skip(s.risk))).map((s) => [s.risk.id, s]));
  const on = new Set([...picked.values()].flatMap((s) => covers(s.risk)));
  // 이야기에 나오는 지표가 추천에 들지 않은 리스크에만 이어져 있으면 그것도 담는다
  for (const id of planted(e.entity_code)) {
    if (on.has(id)) continue;
    const best = ranked.find((s) => covers(s.risk).includes(id));
    if (!best) throw new Error(`${e.entity_code}: ${id} 지표를 켤 리스크가 라이브러리에 없습니다`);
    picked.set(best.risk.id, best);
    for (const x of covers(best.risk)) on.add(x);
  }
  let hand = [...picked.values()].filter((s) => !covers(s.risk).length).length;
  for (const s of ranked) {
    if (hand >= (BY_HAND[e.entity_code] ?? 8)) break;
    if (covers(s.risk).length || picked.has(s.risk.id) || skip(s.risk)) continue;
    picked.set(s.risk.id, s);
    hand += 1;
  }
  return ranked.filter((s) => picked.has(s.risk.id));
}

export function seedPools(sys: Db, mart: Db, o: { now: string; owners?: Record<string, string> }): void {
  const risks = allRisks(sys);
  const today = o.now.slice(0, 10);
  const rows: (string | number | null)[][] = [];
  for (const [i, e] of mart.all<Entity>("SELECT * FROM entities WHERE status = '운영' ORDER BY entity_code").entries()) {
    const owner = o.owners?.[e.entity_code] ?? null;
    // 법인을 하나씩 차례로 셋팅한 모습. 점수를 고치거나 뺀 것은 며칠 뒤 검토하면서 한 일이다
    const added = `${addDays(today, -210 + i * 9)} 14:${String(10 + i * 3)}:00`;
    const reviewed = `${addDays(added.slice(0, 10), 6)} 10:20:00`;
    const adjust = new Map((ADJUSTED[e.entity_code] ?? []).map((a) => [a.risk, a]));
    for (const s of pickPool(e, risks)) {
      const a = adjust.get(s.risk.id);
      rows.push([e.entity_code, s.risk.id, '적용', a?.likelihood ?? s.risk.likelihood, a?.impact ?? s.risk.impact, owner, a?.note ?? null, '추천', s.reasons.slice(0, 2).join(', '), 'risk', added, a ? reviewed : added]);
    }
    for (const [id, note] of EXCLUDED[e.entity_code] ?? []) {
      const r = risks.find((x) => x.id === id);
      if (r) rows.push([e.entity_code, id, '제외', r.likelihood, r.impact, owner, note, '추천', scoreRisk(e, r).reasons.slice(0, 2).join(', '), 'risk', added, reviewed]);
    }
  }
  sys.insertMany('pool_items', ['entity_code', 'risk_id', 'status', 'likelihood', 'impact', 'owner_id', 'note', 'source', 'reason', 'added_by', 'added_at', 'updated_at'], rows);
}

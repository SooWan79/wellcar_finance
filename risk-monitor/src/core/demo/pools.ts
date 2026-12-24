// 데모 법인의 리스크 Pool. 추천에서 골라 담되, 심어 둔 이야기의 지표가 그 법인에서 켜지도록 필요한 항목을 먼저 넣는다.
import type { Db } from '../db/types.ts';
import type { Entity, LibraryRisk } from '../types.ts';
import { allRisks } from '../library/index.ts';
import { scoreRisk } from '../pool/recommend.ts';
import type { Scored } from '../pool/recommend.ts';
import { addDays } from '../time.ts';
import { LIVE_EVENTS, SCENARIOS } from './scenarios.ts';

/** 법인마다 담는 항목 수. 거래가 많고 업종이 복잡할수록 많다. 준비 중인 법인(IN14)은 비워 둔다 */
const SIZE: Record<string, number> = { HQ01: 36, KR10: 54, KR20: 50, KR30: 54, KR40: 48, KR50: 48, KR60: 44, VN11: 50, CN12: 46, US13: 40, DE21: 38, ID61: 40 };

/** 추천됐지만 이 회사에는 맞지 않아 뺀 항목과 그 까닭 */
const EXCLUDED: Record<string, [string, string][]> = {
  HQ01: [['R-O2C-03', '매출이 계열사 용역과 브랜드 사용료뿐이라 외상 한도를 관리할 거래가 없습니다.'], ['R-INV-02', '재고를 보유하지 않습니다.'], ['R-EHS-04', '도급으로 맡기는 현장 작업이 없습니다.']],
  KR10: [['R-RND-02', '지금 수행하는 정부 과제가 없습니다. 과제를 따면 다시 넣기로 했습니다.']],
  KR20: [['R-TRY-07', '파생상품을 거래하지 않습니다.']],
  KR30: [['R-O2C-06', '발주처와 공사 도급 계약을 맺고 일해서 신규 고객 외상 판매가 없습니다.']],
  KR40: [['R-LOG-01', '직접 수입하지 않고 국내 수입사에서 사 옵니다.']],
  KR50: [['R-LOG-07', '저온 보관 품목을 취급하지 않습니다.']],
  KR60: [['R-RND-01', '연구개발 조직이 없습니다.']],
  VN11: [['R-RND-01', '설계와 연구는 본사가 맡아 현지에는 자료가 없습니다.']],
  US13: [['R-INV-04', '판매법인이라 생산하지 않습니다.'], ['R-EHS-05', '생산 시설이 없습니다.']],
  ID61: [['R-RND-01', '연구개발 조직이 없습니다.']],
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
  const picked = new Map(ranked.filter((s) => s.mandatory).map((s) => [s.risk.id, s]));
  const on = new Set([...picked.values()].flatMap((s) => covers(s.risk)));
  for (const id of planted(e.entity_code)) {
    if (on.has(id)) continue;
    const best = ranked.find((s) => covers(s.risk).includes(id));
    if (!best) throw new Error(`${e.entity_code}: ${id} 지표를 켤 리스크가 라이브러리에 없습니다`);
    picked.set(best.risk.id, best);
    for (const x of covers(best.risk)) on.add(x);
  }
  for (const s of ranked) {
    if (picked.size >= (SIZE[e.entity_code] ?? 40)) break;
    picked.set(s.risk.id, s);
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

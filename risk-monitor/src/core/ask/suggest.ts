// 처음 화면에 보일 질문. 모두 내장 해석기로 답할 수 있고, 자료가 있는 표의 질문만 보인다.
import type { Db } from '../db/types.ts';

interface Sample { q: string; table: string; /** 여러 법인을 볼 때만 뜻이 있는 질문 */ wide?: true }
const s = (table: string, q: string, wide?: true): Sample => ({ q, table, ...(wide ? { wide } : {}) });
const GROUPS: { group: string; items: Sample[] }[] = [
  { group: '구매와 지급', items: [s('ap_invoices', '지난달 거래처별 매입 상위 10곳'), s('payments', '올해 월별 지급액 추이'), s('payments', '계좌를 바꾼 지 30일 안에 지급한 건'), s('ap_invoices', '발주 없이 들어온 송장'), s('ap_invoices', '지급 기한이 지난 미지급 송장'), s('purchase_orders', '수의계약 비중이 높은 법인은?', true)] },
  { group: '매출과 채권', items: [s('ar_invoices', '지난 분기 법인별 매출', true), s('ar_invoices', '고객별 미수금 상위 10'), s('ar_invoices', '90일 넘게 연체된 채권 합계'), s('sales_returns', '반품률이 높은 고객'), s('sales_orders', '할인율 15% 넘는 판매')] },
  { group: '법인카드', items: [s('card_transactions', '이번 달 법인카드 사용액 상위 10명'), s('card_transactions', '심야에 쓴 법인카드 내역'), s('card_transactions', '업종별 카드 사용액 비중'), s('card_transactions', '주말 카드 사용을 부서별로'), s('card_transactions', '영수증이 없는 카드 사용은 몇 건?')] },
  { group: '결산과 재무', items: [s('monthly_financials', '법인별 영업이익률', true), s('monthly_financials', '월별 판매관리비 추이'), s('journal_entries', '지난달 수기 전표 중 금액이 큰 순서로 20건')] },
  { group: '재고와 생산', items: [s('inventory_balances', '창고별 재고 금액'), s('production_orders', '월별 불량률 추이'), s('inventory_adjustments', '폐기 금액이 큰 품목')] },
  { group: '인사와 계정', items: [s('payroll', '연장근로가 많은 부서'), s('user_accounts', '퇴직했는데 계정이 살아 있는 사람'), s('access_logs', '로그인 실패가 많은 계정')] },
  { group: '안전', items: [s('safety_incidents', '사고 건수를 법인별로', true), s('safety_incidents', '원인별 사고 건수'), s('safety_inspections', '기한이 지난 안전 점검')] },
  { group: '리스크 알림', items: [s('risk_alerts', '지금 열려 있는 위험 등급 알림은 몇 건이야?'), s('risk_scores', '가장 위험한 법인은?', true), s('risk_alerts', '프로세스별 알림 건수'), s('risk_alerts', '담당자별로 처리 중인 알림')] },
];

/** 처음 화면에는 없지만, 그 자료를 묻다가 막혔을 때 권할 질문 */
const NEARBY: Sample[] = [
  s('employees', '올해 퇴직자 명단'), s('employees', '올해 입사자 명단'), s('employees', '부서별 직원 수'), s('bank_transactions', '은행별 입출금 합계'), s('bank_transactions', '이번 달 입금액 합계'), s('purchase_orders', '거래처별 발주액 상위 10곳'), s('purchase_orders', '계약번호 없는 발주'), s('goods_receipts', '아직 입고 안 된 발주'),
  s('vendors', '올해 새로 등록한 거래처'), s('customers', '올해 새로 등록한 고객'), s('contracts', '자동갱신 계약 목록'), s('contracts', '계약 종류별 계약 수'), s('quality_claims', '고객별 클레임 건수'), s('quality_claims', '클레임 원인별 건수'), s('leaves', '휴가 종류별 건수'), s('business_trips', '해외 출장 국가별 건수'), s('user_roles', '발주승인 권한 가진 사람'),
];
export interface SampleEnv { mart: Db; codes: string[] }
function usable(env: SampleEnv): (x: Sample) => boolean {
  const seen = new Map<string, boolean>();
  const codes = JSON.stringify(env.codes);
  return (x) => {
    if (x.wide && env.codes.length < 2) return false;
    if (!seen.has(x.table)) seen.set(x.table, !!env.mart.get(`SELECT 1 AS ok FROM ${x.table} WHERE entity_code IN (SELECT value FROM json_each(:codes)) LIMIT 1`, { codes }));
    return seen.get(x.table) as boolean;
  };
}
export function suggestions(env: SampleEnv): { group: string; items: string[] }[] {
  const ok = usable(env);
  return GROUPS.map((g) => ({ group: g.group, items: g.items.filter(ok).map((x) => x.q) })).filter((g) => g.items.length);
}
/** 되물을 때 함께 보일 질문. near와 같은 묶음의 것부터 */
export function samples(env: SampleEnv, near?: string): string[] {
  const ok = usable(env);
  const groups = [...GROUPS].sort((a, b) => Number(b.items.some((x) => x.table === near)) - Number(a.items.some((x) => x.table === near)));
  const first = [...NEARBY.filter((x) => x.table === near), ...(groups[0].items.some((x) => x.table === near) ? groups[0].items : [])];
  // 물은 자료와 상관없으면 묶음마다 하나씩 고른다
  return [...first, ...groups.map((g) => g.items[0]), ...groups.flatMap((g) => g.items.slice(1))].filter((x, i, all) => all.indexOf(x) === i).slice(0, 14).filter(ok).map((x) => x.q);
}

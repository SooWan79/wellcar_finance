// 공통 계정과목과 직무분리 규칙, 주의 명단
import type { Rec } from './world.ts';

export const AC = {
  현금: '1010', 보통예금: '1020', 외상매출금: '1080', 미수금: '1200', 선급금: '1310', 선급비용: '1330', 가지급금: '1340', 원재료: '1530', 상품: '1460', 제품: '1500', 감가상각누계액: '2030', 건설중인자산: '2140',
  외상매입금: '2510', 미지급금: '2530', 예수금: '2540', 가수금: '2570', 선수금: '2590', 단기차입금: '2600', 미지급법인세: '2610', 미지급비용: '2620', 퇴직급여충당부채: '2950', 대손충당금: '1090',
  자본금: '3310', 이익잉여금: '3510', 매출: '4040', 이자수익: '9010', 임대수익: '9040',
  매출원가: '4510', 외주비: '5330', 급여: '8020', 퇴직급여: '8060', 복리후생비: '8110', 여비교통비: '8120', 접대비: '8130', 통신비: '8140', 세금과공과: '8170', 감가상각비: '8180', 임차료: '8190', 수선비: '8200', 보험료: '8210',
  운반비: '8240', 교육훈련비: '8250', 소모품비: '8300', 지급수수료: '8310', 광고선전비: '8330', 판매촉진비: '8390', 대손상각비: '8350', 이자비용: '9310', 외환차손: '9320', 유형자산처분손실: '9500', 법인세비용: '9980',
} as const;
export type AccountName = keyof typeof AC;

const typeOf = (code: string): string => {
  if (code < '2500') return '자산';
  if (code < '3000') return '부채';
  if (code < '4000') return '자본';
  if (code === AC.매출 || code === AC.이자수익 || code === AC.임대수익) return '수익';
  return '비용';
};
export const ACCOUNT_ROWS: Rec[] = Object.entries(AC).map(([account_name, account_code]) => ({ account_code, account_name, account_type: typeOf(account_code) }));

export const SOD_ROWS: Rec[] = [
  ['SOD-01', '거래처등록', '지급실행', '거래처를 만들어 스스로 돈을 보낼 수 있습니다.'], ['SOD-02', '발주작성', '발주승인', '발주를 내고 직접 승인할 수 있습니다.'], ['SOD-03', '송장입력', '지급실행', '없는 송장을 넣고 지급까지 끝낼 수 있습니다.'],
  ['SOD-04', '전표작성', '전표승인', '장부를 고치고 직접 승인할 수 있습니다.'], ['SOD-05', '급여마스터', '급여지급', '직원 정보를 바꿔 급여를 빼돌릴 수 있습니다.'], ['SOD-06', '발주작성', '재고조정', '받지 않은 물건을 재고 조정으로 감출 수 있습니다.'],
].map(([rule_id, role_a, role_b, risk_desc]) => ({ rule_id, role_a, role_b, risk_desc }));

/** 독일 법인의 이야기(S19)가 이 이름을 쓴다 */
export const WATCHED_NAME = 'Vostrikon Chemiehandel GmbH';
export const WATCH_ROWS: Rec[] = [
  ['WL-001', WATCHED_NAME, 'DE', '수출통제', '2026-01-19'], ['WL-002', 'Karvosta Trading LLC', 'AE', '제재', '2024-11-05'], ['WL-003', 'Belmarin Shipping Ltd.', 'CY', '제재', '2025-03-12'], ['WL-004', '하나래무역상사', 'KR', '거래주의', '2025-06-30'],
  ['WL-005', 'Tersuni Elektronik', 'TR', '수출통제', '2025-08-21'], ['WL-006', '다온빛산업', 'KR', '소송', '2025-10-14'], ['WL-007', 'Golden Lotus Import Export', 'VN', '거래주의', '2024-09-02'], ['WL-008', 'Qaravan Metals', 'KZ', '제재', '2025-02-17'],
].map(([list_id, party_name, country, reason, listed_date]) => ({ list_id, party_name, country, reason, listed_date }));

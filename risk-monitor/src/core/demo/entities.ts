// 데모용 가상 그룹. 실제 회사와 관계없는 지어낸 이름과 숫자다.
import type { Entity } from '../types.ts';

export const DEMO_GROUP = '누리벨그룹';

export interface DemoEntity extends Entity {
  /** 월평균 매출(원). 자료 양과 금액 크기를 정하는 기준 */
  monthly_revenue: number;
  /** 거래 건수 배수. 1이 월 발주 약 30건 */
  volume: number;
  headcount: number;
}

const E = (e: Partial<DemoEntity> & Pick<DemoEntity, 'entity_code' | 'entity_name' | 'short_name' | 'entity_type' | 'parent_code' | 'industry' | 'erp_system' | 'monthly_revenue' | 'volume' | 'headcount' | 'approval_limit_krw' | 'materiality_krw'>): DemoEntity => ({
  country: 'KR', country_name: '대한민국', currency: 'KRW', ownership_pct: 100, timezone: 'Asia/Seoul', status: '운영', ...e,
});

const M = 1_000_000;
export const DEMO_ENTITIES: DemoEntity[] = [
  E({ entity_code: 'HQ01', entity_name: '누리벨홀딩스', short_name: '홀딩스', entity_type: 'HQ', parent_code: null, industry: 'HOLD', erp_system: 'SAP S/4HANA', monthly_revenue: 4_200 * M, volume: 0.45, headcount: 34, approval_limit_krw: 50 * M, materiality_krw: 100 * M }),
  E({ entity_code: 'KR10', entity_name: '누리벨전자', short_name: '전자', entity_type: 'DOMESTIC', parent_code: 'HQ01', industry: 'MFG', erp_system: 'SAP S/4HANA', monthly_revenue: 46_000 * M, volume: 1.7, headcount: 96, approval_limit_krw: 100 * M, materiality_krw: 300 * M }),
  E({ entity_code: 'KR20', entity_name: '누리벨케미칼', short_name: '케미칼', entity_type: 'DOMESTIC', parent_code: 'HQ01', industry: 'CHEM', erp_system: 'SAP ECC 6.0', monthly_revenue: 31_000 * M, volume: 1.2, headcount: 64, approval_limit_krw: 100 * M, materiality_krw: 300 * M, ownership_pct: 82.5 }),
  E({ entity_code: 'KR30', entity_name: '누리벨건설', short_name: '건설', entity_type: 'DOMESTIC', parent_code: 'HQ01', industry: 'CONST', erp_system: '더존 iU', monthly_revenue: 24_000 * M, volume: 1.2, headcount: 58, approval_limit_krw: 50 * M, materiality_krw: 200 * M, ownership_pct: 74 }),
  E({ entity_code: 'KR40', entity_name: '누리벨리테일', short_name: '리테일', entity_type: 'DOMESTIC', parent_code: 'HQ01', industry: 'RETAIL', erp_system: 'Oracle E-Business Suite', monthly_revenue: 27_000 * M, volume: 1.4, headcount: 72, approval_limit_krw: 50 * M, materiality_krw: 200 * M }),
  E({ entity_code: 'KR50', entity_name: '누리벨제약', short_name: '제약', entity_type: 'DOMESTIC', parent_code: 'HQ01', industry: 'PHARMA', erp_system: 'SAP ECC 6.0', monthly_revenue: 15_000 * M, volume: 0.9, headcount: 54, approval_limit_krw: 50 * M, materiality_krw: 150 * M, ownership_pct: 68 }),
  E({ entity_code: 'KR60', entity_name: '누리벨로지스', short_name: '로지스', entity_type: 'DOMESTIC', parent_code: 'HQ01', industry: 'LOGIS', erp_system: '더존 iU', monthly_revenue: 12_000 * M, volume: 0.9, headcount: 48, approval_limit_krw: 30 * M, materiality_krw: 100 * M }),
  E({ entity_code: 'VN11', entity_name: '누리벨전자 베트남', short_name: '전자 베트남', entity_type: 'OVERSEAS', parent_code: 'KR10', industry: 'MFG', erp_system: 'SAP Business One', monthly_revenue: 18_500 * M, volume: 1.1, headcount: 62, approval_limit_krw: 50 * M, materiality_krw: 150 * M, country: 'VN', country_name: '베트남', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh' }),
  E({ entity_code: 'CN12', entity_name: '누리벨전자 쑤저우', short_name: '전자 쑤저우', entity_type: 'OVERSEAS', parent_code: 'KR10', industry: 'MFG', erp_system: 'Yonyou U8', monthly_revenue: 13_000 * M, volume: 0.9, headcount: 44, approval_limit_krw: 50 * M, materiality_krw: 150 * M, country: 'CN', country_name: '중국', currency: 'CNY', timezone: 'Asia/Shanghai', ownership_pct: 90 }),
  E({ entity_code: 'US13', entity_name: '누리벨전자 아메리카', short_name: '전자 아메리카', entity_type: 'OVERSEAS', parent_code: 'KR10', industry: 'MFG', erp_system: 'NetSuite', monthly_revenue: 21_000 * M, volume: 0.7, headcount: 26, approval_limit_krw: 70 * M, materiality_krw: 200 * M, country: 'US', country_name: '미국', currency: 'USD', timezone: 'America/Los_Angeles' }),
  E({ entity_code: 'DE21', entity_name: '누리벨케미칼 유럽', short_name: '케미칼 유럽', entity_type: 'OVERSEAS', parent_code: 'KR20', industry: 'CHEM', erp_system: 'SAP Business One', monthly_revenue: 9_000 * M, volume: 0.55, headcount: 18, approval_limit_krw: 70 * M, materiality_krw: 150 * M, country: 'DE', country_name: '독일', currency: 'EUR', timezone: 'Europe/Berlin' }),
  E({ entity_code: 'ID61', entity_name: '누리벨로지스 인도네시아', short_name: '로지스 인도네시아', entity_type: 'OVERSEAS', parent_code: 'KR60', industry: 'LOGIS', erp_system: '현지 회계 프로그램', monthly_revenue: 4_500 * M, volume: 0.6, headcount: 24, approval_limit_krw: 20 * M, materiality_krw: 70 * M, country: 'ID', country_name: '인도네시아', currency: 'IDR', timezone: 'Asia/Jakarta', ownership_pct: 67 }),
  E({ entity_code: 'IN14', entity_name: '누리벨전자 인디아', short_name: '전자 인디아', entity_type: 'OVERSEAS', parent_code: 'KR10', industry: 'MFG', erp_system: null, monthly_revenue: 0, volume: 0, headcount: 0, approval_limit_krw: 50 * M, materiality_krw: 100 * M, country: 'IN', country_name: '인도', currency: 'INR', timezone: 'Asia/Kolkata', status: '준비' }),
];

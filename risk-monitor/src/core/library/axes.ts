// 라이브러리 분류 축: 산업, 밸류체인, 업무 프로세스
import type { ChainCode, IndustryCode, LibProcessCode, ProcessCode } from '../types.ts';

export interface Axis<T extends string> { code: T; name: string; short: string; desc: string }

export const INDUSTRIES: Axis<IndustryCode>[] = [
  { code: 'COMMON', name: '전 산업 공통', short: '공통', desc: '업종과 관계없이 적용' },
  { code: 'MFG', name: '제조(전자, 부품, 기계)', short: '제조', desc: '원자재 조달, 생산 수율, 해외 생산법인' },
  { code: 'CHEM', name: '화학과 에너지', short: '화학', desc: '원재료 시세, 설비 안전, 환경 규제' },
  { code: 'CONST', name: '건설과 엔지니어링', short: '건설', desc: '하도급, 공사 원가 추정, 중대재해' },
  { code: 'RETAIL', name: '유통과 소비재', short: '유통', desc: '납품업체 거래, 판촉비, 매장 현금' },
  { code: 'PHARMA', name: '제약과 바이오', short: '제약', desc: '의료인 대상 지출, 임상, 품질 기준' },
  { code: 'LOGIS', name: '물류와 운송', short: '물류', desc: '운임 정산, 통관, 화물 사고' },
  { code: 'FIN', name: '금융과 여신', short: '금융', desc: '신용 심사, 자금세탁방지, 이해상충' },
  { code: 'IT', name: 'IT와 플랫폼', short: 'IT', desc: '개인정보, 서비스 장애, 수익 인식' },
  { code: 'HOLD', name: '지주와 경영관리', short: '지주', desc: '자회사 관리, 브랜드료, 공시' },
];

export const CHAINS: (Axis<ChainCode> & { kind: 'primary' | 'support' })[] = [
  { code: 'RND', name: '연구개발', short: '연구개발', kind: 'primary', desc: '기술 확보와 제품 설계' },
  { code: 'PROC', name: '구매와 조달', short: '구매', kind: 'primary', desc: '거래처 선정부터 입고까지' },
  { code: 'PROD', name: '생산과 시공', short: '생산', kind: 'primary', desc: '제조, 공사, 품질' },
  { code: 'LOG', name: '물류와 재고', short: '물류', kind: 'primary', desc: '보관, 운송, 통관' },
  { code: 'SALES', name: '마케팅과 영업', short: '영업', kind: 'primary', desc: '수주, 가격, 채권' },
  { code: 'SERVICE', name: '서비스와 사후관리', short: '서비스', kind: 'primary', desc: '클레임, 보증, 고객 응대' },
  { code: 'FINANCE', name: '재무, 회계, 자금', short: '재무', kind: 'support', desc: '결산, 지급, 자금 운용' },
  { code: 'HR', name: '인사와 노무', short: '인사', kind: 'support', desc: '채용, 급여, 근로시간' },
  { code: 'ITSEC', name: 'IT와 정보보안', short: 'IT', kind: 'support', desc: '접근 권한, 시스템 변경, 정보 유출' },
  { code: 'LEGAL', name: '법무와 컴플라이언스', short: '준법', kind: 'support', desc: '계약, 공정거래, 반부패' },
  { code: 'ESG', name: '안전, 환경, ESG', short: '안전', kind: 'support', desc: '산업안전, 환경, 공시' },
  { code: 'GOV', name: '경영관리와 법인관리', short: '경영', kind: 'support', desc: '계열사와 해외법인 통제' },
];

/** 상시모니터링 프로세스. 상황판 열 순서와 같다 */
export const PROCESSES: Axis<ProcessCode>[] = [
  { code: 'P2P', name: '구매와 지급', short: '구매', desc: '거래처 등록, 발주, 입고, 송장, 지급' },
  { code: 'O2C', name: '매출과 채권', short: '매출', desc: '수주, 출하, 매출 인식, 수금' },
  { code: 'R2R', name: '결산과 회계', short: '결산', desc: '전표, 결산, 회계 추정' },
  { code: 'INV', name: '재고와 생산', short: '재고', desc: '생산, 재고 실사, 폐기' },
  { code: 'TRY', name: '자금', short: '자금', desc: '이체, 유동성, 환위험' },
  { code: 'HRM', name: '인사와 급여', short: '인사', desc: '급여, 근로시간, 퇴직' },
  { code: 'CRD', name: '법인카드와 경비', short: '카드', desc: '카드 사용, 경비 정산' },
  { code: 'ITG', name: 'IT와 보안', short: 'IT', desc: '계정, 권한, 정보 반출' },
  { code: 'CTR', name: '계약과 법무', short: '계약', desc: '계약 체결, 갱신, 이행' },
  { code: 'CMP', name: '컴플라이언스', short: '준법', desc: '하도급, 제재, 특수관계자' },
  { code: 'EHS', name: '안전과 환경', short: '안전', desc: '산업재해, 안전 점검' },
  { code: 'SUB', name: '법인관리', short: '법인', desc: '계열사와 해외법인의 결산과 내부거래' },
];

/** 라이브러리 전용 프로세스(자동 지표 없이 수기로 평가하는 것 포함) */
export const LIB_PROCESSES: Axis<LibProcessCode>[] = [
  ...PROCESSES,
  { code: 'TAX', name: '세무', short: '세무', desc: '법인세, 부가세, 이전가격' },
  { code: 'FAM', name: '고정자산', short: '자산', desc: '취득, 감가상각, 처분' },
  { code: 'RND', name: '연구개발', short: '연구', desc: '과제, 개발비, 지식재산' },
  { code: 'MKT', name: '마케팅과 판촉', short: '판촉', desc: '광고비, 판촉비, 가격 정책' },
  { code: 'CSV', name: '품질과 고객서비스', short: '품질', desc: '클레임, 리콜, 보증' },
  { code: 'LOG', name: '물류와 통관', short: '통관', desc: '운송, 수출입 신고, 관세' },
  { code: 'PRJ', name: '프로젝트와 공사', short: '공사', desc: '수주, 원가 추정, 기성' },
  { code: 'STR', name: '전략과 경영관리', short: '전략', desc: '투자, 사업계획, 공시' },
];

export const PROCESS_NAME = Object.fromEntries(LIB_PROCESSES.map((p) => [p.code, p.name])) as Record<LibProcessCode, string>;
export const PROCESS_SHORT = Object.fromEntries(LIB_PROCESSES.map((p) => [p.code, p.short])) as Record<LibProcessCode, string>;
export const INDUSTRY_NAME = Object.fromEntries(INDUSTRIES.map((p) => [p.code, p.name])) as Record<IndustryCode, string>;
export const CHAIN_NAME = Object.fromEntries(CHAINS.map((p) => [p.code, p.name])) as Record<ChainCode, string>;

// 질문하기 첫 화면에 적는 자료 건수
import type { CatalogTable } from '../../../core/api/contract.ts';
import { SOURCE_TABLES, hasEntity } from '../../../core/dict/tables.ts';

/** 회사가 연결하거나 올린 거래와 기준정보. 법인 목록, 공휴일, 직무분리 규칙은 처음 설치할 때부터 들어 있다 */
const RECEIVED = new Set(SOURCE_TABLES.filter(hasEntity).map((t) => t.name));
/** 물어볼 수 있는 자료의 건수. 받은 자료가 없으면 처음부터 있던 것뿐이라 세지 않는다 */
export const askable = (list: CatalogTable[]): number | null => (list.some((t) => t.rows > 0 && RECEIVED.has(t.name)) ? list.reduce((n, t) => n + t.rows, 0) : null);

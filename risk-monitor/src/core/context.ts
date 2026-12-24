// 요청을 처리하는 데 필요한 것을 모은 실행 환경. 서버와 브라우저 데모가 각자 채워 넣는다.
import type { Db } from './db/types.ts';
import type { ResultSet, User } from './types.ts';
import type { LlmProvider } from './llm/types.ts';
import type { ConnectorDrivers } from './connect/types.ts';
import type { RunEvent, RunSummary } from './api/contract.ts';

export interface QueryOptions {
  /** 볼 수 있는 법인 코드. 이 밖의 법인 자료는 결과에 나올 수 없다 */
  codes: string[];
  /** 개인정보를 가리지 않고 볼 수 있는지 */
  pii?: boolean;
  maxRows?: number;
  timeoutMs?: number;
}

export interface OcrProvider {
  label: string;
  /** 이미지에서 글자를 읽는다. confidence는 0~100 */
  read(image: Uint8Array, mime: string): Promise<{ text: string; confidence: number }>;
}

export interface DetectOptions {
  trigger: '예약' | '직접 실행' | '데이터 수집' | '데모' | '설정 변경';
  /** 비우면 운영 중인 모든 법인 */
  codes?: string[];
  /** 비우면 켜져 있는 모든 지표와 탐지기 */
  only?: string[];
  /** 첫 실행 때 탐지 일시를 거래 다음 날 아침으로 되돌려 적는다(데모 이력용) */
  backdate?: boolean;
  by?: User | null;
  onEvent?: (e: RunEvent) => void;
}

export interface AppContext {
  mode: 'server' | 'demo';
  mart: Db;
  sys: Db;
  /** 한국 시각 'YYYY-MM-DD HH:MM:SS' */
  now(): string;
  today(): string;
  newId(prefix: string): string;
  llm(): LlmProvider | null;
  ocr: OcrProvider | null;
  /** 사용자나 AI가 쓴 SQL을 읽기 전용으로 격리해 실행한다. 반드시 sqlguard를 거친다 */
  query(sql: string, opts: QueryOptions): Promise<ResultSet>;
  /** 탐지를 실행한다. 서버는 작업 스레드에서, 데모는 화면이 멈추지 않게 나눠서 돌린다 */
  detect(opts: DetectOptions): Promise<RunSummary>;
  /** 비밀번호 같은 값을 암호화해 저장하고 되돌린다 */
  seal(plain: string): string;
  unseal(sealed: string): string;
  hashPassword(plain: string): Promise<string>;
  verifyPassword(plain: string, hash: string): Promise<boolean>;
  drivers: ConnectorDrivers;
  /** 새 위험 알림을 밖으로 보낸다(웹훅). 데모는 아무 일도 하지 않는다 */
  webhook(payload: unknown): Promise<void>;
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code = 'error') { super(message); this.status = status; this.code = code; this.name = 'ApiError'; }
}
export const badRequest = (m: string) => new ApiError(400, m, 'bad_request');
export const forbidden = (m = '이 작업을 할 권한이 없습니다.') => new ApiError(403, m, 'forbidden');
export const notFound = (m = '찾는 자료가 없습니다.') => new ApiError(404, m, 'not_found');
export const conflict = (m: string) => new ApiError(409, m, 'conflict');

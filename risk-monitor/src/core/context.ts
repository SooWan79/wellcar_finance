// 요청을 처리하는 데 필요한 것을 모은 실행 환경. 서버와 브라우저 데모가 각자 채워 넣는다.
import type { Db } from './db/types.ts';
import type { ResultSet, User } from './types.ts';
import type { LlmProvider } from './llm/types.ts';
import type { ConnectorDrivers } from './connect/types.ts';
import type { IndicatorPreview, RunEvent, RunSummary } from './api/contract.ts';
import type { PreviewJob } from './services/preview.ts';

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
  /** 처음 쓸 때 도구를 내려받아야 해서 오래 걸리는지 */
  cold?(): boolean;
}

export interface PdfProvider {
  /** 쪽마다 글자를 줄 단위로 꺼낸다. 스캔본이면 빈 글자가 온다 */
  text(data: Uint8Array, maxPages: number): Promise<string[]>;
  /** 쪽을 그림으로 바꾼다. 스캔본 글자 인식, 그림만 받는 모델, 미리 보기에 쓴다 */
  images(data: Uint8Array, maxPages: number): Promise<{ mime: string; data: Uint8Array }[]>;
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
  /** 어디서 도는지. demo는 브라우저 안에서 도는 데모 링크 */
  mode: 'server' | 'demo';
  /** 가상 그룹 자료로 도는지. 서버도 RM_DEMO=1이면 true. 역할 바꿔 보기와 새 거래 재생이 켜진다 */
  demoData: boolean;
  mart: Db;
  sys: Db;
  /** 한국 시각 'YYYY-MM-DD HH:MM:SS' */
  now(): string;
  today(): string;
  newId(prefix: string): string;
  llm(): LlmProvider | null;
  ocr: OcrProvider | null;
  /** 큰 사진을 글자 읽기에 알맞은 크기(READ_SIDE)로 줄인다. 휴대폰 사진은 그대로 읽으면 느리고 오히려 더 틀린다 */
  fitImage?(image: Uint8Array, mime: string): Promise<{ mime: string; data: Uint8Array }>;
  pdf: PdfProvider | null;
  /** 사용자나 AI가 쓴 SQL을 읽기 전용으로 격리해 실행한다. 반드시 sqlguard를 거친다 */
  query(sql: string, opts: QueryOptions): Promise<ResultSet>;
  /** 탐지를 실행한다. 서버는 작업 스레드에서, 데모는 화면이 멈추지 않게 나눠서 돌린다 */
  detect(opts: DetectOptions): Promise<RunSummary>;
  /** 기준을 바꾸기 전에 세어 보는 계산을 다른 곳에 맡긴다. 없으면 그 자리에서 돈다 */
  preview?(job: PreviewJob): Promise<IndicatorPreview>;
  /** 비밀번호 같은 값을 암호화해 저장하고 되돌린다 */
  seal(plain: string): string;
  unseal(sealed: string): string;
  hashPassword(plain: string): Promise<string>;
  verifyPassword(plain: string, hash: string): Promise<boolean>;
  drivers: ConnectorDrivers;
  /** 새 위험 알림을 밖으로 보낸다(웹훅). 데모는 아무 일도 하지 않는다 */
  webhook(payload: unknown): Promise<void>;
  /** 가상 자료를 처음 상태로 되돌린다. demoData일 때만 있다 */
  resetDemo?(onProgress?: (p: { done: number; total: number; label: string }) => void): Promise<void>;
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

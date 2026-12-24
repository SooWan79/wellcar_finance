// 언어 모델을 쓰는 곳은 모두 이 약속만 본다. 서버는 Claude API, 데모는 보는 사람의 Claude를 붙인다.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type JsonSchema = Record<string, any>;

export interface LlmFile {
  /** image/png, image/jpeg, image/webp, image/gif, application/pdf */
  mime: string;
  data: Uint8Array;
}

export interface LlmTool {
  name: string;
  description: string;
  input: JsonSchema;
  /** 결과는 글자로 돌려준다(긴 표는 줄여서). 잘못 부른 것이면 오류를 던진다. 모델이 읽고 고친다 */
  run(input: Record<string, unknown>, signal?: AbortSignal): Promise<string>;
  /** 이 도구가 끝나면 전체를 마친다(보고서 쓰기). 횟수를 다 써도 부를 수 있다 */
  final?: boolean;
}

export interface LlmRequest {
  /** 역할과 규칙 */
  system: string;
  prompt: string;
  files?: LlmFile[];
  signal?: AbortSignal;
  /** 생각하는 정도. 기본 'medium' */
  effort?: 'low' | 'medium' | 'high';
}

export interface LlmProvider {
  kind: 'claude' | 'sample';
  /** 화면에 보이는 이름 */
  label: string;
  /** PDF를 그대로 넘길 수 있는지. 아니면 쪽을 그림으로 바꿔 넘긴다 */
  pdf: boolean;
  /** 그림을 읽을 수 있는지 */
  images: boolean;
  json<T>(req: LlmRequest & { schema: JsonSchema }): Promise<T>;
  text(req: LlmRequest & { onText?: (delta: string) => void }): Promise<string>;
  /** 도구를 부르며 끝까지 진행하고 마지막 글을 돌려준다. onNote는 도구 사이사이의 짧은 설명 */
  agent(req: LlmRequest & { tools: LlmTool[]; maxSteps: number; onText?: (delta: string) => void; onNote?: (text: string) => void }): Promise<string>;
}

export type LlmErrorCode = 'refused' | 'unavailable' | 'rate_limited' | 'invalid' | 'cancelled' | 'too_large';
export class LlmError extends Error {
  code: LlmErrorCode;
  constructor(code: LlmErrorCode, message: string) { super(message); this.code = code; this.name = 'LlmError'; }
}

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
  /** 결과는 글자로 돌려준다(긴 표는 줄여서) */
  run(input: Record<string, unknown>, signal?: AbortSignal): Promise<string>;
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
  /** PDF를 그대로 넘길 수 있는지 */
  pdf: boolean;
  json<T>(req: LlmRequest & { schema: JsonSchema }): Promise<T>;
  text(req: LlmRequest & { onText?: (delta: string) => void }): Promise<string>;
  /** 도구를 부르며 끝까지 진행하고 마지막 글을 돌려준다 */
  agent(req: LlmRequest & { tools: LlmTool[]; maxSteps: number; onText?: (delta: string) => void }): Promise<string>;
}

export type LlmErrorCode = 'refused' | 'unavailable' | 'rate_limited' | 'invalid' | 'cancelled' | 'too_large';
export class LlmError extends Error {
  code: LlmErrorCode;
  constructor(code: LlmErrorCode, message: string) { super(message); this.code = code; this.name = 'LlmError'; }
}

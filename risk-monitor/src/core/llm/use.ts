// 언어 모델을 쓸지 정하고, 쓸 수 없으면 내장 엔진으로 넘긴다. 모델을 부르는 곳은 모두 여기를 거친다.
import type { AppContext } from '../context.ts';
import { getSetting } from '../sys/schema.ts';
import { LlmError } from './types.ts';
import type { LlmProvider } from './types.ts';

/** 내장 엔진이 답했을 때 화면에 보이는 이름 */
export const BUILTIN = '내장 분석 엔진';

export interface LlmSetting {
  enabled: boolean;
  /** 조회 결과나 알림 내용을 모델에 보내도 되는지. 꺼져 있으면 질문과 표 구조만 보낸다 */
  sendRows: boolean;
}
export const llmSetting = (ctx: AppContext): LlmSetting => ({ enabled: true, sendRows: true, ...getSetting<Partial<LlmSetting>>(ctx.sys, 'llm', {}) });

/** 연결이 없거나 관리 화면에서 껐으면 null */
export const activeLlm = (ctx: AppContext): LlmProvider | null => (llmSetting(ctx).enabled ? ctx.llm() : null);

/**
 * 모델로 먼저 해 보고, 연결이 끊겼거나 붐비거나 답의 형식이 틀리면 내장 엔진이 이어서 한다.
 * notice는 왜 내장 엔진으로 바뀌었는지 화면에 알릴 말이다. 거절, 취소, 너무 큰 자료는 그대로 던진다.
 */
export async function withLlm<T>(ctx: AppContext, use: (llm: LlmProvider) => Promise<T>, builtin: (notice: string | null) => T | Promise<T>): Promise<T> {
  const llm = activeLlm(ctx);
  if (!llm) return builtin(null);
  try { return await use(llm); } catch (e) {
    if (!(e instanceof LlmError) || !['unavailable', 'rate_limited', 'invalid'].includes(e.code)) throw e;
    return builtin(e.message);
  }
}

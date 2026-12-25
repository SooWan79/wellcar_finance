// 보는 사람의 Claude를 언어 모델로 쓴다(claude.ai 안에서 열었을 때만).
import { checkSchema } from '../core/llm/schema.ts';
import { LlmError } from '../core/llm/types.ts';
import type { LlmFile, LlmProvider, LlmRequest } from '../core/llm/types.ts';

interface SampleTool { name: string; description: string; inputSchema: unknown; execute(input: Record<string, unknown>, c: { signal: AbortSignal }): Promise<string> }
interface SampleOptions { onText?: (u: { text: string; delta: string }) => void; signal?: AbortSignal; images?: Blob[]; tools?: SampleTool[]; effort?: string; cache?: false }
interface Sample {
  (input: string, o?: SampleOptions): Promise<{ text: string; truncated: boolean }>;
  json(input: string, o?: SampleOptions): Promise<unknown>;
  limits(): Promise<{ maxPromptBytes: number; images?: { maxCount: number }; tools?: { maxCount: number } }>;
}
export interface ClaudeHost { use(name: string): Promise<unknown> }

/** 도구 하나가 돌려줄 수 있는 최대 크기(바이트). 넘으면 요청 전체가 실패한다 */
const MAX_RESULT = 30_000;
/** 이 화면에서는 더 물어볼 수 없는 오류. 다시 묻지 않고 내장 엔진으로 넘어간다 */
const GONE = ['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed'];

function clip(s: string): string {
  const bytes = new TextEncoder().encode(s);
  return bytes.length <= MAX_RESULT ? s : `${new TextDecoder().decode(bytes.slice(0, MAX_RESULT)).replace(/\uFFFD+$/, '')}\n(뒷부분은 길어서 잘랐습니다. 조건을 좁혀 다시 조회하세요.)`;
}

export async function connectSample(host: ClaudeHost | undefined): Promise<(() => LlmProvider | null) | null> {
  const sample = await host?.use('sample').catch(() => null) as Sample | null | undefined;
  if (!sample) return null;
  const limits = await sample.limits().catch(() => null);
  let gone = false;

  const fail = (e: unknown): LlmError => {
    if (e instanceof LlmError) return e;
    const code = (e as { code?: string } | null)?.code ?? '';
    if (GONE.includes(code)) { gone = true; return new LlmError('unavailable', 'Claude 사용이 허용되지 않아 내장 분석 엔진이 대신합니다.'); }
    // 사진이나 도구만 못 쓰는 화면에서는 글로 묻는 일은 계속 할 수 있다
    if (code === 'images_unavailable' || code === 'tools_unavailable') return new LlmError('unavailable', '이 화면에서는 Claude에게 이 일을 맡길 수 없습니다.');
    if (code === 'cancelled') return new LlmError('cancelled', '중단했습니다.');
    if (code === 'refused') return new LlmError('refused', 'Claude의 안전 기준 때문에 답하지 못했습니다. 질문을 바꿔서 다시 해 주세요.');
    if (code === 'rate_limited') return new LlmError('rate_limited', 'Claude 사용량이 한도에 닿았습니다. 조금 뒤에 다시 해 주세요.');
    if (code === 'prompt_too_large' || code === 'image_rejected') return new LlmError('too_large', '보낸 파일이나 자료가 너무 크거나 읽을 수 없는 형식입니다. 나누거나 다른 형식으로 다시 해 주세요.');
    if (code === 'invalid_json') return new LlmError('invalid', 'Claude의 답이 약속한 형식과 달랐습니다. 다시 시도해 주세요.');
    console.error('Claude 응답 오류', e);
    return new LlmError('unavailable', 'Claude의 답을 받지 못했습니다. 잠시 뒤에 다시 해 주세요.');
  };
  // 시스템 지시를 따로 받지 않으므로 한 글로 합친다
  const join = (r: LlmRequest, tail = ''): string => `${r.system}\n\n---\n\n${r.prompt}${tail}`;
  const images = (files?: LlmFile[]): { images?: Blob[] } => (files?.length ? { images: files.map((f) => new Blob([f.data as BlobPart], { type: f.mime })) } : {});
  const common = (r: LlmRequest): SampleOptions => ({ signal: r.signal, effort: r.effort ?? 'medium', cache: false, ...images(r.files) });

  const provider: LlmProvider = {
    kind: 'sample', label: 'Claude', pdf: false, images: !!limits?.images,
    async json<T>(r: LlmRequest & { schema: Record<string, unknown> }): Promise<T> {
      let v: unknown;
      try { v = await sample.json(join(r, `\n\n---\n\n아래 JSON Schema에 맞는 JSON 값 하나만 답하세요. 다른 글은 쓰지 마세요.\n${JSON.stringify(r.schema)}`), common(r)); } catch (e) { throw fail(e); }
      const bad = checkSchema(r.schema, v);
      if (bad) { console.warn('형식이 다른 답', bad); throw new LlmError('invalid', 'Claude의 답이 약속한 형식과 달랐습니다. 다시 시도해 주세요.'); }
      return v as T;
    },
    async text(r) {
      try { return (await sample(join(r), { ...common(r), onText: ({ delta }) => r.onText?.(delta) })).text; } catch (e) { throw fail(e); }
    },
    async agent({ tools, maxSteps, onText, onNote, ...r }) {
      const stop = new AbortController();
      const signal = r.signal ? AbortSignal.any([r.signal, stop.signal]) : stop.signal;
      let segment = '';
      let used = 0;
      let finished = false;
      const { cache: _, ...opts } = common(r);
      try {
        await sample(join(r), {
          ...opts, signal,
          onText: ({ delta }) => { segment += delta; },
          tools: tools.map((t) => ({
            name: t.name, description: t.description, inputSchema: t.input,
            execute: async (input, c) => {
              // 도구를 부르기 전까지 쓴 글은 다음 할 일을 알리는 메모다
              if (segment.trim()) { onNote?.(segment.trim()); segment = ''; }
              const bad = checkSchema(t.input, input, '입력');
              if (bad) throw new Error(bad);
              if (used >= maxSteps && !t.final) throw new Error('조회할 수 있는 횟수를 다 썼습니다. 지금까지 확인한 것으로 마무리해 주세요.');
              used += 1;
              const out = clip(await t.run(input, c.signal));
              if (t.final) { finished = true; setTimeout(() => stop.abort(), 0); }
              return out;
            },
          })),
        });
      } catch (e) { if (!finished) throw fail(e); }
      const last = segment.trim();
      if (last && !finished) onText?.(last);
      return last;
    },
  };
  return () => (gone ? null : provider);
}

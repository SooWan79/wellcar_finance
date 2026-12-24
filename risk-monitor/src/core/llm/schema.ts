// 언어 모델이 돌려준 값이 약속한 모양인지 확인한다. 우리가 쓰는 JSON Schema 범위만 다룬다.
import type { JsonSchema } from './types.ts';

const typeOf = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);

/** 맞으면 null, 아니면 어디가 왜 다른지 한 문장 */
export function checkSchema(schema: JsonSchema, v: unknown, path = '값'): string | null {
  if (Array.isArray(schema.anyOf)) return (schema.anyOf as JsonSchema[]).some((s) => checkSchema(s, v, path) === null) ? null : `${path}: 허용된 모양이 아닙니다`;
  const t = typeOf(v);
  if (schema.type) {
    const want = ([] as string[]).concat(schema.type as string | string[]);
    if (!want.includes(t) && !(t === 'integer' && want.includes('number'))) return `${path}: ${want.join(' 또는 ')}이어야 하는데 ${t}입니다`;
  }
  if (schema.enum && !(schema.enum as unknown[]).includes(v)) return `${path}: ${(schema.enum as unknown[]).join(', ')} 가운데 하나여야 합니다`;
  if (t === 'array' && schema.items) {
    for (const [i, x] of (v as unknown[]).entries()) { const bad = checkSchema(schema.items as JsonSchema, x, `${path}[${i}]`); if (bad) return bad; }
  }
  if (t === 'object' && schema.properties) {
    const o = v as Record<string, unknown>;
    for (const k of (schema.required ?? []) as string[]) if (!(k in o)) return `${path}.${k}: 빠졌습니다`;
    for (const [k, s] of Object.entries(schema.properties as Record<string, JsonSchema>)) if (k in o) { const bad = checkSchema(s, o[k], `${path}.${k}`); if (bad) return bad; }
  }
  return null;
}

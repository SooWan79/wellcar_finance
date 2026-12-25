// 보고서에 적은 숫자가 근거 표에 정말 있는지 확인한다. 근거의 값, 합계, 건수, 같은 줄이나 같은 열에서 나온 비율까지만 인정한다.
import type { AgentEvidence } from '../api/contract.ts';

interface Token { text: string; value: number; /** 적은 자릿수 때문에 생기는 오차 */ tol: number; ratio: boolean }

const n = (s: string | undefined): number => Number((s ?? '0').replace(/,/g, ''));
/** 날짜, 시각, 알림 번호처럼 크기에 뜻이 없는 숫자 */
const LABELS = /\d{4}-\d{2}(?:-\d{2})?|(?:\d{4}년\s*)?\d{1,2}월(?:\s*\d{1,2}일)?|\d{4}년|\d{1,2}:\d{2}|\d분기|[A-Za-z][A-Za-z0-9]*[-.]?\d[\w.-]*/g;
const MONEY = /(?:(\d[\d,]*(?:\.\d+)?)조\s*)?(?:(\d[\d,]*(?:\.\d+)?)억\s*)?(?:(\d[\d,]*(?:\.\d+)?)(천|백)?만\s*)?(\d[\d,]*)?\s*원/g;
const PLAIN = /(\d[\d,]*(?:\.\d+)?)\s*(%|배)?/g;
/** 소수점 아래 자릿수로 본 마지막 자리의 크기 */
const last = (s: string, unit: number): number => unit / 10 ** (s.split('.')[1]?.length ?? 0);

export function numbersIn(text: string): Token[] {
  const out: Token[] = [];
  let t = text.replace(LABELS, ' ');
  t = t.replace(MONEY, (all, jo?: string, eok?: string, man?: string, k?: string, one?: string) => {
    if (!jo && !eok && !man && !one) return all;
    const mu = 1e4 * (k === '천' ? 1000 : k === '백' ? 100 : 1);
    const value = n(jo) * 1e12 + n(eok) * 1e8 + n(man) * mu + n(one);
    out.push({ text: all.trim(), value, tol: one ? 1 : man ? last(man, mu) : eok ? last(eok, 1e8) : last(jo ?? '', 1e12), ratio: false });
    return ' ';
  });
  for (const m of t.matchAll(PLAIN)) out.push({ text: m[0].trim(), value: n(m[1]), tol: last(m[1], 1) * (m[2] || m[1].includes('.') ? 1 : 0.5), ratio: !!m[2] });
  return out;
}

interface Pool { values: number[]; pairs: [number, number][] }

function poolOf(evidence: AgentEvidence[]): Pool {
  const values: number[] = [];
  const pairs: [number, number][] = [];
  for (const e of evidence) {
    const { columns, rows } = e.data.result;
    values.push(rows.length, ...[e.title, ...e.data.columns.map((c) => c.label)].flatMap(numbersIn).map((t) => t.value), ...(e.data.sql.match(/\d+(\.\d+)?/g) ?? []).map(Number));
    const numeric = columns.map((_, i) => i).filter((i) => rows.some((r) => typeof r[i] === 'number'));
    const total = new Map(numeric.map((i) => [i, rows.reduce((a, r) => a + (typeof r[i] === 'number' ? (r[i] as number) : 0), 0)]));
    for (const [i, s] of total) {
      values.push(s, s / Math.max(1, rows.length));
      for (const [j, u] of total) if (i !== j) pairs.push([s, u]);
    }
    for (const r of rows) {
      const cells = numeric.map((i) => r[i]).filter((v): v is number => typeof v === 'number');
      values.push(...cells);
      for (const i of numeric) if (typeof r[i] === 'number') pairs.push([r[i] as number, total.get(i) as number]);
      for (const a of cells) for (const b of cells) if (a !== b) { pairs.push([a, b]); values.push(a - b); }
      for (const v of r) if (typeof v === 'string') values.push(...numbersIn(v).map((t) => t.value));
    }
    // 분류 열로 나눈 건수와 합계. '위험이 3건', '케미칼에서 6억 원'처럼 적은 값이 여기에 있다
    columns.forEach((_, i) => {
      if (numeric.includes(i)) return;
      const groups = new Map<string, number[][]>();
      for (const r of rows) { const k = String(r[i]); groups.set(k, [...(groups.get(k) ?? []), r as number[]]); }
      values.push(groups.size);
      if (groups.size === rows.length) return;
      for (const g of groups.values()) {
        values.push(g.length);
        pairs.push([g.length, rows.length]);
        for (const c of numeric) { const s = g.reduce((a, r) => a + (typeof r[c] === 'number' ? r[c] : 0), 0); values.push(s); pairs.push([s, total.get(c) as number]); }
      }
    });
  }
  return { values, pairs };
}

/** 근거에서 찾지 못한 숫자를 적힌 그대로 돌려준다. given은 목표나 기간처럼 사람이 정해 준 말 */
export function looseNumbers(texts: string[], evidence: AgentEvidence[], given = ''): string[] {
  const { values, pairs } = poolOf(evidence);
  values.push(...numbersIn(given).map((t) => t.value));
  const near = (a: number, t: Token): boolean => Math.abs(Math.abs(a) - t.value) <= t.tol;
  const out = new Set<string>();
  for (const t of texts.flatMap(numbersIn)) {
    if (values.some((v) => near(v, t))) continue;
    if (t.ratio && pairs.some(([a, b]) => b !== 0 && (near((a / b) * (t.text.endsWith('%') ? 100 : 1), t) || (t.text.endsWith('%') && near((a / b - 1) * 100, t))))) continue;
    out.add(t.text);
  }
  return [...out];
}

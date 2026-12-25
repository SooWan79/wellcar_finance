// 지표 값과 기준을 읽기 쉬운 말로 바꾼다. 지표 화면과 탐지 엔진 화면이 함께 쓴다.
import type { IndicatorCard, IndicatorEntityRow, IndicatorSetting } from '../../../core/api/contract.ts';
import { dec, josa, won } from '../../../core/format.ts';
import { SEVERITY_LABEL } from '../../../core/types.ts';
import type { IndicatorMeta, IndicatorParam, Level, Thresholds } from '../../../core/types.ts';
import { unitText } from '../../ui/index.ts';

type Shape = Pick<IndicatorMeta, 'id' | 'format' | 'unit'>;
/** 자본이 0보다 작은 법인의 부채비율. 나눌 수 없어 999로 저장된다 */
export const isWiped = (id: string, v: number | null | undefined): boolean => id === 'TRY-06' && v != null && v >= 999;
export const kriText = (m: Shape, v: number | null | undefined): string => (isWiped(m.id, v) ? '자본잠식' : unitText(v, m.format, m.unit));

/** 가장 먼저 볼 지표부터: 단계, 열린 알림, 관련 금액 순 */
export const worstFirst = (a: IndicatorCard, b: IndicatorCard): number => b.level - a.level || b.open - a.open || b.amount - a.amount;

/** 무엇을 찾는지 한 문장으로. 지표의 설명은 '…한 지급'처럼 이름말로 끝난다 */
export function findsText(kind: IndicatorMeta['kind'], logic: string): string {
  const s = logic.trim();
  if (!s || /[.다]$/.test(s)) return s;
  const core = s.replace(/\([^)]*\)$/, '').trim() || s;
  const tail = (x: string): string => x.slice(core.length);
  return kind === 'metric' ? `${s}${tail(josa(core, '으로', '로'))} 잽니다.` : `${s}${tail(josa(core, '을', '를'))} 찾습니다.`;
}

// ───────────── 법인마다의 상태 ─────────────
export type RunState = '켬' | '꺼 둠' | 'Pool에 없음' | '준비 중' | '운영 멈춤';
export function stateOf(r: Pick<IndicatorEntityRow, 'status' | 'inPool' | 'enabled'>): RunState {
  if (r.status && r.status !== '운영') return r.status === '준비' ? '준비 중' : '운영 멈춤';
  return !r.inPool ? 'Pool에 없음' : r.enabled ? '켬' : '꺼 둠';
}
export const STATE_WHY: Record<Exclude<RunState, '켬'>, string> = {
  '꺼 둠': '기준 바꾸기에서 꺼 두었습니다.',
  'Pool에 없음': '이어진 리스크를 Pool에 담으면 돕니다.',
  '준비 중': '점검을 준비하고 있는 법인입니다.',
  '운영 멈춤': '운영을 멈춘 법인입니다.',
};

// ───────────── 기준 ─────────────
export function paramText(p: IndicatorParam, v: number | string[] | undefined): string {
  const x = v ?? p.default;
  if (Array.isArray(x)) return x.join(', ') || '없음';
  return p.type === 'krw' ? won(x) : `${dec(x, 2)}${p.unit ?? ''}`;
}
export const limitText = (m: Pick<IndicatorMeta, 'direction' | 'unit'>, v: number): string => `${dec(v, 2)}${m.unit} ${m.direction === 'high' ? '이상' : '이하'}`;
export const LIMITS: { key: keyof Thresholds; label: string; level: Level }[] = [{ key: 'warn', label: '주의', level: 1 }, { key: 'alert', label: '경고', level: 2 }, { key: 'critical', label: '위험', level: 3 }];

export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** 바뀐 항목만 문장으로. 저장한 뒤 무엇이 달라졌는지 알릴 때 쓴다 */
export function changesOf(m: { params: IndicatorParam[]; unit?: string }, a: IndicatorSetting, b: IndicatorSetting): string[] {
  const out: string[] = [];
  const move = (label: string, x: string, y: string) => { if (x !== y) out.push(`${josa(label, '을', '를')} ${x}에서 ${josa(y, '으로', '로')} 바꿨습니다.`); };
  if (a.enabled !== b.enabled) out.push(b.enabled ? '다시 켰습니다.' : '껐습니다. 다음 점검부터 찾지 않습니다.');
  for (const p of m.params) {
    const [x, y] = [a.params[p.key], b.params[p.key]];
    if (same(x, y)) continue;
    if (!Array.isArray(x) || !Array.isArray(y)) { move(p.label, paramText(p, x), paramText(p, y)); continue; }
    const [added, gone] = [y.filter((w) => !x.includes(w)), x.filter((w) => !y.includes(w))];
    if (added.length) out.push(`${p.label}에 ${josa(added.join(', '), '을', '를')} 더했습니다.`);
    if (gone.length) out.push(`${p.label}에서 ${josa(gone.join(', '), '을', '를')} 뺐습니다.`);
  }
  for (const l of LIMITS) move(`${l.label} 단계 기준`, `${dec(a.thresholds[l.key], 2)}${m.unit ?? ''}`, `${dec(b.thresholds[l.key], 2)}${m.unit ?? ''}`);
  move('심각도', SEVERITY_LABEL[a.severity], SEVERITY_LABEL[b.severity]);
  return out;
}
/** 저장하기 전에 걸러 낼 수 있는 잘못. 없으면 null */
export function paramError(p: IndicatorParam, v: number | string[] | null): string | null {
  if (p.type === 'list') return Array.isArray(v) && (v.length || p.key === 'exempt') ? null : '하나 이상 적어 주세요.';
  if (typeof v !== 'number') return '숫자를 적어 주세요.';
  const [lo, hi] = [p.min ?? 0, p.max ?? Infinity];
  const at = (n: number): string => (p.type === 'krw' ? won(n) : `${dec(n)}${p.unit ?? ''}`);
  if (v < lo || v > hi) return hi === Infinity ? `${at(lo)}보다 작을 수 없습니다.` : `${at(lo)}부터 ${at(hi)} 사이로 적어 주세요.`;
  return p.type !== 'pct' && !Number.isInteger(v) ? '소수점 없이 적어 주세요.' : null;
}
export function limitError(m: Pick<IndicatorMeta, 'direction' | 'kind'>, t: Record<keyof Thresholds, number | null>): string | null {
  const { warn, alert, critical } = t;
  if (warn == null || alert == null || critical == null) return '세 단계를 모두 적어 주세요.';
  const all = [warn, alert, critical];
  if (m.kind === 'exception' && all.some((x) => !Number.isInteger(x) || x < 1)) return '한 달에 몇 건부터인지 1 이상의 정수로 적어 주세요.';
  if (all.some((x) => x < 0 || (x === 0 && m.direction === 'high'))) return '0보다 큰 숫자로 적어 주세요.';
  if (m.direction === 'high' && !(warn <= alert && alert <= critical)) return '주의, 경고, 위험 순서로 커지게 적어 주세요.';
  if (m.direction === 'low' && !(warn >= alert && alert >= critical)) return '이 지표는 값이 작을수록 위험합니다. 주의, 경고, 위험 순서로 작아지게 적어 주세요.';
  return null;
}

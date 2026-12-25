// 데이터 연결 화면이 함께 쓰는 말과 계산
import type { ConnectorView, LoadCheck, TableMapping } from '../../../core/api/contract.ts';
import { SOURCE_TABLES, TABLE } from '../../../core/dict/tables.ts';
import type { ColType, ColumnDef, TableDef } from '../../../core/dict/tables.ts';
import { TRANSFORM_LABEL } from '../../../core/connect/transform.ts';
import type { ColumnMapping, TransformName } from '../../../core/connect/types.ts';
import { int, josa } from '../../../core/format.ts';

export const scheduleText = (s: string | null): string => (!s ? '직접 수집할 때만' : s === '매시간' ? '매시간 정각' : s);

const RANK: Record<string, number> = { 오류: 0, 주의: 1, 미확인: 2, 수집중: 3, 정상: 4 };
export const needsLook = (c: ConnectorView): boolean => RANK[c.status] < 3;
export const worstFirst = (list: ConnectorView[]): ConnectorView[] => [...list].sort((a, b) => RANK[a.status] - RANK[b.status]);

export function listHeadline(list: ConnectorView[]): string {
  const [bad, warn, fresh] = ['오류', '주의', '미확인'].map((s) => list.filter((c) => c.status === s));
  const say = (l: ConnectorView[], one: string, many: string) => (l.length === 1 ? `${l[0].short_name}의 '${l[0].name}' 연결이 ${one}` : `연결 ${int(list.length)}개 가운데 ${int(l.length)}개가 ${many}`);
  if (bad.length) return say(bad, '자료를 받지 못하고 있습니다', '자료를 받지 못하고 있습니다');
  if (warn.length) return say(warn, '자료를 받았지만 확인할 것이 있습니다', '자료를 받았지만 확인할 것이 있습니다');
  if (fresh.length) return say(fresh, '아직 첫 수집을 하지 않았습니다', '아직 첫 수집을 하지 않았습니다');
  return list.length === 1 ? `'${list[0].name}' 연결이 자료를 잘 받고 있습니다` : `연결 ${int(list.length)}개가 모두 자료를 잘 받고 있습니다`;
}

// ───────────── 표와 열 맞추기 ─────────────

export const TARGETS: TableDef[] = SOURCE_TABLES;
export const targetOf = (m: TableMapping): TableDef => TABLE[m.target];
/** 자동 맞춤이 이보다 덜 확신하면 사람이 한 번 보게 한다 */
export const SURE = 80;
export const mustHave = (t: TableDef, c: ColumnDef): boolean => c.name !== 'entity_code' && (t.key.includes(c.name) || !!c.required);
export const filled = (x: ColumnMapping | undefined): boolean => !!x && (!!x.from?.length || (x.value != null && x.value !== '') || x.transform === 'fx_krw');
export interface Review { missing: ColumnDef[]; weak: ColumnDef[]; done: number; total: number; low: number | null }
export function review(m: TableMapping): Review {
  const t = targetOf(m);
  const cols = t.columns.filter((c) => c.name !== 'entity_code');
  const on = cols.filter((c) => filled(m.columns[c.name]));
  const marks = on.map((c) => m.columns[c.name].confidence).filter((n): n is number => n != null);
  return { missing: cols.filter((c) => mustHave(t, c) && !filled(m.columns[c.name])), weak: on.filter((c) => (m.columns[c.name].confidence ?? 100) < SURE), done: on.length, total: cols.length, low: marks.length ? Math.min(...marks) : null };
}
export const problems = (r: Review): number => r.missing.length + r.weak.length;

/** 열 하나를 받는 변환. 나머지는 여러 열을 함께 써서 자동 맞춤만 만든다 */
export const SINGLE: TransformName[] = ['none', 'trim', 'number', 'int', 'date', 'datetime', 'month', 'upper', 'flag', 'code', 'minus_sign', 'strip_zero'];
export const transformLabel = (t: TransformName | undefined): string => (t === 'flag' ? '예, 아니요로' : t === 'none' || !t ? '그대로 넣기' : TRANSFORM_LABEL[t]);
const BY_TYPE: Record<ColType, TransformName> = { text: 'trim', int: 'int', num: 'number', krw: 'number', pct: 'number', flag: 'flag', date: 'date', datetime: 'datetime', month: 'month' };
export const defaultTransform = (c: ColumnDef): TransformName => BY_TYPE[c.type];

// ───────────── 적재 점검 ─────────────

export interface CheckCount { ok: number; warn: number; bad: number }
export const countChecks = (list: LoadCheck[]): CheckCount => ({ ok: list.filter((c) => c.status === '통과').length, warn: list.filter((c) => c.status === '주의').length, bad: list.filter((c) => c.status === '실패').length });
export function checkText(list: LoadCheck[]): string {
  const n = countChecks(list);
  if (!list.length) return '이때의 점검 결과는 남아 있지 않습니다.';
  if (!n.warn && !n.bad) return `넣은 자료를 ${int(list.length)}가지로 점검해 모두 통과했습니다.`;
  return `점검 ${int(list.length)}가지 가운데 ${[n.bad && `${int(n.bad)}가지가 실패`, n.warn && `${int(n.warn)}가지가 주의`].filter(Boolean).join(', ')}입니다.`;
}
/** 접속 시험이 되긴 했지만 읽을 표가 없는 경우를 가른다 */
export const emptyTest = (message: string): boolean => message.startsWith('접속했지만');
export const seconds = (a: string, b: string | null): string => { if (!b) return '-'; const s = Math.max(0, Math.round((Date.parse(`${b.replace(' ', 'T')}Z`) - Date.parse(`${a.replace(' ', 'T')}Z`)) / 1000)); return s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : s ? `${s}초` : '1초 안'; };
export const quoted = (s: string, a: string, b: string): string => `'${s}'${josa(s, a, b).slice(s.length)}`;

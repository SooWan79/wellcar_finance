// 데이터 연결 화면이 함께 쓰는 말과 계산
import type { ConnectorView, Kin, LoadCheck, MapReview, Ref, TableMapping } from '../../../core/api/contract.ts';
import { SOURCE_TABLES, TABLE } from '../../../core/dict/tables.ts';
import type { ColType, ColumnDef, TableDef } from '../../../core/dict/tables.ts';
import { TRANSFORM_LABEL } from '../../../core/connect/transform.ts';
import { companyFilter, companyValues, sameCompany } from '../../../core/connect/company.ts';
import type { ColumnMapping, TransformName } from '../../../core/connect/types.ts';
import { int, josa } from '../../../core/format.ts';
import { valueOf } from '../../../core/connect/aliases.ts';
import { undecided } from '../../../core/connect/unread.ts';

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
/** 원천에 있지만 아직 정해진 값에 잇지 않은 값 */
export function unknownValues(t: TableDef, c: ColumnDef, x: ColumnMapping | undefined, values: { value: string; n: number }[] | undefined): { value: string; n: number }[] {
  return unlisted(c, x, values).filter((v) => !valueOf(t.name, c, v.value, x!.from![0]));
}
/** 변환표에는 없지만 사전이 뜻을 아는 말. 수집할 때도 이대로 읽는다 */
export const heardValues = (t: TableDef, c: ColumnDef, x: ColumnMapping | undefined, values: { value: string; n: number }[] | undefined): [string, string][] =>
  unlisted(c, x, values).flatMap((v): [string, string][] => { const to = valueOf(t.name, c, v.value, x!.from![0]); return to ? [[v.value, to]] : []; });
function unlisted(c: ColumnDef, x: ColumnMapping | undefined, values: { value: string; n: number }[] | undefined): { value: string; n: number }[] {
  if (!c.enum || !x?.from?.length || !values || x.transform === 'side' || x.codes?.['*'] !== undefined) return [];
  return values.filter((v) => !c.enum!.includes(v.value) && !(x.transform === 'code' && x.codes?.[v.value]));
}
/** 이름만 적은 목록. 길면 뒤를 줄인다 */
export const refText = (list: Ref[], max = 3): string => `${list.slice(0, max).map((x) => x.name).join(', ')}${list.length > max ? ` 외 ${int(list.length - max)}개` : ''}`;

/** 거르는 조건 때문에 읽지 않는데, 그래도 되는지 아직 정하지 않은 값과 그 줄 수 */
export interface Left { column: string; values: string[]; n: number }
export interface Review { /** 다른 회사의 자료가 섞이거나, 이 법인의 자료가 빠질 수 있다는 말 */ mixed: string | null; left: Left[]; missing: ColumnDef[]; weak: ColumnDef[]; /** 기간을 보는 기준 날짜인데 비어 있는 열 */ undated: ColumnDef[]; /** 비어 있어 지표가 제대로 점검하지 못하는 열 */ blind: ColumnDef[]; done: number; total: number; low: number | null }
/** 금액이 두 열로 나뉜 자료(출금액과 입금액)를 읽는 방법. 두 열을 다 골라야 한다 */
export const TWO: (TransformName | undefined)[] = ['either', 'fx_either', 'side'];
export const halfway = (x: ColumnMapping | undefined): boolean => !!x && TWO.includes(x.transform) && x.from?.length === 1;
export function review(m: TableMapping, seen?: MapReview | null): Review {
  const t = targetOf(m);
  const cols = t.columns.filter((c) => c.name !== 'entity_code');
  const on = cols.filter((c) => filled(m.columns[c.name]));
  const marks = on.map((c) => m.columns[c.name].confidence).filter((n): n is number => n != null);
  const missing = cols.filter((c) => (mustHave(t, c) && !filled(m.columns[c.name])) || halfway(m.columns[c.name]));
  const undated = cols.filter((c) => c.name === t.dateColumn && !filled(m.columns[c.name]) && !missing.includes(c));
  const odd = (c: ColumnDef) => unknownValues(t, c, m.columns[c.name], seen?.values[m.target]?.[c.name]).length > 0;
  // 서버에 다시 묻는 동안에도 방금 정한 값은 정한 것으로 본다
  const own = companyFilter(m);
  const open = !!own?.values.length && (seen?.companies[m.target] ?? []).some((v) => ![...own.values, ...(own.skip ?? [])].some((x) => sameCompany(x, v)));
  const left = (m.filter ?? []).flatMap((f): Left[] => {
    const x = seen?.unread[m.target]?.find((y) => y.column === f.column);
    const values = x ? undecided(f, x, f === own).filter((v) => !f.values.includes(v)) : [];
    return values.length ? [{ column: f.column, values, n: x!.values.filter((v) => values.includes(v.value)).reduce((n, v) => n + v.n, 0) }] : [];
  });
  return { mixed: m.whole ? null : companyValues(m).length ? (open ? seen?.plants[m.target] ?? null : null) : seen?.company[m.target] ?? null, left, missing, undated, weak: on.filter((c) => (m.columns[c.name].confidence ?? 100) < SURE || odd(c)), blind: cols.filter((c) => !filled(m.columns[c.name]) && !missing.includes(c) && !undated.includes(c) && seen?.needs[m.target]?.[c.name]), done: on.length, total: cols.length, low: marks.length ? Math.min(...marks) : null };
}
export const problems = (r: Review): number => (r.mixed ? 1 : 0) + r.left.length + r.missing.length + r.undated.length + r.weak.length;

/** 조건에 적는 값. 빈 글자는 그 칸이 빈 줄이다 */
export const valueText = (v: string): string => v || '빈칸';

/** 이미 받는 자료와 같아 보이는 시트에 하는 말. 함께 받을 수 있으면 읽지 않을 열을, 없으면 모자란 열을 적는다 */
export function kinText(x: Partial<Kin>): string {
  const [same] = x.same ?? [];
  if (same) return `${josa(`'${same.source}'`, '과', '와')} 열 이름이 같습니다.${same.extra?.length ? ` 이 시트에만 있는 ${same.extra.join(', ')} 열은 읽지 않습니다.` : ''}`;
  return x.like ? `${josa(`'${x.like.source}'`, '과', '와')} 같은 자료로 보이지만 ${x.like.lack.join(', ')} 열이 없습니다. 함께 받으면 없는 것을 비어 있는 것으로 보게 되므로, 이 파일만 새 연결로 올려 주세요.` : '';
}

/** 열 하나를 받는 변환. 나머지는 여러 열을 함께 써서 자동 맞춤만 만든다 */
const SINGLE: TransformName[] = ['none', 'trim', 'number', 'int', 'date', 'datetime', 'month', 'upper', 'flag', 'code', 'minus_sign', 'strip_zero'];
/** 화면에서 고를 수 있는 바꾸는 방법. 환율 계산은 원화 열에서만, 100 단위는 환율 열에서만 뜻이 있다 */
export const ways = (c: ColumnDef): TransformName[] => [...SINGLE, ...(c.type === 'krw' ? ['fx_krw' as const] : []), ...(c.name === 'rate_krw' ? ['fx_rate' as const] : []), ...(/^amount/.test(c.name) ? ['either' as const] : []), ...(c.name === 'amount_krw' ? ['fx_either' as const] : []), ...(c.name === 'direction' ? ['side' as const] : [])];
/** 두 번째 열을 함께 쓰는 방법과 그 열의 이름 */
export const PAIR: Partial<Record<TransformName, { label: string; none: string }>> = {
  datetime: { label: '시각이 적힌 열', none: '날짜와 시각이 한 열에 있음' },
  fx_krw: { label: '통화가 적힌 열', none: '모두 이 법인의 통화' },
  fx_rate: { label: '환율 단위가 적힌 열', none: '엔, 동, 루피아만 100으로 나누기' },
  either: { label: '이 열이 비었을 때 읽을 열', none: '열을 골라 주세요' },
  fx_either: { label: '이 열이 비었을 때 읽을 열', none: '열을 골라 주세요' },
  side: { label: '입금액이 적힌 열', none: '열을 골라 주세요' },
};
/** 화면에서 고칠 수 있는 짝인지. 여러 열을 엮은 것은 자동 맞춤의 결과를 그대로 둔다 */
export const editable = (c: ColumnDef, x: ColumnMapping | undefined): boolean => !!x?.from?.length && ways(c).includes(x.transform ?? 'none') && x.from.length <= (PAIR[x.transform!] ? 2 : 1);
export const UNITS: { value: number; label: string }[] = [{ value: 1, label: '적힌 그대로' }, { value: 1000, label: '천 단위 (1,000배)' }, { value: 1e4, label: '만 단위 (10,000배)' }, { value: 1e6, label: '백만 단위 (1,000,000배)' }, { value: 1e8, label: '억 단위 (100,000,000배)' }, { value: 0.01, label: '100으로 나누기' }];
export const transformLabel = (t: TransformName | undefined): string => (t === 'flag' ? '예, 아니요로' : t === 'fx_krw' ? '환율로 원화 계산' : t === 'fx_rate' ? '100 단위 환율을 1 단위로' : t === 'none' || !t ? '그대로 넣기' : TRANSFORM_LABEL[t]);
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
/** 시작해서 끝날 때까지 걸린 시간을 문장으로 */
export const tookText = (a: string, b: string | null): string => { if (!b) return '아직 끝나지 않았습니다.'; const s = Math.max(0, Math.round((Date.parse(`${b.replace(' ', 'T')}Z`) - Date.parse(`${a.replace(' ', 'T')}Z`)) / 1000)); return s ? `${s >= 60 ? `${Math.floor(s / 60)}분 ` : ''}${s % 60 ? `${s % 60}초 ` : ''}걸렸습니다.` : '1초도 걸리지 않았습니다.'; };
export const quoted = (s: string, a: string, b: string): string => `'${s}'${josa(s, a, b).slice(s.length)}`;

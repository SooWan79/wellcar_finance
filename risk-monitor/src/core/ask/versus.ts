// 둘을 견주는 말을 읽는다: 'A가 B보다', 'A와 B 중 어느 쪽', 'A와 B의 차이'. 무엇끼리 견줄지는 parse가 정한다.
import { BASES, COND, VALUES } from './semantic.ts';
import type { DimKey, ValueWord } from './semantic.ts';
import type { Reading } from './text.ts';

const THAN = /^(?:쪽|측|에서|에|의 ?(?:것|거))?보다(?:는|도|야)?(?: ?더)?(?![가-힣])/;
const AMONG = /^(?:들|의|은|는|이)? ?(?:둘|셋|두 ?(?:곳|법인|회사)|세 ?(?:곳|법인|회사))? ?(?:중|가운데)(?:에서는?|에)?(?![가-힣])/;
/** '어느 쪽이', '뭐가 더' */
export const WHICH = /(?<![가-힣])(?:뭐가|무엇이|어느 ?(?:쪽|것|거|편)(?:이|가|에서|의|은)?|어느 ?게|어떤 ?(?:쪽|것|게)(?:이)?)(?![가-힣])/;
/** '차이', '차이가 나는' */
export const GAP = /(?<![가-힣])차이(?:액)?(?:가|는|은|를|이|도)?(?: ?(?:나|났|난|있)[가-힣]*)?(?![가-힣])/;

/** '평균보다'. '평균 매출보다'의 평균은 따로 본다 */
export const AVERAGE = /(?<![가-힣])(?:전체 ?|그룹 ?|전사 ?)?평균(?: ?금액)?(?:치|값)?보다(?:는|도)?(?: ?더)?(?![가-힣])/;
/** 아직 뜻을 읽지 못한 '보다' */
export const LEFT = /(?<=[가-힣0-9a-z%\u0001] ?)보다(?:는|도)?(?: ?더)?(?= |$)/;
/** 견주어 고를 때의 '달, 분기, 요일' */
export const WHEN = /(?<=[\u0001 ])(달|분기|해|날|주|요일|시간대)(?:은|는|이|가|도|을|를)?(?= |$)/;

const eatAt = (t: Reading, end: number, re: RegExp): boolean => {
  const m = re.exec(t.s.slice(end));
  if (m) t.eat(end, end + m[0].length);
  return !!m;
};
/** 알아들은 말 바로 뒤에 붙은 '보다'를 지운다. 있었으면 그 말이 견줄 기준이다 */
export const eatThan = (t: Reading, end: number): boolean => eatAt(t, end, THAN);
/** '전자와 케미칼 중'처럼 뒤에 '중'이 붙었는지 */
export const isAmong = (t: Reading, end: number): boolean => AMONG.test(t.s.slice(end));

/** 때와 곳은 이름 앞에 그대로 붙인다: '심야 카드 사용' */
export const BEFORE: Record<string, string> = { workday: '평일', foreign: '외화', night: '심야', dawn: '새벽', weekend: '주말', holiday: '휴일', public_holiday: '공휴일', abroad: '해외', domestic: '국내', vendor_abroad: '해외 거래처', vendor_domestic: '국내 거래처', customer_abroad: '해외 고객', customer_domestic: '국내 고객' };
/** 조건으로 읽지만 값의 하나이기도 한 것. 같은 기준의 다른 값과 견줄 때는 값으로 본다 */
export const AS_VALUE: Record<string, [DimKey, string]> = { manual: ['source', '수기'] };

/** 견줄 한쪽. 'only:leave_type=병가=병가'처럼 측정값 앞에 붙여 그 가운데 이쪽만 더한다 */
export const sideOf = (dim: string, value: string | number, say: string): string | null => (/[:=]/.test(`${value}${say}`) ? null : `only:${dim}=${value}=${say}`);
/** 한 값에만 건 조건과 기준의 이름. 조건은 '#weekend'처럼 #이 앞에 붙는다 */
export const sideKeys = (measures: string[]): string[] => measures.flatMap((k) => [...k.matchAll(/only:([^=]*)=/g)].map(([, d]) => d));
export interface Side { say: string; sql: string; joins: string[] }
/** 견줄 한쪽을 고르는 식. 이 자료에서 고를 수 없으면 비운다 */
export function readSide(key: string, table: string): Side | null {
  const [dim, value, say] = key.replace(/^only:/, '').split('=');
  const base = BASES[table];
  if (!base) return null;
  if (dim === 'entity') return { say, sql: `${base.a}.entity_code = '${value}'`, joins: [] };
  if (dim.startsWith('#')) {
    const on = COND[dim.slice(1)]?.on[table];
    // 날수나 시각이 든 조건은 한쪽만 떼어 셀 수 없다. 오늘 날짜는 SQL을 다 만든 뒤에 채운다
    return on?.sql && !/\{(?!today\})/.test(on.sql) ? { say, sql: / OR /.test(on.sql) ? `(${on.sql})` : on.sql, joins: on.joins ?? [] } : null;
  }
  const word: ValueWord | undefined = VALUES.find((v) => v.dim === dim && String(v.value) === value && v.on[table]);
  const col = word?.on[table] ?? base.dims[dim as DimKey];
  if (!col) return null;
  const v = word?.value ?? value;
  return { say, sql: `${col.sql} = ${typeof v === 'number' ? v : `'${v.replace(/'/g, "''")}'`}`, joins: col.joins ?? [] };
}

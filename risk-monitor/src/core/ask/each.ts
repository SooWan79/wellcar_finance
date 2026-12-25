// '법인당 매출', '거래처 한 곳당 매입액', '직원 수로 나눈 카드 사용액'처럼 합계를 대상의 수로 나누어 보려는 말을 읽는다.
// 이 말을 '법인별'로 읽으면 순위를, 그냥 '평균'으로 읽으면 한 건의 평균을 답하게 되므로 따로 읽는다.
import { DIMS } from './semantic.ts';
import type { DimKey } from './semantic.ts';
import { wordRegex } from './text.ts';
import type { Reading } from './text.ts';

/** 무엇으로 나눌지. doer는 '작성자당'처럼 무슨 일을 한 사람인지 말한 것이다 */
export interface One { keys: DimKey[]; say: string; doer?: true }

const COUNTED = '(?: ?(?:하나|(?:한|1) ?(?:곳|군데|개|명|사람)))?';
const BY = '(?: ?당|(?:의)? ?수로 ?(?:나눈|나누면|나눠서?|나누어서?))(?=(?:의|은|는|이|으로)?(?: |$|\\u0001))';
const MEAN = '(?: ?평균(?:적으로|적인|으로|은|이)?(?= |$|\\u0001))?';
const STAFF = '(?:임직원|직원|사원|구성원)(?:들)?';
/** 사람 수로 나누는 말. 접대비의 '1인당'은 참석자 한 사람당이라 여기서 읽지 않는다 */
const HEAD = new RegExp(`(?<![가-힣a-z0-9])(?:${STAFF} ?)?(?:한|1) ?(?:사람|명|인)${BY}${MEAN}`);
const PERSON = new RegExp(`(?<![가-힣a-z0-9])(?<!(?:한|1) ?)(?:${STAFF}|사람(?:들)?)${COUNTED}${BY}${MEAN}`);
const PLACE = new RegExp(`(?<![가-힣a-z0-9])(?:한|1) ?(곳|군데)${BY}${MEAN}`);
const SKIP = new Set(['hour', 'weekday', 'emp']);

const words = (list: string[]): string => `${wordRegex(`(?:${list.slice().sort((a, b) => b.length - a.length).join('|')})(?:들)?`).source}${COUNTED}${BY}${MEAN}`;
let dims: { re: RegExp; key: DimKey; doer?: true }[] | null = null;
/** '법인당', '고객 한 곳당'을 읽는다. guests면 '1인당'이 참석자를 가리킬 수 있어 그 말은 남겨 둔다 */
export function readOne(t: Reading, guests: boolean, places: DimKey[]): One | null {
  // '작성자당', '영업사원당'은 그 일을 한 사람의 수로 나눈다
  dims ??= [...(Object.entries(DIMS) as [DimKey, (typeof DIMS)[DimKey]][]).filter(([k, d]) => !d.time && !SKIP.has(k)).map(([key, d]) => ({ key, re: new RegExp(words(d.words)) })),
    { key: 'emp', doer: true, re: new RegExp(words(DIMS.emp.words.filter((w) => !/^(?:임?직원|사원|사람|개인|인물)$/.test(w)))) }];
  const head = guests ? null : t.take(HEAD);
  if (head) return { keys: ['emp'], say: head[0].trim() };
  const found = dims.map(({ re, key, doer }) => ({ key, doer, m: re.exec(t.s) })).filter((x): x is { key: DimKey; doer: true | undefined; m: RegExpExecArray } => !!x.m).sort((a, b) => b.m[0].length - a.m[0].length);
  if (found.length) {
    const { m } = found[0];
    t.eat(m.index, m.index + m[0].length);
    return { keys: found.filter((x) => x.m.index === m.index && x.m[0].length === m[0].length).map((x) => x.key), say: m[0].trim(), ...(found[0].doer ? { doer: true as const } : {}) };
  }
  const person = t.take(PERSON);
  if (person) return { keys: ['emp'], say: person[0].trim() };
  const place = t.take(PLACE);
  return place ? { keys: places, say: place[0].trim() } : null;
}
/** 사람마다 나누어 볼 뜻이 있는 자료. 매출이나 지급은 거래를 적은 사람이 있어도 그 사람이 벌거나 쓴 돈이 아니다 */
export const PERSONAL = new Set(['card_transactions', 'payroll', 'leaves', 'business_trips', 'access_logs']);
/** 나눌 대상을 부르는 이름. 거래를 적은 사람은 그 일의 이름으로 부른다 */
export const oneSay = (d: DimKey, base: string): string => (d !== 'emp' || PERSONAL.has(base) ? DIMS[d].label : /^(?:ar_invoices|sales_)/.test(base) ? '영업 담당자' : base === 'purchase_orders' ? '요청자' : '작성자');

// 목표에 적은 말에서 무엇을, 어느 법인을, 어느 기간에 볼지 읽는다.
import type { EntityNode } from '../api/contract.ts';
import type { ProcessCode } from '../types.ts';
import { addDays, addMonths, monthEnd, monthOf, monthStart, weekStart } from '../time.ts';
import type { Period } from './inquiry.ts';

const flat = (s: string): string => s.replace(/\s+/g, '').toLowerCase();

/** 절차마다 어울리는 말과 무게. 여러 절차에 걸치는 흔한 말은 가볍게 둔다 */
const WORDS: Record<string, [string, number][]> = {
  bank: [['계좌를바꾼', 4], ['계좌변경', 4], ['바뀐계좌', 4], ['계좌가바뀐', 4], ['송금사기', 4], ['사칭', 4], ['계좌', 2], ['송금', 2], ['지급', 1]],
  card: [['법인카드', 4], ['카드', 3], ['접대비', 3], ['유흥', 3], ['상품권', 3], ['회식', 2], ['가맹점', 3], ['심야사용', 2]],
  overseas: [['해외법인', 4], ['해외', 3], ['법인비교', 3], ['법인끼리', 3], ['비교', 1], ['현지법인', 3]],
  purchase: [['분할발주', 4], ['발주없는', 4], ['직무분리', 3], ['발주', 3], ['구매', 3], ['송장', 2], ['수의계약', 3], ['입찰', 3], ['단가', 2], ['하도급', 2], ['지급통제', 3], ['승인', 1]],
  revenue: [['밀어내기', 4], ['분기말', 3], ['매출', 3], ['채권', 3], ['반품', 3], ['외상', 3], ['연체', 3], ['미수', 3], ['여신', 3], ['고객', 1], ['할인', 2]],
  access: [['퇴직자', 4], ['퇴사자', 4], ['퇴사', 3], ['계정', 3], ['권한', 3], ['로그인', 3], ['다운로드', 4], ['유출', 4], ['접속', 3], ['보안', 3], ['직무분리', 2]],
  stock: [['재고', 4], ['폐기', 4], ['창고', 3], ['실사', 3], ['불량', 2], ['생산', 1]],
  links: [['연결고리', 4], ['임직원', 3], ['직원과거래처', 4], ['특수관계', 3], ['가공거래처', 4], ['이해상충', 4], ['친인척', 4], ['같은계좌', 3], ['관계', 1], ['유령', 3], ['한계좌', 3]],
  weekly: [['주간', 4], ['브리핑', 4], ['이번주', 2], ['지난주', 2], ['요약', 2], ['보고', 1], ['경영진', 2]],
};

/** 준비한 절차가 없는 업무. 종합 점검을 이 업무로 좁힌다 */
const FIELDS: [ProcessCode, string[]][] = [
  ['EHS', ['안전', '사고', '재해']], ['CTR', ['계약', '도급']], ['TRY', ['자금', '현금', '환율', '환헤지', '외화', '부채', '은행', '이체']],
  ['HRM', ['급여', '근로', '인사', '퇴직률', '야근']], ['R2R', ['결산', '전표', '회계', '가지급', '고정자산', '공사원가', '적요']],
  ['SUB', ['내부거래']], ['CMP', ['제재', '컴플라이언스', '준법', '수출통제', '하도급대금']],
];

export interface Goal { book: string | null; fields: ProcessCode[]; entities: string[]; period: Period | null }

export function readGoal(text: string, entities: EntityNode[], today: string): Goal {
  const t = flat(text);
  const named = findEntities(t, entities);
  // 법인 이름을 뺀 나머지에서 주제를 찾는다. '누리벨케미칼 유럽'의 이름이 '해외 비교'로 읽히지 않게 하기 위해서다
  const score = Object.entries(WORDS).map(([id, words]) => ({ id, n: words.reduce((a, [w, k]) => a + (named.rest.includes(w) ? k : 0), 0) })).sort((a, b) => b.n - a.n)[0];
  const fields = FIELDS.filter(([, words]) => words.some((w) => named.rest.includes(w))).map(([p]) => p);
  const book = score.n >= 2 && !(fields.length && score.n < 3) ? score.id : null;
  return { book, fields: book ? [] : fields, entities: named.codes, period: findPeriod(t, today) };
}

function findEntities(t: string, entities: EntityNode[]): { codes: string[]; rest: string } {
  let rest = t;
  const hit = new Set<string>();
  const names = entities.flatMap((e) => {
    const words = [e.entity_code, e.entity_name, e.short_name];
    if (e.entity_type === 'OVERSEAS') words.push(e.country_name, e.short_name.split(' ').at(-1) ?? '');
    return words.filter((w) => w && w.length >= 2).map((w) => ({ w: flat(w), code: e.entity_code }));
  }).sort((a, b) => b.w.length - a.w.length);
  for (const { w } of names) {
    if (!rest.includes(w)) continue;
    const under = /^(와|과)?(그)?(하위|산하|계열|자회사)/.test(rest.slice(rest.indexOf(w) + w.length));
    for (const n of names.filter((x) => x.w === w)) {
      hit.add(n.code);
      if (under) for (const e of entities) if (e.path.includes(n.code)) hit.add(e.entity_code);
    }
    rest = rest.split(w).join(' ');
  }
  if (!hit.size && /국내(계열사|법인|회사)?/.test(rest) && !rest.includes('해외')) for (const e of entities) if (e.entity_type !== 'OVERSEAS') hit.add(e.entity_code);
  return { codes: entities.filter((e) => hit.has(e.entity_code)).map((e) => e.entity_code), rest };
}

const clampEnd = (d: string, today: string): string => (d > today ? today : d);

function findPeriod(t: string, today: string): Period | null {
  const year = Number(today.slice(0, 4));
  const month = monthOf(today);
  const months = (a: string, b: string, label: string): Period | null => (monthStart(a) > today || a > b ? null : { from: monthStart(a), to: clampEnd(monthEnd(b), today), label });
  let m = /최근(\d{1,3})(일|주|개월|달|년)/.exec(t);
  if (m) {
    const n = Math.min(Number(m[1]), m[2] === '년' ? 2 : 400);
    if (n > 0) {
      if (m[2] === '일' || m[2] === '주') return { from: addDays(today, 1 - (m[2] === '주' ? n * 7 : n)), to: today, label: `최근 ${n}${m[2]}` };
      const back = m[2] === '년' ? n * 12 : n;
      return { from: `${addMonths(month, -back)}${today.slice(7) > '-28' ? '-28' : today.slice(7)}`, to: today, label: m[2] === '년' ? `최근 ${n}년` : `최근 ${n}개월` };
    }
  }
  const quarter = (y: number, n: number, label: string): Period | null => { const a = `${y}-${String((n - 1) * 3 + 1).padStart(2, '0')}`; return months(a, addMonths(a, 2), label); };
  const now = Math.ceil(Number(today.slice(5, 7)) / 3);
  m = /(?:(20\d{2})년)?([1-4])분기/.exec(t);
  if (m) { const n = Number(m[2]); const y = m[1] ? Number(m[1]) : n > now ? year - 1 : year; return quarter(y, n, `${y}년 ${n}분기`); }
  if (/(지난|저번|전)분기/.test(t)) return now === 1 ? quarter(year - 1, 4, `${year - 1}년 4분기`) : quarter(year, now - 1, `${year}년 ${now - 1}분기`);
  if (/이번분기/.test(t)) return quarter(year, now, '이번 분기');
  m = /(?:(20\d{2})년)?(1[0-2]|[1-9])월(?:부터|에서|~|-)(1[0-2]|[1-9])월/.exec(t);
  if (m) { const y = m[1] ? Number(m[1]) : year; const [a, b] = [Number(m[2]), Number(m[3])]; const s = `${b < a ? y - 1 : y}-${String(a).padStart(2, '0')}`; return months(s, `${y}-${String(b).padStart(2, '0')}`, `${a}월부터 ${b}월까지`); }
  m = /(?:(20\d{2})년)?(1[0-2]|[1-9])월/.exec(t);
  if (m) { const n = Number(m[2]); const y = m[1] ? Number(m[1]) : `${year}-${String(n).padStart(2, '0')}` > month ? year - 1 : year; const a = `${y}-${String(n).padStart(2, '0')}`; return months(a, a, `${y}년 ${n}월`); }
  if (/(지난달|전월|저번달|지난한달)/.test(t)) { const a = addMonths(month, -1); return months(a, a, '지난달'); }
  if (/(이번달|이달|당월)/.test(t)) return months(month, month, '이번 달');
  if (/(지난주|저번주|전주)/.test(t)) { const a = addDays(weekStart(today), -7); return { from: a, to: addDays(a, 6), label: '지난주' }; }
  if (/(이번주|금주)/.test(t)) return { from: weekStart(today), to: today, label: '이번 주' };
  if (/(올해|금년)/.test(t)) return { from: `${year}-01-01`, to: today, label: '올해' };
  if (/(작년|지난해|전년)/.test(t)) return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31`, label: '작년' };
  return null;
}

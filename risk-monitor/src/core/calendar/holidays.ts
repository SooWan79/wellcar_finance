// 나라별 공휴일 기본 자료. 회사가 휴일 표를 연결하지 않아도 휴일 지표가 평일 공휴일을 가려내게 한다.
// 정부가 해마다 고시하는 날은 고시를 확인한 해만 적고, 확인하지 못한 해는 FIRM에 드러낸다. 짐작한 날을 넣으면 평일 거래가 휴일 거래로 잘못 잡힌다.
import { addDays, addMonths, isWeekend, weekday } from '../time.ts';

export type Day = [date: string, name: string];

/** 기본 자료가 담는 해 */
export const HOLIDAY_YEARS = { from: 2025, to: 2028 } as const;

const SEOLLAL: Record<number, string> = { 2025: '2025-01-29', 2026: '2026-02-17', 2027: '2027-02-07', 2028: '2028-01-27', 2029: '2029-02-13' };
/** 중국과 베트남, 싱가포르 등의 음력 설. 2027년과 2028년은 시차 때문에 한국보다 하루 빠르다 */
const LUNAR_NEW_YEAR: Record<number, string> = { 2025: '2025-01-29', 2026: '2026-02-17', 2027: '2027-02-06', 2028: '2028-01-26', 2029: '2029-02-13' };
const CHUSEOK: Record<number, string> = { 2025: '2025-10-06', 2026: '2026-09-25', 2027: '2027-09-15', 2028: '2028-10-03', 2029: '2029-09-22' };
const BUDDHA: Record<number, string> = { 2025: '2025-05-05', 2026: '2026-05-24', 2027: '2027-05-13', 2028: '2028-05-02', 2029: '2029-05-20' };
const HUNG_KINGS: Record<number, string> = { 2025: '2025-04-07', 2026: '2026-04-26', 2027: '2027-04-16', 2028: '2028-04-04', 2029: '2029-04-23' };
const QINGMING: Record<number, string> = { 2025: '2025-04-04', 2026: '2026-04-05', 2027: '2027-04-05', 2028: '2028-04-04', 2029: '2029-04-04' };
const DRAGON_BOAT: Record<number, string> = { 2025: '2025-05-31', 2026: '2026-06-19', 2027: '2027-06-09', 2028: '2028-05-28', 2029: '2029-06-16' };
const CHUNG_YEUNG: Record<number, string> = { 2025: '2025-10-29', 2026: '2026-10-18', 2027: '2027-10-08', 2028: '2028-10-26' };

/** 서방 교회의 부활절 */
function easter(y: number): string {
  const a = y % 19; const b = Math.floor(y / 100); const c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return `${y}-${String(Math.floor(n / 31)).padStart(2, '0')}-${String((n % 31) + 1).padStart(2, '0')}`;
}
/** 그달의 n번째 요일. n이 -1이면 마지막 */
function nthWeekday(y: number, m: number, w: number, n: number): string {
  const first = `${y}-${String(m).padStart(2, '0')}-01`;
  if (n < 0) {
    const last = addDays(`${addMonths(first, 1)}-01`, -1);
    return addDays(last, -((weekday(last) - w + 7) % 7));
  }
  return addDays(first, ((w - weekday(first) + 7) % 7) + 7 * (n - 1));
}
const around = (base: string | undefined, name: string, from: number, to: number): Day[] => {
  if (!base) return [];
  return Array.from({ length: to - from + 1 }, (_, i): Day => [addDays(base, from + i), name]);
};
/** '01-01 신정, 05-01 노동절'처럼 날짜가 정해진 날 */
const fixed = (y: number, list: string): Day[] => list.split(', ').map((x): Day => [`${y}-${x.slice(0, 5)}`, x.slice(6)]);
/** 해마다 고시되는 날. '03-10 이둘피트리, 03-26 …'을 해별로 적는다 */
const listed = (y: number, byYear: Record<number, string>): Day[] => (byYear[y] ? fixed(y, byYear[y]) : []);
/** 쉬는 날과 겹치면 뒤에 오는 첫 평일을 쉬는 나라. on은 겹쳤다고 보는 요일 */
function moved(days: Day[], on: number[] = [0, 6], taken: Day[] = []): Day[] {
  const off = new Set([...days, ...taken].map((d) => d[0]));
  return [...days, ...days.filter((d) => on.includes(weekday(d[0]))).map(([d, name]): Day => {
    let x = addDays(d, 1);
    while (isWeekend(x) || off.has(x)) x = addDays(x, 1);
    off.add(x);
    return [x, `${name} 대체휴일`];
  })];
}

/** 노동절과 제헌절은 2026년부터 관공서 공휴일이고 대체공휴일도 생긴다. 그 전의 근로자의 날은 대체 없이 하루 쉬었다 */
function korea(y: number): Day[] {
  const recent: Day[] = y >= 2026 ? [[`${y}-05-01`, '노동절'], [`${y}-07-17`, '제헌절']] : [];
  const single: Day[] = [[`${y}-03-01`, '삼일절'], [`${y}-05-05`, '어린이날'], ...around(BUDDHA[y], '부처님오신날', 0, 0), ...recent, [`${y}-08-15`, '광복절'], [`${y}-10-03`, '개천절'], [`${y}-10-09`, '한글날'], [`${y}-12-25`, '성탄절']];
  const blocks = [around(SEOLLAL[y], '설 연휴', -1, 1), around(CHUSEOK[y], '추석 연휴', -1, 1)];
  const once = listed(y, { 2025: '01-27 임시공휴일, 05-01 근로자의 날, 06-03 대통령 선거일', 2026: '06-03 전국동시지방선거일', 2028: '04-12 국회의원 선거일' });
  const days: Day[] = [[`${y}-01-01`, '신정'], [`${y}-06-06`, '현충일'], ...single, ...blocks.flat(), ...once];
  const taken = new Set(days.map((d) => d[0]));
  const add = (from: string, name: string) => {
    let d = addDays(from, 1);
    while (isWeekend(d) || taken.has(d)) d = addDays(d, 1);
    taken.add(d);
    days.push([d, `대체공휴일(${name})`]);
  };
  // 명절 연휴는 일요일이나 다른 공휴일과 겹칠 때, 나머지는 토요일과 겹쳐도 대체공휴일이 생긴다
  const doubled = (d: string) => days.filter((x) => x[0] === d).length > 1;
  for (const b of blocks) if (b.some((x) => weekday(x[0]) === 0 || doubled(x[0]))) add(b[2][0], b[0][1]);
  const inBlock = new Set(blocks.flat().map((x) => x[0]));
  const seen = new Set<string>();
  for (const [d, name] of single) {
    if (inBlock.has(d) || seen.has(d)) continue;
    seen.add(d);
    if (isWeekend(d) || doubled(d)) add(d, name);
  }
  return days;
}
/** 설 연휴 닷새를 언제 시작할지는 해마다 고시된다. 고시 전인 해는 어느 쪽이어도 쉬는 나흘만 적는다 */
function vietnam(y: number): Day[] {
  const [from, to] = ({ 2025: [-2, 2], 2026: [-1, 3], 2027: [-2, 2] } as Record<number, [number, number]>)[y] ?? [-1, 2];
  return moved([...fixed(y, `01-01 신정, 04-30 통일절, 05-01 노동절, 09-02 국경절${y >= 2026 ? ', 11-24 문화의 날' : ''}`), ...around(LUNAR_NEW_YEAR[y], '뗏 연휴', from, to), ...around(HUNG_KINGS[y], '훙왕 기일', 0, 0),
    ...listed(y, { 2025: '09-01 국경절', 2026: '09-01 국경절', 2027: '09-03 국경절' })]);
}
/** 국무원이 고시한 쉬는 날. 주말에 대신 일하는 날은 휴일 표로 나타낼 수 없다 */
function china(y: number): Day[] {
  const span = (from: string, n: number, name: string) => around(`${y}-${from}`, name, 0, n - 1);
  const plan: Record<number, Day[]> = {
    2025: [...span('01-01', 1, '신정'), ...span('01-28', 8, '춘절 연휴'), ...span('04-04', 3, '청명절'), ...span('05-01', 5, '노동절'), ...span('05-31', 3, '단오절'), ...around(CHUSEOK[2025], '중추절', 0, 0), ...span('10-01', 8, '국경절')],
    2026: [...span('01-01', 3, '신정'), ...span('02-15', 9, '춘절 연휴'), ...span('04-04', 3, '청명절'), ...span('05-01', 5, '노동절'), ...span('06-19', 3, '단오절'), ...span('09-25', 3, '중추절'), ...span('10-01', 7, '국경절')],
    2027: [...span('01-01', 3, '신정'), ...span('02-05', 9, '춘절 연휴'), ...span('04-03', 3, '청명절'), ...span('05-01', 5, '노동절'), ...span('06-09', 1, '단오절'), ...span('09-15', 1, '중추절'), ...span('10-01', 7, '국경절')],
  };
  // 고시 전인 해는 법으로 정한 날만 적는다
  return plan[y] ?? [...around(LUNAR_NEW_YEAR[y], '춘절 연휴', -1, 2), ...around(QINGMING[y], '청명절', 0, 0), ...around(DRAGON_BOAT[y], '단오절', 0, 0), ...around(CHUSEOK[y], '중추절', 0, 0),
    ...fixed(y, '01-01 신정, 05-01 노동절, 05-02 노동절, 10-01 국경절, 10-02 국경절, 10-03 국경절')];
}
function usa(y: number): Day[] {
  const days = fixed(y, '01-01 새해 첫날, 06-19 노예해방기념일, 07-04 독립기념일, 11-11 재향군인의 날, 12-25 성탄절');
  const observed = days.flatMap(([d, n]): Day[] => (weekday(d) === 6 ? [[addDays(d, -1), `${n} 대체휴일`]] : weekday(d) === 0 ? [[addDays(d, 1), `${n} 대체휴일`]] : []));
  return [...days, ...observed, [nthWeekday(y, 1, 1, 3), '마틴 루서 킹의 날'], [nthWeekday(y, 2, 1, 3), '대통령의 날'], [nthWeekday(y, 5, 1, -1), '현충일'],
    [nthWeekday(y, 9, 1, 1), '노동절'], [nthWeekday(y, 10, 1, 2), '콜럼버스의 날'], [nthWeekday(y, 11, 4, 4), '추수감사절']];
}
/** 델리 중앙정부 관공서가 쉬는 날 */
function india(y: number): Day[] {
  return [...fixed(y, '01-26 공화국의 날, 08-15 독립기념일, 10-02 간디 탄신일, 12-25 성탄절'), [addDays(easter(y), -2), '성금요일'], ...listed(y, {
    2025: '02-26 마하 시바라트리, 03-14 홀리, 03-31 이드 알 피트르, 04-10 마하비르 탄신일, 05-12 부처님오신날, 06-07 바크리드, 07-06 무하람, 08-16 잔마슈타미, 09-05 무함마드 탄신일, 10-20 디왈리, 11-05 구루 나나크 탄신일',
    2026: '03-04 홀리, 03-21 이드 알 피트르, 03-26 람 나바미, 03-31 마하비르 탄신일, 05-01 부처님오신날, 05-28 바크리드, 06-26 무하람, 08-26 무함마드 탄신일, 09-04 잔마슈타미, 10-20 두세라, 11-08 디왈리, 11-24 구루 나나크 탄신일',
    2027: '03-10 이드 알 피트르, 03-23 홀리, 04-15 람 나바미, 04-19 마하비르 탄신일, 05-17 바크리드, 05-20 부처님오신날, 06-16 무하람, 08-25 잔마슈타미, 10-09 두세라, 10-29 디왈리, 11-14 구루 나나크 탄신일',
  })];
}
/** 함께 쉬도록 권하는 날(cuti bersama)은 회사마다 달라 넣지 않는다 */
function indonesia(y: number): Day[] {
  const e = easter(y);
  return [...fixed(y, '01-01 신정, 05-01 노동절, 06-01 판차실라의 날, 08-17 독립기념일, 12-25 성탄절'), ...around(LUNAR_NEW_YEAR[y], '음력 설', 0, 0), [addDays(e, -2), '성금요일'], [addDays(e, 39), '예수승천일'], ...listed(y, {
    2025: '01-27 이스라 미라즈, 03-29 녜피, 03-31 이둘피트리, 04-01 이둘피트리, 05-12 와이삭, 06-06 이둘아드하, 06-27 이슬람 새해, 09-05 무함마드 탄신일',
    2026: '01-16 이스라 미라즈, 03-19 녜피, 03-21 이둘피트리, 03-22 이둘피트리, 05-27 이둘아드하, 05-31 와이삭, 06-16 이슬람 새해, 08-25 무함마드 탄신일',
    2027: '01-05 이스라 미라즈, 03-08 녜피, 03-10 이둘피트리, 03-11 이둘피트리, 05-17 이둘아드하, 05-20 와이삭, 06-06 이슬람 새해, 08-15 무함마드 탄신일, 12-26 이스라 미라즈',
  })];
}
/** 일요일과 겹치면 그 뒤 첫 평일을 쉬고, 휴일 사이에 낀 평일도 쉰다 */
function japan(y: number): Day[] {
  const equinox = listed(y, { 2025: '03-20 춘분, 09-23 추분', 2026: '03-20 춘분, 09-23 추분', 2027: '03-21 춘분, 09-23 추분', 2028: '03-20 춘분, 09-22 추분' });
  const days = moved([...fixed(y, '01-01 신정, 02-11 건국기념일, 02-23 일왕 탄생일, 04-29 쇼와의 날, 05-03 헌법기념일, 05-04 녹색의 날, 05-05 어린이날, 08-11 산의 날, 11-03 문화의 날, 11-23 근로감사의 날'), ...equinox,
    [nthWeekday(y, 1, 1, 2), '성년의 날'], [nthWeekday(y, 7, 1, 3), '바다의 날'], [nthWeekday(y, 9, 1, 3), '경로의 날'], [nthWeekday(y, 10, 1, 2), '스포츠의 날']], [0]);
  const off = new Set(days.map((d) => d[0]));
  const between = days.map((d) => addDays(d[0], 1)).filter((d) => !off.has(d) && !isWeekend(d) && off.has(addDays(d, 1)));
  return [...days, ...between.map((d): Day => [d, '국민의 휴일'])];
}
/** 태국은행이 고시한 금융기관 휴일. 정부 기관만 쉬는 날은 넣지 않는다 */
function thailand(y: number): Day[] {
  const plan: Record<number, string> = {
    2025: '01-01 신정, 02-12 마카부차, 04-07 짜끄리 왕조 기념일 대체휴일, 04-14 송끄란, 04-15 송끄란, 05-01 노동절, 05-05 국왕 대관식 기념일 대체휴일, 05-12 위사카부차 대체휴일, 06-02 특별 휴일, 06-03 왕비 탄신일, 07-10 아산하부차, 07-28 국왕 탄신일, 08-11 특별 휴일, 08-12 어머니의 날, 10-13 푸미폰 국왕 추모일, 10-23 쭐랄롱꼰 대왕 기념일, 12-05 아버지의 날, 12-10 제헌절, 12-31 섣달그믐',
    2026: '01-01 신정, 01-02 특별 휴일, 03-03 마카부차, 04-06 짜끄리 왕조 기념일, 04-13 송끄란, 04-14 송끄란, 04-15 송끄란, 05-01 노동절, 05-04 국왕 대관식 기념일, 06-01 위사카부차 대체휴일, 06-03 왕비 탄신일, 07-28 국왕 탄신일, 07-29 아산하부차, 08-12 어머니의 날, 10-13 푸미폰 국왕 추모일, 10-23 쭐랄롱꼰 대왕 기념일, 12-07 아버지의 날 대체휴일, 12-10 제헌절, 12-16 특별 휴일, 12-31 섣달그믐',
    2027: '01-01 신정, 02-22 마카부차 대체휴일, 04-06 짜끄리 왕조 기념일, 04-13 송끄란, 04-14 송끄란, 04-15 송끄란, 05-03 노동절 대체휴일, 05-04 국왕 대관식 기념일, 05-20 위사카부차, 06-03 왕비 탄신일, 07-19 아산하부차 대체휴일, 07-28 국왕 탄신일, 08-12 어머니의 날, 10-13 푸미폰 국왕 추모일, 10-25 쭐랄롱꼰 대왕 기념일 대체휴일, 12-06 아버지의 날 대체휴일, 12-10 제헌절, 12-31 섣달그믐',
  };
  return fixed(y, plan[y] ?? '01-01 신정, 04-06 짜끄리 왕조 기념일, 04-13 송끄란, 04-14 송끄란, 04-15 송끄란, 05-01 노동절, 05-04 국왕 대관식 기념일, 06-03 왕비 탄신일, 07-28 국왕 탄신일, 08-12 어머니의 날, 10-13 푸미폰 국왕 추모일, 10-23 쭐랄롱꼰 대왕 기념일, 12-05 아버지의 날, 12-10 제헌절, 12-31 섣달그믐');
}
/** 연방 휴일. 주마다 따로 쉬는 날은 넣지 않는다 */
function malaysia(y: number): Day[] {
  return moved([...fixed(y, '05-01 노동절, 08-31 독립기념일, 09-16 말레이시아의 날, 12-25 성탄절'), ...around(LUNAR_NEW_YEAR[y], '음력 설', 0, 1), [nthWeekday(y, 6, 1, 1), '국왕 탄신일'], ...listed(y, {
    2025: '03-31 하리 라야 푸아사, 04-01 하리 라야 푸아사, 05-12 웨삭, 06-07 하리 라야 하지, 06-27 이슬람 새해, 09-05 무함마드 탄신일, 09-15 특별 휴일, 10-20 디파발리',
    2026: '03-20 특별 휴일, 03-21 하리 라야 푸아사, 03-22 하리 라야 푸아사, 05-27 하리 라야 하지, 05-31 웨삭, 06-17 이슬람 새해, 08-25 무함마드 탄신일, 11-08 디파발리',
    2027: '03-10 하리 라야 푸아사, 03-11 하리 라야 푸아사, 05-17 하리 라야 하지, 05-20 웨삭, 06-06 이슬람 새해, 08-15 무함마드 탄신일, 10-28 디파발리',
  })], [0]);
}
function singapore(y: number): Day[] {
  return moved([...fixed(y, '01-01 신정, 05-01 노동절, 08-09 국경일, 12-25 성탄절'), ...around(LUNAR_NEW_YEAR[y], '음력 설', 0, 1), [addDays(easter(y), -2), '성금요일'], ...listed(y, {
    2025: '03-31 하리 라야 푸아사, 05-03 총선 투표일, 05-12 웨삭, 06-07 하리 라야 하지, 10-20 디파발리',
    2026: '03-21 하리 라야 푸아사, 05-27 하리 라야 하지, 05-31 웨삭, 11-08 디파발리',
    2027: '03-10 하리 라야 푸아사, 05-17 하리 라야 하지, 05-20 웨삭, 10-28 디파발리',
  })], [0]);
}
/** 이드 이틀은 그해에 따로 포고한다 */
function philippines(y: number): Day[] {
  const e = easter(y);
  return [...fixed(y, '01-01 신정, 04-09 용맹의 날, 05-01 노동절, 06-12 독립기념일, 08-21 니노이 아키노의 날, 11-01 만성절, 11-30 보니파시오의 날, 12-08 성모 수태일, 12-25 성탄절, 12-30 리살의 날, 12-31 섣달그믐'),
    [addDays(e, -3), '성목요일'], [addDays(e, -2), '성금요일'], [nthWeekday(y, 8, 1, -1), '영웅의 날'], ...listed(y, {
      2025: '01-29 음력 설, 04-01 이둘피트르, 04-19 성토요일, 05-12 선거일, 06-06 이둘아드하, 10-31 만성절 전날, 12-24 성탄절 전날',
      2026: '02-17 음력 설, 03-20 이둘피트르, 04-04 성토요일, 05-27 이둘아드하, 11-02 위령의 날, 12-24 성탄절 전날',
      2027: '02-06 음력 설, 03-27 성토요일, 11-02 위령의 날, 12-24 성탄절 전날',
    })];
}
/** 행정원 인사행정총처의 달력. 2028년은 고시 전이라 법으로 정한 날만 적는다 */
function taiwan(y: number): Day[] {
  const plan: Record<number, string> = {
    2025: '01-01 개국기념일, 01-27 춘절 연휴, 01-28 춘절 연휴, 01-29 춘절 연휴, 01-30 춘절 연휴, 01-31 춘절 연휴, 02-28 평화기념일, 04-03 어린이날 대체휴일, 04-04 어린이날과 청명절, 05-01 노동절, 05-30 단오절 대체휴일, 05-31 단오절, 09-28 스승의 날, 09-29 스승의 날 대체휴일, 10-06 중추절, 10-10 국경일, 10-24 광복절 대체휴일, 10-25 광복절, 12-25 제헌절',
    2026: '01-01 개국기념일, 02-15 춘절 연휴, 02-16 춘절 연휴, 02-17 춘절 연휴, 02-18 춘절 연휴, 02-19 춘절 연휴, 02-20 춘절 연휴, 02-27 평화기념일 대체휴일, 02-28 평화기념일, 04-03 어린이날 대체휴일, 04-04 어린이날, 04-05 청명절, 04-06 청명절 대체휴일, 05-01 노동절, 06-19 단오절, 09-25 중추절, 09-28 스승의 날, 10-09 국경일 대체휴일, 10-10 국경일, 10-25 광복절, 10-26 광복절 대체휴일, 12-25 제헌절',
    2027: '01-01 개국기념일, 02-04 춘절 연휴, 02-05 춘절 연휴, 02-06 춘절 연휴, 02-07 춘절 연휴, 02-08 춘절 연휴, 02-09 춘절 연휴, 02-10 춘절 연휴, 02-28 평화기념일, 03-01 평화기념일 대체휴일, 04-04 어린이날, 04-05 청명절, 04-06 어린이날 대체휴일, 04-30 노동절 대체휴일, 05-01 노동절, 06-09 단오절, 09-15 중추절, 09-28 스승의 날, 10-10 국경일, 10-11 국경일 대체휴일, 10-25 광복절, 12-24 제헌절 대체휴일, 12-25 제헌절, 12-31 개국기념일 대체휴일',
  };
  if (plan[y]) return fixed(y, plan[y]);
  return [...fixed(y, '01-01 개국기념일, 02-28 평화기념일, 04-04 어린이날, 05-01 노동절, 09-28 스승의 날, 10-10 국경일, 10-25 광복절, 12-25 제헌절'), ...around(LUNAR_NEW_YEAR[y], '춘절 연휴', -2, 2), ...around(QINGMING[y], '청명절', 0, 0), ...around(DRAGON_BOAT[y], '단오절', 0, 0), ...around(CHUSEOK[y], '중추절', 0, 0)];
}
/** 일반 공휴일. 일요일이나 다른 휴일과 겹치면 다음 평일을 쉬고, 토요일은 옮기지 않는다 */
function hongkong(y: number): Day[] {
  const e = easter(y);
  const spring: Day[] = around(LUNAR_NEW_YEAR[y], '음력 설 연휴', 0, 2);
  const days: Day[] = [...fixed(y, '01-01 신정, 05-01 노동절, 07-01 홍콩특별행정구 수립일, 10-01 국경절'), ...spring, [addDays(e, -2), '성금요일'], [addDays(e, -1), '성금요일 이튿날'], [addDays(e, 1), '부활절 월요일'],
    ...around(BUDDHA[y], '부처님오신날', 0, 0), ...around(DRAGON_BOAT[y], '단오절', 0, 0), ...around(CHUSEOK[y], '중추절 이튿날', 1, 1), ...around(CHUNG_YEUNG[y], '중양절', 0, 0)];
  const next = (d: string): string => { let x = d; while (weekday(x) === 0 || days.some((v) => v[0] === x)) x = addDays(x, 1); return x; };
  if (spring.some((d) => weekday(d[0]) === 0)) days.push([addDays(spring[2][0], 1), '음력 설 연휴']);
  for (const [d, name] of [...days]) if (weekday(d) === 0 && name !== '음력 설 연휴') days.push([next(d), `${name} 대체휴일`]);
  if (QINGMING[y]) days.push([next(QINGMING[y]), '청명절']);
  days.push([`${y}-12-25`, '성탄절']);
  let boxing = `${y}-12-26`;
  while (weekday(boxing) === 0) boxing = addDays(boxing, 1);
  return [...days, [boxing, '성탄절 이튿날']];
}
function germany(y: number): Day[] {
  const e = easter(y);
  return [...fixed(y, '01-01 신정, 05-01 노동절, 10-03 통일의 날, 12-25 성탄절, 12-26 성탄절 이튿날'), [addDays(e, -2), '성금요일'], [addDays(e, 1), '부활절 월요일'], [addDays(e, 39), '예수승천일'], [addDays(e, 50), '성령강림절 월요일']];
}
function france(y: number): Day[] {
  const e = easter(y);
  return [...fixed(y, '01-01 신정, 05-01 노동절, 05-08 전승기념일, 07-14 혁명기념일, 08-15 성모승천일, 11-01 만성절, 11-11 휴전기념일, 12-25 성탄절'), [addDays(e, 1), '부활절 월요일'], [addDays(e, 39), '예수승천일'], [addDays(e, 50), '성령강림절 월요일']];
}
/** 해방기념일은 5년에 한 번만 널리 쉰다 */
function netherlands(y: number): Day[] {
  const e = easter(y);
  const king = weekday(`${y}-04-27`) === 0 ? `${y}-04-26` : `${y}-04-27`;
  return [...fixed(y, `01-01 신정, 12-25 성탄절, 12-26 성탄절 이튿날${y % 5 === 0 ? ', 05-05 해방기념일' : ''}`), [king, '국왕의 날'], [addDays(e, 1), '부활절 월요일'], [addDays(e, 39), '예수승천일'], [addDays(e, 50), '성령강림절 월요일']];
}
/** 성 프란치스코 축일은 2026년부터 다시 쉰다 */
function italy(y: number): Day[] {
  return [...fixed(y, `01-01 신정, 01-06 주현절, 04-25 해방기념일, 05-01 노동절, 06-02 공화국의 날, 08-15 성모승천일${y >= 2026 ? ', 10-04 성 프란치스코 축일' : ''}, 11-01 만성절, 12-08 성모 수태일, 12-25 성탄절, 12-26 성 스테파노의 날`), [addDays(easter(y), 1), '부활절 월요일']];
}
/** 전국이 함께 쉬는 날만 적는다. 일요일과 겹칠 때 옮길지는 자치주가 정한다 */
function spain(y: number): Day[] {
  return [...fixed(y, '01-01 신정, 01-06 주현절, 05-01 노동절, 08-15 성모승천일, 10-12 국경일, 11-01 만성절, 12-06 제헌절, 12-08 성모 수태일, 12-25 성탄절'), [addDays(easter(y), -2), '성금요일']];
}
function poland(y: number): Day[] {
  const e = easter(y);
  return [...fixed(y, '01-01 신정, 01-06 주현절, 05-01 노동절, 05-03 제헌절, 08-15 성모승천일, 11-01 만성절, 11-11 독립기념일, 12-24 성탄절 전날, 12-25 성탄절, 12-26 성탄절 이튿날'), [addDays(e, 1), '부활절 월요일'], [addDays(e, 60), '성체축일']];
}
/** 평일로 옮긴 쉬는 날은 정부가 해마다 정한다 */
function hungary(y: number): Day[] {
  const e = easter(y);
  return [...fixed(y, '01-01 신정, 03-15 혁명기념일, 05-01 노동절, 08-20 건국기념일, 10-23 혁명기념일, 11-01 만성절, 12-25 성탄절, 12-26 성탄절 이튿날'), [addDays(e, -2), '성금요일'], [addDays(e, 1), '부활절 월요일'], [addDays(e, 50), '성령강림절 월요일'],
    ...listed(y, { 2025: '05-02 옮긴 휴일, 10-24 옮긴 휴일, 12-24 옮긴 휴일', 2026: '01-02 옮긴 휴일, 08-21 옮긴 휴일, 12-24 옮긴 휴일' })];
}
function czechia(y: number): Day[] {
  const e = easter(y);
  return [...fixed(y, '01-01 신정, 05-01 노동절, 05-08 승전기념일, 07-05 키릴과 메토디우스의 날, 07-06 얀 후스의 날, 09-28 국가의 날, 10-28 독립기념일, 11-17 자유와 민주의 날, 12-24 성탄절 전날, 12-25 성탄절, 12-26 성탄절 이튿날'), [addDays(e, -2), '성금요일'], [addDays(e, 1), '부활절 월요일']];
}
/** 재정 안정 조치로 2026년에는 5월 8일과 9월 15일에 일한다. 11월 17일은 2025년부터 쉬지 않는다 */
function slovakia(y: number): Day[] {
  const e = easter(y);
  return [...fixed(y, `01-01 건국기념일, 01-06 주현절, 05-01 노동절${y === 2026 ? '' : ', 05-08 승전기념일, 09-15 성모 통고 축일'}, 07-05 키릴과 메토디우스의 날, 08-29 민족봉기 기념일, 11-01 만성절, 12-24 성탄절 전날, 12-25 성탄절, 12-26 성탄절 이튿날`), [addDays(e, -2), '성금요일'], [addDays(e, 1), '부활절 월요일']];
}
/** 잉글랜드와 웨일스 */
function uk(y: number): Day[] {
  const e = easter(y);
  return [...moved(fixed(y, '01-01 신정, 12-25 성탄절, 12-26 성탄절 이튿날')), [addDays(e, -2), '성금요일'], [addDays(e, 1), '부활절 월요일'], [nthWeekday(y, 5, 1, 1), '노동절'], [nthWeekday(y, 5, 1, -1), '봄 은행 휴일'], [nthWeekday(y, 8, 1, -1), '여름 은행 휴일']];
}
/** 명절 전날의 반나절 휴무는 넣지 않는다 */
function turkiye(y: number): Day[] {
  const ramazan = { 2025: '2025-03-30', 2026: '2026-03-20', 2027: '2027-03-09', 2028: '2028-02-26' }[y];
  const kurban = { 2025: '2025-06-06', 2026: '2026-05-27', 2027: '2027-05-16', 2028: '2028-05-05' }[y];
  return [...fixed(y, '01-01 신정, 04-23 어린이날, 05-01 노동절, 05-19 청년의 날, 07-15 민주주의의 날, 08-30 전승기념일, 10-29 공화국의 날'), ...around(ramazan, '라마단 명절', 0, 2), ...around(kurban, '희생절', 0, 3)];
}
/** 이슬람력 명절은 그때그때 정부가 알린 날만 적는다 */
function emirates(y: number): Day[] {
  return [[`${y}-01-01`, '신정'], ...listed(y, {
    2025: '03-30 이드 알 피트르, 03-31 이드 알 피트르, 04-01 이드 알 피트르, 06-05 아라파트의 날, 06-06 이드 알 아드하, 06-07 이드 알 아드하, 06-08 이드 알 아드하, 06-27 이슬람 새해, 09-05 무함마드 탄신일, 12-01 국경일 연휴',
    2026: '03-19 이드 알 피트르, 03-20 이드 알 피트르, 03-21 이드 알 피트르, 03-22 이드 알 피트르, 05-26 아라파트의 날, 05-27 이드 알 아드하, 05-28 이드 알 아드하, 05-29 이드 알 아드하, 06-15 이슬람 새해, 08-28 무함마드 탄신일',
  }), [`${y}-12-02`, '국경일'], ...(y === 2025 ? [] : [[`${y}-12-03`, '국경일'] as Day])];
}
function saudi(y: number): Day[] {
  return [...fixed(y, '02-22 건국기념일, 09-23 국경일'), ...listed(y, {
    2025: '03-30 이드 알 피트르, 03-31 이드 알 피트르, 04-01 이드 알 피트르, 04-02 이드 알 피트르, 06-05 아라파트의 날, 06-06 이드 알 아드하, 06-07 이드 알 아드하, 06-08 이드 알 아드하',
    2026: '03-19 이드 알 피트르, 03-20 이드 알 피트르, 03-21 이드 알 피트르, 03-22 이드 알 피트르, 05-26 아라파트의 날, 05-27 이드 알 아드하, 05-28 이드 알 아드하, 05-29 이드 알 아드하',
  })];
}
function mexico(y: number): Day[] {
  return [...fixed(y, '01-01 신정, 05-01 노동절, 09-16 독립기념일, 12-25 성탄절'), [nthWeekday(y, 2, 1, 1), '제헌절'], [nthWeekday(y, 3, 1, 3), '후아레스 탄신일'], [nthWeekday(y, 11, 1, 3), '혁명기념일'], ...listed(y, { 2027: '06-06 연방 선거일' })];
}
/** 카니발과 성체축일은 전국 휴일이 아니라 넣지 않는다 */
function brazil(y: number): Day[] {
  return [...fixed(y, '01-01 신정, 04-21 치라덴치스의 날, 05-01 노동절, 09-07 독립기념일, 10-12 성모 아파레시다의 날, 11-02 위령의 날, 11-15 공화국 선포일, 11-20 흑인 의식의 날, 12-25 성탄절'), [addDays(easter(y), -2), '성금요일']];
}
/** 연방 휴일 */
function canada(y: number): Day[] {
  const victoria = addDays(`${y}-05-24`, -((weekday(`${y}-05-24`) + 6) % 7));
  return [...moved(fixed(y, '01-01 신정, 07-01 캐나다의 날, 12-25 성탄절, 12-26 성탄절 이튿날')), ...fixed(y, '09-30 진실과 화해의 날, 11-11 현충일'), [addDays(easter(y), -2), '성금요일'], [victoria, '빅토리아의 날'], [nthWeekday(y, 9, 1, 1), '노동절'], [nthWeekday(y, 10, 1, 2), '추수감사절']];
}
/** 전국이 함께 쉬는 날만 적는다. 국왕 탄신일과 노동절은 주마다 다르다 */
function australia(y: number): Day[] {
  const e = easter(y);
  return [...moved(fixed(y, '01-01 신정, 01-26 호주의 날, 12-25 성탄절, 12-26 성탄절 이튿날')), [`${y}-04-25`, '안작 데이'], [addDays(e, -2), '성금요일'], [addDays(e, 1), '부활절 월요일']];
}

const COUNTRY: Record<string, (y: number) => Day[]> = {
  KR: korea, VN: vietnam, CN: china, US: usa, IN: india, ID: indonesia, JP: japan, TH: thailand, MY: malaysia, SG: singapore, PH: philippines, TW: taiwan, HK: hongkong,
  DE: germany, FR: france, NL: netherlands, IT: italy, ES: spain, PL: poland, HU: hungary, CZ: czechia, SK: slovakia, GB: uk, TR: turkiye, AE: emirates, SA: saudi, MX: mexico, BR: brazil, CA: canada, AU: australia,
};
export const HOLIDAY_COUNTRIES: readonly string[] = Object.keys(COUNTRY);

/** 정부 고시를 기다리는 날이 있는 나라의, 빠진 날이 없는 마지막 해. 적지 않은 나라는 법으로 날짜가 정해져 있어 끝까지 갖췄다 */
const FIRM: Record<string, number> = { VN: 2027, CN: 2027, IN: 2027, ID: 2027, TH: 2027, MY: 2027, SG: 2027, PH: 2026, TW: 2027, HU: 2026, AE: 2026, SA: 2026 };

/** 그 해까지는 빠진 날이 없다. 기본 자료가 없는 나라는 null */
export const holidaysFirmTo = (country: string): number | null => (COUNTRY[country] ? FIRM[country] ?? HOLIDAY_YEARS.to : null);

/** 한 해에 휴일이 이만큼 있으면 그해 휴일 표를 갖춘 것으로 본다. 창립기념일 하루만 있는 해를 갖췄다고 보지 않기 위해서다 */
export const FULL_YEAR = 5;
/** 기본 자료가 휴일을 갖춘 마지막 해. 없으면 null */
export function holidaysTo(country: string): number | null {
  for (let y: number = HOLIDAY_YEARS.to; y >= HOLIDAY_YEARS.from; y -= 1) if (holidaysOf(country, y).length >= FULL_YEAR) return y;
  return null;
}

/** 그 나라 한 해의 공휴일. 같은 날이 겹치면 먼저 적은 이름을 쓴다 */
export function holidaysOf(country: string, year: number): Day[] {
  const map = new Map<string, string>();
  for (const [d, name] of COUNTRY[country]?.(year) ?? []) if (!map.has(d)) map.set(d, name);
  return [...map];
}

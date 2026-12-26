// 조회 결과를 사람이 읽을 모양으로 바꾼다: 열 이름과 형식, 어울리는 차트. 질문하기, 심층 분석, 대시보드가 함께 쓴다.
import type { AppContext, QueryOptions } from '../context.ts';
import type { ResultColumn, SqlResult } from '../api/contract.ts';
import type { ChartSpec, ResultSet, ValueFormat } from '../types.ts';
import { TABLE, column, describeColumn, formatOf } from '../dict/tables.ts';
import { unitOf } from '../format.ts';
import { tokenize } from './sqlguard.ts';
import type { Token } from './sqlguard.ts';

const NUMERIC: ValueFormat[] = ['krw', 'num', 'int', 'pct', 'days', 'hours'];
export const isNumeric = (f: ValueFormat): boolean => NUMERIC.includes(f);
const isTime = (f: ValueFormat): boolean => f === 'date' || f === 'month' || f === 'datetime';

/** SQL에 나온 표를 나온 순서대로. 같은 이름의 열이 여러 표에 있을 때 라벨을 고르는 데 쓴다 */
const tablesIn = (sql: string): string[] => [...new Set((sql.toLowerCase().match(/[a-z_]+/g) ?? []).filter((w) => TABLE[w]))];

/** SQL 별명에는 빈칸을 둘 수 없어 '확인할건수'처럼 붙여 쓴다. 아는 낱말로 끝까지 나눌 수 있을 때만 띄어 보여 준다 */
const WORDS = new Set(`가장 건 건수 걸린 거래처 계약 계정 계좌 고객 고액 관련 권한 금액 급여 기간 기록 기한 기한전 까닭 나눈 날 날수 낮은 내려받은 넘김 넘은 넘음 높은 늘어난 다른 단계 단독입찰 닷새 담당 대비 두 뒤 뒤이은 등급 등록일 등재
로그인 마지막 매출 매입 목적 못한 무거운 미수금 미정산 미지급 미해결 밀린 반품 받은 받지 발주 밤 방식 번호 법인 변경 변경한 본인 분기 불량 불량률 비중 사람 사용 사유 상대 상태 새 석달 송장 쓴 수 수량 수의계약 수주 시각 시간 시작 신용
실패 실패한 안 알림 앞 앞선 업무 여신 연체 열린 영수증 영업 영업이익률 오래 오래된 우리 움직인 위험도 이번 인원 일수 일시 일억당 임직원 입고 작성자 장부 재고 전결 전체 접속 정보 종결 종류 주 줄인 지급 지난 지표 직원 처리 처리한 첫 초과근무
총액 충돌 코드 퇴사 특권 평균 평소 품목 한도 합계 현금 혼자 확인할 활성 회전 회전일수 횟수 휴가 큰 값 없는 없음
거래 거래일 결제 유형 겹치면 생기는일 단가 종료일 체결일 변경자 요청자 등록자 승인자 담당자 구분 그가맹점 그달 그때 사용액 급한 같은 계좌가 기준을 넘기까지 늦은 다지급한 대변 차변 동료 등록자이자 작성자이자 발주일 송장일 입고일 입출고일
멈춘 반품까지 받는 발생 수금 수금액 이름 보유 사고 국가 도시 연장근로 연장수당 월말 넘긴 사간곳 월 한도를 음수 이체 자산 장부가액 재직 전표 정산 메모 조정 조치 종료 지금까지 지급액 지급한 차이 참석자 참여 업체 채권채무 처분 청구 초과 특수관계 판관비율 대비율 함께 쓰는 휴업 영업이익`.split(/\s+/));
const SPELL: Record<string, string> = { 사간곳: '사 간 곳', 최근1년거래액: '최근 1년 거래액', '1인당금액': '1인당 금액', 기한전: '기한 전', 석달: '석 달', 일억당: '1억 원당', 생기는일: '생기는 일', 그가맹점: '그 가맹점', 다지급한: '다 지급한', 채권채무: '채권이나 채무', 판관비율: '판매관리비 비율' };
export function spaced(name: string): string {
  if (name.length < 3 || !/^[가-힣]+$/.test(name) || WORDS.has(name)) return SPELL[name] ?? name;
  // 낱말 수가 가장 적게 나뉘는 길을 고른다
  const best: (string[] | null)[] = [[]];
  for (let end = 1; end <= name.length; end += 1) {
    best[end] = null;
    for (let from = 0; from < end; from += 1) {
      const [head, w] = [best[from], name.slice(from, end)];
      if (head && WORDS.has(w) && (!best[end] || head.length + 1 < best[end]!.length)) best[end] = [...head, w];
    }
  }
  return best[name.length]?.map((w) => SPELL[w] ?? w).join(' ') ?? name;
}

/** 별명마다 그 앞에 적은 식. 같은 별명을 여러 번 붙였으면 이어 붙인다. 읽을 수 없는 SQL이면 비어 있다 */
export function aliases(sql: string): Map<string, Token[]> {
  const out = new Map<string, Token[]>();
  let all: Token[];
  try { all = tokenize(sql); } catch { return out; }
  all.forEach((t, i) => {
    const name = all[i + 1];
    if (t.kind !== 'word' || !/^as$/i.test(t.text) || !name || name.kind === 'punct') return;
    let from = i;
    for (let depth = 0; from > 0; from -= 1) {
      const { kind, text } = all[from - 1];
      const mark = kind === 'punct' ? text : '';
      if (mark === ')') depth += 1;
      else if (depth && mark === '(') depth -= 1;
      else if (!depth && (mark === '(' || mark === ',' || (kind === 'word' && /^(select|distinct)$/i.test(text)))) break;
    }
    out.set(name.text, [...(out.get(name.text) ?? []), ...all.slice(from, i)]);
  });
  return out;
}

/** 원화 열을 그대로 두거나 더하고 빼기만 한 별명들. '미수금', '발주합계'처럼 이름만으로는 금액인지 알 수 없는 것이 있다. 나눈 값은 비율일 수 있고 센 값은 건수라 넣지 않는다 */
const moneyAs = (sql: string): Set<string> => {
  const tables = tablesIn(sql);
  const won = (t: Token): boolean => t.kind !== 'string' && (/_krw$/i.test(t.text) || tables.some((x) => column(x, t.text.toLowerCase())?.type === 'krw'));
  const plain = (t: Token, next?: Token): boolean => t.kind === 'number' || (t.kind === 'punct' ? '(),.+-'.includes(t.text) : next?.text === '.' || won(t) || /^(sum|max|min|avg|abs|total|round|coalesce|ifnull)$/i.test(t.text));
  return new Set([...aliases(sql)].filter(([, e]) => e.some(won) && e.every((t, i) => plain(t, e[i + 1]))).map(([name]) => name));
};

/** 이미 아는 열의 이름과 단위 */
export type Hints = Record<string, Partial<Omit<ResultColumn, 'name'>>>;
export const hintsOf = (columns: ResultColumn[] = []): Hints => Object.fromEntries(columns.map((c) => [c.name, c]));

/** 열 이름으로 라벨과 형식을 정하고, 실제 값과 맞지 않으면 값에 맞춘다. SQL에서 붙인 한글 별명은 띄어 써서 라벨로 삼는다 */
export function describeResult(r: ResultSet, hints: Hints = {}, sql = ''): ResultColumn[] {
  const tables = tablesIn(sql);
  const money = moneyAs(sql);
  return r.columns.map((name, i) => {
    const known = tables.map((t) => column(t, name)).find((c) => c);
    const guess = known ? { label: known.label, format: formatOf(known.type) } : money.has(name) ? { ...describeColumn(name), format: 'krw' as const } : describeColumn(name);
    const values = r.rows.map((x) => x[i]).filter((v) => v != null && v !== '').slice(0, 200);
    let format: ValueFormat = hints[name]?.format ?? guess.format;
    if (values.length) {
      const numbers = values.every((v) => typeof v === 'number');
      if (!numbers && isNumeric(format)) format = 'text';
      const yesNo = format === 'flag' && values.every((v) => v === 0 || v === 1);
      if (numbers && !isNumeric(format) && !yesNo) format = values.every((v) => Number.isInteger(v)) ? 'int' : 'num';
      if (!numbers && !isTime(format)) {
        if (values.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v)))) format = 'date';
        else if (values.every((v) => /^\d{4}-\d{2}$/.test(String(v)))) format = 'month';
        else if (values.every((v) => /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(String(v)))) format = 'datetime';
      }
    }
    return { name, label: hints[name]?.label ?? (known ? guess.label : spaced(guess.label)), format };
  });
}

/** 번호나 코드처럼 숫자여도 크기에 뜻이 없는 열 */
const isCode = (c: ResultColumn): boolean => /(_id|_code|_no|번호|코드|사번)$/.test(c.name) || c.name === 'severity' || c.name === 'level';

/** 결과 모양에 어울리는 차트를 고른다. 억지로 그리지 않고 애매하면 표로 둔다 */
export function pickChart(r: ResultSet, cols: ResultColumn[]): ChartSpec {
  const nums = cols.filter((c) => isNumeric(c.format) && !isCode(c));
  const times = cols.filter((c) => isTime(c.format));
  const texts = cols.filter((c) => !isNumeric(c.format) && !isTime(c.format));
  if (!r.rows.length || !nums.length) return { type: 'table' };
  if (r.rows.length === 1) return nums.length <= 4 && cols.length <= 6 ? { type: 'number', y: nums.map((c) => c.name), format: nums[0].format } : { type: 'table' };
  /** 단위가 같은 값끼리만 한 눈금에 그린다 */
  const same = nums.filter((c) => c.format === nums[0].format).slice(0, 4).map((c) => c.name);
  const distinct = (c: ResultColumn): number => new Set(r.rows.map((x) => x[r.columns.indexOf(c.name)])).size;
  if (times.length === 1 && times[0].format !== 'datetime' && texts.length <= 1) {
    const n = distinct(times[0]);
    if (!texts.length && n === r.rows.length) return { type: n >= 5 ? 'line' : 'bar', x: times[0].name, y: same, format: nums[0].format };
    if (texts.length === 1 && distinct(texts[0]) > 1 && distinct(texts[0]) <= 6 && n > 1 && n * distinct(texts[0]) >= r.rows.length) return { type: n >= 5 ? 'line' : 'bar', x: times[0].name, y: [nums[0].name], series: texts[0].name, format: nums[0].format };
    return { type: 'table' };
  }
  if (times.length || r.rows.length > 40) return { type: 'table' };
  if (texts.length === 1 && distinct(texts[0]) === r.rows.length) return { type: same.length === 1 && (r.rows.length > 6 || r.rows.some((x) => String(x[r.columns.indexOf(texts[0].name)] ?? '').length > 8)) ? 'hbar' : 'bar', x: texts[0].name, y: same, format: nums[0].format };
  if (texts.length === 2 && nums.length === 1) {
    const [a, b] = texts.map(distinct);
    if (a > 2 && b > 2 && a <= 14 && b <= 14 && a * b >= r.rows.length) return { type: 'heat', x: texts[1].name, y: [nums[0].name], series: texts[0].name, format: nums[0].format };
  }
  return { type: 'table' };
}

/** 가드를 거쳐 실행하고 화면에 바로 쓸 모양으로 돌려준다. 이미 아는 이름과 단위(hints)가 있으면 그대로 쓰고, SQL 글자로 짐작하지 않는다 */
export async function runSql(ctx: AppContext, sql: string, opts: QueryOptions, chart?: ChartSpec | null, hints: Hints = {}): Promise<SqlResult> {
  const t0 = performance.now();
  const result = await ctx.query(sql, opts);
  // 숫자를 나란히 보이는 차트에는 금액과 건수가 함께 있을 수 있다. 차트에 적힌 단위는 첫 값의 것이다
  const drawn = chart?.type === 'number' ? chart.y?.slice(0, 1) : chart?.y;
  const columns = describeResult(result, hints, sql).map((c) => (drawn?.includes(c.name) && !hints[c.name]?.format ? { ...c, format: unitOf(c.format, chart?.format) } : c));
  return { sql: sql.trim().replace(/;\s*$/, ''), result, columns, chart: chart ?? pickChart(result, columns), ms: Math.round(performance.now() - t0) };
}

// 원천 한 행을 표준 표 한 행으로 바꾼다.
import type { SqlValue } from '../db/types.ts';
import type { ColType, ColumnDef, TableDef } from '../dict/tables.ts';
import type { ColumnMapping, SourceValue, TransformName } from './types.ts';
import { josa } from '../format.ts';
import { valueOf } from './aliases.ts';
import { parseClock, parseDate, parseDateTime, parseFlag, parseMonth, parseNumber, shiftDecimal, toText } from './parse.ts';
import type { DateStyle } from './parse.ts';
import { PER_HUNDRED, currencyOf, times } from './fx.ts';
import { numberMaker } from './made.ts';

export const TRANSFORM_LABEL: Record<TransformName, string> = {
  none: '그대로', trim: '앞뒤 빈칸 없애기', number: '숫자로', int: '정수로', date: '날짜로', datetime: '일시로', month: '연월로', upper: '대문자로',
  flag: '예나 아니오로', code: '변환표로 바꾸기', concat: '이어 붙이기', fx_krw: '환율로 원화 계산', minus_sign: '뒤에 붙은 음수 기호 읽기', strip_zero: '앞자리 0 없애기',
  sap_amount: 'SAP 금액 읽기', fx_rate: '100 단위 환율을 1 단위로', either: '두 열 가운데 금액이 있는 쪽 읽기', fx_either: '금액이 있는 쪽을 환율로 원화 계산', side: '출금 열과 입금 열로 가르기',
  made: '내용으로 번호 지어 붙이기',
};

/** SAP는 금액을 늘 소수 둘째 자리까지로 저장한다. 소수가 없는 통화는 실제 금액의 100분의 1로 들어 있다 */
const ZERO_DECIMAL = new Set(['KRW', 'JPY', 'VND', 'IDR', 'CLP', 'COP', 'HUF', 'TWD', 'PYG', 'UGX', 'XAF', 'XOF', 'XPF']);
export const sapScale = (currency: string | null): number => (currency && ZERO_DECIMAL.has(currency.toUpperCase()) ? 2 : 0);

export interface ConvertEnv {
  entity: { entity_code: string; currency: string; timezone: string; country: string };
  /** 그 달 환율. 없으면 그 전 달 가운데 가장 가까운 것 */
  rate(currency: string, month: string | null): number | null;
  /** 읽지 못한 값이 있을 때 알린다. 같은 종류끼리 모아 세기 위해 예시는 따로 준다. noRate는 환율이 없는 통화 */
  issue(text: string, example?: string, noRate?: string): void;
  /** 이어 읽는 파일 가운데 지금 몇 번째를 읽는지 */
  at?(): number;
}

export type Getter = (name: string) => SourceValue | undefined;

export const styleOf = (e: ConvertEnv['entity']): DateStyle => ({ monthFirst: e.country === 'US', timezone: e.timezone });

/** 표준 열의 형식에 맞는 값으로 읽는다. 읽을 수 없으면 undefined */
export function coerce(type: ColType, v: SourceValue | undefined, style: DateStyle = {}): SqlValue | undefined {
  switch (type) {
    case 'text': return toText(v);
    case 'date': return parseDate(v, style);
    case 'datetime': return parseDateTime(v, style);
    case 'month': return parseMonth(v, style);
    case 'flag': return parseFlag(v);
    case 'int': { const n = parseNumber(v); return n == null ? n : Math.round(n); }
    default: return parseNumber(v);
  }
}

const TYPE_NAME: Record<ColType, string> = { text: '글자', date: '날짜', datetime: '일시', month: '연월', flag: '예 또는 아니오', int: '정수', num: '숫자', pct: '숫자', krw: '금액' };

/** 매핑을 한 번 풀어 두고 행마다 쓴다. 결과는 표준 표의 열 순서를 따른다 */
export function compileRow(table: TableDef, columns: Record<string, ColumnMapping>, env: ConvertEnv): (get: Getter) => SqlValue[] {
  const style = styleOf(env.entity);
  const cols = table.columns;
  const at = (name: string) => cols.findIndex((c) => c.name === name);
  const steps = cols.map((c, i) => ({ c, i, m: columns[c.name] })).filter((s) => s.m && s.c.name !== 'entity_code');
  // 원화 계산은 금액·통화·날짜를 읽은 뒤에 하고, 번호는 날짜를 읽은 뒤에 짓는다
  const isFx = (m: ColumnMapping) => m.transform === 'fx_krw' || m.transform === 'fx_either';
  const isMade = (m: ColumnMapping) => m.transform === 'made';
  const plain = steps.filter((s) => !isFx(s.m) && !isMade(s.m));
  const fx = steps.filter((s) => isFx(s.m));
  // 날짜는 읽은 값으로 견주므로 번호를 짓는 열에서 뺀다
  const days = new Set(columns[table.dateColumn ?? '']?.from ?? []);
  const made = steps.filter((s) => isMade(s.m)).map((s) => ({ ...s, own: (s.m.from ?? []).filter((f) => !days.has(f)), next: numberMaker() }));
  const [amountAt, currencyAt, dateAt] = [at('amount'), at('currency'), at(table.dateColumn ?? '')];
  const entityAt = at('entity_code');

  /** 날짜의 순서는 열마다 다를 수 있다 */
  const styles = new Map(steps.flatMap(({ c, m }) => (m.order ? [[c.name, { ...style, order: m.order }]] : [])));
  const styled = (c: ColumnDef): DateStyle => styles.get(c.name) ?? style;
  /** 출금액과 입금액처럼 한쪽에만 적는 열 가운데 금액이 있는 쪽 */
  const pick = (from: string[], get: Getter): { at: number; v: SourceValue | undefined } => { const at = from.findIndex((f) => !!parseNumber(get(f))); return { at, v: get(from[Math.max(at, 0)]) }; };

  /** 이 행의 통화. 통화 칸이 비어 있으면 이 법인의 통화다 */
  const codeIn = (get: Getter): string => (columns.currency?.from?.[0] ? currencyOf(toText(get(columns.currency.from[0])))?.code.toUpperCase() : undefined) ?? env.entity.currency;

  /** 정해진 말이 있는 열에 맞출 때는 없던 말이 나오면 같은 사전으로 읽는다. 뒤늦게 나온 '대형마트'도 '마트'가 된다 */
  const heard = new Map<string, string | null>();
  const meant = (c: ColumnDef, m: ColumnMapping, raw: string): string | null => {
    const key = `${c.name}|${raw}`;
    if (!heard.has(key)) heard.set(key, valueOf(table.name, c, raw, m.from?.[0]));
    return heard.get(key)!;
  };

  const read = (c: ColumnDef, v: SourceValue | undefined): SqlValue => {
    const out = coerce(c.type, v, styled(c));
    if (out === undefined) { env.issue(`${c.label} 값을 ${TYPE_NAME[c.type]}로 읽지 못해 비워 두었습니다`, toText(v) ?? ''); return null; }
    return out;
  };

  const convert = (c: ColumnDef, m: ColumnMapping, get: Getter, out: SqlValue[]): SqlValue => {
    const from = m.from ?? [];
    if (!from.length) return m.value === undefined ? null : read(c, m.value);
    const v = get(from[0]);
    switch (m.transform) {
      case 'upper': return toText(v)?.toUpperCase() ?? null;
      case 'number': case 'minus_sign': case 'int': {
        const n = coerce(m.transform === 'int' ? 'int' : 'num', v);
        if (n === undefined) { env.issue(`${c.label} 값을 숫자로 읽지 못해 비워 두었습니다`, toText(v) ?? ''); return null; }
        return read(c, n);
      }
      case 'datetime': {
        const day = from[1] ? parseDate(v, styled(c)) : undefined;
        if (!day) return read(c, v);
        const raw = get(from[1]);
        const time = parseClock(raw, m.clock);
        // 시각 하나를 못 읽었다고 그 거래까지 버리지 않는다
        if (time === undefined) env.issue(`${c.label}의 시각을 읽지 못해 날짜만 넣었습니다`, toText(raw) ?? '');
        return read(c, `${day} ${time ?? '00:00:00'}`);
      }
      case 'month': {
        if (!from[1]) return read(c, v);
        const y = toText(v);
        return y == null ? null : read(c, `${y}-${(toText(get(from[1])) ?? '').padStart(2, '0').slice(-2)}`);
      }
      case 'concat': return read(c, from.map((f) => toText(get(f)) ?? '').join(''));
      case 'either': {
        const hit = pick(from, get);
        // 현지 금액이 비어 있는 외화 거래에 원화 금액을 현지 금액이라고 적지 않는다
        const own = columns.amount_krw?.from?.[0] === from[1] ? (columns.amount_krw.transform === 'fx_krw' ? env.entity.currency : 'KRW') : null;
        if (c.name === 'amount' && hit.at === 1 && own && codeIn(get) !== own) return null;
        return read(c, hit.v);
      }
      case 'side': return ['출금', '입금'][pick(from, get).at] ?? null;
      case 'strip_zero': { const s = toText(v); return s && /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, '') : s; }
      case 'code': {
        if (from.every((f) => get(f) == null)) return null;
        const key = from.map((f) => toText(get(f)) ?? '').join('|');
        const hit = m.codes?.[key] ?? m.codes?.['*'] ?? (c.enum && !c.enum.includes(key) ? meant(c, m, key) ?? undefined : undefined);
        if (hit !== undefined) return read(c, hit);
        if (!c.enum?.includes(key)) env.issue(`${c.label}의 변환표에 없는 값이 있어 원래 값을 그대로 넣었습니다`, key);
        return read(c, key);
      }
      case 'sap_amount': {
        const n = parseNumber(v);
        if (n == null) return read(c, v);
        const currency = from[1] ? toText(get(from[1])) : m.value == null ? env.entity.currency : String(m.value);
        const per = from[2] ? parseNumber(get(from[2])) || 1 : 1;
        return Number(shiftDecimal(String(n), sapScale(currency))) / per;
      }
      case 'fx_rate': {
        const n = read(c, v);
        if (n == null) return null;
        const currency = out[currencyAt] as string | null;
        const written = currencyOf(columns.currency?.from?.[0] ? toText(get(columns.currency.from[0])) : null)?.unit;
        const unit = from[1] ? Number((toText(get(from[1])) ?? '').replace(/[^\d.]/g, '')) || 1 : written ?? (currency && PER_HUNDRED.has(currency.toUpperCase()) ? 100 : 1);
        return times(Number(n), 1 / unit);
      }
      // 통화 칸이 비어 있으면 이 법인의 통화다. 환율표처럼 통화가 번호인 표에서는 빈 칸을 채우지 않는다
      default: return read(c, c.name === 'currency' ? currencyOf(toText(v))?.code ?? (table.key.includes('currency') ? null : env.entity.currency) : v);
    }
  };

  const finish = (c: ColumnDef, m: ColumnMapping, v: SqlValue): SqlValue => {
    if (c.enum && m.transform !== 'code' && typeof v === 'string' && v && !c.enum.includes(v)) return meant(c, m, v) ?? v;
    if (m.factor && typeof v === 'number') return c.type === 'int' ? Math.round(times(v, m.factor)) : times(v, m.factor);
    return m.prefix && c.type === 'text' && v != null && v !== '' ? m.prefix + v : v;
  };

  const toKrw = (c: ColumnDef, m: ColumnMapping, get: Getter, out: SqlValue[]): SqlValue => {
    const either = m.transform === 'fx_either';
    const from = m.from ?? [];
    const given = from.length ? read(c, either ? pick(from, get).v : get(from[0])) : out[amountAt];
    if (given == null) return null;
    const amount = from.length ? times(Number(given), m.factor) : Number(given);
    const currency = (from.length ? (from[1] && !either ? currencyOf(toText(get(from[1])))?.code : null) : (out[currencyAt] as string | null))?.toUpperCase() ?? env.entity.currency;
    if (currency === 'KRW') return Math.round(amount);
    const day = from[2] && !either ? parseDate(get(from[2]), style) : (out[dateAt] as string | null);
    const rate = env.rate(currency, day ? day.slice(0, 7) : null);
    if (rate == null) { env.issue(`${currency} 환율이 없어 ${josa(c.label, '을', '를')} 비워 두었습니다`, day ?? '', currency); return null; }
    return Math.round(amount * rate);
  };

  return (get) => {
    const out: SqlValue[] = new Array(cols.length).fill(null);
    if (entityAt >= 0) out[entityAt] = env.entity.entity_code;
    for (const s of plain) out[s.i] = finish(s.c, s.m, convert(s.c, s.m, get, out));
    for (const s of fx) out[s.i] = toKrw(s.c, s.m, get, out);
    for (const s of made) out[s.i] = finish(s.c, s.m, s.next(s.own.map(get), out[dateAt] as string | null, env.at?.()));
    return out;
  };
}

/** 환율표에서 그 달 또는 그 전 달의 값을 찾는 함수를 만든다 */
export function rateFinder(rows: { month: string; currency: string; rate_krw: number | null }[]): ConvertEnv['rate'] {
  const by = new Map<string, { month: string; rate: number }[]>();
  for (const r of rows) if (r.rate_krw != null && r.rate_krw > 0) { const k = r.currency.toUpperCase(); by.set(k, [...(by.get(k) ?? []), { month: r.month, rate: r.rate_krw }]); }
  for (const list of by.values()) list.sort((a, b) => b.month.localeCompare(a.month));
  return (currency, month) => (by.get(currency) ?? []).find((x) => !month || x.month <= month)?.rate ?? null;
}

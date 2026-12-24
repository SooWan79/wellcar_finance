// 조회 결과를 사람이 읽을 모양으로 바꾼다: 열 이름과 형식, 어울리는 차트. 질문하기, 심층 분석, 대시보드가 함께 쓴다.
import type { AppContext, QueryOptions } from '../context.ts';
import type { ResultColumn, SqlResult } from '../api/contract.ts';
import type { ChartSpec, ResultSet, ValueFormat } from '../types.ts';
import { TABLE, column, describeColumn, formatOf } from '../dict/tables.ts';

const NUMERIC: ValueFormat[] = ['krw', 'num', 'int', 'pct', 'days', 'hours'];
export const isNumeric = (f: ValueFormat): boolean => NUMERIC.includes(f);
const isTime = (f: ValueFormat): boolean => f === 'date' || f === 'month' || f === 'datetime';

/** SQL에 나온 표를 나온 순서대로. 같은 이름의 열이 여러 표에 있을 때 라벨을 고르는 데 쓴다 */
const tablesIn = (sql: string): string[] => [...new Set((sql.toLowerCase().match(/[a-z_]+/g) ?? []).filter((w) => TABLE[w]))];

/** 열 이름으로 라벨과 형식을 정하고, 실제 값과 맞지 않으면 값에 맞춘다. SQL에서 붙인 한글 별명은 그대로 라벨이 된다 */
export function describeResult(r: ResultSet, hints: Record<string, Partial<Omit<ResultColumn, 'name'>>> = {}, sql = ''): ResultColumn[] {
  const tables = tablesIn(sql);
  return r.columns.map((name, i) => {
    const known = tables.map((t) => column(t, name)).find((c) => c);
    const guess = known ? { label: known.label, format: formatOf(known.type) } : describeColumn(name);
    const values = r.rows.map((x) => x[i]).filter((v) => v != null && v !== '').slice(0, 200);
    let format: ValueFormat = hints[name]?.format ?? guess.format;
    if (values.length) {
      const numbers = values.every((v) => typeof v === 'number');
      if (!numbers && isNumeric(format)) format = 'text';
      if (numbers && !isNumeric(format)) format = values.every((v) => Number.isInteger(v)) ? 'int' : 'num';
      if (!numbers && !isTime(format)) {
        if (values.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v)))) format = 'date';
        else if (values.every((v) => /^\d{4}-\d{2}$/.test(String(v)))) format = 'month';
        else if (values.every((v) => /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(String(v)))) format = 'datetime';
      }
    }
    return { name, label: hints[name]?.label ?? guess.label, format };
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

/** 가드를 거쳐 실행하고 화면에 바로 쓸 모양으로 돌려준다 */
export async function runSql(ctx: AppContext, sql: string, opts: QueryOptions, chart?: ChartSpec | null, hints?: Parameters<typeof describeResult>[1]): Promise<SqlResult> {
  const t0 = performance.now();
  const result = await ctx.query(sql, opts);
  const columns = describeResult(result, hints, sql);
  return { sql: sql.trim().replace(/;\s*$/, ''), result, columns, chart: chart ?? pickChart(result, columns), ms: Math.round(performance.now() - t0) };
}

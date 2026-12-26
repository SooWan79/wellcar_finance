// '지난번 뒤에 생긴 것만 더하기'에서 새것을 가려낼 열을 고른다.
import type { TableDef } from '../dict/tables.ts';
import { markOf } from './parse.ts';
import type { SourceColumn, TableMapping } from './types.ts';

/** 고칠 때마다 커지는 시각. 비어 있을 수 있는 열이면 한 번도 고치지 않은 새 자료를 놓친다 */
const CHANGED = /^(last_?)?(updated?|modified|changed?|upd|mod|chg)_?(at|on|dt|dttm|date|time|ts|timestamp)$|^(최종)?(수정|변경|갱신)(일시|일자|일)$/i;
/** 넣은 시각 */
const ENTERED = /^(created?|crt|inserted?|ins|registered|reg|entered|entry|input)_?(at|on|dt|dttm|date|time|ts|timestamp)$|^(입력|등록|생성)(일시|일자|일)$/i;

/** 차변 줄과 대변 줄을 묶을 때 쓸 수 있는 열. 줄마다 다른 열로 가려내면 전표의 일부만 읽게 된다 */
export const pairMarks = (m: TableMapping): string[] => [...new Set([...(m.pair?.entry ?? []), ...(m.columns.posting_date?.from ?? []), ...(m.columns.entry_at?.from?.slice(0, 1) ?? [])])];

/**
 * 고르지 않았을 때 쓸 열. 거래일로 가려내면 마감 뒤에 앞 날짜로 넣은 자료를 놓치므로, 고친 시각이나 넣은 시각이 있으면 그것이 먼저다.
 * 날짜의 앞뒤를 견줄 수 없는 모양이면 쓰지 않는다
 */
export function markColumn(t: TableDef, m: TableMapping, columns: SourceColumn[]): string | undefined {
  const own = new Map(columns.map((c) => [c.name, c]));
  const made = t.key.map((k) => m.columns[k]).find((x) => x?.transform === 'made')?.from;
  const can = m.pair ? pairMarks(m) : made;
  const says = (re: RegExp, sure: boolean): string | undefined => columns.find((c) => [c.name, c.label ?? ''].some((x) => re.test(x.replace(/\s/g, ''))) && (!sure || c.nullable === false))?.name;
  const list = [m.pair ? undefined : says(CHANGED, true), m.columns.entry_at?.from?.[0], m.pair ? undefined : says(ENTERED, false), t.dateColumn ? m.columns[t.dateColumn]?.from?.[0] : undefined];
  return list.find((f) => f && own.has(f) && (!can || can.includes(f)) && (own.get(f)!.sample ?? []).every((v) => markOf(v) !== undefined));
}

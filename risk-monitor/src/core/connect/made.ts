// 번호가 없는 자료(은행 입출금, 카드사 이용내역, 지급대장)에 내용으로 번호를 지어 붙인다.
// 같은 자료를 다시 올리면 같은 번호가 되어 두 번 들어가지 않고, 알림도 그대로 이어진다.
import type { TableDef } from '../dict/tables.ts';
import { parseNumber, toText } from './parse.ts';
import type { ColumnMapping, SourceValue } from './types.ts';

/** 지어도 되는 표. 다른 표가 그 번호를 가리키는 발주와 계약, 번호로 줄을 묶는 전표는 짓지 않는다 */
const MAKES = new Set(['ap_invoices', 'payments', 'ar_invoices', 'sales_returns', 'goods_receipts', 'bank_transactions', 'card_transactions']);
export const canMake = (t: TableDef, column: string): boolean => MAKES.has(t.name) && column !== 'entity_code' && t.key.includes(column);

/** 누구와 거래했는지 알려 주는 열. 적요나 승인처럼 나중에 고칠 수 있는 열은 넣지 않는다. 고치면 번호가 달라진다 */
export const WHO = /_(name|account)$|^(account_no|card_id|vendor_id|customer_id|emp_id|item_code|vendor_invoice_no)$/;
const MAX = 8;
/** 번호를 지을 때 쓸 원천 열: 날짜, 금액, 상대 */
export function contentOf(t: TableDef, columns: Record<string, ColumnMapping>): string[] {
  const from = (name: string | undefined): string[] => (name && columns[name]?.from) || [];
  const money = ['amount', 'amount_krw'].find((n) => from(n).length);
  return [...new Set([...from(t.dateColumn), ...from(money), ...t.columns.filter((c) => WHO.test(c.name)).flatMap((c) => from(c.name))])].slice(0, MAX);
}

/** 헷갈리는 0과 O, 1과 I를 뺀 32글자 */
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
function short(s: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < s.length; i += 1) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  let n = 4294967296 * (2097151 & b) + (a >>> 0);
  let out = '';
  for (let i = 0; i < 7; i += 1) { out += LETTERS[n % 32]; n = Math.floor(n / 32); }
  return out;
}

/**
 * 표 하나를 읽는 동안 쓰는 번호 짓는 함수. 한 파일 안에 내용이 똑같은 거래가 또 나오면 뒤에 -2, -3을 붙여 둘 다 남긴다.
 * 다른 파일(at)에 또 나온 것은 기간이 겹친 같은 거래로 보아 같은 번호를 준다
 */
export function numberMaker(): (values: (SourceValue | undefined)[], day: string | null, at?: number) => string | null {
  const met = new Map<string, number>();
  return (values, day, at = 0) => {
    // '1,000'과 1000은 같은 금액이다
    const text = values.map((v) => { const s = toText(v); const n = s == null ? null : parseNumber(s); return n != null ? String(n) : (s ?? '').replace(/\s+/g, ' '); });
    if (text.every((s) => !s)) return null;
    const no = `${day ? `${day.slice(0, 10).replaceAll('-', '')}-` : ''}${short(text.join('\u0001'))}`;
    const n = (met.get(`${at}|${no}`) ?? 0) + 1;
    met.set(`${at}|${no}`, n);
    return n > 1 ? `${no}-${n}` : no;
  };
}

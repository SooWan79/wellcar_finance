// 번호가 없는 자료(은행 입출금, 카드사 이용내역, 지급대장)에 내용으로 번호를 지어 붙인다.
// 같은 자료를 다시 올리면 같은 번호가 되어 두 번 들어가지 않고, 알림도 그대로 이어진다.
import type { TableDef } from '../dict/tables.ts';
import { plainName } from './names.ts';
import { parseNumber, toText } from './parse.ts';
import type { ColumnMapping, SourceColumn, SourceValue } from './types.ts';

/** 지어도 되는 표와, 날짜와 금액과 상대 말고 번호를 짓는 데 더 쓸 열. 다른 표가 그 번호를 가리키는 발주와 계약, 번호로 줄을 묶는 전표는 짓지 않는다 */
const MAKES: Record<string, string[]> = {
  ap_invoices: [], payments: [], ar_invoices: [], sales_returns: [], goods_receipts: [], bank_transactions: [], card_transactions: [],
  leaves: ['leave_type', 'end_date'], business_trips: ['country', 'city', 'end_date'], access_logs: ['account_id', 'system_name', 'action', 'record_count'], vendor_changes: ['field', 'new_value'], inventory_adjustments: ['warehouse', 'qty_diff'],
};
export const canMake = (t: TableDef, column: string): boolean => !!MAKES[t.name] && column !== 'entity_code' && t.key.includes(column);

/** 누구와 거래했는지 알려 주는 열. 적요나 승인처럼 나중에 고칠 수 있는 열은 넣지 않는다. 고치면 번호가 달라진다 */
export const WHO = /_(name|account)$|^(account_no|card_id|vendor_id|customer_id|emp_id|item_code|vendor_invoice_no)$/;
const MAX = 8;
/** 번호를 지을 때 쓸 원천 열: 날짜, 금액, 상대 */
export function contentOf(t: TableDef, columns: Record<string, ColumnMapping>): string[] {
  const from = (name: string | undefined): string[] => (name && columns[name]?.from) || [];
  const money = ['amount', 'amount_krw'].find((n) => from(n).length);
  const who = t.columns.filter((c) => WHO.test(c.name)).flatMap((c) => from(c.name));
  return [...new Set([...from(t.dateColumn), ...from(money), ...(who.length ? who : from('memo')), ...(MAKES[t.name] ?? []).flatMap(from)])].slice(0, MAX);
}

/** 줄의 차례를 적는 열의 이름. 뒤의 것은 거래의 번호이기도 해서 1번부터 하나씩 늘 때만 차례로 본다 */
const COUNTER = /^(no|nr|순번|연번|순서|행|행번호|행no|줄번호|stt|序号|row|rowno|rownum|line|lineno|index|idx)$/;
const MAYBE = /^(번호|일련번호|관리번호|seq|seqno|sequence|num|number)$/;
/** 엑셀에서 줄마다 1, 2, 3으로 매긴 열인지. 파일마다 처음부터 다시 시작하므로 거래의 번호로 쓰면 다른 달의 거래와 겹친다 */
export function countsRows(c: SourceColumn): boolean {
  const names = [c.name, c.label ?? ''].filter(Boolean).map((x) => (/^#$/.test(x.trim()) ? 'no' : plainName(x)));
  const values = (c.sample ?? []).map((v) => parseNumber(v)).filter((n): n is number => n != null);
  if (values.length < (c.sample ?? []).length * 0.6 || !values.length || !values.every(Number.isInteger)) return false;
  if (names.some((x) => COUNTER.test(x))) return true;
  const step = values.length > 1 ? values[1] - values[0] : 1;
  return names.some((x) => MAYBE.test(x)) && Math.abs(step) === 1 && values.every((v, i) => !i || v - values[i - 1] === step) && (step < 0 || values[0] === 1);
}

/** 헷갈리는 0과 O, 1과 I를 뺀 32글자 */
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export function shortHash(s: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < s.length; i += 1) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  let n = 4294967296 * (2097151 & b) + (a >>> 0);
  let out = '';
  for (let i = 0; i < 7; i += 1) { out += LETTERS[n % 32]; n = Math.floor(n / 32); }
  return out;
}

/** 같은 값을 다르게 적은 것을 하나로 본다. '1,000'과 1000, '㈜한빛'과 '(주) 한빛', '110-222'와 '110222'가 같고, 빈 칸과 0도 같다 */
export function plainText(v: SourceValue | undefined): string {
  const s = toText(v);
  if (s == null) return '';
  const n = parseNumber(s);
  return n != null ? (n ? String(n) : '') : s.normalize('NFKC').replace(/\(주\)|주식회사/g, '').replace(/[\s\-.,()]/g, '').toLowerCase();
}

/**
 * 표 하나를 읽는 동안 쓰는 번호 짓는 함수. 날짜는 읽은 값을 받는다. 다음 달에 날짜를 다른 모양으로 적어도 번호가 그대로다. 한 파일 안에 내용이 똑같은 거래가 또 나오면 뒤에 -2, -3을 붙여 둘 다 남긴다.
 * 다른 파일(at)에 또 나온 것에는 같은 번호를 준다. 겹쳐 내려받은 것인지 다른 계좌의 것인지는 다 읽은 뒤에 가린다(repeats.ts)
 */
export function numberMaker(): (values: (SourceValue | undefined)[], day: string | null, at?: number) => string | null {
  const met = new Map<string, number>();
  return (values, day, at = 0) => {
    const text = [(day ?? '').replace(/ 00:00:00$/, ''), ...values.map(plainText)];
    if (text.every((s) => !s)) return null;
    const no = `${day ? `${day.slice(0, 10).replaceAll('-', '')}-` : ''}${shortHash(text.join('\u0001'))}`;
    const n = (met.get(`${at}|${no}`) ?? 0) + 1;
    met.set(`${at}|${no}`, n);
    return n > 1 ? `${no}-${n}` : no;
  };
}

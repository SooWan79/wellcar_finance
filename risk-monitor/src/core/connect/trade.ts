// 매입과 매출은 서로 반대인데 파일의 열은 똑같은 일이 많다. 이름과 구분 칸의 말, 누가 누구에게 준 것인지로 어느 쪽인지 가린다.
import { TABLE } from '../dict/tables.ts';
import { plainName } from './names.ts';
import { saysTotal, toText } from './parse.ts';
import type { RowFilter, SourceColumn, SourceConnection, SourceTable } from './types.ts';

export type Trade = 'buy' | 'sell';
type Sheet = SourceTable & { columns: SourceColumn[] };

/** 넣을 표가 어느 쪽 거래인지. 여기 없는 표는 어느 쪽도 아니다 */
export const TRADE: Record<string, Trade> = {
  vendors: 'buy', vendor_changes: 'buy', contracts: 'buy', purchase_orders: 'buy', goods_receipts: 'buy', ap_invoices: 'buy', payments: 'buy',
  customers: 'sell', sales_orders: 'sell', ar_invoices: 'sell', sales_returns: 'sell',
};
/** 들어온 것인지 나간 것인지에 따라 뜻이 달라지는 표. 한쪽만 적은 두 파일을 이어 읽으면 어느 쪽인지 알 수 없게 된다 */
const SIGNED = new Set(['bank_transactions', 'inventory_adjustments']);
export const sided = (target: string): boolean => !!TRADE[target] || SIGNED.has(target);

// ───────────── 이름 ─────────────

const BUY = /매입|구매|구입|발주|입고|지급|출금|외주|하도급|공급(사|처|업체)|협력(사|업체)|purchas|procure|payable|vendor|supplier|inbound|(?<![a-z])(ap|po|gr)(?![a-z])|采购|应付|付款|供应商|进货|入库|mua hàng|phải trả|nhà cung cấp/i;
const SELL = /매출|판매|수주|수출|출고|출하|수금|입금|고객|미수|(?<![a-z])sales?(?![a-z])|receivable|customer|outbound|shipment|(?<![a-z])(ar|so)(?![a-z])|销售|应收|收款|客户|出库|bán hàng|phải thu|khách hàng/i;
/** 한쪽 말이 들어 있어도 그쪽 거래를 뜻하지 않는 이름. 건설사의 발주처는 일을 맡긴 고객이다 */
const NEITHER = /매출\s*원가|판매\s*(비|관리비)|입출금|입출고|발주(처|자)/g;

/** 이 이름이 뜻하는 쪽. 둘을 함께 적었으면 both, 아무 뜻도 없으면 null */
function tradeIn(text: string): Trade | 'both' | null {
  const s = text.normalize('NFC').replace(NEITHER, ' ');
  const [buy, sell] = [BUY.test(s), SELL.test(s)];
  return buy && sell ? 'both' : buy ? 'buy' : sell ? 'sell' : null;
}

/** 시트 이름, 파일 이름, 표 위의 제목, 설명 차례로 본다. '11월 거래/매출'은 매출이다. DB는 스키마를 뺀 표 이름을 본다 */
const bare = (t: SourceTable): string => (t.kind === 'sheet' ? t.name : t.name.split(/[./]/).pop()!).normalize('NFC');
const namesOf = (t: SourceTable): string[] => [...(t.kind === 'sheet' ? t.name.split('/').reverse() : [bare(t)]), t.title ?? '', t.label ?? ''];

export function tradeOf(t: SourceTable): Trade | null {
  for (const x of namesOf(t)) { const s = tradeIn(x); if (s) return s === 'both' ? null : s; }
  return null;
}

/** 아직 일어나지 않았거나 되돌린 거래. 열이 같아도 일어난 거래와 이어 읽지 않는다 */
const APART = /반품|환입|환출|예정|계획|예산|취소|삭제|cancel|return|forecast|budget|(?<![a-z])plan/gi;
/** 지급과 미지급은 다른 자료지만, 계정마다 나눈 원장의 '미지급금'은 계정의 이름이다 */
const UNPAID = /미지급|미수/g;
const PLANNED = /예정|계획|예산|forecast|budget|(?<![a-z])plan/i;
const RETURNED = /반품|환입|환출|return/i;
/** 변경 이력이나 인사 발령은 한 줄이 하나씩인 명부가 아니다 */
const HISTORY = /이력|실적|발령|연차|근태|교육|평가|상담|history|(?<![a-z])logs?(?![a-z])/i;
export function apartOf(t: SourceTable, target?: string): string {
  const name = bare(t).toLowerCase();
  return [...new Set([...name.match(APART) ?? [], ...(!target || sided(target) ? name.match(UNPAID) ?? [] : [])])].sort().join(' ');
}

/** 이름의 뜻이 넣을 표와 맞는지. '매출 세금계산서'를 매입 송장에, '지급예정'을 지급에 넣지 않는다 */
export function canBe(t: SourceTable, target: string, trade = tradeOf(t)): boolean {
  const own = TRADE[target];
  const name = namesOf(t).join(' ').normalize('NFC');
  if (!TABLE[target].dateColumn && HISTORY.test(name)) return false;
  if (!own) return true;
  if (trade && trade !== own) return false;
  if (PLANNED.test(name)) return target === 'contracts' || target === 'vendors' || target === 'customers';
  if (RETURNED.test(name)) return target === 'sales_returns';
  return !(target === 'payments' && /미지급/.test(name));
}

/** 열이 같아도 이어 읽으면 안 되는 두 표인지 */
export function opposed(a: SourceTable, b: SourceTable, target: string): boolean {
  if (apartOf(a, target) !== apartOf(b, target)) return true;
  const [x, y] = [tradeOf(a), tradeOf(b)];
  return !!x && !!y && x !== y && sided(target);
}

// ───────────── 내용 ─────────────

/** DB에서는 앞의 이만큼만 읽어 본다 */
const LOOK = 5000;
/** 구분 칸에는 몇 가지 값만 되풀이된다 */
const KINDS = 20;
/** 이름과 내용이 다를 때, 상대가 이만큼은 여럿이어야 내용을 믿는다 */
const MANY = 4;

/** 열마다 어떤 값이 적혀 있는지. 가짓수가 많으면 KINDS를 넘긴 데서 멈춘다 */
async function valuesIn(source: SourceConnection, table: string, columns: string[]): Promise<Map<string, Set<string>>> {
  const seen = new Map(columns.map((c) => [c, new Set<string>()]));
  for await (const rows of source.read(table, { columns, batch: LOOK, ...(source.local ? {} : { limit: LOOK }) })) {
    for (const r of rows) for (const [c, set] of seen) { const v = toText(r[c]); if (v != null && set.size <= KINDS && !saysTotal(v)) set.add(v); }
  }
  return seen;
}

/** 누가 누구에게 준 것인지 두 쪽의 번호를 모두 적는 자료의 열. 우리 쪽은 늘 같은 번호다 */
const GIVER = /^(공급자|매출자|seller|supplier|销售方|销方|người ?bán)/i;
const TAKER = /^(공급받는자|매입자|buyer|customer|purchaser|购买方|购方|người ?mua)/i;
const NUMBER = /번호|코드|code|(tax|vat)?id$|no$|brn|tin$|识别号|税号|mst/i;

/** 주는 쪽이 늘 같고 받는 쪽이 여럿이면 우리가 판 것이고, 그 반대면 산 것이다. 그런 열이 없거나 알 수 없으면 null */
export async function sideByParties(source: SourceConnection, t: Sheet): Promise<{ trade: Trade; giver: string; taker: string; many: number } | null> {
  const find = (re: RegExp) => t.columns.find((c) => [c.name, c.label ?? ''].some((x) => re.test(x.trim()) && NUMBER.test(plainName(x))))?.name;
  const [giver, taker] = [find(GIVER), find(TAKER)];
  if (!giver || !taker) return null;
  const seen = await valuesIn(source, t.name, [giver, taker]);
  const [a, b] = [seen.get(giver)!.size, seen.get(taker)!.size];
  return a !== b && Math.min(a, b) === 1 ? { trade: a === 1 ? 'sell' : 'buy', giver, taker, many: Math.max(a, b) } : null;
}

const KIND = /구분|유형|종류|분류|형태|gubun|gbn|type|class|kind|category/i;
const WORD = {
  buy: /^(구매|구입|구매처|구입처|공급처|공급사|공급업체|협력사|협력업체|purchases?|buy|vendor|supplier|ap|采购|mua( hàng)?)$/i,
  sell: /^(판매|판매처|고객|고객사|sales?|sell|customer|ar|销售|bán( hàng)?)$/i,
};
/** 구분 칸의 값이 뜻하는 쪽. '외주'나 '판매관리비'는 비용의 종류이기도 해서, 매입과 매출이 아닌 말은 통째로 맞을 때만 믿는다 */
function sideOfValue(v: string): Trade | 'both' | null {
  const s = v.normalize('NFC').replace(NEITHER, ' ');
  const [buy, sell] = [/매입/.test(s) || WORD.buy.test(s.trim()), /매출/.test(s) || WORD.sell.test(s.trim())];
  return buy && sell ? 'both' : buy ? 'buy' : sell ? 'sell' : null;
}

/**
 * 이 표가 어느 쪽인지. 매입과 매출을 함께 적은 장부면 어느 열의 어떤 값으로 나누는지도 알려 준다('매입매출처'는 양쪽에 다 든다).
 * 이름보다 내용이 먼저다. '세금계산서 목록'이라고만 적힌 파일도, 이름을 잘못 붙인 파일도 바로 읽는다
 */
export async function sideOfTable(source: SourceConnection, t: Sheet): Promise<{ trade: Trade | null; split?: Record<Trade, RowFilter> }> {
  const named = tradeOf(t);
  const by = await sideByParties(source, t);
  if (by && (!named || named === by.trade || by.many >= MANY)) return { trade: by.trade };
  const says = t.columns.filter((c) => (KIND.test(c.name) || tradeIn(c.name) === 'both') && c.sample?.some((v) => sideOfValue(v))).map((c) => c.name);
  let trade = named;
  for (const [column, set] of says.length ? await valuesIn(source, t.name, says) : []) {
    const values = [...set];
    if (values.length > KINDS) continue;
    const kinds = new Set(values.map(sideOfValue));
    if (kinds.size === 1 && !kinds.has('both')) trade = [...kinds][0] as Trade;
    if (!kinds.has('buy') || !kinds.has('sell')) continue;
    const of = (side: Trade): RowFilter => ({ column, values: values.filter((v) => [side, 'both'].includes(sideOfValue(v) ?? '')) });
    return { trade: null, split: { buy: of('buy'), sell: of('sell') } };
  }
  return { trade };
}

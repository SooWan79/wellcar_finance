// 의미 사전. 질문에 나오는 말(측정값, 기준, 조건)이 어느 표의 어떤 계산인지 적는다.
// 내장 해석기는 이 사전을 조립해 SQL을 만들고, 언어 모델에게는 정의를 알려 준다.
// 낱말(words)은 정규식 조각이다. 빈칸은 있어도 되고 없어도 된다.
import type { ValueFormat } from '../types.ts';
import { dealSql } from '../detect/deal.ts';
import { refKey } from '../detect/refs.ts';
import { josa } from '../format.ts';
import { TABLE } from '../dict/tables.ts';
import { voucherSql } from '../dict/voucher.ts';
import { PROCESSES } from '../library/axes.ts';
import { CUSTOMER as CUSTOMERS, VENDOR as VENDORS } from './made.ts';

export type DimKey =
  | 'entity' | 'country' | 'etype' | 'year' | 'quarter' | 'month' | 'week' | 'day' | 'weekday' | 'hour'
  | 'vendor' | 'vendor_type' | 'customer' | 'grade' | 'item' | 'item_group' | 'account' | 'dept' | 'emp' | 'position' | 'approver'
  | 'merchant' | 'category' | 'purpose' | 'city' | 'method' | 'contract_method' | 'status' | 'severity' | 'process' | 'indicator' | 'assignee' | 'source' | 'verdict'
  | 'warehouse' | 'reason' | 'line' | 'system' | 'site' | 'cause' | 'project' | 'currency' | 'counterparty' | 'direction' | 'privilege' | 'leave_type' | 'contract_type' | 'bank' | 'role' | 'vendor_country' | 'customer_country';

export interface Col {
  sql: string;
  /** 이름이 같은 다른 대상을 가르는 열쇠. 없으면 보이는 값으로 묶는다 */
  key?: string;
  joins?: string[];
  /** 자료에 따라 뜻이 달라 이름을 따로 붙이는 기준. 카드의 국가는 쓴 나라다 */
  label?: string;
  /** 이름을 말했을 때만 쓰는 기준. 거기 적힌 것이 있는 행만 남으므로 '3곳'처럼 단위만 말한 물음에는 고르지 않는다 */
  quiet?: true;
}
export interface Join { sql: string; needs?: string[] }
export type DateType = 'date' | 'datetime' | 'month';

export interface Base {
  table: string;
  /** SQL에서 쓰는 별칭 */
  a: string;
  /** 한 건을 부르는 말과 세는 말 */
  noun: string;
  unit: string;
  date?: string;
  dateType?: DateType;
  /** 날짜 열이 무엇을 뜻하는지 */
  dateLabel?: string;
  /** 건별 금액 */
  amount?: string;
  /** 어떤 질문에서도 빼는 것(취소 등) */
  where?: string;
  joins: Record<string, Join>;
  dims: Partial<Record<DimKey, Col>>;
  /** 목록에 보일 열. '이름 AS 별명' 그대로 SELECT에 들어간다 */
  list: string[];
  listJoins: string[];
  /** 측정값을 따로 말하지 않았을 때 */
  sum?: string;
  count: string;
  /** 목록을 날짜순으로 볼지 이름순으로 볼지. 기본은 날짜 */
  order?: string;
}

export interface Measure {
  key: string;
  label: string;
  words: string[];
  base: string;
  sql: string;
  format: ValueFormat;
  /** 화면에 보일 뜻. '무엇은 무엇입니다' */
  desc: string;
  where?: string;
  joins?: string[];
  /** 건별로 견줄 수 있는 값(할인율 15% 넘는 판매). 없으면 묶은 뒤의 값에만 기준을 건다 */
  row?: string;
  /** 지금 상태를 보는 값. 기간을 말하지 않으면 날짜로 자르지 않는다 */
  now?: true;
  /** 있는 것을 세는 값(직원 수). 지난 때를 물으면 그날 있던 것을 센다. {day}에는 그날이 들어간다 */
  then?: string;
  /** 월말 잔액. 기간을 말하지 않으면 가장 최근 달만 본다 */
  latest?: true;
  /** 비율이나 평균처럼 더할 수 없는 값 */
  ratio?: true;
  unit?: string;
  /** 늘 빼던 것(취소)까지 보는 값 */
  whole?: true;
  /** 금액을 콕 집은 말이 아니라 거래를 뜻하기도 하는 말(매입, 지급). 조건이 붙으면 목록으로 본다 */
  loose?: string[];
  /** 같은 거래가 여러 행에 있어 한 번만 더해야 하는 값 */
  once?: { by: string; row: string };
  /** 법인끼리 합치거나 평균 낼 수 없는 값. 늘 법인별로 보인다 */
  perEntity?: true;
  /** 기간을 재는 날짜가 표의 기본 날짜와 다를 때 */
  date?: { sql: string; type: DateType; label: string };
  /** 비율을 읽을 때 함께 보일 분자와 분모. [이름, 계산식, 형식] */
  parts?: [string, string, ValueFormat][];
  /** 지표 논리로 계산하는 값 */
  rule?: { id: string; params?: Record<string, number>; amount: string };
}

const D: Record<string, (a: string, col?: string) => Join> = {
  e: (a) => ({ sql: `JOIN entities e ON e.entity_code = ${a}.entity_code` }),
  v: (a) => ({ sql: `LEFT JOIN vendors v ON v.entity_code = ${a}.entity_code AND v.vendor_id = ${a}.vendor_id` }),
  c: (a) => ({ sql: `LEFT JOIN customers c ON c.entity_code = ${a}.entity_code AND c.customer_id = ${a}.customer_id` }),
  m: (a) => ({ sql: `LEFT JOIN items m ON m.entity_code = ${a}.entity_code AND m.item_code = ${a}.item_code` }),
  u: (a, col = 'emp_id') => ({ sql: `LEFT JOIN employees u ON u.entity_code = ${a}.entity_code AND u.emp_id = ${a}.${col}` }),
  w: (a, col = 'approved_by') => ({ sql: `LEFT JOIN employees w ON w.entity_code = ${a}.entity_code AND w.emp_id = ${a}.${col}` }),
  d: () => ({ sql: 'LEFT JOIN departments d ON d.entity_code = u.entity_code AND d.dept_code = u.dept_code', needs: ['u'] }),
};

/** 나라 코드와 부르는 말. 첫 말을 화면에 보인다 */
export const COUNTRIES: Record<string, string[]> = {
  KR: ['대한민국', '한국'], CN: ['중국'], VN: ['베트남'], US: ['미국'], DE: ['독일'], ID: ['인도네시아'], IN: ['인도'], JP: ['일본'], TW: ['대만'], HK: ['홍콩'], SG: ['싱가포르'], TH: ['태국'], MY: ['말레이시아'], PH: ['필리핀'],
  AU: ['호주'], GB: ['영국'], FR: ['프랑스'], IT: ['이탈리아'], ES: ['스페인'], NL: ['네덜란드'], PL: ['폴란드'], CZ: ['체코'], HU: ['헝가리'], MX: ['멕시코'], BR: ['브라질'], CA: ['캐나다'], TR: ['튀르키예', '터키'], AE: ['아랍에미리트'],
};
const nation = (col: string): string => `CASE ${col} ${Object.entries(COUNTRIES).map(([c, [w]]) => `WHEN '${c}' THEN '${w}'`).join(' ')} ELSE ${col} END`;
const VENDOR = (a: string): Partial<Record<DimKey, Col>> => ({ vendor: { sql: 'v.vendor_name', key: `${a}.entity_code, ${a}.vendor_id`, joins: ['v'] }, vendor_type: { sql: 'v.category', joins: ['v'] }, vendor_country: { sql: nation('v.country'), key: 'v.country', joins: ['v'] } });
const CUSTOMER = (a: string): Partial<Record<DimKey, Col>> => ({ customer: { sql: 'c.customer_name', key: `${a}.entity_code, ${a}.customer_id`, joins: ['c'] }, grade: { sql: 'c.credit_grade', joins: ['c'] }, customer_country: { sql: nation('c.country'), key: 'c.country', joins: ['c'] } });
const ITEM = (a: string): Partial<Record<DimKey, Col>> => ({ item: { sql: 'm.item_name', key: `${a}.entity_code, ${a}.item_code`, joins: ['m'] }, item_group: { sql: 'm.item_group', joins: ['m'] } });
const EMP = (a: string, col = 'emp_id'): Partial<Record<DimKey, Col>> => ({
  emp: { sql: 'u.emp_name', key: `${a}.entity_code, ${a}.${col}`, joins: ['u'] }, position: { sql: 'u.position', joins: ['u'] },
  dept: { sql: 'd.dept_name', key: 'd.entity_code, d.dept_code', joins: ['u', 'd'] },
});
const APPROVER = (a: string, col = 'approved_by'): Partial<Record<DimKey, Col>> => ({ approver: { sql: 'w.emp_name', key: `${a}.entity_code, ${a}.${col}`, joins: ['w'] } });

/** 시각까지 아는 자료. 날짜만 받은 자료는 0시 0분 0초로 들어와 있어 심야나 새벽으로 세면 안 된다 */
const known = (col: string): string => `substr(${col}, 12) > '00:00:00'`;
const HOUR = (col: string): string => `CASE WHEN ${known(col)} THEN substr(${col}, 12, 2) || '시' ELSE '시각 없음' END`;
/** 날짜 열에서 연, 분기, 월, 주, 일, 요일, 시간대를 꺼내는 식 */
export function timeDims(date: string | undefined, type: DateType): Partial<Record<DimKey, Col>> {
  if (!date) return {};
  const day = type === 'datetime' ? `substr(${date}, 1, 10)` : date;
  const out: Partial<Record<DimKey, Col>> = {
    year: { sql: `substr(${date}, 1, 4) || '년'` },
    quarter: { sql: `substr(${date}, 1, 4) || '년 ' || ((substr(${date}, 6, 2) + 2) / 3) || '분기'` },
    month: { sql: type === 'month' ? date : `substr(${date}, 1, 7)` },
  };
  if (type === 'month') return out;
  out.week = { sql: `date(${day}, 'weekday 0', '-6 days')` };
  out.day = { sql: day };
  out.weekday = { sql: `CASE strftime('%w', ${date}) WHEN '1' THEN '월' WHEN '2' THEN '화' WHEN '3' THEN '수' WHEN '4' THEN '목' WHEN '5' THEN '금' WHEN '6' THEN '토' ELSE '일' END`, key: `(strftime('%w', ${date}) + 6) % 7` };
  if (type === 'datetime') out.hour = { sql: HOUR(date) };
  return out;
}

const processName = (col: string): string => `CASE ${col} ${PROCESSES.map((p) => `WHEN '${p.code}' THEN '${p.name}'`).join(' ')} ELSE '전체' END`;

type BaseIn = Omit<Base, 'joins' | 'dims' | 'listJoins'> & { join?: Record<string, Join>; dims?: Partial<Record<DimKey, Col>>; listJoins?: string[] };
function define(b: BaseIn): Base {
  const entity: Partial<Record<DimKey, Col>> = {
    entity: { sql: 'e.short_name', key: `${b.a}.entity_code`, joins: ['e'] }, country: { sql: 'e.country_name', joins: ['e'] },
    etype: { sql: "CASE e.entity_type WHEN 'HQ' THEN '본사' WHEN 'DOMESTIC' THEN '국내 계열사' ELSE '해외법인' END", joins: ['e'] },
  };
  return { ...b, joins: { e: D.e(b.a), ...b.join }, dims: { ...entity, ...timeDims(b.date, b.dateType ?? 'date'), ...b.dims }, listJoins: ['e', ...(b.listJoins ?? [])] };
}

export const BASES: Record<string, Base> = Object.fromEntries([
  define({
    table: 'ap_invoices', a: 'i', noun: '송장', unit: '건', date: 'i.posting_date', dateLabel: '장부에 올린 날', amount: 'i.amount_krw', sum: 'purchase', count: 'invoice_count',
    join: { v: D.v('i'), u: D.u('i', 'created_by'), d: D.d(''), w: D.w('i'), po: { sql: 'LEFT JOIN purchase_orders po ON po.entity_code = i.entity_code AND po.po_no = i.po_no' }, m: { sql: 'LEFT JOIN items m ON m.entity_code = po.entity_code AND m.item_code = po.item_code', needs: ['po'] } },
    dims: {
      ...VENDOR('i'), ...EMP('i', 'created_by'), ...APPROVER('i'), status: { sql: 'i.status' }, currency: { sql: 'i.currency' },
      item: { sql: 'm.item_name', key: 'po.entity_code, po.item_code', joins: ['po', 'm'] }, item_group: { sql: 'm.item_group', joins: ['po', 'm'] },
      contract_method: { sql: 'po.contract_method', joins: ['po'] },
    },
    list: ['i.posting_date', 'v.vendor_name', 'i.amount_krw', 'i.due_date', 'i.status', 'i.description', 'i.invoice_id'], listJoins: ['v'],
  }),
  define({
    table: 'payments', a: 'p', noun: '지급', unit: '건', date: 'p.paid_at', dateType: 'datetime', dateLabel: '지급한 날', amount: 'p.amount_krw', sum: 'payment', count: 'payment_count',
    join: { v: D.v('p'), u: D.u('p', 'created_by'), d: D.d(''), w: D.w('p'), i: { sql: 'LEFT JOIN ap_invoices i ON i.entity_code = p.entity_code AND i.invoice_id = p.invoice_id' } },
    dims: { ...VENDOR('p'), ...EMP('p', 'created_by'), ...APPROVER('p'), method: { sql: 'p.method' }, currency: { sql: 'p.currency' } },
    list: ['p.paid_at', 'v.vendor_name', 'p.amount_krw', 'p.method', 'u.emp_name AS 작성자', 'w.emp_name AS 승인자', 'p.memo', 'p.payment_id'], listJoins: ['v', 'u', 'w'],
  }),
  define({
    table: 'purchase_orders', a: 'o', noun: '발주', unit: '건', date: 'o.po_date', dateLabel: '발주한 날', amount: 'o.amount_krw', where: "o.status IS NOT '취소'", sum: 'order_amount', count: 'order_count',
    join: { v: D.v('o'), m: D.m('o'), u: D.u('o', 'requester_id'), d: { sql: 'LEFT JOIN departments d ON d.entity_code = o.entity_code AND d.dept_code = o.dept_code' }, w: D.w('o', 'approver_id') },
    dims: { ...VENDOR('o'), ...ITEM('o'), ...EMP('o', 'requester_id'), dept: { sql: 'd.dept_name', key: 'o.entity_code, o.dept_code', joins: ['d'] }, ...APPROVER('o', 'approver_id'), contract_method: { sql: 'o.contract_method' }, status: { sql: 'o.status' }, currency: { sql: 'o.currency' } },
    list: ['o.po_date', 'v.vendor_name', 'm.item_name', 'o.amount_krw', 'o.contract_method', 'u.emp_name AS 요청자', 'w.emp_name AS 승인자', 'o.po_no'], listJoins: ['v', 'm', 'u', 'w'],
  }),
  define({
    table: 'goods_receipts', a: 'g', noun: '입고', unit: '건', date: 'g.gr_date', dateLabel: '입고한 날', count: 'receipt_count',
    join: { v: D.v('g'), m: D.m('g'), u: D.u('g', 'inspected_by'), d: D.d('') }, dims: { ...VENDOR('g'), ...ITEM('g'), ...EMP('g', 'inspected_by'), status: { sql: 'g.result' } },
    list: ['g.gr_date', 'v.vendor_name', 'm.item_name', 'g.qty', 'g.defect_qty', 'g.result', 'g.po_no', 'g.gr_no'], listJoins: ['v', 'm'],
  }),
  define({
    table: 'vendors', a: 'v', noun: '거래처', unit: '곳', date: 'v.created_date', dateLabel: '등록한 날', count: 'vendor_count', order: 'v.vendor_name',
    dims: { vendor: { sql: 'v.vendor_name', key: 'v.entity_code, v.vendor_id' }, vendor_type: { sql: 'v.category' }, status: { sql: 'v.status' }, country: { sql: nation('v.country'), key: 'v.country', label: '거래처 국가' }, vendor_country: { sql: nation('v.country'), key: 'v.country' } },
    list: ['v.vendor_name', 'v.category', 'v.status', 'v.created_date', 'v.payment_terms_days', 'v.biz_no', 'v.vendor_id'],
  }),
  define({
    table: 'vendor_changes', a: 'h', noun: '거래처 정보 변경', unit: '건', date: 'h.changed_at', dateType: 'datetime', dateLabel: '변경한 날', count: 'change_count',
    join: { v: D.v('h'), u: D.u('h', 'changed_by'), d: D.d(''), w: D.w('h') }, dims: { ...VENDOR('h'), ...EMP('h', 'changed_by'), ...APPROVER('h'), reason: { sql: 'h.field' } },
    list: ['h.changed_at', 'v.vendor_name', 'h.field', 'u.emp_name AS 변경자', 'w.emp_name AS 승인자', 'h.change_id'], listJoins: ['v', 'u', 'w'],
  }),
  define({
    table: 'customers', a: 'c', noun: '고객', unit: '곳', date: 'c.created_date', dateLabel: '등록한 날', count: 'customer_count', order: 'c.customer_name',
    dims: { customer: { sql: 'c.customer_name', key: 'c.entity_code, c.customer_id' }, grade: { sql: 'c.credit_grade' }, status: { sql: 'c.status' }, country: { sql: nation('c.country'), key: 'c.country', label: '고객 국가' }, customer_country: { sql: nation('c.country'), key: 'c.country' } },
    list: ['c.customer_name', 'c.credit_grade', 'c.credit_limit_krw', 'c.status', 'c.created_date', 'c.customer_id'],
  }),
  define({
    table: 'sales_orders', a: 's', noun: '수주', unit: '건', date: 's.so_date', dateLabel: '수주한 날', amount: 's.amount_krw', where: "s.status IS NOT '취소'", sum: 'so_amount', count: 'so_count',
    join: { c: D.c('s'), m: D.m('s'), u: D.u('s', 'salesperson_id'), d: D.d(''), w: D.w('s', 'approver_id') },
    dims: { ...CUSTOMER('s'), ...ITEM('s'), ...EMP('s', 'salesperson_id'), ...APPROVER('s', 'approver_id'), status: { sql: 's.status' }, currency: { sql: 's.currency' } },
    list: ['s.so_date', 'c.customer_name', 'm.item_name', 's.discount_pct', 's.amount_krw', 'u.emp_name AS "영업 담당자"', 'w.emp_name AS 승인자', 's.so_no'], listJoins: ['c', 'm', 'u', 'w'],
  }),
  define({
    table: 'ar_invoices', a: 'r', noun: '매출', unit: '건', date: 'r.revenue_date', dateLabel: '매출로 잡은 날', amount: 'r.amount_krw', sum: 'sales', count: 'sales_count',
    join: {
      c: D.c('r'), so: { sql: 'LEFT JOIN sales_orders so ON so.entity_code = r.entity_code AND so.so_no = r.so_no' }, m: { sql: 'LEFT JOIN items m ON m.entity_code = so.entity_code AND m.item_code = so.item_code', needs: ['so'] },
      u: { sql: 'LEFT JOIN employees u ON u.entity_code = so.entity_code AND u.emp_id = so.salesperson_id', needs: ['so'] }, d: D.d(''),
      b: { sql: 'LEFT JOIN (SELECT entity_code, ar_id, SUM(amount_krw) AS returned_krw FROM sales_returns GROUP BY entity_code, ar_id) b ON b.entity_code = r.entity_code AND b.ar_id = r.ar_id' },
    },
    dims: { ...CUSTOMER('r'), item: { sql: 'm.item_name', key: 'so.entity_code, so.item_code', joins: ['so', 'm'] }, item_group: { sql: 'm.item_group', joins: ['so', 'm'] }, emp: { sql: 'u.emp_name', key: 'u.entity_code, u.emp_id', joins: ['so', 'u'] }, dept: { sql: 'd.dept_name', key: 'd.entity_code, d.dept_code', joins: ['so', 'u', 'd'] }, status: { sql: 'r.status' }, currency: { sql: 'r.currency' } },
    list: ['r.revenue_date', 'c.customer_name', 'r.amount_krw', 'r.collected_krw', 'r.due_date', 'r.status', 'r.ar_id'], listJoins: ['c'],
  }),
  define({
    table: 'sales_returns', a: 'x', noun: '반품', unit: '건', date: 'x.return_date', dateLabel: '반품한 날', amount: 'x.amount_krw', sum: 'return_amount', count: 'return_count',
    join: { c: D.c('x') }, dims: { ...CUSTOMER('x'), reason: { sql: 'x.reason' } }, list: ['x.return_date', 'c.customer_name', 'x.amount_krw', 'x.reason', 'x.ar_id', 'x.return_id'], listJoins: ['c'],
  }),
  define({
    table: 'journal_entries', a: 'j', noun: '전표', unit: '건', date: 'j.posting_date', dateLabel: '전기일', amount: 'j.amount_krw', sum: 'entry_amount', count: 'entry_count',
    join: { u: D.u('j', 'created_by'), d: D.d(''), w: D.w('j'), ad: { sql: 'LEFT JOIN accounts ad ON ad.account_code = j.account_debit' }, ac: { sql: 'LEFT JOIN accounts ac ON ac.account_code = j.account_credit' } },
    dims: { ...EMP('j', 'created_by'), ...APPROVER('j'), account: { sql: 'ad.account_name', joins: ['ad'] }, source: { sql: 'j.source' }, hour: { sql: HOUR('j.entry_at') } },
    list: ['j.posting_date', 'ad.account_name AS "차변 계정"', 'ac.account_name AS "대변 계정"', 'j.amount_krw', 'j.description', 'j.source', 'u.emp_name AS 작성자', 'w.emp_name AS 승인자', 'j.je_no'], listJoins: ['u', 'w', 'ad', 'ac'],
  }),
  define({
    table: 'monthly_financials', a: 'f', noun: '월별 재무', unit: '건', date: 'f.month', dateType: 'month', dateLabel: '결산 월', sum: 'operating_profit', count: 'closed_months',
    list: ['f.month', 'f.revenue_krw', 'f.cogs_krw', 'f.sga_krw', 'f.operating_profit_krw', 'f.net_income_krw', 'f.closed_date'],
  }),
  define({
    table: 'fixed_assets', a: 'fa', noun: '고정자산', unit: '건', date: 'fa.acquired_date', dateLabel: '취득한 날', amount: 'fa.acquired_cost_krw', sum: 'asset_cost', count: 'asset_count',
    join: { w: D.w('fa') }, dims: { reason: { sql: 'fa.category' }, ...APPROVER('fa') }, list: ['fa.acquired_date', 'fa.asset_name', 'fa.category', 'fa.acquired_cost_krw', 'fa.book_value_krw', 'fa.disposed_date', 'fa.disposal_price_krw', 'fa.disposed_to', 'fa.asset_id'],
  }),
  define({
    table: 'project_monthly', a: 'pj', noun: '공사', unit: '건', date: 'pj.month', dateType: 'month', dateLabel: '기준 월', sum: 'unbilled', count: 'project_count', dims: { project: { sql: 'pj.project_name', key: 'pj.entity_code, pj.project_code' } },
    list: ['pj.month', 'pj.project_name', 'pj.contract_amount_krw', 'pj.est_total_cost_krw', 'pj.cost_to_date_krw', 'pj.revenue_to_date_krw', 'pj.billed_to_date_krw', 'pj.progress_pct', 'pj.project_code'],
  }),
  define({
    table: 'inventory_balances', a: 'n', noun: '재고', unit: '건', date: 'n.month', dateType: 'month', dateLabel: '월말', amount: 'n.value_krw', sum: 'stock', count: 'stock_items',
    join: { m: D.m('n') }, dims: { ...ITEM('n'), warehouse: { sql: 'n.warehouse', key: 'n.entity_code, n.warehouse' } }, list: ['n.month', 'm.item_name', 'm.item_group', 'n.warehouse', 'n.qty', 'n.value_krw', 'n.last_movement_date', 'n.item_code'], listJoins: ['m'],
  }),
  define({
    table: 'inventory_adjustments', a: 'y', noun: '재고 조정', unit: '건', date: 'y.adj_date', dateLabel: '조정한 날', amount: 'abs(y.value_krw)', sum: 'adjust_amount', count: 'adjust_count',
    join: { m: D.m('y'), u: D.u('y', 'created_by'), d: D.d(''), w: D.w('y') }, dims: { ...ITEM('y'), ...EMP('y', 'created_by'), ...APPROVER('y'), warehouse: { sql: 'y.warehouse', key: 'y.entity_code, y.warehouse' }, reason: { sql: 'y.reason' } },
    list: ['y.adj_date', 'm.item_name', 'y.warehouse', 'y.qty_diff', 'y.value_krw', 'y.reason', 'u.emp_name AS 작성자', 'w.emp_name AS 승인자', 'y.adj_id'], listJoins: ['m', 'u', 'w'],
  }),
  define({
    table: 'production_orders', a: 'q', noun: '생산', unit: '건', date: 'q.prod_date', dateLabel: '생산한 날', sum: 'defect_rate', count: 'production_count',
    join: { m: D.m('q') }, dims: { ...ITEM('q'), line: { sql: 'q.line', key: 'q.entity_code, q.line' } }, list: ['q.prod_date', 'm.item_name', 'q.line', 'q.planned_qty', 'q.good_qty', 'q.defect_qty', 'q.prod_no'], listJoins: ['m'],
  }),
  define({
    table: 'quality_claims', a: 'z', noun: '클레임', unit: '건', date: 'z.claim_date', dateLabel: '접수한 날', amount: 'z.claim_amount_krw', sum: 'claim_amount', count: 'claim_count',
    join: { c: D.c('z'), m: D.m('z') }, dims: { ...CUSTOMER('z'), ...ITEM('z'), cause: { sql: 'z.cause' }, status: { sql: 'z.status' } }, list: ['z.claim_date', 'c.customer_name', 'm.item_name', 'z.claim_amount_krw', 'z.cause', 'z.status', 'z.claim_id'], listJoins: ['c', 'm'],
  }),
  define({
    table: 'bank_transactions', a: 'k', noun: '은행 거래', unit: '건', date: 'k.txn_at', dateType: 'datetime', dateLabel: '거래한 날', amount: 'k.amount_krw', sum: 'bank_out', count: 'bank_count',
    join: { u: D.u('k', 'initiated_by'), d: D.d(''), w: D.w('k') }, dims: { ...EMP('k', 'initiated_by'), ...APPROVER('k'), direction: { sql: 'k.direction' }, bank: { sql: 'k.bank_name' } },
    list: ['k.txn_at', 'k.direction', 'k.counterparty_name', 'k.amount_krw', 'k.bank_name', 'u.emp_name AS "이체 등록자"', 'w.emp_name AS "이체 승인자"', 'k.memo', 'k.txn_id'], listJoins: ['u', 'w'],
  }),
  define({ table: 'fx_exposures', a: 'fx', noun: '외화 노출', unit: '건', date: 'fx.month', dateType: 'month', dateLabel: '월말', amount: 'fx.exposure_krw', sum: 'exposure', count: 'exposure_count', dims: { currency: { sql: 'fx.currency' } }, list: ['fx.month', 'fx.currency', 'fx.exposure_krw', 'fx.hedged_krw'] }),
  define({
    table: 'payroll', a: 'w1', noun: '급여', unit: '건', date: 'w1.month', dateType: 'month', dateLabel: '급여 월', amount: 'w1.gross_pay_krw', sum: 'salary', count: 'payroll_count',
    join: { u: D.u('w1'), d: D.d('') }, dims: EMP('w1'), list: ['w1.month', 'u.emp_name', 'd.dept_name', 'w1.overtime_hours', 'w1.overtime_pay_krw', 'w1.gross_pay_krw', 'w1.pay_date', 'w1.emp_id'], listJoins: ['u', 'd'],
  }),
  define({
    table: 'leaves', a: 'l1', noun: '휴가', unit: '건', date: 'l1.start_date', dateLabel: '시작일', count: 'leave_count', join: { u: D.u('l1'), d: D.d('') }, dims: { ...EMP('l1'), leave_type: { sql: 'l1.leave_type' } },
    list: ['l1.start_date', 'l1.end_date', 'u.emp_name', 'd.dept_name', 'l1.leave_type', 'l1.leave_id'], listJoins: ['u', 'd'],
  }),
  define({
    table: 'business_trips', a: 'bt', noun: '출장', unit: '건', date: 'bt.start_date', dateLabel: '시작일', count: 'trip_count', join: { u: D.u('bt'), d: D.d('') }, dims: { ...EMP('bt'), city: { sql: 'bt.city' }, country: { sql: nation('bt.country'), key: 'bt.country', label: '출장 간 나라' } },
    list: ['bt.start_date', 'bt.end_date', 'u.emp_name', 'd.dept_name', `${nation('bt.country')} AS "출장 간 나라"`, 'bt.city', 'bt.purpose', 'bt.trip_id'], listJoins: ['u', 'd'],
  }),
  define({
    table: 'employees', a: 'u', noun: '직원', unit: '명', date: 'u.hire_date', dateLabel: '입사한 날', count: 'headcount', order: 'u.emp_name',
    join: { d: { sql: 'LEFT JOIN departments d ON d.entity_code = u.entity_code AND d.dept_code = u.dept_code' } }, dims: { emp: { sql: 'u.emp_name', key: 'u.entity_code, u.emp_id' }, position: { sql: 'u.position' }, dept: { sql: 'd.dept_name', key: 'u.entity_code, u.dept_code', joins: ['d'] }, status: { sql: 'u.status' } },
    list: ['u.emp_name', 'd.dept_name', 'u.position', 'u.job', 'u.status', 'u.hire_date', 'u.resign_date', 'u.emp_id'], listJoins: ['d'],
  }),
  define({
    table: 'card_transactions', a: 't', noun: '카드 사용', unit: '건', date: 't.used_at', dateType: 'datetime', dateLabel: '사용한 날', amount: 't.amount_krw', sum: 'card', count: 'card_count',
    join: { u: D.u('t'), d: D.d('') },
    dims: { ...EMP('t'), merchant: { sql: 't.merchant_name' }, category: { sql: 't.merchant_category' }, purpose: { sql: "coalesce(t.purpose, '미정산')" }, city: { sql: 't.city' }, country: { sql: nation('t.country'), key: 't.country', label: '쓴 나라' }, status: { sql: 't.settlement_status' }, currency: { sql: 't.currency' } },
    list: ['t.used_at', 'u.emp_name', 'd.dept_name', 't.merchant_name', 't.merchant_category', 't.amount_krw', 't.purpose', 't.attendees', 't.receipt_attached', 't.settlement_status', 't.txn_id'], listJoins: ['u', 'd'],
  }),
  define({
    table: 'user_accounts', a: 'ua', noun: '계정', unit: '개', date: 'ua.created_date', dateLabel: '만든 날', count: 'account_count', order: 'ua.last_login_date',
    join: { u: D.u('ua'), d: D.d('') }, dims: { ...EMP('ua'), account: { sql: 'ua.account_id', key: 'ua.entity_code, ua.account_id' }, system: { sql: 'ua.system_name' }, privilege: { sql: 'ua.privilege' }, status: { sql: 'ua.status' } },
    list: ['ua.account_id', 'ua.system_name', 'ua.privilege', 'ua.status', 'u.emp_name', 'd.dept_name', 'ua.last_login_date', 'ua.created_date'], listJoins: ['u', 'd'],
  }),
  define({
    table: 'user_roles', a: 'ur', noun: '권한 부여', unit: '건', date: 'ur.granted_date', dateLabel: '권한을 준 날', count: 'role_holders', order: 'ur.role_name', where: "NOT EXISTS (SELECT 1 FROM user_accounts z WHERE z.entity_code = ur.entity_code AND z.account_id = ur.account_id AND z.status = '삭제')",
    join: { ua: { sql: 'JOIN user_accounts ua ON ua.entity_code = ur.entity_code AND ua.account_id = ur.account_id' }, u: { ...D.u('ua'), needs: ['ua'] }, d: D.d('') }, dims: { ...EMP('ua'), role: { sql: 'ur.role_name' }, system: { sql: 'ua.system_name', joins: ['ua'] } },
    list: ['ur.role_name', 'u.emp_name', 'd.dept_name', 'u.position', 'ua.system_name', 'ua.status', 'ur.granted_date', 'ur.account_id'], listJoins: ['ua', 'u', 'd'],
  }),
  define({
    table: 'access_logs', a: 'al', noun: '접속 기록', unit: '건', date: 'al.accessed_at', dateType: 'datetime', dateLabel: '접속한 날', count: 'log_count',
    join: { u: D.u('al'), d: D.d('') }, dims: { ...EMP('al'), account: { sql: 'al.account_id', key: 'al.entity_code, al.account_id' }, system: { sql: 'al.system_name' }, reason: { sql: 'al.action' } },
    list: ['al.accessed_at', 'al.account_id', 'u.emp_name', 'd.dept_name', 'al.system_name', 'al.action', 'al.record_count', 'al.log_id'], listJoins: ['u', 'd'],
  }),
  define({
    table: 'contracts', a: 'ct', noun: '계약', unit: '건', date: 'ct.start_date', dateLabel: '시작일', amount: 'ct.amount_krw', sum: 'contract_amount', count: 'contract_count', order: 'ct.end_date',
    join: { v: D.v('ct'), m: D.m('ct'), u: D.u('ct', 'owner_id'), d: D.d('') }, dims: { ...VENDOR('ct'), ...ITEM('ct'), ...EMP('ct', 'owner_id'), contract_type: { sql: 'ct.contract_type' }, status: { sql: 'ct.status' } },
    list: ['ct.title', 'v.vendor_name', 'ct.contract_type', 'ct.amount_krw', 'ct.start_date', 'ct.end_date', 'ct.status', 'u.emp_name AS 담당자', 'ct.contract_no'], listJoins: ['v', 'u'],
  }),
  define({
    table: 'safety_incidents', a: 'si', noun: '사고', unit: '건', date: 'si.occurred_at', dateType: 'datetime', dateLabel: '사고가 난 날', count: 'incident_count',
    dims: { site: { sql: 'si.site', key: 'si.entity_code, si.site' }, severity: { sql: 'si.severity' }, cause: { sql: 'si.cause' }, status: { sql: 'si.status' } }, list: ['si.occurred_at', 'si.site', 'si.severity', 'si.cause', 'si.lost_days', 'si.status', 'si.reported_date', 'si.incident_id'],
  }),
  define({
    table: 'safety_inspections', a: 'sp', noun: '안전 점검', unit: '건', date: 'sp.planned_date', dateLabel: '점검 예정일', count: 'inspection_count',
    join: { u: D.u('sp', 'inspector_id'), d: D.d('') }, dims: { site: { sql: 'sp.site', key: 'sp.entity_code, sp.site' }, ...EMP('sp', 'inspector_id') }, list: ['sp.planned_date', 'sp.site', 'u.emp_name AS 점검자', 'sp.done_date', 'sp.findings', 'sp.inspection_id'], listJoins: ['u'],
  }),
  define({
    table: 'intercompany_balances', a: 'ic', noun: '내부거래 잔액', unit: '건', date: 'ic.month', dateType: 'month', dateLabel: '월말', amount: 'ic.amount_krw', sum: 'interco', count: 'interco_count',
    join: { ce: { sql: 'LEFT JOIN entities ce ON ce.entity_code = ic.counterparty_code' } }, dims: { counterparty: { sql: 'coalesce(ce.short_name, ic.counterparty_code)', key: 'ic.counterparty_code', joins: ['ce'] }, direction: { sql: 'ic.side' } }, list: ['ic.month', 'coalesce(ce.short_name, ic.counterparty_code) AS "상대 법인"', 'ic.side', 'ic.amount_krw'], listJoins: ['ce'],
  }),
  define({
    table: 'risk_alerts', a: 'a', noun: '알림', unit: '건', date: 'a.event_date', dateLabel: '거래가 일어난 날', amount: 'a.amount_krw', count: 'alert_count',
    dims: {
      severity: { sql: "CASE a.severity WHEN 4 THEN '위험' WHEN 3 THEN '경고' WHEN 2 THEN '주의' ELSE '참고' END", key: '4 - a.severity' },
      process: { sql: processName('a.process'), key: 'a.process' }, indicator: { sql: 'a.indicator_name', key: 'a.indicator_id' }, status: { sql: 'a.status' }, verdict: { sql: 'a.verdict' }, assignee: { sql: 'a.assignee_id' },
      source: { sql: "CASE a.source WHEN 'RULE' THEN 'Rule 지표' WHEN 'AI' THEN 'AI 탐지' WHEN 'DOC' THEN '증빙 대사' ELSE '직접 등록' END" },
      // 알림에는 거래 상대의 이름만 적혀 있어 대장에서 같은 법인의 같은 이름을 찾는다
      vendor: { sql: 'pv.vendor_name', key: 'a.entity_code, pv.vendor_name', joins: ['pv'], quiet: true }, customer: { sql: 'pc.customer_name', key: 'a.entity_code, pc.customer_name', joins: ['pc'], quiet: true },
      merchant: { sql: 'pm.merchant_name', joins: ['pm'], quiet: true }, emp: { sql: 'pu.emp_name', key: 'a.entity_code, pu.emp_id', joins: ['pu'], quiet: true }, dept: { sql: 'pd.dept_name', key: 'pd.entity_code, pd.dept_code', joins: ['pd'], quiet: true },
    },
    join: {
      pv: { sql: 'JOIN (SELECT DISTINCT entity_code, vendor_name FROM vendors) pv ON pv.entity_code = a.entity_code AND pv.vendor_name = a.party' },
      pc: { sql: 'JOIN (SELECT DISTINCT entity_code, customer_name FROM customers) pc ON pc.entity_code = a.entity_code AND pc.customer_name = a.party' },
      pm: { sql: "JOIN card_transactions pm ON a.ref_type = 'card_transactions' AND pm.entity_code = a.entity_code AND pm.txn_id = a.ref_id" },
      pt: { sql: "LEFT JOIN card_transactions pt ON a.ref_type = 'card_transactions' AND pt.entity_code = a.entity_code AND pt.txn_id = a.ref_id" },
      // 카드 알림에는 상대로 가맹점이 적히기도 해서 카드를 쓴 사람으로 잇는다
      pu: { sql: 'JOIN employees pu ON pu.entity_code = a.entity_code AND CASE WHEN pt.emp_id IS NULL THEN pu.emp_name = a.party ELSE pu.emp_id = pt.emp_id END', needs: ['pt'] },
      pd: { sql: 'JOIN departments pd ON pd.entity_code = pu.entity_code AND pd.dept_code = pu.dept_code', needs: ['pu'] },
    },
    list: ['a.event_date', 'a.title', 'a.indicator_name', "CASE a.severity WHEN 4 THEN '위험' WHEN 3 THEN '경고' WHEN 2 THEN '주의' ELSE '참고' END AS 심각도", 'a.status', 'a.amount_krw', 'a.party', 'a.due_date', 'a.alert_id'],
  }),
  define({
    table: 'risk_scores', a: 'rs', noun: '위험도', unit: '건', date: 'rs.score_date', dateLabel: '기준일', sum: 'risk_score', count: 'risk_score', dims: { process: { sql: processName('rs.process'), key: 'rs.process' } }, list: ['rs.score_date', `${processName('rs.process')} AS 업무`, 'rs.score', 'rs.open_count'],
  }),
  define({ table: 'kri_values', a: 'kv', noun: '지표 값', unit: '건', date: 'kv.month', dateType: 'month', dateLabel: '기준 월', count: 'closed_months', list: ['kv.month', 'kv.indicator_id', 'kv.value'] }),
].map((b) => [b.table, b]));

const KRI_LABEL: Record<string, string> = { 'O2C-06': '특수관계자 매출 비중', 'O2C-07': '매출채권 회수일수', 'INV-04': '재고 회전일수', 'TRY-04': '현금 보유 개월 수', 'HRM-04': '월 퇴직률', 'EHS-03': '연 재해율', 'SUB-04': '영업이익률 변동 폭' };
type MeasureIn = [key: string, label: string, base: string, sql: string, format: ValueFormat, words: string[], desc: string, more?: Partial<Measure>];
/** 아직 다 받지 못한 매출. 수금 상태를 받지 않은 법인도 받은 금액으로 가릴 수 있다 */
export const OWED = "r.status IS NOT '완납' AND r.amount_krw <> coalesce(r.collected_krw, 0)";
const M: MeasureIn[] = [
  // 구매와 지급
  ['purchase', '매입액', 'ap_invoices', 'SUM(i.amount_krw)', 'krw', ['매입 금액', '매입액', '매입 총액', '사들인 금액', '송장 금액', '청구 금액'], '거래처가 청구해 장부에 올린 송장 금액의 합계입니다.', { loose: ['매입', '(매입 )?송장', '세금 ?계산서', '인보이스', '청구서', '매입 내역'] }],
  ['invoice_count', '송장 건수', 'ap_invoices', 'COUNT(*)', 'int', ['송장 건수', '송장 수', '매입 건수', '세금계산서 건수'], '장부에 올린 매입 송장의 수입니다.'],
  ['unpaid', '미지급액', 'ap_invoices', 'SUM(i.amount_krw)', 'krw', ['미지급 금액', '미지급액', '미지급 잔액', '외상매입금', '아직 (지급하지|주지|내지) 않은 (금액|돈)', '줘야 할 돈', '갚을 돈'], '아직 지급하지 않은 송장 금액의 합계입니다.', { where: "i.status IS NOT '지급완료'", now: true, loose: ['미지급', '미지급 송장', '아직 (지급하지 않은|지급 안 (된|한)) 송장'] }],
  ['payment', '지급액', 'payments', 'SUM(p.amount_krw)', 'krw', ['지급 금액', '지급액', '지급 총액', '송금액', '지출액', '지출 금액', '나간 (돈|금액)', '지불액', '지불 금액', '보낸 돈', '준 돈'], '거래처에 실제로 내보낸 돈의 합계입니다.', { loose: ['지급', '지출', '지불', '송금', '대금 지급', '나간 지급'] }],
  ['payment_count', '지급 건수', 'payments', 'COUNT(*)', 'int', ['지급 건수', '송금 건수'], '거래처에 돈을 내보낸 횟수입니다.'],
  ['order_amount', '발주액', 'purchase_orders', 'SUM(o.amount_krw)', 'krw', ['발주 금액', '발주액', '구매 금액', '구매액', '발주 총액'], '취소한 것을 뺀 발주 금액의 합계입니다.', { loose: ['발주', '구매', '발주서', '구매 오더', 'po'] }],
  ['unit_price', '발주 단가', 'purchase_orders', 'SUM(o.amount_krw) / SUM(o.qty)', 'krw', ['(발주|구매|매입) ?단가', '단가'], '발주 금액을 발주 수량으로 나눈 값입니다. 품목마다 단위가 달라 품목별로 봅니다.', { ratio: true, parts: [['발주액', 'SUM(o.amount_krw)', 'krw'], ['발주 수량', 'SUM(o.qty)', 'num']] }],
  ['order_count', '발주 건수', 'purchase_orders', 'COUNT(*)', 'int', ['발주 건수', '구매 건수', '발주 수'], '취소한 것을 뺀 발주의 수입니다.'],
  ['private_ratio', '수의계약 비중', 'purchase_orders', "100.0 * SUM(CASE WHEN o.contract_method = '수의계약' THEN o.amount_krw ELSE 0 END) / SUM(o.amount_krw)", 'pct', ['수의계약 (비중|비율|율)'], '발주 금액 가운데 경쟁 없이 맺은 수의계약이 차지하는 비율입니다.', { ratio: true, parts: [['수의계약 금액', "SUM(CASE WHEN o.contract_method = '수의계약' THEN o.amount_krw ELSE 0 END)", 'krw'], ['발주액', 'SUM(o.amount_krw)', 'krw']] }],
  ['receipt_count', '입고 건수', 'goods_receipts', 'COUNT(*)', 'int', ['입고 건수', '검수 건수'], '물건을 받아 검수한 횟수입니다.', { loose: ['입고', '검수'] }],
  ['receipt_defect', '입고 불량률', 'goods_receipts', '100.0 * SUM(g.defect_qty) / SUM(g.qty)', 'pct', ['입고 불량률', '납품 불량률', '검수 불량률'], '받은 수량 가운데 검수에서 불량으로 나온 수량의 비율입니다.', { ratio: true, parts: [['불량 수량', 'SUM(g.defect_qty)', 'num'], ['입고 수량', 'SUM(g.qty)', 'num']] }],
  ['vendor_count', '거래처 수', 'vendors', 'COUNT(*)', 'int', ['거래처 수', '협력사 수', '거래처 개수'], '등록된 매입 거래처의 수입니다.', { now: true, unit: '곳', then: "coalesce(v.created_date, '') <= {day}" }],
  ['change_count', '거래처 정보 변경 건수', 'vendor_changes', 'COUNT(*)', 'int', ['거래처 정보 변경 건수'], '거래처의 계좌, 주소, 대표자 같은 정보를 바꾼 횟수입니다.', { loose: ['거래처 (정보 )?변경( 이력)?'] }],
  // 매출과 채권
  ['sales', '매출', 'ar_invoices', 'SUM(r.amount_krw)', 'krw', ['매출액', '매출 금액', '매출 총액', '매출 규모', '판매액', '판매 금액', '판 금액', '번 돈'], '출하하고 매출로 잡은 금액의 합계입니다. 월별 손익의 매출과는 결산 조정만큼 다를 수 있습니다.', { loose: ['매출', '매상'] }],
  ['sales_count', '매출 건수', 'ar_invoices', 'COUNT(*)', 'int', ['매출 건수', '판매 건수'], '매출로 잡은 거래의 수입니다.'],
  ['receivable', '미수금', 'ar_invoices', 'SUM(r.amount_krw - coalesce(r.collected_krw, 0))', 'krw', ['미수금액', '미수 금액', '미수금 잔액', '미회수액', '받지 못한 (돈|금액)', '못 받은 (돈|금액)', '받을 돈', '매출채권 (잔액|금액)', '채권 (잔액|금액)'], '매출로 잡았지만 아직 받지 못한 금액의 합계입니다.', { where: OWED, row: 'r.amount_krw - coalesce(r.collected_krw, 0)', now: true, loose: ['미수금', '미수', '매출채권', '채권', '외상매출금', '외상값', '외상'] }],
  ['collected', '수금액', 'ar_invoices', 'SUM(r.collected_krw)', 'krw', ['수금 ?(금액|액|총액)', '회수 ?(금액|액|총액)', '(수금|회수|받은) ?(한|된)? ?(돈|금액)', '거둬들인 돈'], '고객에게 받은 매출 대금의 합계입니다. 기간은 돈을 받은 날로 봅니다.', { where: 'r.collected_krw > 0', row: 'r.collected_krw', date: { sql: 'r.collected_date', type: 'date', label: '수금한 날' }, loose: ['수금'] }],
  ['overdue_ar', '연체액', 'ar_invoices', 'SUM(r.amount_krw - coalesce(r.collected_krw, 0))', 'krw', ['연체액', '연체 금액', '연체 채권액', '연체 잔액'], '회수 기일이 지났는데 아직 받지 못한 금액의 합계입니다.', { where: `${OWED} AND r.due_date < {today}`, row: 'r.amount_krw - coalesce(r.collected_krw, 0)', now: true, loose: ['연체 채권', '연체된 채권', '연체 미수금', '연체금', '연체'] }],
  ['collect_rate', '회수율', 'ar_invoices', '100.0 * SUM(coalesce(r.collected_krw, 0)) / SUM(r.amount_krw)', 'pct', ['((매출 ?)?채권 ?|매출 ?|미수금 ?|대금 ?)?(회수|수금) ?(율|률|비율|비중)'], '매출로 잡은 금액 가운데 고객에게 이미 받은 금액의 비율입니다. 매출로 잡은 날을 기준으로 봅니다.', { ratio: true, parts: [['수금액', 'SUM(coalesce(r.collected_krw, 0))', 'krw'], ['매출', 'SUM(r.amount_krw)', 'krw']] }],
  ['overdue_rate', '연체율', 'ar_invoices', '100.0 * SUM(CASE WHEN r.due_date < {today} THEN r.amount_krw - coalesce(r.collected_krw, 0) ELSE 0 END) / SUM(r.amount_krw - coalesce(r.collected_krw, 0))', 'pct', ['((매출 ?)?채권 ?|미수금? ?)?연체 ?(율|률|비율|비중)'], '아직 받지 못한 금액 가운데 회수 기일이 지난 금액의 비율입니다.', { ratio: true, now: true, where: OWED, parts: [['연체액', 'SUM(CASE WHEN r.due_date < {today} THEN r.amount_krw - coalesce(r.collected_krw, 0) ELSE 0 END)', 'krw'], ['미수금', 'SUM(r.amount_krw - coalesce(r.collected_krw, 0))', 'krw']] }],
  ['so_amount', '수주액', 'sales_orders', 'SUM(s.amount_krw)', 'krw', ['수주액', '수주 금액', '주문 금액', '주문액'], '취소한 것을 뺀 수주 금액의 합계입니다.', { loose: ['수주', '주문', '판매'] }],
  ['so_count', '수주 건수', 'sales_orders', 'COUNT(*)', 'int', ['수주 건수', '주문 건수', '주문 수'], '취소한 것을 뺀 수주의 수입니다.'],
  ['discount', '할인율', 'sales_orders', 'AVG(s.discount_pct)', 'pct', ['(평균 )?할인율', '할인 비율', '할인'], '정가보다 깎아 준 비율입니다. 여러 건을 묶으면 단순 평균을 냅니다.', { ratio: true, row: 's.discount_pct', parts: [['수주 건수', 'COUNT(*)', 'int']] }],
  ['return_amount', '반품액', 'sales_returns', 'SUM(x.amount_krw)', 'krw', ['반품액', '반품 금액', '반품된 금액'], '매출로 잡은 뒤 되돌아온 금액의 합계입니다.', { loose: ['반품'] }],
  ['return_count', '반품 건수', 'sales_returns', 'COUNT(*)', 'int', ['반품 건수', '반품 횟수'], '매출로 잡은 뒤 되돌아온 횟수입니다.'],
  ['return_rate', '반품률', 'ar_invoices', '100.0 * SUM(coalesce(b.returned_krw, 0)) / SUM(r.amount_krw)', 'pct', ['반품률', '반품 비율', '반품율', '반품 비중'], '매출액 가운데 나중에 반품된 금액의 비율입니다. 매출로 잡은 날을 기준으로 봅니다.', { ratio: true, joins: ['b'], parts: [['반품액', 'SUM(coalesce(b.returned_krw, 0))', 'krw'], ['매출', 'SUM(r.amount_krw)', 'krw']] }],
  ['credit_limit', '여신 한도', 'customers', 'SUM(c.credit_limit_krw)', 'krw', ['(여신|신용|외상) ?한도( ?(금액|액|총액))?'], '고객마다 외상으로 팔 수 있게 정해 둔 한도입니다.', { now: true, row: 'c.credit_limit_krw' }],
  ['customer_count', '고객 수', 'customers', 'COUNT(*)', 'int', ['고객 수', '고객사 수'], '등록된 고객의 수입니다.', { now: true, unit: '곳', then: "coalesce(c.created_date, '') <= {day}" }],
  // 법인카드. 취소는 두 가지 모양으로 온다: 원래 건이 '취소'로 바뀌거나, 음수 전표가 따로 온다. 음수 전표는 더해야 상쇄된다
  ['card', '카드 사용액', 'card_transactions', 'SUM(t.amount_krw)', 'krw', ['(법인 ?)?카드 (사용 |이용 |결제 )?(금액|총액)', '(법인 ?)?카드 ?(사용|이용|결제)액', '(법인 ?)?카드값', '(법인 ?)?카드로 쓴 (돈|금액)', '사용액', '결제액', '사용 금액', '결제 금액', '쓴 (돈|금액)'], '취소한 결제를 뺀 법인카드 사용 금액의 합계입니다.', { where: "(t.approval_status IS NOT '취소' OR t.amount_krw < 0)", loose: ['(법인 ?)?카드 (사용|이용|결제|지출|경비)', '법인 ?카드', '카드', '법카', '결제', '경비', '회식'] }],
  // 발주와 수주는 늘 취소한 것을 빼고 본다. 취소한 것을 물었을 때만 그것을 센다
  ['po_canceled', '취소된 발주 건수', 'purchase_orders', 'COUNT(*)', 'int', ['취소(된|한) ?(발주|구매 ?주문)( ?(건수|건|수(?![가-힣])))?', '(발주|구매 ?주문) ?취소( ?(건수|건))?'], '취소한 발주의 수입니다.', { where: "o.status = '취소'", whole: true }],
  ['po_canceled_krw', '취소된 발주액', 'purchase_orders', 'SUM(o.amount_krw)', 'krw', ['취소(된|한) ?(발주|구매 ?주문) ?(금액|액)', '(발주|구매 ?주문) ?취소 ?(금액|액)'], '취소한 발주의 금액 합계입니다.', { where: "o.status = '취소'", whole: true }],
  ['so_canceled', '취소된 수주 건수', 'sales_orders', 'COUNT(*)', 'int', ['취소(된|한) ?(수주|주문|판매 ?주문|고객 ?주문)( ?(건수|건|수(?![가-힣])))?', '(수주|주문) ?취소( ?(건수|건))?'], '취소된 수주의 수입니다.', { where: "s.status = '취소'", whole: true }],
  ['so_canceled_krw', '취소된 수주액', 'sales_orders', 'SUM(s.amount_krw)', 'krw', ['취소(된|한) ?(수주|주문|판매 ?주문|고객 ?주문) ?(금액|액)', '(수주|주문) ?취소 ?(금액|액)'], '취소된 수주의 금액 합계입니다.', { where: "s.status = '취소'", whole: true }],
  ['card_canceled', '카드 취소액', 'card_transactions', 'SUM(abs(t.amount_krw))', 'krw', ['(법인 ?)?카드 ?취소 ?(금액|액)', '취소 ?(금액|액)', '취소(된|한) ?(금액|돈)'], '취소한 법인카드 결제 금액의 합계입니다.', { where: "(t.approval_status = '취소' OR t.amount_krw < 0)", loose: ['(법인 ?)?카드 ?((사용|결제) ?)?취소(된|한)?', '(결제 ?)?취소(된|한) ?((법인 ?)?카드)?( ?(결제|사용(?!액)))?', '결제 ?취소'] }],
  ['receipt_rate', '영수증 첨부율', 'card_transactions', '100.0 * SUM(CASE WHEN t.receipt_attached = 1 THEN 1 ELSE 0 END) / COUNT(*)', 'pct', ['(영수증|증빙) ?(첨부|제출|구비)? ?(율|률|비율)'], '법인카드 사용 가운데 영수증을 붙인 건의 비율입니다. 금액이 아니라 건수로 셉니다.', { ratio: true, where: "t.approval_status IS NOT '취소' AND t.amount_krw > 0", parts: [['영수증을 붙인 건수', 'SUM(CASE WHEN t.receipt_attached = 1 THEN 1 ELSE 0 END)', 'int'], ['카드 사용 건수', 'COUNT(*)', 'int']] }],
  ['no_receipt_rate', '영수증 누락률', 'card_transactions', '100.0 * SUM(CASE WHEN coalesce(t.receipt_attached, 0) = 0 THEN 1 ELSE 0 END) / COUNT(*)', 'pct', ['(영수증|증빙) ?(누락|미첨부|미제출|미비) ?(율|률|비율)'], '법인카드 사용 가운데 영수증을 붙이지 않은 건의 비율입니다. 금액이 아니라 건수로 셉니다.', { ratio: true, where: "t.approval_status IS NOT '취소' AND t.amount_krw > 0", parts: [['영수증이 없는 건수', 'SUM(CASE WHEN coalesce(t.receipt_attached, 0) = 0 THEN 1 ELSE 0 END)', 'int'], ['카드 사용 건수', 'COUNT(*)', 'int']] }],
  ['card_count', '카드 사용 건수', 'card_transactions', 'COUNT(*)', 'int', ['(법인 ?)?카드 (사용|이용|결제) (건수|횟수)', '(사용|이용|결제) (건수|횟수)'], '취소한 결제를 뺀 법인카드 사용 횟수입니다.', { where: "t.approval_status IS NOT '취소' AND t.amount_krw > 0" }],
  ['per_meal', '1인당 식사 금액', 'card_transactions', '1.0 * SUM(t.amount_krw) / SUM(t.attendees)', 'krw', ['1 ?인당 (식사 ?금액|식대|식비|밥값)', '(한|1) ?(명|사람) ?당 (식사 ?금액|식대|식비|밥값)'], '음식점에서 쓴 금액을 참석자 수로 나눈 값입니다. 참석자 수를 적지 않은 건은 셀 수 없어 뺐습니다.', { where: "t.approval_status IS NOT '취소' AND t.amount_krw > 0 AND t.merchant_category = '일반음식점' AND t.attendees > 0", row: '1.0 * t.amount_krw / t.attendees', ratio: true, parts: [['식사 금액', 'SUM(t.amount_krw)', 'krw'], ['참석자 수', 'SUM(t.attendees)', 'int']] }],
  ['per_person', '1인당 접대비', 'card_transactions', '1.0 * SUM(t.amount_krw) / SUM(t.attendees)', 'krw', ['1 ?인당 (접대비|접대 금액|식사비|금액|사용액)', '(한|1) ?(명|사람) ?당 (접대비|접대 금액|식사비|금액|사용액)', '접대비 1 ?인당 (금액|비용)?', '인당 접대비'], '접대비로 쓴 금액을 참석자 수로 나눈 값입니다. 참석자 수를 적지 않은 건은 셀 수 없어 뺐습니다.', { where: "t.approval_status IS NOT '취소' AND t.amount_krw > 0 AND t.purpose = '접대비' AND t.attendees > 0", row: '1.0 * t.amount_krw / t.attendees', ratio: true, parts: [['접대비', 'SUM(t.amount_krw)', 'krw'], ['참석자 수', 'SUM(t.attendees)', 'int']] }],
  ['unsettled', '미정산액', 'card_transactions', 'SUM(t.amount_krw)', 'krw', ['미정산액', '미정산 금액', '정산(하지| ?안) ?(않은|한|된) (금액|돈)'], '카드로 쓰고 아직 정산을 끝내지 않은 금액의 합계입니다.', { where: "t.approval_status IS NOT '취소' AND t.amount_krw > 0 AND t.settlement_status IS NOT '정산완료'", loose: ['미정산', '정산(하지| ?안) ?(않은|한|된)( 카드)?( 사용)?'] }],
  // 결산과 손익
  ['entry_amount', '전표 금액', 'journal_entries', 'SUM(j.amount_krw)', 'krw', ['전표 금액', '전표액', '전표 총액', '분개 금액'], '회계 전표 금액의 합계입니다.', { loose: ['전표', '회계 전표', '분개'] }],
  ['expense', '비용', 'journal_entries', 'SUM(j.amount_krw)', 'krw', ['(회사 ?)?비용( ?(금액|총액|합계|처리(한|된) 금액))?', '경비( ?(금액|총액|합계))?'], '차변에 비용 계정을 적은 전표 금액의 합계입니다. 매출원가와 급여도 들어 있습니다.', { where: "ad.account_type = '비용'", joins: ['ad'], loose: ['(비용|경비) ?전표', '비용 ?처리(한|된)( ?전표)?'] }],
  ['entry_count', '전표 건수', 'journal_entries', 'COUNT(*)', 'int', ['전표 건수', '전표 수', '분개 건수'], '회계 전표의 수입니다.'],
  ['operating_profit', '영업이익', 'monthly_financials', 'SUM(f.operating_profit_krw)', 'krw', ['영업 ?이익', '영업 ?손익'], '매출에서 매출원가와 판매관리비를 뺀 금액입니다.'],
  ['gross_profit', '매출총이익', 'monthly_financials', 'SUM(f.revenue_krw - f.cogs_krw)', 'krw', ['매출 ?총 ?이익', '매출 ?총 ?손익'], '매출에서 매출원가를 뺀 금액입니다.'],
  ['gross_margin', '매출총이익률', 'monthly_financials', '100.0 * SUM(f.revenue_krw - f.cogs_krw) / SUM(f.revenue_krw)', 'pct', ['매출 ?총 ?이익 ?(률|율|비율)', '총 ?이익 ?(률|율)', '매출 ?이익 ?(률|율)'], '매출 가운데 매출총이익이 차지하는 비율입니다.', { ratio: true, parts: [['매출총이익', 'SUM(f.revenue_krw - f.cogs_krw)', 'krw'], ['매출', 'SUM(f.revenue_krw)', 'krw']] }],
  ['net_margin', '순이익률', 'monthly_financials', '100.0 * SUM(f.net_income_krw) / SUM(f.revenue_krw)', 'pct', ['(매출액? ?)?(당기 ?)?순 ?이익 ?(률|율|비율)'], '매출 가운데 순이익이 차지하는 비율입니다.', { ratio: true, parts: [['순이익', 'SUM(f.net_income_krw)', 'krw'], ['매출', 'SUM(f.revenue_krw)', 'krw']] }],
  ['operating_margin', '영업이익률', 'monthly_financials', '100.0 * SUM(f.operating_profit_krw) / SUM(f.revenue_krw)', 'pct', ['영업 ?이익 ?(률|율)', '영업 ?이익 비율', '이익률', '마진율', '마진', '수익성'], '매출 가운데 영업이익이 차지하는 비율입니다.', { ratio: true, parts: [['영업이익', 'SUM(f.operating_profit_krw)', 'krw'], ['매출', 'SUM(f.revenue_krw)', 'krw']] }],
  ['sga', '판매관리비', 'monthly_financials', 'SUM(f.sga_krw)', 'krw', ['판매 ?관리비', '판관비', '판매비와 ?관리비', '관리비'], '판매와 관리에 쓴 비용의 합계입니다.'],
  ['sga_ratio', '판매관리비율', 'monthly_financials', '100.0 * SUM(f.sga_krw) / SUM(f.revenue_krw)', 'pct', ['(판매 ?관리비|판관비) ?(율|률|비율|비중)'], '매출 가운데 판매관리비가 차지하는 비율입니다.', { ratio: true, parts: [['판매관리비', 'SUM(f.sga_krw)', 'krw'], ['매출', 'SUM(f.revenue_krw)', 'krw']] }],
  ['fin_sales', '매출(손익 기준)', 'monthly_financials', 'SUM(f.revenue_krw)', 'krw', ['손익 ?매출', '결산 ?매출', '매출 ?손익 ?기준'], '월별 손익에 적힌 매출의 합계입니다. 결산 조정이 들어 있어 거래별 매출 합계와 조금 다를 수 있습니다.'],
  ['cogs', '매출원가', 'monthly_financials', 'SUM(f.cogs_krw)', 'krw', ['매출 ?원가', '원가'], '판 물건을 만들거나 사는 데 든 비용의 합계입니다.'],
  ['cogs_ratio', '원가율', 'monthly_financials', '100.0 * SUM(f.cogs_krw) / SUM(f.revenue_krw)', 'pct', ['(매출 ?)?원가 ?(율|률|비율|비중)'], '매출 가운데 매출원가가 차지하는 비율입니다.', { ratio: true, parts: [['매출원가', 'SUM(f.cogs_krw)', 'krw'], ['매출', 'SUM(f.revenue_krw)', 'krw']] }],
  ['net_income', '순이익', 'monthly_financials', 'SUM(f.net_income_krw)', 'krw', ['(당기 ?)?순 ?(이익|손익)'], '모든 비용과 세금을 뺀 이익입니다.'],
  ['debt_ratio', '부채비율', 'monthly_financials', '100.0 * SUM(f.total_liabilities_krw) / CASE WHEN SUM(f.equity_krw) > 0 THEN SUM(f.equity_krw) END', 'pct', ['부채 ?비율'], '부채 총계를 자본 총계로 나눈 비율입니다. 가장 최근에 결산한 달로 봅니다. 자본이 0 이하면 계산할 수 없어 비워 둡니다.', { ratio: true, latest: true, parts: [['부채 총계', 'SUM(f.total_liabilities_krw)', 'krw'], ['자본 총계', 'SUM(f.equity_krw)', 'krw']] }],
  ['current_ratio', '유동비율', 'monthly_financials', '100.0 * SUM(f.current_assets_krw) / SUM(f.current_liabilities_krw)', 'pct', ['유동 ?비율'], '1년 안에 현금이 될 자산을 1년 안에 갚을 빚으로 나눈 비율입니다. 가장 최근에 결산한 달로 봅니다.', { ratio: true, latest: true, parts: [['유동자산', 'SUM(f.current_assets_krw)', 'krw'], ['유동부채', 'SUM(f.current_liabilities_krw)', 'krw']] }],
  ['cash', '현금성 자산', 'monthly_financials', 'SUM(f.cash_krw)', 'krw', ['현금성 ?자산', '보유 ?현금', '현금 ?(잔액|보유액)', '가진 현금'], '가장 최근에 결산한 달의 현금과 예금입니다.', { latest: true }],
  ['close_days', '결산 소요일', 'monthly_financials', 'AVG(days_between(date(f.month || \'-01\', \'+1 month\', \'-1 day\'), f.closed_date))', 'days', ['결산 ?(소요일|소요 일수|걸린 (날|일수|기간)|기간|일수)', '마감 ?(소요일|일수)'], '월말부터 그 달 결산을 끝낼 때까지 걸린 날수의 평균입니다.', { ratio: true }],
  ['closed_months', '결산 월 수', 'monthly_financials', 'COUNT(*)', 'int', [], '결산 자료가 있는 달의 수입니다.'],
  ['asset_cost', '고정자산 취득액', 'fixed_assets', 'SUM(fa.acquired_cost_krw)', 'krw', ['(고정 ?)?자산 취득(액| 금액| 원가)', '설비 투자액'], '고정자산을 사는 데 든 금액의 합계입니다.', { loose: ['고정 ?자산', '유형 ?자산'] }],
  ['asset_count', '고정자산 건수', 'fixed_assets', 'COUNT(*)', 'int', ['(고정 ?)?자산 (건수|수)'], '고정자산의 수입니다.'],
  ['disposal', '처분 금액', 'fixed_assets', 'SUM(fa.disposal_price_krw)', 'krw', ['(자산 )?(처분|매각) ?(금액|가액|대금|액)'], '고정자산을 팔고 받은 금액의 합계입니다. 기간은 처분한 날로 봅니다.', { where: "coalesce(fa.disposed_date, '') <> ''", row: 'fa.disposal_price_krw', date: { sql: 'fa.disposed_date', type: 'date', label: '처분한 날' } }],
  ['unbilled', '미청구공사', 'project_monthly', 'SUM(pj.revenue_to_date_krw - pj.billed_to_date_krw)', 'krw', ['미청구 ?공사( ?금액| ?잔액|액)?'], '공사 매출로 잡았지만 아직 발주처에 청구하지 않은 금액입니다. 가장 최근 달로 봅니다.', { latest: true }],
  ['cost_rate', '예정원가율', 'project_monthly', '100.0 * SUM(pj.est_total_cost_krw) / SUM(pj.contract_amount_krw)', 'pct', ['(공사 )?예정 ?원가율', '공사 원가율'], '공사를 끝낼 때까지 들 것으로 보는 원가를 도급금액으로 나눈 비율입니다.', { ratio: true, latest: true, parts: [['총 예정원가', 'SUM(pj.est_total_cost_krw)', 'krw'], ['도급금액', 'SUM(pj.contract_amount_krw)', 'krw']] }],
  ['progress', '공사 진행률', 'project_monthly', 'AVG(pj.progress_pct)', 'pct', ['(공사 )?진행률', '공정률'], '공사가 얼마나 진행됐는지 보는 비율입니다. 여러 공사를 묶으면 단순 평균을 냅니다.', { ratio: true, latest: true }],
  ['project_count', '공사 수', 'project_monthly', 'COUNT(DISTINCT pj.entity_code || pj.project_code)', 'int', ['공사 수', '현장 수'], '자료가 있는 공사의 수입니다.', { latest: true, loose: ['공사', '프로젝트', '현장'] }],
  // 재고와 생산
  ['stock', '재고 금액', 'inventory_balances', 'SUM(n.value_krw)', 'krw', ['재고 ?(금액|자산|잔액|액)', '재고 규모'], '가장 최근 월말에 남아 있는 재고 금액입니다.', { latest: true, loose: ['재고'] }],
  ['stock_items', '재고 품목 수', 'inventory_balances', 'COUNT(DISTINCT n.entity_code || n.item_code)', 'int', ['재고 (품목 )?(수|건수)'], '가장 최근 월말에 재고가 있는 품목의 수입니다.', { latest: true }],
  ['slow_stock', '체화 재고', 'rule:INV-01', 'SUM(x.value_krw)', 'krw', ['(장기 )?체화 ?재고( ?금액|액)?', '(장기|악성|부진|묵은|오래된|안 팔리는|안 움직(이는|인)|움직이지 않(는|은)|움직임이 없는|멈춘) 재고( ?금액|액)?', '장기 ?재고'], '정한 기간보다 오래 들어오거나 나간 기록이 없는 재고의 금액입니다. 말하지 않으면 180일로 봅니다.', { now: true, rule: { id: 'INV-01', params: { min_krw: 0 }, amount: 'value_krw' } }],
  ['adjust_amount', '재고 조정액', 'inventory_adjustments', 'SUM(abs(y.value_krw))', 'krw', ['재고 조정 ?(금액|액)'], '실사 차이, 폐기, 파손으로 늘리거나 줄인 재고 금액을 크기로 더한 값입니다.', { loose: ['재고 조정', '실사 차이', '재고 실사 ?차이', '실사 ?차이 ?(금액|액)'] }],
  ['adjust_count', '재고 조정 건수', 'inventory_adjustments', 'COUNT(*)', 'int', ['재고 조정 (건수|횟수)'], '재고를 고친 횟수입니다.'],
  ['scrap', '폐기액', 'inventory_adjustments', 'SUM(-y.value_krw)', 'krw', ['(재고 )?폐기 ?(금액|액|손실|비용)'], '폐기로 줄인 재고 금액의 합계입니다. 폐기를 되돌려 재고를 다시 늘린 조정은 빼고 셉니다.', { where: "y.reason = '폐기'", loose: ['(재고 )?폐기'] }],
  ['defect_rate', '불량률', 'production_orders', '100.0 * SUM(q.defect_qty) / SUM(q.good_qty + q.defect_qty)', 'pct', ['(생산 )?불량 ?(률|율|비율)', '품질 불량', '불량'], '전체 생산 수량 가운데 불량 수량의 비율입니다.', { ratio: true, parts: [['불량 수량', 'SUM(q.defect_qty)', 'num'], ['생산 수량', 'SUM(q.good_qty + q.defect_qty)', 'num']] }],
  ['output', '생산량', 'production_orders', 'SUM(q.good_qty)', 'num', ['생산량', '생산 수량', '양품 수량'], '불량을 뺀 양품 생산 수량의 합계입니다. 품목마다 단위가 다를 수 있습니다.'],
  ['production_count', '생산 건수', 'production_orders', 'COUNT(*)', 'int', ['생산 건수'], '생산 지시의 수입니다.', { loose: ['생산'] }],
  ['claim_amount', '클레임 금액', 'quality_claims', 'SUM(z.claim_amount_krw)', 'krw', ['클레임 ?(금액|액|비용)'], '고객이 제기한 품질 클레임 금액의 합계입니다.'],
  ['claim_count', '클레임 건수', 'quality_claims', 'COUNT(*)', 'int', ['클레임 (건수|수)', '불만 건수'], '고객이 제기한 품질 클레임의 수입니다.', { loose: ['(품질 )?클레임', '고객 불만'] }],
  // 자금
  ['bank_out', '이체 출금액', 'bank_transactions', 'SUM(k.amount_krw)', 'krw', ['출금액', '출금 금액', '이체 금액', '이체액'], '은행 계좌에서 나간 돈의 합계입니다.', { where: "k.direction = '출금'", loose: ['출금', '이체', '은행 (이체|출금)'] }],
  ['bank_in', '입금액', 'bank_transactions', 'SUM(k.amount_krw)', 'krw', ['입금액', '입금 금액'], '은행 계좌로 들어온 돈의 합계입니다.', { where: "k.direction = '입금'", loose: ['입금', '은행 입금'] }],
  ['bank_count', '은행 거래 건수', 'bank_transactions', 'COUNT(*)', 'int', ['(은행 )?거래 건수', '입출금 건수'], '은행 입출금의 수입니다.', { loose: ['은행 거래', '입출금( 내역)?'] }],
  ['exposure', '외화 순노출액', 'fx_exposures', 'SUM(fx.exposure_krw)', 'krw', ['(외화|환율?) ?(순)?노출( ?금액|액)?', '환율? ?위험', '환율? ?리스크'], '환율이 바뀌면 손익이 달라지는 외화 금액입니다. 가장 최근 월말로 봅니다.', { latest: true }],
  ['hedge_ratio', '환헤지 비율', 'fx_exposures', '100.0 * SUM(fx.hedged_krw) / SUM(fx.exposure_krw)', 'pct', ['(환 ?)?헤지 ?(비율|율|비중)', '헤지'], '외화 순노출액 가운데 헤지한 금액의 비율입니다. 가장 최근 월말로 봅니다.', { ratio: true, latest: true, parts: [['헤지 금액', 'SUM(fx.hedged_krw)', 'krw'], ['순노출액', 'SUM(fx.exposure_krw)', 'krw']] }],
  ['exposure_count', '외화 노출 건수', 'fx_exposures', 'COUNT(*)', 'int', [], '외화 노출 자료의 수입니다.', { latest: true }],
  // 인사
  ['overtime', '연장근로 시간', 'payroll', 'SUM(w1.overtime_hours)', 'hours', ['연장 ?근로 ?시간', '연장 ?근무 ?시간', '초과 ?근무 ?시간', '야근 ?시간', '잔업 ?시간', '연장 ?근로', '연장 ?근무', '초과 ?근무', '야근', '잔업'], '급여 자료에 적힌 연장근로 시간의 합계입니다.', { row: 'w1.overtime_hours' }],
  ['overtime_avg', '1인당 연장근로', 'payroll', 'AVG(w1.overtime_hours)', 'hours', ['(1 ?인당|평균) (연장 ?근로|연장 ?근무|초과 ?근무|야근)( ?시간)?'], '한 사람이 한 달에 한 연장근로 시간의 평균입니다.', { ratio: true, parts: [['급여 지급 인원', 'COUNT(DISTINCT w1.entity_code || w1.emp_id)', 'int']] }],
  ['overtime_pay', '연장수당', 'payroll', 'SUM(w1.overtime_pay_krw)', 'krw', ['연장 ?(근로 ?)?수당', '야근 ?수당', '초과 ?근무 ?수당'], '연장근로에 준 수당의 합계입니다.'],
  ['salary', '급여', 'payroll', 'SUM(w1.gross_pay_krw)', 'krw', ['급여 ?(총액|금액|액)', '인건비', '급여', '월급', '임금'], '지급한 급여 총액의 합계입니다.'],
  ['payroll_count', '급여 지급 건수', 'payroll', 'COUNT(*)', 'int', ['급여 (지급 )?건수'], '급여를 준 횟수입니다.'],
  ['headcount', '직원 수', 'employees', 'COUNT(*)', 'int', ['(직원|인원|임직원|재직자|사원) ?수', '재직 인원', '인원', '몇 명이 일'], '재직하거나 휴직 중인 직원의 수입니다.', { where: "u.status IS NOT '퇴직'", now: true, unit: '명', then: "coalesce(u.hire_date, '') <= {day} AND (coalesce(u.resign_date, '') = '' OR u.resign_date > {day})" }],
  ['paid_people', '급여를 받은 직원 수', 'payroll', 'COUNT(DISTINCT w1.entity_code || w1.emp_id)', 'int', ['급여(를|을)? ?받은 ?(직원|사람|인원) ?수', '급여 ?지급 ?인원'], '그달 급여를 받은 직원의 수입니다.', { unit: '명' }],
  ['resign_count', '퇴직자 수', 'employees', 'COUNT(*)', 'int', ['(퇴직자|퇴사자|퇴직|퇴사) ?(수|인원|건수)'], '퇴사한 직원의 수입니다. 기간은 퇴사한 날로 봅니다.', { where: "u.status = '퇴직'", unit: '명', date: { sql: 'u.resign_date', type: 'date', label: '퇴사한 날' } }],
  ['hire_count', '입사 인원', 'employees', 'COUNT(*)', 'int', ['(입사자|입사|신입|신규 ?입사자?|채용) ?(수|인원|건수)'], '입사한 직원의 수입니다. 그 뒤에 퇴사한 사람도 셉니다. 기간은 입사한 날로 봅니다.', { unit: '명' }],
  ['leave_count', '휴가 건수', 'leaves', 'COUNT(*)', 'int', ['휴가 (건수|횟수)'], '승인된 휴가와 휴직의 수입니다.', { loose: ['휴가', '연차', '휴직 기록'] }],
  ['tenure', '평균 근속 연수', 'employees', "AVG((julianday({today}) - julianday(u.hire_date)) / 365.25)", 'num', ['(평균 ?)?근속 ?(연수|년수|기간|연한)'], '지금 다니는 직원이 입사한 날부터 오늘까지 지난 햇수의 평균입니다.', { where: "u.status IS NOT '퇴직'", ratio: true, now: true, unit: '년', parts: [['직원 수', 'COUNT(*)', 'int']] }],
  ['trip_days', '출장 일수', 'business_trips', 'SUM(julianday(bt.end_date) - julianday(bt.start_date) + 1)', 'num', ['출장 ?(일수|날수)'], '떠난 날부터 돌아온 날까지 센 날수의 합계입니다. 기간은 떠난 날로 봅니다.', { unit: '일' }],
  ['trip_count', '출장 건수', 'business_trips', 'COUNT(*)', 'int', ['출장 (건수|횟수)'], '승인된 출장의 수입니다.', { loose: ['출장'] }],
  // IT와 보안
  ['login_fail', '로그인 실패 건수', 'access_logs', 'COUNT(*)', 'int', ['로그인 ?실패 ?(건수|횟수|수)', '로그인 ?실패', '접속 ?실패', '로그인에 실패'], '로그인에 실패한 기록의 수입니다.', { where: "al.action = '로그인실패'" }],
  ['download_count', '다운로드 건수', 'access_logs', 'COUNT(*)', 'int', ['다운로드 ?(건수|횟수)', '내려받은 횟수'], '자료를 내려받은 기록의 수입니다.', { where: "al.action = '다운로드'", loose: ['다운로드', '내려받은 기록', '자료 반출'] }],
  ['download_rows', '내려받은 자료 건수', 'access_logs', 'SUM(al.record_count)', 'int', ['(내려받은|다운로드한|반출한) 자료 ?(건수|수|양)?', '다운로드 ?(량|양)', '반출 ?(건수|량)'], '한 번에 내려받은 자료 수를 모두 더한 값입니다.', { where: "al.action = '다운로드'", row: 'al.record_count' }],
  ['role_holders', '권한을 가진 사람 수', 'user_roles', 'COUNT(DISTINCT ua.entity_code || ua.emp_id)', 'int', ['권한(을|이)? ?(가진|있는|보유한) ?(사람|직원)( ?수)?'], '그 권한을 받은 사람의 수입니다. 지운 계정은 빼고 셉니다.', { now: true, unit: '명', joins: ['ua'] }],
  ['log_count', '접속 기록 건수', 'access_logs', 'COUNT(*)', 'int', ['접속 (기록 )?건수', '로그인 (건수|횟수)'], '접속 기록의 수입니다.', { loose: ['접속(한)? ?기록', '접속 ?로그', '로그인( 기록)?', '로그'] }],
  ['account_count', '계정 수', 'user_accounts', 'COUNT(*)', 'int', ['계정 ?(수|개수|건수)', '아이디 수'], '지우지 않은 시스템 계정의 수입니다.', { where: "ua.status IS NOT '삭제'", now: true, unit: '개', loose: ['(시스템 )?계정', '아이디'] }],
  ['privileged_ratio', '특권 계정 비중', 'user_accounts', "100.0 * SUM(CASE WHEN ua.privilege = '특권' THEN 1 ELSE 0 END) / COUNT(*)", 'pct', ['특권 ?계정 ?(비중|비율)'], '쓸 수 있는 계정 가운데 특권 계정이 차지하는 비율입니다.', { where: "ua.status = '활성'", ratio: true, now: true, parts: [['특권 계정', "SUM(CASE WHEN ua.privilege = '특권' THEN 1 ELSE 0 END)", 'int'], ['활성 계정', 'COUNT(*)', 'int']] }],
  // 계약, 안전, 자회사 관리
  ['contract_amount', '계약 금액', 'contracts', 'SUM(ct.amount_krw)', 'krw', ['계약 ?(금액|액|규모)'], '계약서에 적힌 금액의 합계입니다.'],
  ['contract_count', '계약 건수', 'contracts', 'COUNT(*)', 'int', ['계약 ?(건수|수)'], '맺은 계약의 수입니다.', { loose: ['계약', '계약서'] }],
  ['incident_count', '사고 건수', 'safety_incidents', 'COUNT(*)', 'int', ['(안전 ?)?사고 ?(건수|횟수|수)', '재해 ?(건수|수)'], '아차사고를 포함해 등록된 사고의 수입니다.', { loose: ['(안전 ?)?사고', '재해'] }],
  ['lost_days', '휴업일수', 'safety_incidents', 'SUM(si.lost_days)', 'days', ['휴업 ?일수', '휴업일'], '사고로 일하지 못한 날수의 합계입니다.'],
  ['inspection_count', '안전 점검 건수', 'safety_inspections', 'COUNT(*)', 'int', ['(안전 )?점검 ?(건수|횟수|수)'], '예정된 안전 점검의 수입니다.', { loose: ['안전 ?점검', '점검'] }],
  ['late_inspection', '밀린 안전 점검', 'safety_inspections', 'COUNT(*)', 'int', ['(안전 ?)?점검 ?지연( ?건수)?', '(밀린|지연된|안 한|하지 않은|못 한|미이행) (안전 ?)?점검( ?건수)?', '(안전 ?)?점검 미이행( ?건수)?'], '예정일이 지났는데 아직 끝내지 않은 안전 점검의 수입니다.', { where: 'sp.done_date IS NULL AND sp.planned_date < {today}', now: true }],
  ['interco', '내부거래 잔액', 'intercompany_balances', 'SUM(ic.amount_krw)', 'krw', ['(내부 ?거래|계열사 ?거래|관계사) ?(잔액|금액|규모|채권 ?채무)', '내부 ?거래'], '계열사끼리 주고받을 돈의 잔액입니다. 채권과 채무를 모두 더하며 가장 최근 월말로 봅니다.', { latest: true }],
  ['interco_count', '내부거래 건수', 'intercompany_balances', 'COUNT(*)', 'int', [], '내부거래 잔액 자료의 수입니다.', { latest: true }],
  // 탐지 결과
  ['alert_count', '알림 건수', 'risk_alerts', 'COUNT(*)', 'int', ['(리스크 )?알림 ?(건수|수|개수)', '이상 ?거래 ?(건수|수)'], '지표와 AI, 증빙 대사가 찾은 확인이 필요한 건의 수입니다.', { loose: ['리스크 알림', '알림', '이상 ?거래', '이상 ?징후', '예외 건', '적발 건', '위반 건', '리스크 건'] }],
  ['alert_amount', '알림 관련 금액', 'risk_alerts', 'SUM(abs(a.amount_krw))', 'krw', ['(알림|이상 ?거래|이상 ?징후)(의|에 (걸린|걸려 있는|해당하는)|과 관련된)? ?(관련 ?|총 ?)?금액', '리스크 ?(관련 ?)?금액'], '알림에 걸린 거래 금액의 합계입니다. 같은 거래를 여러 지표가 잡았으면 한 번만 더하고, 그 지급이 나간 은행 출금도 같은 거래로 봅니다. 비율형 지표의 금액은 뺍니다.', { where: "a.ref_type <> 'kri'", once: { by: `a.entity_code, ${dealSql('a')}`, row: 'MAX(abs(a.amount_krw))' } }],
  ['risk_score', '위험도', 'risk_scores', 'MAX(rs.score)', 'num', ['위험도 ?(점수)?', '리스크 ?(점수|수준|스코어)', '위험 점수', '위험한', '위험이'], '처리하지 않은 알림의 심각도와 최근성으로 매긴 0점부터 100점까지의 점수입니다. 45점부터 경고, 70점부터 위험입니다.', { latest: true, ratio: true, unit: '점', perEntity: true, loose: ['리스크'] }],
  ['close_rate', '알림 처리율', 'risk_alerts', "100.0 * SUM(CASE WHEN a.status = '종결' THEN 1 ELSE 0 END) / COUNT(*)", 'pct', ['(리스크 ?)?알림 ?(처리|종결) ?(완료 ?)?(율|률|비율|비중)'], '찾은 알림 가운데 처리를 끝낸 알림의 비율입니다.', { ratio: true, parts: [['처리를 끝낸 알림', "SUM(CASE WHEN a.status = '종결' THEN 1 ELSE 0 END)", 'int'], ['알림 건수', 'COUNT(*)', 'int']] }],
  ['false_ratio', '오탐 비율', 'risk_alerts', "100.0 * SUM(CASE WHEN a.verdict = '오탐' THEN 1 ELSE 0 END) / COUNT(*)", 'pct', ['오탐 ?(률|율|비율|비중)'], '사람이 끝낸 알림 가운데 문제가 아닌 것으로 닫은 비율입니다.', { where: "a.status = '종결' AND a.verdict <> '조건해소'", ratio: true, parts: [['오탐 건수', "SUM(CASE WHEN a.verdict = '오탐' THEN 1 ELSE 0 END)", 'int'], ['끝낸 알림', 'COUNT(*)', 'int']], date: { sql: 'a.closed_at', type: 'datetime', label: '알림을 끝낸 날' } }],
  ['true_ratio', '정탐 비율', 'risk_alerts', "100.0 * SUM(CASE WHEN a.verdict = '정탐' THEN 1 ELSE 0 END) / COUNT(*)", 'pct', ['정탐 ?(률|율|비율|비중)'], '사람이 끝낸 알림 가운데 실제 문제로 확인해 닫은 비율입니다.', { where: "a.status = '종결' AND a.verdict <> '조건해소'", ratio: true, parts: [['정탐 건수', "SUM(CASE WHEN a.verdict = '정탐' THEN 1 ELSE 0 END)", 'int'], ['끝낸 알림', 'COUNT(*)', 'int']], date: { sql: 'a.closed_at', type: 'datetime', label: '알림을 끝낸 날' } }],
  ['handle_days', '평균 처리 일수', 'risk_alerts', 'AVG(julianday(a.closed_at) - julianday(a.detected_at))', 'num', ['(평균 |알림 )?처리 ?(일수|기간|시간)', '(종결|처리)까지 (걸린|걸리는) ?(날|일수|기간|시간)?'], '알림이 생긴 때부터 끝낼 때까지 걸린 날수의 평균입니다.', { where: "a.status = '종결' AND a.verdict <> '조건해소'", ratio: true, unit: '일', parts: [['끝낸 알림', 'COUNT(*)', 'int']], date: { sql: 'a.closed_at', type: 'datetime', label: '알림을 끝낸 날' } }],
  // 비율형 지표가 달마다 계산해 둔 값을 그대로 쓴다
  ...([
    ['O2C-06', 'pct', ['(특수 ?관계(자|인|사)|관계 ?회사) ?매출 ?(비중|비율)'], '최근 3개월 매출 가운데 특수관계자 고객이 차지하는 비율입니다.'],
    ['O2C-07', 'days', ['(매출 ?채권 ?|채권 ?)?회수 ?(일수|기간)', '(매출 ?)?채권 ?회전 ?(일수|기간|일|율|률)?'], '받지 못한 매출채권을 최근 3개월 매출로 나눠 며칠 치인지 센 값입니다.'],
    ['INV-04', 'days', ['재고 ?회전 ?(일수|기간|율|률)?'], '월말 재고를 최근 3개월 매출원가로 나눠 며칠 치인지 센 값입니다.'],
    ['TRY-04', 'num', ['현금 ?보유 ?개월( ?수)?', '(몇 달|몇 개월) (버틸|견딜) ?(수 있는)? ?현금'], '현금성 자산을 최근 3개월 평균 월 비용으로 나눠 몇 달 치인지 센 값입니다.'],
    ['HRM-04', 'pct', ['(월 )?(퇴직|퇴사|이직) ?(률|율)'], '그달 퇴사한 사람을 월초 재직 인원으로 나눈 비율입니다.'],
    ['EHS-03', 'pct', ['(연 )?재해 ?(률|율)'], '최근 12개월 휴업재해와 중대재해 건수를 재직 인원으로 나눈 비율입니다.'],
    ['SUB-04', 'num', ['영업 ?이익 ?(률|율) ?(급변|변동)( ?폭)?'], '그달 영업이익률과 앞선 6개월 평균의 차이(%포인트)입니다.'],
  ] as [string, ValueFormat, string[], string][]).map(([id, format, words, desc]): MeasureIn => [`kri_${id}`, KRI_LABEL[id], 'kri_values', 'AVG(kv.value)', format, words, `${desc} 리스크 Pool에 이 지표가 있는 법인만 나옵니다.`, { where: `kv.indicator_id = '${id}'`, ratio: true, latest: true, perEntity: true }]),
];
export const MEASURES: Record<string, Measure> = Object.fromEntries(M.map(([key, label, base, sql, format, words, desc, more]) => [key, { key, label, base, sql, format, words, desc, ...more }]));

export interface Dim { label: string; words: string[]; /** 이 기준으로 묶은 하나를 세는 말 */ unit?: string; desc: string; time?: true; /** 법인마다 따로 있는 것이라 여러 법인을 볼 때 법인 이름을 함께 보인다 */ local?: true }
export const DIMS: Record<DimKey, Dim> = {
  entity: { label: '법인', words: ['법인', '계열사', '자회사', '회사', '사업체'], unit: '곳', desc: '지주사와 국내 계열사, 해외법인' },
  country: { label: '국가', words: ['국가', '나라'], desc: '법인이 있는 나라' },
  vendor_country: { label: '거래처 국가', words: ['(거래처|협력사|공급사|업체)(의|가 ?있는)? ?(국가|나라|국적)'], desc: '거래처가 있는 나라' },
  customer_country: { label: '고객 국가', words: ['(고객사?|매출처)(의|가 ?있는)? ?(국가|나라|국적)', '수출 ?(국가?|나라)'], desc: '고객이 있는 나라' },
  bank: { label: '은행', words: ['거래 ?은행', '은행'], unit: '곳', desc: '돈이 드나든 은행' },
  role: { label: '권한', words: ['권한 ?이름', '역할'], unit: '개', desc: '계정에 준 업무 권한' },
  etype: { label: '법인 구분', words: ['법인 ?구분', `국내 ?(와 ?)?해외(?! ?(${VENDORS}|${CUSTOMERS}))`], desc: '본사, 국내 계열사, 해외법인' },
  year: { label: '연도', words: ['연도', '연', '년도', '해'], desc: '달력 연도', time: true },
  quarter: { label: '분기', words: ['분기'], desc: '석 달씩 묶은 기간', time: true },
  month: { label: '월', words: ['월', '달'], desc: '달력 월', time: true },
  week: { label: '주', words: ['주', '주차', '주간'], desc: '월요일에 시작하는 한 주', time: true },
  day: { label: '날짜', words: ['일', '날짜', '일자'], desc: '하루', time: true },
  weekday: { label: '요일', words: ['요일'], desc: '월요일부터 일요일까지' },
  hour: { label: '시간대', words: ['시간대', '시간', '시각'], desc: '0시부터 23시까지. 법인이 있는 곳의 시각' },
  vendor: { label: '거래처', words: ['거래처', '협력사', '협력 ?업체', '공급 ?업체', '공급사', '벤더', '매입처', '납품 ?업체', '업체', 'vendor'], unit: '곳', desc: '물건이나 용역을 사 오는 곳', local: true },
  vendor_type: { label: '거래처 유형', words: ['거래처 ?(유형|종류|구분)', '업체 ?유형'], desc: '원자재, 부품, 용역 같은 거래처의 종류' },
  customer: { label: '고객', words: ['고객사', '고객', '매출처', '바이어', '구매자', 'customer'], unit: '곳', desc: '물건이나 용역을 파는 곳', local: true },
  grade: { label: '신용 등급', words: ['신용 ?등급', '고객 ?등급'], desc: '고객의 신용 등급(A가 가장 좋음)' },
  item: { label: '품목', words: ['품목', '제품', '상품', '자재', '물건', 'item'], unit: '개', desc: '원자재, 부품, 제품, 상품', local: true },
  item_group: { label: '품목군', words: ['품목 ?(군|그룹|분류)', '제품 ?(군|그룹|분류)'], desc: '원자재, 부품, 제품 같은 품목의 묶음' },
  account: { label: '계정', words: ['(?:차변 ?)?계정 ?과목', '차변 ?계정', '계정', '아이디', '비용 ?항목'], unit: '개', desc: '전표에서는 차변 계정과목, 접속 기록에서는 시스템 계정' },
  dept: { label: '부서', words: ['부서', '팀', '조직'], unit: '곳', desc: '법인별 부서', local: true },
  emp: { label: '직원', words: ['직원', '임직원', '사원', '사람', '인물', '사용자', '작성자', '요청자', '영업 ?담당자', '영업 ?사원', '점검자'], unit: '명', desc: '그 거래를 하거나 등록한 임직원', local: true },
  position: { label: '직급', words: ['직급', '직위'], desc: '사원부터 임원까지' },
  approver: { label: '승인자', words: ['승인자', '결재자', '승인한 사람'], unit: '명', desc: '그 거래를 승인한 사람', local: true },
  merchant: { label: '가맹점', words: ['가맹점', '가게', '상호', '사용처', '음식점 이름'], unit: '곳', desc: '카드를 쓴 가게' },
  category: { label: '업종', words: ['업종', '가맹점 ?(업종|유형|종류)'], unit: '개', desc: '카드를 쓴 가게의 업종' },
  purpose: { label: '사용 목적', words: ['사용 ?목적', '용도', '목적', '비용 ?(종류|유형|항목)', '경비 ?(종류|유형)'], desc: '카드 정산 때 적은 비용 항목' },
  city: { label: '도시', words: ['도시', '지역', '출장지'], unit: '곳', desc: '카드를 쓰거나 출장 간 도시' },
  method: { label: '지급 방법', words: ['지급 ?(방법|수단)', '결제 ?(수단|방법)'], desc: '계좌이체, 어음, 현금, 카드' },
  contract_method: { label: '계약 방식', words: ['계약 ?(방식|방법)', '입찰 ?방식', '구매 ?방식'], desc: '경쟁입찰, 수의계약, 단가계약' },
  contract_type: { label: '계약 유형', words: ['계약 ?(유형|종류)'], desc: '단가계약, 용역, 공사도급 같은 계약의 종류' },
  status: { label: '상태', words: ['처리 ?상태', '진행 ?상태', '상태', '검수 ?결과', '정산 ?상태', '수금 ?상태'], desc: '그 자료의 진행 상태' },
  severity: { label: '심각도', words: ['심각도', '사고 ?등급', '위험 ?등급', '알림 ?등급'], desc: '알림은 위험, 경고, 주의, 참고. 사고는 아차사고부터 중대재해까지' },
  process: { label: '업무', words: ['업무 ?프로세스', '프로세스', '업무 ?영역', '업무', '분야'], unit: '개', desc: '구매와 지급, 매출과 채권 같은 업무 구분' },
  indicator: { label: '지표', words: ['리스크 ?지표', '탐지 ?(유형|지표|규칙)', '지표', '알림 ?(유형|종류)', '탐지기'], unit: '개', desc: '알림을 만든 지표나 AI 탐지기' },
  assignee: { label: '담당자', words: ['담당자', '처리 ?담당자', '맡은 사람'], unit: '명', desc: '알림을 맡은 사람' },
  source: { label: '구분', words: ['탐지 ?방법', '입력 ?방식', '전표 ?(유형|종류|구분)'], desc: '알림은 탐지 방법, 전표는 입력 방식' },
  verdict: { label: '종결 사유', words: ['종결 ?(사유|결과)', '처리 ?결과', '판정'], desc: '정탐, 오탐, 예외승인, 조건해소' },
  warehouse: { label: '창고', words: ['창고', '저장소', '보관 ?장소'], unit: '곳', desc: '재고를 두는 곳', local: true },
  reason: { label: '사유', words: ['(반품|조정|폐기) ?사유', '사유', '이유', '자산 ?구분', '바꾼 항목', '행동'], desc: '반품이나 재고 조정의 까닭' },
  line: { label: '라인', words: ['생산 ?라인', '라인'], unit: '개', desc: '생산 라인', local: true },
  system: { label: '시스템', words: ['시스템'], unit: '개', desc: 'ERP, 그룹웨어 같은 업무 시스템' },
  privilege: { label: '권한 구분', words: ['권한 ?(구분|종류)', '권한'], desc: '일반 계정과 특권 계정' },
  site: { label: '사업장', words: ['사업장', '공장', '작업장'], unit: '곳', desc: '사고나 점검이 있었던 곳', local: true },
  cause: { label: '원인', words: ['(사고|클레임)? ?원인', '(사고|재해) ?유형'], unit: '개', desc: '사고나 클레임의 원인' },
  project: { label: '공사', words: ['공사 ?현장', '공사', '프로젝트', '현장'], unit: '곳', desc: '건설 공사와 프로젝트', local: true },
  currency: { label: '통화', words: ['통화', '외화 ?종류'], unit: '개', desc: '거래 통화' },
  counterparty: { label: '상대 법인', words: ['상대 ?(법인|회사)'], unit: '곳', desc: '내부거래의 상대 법인' },
  direction: { label: '방향', words: ['입출금 ?구분', '채권 ?채무 ?구분'], desc: '입금과 출금, 채권과 채무' },
  leave_type: { label: '휴가 종류', words: ['휴가 ?(종류|유형)'], desc: '연차, 병가, 경조, 휴직' },
};

/** 조건 하나. on은 표마다 다른 식이고, 없는 표에는 걸 수 없다. {n}에는 질문에 나온 날수가 들어간다 */
export interface Cond {
  key: string;
  words: string[];
  /** 문장에 넣을 말. '~인'처럼 뒤에 이름이 온다 */
  label: string;
  on: Record<string, { sql: string; joins?: string[] }>;
  /** 날수를 말하지 않았을 때 */
  n?: number;
  /** 다른 말이 없을 때 이 조건이 가리키는 표 */
  implies?: string;
  /** 이 조건이 꾸미는 대상('신규 거래처 중 … 곳') */
  dim?: DimKey;
  /** 지금 상태를 보는 조건. 기간을 말하지 않으면 날짜로 자르지 않는다 */
  now?: true;
  /** 번호로 이은 앞 문서의 값. 목록에 그 값과 차이를 함께 보이고, 무엇을 견주었는지 note로 알린다. pair는 견주는 두 측정값이다 */
  rival?: { label: string; sql: string; gap: string; note: string; pair: [string, string] };
}
const night = (col: string, from: number, to: number): { sql: string } => ({ sql: `(${known(col)} AND (substr(${col}, 12, 2) >= '${from}' OR substr(${col}, 12, 2) < '0${to}'))` });
const weekend = (col: string): { sql: string } => ({ sql: `strftime('%w', ${col}) IN ('0', '6')` });
const holiday = (col: string, only = false): { sql: string; joins: string[] } => {
  const h = `EXISTS (SELECT 1 FROM holidays hd WHERE hd.country = e.country AND hd.holiday_date = substr(${col}, 1, 10))`;
  return { sql: only ? h : `(strftime('%w', ${col}) IN ('0', '6') OR ${h})`, joins: ['e'] };
};
const TIMED: [string, string][] = [['card_transactions', 't.used_at'], ['payments', 'p.paid_at'], ['bank_transactions', 'k.txn_at'], ['journal_entries', 'j.entry_at'], ['access_logs', 'al.accessed_at'], ['safety_incidents', 'si.occurred_at']];
const timed = (f: (table: string, col: string) => { sql: string; joins?: string[] }): Cond['on'] => Object.fromEntries(TIMED.map(([t, col]) => [t, f(t, col)]));
const V_TABLES: [string, string][] = [['ap_invoices', 'i'], ['payments', 'p'], ['purchase_orders', 'o'], ['goods_receipts', 'g'], ['contracts', 'ct'], ['vendor_changes', 'h']];
const onVendor = (sql: string): Cond['on'] => ({ ...Object.fromEntries(V_TABLES.map(([t]) => [t, { sql, joins: ['v'] }])), vendors: { sql } });
const onCustomer = (sql: string): Cond['on'] => ({ ...Object.fromEntries(['ar_invoices', 'sales_orders', 'sales_returns', 'quality_claims'].map((t) => [t, { sql, joins: ['c'] }])), customers: { sql } });
/** '해외 거래처', '국내 고객'. 그 거래를 한 법인의 나라 밖인지로 가린다. 나라가 적히지 않은 곳은 국내로 본다 */
const located = (who: 'vendor' | 'customer', words: string, a: string): Cond[] => ([['abroad', '해외', '국내', `${a}.country <> '' AND ${a}.country <> e.country`], ['domestic', '국내', '해외', `(coalesce(${a}.country, '') = '' OR ${a}.country = e.country)`]] as const).map(([key, here, there, sql]) => ({
  key: `${who}_${key}`, dim: who, words: [`${here}(?= ?((와|과|하고|및) ?)?(${there} ?)?(${words}))`], label: `${here} ${who === 'vendor' ? '거래처' : '고객'}의`, implies: `${who}s`,
  on: Object.fromEntries(Object.entries(who === 'vendor' ? onVendor(sql) : onCustomer(sql)).map(([t, c]) => [t, { sql, joins: [...(c?.joins ?? []), 'e'] }])),
}));
/** 끝나지 않은 알림이 붙은 거래나 대상. 알림은 표와 번호로 그 건을 가리킨다(detect/refs.ts). 달마다 모은 값은 건으로 가리키지 않아 뺀다 */
const FLAGGED: Cond['on'] = { ...Object.fromEntries(Object.values(BASES).filter((b) => TABLE[b.table] && TABLE[b.table].group !== 'RESULT' && !/^(?:monthly_financials|project_monthly|inventory_balances|fx_exposures)$/.test(b.table)).map((b) => {
  const id = refKey(b.table).map((k) => `${b.a}.${k}`).join(" || '|' || ");
  const [mine, theirs] = b.table === 'journal_entries' ? [voucherSql(id), voucherSql('ra.ref_id')] : [id, 'ra.ref_id'];
  return [b.table, { sql: `${b.a}.entity_code || '|' || ${mine} IN (SELECT ra.entity_code || '|' || ${theirs} FROM risk_alerts ra WHERE ra.ref_type = '${b.table}' AND ra.status <> '종결')` }];
})), risk_alerts: { sql: "a.status <> '종결'" } };
const onEmp = (sql: string): Cond['on'] => ({ ...Object.fromEntries(['card_transactions', 'payroll', 'user_accounts', 'access_logs', 'leaves', 'business_trips', 'payments', 'journal_entries', 'purchase_orders'].map((t) => [t, { sql, joins: ['u'] }])), employees: { sql } });

const LATE = '(기한|기일|만기|납기일?|지급일|회수일|예정일|날짜)(이|가|을|를)? ?(지난|넘은|넘긴|지나|경과한|초과한|지났는데[^,]{0,12}(않은|못 한|안 한))';
const ON_LEAVE = (a: string, type: string): string => `EXISTS (SELECT 1 FROM leaves lv WHERE lv.entity_code = ${a}.entity_code AND lv.emp_id = ${a}.emp_id AND ${type}{today} BETWEEN lv.start_date AND lv.end_date)`;
const LATE_PO = 'o.delivery_due < {today} AND NOT EXISTS (SELECT 1 FROM goods_receipts gr WHERE gr.entity_code = o.entity_code AND gr.po_no = o.po_no)';
/** 그 기간에 거래가 있는지 볼 곳. 거래처는 발주와 송장과 지급, 고객은 수주와 매출이다 */
const DEALT = { vendor_id: { purchase_orders: 'q.po_date', ap_invoices: 'q.posting_date', payments: 'date(q.paid_at)' }, customer_id: { sales_orders: 'q.so_date', ar_invoices: 'q.revenue_date' } };
const dealt = (a: string, id: keyof typeof DEALT): string[] => Object.entries(DEALT[id]).map(([table, day]) => `EXISTS (SELECT 1 FROM ${table} q WHERE q.entity_code = ${a}.entity_code AND q.${id} = ${a}.${id} AND {span:${day}})`);
/** 앞 문서와 한 건씩 견주는 조건: '송장 금액이 발주 금액보다 큰 건', '발주보다 금액이 큰 송장'. 거래처나 법인을 견주는 말은 모은 값을 견주므로 여기서 읽지 않는다 */
function linked(key: string, base: string, pair: [string, string], [mine, verb, own]: string[], [theirs, name, other, join]: string[], note: string): Cond[] {
  const say = (w: string): string => `(${w})( (금액|대금|가격|액|값))?(이|가|은|는)?`;
  const [a, b] = [say(mine), say(theirs)];
  const [more, less] = ['(더 )?(큰|많은|높은|비싼)', '(더 )?(작은|적은|낮은|싼)'];
  const one = `(?=( [가-힣]+별)* (건|것|거(?!래)|경우|${mine})(?!별))`;
  const its = `(?=( [가-힣]+별)* (${mine})(?!별))`;
  const than = (w: string, x: string): string[] => [`${a} ${b}보다 ${w}${one}`, `${b}보다 ${a} ${w}${one}`, `${b}보다 (금액이 )?${w}${its}`, `${b} ${a}보다 ${x}${one}`, `${a}보다 ${b} ${x}${one}`];
  const make = (how: string, words: string[], op: string, label: string): Cond => ({ key: `${how}_${key}`, words, label, implies: base, on: { [base]: { sql: `${own} ${op} ${other}`, joins: [join] } }, rival: { label: `${name} 금액`, sql: other, gap: `${own} - ${other}`, note, pair } });
  const and = '(과|와|이랑|랑|하고)';
  const differ = '(서로 )?(다른|안 맞는|맞지 않는|일치하지 않는)';
  return [
    make('over', [...than(more, less), `${b}보다 (더 )?(많이|크게|비싸게) (${verb})${one}`], '>', `${name}보다 금액이 큰`),
    make('under', [...than(less, more), `${b}보다 (더 )?(적게|작게|싸게) (${verb})${one}`], '<', `${name}보다 금액이 작은`),
    make('off', [...[[a, b], [b, a]].flatMap(([x, y]) => [`${x} ${y}${and} ${differ}${one}`, `${x}${and} ${y} ${differ}${one}`]), `${b}${and} (금액이 )?${differ}${its}`], '<>', `${josa(name, '과', '와')} 금액이 다른`),
  ];
}
export const CONDS: Cond[] = [
  ...linked('po', 'ap_invoices', ['purchase', 'order_amount'], ['(매입 )?송장|매입|세금 ?계산서', '(청구|매입)(한|된)|산', 'i.amount_krw'], ['발주(서)?', '발주', 'po.amount_krw', 'po'], '발주번호로 이어진 송장만 한 건씩 발주 금액과 견주었습니다. 송장 금액에는 부가세가 들어 있어 부가세만큼 큰 건도 나옵니다.'),
  ...linked('inv', 'payments', ['payment', 'purchase'], ['지급|송금', '(지급|송금)(한|된)|보낸', 'p.amount_krw'], ['(매입 )?송장|매입|세금 ?계산서', '송장', 'i.amount_krw', 'i'], '송장 전표번호로 이어진 지급만 한 건씩 송장 금액과 견주었습니다.'),
  ...linked('so', 'ar_invoices', ['sales', 'so_amount'], ['매출', '매출로 잡은|청구(한|된)|판', 'r.amount_krw'], ['수주(서)?|주문(서)?', '수주', 'so.amount_krw', 'so'], '수주번호로 이어진 매출만 한 건씩 수주 금액과 견주었습니다.'),
  { key: 'night', words: ['심야( ?시간)?(에|의)?', '한밤중에?', '늦은 (밤|시간)에?', '밤 ?늦게', '야간에?', '밤에'], label: '심야에', on: timed((t, col) => (t === 'card_transactions' ? night(col, 23, 5) : night(col, 22, 6))) },
  // 시각을 말한 물음. {h}에는 질문에 나온 시각 범위가 들어간다
  { key: 'clock', words: [], label: '{h}에', on: timed((_, col) => ({ sql: `{h:${col}}` })) },
  { key: 'workday', words: ['평일(에|의)?', '주중(에|의)?'], label: '평일에', on: timed((_, col) => ({ sql: `strftime('%w', ${col}) BETWEEN '1' AND '5'` })) },
  { key: 'dawn', words: ['새벽( ?시간)?(에|의)?'], label: '새벽에', on: timed((_, col) => ({ sql: `(${known(col)} AND substr(${col}, 12, 2) < '06')` })) },
  { key: 'weekend', words: ['주말(에|의)?', '토요일이나 일요일에?', '토 ?일요일에?'], label: '주말에', on: timed((_, col) => weekend(col)) },
  { key: 'holiday', words: ['휴일(에|의)?', '쉬는 날에?', '주말이나 (공)?휴일에?', '주말과 (공)?휴일에?'], label: '주말이나 공휴일에', on: timed((_, col) => holiday(col)) },
  { key: 'public_holiday', words: ['공휴일에?', '명절에?'], label: '공휴일에', on: timed((_, col) => holiday(col, true)) },
  { key: 'abroad', words: ['해외 ?에서', '외국 ?에서', '해외 ?(사용|결제|이용|카드)', '국외에서', '해외(?= ?출장)'], label: '법인이 있는 나라 밖에서', implies: 'card_transactions', on: { card_transactions: { sql: "t.country <> '' AND t.country <> e.country", joins: ['e'] }, business_trips: { sql: "bt.country <> '' AND bt.country <> e.country", joins: ['e'] } } },
  { key: 'domestic', words: ['국내 ?에서', '국내 ?(사용|결제|이용|카드)', '국내(?= ?출장)'], label: '법인이 있는 나라 안에서', implies: 'card_transactions', on: { card_transactions: { sql: "(t.country = '' OR t.country = e.country)", joins: ['e'] }, business_trips: { sql: "(bt.country = '' OR bt.country = e.country)", joins: ['e'] } } },
  { key: 'no_receipt', words: ['영수증(이|을)? ?(없는|없이|안 붙인|붙이지 않은|첨부하지 않은|안 낸|누락된?|빠진|미첨부)', '무영수증', '증빙(이|을)? ?(없는|없이|누락된?|빠진|미첨부)'], label: '영수증을 붙이지 않은', implies: 'card_transactions', on: { card_transactions: { sql: 'coalesce(t.receipt_attached, 0) = 0' } } },
  { key: 'unsettled', words: ['미정산', '정산(을|이)? ?(안 (한|된)|하지 않은|되지 않은|못 한)'], label: '아직 정산하지 않은', implies: 'card_transactions', on: { card_transactions: { sql: "t.settlement_status IS NOT '정산완료'" } } },
  { key: 'unsettled_n', words: [], label: '쓰고 {n}일 넘게 정산하지 않은', implies: 'card_transactions', on: { card_transactions: { sql: "t.settlement_status IS NOT '정산완료' AND date(t.used_at) < date({today}, '-{n} days')" } } },
  { key: 'foreign', words: ['외화(로|의)?(?! ?(순 ?)?노출)', '외국 ?돈(으로)?'], label: '원화가 아닌 통화로 한', on: { ap_invoices: { sql: "i.currency <> 'KRW'" }, payments: { sql: "p.currency <> 'KRW'" }, sales_orders: { sql: "s.currency <> 'KRW'" }, ar_invoices: { sql: "r.currency <> 'KRW'" } } },
  { key: 'no_receiving', words: ['(아직 ?)?입고(가|이|를|도)? ?((안|못) ?(된|한)|(되지|하지) ?(않은|못 ?한)|(기록 ?)?(이 ?)?없는)'], label: '입고 기록이 없는', implies: 'purchase_orders', on: { purchase_orders: { sql: 'NOT EXISTS (SELECT 1 FROM goods_receipts gr WHERE gr.entity_code = o.entity_code AND gr.po_no = o.po_no)' } } },
  { key: 'dup_invoice', words: ['송장 ?번호(가|이|를)? ?(똑같은|같은|동일한|중복(된|되는)?|겹치는|겹친)( ?(거|것|송장|건))?( ?(두|여러|2) ?번( ?이상)?( ?(들어온|입력된|등록된|올라온|처리된))?)?', '중복(된)? ?송장'], label: '같은 거래처에서 같은 번호로 두 번 넘게 들어온', implies: 'ap_invoices', on: { ap_invoices: { sql: "i.vendor_invoice_no <> '' AND EXISTS (SELECT 1 FROM ap_invoices i2 WHERE i2.entity_code = i.entity_code AND i2.vendor_id = i.vendor_id AND i2.vendor_invoice_no = i.vendor_invoice_no AND i2.invoice_id <> i.invoice_id)" } } },
  { key: 'no_contract', words: ['계약 ?번호(가|이|도|는)? ?(없는|비어 ?있는|빈|빠진|누락된?)', '계약 ?번호 ?누락'], label: '계약번호가 없는', implies: 'purchase_orders', on: { purchase_orders: { sql: "coalesce(o.contract_no, '') = ''" } } },
  { key: 'paid_late', n: 0, words: ['(지급 ?|납부 ?)?(기일|기한|만기)(보다|을|이)? ?(늦게|넘겨서?|넘기고|지나서?|지난 ?뒤에?|뒤늦게)( ?(지급|송금|지불|처리)(한|된)?)?', '(늦게|뒤늦게) ?(지급|송금|지불)(한|된)?'], label: '지급 기일보다 {n}일 넘게 늦게 지급한', implies: 'payments', on: { payments: { sql: "EXISTS (SELECT 1 FROM ap_invoices pi WHERE pi.entity_code = p.entity_code AND pi.invoice_id = p.invoice_id AND julianday(date(p.paid_at)) - julianday(pi.due_date) > {n})" } } },
  { key: 'paid_early', n: 0, words: ['((지급 ?|납부 ?)?(기일|기한|만기)( ?되기)? ?(보다|이)? ?(전에?|이전에?|앞서|먼저|일찍)( ?미리)?)( ?(지급|송금|지불)(한|된)?)?'], label: '지급 기일보다 {n}일 넘게 앞서 지급한', implies: 'payments', on: { payments: { sql: "EXISTS (SELECT 1 FROM ap_invoices pi WHERE pi.entity_code = p.entity_code AND pi.invoice_id = p.invoice_id AND julianday(pi.due_date) - julianday(date(p.paid_at)) > {n})" } } },
  { key: 'collected_late', n: 0, words: ['(회수 ?|수금 ?)?(기일|기한|만기)(보다|을|이)? ?(늦게|넘겨서?|넘기고|지나서?|지난 ?뒤에?|뒤늦게) ?(수금|회수|입금)(한|된)?', '(늦게|뒤늦게) ?(수금|회수|입금)(한|된)'], label: '회수 기일보다 {n}일 넘게 늦게 받은', implies: 'ar_invoices', on: { ar_invoices: { sql: 'julianday(r.collected_date) - julianday(r.due_date) > {n}' } } },
  { key: 'no_invoice', words: ['(송장|세금 ?계산서|계산서|청구서|인보이스)(이|가|도|을|를)? ?(없이|없는|없던|안 ?받고|누락된?)( ?(나간|지급한|지급된|보낸|처리한))?(?! ?송장)'], label: '송장이 연결되지 않은', implies: 'payments', on: { payments: { sql: "coalesce(p.invoice_id, '') = ''" } } },
  { key: 'no_approval', words: ['승인(이|을|자가|자)? ?(없는|없이|안 (받은|된)|받지 않은|누락된?)', '미승인', '결재(가|를)? ?(없는|없이|안 받은)'], label: '승인자가 없는', on: { purchase_orders: { sql: "coalesce(o.approver_id, '') = ''" }, ap_invoices: { sql: "coalesce(i.approved_by, '') = ''" }, payments: { sql: "coalesce(p.approved_by, '') = ''" }, journal_entries: { sql: "coalesce(j.approved_by, '') = ''" }, sales_orders: { sql: "coalesce(s.approver_id, '') = ''" }, bank_transactions: { sql: "coalesce(k.approved_by, '') = ''" }, inventory_adjustments: { sql: "coalesce(y.approved_by, '') = ''" } } },
  { key: 'overdue', now: true, words: [`(지급 ?|회수 ?|점검 ?|처리 ?|수금 ?)?${LATE}`, '연체(된|한|중인|돼|되어)?( ?있는)?', '기한 ?초과', '밀린', '지연된', '늦은', '기한(이|을)? ?(지났는데|넘겼는데)'], label: '기한이 지난', on: {
    purchase_orders: { sql: LATE_PO },
    ap_invoices: { sql: "i.status IS NOT '지급완료' AND i.due_date < {today}" }, ar_invoices: { sql: `${OWED} AND r.due_date < {today}` }, safety_inspections: { sql: 'sp.done_date IS NULL AND sp.planned_date < {today}' },
    risk_alerts: { sql: "a.status <> '종결' AND a.due_date < {today}" }, contracts: { sql: "ct.status = '유효' AND ct.end_date < {today}" } } },
  { key: 'overdue_n', now: true, words: [], label: '기한이 {n}일 넘게 지난', on: {
    purchase_orders: { sql: LATE_PO.replace('{today}', "date({today}, '-{n} days')") },
    ap_invoices: { sql: "i.status IS NOT '지급완료' AND i.due_date < date({today}, '-{n} days')" }, ar_invoices: { sql: `${OWED} AND r.due_date < date({today}, '-{n} days')` }, safety_inspections: { sql: "sp.done_date IS NULL AND sp.planned_date < date({today}, '-{n} days')" },
    risk_alerts: { sql: "a.status <> '종결' AND a.due_date < date({today}, '-{n} days')" } } },
  { key: 'new_vendor', n: 180, dim: 'vendor', words: ['(신규|새로운|새|최근 등록한|새로 등록한|신생)( 등록)? ?(거래처|협력사|업체|벤더|공급 ?업체)(의|에서|로)?'], label: '최근 {n}일 안에 등록한 거래처의', implies: 'vendors', on: onVendor("v.created_date >= date({today}, '-{n} days')") },
  { key: 'new_customer', n: 180, dim: 'customer', words: ['(신규|새로운|새|최근 등록한|새로 등록한) ?(고객사|고객|매출처)(의|에서|로)?'], label: '최근 {n}일 안에 등록한 고객의', implies: 'customers', on: onCustomer("c.created_date >= date({today}, '-{n} days')") },
  ...located('vendor', VENDORS, 'v'), ...located('customer', CUSTOMERS, 'c'),
  { key: 'closed_vendor', dim: 'vendor', words: ['휴 ?폐업( ?중인|한|된|상태인|상태의)?', '(문을|문) ?닫은', '영업하지 않는', '거래 ?중지나 휴폐업(한|된)?'], label: '휴업하거나 폐업한 거래처의', implies: 'vendors', on: onVendor("v.status IN ('휴업', '폐업')") },
  { key: 'related', words: ['특수 ?관계(자|인|사)?(와|의|인)?( ?거래)?', '관계 ?회사'], label: '특수관계자와의', on: { ...onVendor('v.related_party = 1'), ...onCustomer('c.related_party = 1') } },
  { key: 'subcontract', words: ['하도급( ?거래| ?업체| ?대금)?', '하청( ?업체)?'], label: '하도급 거래처의', on: onVendor('v.subcontract = 1') },
  { key: 'manual', words: ['수기( ?전표| ?입력)?', '손으로 (넣은|입력한|쓴)', '수동 ?전표'], label: '손으로 입력한', implies: 'journal_entries', on: { journal_entries: { sql: "j.source = '수기'" } } },
  // 가지급금은 회사마다 계정코드가 달라 계정과목명으로 찾는다
  { key: 'open_advance', now: true, words: ['(아직 ?)?(정리(가|를)? ?(하지|되지|안) ?(않은|된|한)|미정리) ?가지급금( ?(전표|건|잔액))?', '가지급금 ?잔액', '가지급금( ?전표)? ?중에?서? ?(아직 ?)?(정리(가|를)? ?(하지|되지|안) ?(않은|된|한)|미정리)( ?(것|건|거))?'], label: '아직 정리하지 않은 가지급금', implies: 'journal_entries', on: { journal_entries: { sql: "ad.account_name LIKE '%가지급금%' AND coalesce(j.cleared_date, '') = ''", joins: ['ad'] } } },
  { key: 'advance', words: ['가지급금( ?(전표|건))?'], label: '가지급금', implies: 'journal_entries', on: { journal_entries: { sql: "ad.account_name LIKE '%가지급금%'", joins: ['ad'] } } },
  { key: 'reversal', words: ['역분개( ?전표)?'], label: '역분개한', implies: 'journal_entries', on: { journal_entries: { sql: 'j.is_reversal = 1' } } },
  { key: 'resigned', words: ['(퇴직자|퇴사자|퇴직한 (직원|사람)|퇴사한 (직원|사람)|(그만 ?둔|나간|떠난) ?(직원|사람|인원|임직원|사원))(가|의|이)?'], label: '퇴직자의', implies: 'employees', dim: 'emp', on: onEmp("u.status = '퇴직'") },
  { key: 'hired', words: ['(신규 ?)?입사자(가|의|이)?', '(새로 ?|신규 ?)?(입사|채용)한 ?(직원|사람|사원)(들)?', '(입사|채용)한(?= |$)', '(신입|신규|새) ?(사원|직원)(들)?', '신입(들)?', '새로 ?(들어온|뽑은) ?(직원|사람|사원)(들)?'], label: '입사한', implies: 'employees', dim: 'emp', on: { employees: { sql: '' } } },
  { key: 'parental_now', now: true, words: ['육아 ?휴직 ?중(인)?', '육아 ?휴직자'], label: '육아휴직 중인', implies: 'employees', on: { employees: { sql: ON_LEAVE('u', "lv.leave_type = '육아휴직' AND "), joins: [] }, leaves: { sql: "l1.leave_type = '육아휴직' AND {today} BETWEEN l1.start_date AND l1.end_date" } } },
  { key: 'on_leave', now: true, words: ['(휴가|연차) ?(중(인)?|간|쓰고 ?있는)(?! ?(카드|사용|결제|법카))'], label: '휴가 중인', implies: 'employees', on: { employees: { sql: ON_LEAVE('u', "lv.leave_type <> '육아휴직' AND "), joins: [] }, leaves: { sql: "l1.leave_type <> '육아휴직' AND {today} BETWEEN l1.start_date AND l1.end_date" } } },
  { key: 'flagged', now: true, words: ['(확인|검토|점검|조치|처리)(이|가|을|를)? ?(필요한|필요로 하는|해야 ?(할|하는))', '(확인|검토|점검|조치|처리) ?할(?! ?수(?![가-힣]))', '(지표(의)? ?|규칙(의)? ?|탐지 ?)?기준(에|을) ?(걸린|걸리는|벗어난|어긋난|어긴|위반한)', '(지표|규칙)에 ?(걸린|걸리는)'], label: '확인할', on: FLAGGED },
  { key: 'open_alert', now: true, words: ['(지금 |현재 |아직 )?(열려 ?있는|열린|미해결(된|인)?|미처리(된|인)?|미종결(된|인)?|남아 ?있는|남은|처리(하지| ?안) ?(않은|된|한)|처리되지 않은|끝나지 않은|종결(되지|하지) 않은|해결(되지|하지) 않은)'], label: '아직 끝나지 않은', on: { risk_alerts: { sql: "a.status <> '종결'" }, safety_incidents: { sql: "si.status IS NOT '완료'" }, quality_claims: { sql: "coalesce(z.status, '') NOT IN ('보상완료', '기각')" } } },
  { key: 'working', now: true, words: ['처리 ?중(인)?', '진행 ?중(인)?', '확인하고 있는', '처리하고 있(는|어요?|나요?|지|습니까)'], label: '처리하고 있는', on: { risk_alerts: { sql: "a.status IN ('확인중', '소명요청', '소명완료', '조치중')" }, safety_incidents: { sql: "si.status IS NOT '완료'" }, quality_claims: { sql: "z.status IN ('접수', '조사중')" } } },
  { key: 'not_shipped', now: true, words: ['(아직 ?)?미출[하고](된|한|분)?', '(아직 ?)?출[하고](가|를|이)? ?((안|못) ?(된|한)|(하지|되지) ?(않은|못 ?한)|전인|대기( ?중인)?)'], label: '아직 출하하지 않은', implies: 'sales_orders', on: { sales_orders: { sql: "s.status = '접수'" } } },
  { key: 'closed_alert', words: ['(종결|처리|해결) ?(된|한|완료된|완료한)', '처리(를|가)? ?(끝낸|끝난|마친)', '끝난(?! ?계약)', '닫힌', '닫은'], label: '처리를 끝낸', on: { risk_alerts: { sql: "a.status = '종결'" }, safety_incidents: { sql: "si.status = '완료'" }, quality_claims: { sql: "z.status IN ('보상완료', '기각')" } } },
  { key: 'ai_found', words: ['ai ?(가|로)? ?(찾은|탐지한|탐지|발견한|잡은)', '인공지능이 (찾은|잡은)'], label: 'AI가 찾은', implies: 'risk_alerts', on: { risk_alerts: { sql: "a.source = 'AI'" } } },
  { key: 'rule_found', words: ['((rule|룰|규칙) ?지표|rule|룰|규칙|지표)(이|가|로|으로)? ?(찾은|탐지한|발견한|잡은)', 'rule ?지표'], label: 'Rule 지표가 찾은', implies: 'risk_alerts', on: { risk_alerts: { sql: "a.source = 'RULE'" } } },
  { key: 'no_po', words: ['발주(서|번호)?(가|이)? ?(있는|있던)'], label: '발주가 있는', on: { ap_invoices: { sql: "coalesce(i.po_no, '') <> ''" } } },
  { key: 'self_approved', words: ['(등록|작성|요청|신청|입력|기안|발의|변경|발주)(자|한 ?사람|한 ?직원)?(와|과|이|가|랑|하고)? ?승인(자|한 ?사람|한 ?직원)?(가|이|는)? ?(같은|동일한|똑같은|겹치는)', '(등록|작성|요청|신청|입력|기안|발의|변경)한 ?(사람|직원)이 ?(직접|스스로|그대로)? ?승인(한|된|까지 ?한)?', '(본인|자기|스스로|셀프)(이|가)? ?승인(한|된|하는)?'], label: '올린 사람이 직접 승인한', on: {
    purchase_orders: { sql: 'o.approver_id = o.requester_id' }, ap_invoices: { sql: 'i.approved_by = i.created_by' }, payments: { sql: 'p.approved_by = p.created_by' }, journal_entries: { sql: 'j.approved_by = j.created_by' }, bank_transactions: { sql: 'k.approved_by = k.initiated_by' },
    inventory_adjustments: { sql: 'y.approved_by = y.created_by' }, vendor_changes: { sql: 'h.approved_by = h.changed_by' }, sales_orders: { sql: 's.approver_id = s.salesperson_id' } } },
  { key: 'no_memo', words: ['(적요|메모|비고)(가|이|을|를|도)? ?(비어 ?있는|비어 ?있던|비운|없는|안 ?(적은|적힌|쓴|써진)|적지 ?않은|쓰지 ?않은|적히지 ?않은|빈|빠진|누락된)', '(적요|메모) ?누락'], label: '적요가 비어 있는', on: { journal_entries: { sql: "trim(coalesce(j.description, '')) = ''" }, payments: { sql: "trim(coalesce(p.memo, '')) = ''" }, card_transactions: { sql: "trim(coalesce(t.memo, '')) = ''" }, bank_transactions: { sql: "trim(coalesce(k.memo, '')) = ''" } } },
  { key: 'due_in', n: 30, now: true, words: ['(지급|납부|회수|수금|점검|처리)(할|해야 ?(할|하는))( ?예정인?)?', '(줘|내|갚아|받아|마쳐|끝내|답해)야 ?(할|하는)', '((지급|회수|처리|수금) ?)?(만기|기일|기한)(가|이|일이)? ?(돌아오는|돌아올|다가오는|다가온|도래하는|도래할|되는|임박한|가까운|얼마 ?안 ?남은)', '만기(인|가 ?된)', '(지급|회수|수금|점검) ?예정(인|된)?', '((지급|회수|처리|수금) ?)?(만기|기일|기한)(이|가|인)'], label: '{n}일 안에 기한이 돌아오는', on: {
    ap_invoices: { sql: "i.status IS NOT '지급완료' AND i.due_date BETWEEN {today} AND date({today}, '+{n} days')" }, ar_invoices: { sql: `${OWED} AND r.due_date BETWEEN {today} AND date({today}, '+{n} days')` },
    safety_inspections: { sql: "sp.done_date IS NULL AND sp.planned_date BETWEEN {today} AND date({today}, '+{n} days')" }, risk_alerts: { sql: "a.status <> '종결' AND a.due_date BETWEEN {today} AND date({today}, '+{n} days')" } } },
  // 기한이 드는 기간을 말했을 때(다음 주에 지급할 송장). 날짜는 기간으로 거르고 여기서는 아직 끝나지 않은 것만 남긴다
  { key: 'due_open', words: [], label: '기한이 돌아오는', on: { ap_invoices: { sql: "i.status IS NOT '지급완료'" }, ar_invoices: { sql: OWED }, safety_inspections: { sql: 'sp.done_date IS NULL' }, risk_alerts: { sql: "a.status <> '종결'" } } },
  { key: 'ends', words: [], label: '끝나는', on: { contracts: { sql: "ct.status IS NOT '해지'" } } },
  { key: 'ended', now: true, words: ['(이미 ?)?(끝난|종료된|만료된|만기 ?된|만료)(?= ?계약)'], label: '이미 끝난', implies: 'contracts', on: { contracts: { sql: "ct.status IS NOT '해지' AND ct.end_date < {today}" } } },
  // '올해 신규 거래처'처럼 등록한 기간을 말했을 때. 날짜는 기간으로 거르므로 따로 걸 조건이 없다
  // '올해 등록한 거래처의 매입액'처럼 언제 생긴 대상인지로 좁힌다. {span:열}에는 질문에 나온 때가 들어간다
  { key: 'vendor_made', dim: 'vendor', words: [], label: '{when} 등록한 거래처의', implies: 'vendors', on: { ...onVendor('{span:v.created_date}'), risk_alerts: { sql: 'EXISTS (SELECT 1 FROM vendors q WHERE q.entity_code = a.entity_code AND q.vendor_name = a.party AND {span:q.created_date})' } } },
  { key: 'customer_made', dim: 'customer', words: [], label: '{when} 등록한 고객의', implies: 'customers', on: { ...onCustomer('{span:c.created_date}'), risk_alerts: { sql: 'EXISTS (SELECT 1 FROM customers q WHERE q.entity_code = a.entity_code AND q.customer_name = a.party AND {span:q.created_date})' } } },
  { key: 'contract_made', words: [], label: '{when} 체결한 계약의', implies: 'contracts', on: { contracts: { sql: '{span:ct.signed_date}' }, purchase_orders: { sql: 'EXISTS (SELECT 1 FROM contracts q WHERE q.entity_code = o.entity_code AND q.contract_no = o.contract_no AND {span:q.signed_date})' } } },
  { key: 'emp_made', dim: 'emp', words: [], label: '{when} 입사한 직원의', implies: 'employees', on: onEmp('{span:u.hire_date}') },
  // '올해 거래가 없는 거래처', '휴면 고객'. 그 기간에 아무 거래도 없는 곳이다
  { key: 'vendor_idle', dim: 'vendor', words: [], label: '{when} 거래가 없는 거래처의', implies: 'vendors', on: { vendors: { sql: dealt('v', 'vendor_id').map((x) => `NOT ${x}`).join(' AND ') } } },
  { key: 'customer_idle', dim: 'customer', words: [], label: '{when} 거래가 없는 고객의', implies: 'customers', on: { customers: { sql: dealt('c', 'customer_id').map((x) => `NOT ${x}`).join(' AND ') } } },
  // '올해 거래한 거래처'. 그 기간에 한 건이라도 거래가 있는 곳이다
  { key: 'vendor_active', dim: 'vendor', words: [], label: '{when} 거래가 있는 거래처의', implies: 'vendors', on: { vendors: { sql: `(${dealt('v', 'vendor_id').join(' OR ')})` } } },
  { key: 'customer_active', dim: 'customer', words: [], label: '{when} 거래가 있는 고객의', implies: 'customers', on: { customers: { sql: `(${dealt('c', 'customer_id').join(' OR ')})` } } },
  { key: 'fresh', words: [], label: '새로 등록한', on: { vendors: { sql: '' }, customers: { sql: '' } } },
  { key: 'expiring', n: 90, now: true, words: ['(곧 )?만료(가|를)? ?(되는|될|임박한|예정인?|앞둔|다가온|다가오는)', '(곧 )?(끝나는|끝날|종료되는|종료될|종료 ?예정인?)( ?예정인?)?', '갱신해야 하는'], label: '{n}일 안에 끝나는', implies: 'contracts', on: { contracts: { sql: "ct.status = '유효' AND ct.end_date BETWEEN {today} AND date({today}, '+{n} days')" } } },
  { key: 'auto_renew', words: ['자동 ?(갱신|연장)(되는|된|인|하는)?'], label: '자동으로 갱신되는', implies: 'contracts', on: { contracts: { sql: 'ct.auto_renew = 1' } } },
  { key: 'active_account', now: true, words: ['활성( ?상태인| ?상태의)?', '쓸 수 있는', '사용 중인'], label: '지금 쓸 수 있는', on: { user_accounts: { sql: "ua.status = '활성'" } } },
  { key: 'unused_account', n: 90, now: true, words: ['((오래|오랫동안|장기간) ?)?(로그인|접속)(을|이|도)? ?(하지 ?않은|안 ?한|못 ?한|없는|없던)', '(오래|오랫동안|장기간) ?(로그인하지|쓰지|사용하지|접속하지) ?않은', '안 ?쓰는(?= ?계정)', '(장기 )?미사용', '휴면(?! ?(거래처|협력|업체|공급|고객|매출처|벤더))'], label: '{n}일 넘게 로그인하지 않은', implies: 'user_accounts', on: { user_accounts: { sql: "ua.status = '활성' AND coalesce(ua.last_login_date, ua.created_date) < date({today}, '-{n} days')" } } },
  { key: 'disposed', words: ['((고정 ?)?자산 ?)?(처분|매각)(한|된)?( ?자산)?', '팔아 ?버린( ?자산)?'], label: '처분한', implies: 'fixed_assets', on: { fixed_assets: { sql: "coalesce(fa.disposed_date, '') <> ''" } } },
  { key: 'cheap_sale', words: ['(장부 ?(가액|가격|금액|가)(보다|에 ?비해)? ?(더 ?)?)?(싸게|싼 ?(값|가격)에|낮게|낮은 ?(값|가격)에|아래로|밑으로) ?(판|팔린|넘긴|처분한|처분된|매각한|매각된) ?(고정 ?)?(자산|설비|차량|장비|기계)', '(고정 ?)?(자산|설비|차량|장비|기계)(을|를)? ?(장부 ?(가액|가격|금액|가)(보다|에 ?비해)? ?(더 ?)?)?(싸게|낮게|아래로|밑으로) ?(판|팔린|넘긴|처분한|처분된|매각한|매각된)( ?(것|건|거))?'], label: '장부가액보다 싸게 판', implies: 'fixed_assets', on: { fixed_assets: { sql: 'fa.disposal_price_krw < fa.book_value_krw' } } },
  // 산재는 사람이 다친 사고다. 아차사고까지 세면 수가 부풀려진다
  { key: 'injury', words: ['산재( ?사고)?', '산업 ?재해'], label: '사람이 다친', implies: 'safety_incidents', on: { safety_incidents: { sql: "si.severity <> '아차사고'" } } },
  { key: 'late_report', n: 1, words: ['(늦게|뒤늦게) ?(보고|신고)(한|된)', '(보고|신고)(가|를)? ?(늦은|늦게 ?한|지연된?)'], label: '일어난 날부터 {n}일 넘게 지나 보고한', implies: 'safety_incidents', on: { safety_incidents: { sql: 'julianday(si.reported_date) - julianday(date(si.occurred_at)) > {n}' } } },
  { key: 'has_defect', words: ['불합격(한|된)?'], label: '검수에서 떨어진', implies: 'goods_receipts', on: { goods_receipts: { sql: "g.result = '불합격'" } } },
];
export const COND: Record<string, Cond> = Object.fromEntries(CONDS.map((c) => [c.key, c]));

/** 정해진 값. 같은 말이 여러 표에 있으면 먼저 정해진 표에 맞는 것을 고른다 */
export interface ValueWord { words: string[]; dim: DimKey; value: string | number; /** 비교할 열이 묶는 열과 다를 때 */ on: Record<string, { sql: string; joins?: string[] }>; implies?: string; /** 자료에 없는 일상 말을 무엇으로 읽었는지. 답에 함께 적는다 */ as?: string }
const same = (sql: string, tables: string[], joins?: string[]): ValueWord['on'] => Object.fromEntries(tables.map((t) => [t, { sql, ...(joins ? { joins } : {}) }]));
const val = (dim: DimKey, on: ValueWord['on'], list: (string | [string, string[]])[], implies?: string): ValueWord[] => list.map((x) => (typeof x === 'string' ? { words: [x], dim, value: x, on, implies } : { words: x[1], dim, value: x[0], on, implies }));
const CARD = 'card_transactions';
const vendorValue: ValueWord['on'] = { ...same('v.category', V_TABLES.map(([t]) => t), ['v']), vendors: { sql: 'v.category' } };
const vendorStatus: ValueWord['on'] = { ...same('v.status', V_TABLES.map(([t]) => t), ['v']), vendors: { sql: 'v.status' }, customers: { sql: 'c.status' } };
const itemGroup: ValueWord['on'] = same('m.item_group', ['purchase_orders', 'sales_orders', 'inventory_balances', 'inventory_adjustments', 'production_orders', 'quality_claims', 'goods_receipts', 'ap_invoices', 'ar_invoices'], ['m']);
const position: ValueWord['on'] = { ...same('u.position', [CARD, 'payroll', 'user_accounts', 'access_logs', 'leaves', 'business_trips'], ['u']), employees: { sql: 'u.position' } };
/** 통화를 문장에서 부르는 말 */
export const MONEY_NAME: Record<string, string> = { USD: '달러', EUR: '유로', CNY: '위안', VND: '베트남 동', JPY: '엔', INR: '루피', IDR: '루피아', KRW: '원화' };
/** 거래 통화를 적은 자료와 그 별칭 */
export const CURRENCY: [string, string][] = [['ap_invoices', 'i'], ['payments', 'p'], ['sales_orders', 's'], ['ar_invoices', 'r'], ['fx_exposures', 'fx']];
export const VALUES: ValueWord[] = [
  ...val('category', { [CARD]: { sql: 't.merchant_category' } }, ['일반음식점', '유흥주점', '노래연습장', '골프장', '숙박', '주유', '마트', '편의점', '백화점', '상품권', '온라인쇼핑', '사무용품', '귀금속', '주차',
    ['카페', ['카페', '커피숍', '커피(값|비)?']], ['일반음식점', ['음식점', '식당', '식사']], ['유흥주점', ['유흥 ?(업소|업종|업)?', '룸살롱', '술집', '주점']], ['노래연습장', ['노래방']], ['골프장', ['골프비?', '골프장(비|값|이용료)?']], ['사우나와 마사지', ['사우나', '마사지', '안마']], ['택시와 대중교통', ['택시비?', '대중교통비?', '택시 ?대중교통']],
    ['항공', ['항공(권|료)?', '비행기']], ['숙박', ['호텔비?', '숙박(업|비)?']], ['주유', ['주유소', '주유비', '기름값']], ['병원과 약국', ['병원', '약국', '병원 ?약국']], ['온라인쇼핑', ['온라인 ?쇼핑', '인터넷 ?쇼핑']], ['택배와 물류', ['택배']], ['귀금속', ['귀금속', '금은방']]], CARD),
  ...val('category', { [CARD]: { sql: 't.merchant_category' } }, [['주차', ['주차비', '주차 ?요금']], ['통신', ['통신 ?업종']]], CARD),
  // 자료에는 없지만 흔히 쓰는 말. 무엇으로 읽었는지 답에 밝힌다. 회식처럼 자료에서 가려낼 수 없는 말은 넣지 않는다
  { words: ['식사(비|대|값)', '식대', '식비', '밥값'], dim: 'category', value: '일반음식점', on: { [CARD]: { sql: 't.merchant_category' } }, implies: CARD, as: '업종이 일반음식점인 카드 사용' },
  { words: ['술값', '유흥비'], dim: 'category', value: '유흥주점', on: { [CARD]: { sql: 't.merchant_category' } }, implies: CARD, as: '업종이 유흥주점인 카드 사용' },
  { words: ['출장비', '출장 ?(경비|비용)', '여비', '교통비'], dim: 'purpose', value: '여비교통비', on: { [CARD]: { sql: 't.purpose' } }, implies: CARD, as: '사용 목적을 여비교통비로 적은 카드 사용' },
  ...val('purpose', { [CARD]: { sql: 't.purpose' } }, ['회의비', '복리후생비', ['여비교통비', ['여비 ?교통비']], '소모품비', '통신비', '차량유지비', '교육훈련비', ['접대비', ['접대비', '접대']]], CARD),
  ...val('contract_method', { purchase_orders: { sql: 'o.contract_method' }, ap_invoices: { sql: 'po.contract_method', joins: ['po'] } }, [['수의계약', ['수의 ?계약(한|된|으로 (한|맺은|낸))?']], ['경쟁입찰', ['경쟁 ?입찰', '입찰']], '단가계약'], 'purchase_orders'),
  ...val('grade', { customers: { sql: 'c.credit_grade' }, ...same('c.credit_grade', ['ar_invoices', 'sales_orders', 'sales_returns', 'quality_claims'], ['c']) }, ['A', 'B', 'C', 'D', 'E'].map((x) => [x, [`((신용|고객|여신) ?)?등급(이|은)? ?${x.toLowerCase()}(인|급)?`, `((신용|고객) ?)?${x.toLowerCase()} ?등급(인|의)?`]] as [string, string[]]), 'customers'),
  // '원화'는 '원화로 보여 줘'처럼 보여 달라는 단위로도 쓰여 값으로 보지 않는다
  ...val('currency', Object.fromEntries(CURRENCY.map(([t, a]) => [t, { sql: `${a}.currency` }])), [['USD', ['usd(로)?', '(미국? ?)?달러(화)?(로)?', '미화(로)?']], ['EUR', ['eur(로)?', '유로(화)?(로)?']], ['CNY', ['cny(로)?', 'rmb', '위안(화)?(으로|로)?', '인민폐']],
    ['VND', ['vnd(로)?', '베트남 ?동(으로)?', '동화(로)?']], ['JPY', ['jpy(로)?', '엔화(로)?']], ['INR', ['inr(로)?', '루피(화)?(로)?']], ['IDR', ['idr(로)?', '루피아(로)?']], ['KRW', ['krw(로)?']]]),
  ...val('method', { payments: { sql: 'p.method' } }, [['현금', ['현금(으로)?']], ['계좌이체', ['계좌 ?이체(로)?']], '어음'], 'payments'),
  ...val('status', { ap_invoices: { sql: 'i.status' } }, [['보류', ['(지급 )?보류(된|한|중인)?']], ['지급완료', ['지급 ?완료(된|한)?']]], 'ap_invoices'),
  ...val('status', { ar_invoices: { sql: 'r.status' } }, [['부분수금', ['부분 ?수금(된|한)?', '일부만 ?(받은|수금된|수금한|회수된)']], ['완납', ['완납(된|한)?']]], 'ar_invoices'),
  ...val('source', { journal_entries: { sql: 'j.source' } }, [['자동', ['자동( ?전표)?']], ['반제', ['반제( ?전표)?']]], 'journal_entries'),
  { words: ['위험( ?등급| ?단계)?(인|의)?', '심각한'], dim: 'severity', value: 4, on: { risk_alerts: { sql: 'a.severity' } }, implies: 'risk_alerts' },
  { words: ['경고( ?등급| ?단계)?(인|의)?'], dim: 'severity', value: 3, on: { risk_alerts: { sql: 'a.severity' } }, implies: 'risk_alerts' },
  { words: ['주의( ?등급| ?단계)?(인|의)?'], dim: 'severity', value: 2, on: { risk_alerts: { sql: 'a.severity' } }, implies: 'risk_alerts' },
  { words: ['참고 ?(등급|단계)(인|의)?'], dim: 'severity', value: 1, on: { risk_alerts: { sql: 'a.severity' } }, implies: 'risk_alerts' },
  ...val('severity', { safety_incidents: { sql: 'si.severity' } }, ['아차사고', '경상', ['휴업재해', ['휴업 ?재해']], ['중대재해', ['중대 ?재해', '사망 ?사고']]], 'safety_incidents'),
  ...val('cause', { safety_incidents: { sql: 'si.cause' } }, ['추락', '끼임', '충돌', '화학물질', '전기', '넘어짐', '화재'], 'safety_incidents'),
  ...val('verdict', { risk_alerts: { sql: 'a.verdict' } }, [['오탐', ['오탐(으로 (닫은|끝난|종결한))?']], ['정탐', ['정탐(으로 (닫은|끝난|종결한))?']], ['예외승인', ['예외 ?승인(된|한)?']], ['조건해소', ['조건 ?해소(된)?']]], 'risk_alerts'),
  ...val('status', { risk_alerts: { sql: 'a.status' } }, [['신규', ['신규', '새로 생긴', '새로운', '새']], ['확인중', ['확인 ?중(인)?']], ['소명요청', ['소명 ?요청(한|된|중인)?', '소명을 기다리는']], ['소명완료', ['소명 ?완료(된)?']], ['조치중', ['조치 ?중(인)?']]], 'risk_alerts'),
  ...([['P2P', ['구매 ?지급', '구매와 지급', '구매']], ['O2C', ['매출 ?채권', '매출과 채권', '매출']], ['R2R', ['결산 ?회계', '결산과 회계', '회계', '결산', '전표']], ['INV', ['재고 ?생산', '재고와 생산', '재고']], ['TRY', ['자금', '이체']], ['HRM', ['인사 ?급여', '인사와 급여', '인사', '급여']], ['CRD', ['법인 ?카드', '카드']], ['ITG', ['it ?보안', 'it와 보안', '보안', '전산', 'it']], ['CTR', ['계약']], ['CMP', ['컴플라이언스', '준법']], ['EHS', ['안전']], ['SUB', ['자회사 ?관리', '자회사', '법인 ?관리']]] as [string, string[]][])
    .map(([value, words]): ValueWord => ({ words, dim: 'process', value, on: { risk_alerts: { sql: 'a.process' }, risk_scores: { sql: 'rs.process' } } })),
  ...val('vendor_type', vendorValue, ['원자재', '부품', '설비', '용역', '물류', '공사', 'mro', '광고'].map((x) => [x === 'mro' ? 'MRO' : x, [`${x}( ?(업체|거래처|협력사))?`]] as [string, string[]])),
  ...val('status', vendorStatus, [['폐업', ['폐업(한|된|상태인)?( ?거래처)?']], ['휴업', ['휴업(한|된|중인|상태인)?( ?거래처)?']], ['거래중지', ['거래 ?중지(된|한|상태인)?']]], 'vendors'),
  ...val('item_group', itemGroup, ['원자재', '부품', '반제품', '제품', '상품', '소모품']),
  ...val('position', position, [['임원', ['임원(급)?(이|들이|의)?']], ...['부장', '차장', '과장', '대리'].map((x) => [x, [`${x}(급)?`]] as [string, string[]]), ['사원', ['사원급', '평사원']]]),
  ...val('status', { employees: { sql: 'u.status' } }, [['재직', ['재직( ?중인|자)?']], ['휴직', ['휴직( ?중인|자)?']], ['퇴직', ['퇴직(한)?', '퇴사(한)?']]], 'employees'),
  ...val('reason', { inventory_adjustments: { sql: 'y.reason' } }, [['실사차이', ['(재고 ?)?실사 ?차이(로)?']], ['파손', ['파손(된|으로)?']], '샘플', ['단위오류', ['단위 ?오류']]], 'inventory_adjustments'),
  ...val('reason', { access_logs: { sql: 'al.action' } }, [['권한변경', ['권한 ?변경(한)?']]], 'access_logs'),
  ...val('reason', { vendor_changes: { sql: 'h.field' } }, [['계좌번호', ['계좌(번호)?( ?변경)?', '(바꾼|바뀐|변경한|변경된|교체한|교체된) ?(거래처 ?)?계좌(번호)?', '계좌(번호)?(를|가|을)? ?(바꾼|바뀐|변경한|변경된|교체한|교체된|고친)( ?적이? ?있는)?']], ['주소', ['주소(를|가)? ?(바꾼|바뀐|변경한|변경된)', '주소']], ['대표자', ['대표(자|이사)?(를|가|이)? ?(바꾼|바뀐|변경한|변경된)', '대표자']]], 'vendor_changes'),
  ...val('system', { user_accounts: { sql: 'ua.system_name' }, access_logs: { sql: 'al.system_name' } }, [['ERP', ['erp']], '그룹웨어', ['고객정보', ['고객 ?정보']], ['설계도면', ['설계 ?도면']], ['급여', ['급여 ?시스템']]]),
  ...val('privilege', { user_accounts: { sql: 'ua.privilege' } }, [['특권', ['특권', '(관리자|어드민|admin|슈퍼 ?유저) ?권한(을|이)?( ?(가진|있는|보유한))?', '(관리자|어드민|admin|슈퍼 ?유저)(?= ?계정)']], ['일반', ['일반(?= ?계정)']]], 'user_accounts'),
  ...val('role', { user_roles: { sql: 'ur.role_name' } }, ['지급실행', '발주작성', '발주승인', '송장입력', '재고조정', '전표작성', '전표승인', '거래처등록', '급여마스터', '급여지급', '조회'].map((x) => [x, [`${x.slice(0, 2)} ?${x.slice(2)} ?권한(을|이)?( ?(가진|있는|보유한))?`]] as [string, string[]]), 'user_roles'),
  ...val('leave_type', { leaves: { sql: 'l1.leave_type' } }, ['병가', '육아휴직', '연차'], 'leaves'),
  ...val('status', { contracts: { sql: 'ct.status' } }, [['만료', ['만료(된)?']], ['해지', ['해지(된|한)?']], ['유효', ['유효(한)?']]], 'contracts'),
  ...val('contract_type', { contracts: { sql: 'ct.contract_type' } }, ['공사도급', '임대차', '물품공급'], 'contracts'),
  ...val('country', { [CARD]: { sql: 't.country' }, business_trips: { sql: 'bt.country' }, vendors: { sql: 'v.country' }, customers: { sql: 'c.country' } }, Object.entries(COUNTRIES) as [string, string[]][]),
  ...(['vendor_country', 'customer_country'] as const).flatMap((d) => val(d, Object.fromEntries(Object.values(BASES).filter((b) => b.dims[d]).map((b) => [b.table, { sql: b.dims[d]?.key as string, joins: b.dims[d]?.joins }])), Object.keys(COUNTRIES).map((c) => [c, ['(?!)']]) as [string, string[]][])),
  ...val('weekday', Object.fromEntries(Object.values(BASES).filter((b) => b.dims.weekday).map((b) => [b.table, { sql: `strftime('%w', ${TIMED.find(([t]) => t === b.table)?.[1] ?? b.date})` }])), ['일', '월', '화', '수', '목', '금', '토'].map((d, i) => [String(i), [`${d}요일(에|의)?(?! ?(?:까지|이후|부터|이전|전))`]])),
  ...val('direction', { intercompany_balances: { sql: 'ic.side' } }, ['채권', '채무']),
];

// 문지기. 알아들은 말이 모두 계획에 쓰였는지 마지막에 맞춰 본다.
// 쓰지 않은 말이 하나라도 있으면 그 말을 흘려들은 채 숫자를 답하게 되므로, 답하지 않고 그 말을 알려 준다.
// 뜻 사전에 말을 더하면 여기서 저절로 걸린다. 뜻이 겹쳐 따로 쓰지 않아도 되는 짝만 아래 표에 까닭과 함께 적는다.
import { REFS } from '../detect/refs.ts';
import { narrows } from './columns.ts';
import { plainKey } from './compile.ts';
import { ruleBase } from './rules.ts';
import { BASES, MEASURES } from './semantic.ts';
import type { DimKey, ValueWord } from './semantic.ts';
import type { Period } from './period.ts';
import type { Plan } from './plan.ts';

/** 질문에서 알아들은 말 하나 */
export interface Hit { kind: 'measure' | 'loose' | 'dim' | 'cond' | 'value'; key: string; values: ValueWord[]; /** 같은 말이 기준의 이름이기도 할 때 */ dim?: string; at: number; end: number; text: string; /** 견줄 한쪽에만 걸어 온 자료를 거르지 않는 것 */ side?: true; /** 대상이 생긴 때 */ span?: Period }

/** 지표의 뜻에 이미 들어 있는 조건 */
export const RULE_HAS: Record<string, string[]> = {
  'ITG-01': ['active_account', 'resigned'], 'ITG-02': ['active_account'], 'ITG-03': ['active_account', 'unused_account'], 'HRM-01': ['resigned'], 'CRD-11': ['resigned'], 'P2P-06': ['self_approved'], 'R2R-04': ['self_approved', 'no_approval', 'manual'],
  'O2C-04': ['no_approval'], 'P2P-09': ['new_vendor'], 'P2P-10': ['closed_vendor'], 'CMP-01': ['subcontract', 'overdue'], 'CMP-03': ['related'], 'CRD-08': ['unsettled', 'no_receipt'], 'CTR-02': ['expiring'],
};
/** 다른 측정값이 뜻을 이어받은 말. 바꾸어 본 것은 답에 적는다 */
const TAKEN: Record<string, string[]> = {
  // 이 조건으로 나눌 수 없어 가까운 자료로 바꾼 것
  sales: ['so_amount', 'fin_sales'], purchase: ['order_amount'], sales_count: ['so_count'], invoice_count: ['order_count'], order_amount: ['purchase'], order_count: ['invoice_count'],
  // 날수를 함께 말해 조건으로 옮긴 것
  overdue_ar: ['receivable'], late_inspection: ['inspection_count'],
  // 직원 가운데 새로 온 사람과 나간 사람을 세는 것
  headcount: ['hire_count', 'resign_count'],
  // 사람 수로 나눈 것
  overtime: ['overtime_avg'],
};
/** 더 넓은 조건이 뜻을 품은 말 */
const WIDER: Record<string, string[]> = {
  flagged: ['open_alert', 'due_open'],
  weekend: ['holiday'], dawn: ['night'], advance: ['open_advance'], overdue: ['overdue_n'], unsettled: ['unsettled_n'], new_vendor: ['fresh', 'vendor_made'], new_customer: ['fresh', 'customer_made'], vendor_made: ['customer_made', 'fresh'], customer_made: ['vendor_made', 'fresh'],
  expiring: ['ends'], ended: ['ends'], due_in: ['due_open', 'ends'],
};
/** 측정값이 조건까지 품은 말 */
const INSIDE: Record<string, string[]> = { overdue: ['overdue_ar', 'late_inspection', 'overdue_rate'], open_alert: ['late_inspection'], unsettled: ['unsettled'], hired: ['hire_count'], resigned: ['resign_count'], disposed: ['disposal'], cheap_sale: ['disposal'] };

const counts = (key: string): boolean => /(?:^|:)count:/.test(key) || /^COUNT\(/.test(MEASURES[plainKey(key)]?.sql ?? 'COUNT(');

function measured(p: Plan, h: Hit): boolean {
  const keys = p.measures.map(plainKey);
  // '로그인 실패가 많은 계정'의 계정은 나눌 기준으로 썼다
  if (keys.includes(h.key) || TAKEN[h.key]?.some((k) => keys.includes(k)) || h.dim?.split(',').some((d) => p.dims.includes(d as DimKey))) return true;
  const m = MEASURES[h.key];
  if (p.base.startsWith('rule:')) { const id = p.base.slice(5); return (h.kind === 'loose' && !narrows(h.key)) || m.base === p.base || REFS[id]?.table === m.base || ruleBase(id).table === m.base; }
  // '매입액 1억 넘는 송장 건수'의 매입액이나 '알림 중 오탐 비율'의 알림처럼 그 자료를 통틀어 부르는 말. 조건이 든 말(미지급, 취소액, 출금)은 여기에 들지 않는다
  const base = BASES[m.base];
  const here = p.measures.filter((k) => (MEASURES[plainKey(k)]?.base ?? p.base) === m.base);
  if ((m.base !== p.base && !here.length) || m.base === 'monthly_financials') return false;
  return (h.key === base.sum && h.key !== 'bank_out') || (h.key === base.count && (h.kind === 'loose' || p.kind === 'list' || here.some(counts)));
}
function held(p: Plan, h: Hit): boolean {
  const has = (k: string): boolean => p.conds.some((c) => c.key === k) || p.measures.some((m) => m.includes(`only:#${k}=`));
  const keys = p.measures.map(plainKey);
  // '올해 체결한 계약'은 체결한 날로 재는 기간으로 옮겼다
  if (h.key === 'contract_made' && p.by === 'signed') return true;
  return has(h.key) || !!WIDER[h.key]?.some(has) || !!INSIDE[h.key]?.some((k) => keys.includes(k)) || !!RULE_HAS[p.base.slice(5)]?.includes(h.key);
}
const valued = (p: Plan, h: Hit): boolean => h.values.some((v) => p.values.some((x) => x.dim === v.dim && x.value === v.value) || p.measures.some((m) => m.includes(`only:${v.dim}=${v.value}=`))
  // 달마다 센 직원 수는 그날 다니던 사람을 센 것이라 '재직'을 이미 품고 있다
  || (v.dim === 'status' && v.value === '재직' && p.measures.some((k) => plainKey(k) === 'headcount'))
  // 전표에서는 비용의 이름을 계정과목으로 본다
  || (v.dim === 'purpose' && p.names.some((n) => n.dim === 'account' && n.names.includes(String(v.value)))));

/** 기준의 이름은 '직원 카드 사용액'처럼 꾸미기만 할 때가 많아 쓰지 않아도 된다. 다만 '영업사원'은 직원의 일부라, 담당 영업사원이 적힌 자료가 아니면 흘려들은 것이다 */
const plainNoun = (p: Plan, h: Hit): boolean => !/^영업 ?(?:사원|담당)/.test(h.text) || ['sales_orders', 'ar_invoices'].includes(p.base);

/** 계획에 쓰지 않은 말들. 따로 단 조건(side)은 측정값에 붙어 있다 */
export function unused(p: Plan, hits: Hit[]): Hit[] {
  return hits.filter((h) => !h.side && !(h.kind === 'measure' || h.kind === 'loose' ? measured(p, h) : h.kind === 'cond' ? held(p, h) : h.kind === 'value' ? valued(p, h) : plainNoun(p, h)));
}

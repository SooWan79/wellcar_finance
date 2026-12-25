// 조건과 값이 읽는 열을 그 법인이 받은 적이 있는지 본다.
// 받지 않은 열을 '비어 있다'고 세거나, 견줄 값이 없는데 '한 건도 없다'고 답하지 않기 위해서다. 지표도 같은 규칙(detect/ready.ts)을 쓴다.
import { TABLE } from '../dict/tables.ts';
import { INDICATOR } from '../detect/catalog.ts';
import { lacking } from '../detect/ready.ts';
import type { Ready } from '../detect/ready.ts';
import type { EntityNode } from '../api/contract.ts';
import { josa } from '../format.ts';
import { BASES, COND } from './semantic.ts';
import { PlanError } from './compile.ts';
import type { Plan } from './plan.ts';

/** 표를 부르는 짧은 이름. 결과 표는 이 시스템이 채우므로 빼 둔다 */
const OWNER = Object.fromEntries(Object.values(BASES).filter((b) => TABLE[b.table] && TABLE[b.table].group !== 'RESULT').map((b) => [b.a, b.table]));
/** 시각까지 있어야 가릴 수 있는 조건 */
const CLOCK = new Set(['night', 'dawn', 'clock']);
/** 하나만 있어도 셈할 수 있는 열 */
const EITHER: Record<string, string> = { 'ar_invoices.status': 'ar_invoices.status|ar_invoices.collected_krw' };
/** 비어 있는 것을 '아직 안 했다'로 읽는 값. 통째로 비었으면 아직 안 한 것인지 받지 않은 것인지 알 수 없다 */
const OPEN = 'ar_invoices.status|ar_invoices.collected_krw';
const MEASURED: Record<string, string[]> = {
  expense: ['accounts.account_type'],
  unpaid: ['ap_invoices.status'], receivable: [OPEN], overdue_ar: [OPEN, 'ar_invoices.due_date'], overdue_rate: [OPEN, 'ar_invoices.due_date'], collect_rate: ['ar_invoices.collected_krw'], collected: ['ar_invoices.collected_krw'],
  receipt_rate: ['card_transactions.receipt_attached'], no_receipt_rate: ['card_transactions.receipt_attached'], unsettled: ['card_transactions.settlement_status'], per_person: ['card_transactions.purpose', 'card_transactions.attendees'],
  private_ratio: ['purchase_orders.contract_method'], defect_rate: ['production_orders.defect_qty'], receipt_defect: ['goods_receipts.defect_qty'], discount: ['sales_orders.discount_pct'], late_inspection: ['safety_inspections.planned_date', 'safety_inspections.done_date'],
  login_fail: ['access_logs.action'], download_count: ['access_logs.action'], download_rows: ['access_logs.action'], bank_out: ['bank_transactions.direction'], bank_in: ['bank_transactions.direction'], privileged_ratio: ['user_accounts.privilege'],
};
/** 조건식이 읽는 원장의 열. 안쪽 조회의 표는 이름이 달라 걸리지 않는다 */
const columnsIn = (sql: string, time: boolean): string[] => [...sql.matchAll(/\b([a-z]{1,2}\d?)\.([a-z_]+)/g)].flatMap(([, a, col]) => {
  const t = OWNER[a];
  if (!t || col === 'entity_code' || !TABLE[t].columns.some((c) => c.name === col)) return [];
  const one = `${t}.${col}`;
  return [time ? `${one}@time` : EITHER[one] ?? one];
});

/** 이 질문에 답하려면 한 건이라도 채워져 있어야 하는 열 */
export function inputsFor(p: Plan): string[] {
  if (p.base.startsWith('rule:')) return INDICATOR[p.base.slice(5)]?.needs ?? [];
  const conds = p.conds.flatMap((c) => columnsIn(COND[c.key]?.on[p.base]?.sql.replace(/\{h:([\w.]+)\}/g, '$1') ?? '', CLOCK.has(c.key)));
  const values = p.values.flatMap((v) => columnsIn(BASES[p.base]?.dims[v.dim]?.sql ?? '', false));
  return [...new Set([...conds, ...values, ...p.measures.flatMap((m) => MEASURED[m] ?? [])])];
}

/** 그 열을 한 번도 받지 않은 법인을 빼고, 뺐다고 적는다. 볼 법인이 모두 그러면 답하지 않는다 */
export function received(p: Plan, env: { codes: string[]; entities: EntityNode[]; ready: (inputs: string[]) => Ready }): Plan {
  const inputs = inputsFor(p);
  if (!inputs.length) return p;
  const ready = env.ready(inputs);
  const scope = env.entities.filter((e) => env.codes.includes(e.entity_code) && (!p.entities.length || p.entities.includes(e.entity_code)) && !p.without?.includes(e.entity_code)
    && (!p.etype || (p.etype === 'KR' ? e.country === 'KR' : e.entity_type === p.etype)));
  // 표에 행이 없는 법인은 셀 것이 없으니 그대로 둔다
  const have = scope.filter((e) => inputs.some((x) => ready(x.split(/[.@]/)[0], e.entity_code)));
  const none = have.map((e) => ({ e, columns: lacking(inputs, ready, e.entity_code).columns })).filter((x) => x.columns.length);
  if (!none.length) return p;
  const what = [...new Set(none.flatMap((x) => x.columns))].join(', ');
  const ask = '원천에 있는 값이면 데이터 연결에서 그 열을 이어 주세요.';
  if (none.length === have.length) throw new PlanError(`${have.length < 3 ? `${have.map((x) => x.short_name).join('과 ')}에서는 ` : ''}${josa(what, '을', '를')} 한 건도 받지 않아 답할 수 없습니다. ${ask}`);
  const names = none.map((x) => x.e.short_name);
  const who = names.length > 3 ? `${names.slice(0, 2).join(', ')} 등 법인 ${names.length}곳` : names.join(', ');
  return { ...p, without: [...(p.without ?? []), ...none.map((x) => x.e.entity_code)], notes: [...p.notes, `${josa(who, '은', '는')} ${josa(what, '을', '를')} 한 건도 받지 않아 뺐습니다. ${ask}`] };
}

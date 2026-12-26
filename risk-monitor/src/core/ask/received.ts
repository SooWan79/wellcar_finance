// 물은 값을 셈하는 데 쓰는 열을 그 법인이 받은 적이 있는지 본다.
// 받지 않은 열을 '비어 있다'고 세거나, 견줄 값이 없는데 '한 건도 없다'고 답하지 않기 위해서다. 지표도 같은 규칙(detect/ready.ts)을 쓴다.
// 어느 열을 쓰는지는 손으로 적지 않는다. SQL을 만들면서 값과 조건, 날짜, 나눌 기준으로 쓴 식을 모아(compile.ts의 reads) 거기서 뽑는다.
import { TABLE } from '../dict/tables.ts';
import { INDICATOR } from '../detect/catalog.ts';
import { lacking } from '../detect/ready.ts';
import type { Ready } from '../detect/ready.ts';
import type { EntityNode } from '../api/contract.ts';
import { josa } from '../format.ts';
import { BASES, OWED } from './semantic.ts';
import { PlanError, compile } from './compile.ts';
import type { CompileEnv } from './compile.ts';
import { covers } from './plan.ts';
import type { Plan } from './plan.ts';

/** 표를 부르는 짧은 이름 */
const OWNER = Object.fromEntries(Object.values(BASES).map((b) => [b.a, b.table]));
/** 수금을 마쳤는지는 상태로도 받은 금액으로도 안다. 둘 다 통째로 비었으면 아직 못 받은 것인지 받지 않은 자료인지 알 수 없다 */
const PAID_IN = 'ar_invoices.status|ar_invoices.collected_krw';
const UNPAID = [OWED, 'r.amount_krw - coalesce(r.collected_krw, 0)'];
/** '취소한 것은 뺀다'는 식. 취소 여부를 받지 않았으면 뺄 것이 없을 뿐이라 그대로 셈한다 */
const BUT_CANCELED = /[a-z]\w*\.\w+ IS NOT '취소'/g;
/** 식에 적힌 표의 짧은 이름 */
const namesIn = (sql: string): Record<string, string> => Object.fromEntries([...sql.matchAll(/\b(?:FROM|JOIN) ([a-z_]+) ([a-z]\w*)/g)].map(([, table, a]) => [a, table]));

/** 식이 읽는 원장의 열. 이 시스템이 채우는 결과 표는 뺀다. 시각까지 있어야 셈할 수 있는 열은 '표.열@time'이다 */
function columnsIn(sql: string, known: Record<string, string>): string[] {
  const at = { ...known, ...namesIn(sql) };
  const owed = UNPAID.some((x) => sql.includes(x));
  const rest = UNPAID.reduce((s, x) => s.replaceAll(x, 'r.amount_krw'), sql.replace(BUT_CANCELED, ''));
  return [...(owed ? [PAID_IN] : []), ...[...rest.matchAll(/(substr\()?\b([a-z]\w*)\.([a-z_]+)(, 12)?/g)].flatMap(([, cut, a, col, clock]) => {
    const t = TABLE[at[a]];
    if (!t || t.group === 'RESULT' || col === 'entity_code' || !t.columns.some((c) => c.name === col)) return [];
    const one = `${t.name}.${col}`;
    return [cut && clock ? `${one}@time` : one];
  })];
}

/** 이 질문에 답하려면 한 건이라도 채워져 있어야 하는 열(inputs)과, 내역의 합계에만 쓰는 열(sums) */
export function inputsFor(p: Plan, env: CompileEnv): { inputs: string[]; sums: string[] } {
  const reads = new Set<string>();
  const { totals } = compile(p, { ...env, reads });
  // 지표로 찾은 건은 지표가 읽는 열을 본다. 찾은 결과(hits)도 x라고 부른다
  const rule = p.base.startsWith('rule:');
  const known = { ...OWNER, ...(rule ? { x: 'hits' } : {}), ...namesIn([...reads].join('\n')) };
  const inputs = [...new Set([...(rule ? INDICATOR[p.base.slice(5)]?.needs ?? [] : []), ...[...reads].flatMap((s) => columnsIn(s, known))])];
  return { inputs, sums: p.kind === 'list' ? columnsIn(/SUM\((.*)\) AS total/.exec(totals ?? '')?.[1] ?? '', known).filter((x) => !inputs.includes(x)) : [] };
}

/** 그 열을 한 번도 받지 않은 법인을 빼고, 뺐다고 적는다. 볼 법인이 모두 그러면 답하지 않는다 */
export function received(p: Plan, env: { codes: string[]; entities: EntityNode[]; ready: (inputs: string[]) => Ready }, compiling: CompileEnv): Plan {
  const { inputs, sums } = inputsFor(p, compiling);
  if (!inputs.length && !sums.length) return p;
  const ready = env.ready([...inputs, ...sums]);
  const scope = env.entities.filter((e) => env.codes.includes(e.entity_code) && covers(p, e));
  // 표에 행이 없는 법인은 셀 것이 없으니 그대로 둔다
  const have = scope.filter((e) => [...inputs, ...sums].some((x) => ready(x.split(/[.@]/)[0], e.entity_code)));
  const without = (columns: string[]) => have.map((e) => ({ e, columns: lacking(columns, ready, e.entity_code).columns })).filter((x) => x.columns.length);
  const named = (list: ReturnType<typeof without>): { who: string; what: string } => {
    const names = list.map((x) => x.e.short_name);
    return { who: names.length > 3 ? `${names.slice(0, 2).join(', ')} 등 법인 ${names.length}곳` : names.join(', '), what: [...new Set(list.flatMap((x) => x.columns))].join(', ') };
  };
  const ask = '원천에 있는 값이면 데이터 연결에서 그 열을 이어 주세요.';
  const none = without(inputs);
  // 내역은 금액이 없어도 보일 수 있다. 다만 합계에서 빠진 것은 알린다
  const blank = without(sums).filter((x) => !none.some((y) => y.e === x.e));
  const notes = [...p.notes, ...(blank.length ? [`${josa(named(blank).who, '은', '는')} ${josa(named(blank).what, '을', '를')} 한 건도 받지 않아 금액이 비어 있고 합계에도 들어 있지 않습니다. ${ask}`] : [])];
  if (!none.length) return { ...p, notes };
  const { who, what } = named(none);
  if (none.length === have.length) throw new PlanError(`${have.length < 3 ? `${have.map((x) => x.short_name).join('과 ')}에서는 ` : ''}${josa(what, '을', '를')} 한 건도 받지 않아 답할 수 없습니다. ${ask}`);
  // 견줄 기준이나 몫을 물은 법인에 그 열이 없으면 무엇보다 큰지, 얼마를 차지하는지 알 수 없다
  const key = none.find((x) => (p.than?.dim === 'entity' && x.e.entity_code === p.than.value) || p.part?.entities.includes(x.e.entity_code));
  if (key) throw new PlanError(`${josa(key.e.short_name, '은', '는')} ${josa(what, '을', '를')} 한 건도 받지 않아 ${p.part ? '차지하는 몫을 알 수 없습니다' : '견줄 기준으로 쓸 수 없습니다'}. ${ask}`);
  return { ...p, without: [...(p.without ?? []), ...none.map((x) => x.e.entity_code)], notes: [...notes, `${josa(who, '은', '는')} ${josa(what, '을', '를')} 한 건도 받지 않아 뺐습니다. ${ask}`] };
}

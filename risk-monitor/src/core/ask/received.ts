// 물은 값을 셈하는 데 쓰는 표와 열을 그 법인이 받은 적이 있는지 본다.
// 받지 않은 자료를 '없다'고 하거나, 받지 않은 열을 '비어 있다'고 세지 않기 위해서다. 지표도 같은 규칙(detect/ready.ts)을 쓴다.
// 어느 열을 쓰는지는 손으로 적지 않는다. SQL을 만들면서 값과 조건, 날짜, 나눌 기준으로 쓴 식을 모아(compile.ts의 reads) 거기서 뽑는다.
import { TABLE } from '../dict/tables.ts';
import { INDICATOR, INDICATORS } from '../detect/catalog.ts';
import type { DetectConfig } from '../detect/config.ts';
import { lacking, lostIn, sqlTables } from '../detect/ready.ts';
import type { Ready } from '../detect/ready.ts';
import type { EntityNode } from '../api/contract.ts';
import { josa } from '../format.ts';
import { BASES, MEASURES, OWED } from './semantic.ts';
import { PlanError, compile, plainKey } from './compile.ts';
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

interface Env { codes: string[]; entities: EntityNode[]; ready: () => Ready; cfg: () => DetectConfig }
const and = (names: string[]): string => names.reduce((a, b) => `${josa(a, '과', '와')} ${b}`);
const crowd = (names: string[]): string => (names.length > 3 ? `${names.slice(0, 2).join(', ')} 등 법인 ${names.length}곳` : names.join(', '));
const tableOf = (input: string): string => input.split(/[.@]/)[0];
const own = (t: string): boolean => !!TABLE[t] && TABLE[t].group !== 'RESULT';
/** 묻는 값을 세는 원장 표. 이름을 찾으려고 잇는 표는 없어도 셈은 되므로 넣지 않는다 */
const counted = (p: Plan): string[] => [...new Set(p.base.startsWith('rule:') ? INDICATOR[p.base.slice(5)]?.tables ?? [] : [p.base, ...p.measures.map((k) => MEASURES[plainKey(k)]?.base)].flatMap((b) => (BASES[b] ? [BASES[b].table] : [])))].filter(own);

/** 표를 통째로 받지 않은 법인. 리스크 Pool이 그 표를 점검하기로 한 법인(due)이면 받을 자료가 빠진 것이고, 아니면 그 업무를 하지 않는 것일 수도 있다 */
interface Bare { e: EntityNode; tables: string[]; due: boolean }
/** 표가 하나라도 있으면 되는 것끼리 묶은 groups로 묻는다 */
function bareIn(groups: string[][], scope: EntityNode[], env: Env): Bare[] {
  const ready = env.ready();
  return scope.flatMap((e) => {
    const tables = [...new Set(groups.filter((g) => g.length && !g.some((t) => ready(t, e.entity_code))).flat())];
    return tables.length ? [{ e, tables, due: e.status === '운영' && INDICATORS.some((m) => m.tables.some((t) => tables.includes(t)) && env.cfg().active(m.id, e.entity_code)) }] : [];
  });
}
const quoted = (list: Bare[]): string => [...new Set(list.flatMap((x) => x.tables))].map((t) => `'${TABLE[t].label}'`).join(', ');
const names = (list: { e: EntityNode }[]): string[] => list.map((x) => x.e.short_name);
/** 볼 법인이 모두 그 표를 받지 않았을 때의 답 */
const refusal = (list: Bare[]): string => `${list.length < 3 ? `${and(names(list))}에서는 ` : ''}${quoted(list)} 자료를 한 건도 받지 않아 답할 수 없습니다. 데이터 연결에서 그 자료를 이어 주세요.`;
const leftOut = (list: Bare[]): string[] => (list.length ? [`${josa(crowd(names(list)), '은', '는')} ${quoted(list)} 자료를 받지 않아 뺐습니다.`] : []);
/** 어느 법인의 자료로 답했는지. 받을 자료가 빠진 법인이 있으면 이름을 대고, 그 업무를 하지 않는 것일 수도 있으면 자료가 있는 법인만 적는다. 준비 중인 법인은 아직 받지 않은 것이 당연하므로 적지 않는다 */
function basis(bare: Bare[], scope: EntityNode[], named: string[]): string[] {
  const told = bare.filter((x) => x.e.status === '운영' || named.includes(x.e.entity_code));
  if (told.some((x) => x.due || named.includes(x.e.entity_code))) return leftOut(told);
  const have = scope.filter((e) => !bare.some((x) => x.e === e)).map((e) => e.short_name);
  return told.length ? [have.length > 3 ? `${quoted(told)} 자료가 있는 법인 ${have.length}곳을 보았습니다.` : `${crowd(have)}의 ${quoted(told)} 자료를 보았습니다.`] : [];
}

/** 모델이 쓴 SQL이 읽는 표를 받지 않은 법인. 모두 그러면 stop에 까닭을, 일부면 notes에 덧붙일 말을 돌려준다 */
export function unreceived(sql: string, env: Env): { stop?: string; notes: string[] } {
  const all = env.entities.filter((e) => env.codes.includes(e.entity_code));
  const said = all.filter((e) => sql.includes(`'${e.entity_code}'`) || sql.includes(`'${e.short_name}'`));
  const scope = said.length ? said : all;
  const bare = bareIn(sqlTables(sql).filter(own).map((t) => [t]), scope, env);
  if (bare.length && bare.length === scope.length) return { stop: refusal(bare), notes: [] };
  return { notes: basis(bare, scope, said.map((e) => e.entity_code)) };
}
/** 모델에게 미리 알려 줄, 받은 적 없는 표와 열 */
export function unreceivedText(env: Env): string {
  const held = { ready: env.ready(), entities: env.entities.filter((e) => env.codes.includes(e.entity_code)) };
  return Object.values(TABLE).filter((t) => !t.hidden && own(t.name) && t.name !== 'entities').flatMap((t) => [t.name, ...t.columns.filter((c) => !t.key?.includes(c.name) && c.name !== 'entity_code').map((c) => `${t.name}.${c.name}`)])
    .flatMap((x) => { const { not_received: who } = lostIn(held, x); return who ? [`${x}: ${who}`] : []; }).join('\n');
}

/** 그 표나 열을 한 번도 받지 않은 법인을 빼고, 뺐다고 적는다. 볼 법인이 모두 그러면 답하지 않는다 */
export function received(asked: Plan, env: Env, compiling: CompileEnv): Plan {
  const { inputs, sums } = inputsFor(asked, compiling);
  const main = counted(asked);
  const within = env.entities.filter((e) => env.codes.includes(e.entity_code) && covers(asked, e));
  const bare = bareIn([...main.map((t) => [t]), ...inputs.map((x) => [...new Set(x.split('|').map(tableOf))])], within, env);
  if (bare.length && bare.length === within.length) throw new PlanError(refusal(bare));
  const base = bare.find((x) => (asked.than?.dim === 'entity' && x.e.entity_code === asked.than.value) || asked.part?.entities.includes(x.e.entity_code));
  if (base) throw new PlanError(`${josa(base.e.short_name, '은', '는')} ${quoted([base])} 자료를 한 건도 받지 않아 ${asked.part ? '차지하는 몫을 알 수 없습니다' : '견줄 기준으로 쓸 수 없습니다'}. 데이터 연결에서 그 자료를 이어 주세요.`);
  // 다른 표는 받은 법인. 재고와 직원 수처럼 따로 센 값을 나란히 본 것이면 없는 값만 비우고, 비율이나 차이나 조건에 쓰는 표가 없으면 셈이 틀리므로 통째로 뺀다
  const half = bare.filter((x) => main.some((t) => !x.tables.includes(t)));
  const apart = !asked.gap && !asked.than && !asked.share && !asked.part && !asked.base.startsWith('rule:');
  const blank = half.filter((x) => apart && x.tables.every((t) => main.includes(t)));
  const out = half.filter((x) => !blank.includes(x));
  const empty = asked.measures.map((k) => [k, blank.filter((x) => x.tables.includes(BASES[MEASURES[plainKey(k)]?.base]?.table)).map((x) => x.e.entity_code)] as const).filter(([, who]) => who.length);
  return columnsReceived({
    ...asked, blank: empty.length ? Object.fromEntries(empty) : undefined, ...(out.length ? { without: [...(asked.without ?? []), ...out.map((x) => x.e.entity_code)] } : {}),
    notes: [...asked.notes, ...basis(bare.filter((x) => !half.includes(x)), within, asked.entities), ...leftOut(out), ...(blank.length ? [`${josa(crowd(names(blank)), '은', '는')} ${quoted(blank)} 자료를 받지 않아 그 값에는 들어 있지 않습니다.`] : [])],
  }, inputs, sums, env);
}

/** 표는 받았지만 열이 통째로 빈 법인 */
function columnsReceived(p: Plan, inputs: string[], sums: string[], env: Env): Plan {
  if (!inputs.length && !sums.length) return p;
  const ready = env.ready();
  const scope = env.entities.filter((e) => env.codes.includes(e.entity_code) && covers(p, e));
  // 표에 행이 없는 법인은 셀 것이 없으니 그대로 둔다
  const have = scope.filter((e) => [...inputs, ...sums].some((x) => ready(tableOf(x), e.entity_code)));
  const without = (columns: string[]) => have.map((e) => ({ e, columns: lacking(columns, ready, e.entity_code).columns })).filter((x) => x.columns.length);
  const named = (list: ReturnType<typeof without>): { who: string; what: string } => ({ who: crowd(names(list)), what: [...new Set(list.flatMap((x) => x.columns))].join(', ') });
  const ask = '원천에 있는 값이면 데이터 연결에서 그 열을 이어 주세요.';
  const none = without(inputs);
  // 내역은 금액이 없어도 보일 수 있다. 다만 합계에서 빠진 것은 알린다
  const blank = without(sums).filter((x) => !none.some((y) => y.e === x.e));
  const notes = [...p.notes, ...(blank.length ? [`${josa(named(blank).who, '은', '는')} ${josa(named(blank).what, '을', '를')} 한 건도 받지 않아 금액이 비어 있고 합계에도 들어 있지 않습니다. ${ask}`] : [])];
  if (!none.length) return { ...p, notes };
  const { who, what } = named(none);
  if (none.length === have.length) throw new PlanError(`${have.length < 3 ? `${and(have.map((x) => x.short_name))}에서는 ` : ''}${josa(what, '을', '를')} 한 건도 받지 않아 답할 수 없습니다. ${ask}`);
  // 견줄 기준이나 몫을 물은 법인에 그 열이 없으면 무엇보다 큰지, 얼마를 차지하는지 알 수 없다
  const key = none.find((x) => (p.than?.dim === 'entity' && x.e.entity_code === p.than.value) || p.part?.entities.includes(x.e.entity_code));
  if (key) throw new PlanError(`${josa(key.e.short_name, '은', '는')} ${josa(what, '을', '를')} 한 건도 받지 않아 ${p.part ? '차지하는 몫을 알 수 없습니다' : '견줄 기준으로 쓸 수 없습니다'}. ${ask}`);
  return { ...p, without: [...(p.without ?? []), ...none.map((x) => x.e.entity_code)], notes: [...notes, `${josa(who, '은', '는')} ${josa(what, '을', '를')} 한 건도 받지 않아 뺐습니다. ${ask}`] };
}

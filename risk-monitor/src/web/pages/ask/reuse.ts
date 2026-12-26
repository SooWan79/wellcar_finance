// 답에 쓴 SQL을 두고두고 쓸 모양으로 바꾼다. 답의 SQL에는 물은 날의 날짜가 글자로 박혀 있고, 법인과 번호 열은 이름으로 바뀌어 있다.
import { tokenize } from '../../../core/ask/sqlguard.ts';
import type { Token } from '../../../core/ask/sqlguard.ts';
import { aliases } from '../../../core/ask/present.ts';
import type { ResultColumn } from '../../../core/api/contract.ts';
import { TABLE, describeColumn, hasEntity } from '../../../core/dict/tables.ts';
import type { TableDef } from '../../../core/dict/tables.ts';
import { dateKo, monthKo } from '../../../core/format.ts';
import { addDays, addMonths, monthEnd, monthOf, monthStart } from '../../../core/time.ts';
import type { ProcessCode } from '../../../core/types.ts';

/** 대시보드는 :today를 그날로 바꾸어 돌리고, 지표는 바꾸어 주지 않아 한국 시각의 오늘을 직접 구한다 */
const day = { board: (...m: string[]) => (m.length ? `date(:today, ${m.map((x) => `'${x}'`).join(', ')})` : ':today'), rule: (...m: string[]) => `date('now', '+9 hours'${m.map((x) => `, '${x}'`).join('')})` };

export interface Moving { sql: string; /** 기간이 지난 날에 멈춰 있으면 그 마지막 날(또는 달) */ stuck: string | null }

/** 물은 날을 가리키는 날짜를 '그날그날의 오늘'로 바꾼다. 기간의 시작은 답이 밝힌 말로 알아낸다 */
export function moving(sql: string, answer: string, today: string, kind: keyof typeof day): Moving {
  const at = day[kind];
  const month = monthOf(today);
  const to = new Map<string, string[]>();
  // 두 기간을 견주는 답은 열 이름에도 날짜가 들어 있어 한쪽만 움직이면 틀린 표가 된다
  if (!answer.includes('비교한 기간은')) {
    const back = (n: number) => { to.set(monthStart(addMonths(month, -n)), ['start of month', `-${n} months`]); };
    const recent = /최근 (\d+)(개월|일)\(/.exec(answer);
    if (recent?.[2] === '개월') back(Number(recent[1]) - 1);
    else if (recent) to.set(addDays(today, -Number(recent[1])), [`-${recent[1]} days`]);
    else if (answer.includes('올해(')) to.set(`${today.slice(0, 4)}-01-01`, ['start of year']);
    else if (answer.includes('이번 달(')) to.set(monthStart(month), ['start of month']);
    else if (answer.includes('지난달(')) { back(1); to.set(monthEnd(addMonths(month, -1)), ['start of month', '-1 day']); to.set(monthStart(month), ['start of month']); }
    to.set(today, []);
    to.set(addDays(today, 1), ['+1 day']);
  }
  const months = new Map([...to].map(([d, m]) => [monthOf(d), m]));
  const left: string[] = [];
  let moved = false;
  const out = sql.replace(/'((?:[^']|'')*)'/g, (all, s: string) => {
    const full = /^\d{4}-\d{2}-\d{2}$/.test(s);
    if (!full && !/^\d{4}-\d{2}$/.test(s)) return all;
    const m = full ? to.get(s) : months.get(s);
    if (!m) { left.push(s); return all; }
    moved = true;
    return full ? at(...m) : `substr(${at(...m)}, 1, 7)`;
  });
  const last = left.sort().at(-1);
  return { sql: out, stuck: moved || !last ? null : last.length > 7 ? dateKo(last) : monthKo(last) };
}

/** SQL을 고친 뒤에도 식이 그대로인 열. 이름이 같아도 식이 바뀌었으면 답에서 쓰던 단위를 잇지 않는다 */
export function sameColumns(columns: ResultColumn[], before: string, after: string): ResultColumn[] {
  const [a, b] = [before, after].map((sql) => new Map([...aliases(sql)].map(([name, e]) => [name, e.map((t) => t.text).join(' ')])));
  return columns.filter((c) => a.get(c.name) === b.get(c.name));
}

const TOTALS = new Set(['sum', 'count', 'avg', 'min', 'max', 'total', 'median', 'percentile', 'group_concat']);
export interface RuleSql { sql: string; process: ProcessCode; /** 목록이 담은 자료의 이름 */ of: string }

/** 거래 한 건이 한 줄로 나오는 조회면 알림을 만들 때 꼭 있어야 하는 법인, 번호, 날짜 열을 채운다. 묶어서 더한 조회면 null */
export function ruleSql(sql: string): RuleSql | null {
  let all: Token[];
  try { all = tokenize(sql); } catch { return null; }
  const top: { t: Token; i: number }[] = [];
  let depth = 0;
  all.forEach((t, i) => {
    if (t.kind === 'punct' && t.text === ')') depth -= 1;
    if (!depth) top.push({ t, i });
    if (t.kind === 'punct' && t.text === '(') depth += 1;
  });
  const find = (w: string, from = 0) => top.findIndex(({ t }, k) => k >= from && t.kind === 'word' && t.text.toUpperCase() === w);
  const s = top.findLastIndex(({ t }) => t.kind === 'word' && t.text.toUpperCase() === 'SELECT');
  const from = find('FROM', s);
  if (s < 0 || from < 0 || find('UNION') >= 0 || find('GROUP', s) >= 0) return null;
  const list = top.slice(s + 1, from);
  if (list.some(({ t }, k) => t.kind === 'word' && TOTALS.has(t.text.toLowerCase()) && list[k + 1]?.t.text === '(')) return null;

  const name = top[from + 1]?.t.text.toLowerCase();
  const near = top[from + 2]?.t.text.toUpperCase() === 'AS' ? top[from + 3]?.t : top[from + 2]?.t;
  const alias = near?.kind === 'word' && !/^(JOIN|LEFT|INNER|CROSS|WHERE|ORDER|LIMIT|ON)$/i.test(near.text) ? near.text : name;
  const inner = TABLE[name] ? null : /'(\w+)' AS ref_type/.exec(sql)?.[1];
  const def: TableDef | undefined = TABLE[name] ?? (inner && /\bAS ref_id\b/.test(sql) ? TABLE[inner] : undefined);
  if (!def || def.hidden || def.group === 'RESULT' || !hasEntity(def)) return null;

  const names: string[] = [];
  list.forEach(({ t }, k) => { const next = list[k + 1]; if (!next || (next.t.kind === 'punct' && next.t.text === ',')) names.push(t.text); });
  const key = def.key[def.key.length - 1];
  const isDay = (n: string) => ['date', 'datetime'].includes(describeColumn(n).format);
  const add: string[] = [];
  if (!names.includes('entity_code')) add.push(`${alias}.entity_code`);
  if (inner ? !names.includes('event_date') : !names.some(isDay)) {
    if (!inner && (!def.dateColumn || !isDay(def.dateColumn))) return null;
    add.push(`${alias}.${inner ? 'event_date' : def.dateColumn}`);
  }
  if (!names.includes(key)) add.push(inner ? `${alias}.ref_id AS ${key}` : `${alias}.${key}`);
  const at = top[s].t.end;
  // 화면에 맞춘 200줄 제한은 알림을 만들 때 필요 없다
  const text = `${sql.slice(0, at)} ${add.map((x) => `${x}, `).join('')}${sql.slice(at).trimStart()}`.replace(/\s+LIMIT 200\s*$/, '');
  return { sql: text, process: def.group === 'MASTER' ? 'P2P' : def.group, of: def.label };
}

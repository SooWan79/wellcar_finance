// 적재 점검. 바꿔 넣은 바로 뒤, 확정하기 전에 표준 표를 살펴본다. '실패'가 하나라도 있으면 되돌린다.
import type { LoadCheck } from '../api/contract.ts';
import type { Db } from '../db/types.ts';
import { OWNER_COLUMN } from '../dict/ddl.ts';
import { TABLE, hasEntity } from '../dict/tables.ts';
import type { TableDef } from '../dict/tables.ts';
import { dec, int, josa, won } from '../format.ts';
import type { Dotted } from './dots.ts';
import { rateRange } from './fx.ts';
import type { PairStats } from './lines.ts';
import { canMake } from './made.ts';
import { LINED, type Repeats } from './repeats.ts';
import type { RowFilter } from './types.ts';
import { undecided } from './unread.ts';
import type { Unread } from './unread.ts';

export interface LoadStats {
  table: TableDef;
  mode: 'replace' | 'append';
  /** 원천이 알려 준 건수. 모르면 null */
  expected: number | null;
  read: number;
  /** 다른 회사 자료라서 뺀 행. 분개장이면 고르지 않은 종류의 전표도 들어 있다 */
  dropped: number;
  /** 뺀 행 가운데, 함께 읽는 표에 번호가 없어 넣지 못한 것 */
  orphans?: { n: number; example: string; table: string };
  /** 앞서 받은 것 뒤의 것만 읽었다. 새 자료가 없을 수도 있다 */
  later?: boolean;
  /** 새것만 더하는 표에서 지금까지 읽지 못한 것으로 보이는 건수 */
  missed?: number;
  /** 새것만 더하는 표를 처음부터 다시 읽어 바꿔 넣을 기간 */
  span?: [string, string];
  /** 차변과 대변이 줄로 나뉜 전표를 묶은 결과 */
  pairs?: PairStats;
  /** 되풀이되는 값에서 한 번씩만 뽑은 자료 */
  once?: boolean;
  skipped: Map<string, number>;
  /** 소계나 합계 줄이라서 뺀 행과 거기 적힌 원화 금액 */
  totals?: number;
  amountTotals?: number;
  issues: Map<string, { n: number; example: string; noRate?: string }>;
  /** 번호가 같아 마지막 것만 남기고 뺀 행 */
  duplicates: number;
  /** 번호가 같은 행을 무엇으로 보았는지 */
  repeats?: Repeats;
  /** 읽으면서 더한 원화 금액. 건너뛴 행은 넣고, 되풀이해 적힌 금액은 한 번만 센다 */
  amountRead: number;
  staged: number;
  /** 원천에서 본 회사 코드 */
  companies: Set<string>;
  /** 이 법인의 행만 읽으려고 건 조건 */
  filtered?: RowFilter;
  /** 거르는 조건마다 읽지 않은 줄. 올린 파일에서만 센다 */
  unread?: Unread[];
  /** 거르는 조건 모두. 어떤 값을 읽지 않기로 했는지 본다 */
  filters?: RowFilter[];
  /** 거래의 상대가 이 법인 자신으로 적힌 행과, 상대가 적힌 행 */
  self?: { n: number; of: number; name: string };
  /** 정해진 값에 없지만 그대로 넣기로 사람이 정한 값. 열마다 */
  kept?: Record<string, string[]>;
  /** 회사 코드를 적었는데 그 회사로 거르지 못했다는 말 */
  loose?: string;
  /** 적은 회사 코드의 자료가 한 건도 없을 때, 원천에 적힌 회사 코드. wrong은 다른 표에도 없다는 뜻이다 */
  absent?: { code: string; seen: string[]; more: number; wrong?: boolean };
  /** 번호가 없어 내용으로 지어 붙였다 */
  made?: boolean;
  /** 값만 봐서는 연, 월, 일의 순서를 알 수 없어 짐작한 날짜 열 */
  orders?: { label: string; order: string; example: string }[];
  /** 숫자의 점을 어떻게 읽었는지 */
  dots?: Dotted[];
  /** 바꾸기 전에 이 연결이 넣어 둔 행 */
  before: { n: number };
  /** 다른 연결이 넣어 둔 자료와 번호가 같은 행 */
  clashes?: { name: string; n: number; example: string }[];
  /** 크게 줄어든 것을 사람이 확인했다 */
  allowDrop?: boolean;
  /** 하루마다 있는 환율에서 달마다 마지막 날만 남기고 뺀 행 */
  daily?: number;
  /** 있을 법한 범위를 벗어난 환율 */
  oddRates?: { month: string; currency: string; rate_krw: number }[];
  /** 이번에 넣은 행의 주인. 주면 이 연결이 넣은 행만 살펴본다 */
  src?: string | null;
  /** 원화가 아닌 법인에서 환율을 곱하지 않고 그대로 넣은 원화 열 */
  asIs?: string[];
  /** 표 위에 '(단위: 천원)'이라고 적힌 파일이 있을 때, 파일마다 적힌 단위와 금액에 곱한 수 */
  units?: { used: number; files: { name: string; unit: number }[] };
  /** 이번에 바꿔 넣은 자료의 원화 합계 */
  amountLoaded: number;
}

/** 이 비율 넘게 버려지면 매핑이 틀린 것으로 보고 넣지 않는다 */
const MAX_SKIP = 0.5;
/** 이만큼 있던 자료가 이 비율 아래로 줄면 원천을 잘못 고른 것일 수 있어 멈추고 묻는다 */
const DROP_FROM = 100;
const DROP_TO = 0.1;
/** 여러 줄로 적은 건이 이 비율을 넘으면 원래 그런 자료다 */
const LINES_USUAL = 0.05;
/** 겹친 날의 거래가 이만큼 같고 건수도 이만큼은 되면 같은 자료를 다시 내려받은 것이 분명하다 */
const CLOSE = 0.95;
const CLOSE_FROM = 5;
/** 머리를 찾지 못한 줄이나 날짜가 섞인 전표가 이 비율을 넘으면 몇 건이 어긋난 것이 아니라 파일이나 묶는 열이 잘못된 것이다 */
const FEW = 0.1;
/** 맞지 않는 전표가 이만큼은 있어야 묶는 열을 잘못 고른 것으로 본다 */
const OFF_FROM = 5;
/** 시각까지 보는 지표가 있는 열과, 날짜만 받았을 때 그 지표가 어떻게 하는지 */
export const CLOCK: Record<string, { column: string; then: string }> = {
  card_transactions: { column: 'used_at', then: '심야 사용이나 분할 결제처럼 시각을 보는 지표는 이 자료를 빼고 봅니다' },
  bank_transactions: { column: 'txn_at', then: '심야 이체는 가려내지 못하고 휴일 이체만 찾습니다' },
  journal_entries: { column: 'entry_at', then: '심야에 입력한 전표는 가려내지 못하고 휴일에 입력한 전표만 찾습니다' },
};
/** 이만큼은 있어야 하고, 이 비율이 0시 정각이면 원천에 시각이 없는 것으로 본다 */
const CLOCK_FROM = 5;
const CLOCK_SHARE = 0.9;
/** 거래 상대가 우리 자신으로 적힌 행이 이만큼은 있어야 열이나 넣을 곳을 잘못 이은 것으로 본다 */
const SELF_FROM = 5;
const total = (m: Map<string, number>): number => [...m.values()].reduce((a, b) => a + b, 0);
/** 값을 따옴표로 묶어 늘어놓는다. 많으면 뒤를 줄인다 */
const quote = (list: string[]): string => `${list.slice(0, 4).map((v) => (v ? `'${v.slice(0, 30)}'` : '빈칸')).join(', ')}${list.length > 4 ? ` 등 ${int(list.length)}가지` : ''}`;
/** 조건 때문에 읽지 않은 값과 줄 수 */
const unreadText = (list: { value: string; n: number }[] | undefined, as: string): string => (list?.length ? ` ${josa(`${list.slice(0, 4).map((v) => `'${v.value.slice(0, 30)}' ${int(v.n)}줄`).join(', ')}${list.length > 4 ? ` 등 ${int(list.length)}가지 값의 ${int(list.reduce((n, v) => n + v.n, 0))}줄` : ''}`, '은', '는')} ${as ? `${as} ` : ''}읽지 않았습니다.` : '');

export function checkLoad(mart: Db, entity: string, s: LoadStats, today: string): LoadCheck[] {
  const t = s.table;
  const own = hasEntity(t);
  const scope = `${own ? 'x.entity_code = :e' : '1 = 1'}${s.src === undefined ? '' : ` AND x.${OWNER_COLUMN} IS :src`}`;
  const p = { e: entity, today, src: s.src ?? null };
  const count = (where: string): number => Number(mart.get<{ n: number }>(`SELECT count(*) AS n FROM ${t.name} x WHERE ${scope} AND ${where}`, p)?.n ?? 0);
  const out: LoadCheck[] = [];
  const add = (name: string, status: LoadCheck['status'], detail: string, ask?: LoadCheck['ask']) => out.push({ table: t.name, label: t.label, name, status, detail, ...(ask ? { ask } : {}) });

  // 다른 연결의 자료를 덮어쓰지 않는다. 넣지 않은 자료라 나머지는 볼 것이 없다
  if (s.clashes?.length) {
    const c = s.clashes[0];
    add('번호 겹침', '실패', `'${c.name}' 연결이 넣은 자료와 ${josa(keyLabel(t), '이', '가')} 같은 것이 ${int(s.clashes.reduce((n, x) => n + x.n, 0))}건 있어 덮어쓰지 않고 멈췄습니다(예: ${c.example}). 서로 다른 자료라면 열 맞추기에서 번호 앞에 붙일 글자를 정하고, 같은 자료라면 한쪽 연결에서 이 표를 받지 않게 해 주세요.`);
    return out;
  }

  if (s.once) {
    add('건수', '통과', s.staged ? `${int(s.read)}줄에서 ${t.label} ${int(s.staged)}가지를 찾아, 아직 없는 것만 더했습니다.` : `${josa(t.label, '을', '를')} 찾지 못했습니다.`);
    return out;
  }

  // 건수
  const skipped = total(s.skipped);
  const others = s.pairs ? '받지 않기로 한 전표나 다른 회사의 줄' : '다른 회사의 자료';
  const away = s.dropped - (s.orphans?.n ?? 0);
  const why = [...s.skipped].map(([k, n]) => `${k} ${int(n)}건`).join(', ');
  if (!s.read && s.mode === 'replace' && s.before.n) add('건수', '실패', `원천에서 한 건도 읽지 못했습니다. 지금 있는 ${int(s.before.n)}건을 지우지 않으려고 바꾸지 않았습니다. 조건과 회사 코드를 확인해 주세요.`);
  else if (s.expected != null && s.expected !== s.read) add('건수', '주의', `원천은 ${int(s.expected)}건이라고 했는데 ${int(s.read)}건을 읽었습니다. 읽는 동안 원천이 바뀌었을 수 있습니다.`);
  else if (s.read && s.read === away && s.mode === 'replace' && s.before.n) add('건수', '실패', `읽은 ${int(s.read)}건이 모두 다른 회사의 자료입니다. 회사 코드를 확인해 주세요.`);
  else add('건수', '통과', `${s.pairs ? `분개장 ${int(s.read)}줄을 전표 ${int(s.pairs.entries)}건으로 묶었습니다.${s.pairs.split ? ` 차변이나 대변이 여러 줄인 ${int(s.pairs.split)}건은 계정의 짝마다 나눠 모두 ${int(s.staged)}행으로 넣었습니다.` : ''}`
    : `원천 ${int(s.read)}건 가운데 ${int(s.staged)}건을 넣었습니다.`}${away ? ` ${others} ${int(away)}건은 뺐습니다.` : ''}${s.pairs?.empty ? ` 금액이 없는 전표 ${int(s.pairs.empty)}건은 뺐습니다.` : ''}${s.totals ? ` 합계 줄 ${int(s.totals)}건${s.amountTotals ? `(적힌 금액 ${won(s.amountTotals)})` : ''}은 뺐습니다.` : ''}${s.pairs?.overlap ? ` 여러 파일에 겹쳐 적힌 ${int(s.pairs.overlap)}줄은 한 번만 읽었습니다.` : s.repeats?.overlap ? ` 여러 파일에 겹쳐 적힌 ${int(s.repeats.overlap)}건은 한 번만 넣었습니다.` : ''}`);

  if (s.orphans) add('짝 없는 줄', s.orphans.n > (s.read - away) * FEW ? '실패' : '주의', `'${s.orphans.table}'에서 번호를 찾지 못한 줄이 ${int(s.orphans.n)}건 있어 넣지 않았습니다(예: ${s.orphans.example}). ${s.pairs ? '전표 머리' : '함께 읽는 자료'}가 적힌 파일을 빠뜨리지 않았는지, 두 표를 잇는 열이 맞는지 확인해 주세요.`);
  if (s.missed) add('놓친 자료', '주의', `새것을 가려낼 열의 값이 앞서 받은 것보다 앞이라 읽지 못한 자료가 ${int(s.missed)}건 있습니다. 마감 뒤에 앞 날짜로 넣은 거래일 수 있습니다. 처음부터 다시 받으면 들어옵니다.`, 'full');

  // 필수 값
  if (skipped) add('필수 값', skipped > (s.read - s.dropped - (s.totals ?? 0)) * MAX_SKIP ? '실패' : '주의', `꼭 있어야 하는 값이 비어 ${int(skipped)}건을 건너뛰었습니다(${why}).`);
  else if (s.read) add('필수 값', '통과', '꼭 있어야 하는 값이 모두 채워져 있습니다.');
  // 정해진 값이 있는 열은 아래 '모르는 값'에서 값마다 몇 건인지 알린다
  const coded = t.columns.filter((c) => c.enum).map((c) => `${c.label}의 변환표`);
  for (const [text, x] of [...s.issues].filter(([k, y]) => !y.noRate && !coded.some((c) => k.startsWith(c))).slice(0, 5)) add('값 읽기', '주의', `${text}. ${int(x.n)}건이며 예를 들면 '${x.example}'입니다.`);

  // 환율이 없으면 원화 금액이 비어 지표에서 빠진다. 절반이 넘으면 넣어도 쓸모가 없으므로 멈춘다
  const lost = [...s.issues.values()].filter((x) => x.noRate);
  if (lost.length) {
    // 원화 열이 여럿인 표는 한 행을 여러 번 세므로 통화마다 가장 많은 열의 건수만 더한다
    const by = new Map<string, number>();
    for (const x of lost) by.set(x.noRate!, Math.max(by.get(x.noRate!) ?? 0, x.n));
    const n = total(by);
    const names = [...by.keys()].join(', ');
    add('환율', n > s.staged * MAX_SKIP ? '실패' : '주의', `${names} 환율이 없어 원화 금액을 계산하지 못한 자료가 ${int(n)}건 있습니다${lost[0].example ? `(예: ${lost[0].example})` : ''}. '환율' 표를 먼저 받은 뒤 다시 수집해 주세요. 연월, 통화, 환율 세 열이 있는 엑셀을 올려도 됩니다.`);
  }
  if (t.name === 'fx_rates' && s.staged) {
    if (s.daily) add('달마다 하나', '통과', `한 달에 환율이 여러 줄이라 그달의 마지막 날 값만 넣고 ${int(s.daily)}건은 뺐습니다.`);
    const odd = s.oddRates ?? [];
    if (odd.length) {
      const [r] = odd;
      const [lo, hi] = rateRange(r.currency.toUpperCase())!;
      add('환율 단위', '실패', `${r.month} ${r.currency} 환율이 1${r.currency}에 ${dec(r.rate_krw, 4)}원으로 읽혔습니다. 보통 ${dec(lo, 2)}원에서 ${dec(hi, 2)}원 사이라 단위가 다른 것 같습니다${odd.length > 1 ? `(이런 환율 ${int(odd.length)}건)` : ''}. 열 맞추기에서 환율 단위를 확인해 주세요.`);
    }
  }

  // 회사 코드를 잘못 적으면 0건을 받아 놓고 모든 지표가 정상으로 보인다
  if (s.absent) {
    const { code, seen, more, wrong } = s.absent;
    const names = seen.map((c) => `'${c}'`).join(', ');
    const list = seen.length ? ` 원천에는 ${more ? `${names} 등 ${int(seen.length + more)}가지가` : josa(names, '이', '가')} 적혀 있습니다.` : '';
    if (wrong) add('회사 구분', '실패', `회사 코드 '${code}'의 자료가 한 건도 없습니다.${list} 연결 설정의 회사 코드를 고친 뒤 '맞춘 표 고치기'에서 '다시 맞추기'를 누르거나, 이 표를 열고 '받는 방식과 함께 읽는 표'에서 이 법인의 값을 골라 주세요.`);
    else add('회사 구분', '통과', `이 표에는 회사 코드 '${code}'의 자료가 없습니다.`);
  } else if (s.companies.size > 1) add('회사 구분', '실패', `한 표에 회사 코드 ${[...s.companies].slice(0, 4).map((c) => `'${c}'`).join(', ')} 자료가 섞여 있습니다. ${s.loose ?? "'맞춘 표 고치기'를 누르면 어느 값이 이 법인인지 한 번에 고를 수 있습니다."}`);
  else if (s.loose) add('회사 구분', '주의', s.loose);
  else if (s.filtered?.values.length && s.read) add('회사 구분', '통과', `${s.filtered.column} 열의 값이 ${quote(s.filtered.values)}인 자료만 읽었습니다.${unreadText(s.unread?.find((x) => x.column === s.filtered!.column)?.values.filter((v) => v.value), '다른 회사의 자료로 보고')}`);
  // 조건 때문에 읽지 않은 줄. 다른 회사의 것은 위에서 적었다. 읽지 않기로 확인한 값은 다시 묻지 않는다
  for (const x of s.unread ?? []) {
    const f = s.filters!.find((y) => y.column === x.column)!;
    const mine = x.column === s.filtered?.column;
    const ask = undecided(f, x, mine);
    const blank = ask.includes('') && x.values.find((v) => !v.value);
    const rest = x.values.filter((v) => v.value);
    const how = "'받는 방식과 함께 읽는 표'";
    if (blank) add(mine ? '회사가 빈 줄' : '읽지 않은 줄', '주의', `${x.column} 열이 빈 줄 ${int(blank.n)}건은 읽지 않았습니다. 이 법인의 자료면 ${how}에서 '빈칸'에도 표시하고, 아니면 '고른 값만 읽기'를 눌러 주세요.`);
    for (const { file, values } of x.none.filter((y) => y.values.some((v) => ask.includes(v)))) add('읽을 것이 없는 파일', '주의', `'${file}'에는 ${x.column} 열의 값이 ${quote(f.values)}인 줄이 한 건도 없습니다. 거기에는 ${josa(quote(values), '이', '가')} 적혀 있습니다. 이 법인의 자료면 ${how}에서 그 값에도 표시하고, 아니면 '고른 값만 읽기'를 눌러 주세요.`);
    if (mine) continue;
    const fresh = rest.filter((v) => ask.includes(v.value));
    if (fresh.length) add('읽지 않은 줄', '주의', `${x.column} 열의 값이 ${quote(f.values)}인 줄만 읽었습니다.${unreadText(fresh, '')} 받아야 할 자료면 ${how}에서 그 값에도 표시하고, 아니면 '고른 값만 읽기'를 눌러 주세요.`);
    else if (s.read) add('거르는 조건', '통과', `${x.column} 열의 값이 ${quote(f.values)}인 줄만 읽었습니다.${unreadText(rest, '')}`);
  }

  const again = s.repeats;
  const key = keyLabel(t);
  if (again?.restart) {
    const { n, example, where } = again.restart;
    const how = where === '파일' ? '파일마다 번호를 따로 매긴 것 같아' : where === '한 파일' ? '한 파일 안에서 번호를 여러 번 다시 매긴 것 같아' : '앞에 받은 자료와 번호가 겹쳐';
    add('다시 매긴 번호', '실패', `${josa(key, '은', '는')} 같은데 내용이 다른 자료가 ${int(n)}건 있습니다(예: ${example}). ${how} 덮어쓰지 않고 멈췄습니다. ${s.table.key.some((k) => canMake(t, k)) ? `열 맞추기에서 ${josa(key, '을', '를')} '내용으로 번호 지어 붙이기'로 바꿔 주세요.` : `원천에 겹치지 않는 번호가 있으면 그 열을 ${key}에 이어 주세요. 없으면 파일마다 연결을 따로 만들고 번호 앞에 붙일 글자를 다르게 정해 주세요.`}`);
    return out;
  }
  if (again?.lines) {
    const { how, rows, entries, mixed, divided, example } = again.lines;
    const what = how === 'once' ? `줄마다 한 건의 합계가 되풀이되어 있어 한 번씩만 세고 ${int(entries)}건으로 넣었습니다.`
      : how === 'voucher' ? `전표 ${int(entries)}건이 여러 줄로 적혀 있어 번호 뒤에 [1], [2]처럼 차례를 붙여 모두 넣었습니다.`
      : `한 건을 여러 줄로 나눠 적은 것으로 보고 금액과 수량을 더해 ${int(entries)}건으로 넣었습니다.${divided ? ` 그 가운데 ${int(divided)}건은 ${josa(t.columns.find((c) => c.name === LINED[t.name])!.label, '이', '가')} 줄마다 달라 번호 뒤에 -2를 붙여 나눴습니다.` : ''}${mixed ? ` 품목이나 단가가 여러 가지인 ${int(mixed)}건은 품목과 단가를 비워 두어, 단가를 견주는 지표에서 빠집니다.` : ''}`;
    // 몇 건만 그러면 잘못 적힌 번호일 수 있다
    add('번호가 같은 줄', how === 'voucher' || entries >= s.staged * LINES_USUAL ? '통과' : '주의', `${josa(key, '이', '가')} 같은 줄이 ${int(rows)}줄 있습니다(예: ${example}). ${what}`);
  }
  if (again?.monthly) add('나눠 적은 줄', '통과', `${josa(key, '이', '가')} 같은 ${int(again.monthly.rows)}줄은 ${again.monthly.why}으로 보고 금액을 더해 ${int(again.monthly.entries)}건으로 넣었습니다(예: ${again.monthly.example}).`);
  if (again?.dated) add('날마다 매긴 번호', '통과', `같은 전표번호가 다른 날짜에도 ${int(again.dated)}개 있어 번호 앞에 날짜를 붙였습니다.`);
  if (again?.cancels || again?.partial) add('카드 취소', '통과', [again.cancels ? `승인번호가 같은 취소 ${int(again.cancels)}건(${won(again.canceled)})을 앞의 승인과 짝지어 '취소'로 바꿨습니다.` : '', again.partial ? `일부만 취소한 ${int(again.partial)}건은 취소한 금액을 음수로 따로 넣었습니다.` : ''].filter(Boolean).join(' '));
  if (again?.changed) add('바뀐 자료', '주의', `${josa(key, '은', '는')} 같은데 내용이 고쳐진 자료가 ${int(again.changed)}건 있어 ${s.mode === 'append' ? '새로 받은 것' : '뒤 파일의 것'}으로 바꿨습니다(예: ${again.changedExample}).${t.name === 'payroll' ? " 고친 것이 아니라 급여와 상여처럼 따로 준 것이면 파일 이름에 '상여'라고 적거나 지급일을 이어 주세요. 그러면 더해서 넣습니다." : ''}`);
  if (again?.renamed) add('겹친 번호', '주의', `${josa(key, '은', '는')} 같은데 다른 거래로 보이는 자료 ${int(again.renamed)}건은 번호 뒤에 -2를 붙여 모두 넣었습니다(예: ${again.renamedExample}). 원천의 번호가 맞는지 확인해 주세요.`);
  // 절반 넘게 겹치면 번호가 아닌 열을 번호로 이은 것이다
  const twice = s.duplicates;
  if (twice > s.staged) add('열쇠 중복', '실패', `${josa(keyLabel(t), '이', '가')} 같은 자료가 많아 ${int(s.staged + s.duplicates)}건 가운데 ${int(s.staged)}건만 남습니다. ${keyLabel(t)}에 이은 원천 열이 맞는지 확인해 주세요.`);
  else if (twice) add('열쇠 중복', '주의', `${josa(keyLabel(t), '이', '가')} 같은 자료가 ${int(twice)}건 더 있어 마지막 것만 남겼습니다.`);
  else if (s.staged) add('열쇠 중복', '통과', '같은 번호로 두 번 들어온 자료가 없습니다.');

  if (s.pairs?.strange) add('차변과 대변의 구분', '실패', `금액은 있는데 차변인지 대변인지 알 수 없는 줄이 ${int(s.pairs.strange)}건 있습니다(적힌 값: ${[...s.pairs.strangeWords].map((v) => `'${v}'`).join(', ')}). '받는 방식과 함께 읽는 표'의 '차변 줄과 대변 줄 묶기'에서 차변을 뜻하는 값과 대변을 뜻하는 값에 적어 주세요.`);
  if (s.pairs?.mixed) add('날짜가 섞인 전표', s.pairs.mixed > s.pairs.entries * FEW ? '실패' : '주의', `전표번호는 같은데 날짜가 다른 줄이 한 전표로 묶인 것이 ${int(s.pairs.mixed)}건 있습니다(예: ${s.pairs.mixedExample}). 번호를 날마다나 달마다 다시 매긴 자료로 보입니다. '받는 방식과 함께 읽는 표'의 '차변 줄과 대변 줄 묶기'에서 '번호가 겹치면 함께 볼 열'에 전표일자를 골라 주세요.`);
  if (!s.staged) {
    // 읽기는 했는데 넣을 것이 하나도 없으면 표나 열을 잘못 이은 것이다. 다른 회사의 것뿐일 때는 위에서 알렸다
    if (s.read && !s.later && !s.absent && !out.some((c) => c.status === '실패')) add('넣은 자료', s.mode === 'replace' && s.before.n ? '실패' : '주의', `읽은 ${int(s.read)}건 가운데 넣을 수 있는 자료가 하나도 없습니다. 원천의 표와 열을 맞게 이었는지 확인해 주세요.`);
    return out;
  }

  if (s.made) add('번호', '통과', `날짜와 금액, 상대로 ${josa(key, '을', '를')} 지어 붙였습니다. 같은 자료를 다시 받아도 번호가 같습니다.`);
  // 겹친 날의 거래가 통째로 같으면 같은 자료를 다시 내려받은 것이다. 몇 건만 같으면 사람이 봐야 한다
  if (s.made && again?.overlap && ((again.close ?? 0) < CLOSE || again.overlap < CLOSE_FROM)) add('겹친 거래', '주의', `날짜와 금액, 상대가 모두 같은 거래가 여러 파일에 ${int(again.overlap)}건 있어 같은 거래로 보고 한 번만 넣었습니다. 서로 다른 거래라면 파일마다 연결을 따로 만들어 주세요.`);
  if (again?.apart) add('겹친 거래', '통과', `날짜와 금액, 상대가 같은 거래 ${int(again.apart)}건이 다른 파일에도 있지만, 그날의 나머지 거래가 달라 다른 계좌의 거래로 보고 모두 넣었습니다.`);
  if (s.self && s.self.n >= SELF_FROM && s.self.n >= s.self.of * MAX_SKIP) {
    if (t.name === 'payments') add('받는 곳', '실패', `받는 곳이 이 법인('${s.self.name}')으로 적힌 자료가 ${int(s.self.n)}건입니다. 거래처에서 받은 돈을 지급으로 이은 것 같습니다. 맞춘 표에서 넣을 곳을 확인해 주세요.`);
    else add('거래 상대', '주의', `거래 상대가 이 법인('${s.self.name}')으로 적힌 자료가 ${int(s.self.n)}건입니다. 상대가 아니라 우리 계좌의 예금주를 이은 것 같습니다. 열 맞추기에서 상대의 이름이 적힌 열을 골라 주세요.`);
  }
  // 카드도 가맹점도 사용자도 모르는 카드 사용은 은행 거래처럼 다른 자료를 잘못 이은 것이다
  if (t.name === 'card_transactions' && !count("(x.card_id <> '' OR x.merchant_name <> '' OR x.emp_id <> '')")) add('카드 자료', '실패', '카드번호, 가맹점, 사용자가 모두 비어 있어 카드 사용 내역으로 볼 수 없습니다. 은행 거래처럼 다른 자료라면 맞춘 표에서 넣을 곳을 바꿔 주세요.');

  // 금액 합계
  if (t.columns.some((c) => c.name === 'amount_krw')) {
    const gap = s.amountRead - s.amountLoaded;
    if (Math.abs(gap) > Math.max(1, Math.abs(s.amountRead) * 1e-6)) add('금액 합계', '주의', `원천 합계는 ${won(s.amountRead)}인데 넣은 자료는 ${won(s.amountLoaded)}입니다. 건너뛰거나 겹친 자료를 확인해 주세요.`);
    else add('금액 합계', '통과', `${again?.amount ? '되풀이해 적힌 금액을 한 번만 세면 ' : ''}원천과 넣은 자료의 합계가 ${won(s.amountLoaded)}으로 같습니다.`);
    const empty = count('x.amount_krw IS NULL');
    if (empty && !lost.length) add('원화 금액', '주의', `원화 금액이 비어 있는 자료가 ${int(empty)}건 있습니다. 금액을 견주는 지표에서 빠집니다.`);
  }

  // 표 위에 적힌 단위
  if (s.units) {
    const { used, files } = s.units;
    const say = (n: number): string => (n === 1 ? '원 단위' : `${int(n)} 단위`);
    const odd = files.find((f) => f.unit !== files[0].unit);
    if (odd) add('금액 단위', '실패', `파일마다 금액 단위가 다릅니다. ${josa(`'${files[0].name}'`, '은', '는')} ${say(files[0].unit)}인데 ${josa(`'${odd.name}'`, '은', '는')} ${odd.unit === 1 ? '단위가 적혀 있지 않습니다' : `${say(odd.unit)}입니다`}. 단위를 맞춰 다시 올리거나, 단위가 다른 파일은 연결을 따로 만들어 주세요.`);
    else if (files[0].unit === used) add('금액 단위', '통과', `표 위에 ${josa(say(used), '이라고', '라고')} 적혀 있어 금액에 ${int(used)}을 곱해 넣었습니다.`);
    else add('금액 단위', '주의', `표 위에는 ${josa(say(files[0].unit), '이라고', '라고')} 적혀 있는데 금액에 ${used === 1 ? '아무것도 곱하지 않았습니다' : `${int(used)}을 곱했습니다`}. 열 맞추기에서 금액의 '원천에 적힌 단위'를 확인해 주세요.`);
  }

  // 원화로 바꾸지 않은 금액
  if (s.asIs?.length) add('원화 금액', '주의', `이 법인의 통화는 원화가 아닌데 ${josa(s.asIs.join(', '), '을', '를')} 환율 없이 그대로 넣었습니다. 원천의 금액이 현지 통화라면 열 맞추기에서 '환율로 원화 계산'을 골라 주세요.`);
  if (['amount', 'currency', 'amount_krw'].every((n) => t.columns.some((c) => c.name === n))) {
    const foreign = count("x.currency <> 'KRW' AND x.amount <> 0");
    const same = foreign ? count("x.currency <> 'KRW' AND x.amount <> 0 AND x.amount = x.amount_krw") : 0;
    // 1통화가 꼭 1원인 통화는 없다. 절반이 넘으면 열을 잘못 이은 것이다
    if (same) add('외화와 원화', same > foreign * MAX_SKIP ? '실패' : '주의', `외화 거래인데 거래 금액과 원화 금액이 똑같은 자료가 ${int(same)}건 있습니다. 환율을 곱하지 않은 금액입니다. 열 맞추기에서 원화 금액을 '환율로 원화 계산'으로 바꿔 주세요.`);
  }

  // 이전 수집과 비교
  if ((s.mode === 'replace' || s.span) && own && s.before.n) {
    const diff = (s.staged - s.before.n) / s.before.n;
    if (s.before.n >= DROP_FROM && s.staged < s.before.n * DROP_TO && !s.allowDrop) add('이전 수집과 비교', '실패', `이 연결이 넣어 둔 ${int(s.before.n)}건이 ${int(s.staged)}건으로 크게 줄어 바꾸지 않고 멈췄습니다. 원천의 표와 조건이 맞는지 확인해 주세요. 줄어든 것이 맞으면 줄어든 자료로 바꿀 수 있습니다.`, 'drop');
    else if (Math.abs(diff) > 0.3 && Math.abs(s.staged - s.before.n) >= 10) add('이전 수집과 비교', '주의', `이전 ${int(s.before.n)}건에서 ${int(s.staged)}건으로 ${Math.round(Math.abs(diff) * 100)}% ${diff > 0 ? '늘었습니다' : '줄었습니다'}. 기간이나 조건이 바뀌지 않았는지 확인해 주세요.`);
    else add('이전 수집과 비교', '통과', `이전 ${int(s.before.n)}건과 크게 다르지 않습니다.`);
  }

  // 날짜와 시각. 날짜가 통째로 비면 지표가 말없이 0건이 되고, 시각이 없으면 모든 거래가 0시에 일어난 것처럼 들어온다
  const dc = t.columns.find((c) => c.name === t.dateColumn);
  const group = (s.dots ?? []).filter((x) => x.sure && x.grouped).map((x) => x.label);
  if (group.length) add('숫자의 점', '통과', `${group.join(', ')}의 점은 천 단위를 나눈 것으로 읽었습니다('500.000'은 500,000).`);
  for (const x of s.dots ?? []) if (!x.sure) add('숫자의 점', '주의', `${x.label}의 값이 '500.000'처럼 점 뒤가 모두 세 자리여서 천 단위인지 소수점인지 값만 봐서는 알 수 없습니다. ${x.grouped ? '천 단위를 나눈 점으로' : '소수점으로'} 읽었습니다. 다르면 열 맞추기에서 그 열의 '점의 뜻'을 골라 주세요.`);
  for (const x of s.orders ?? []) add('날짜 순서', '주의', `${x.label}에 적힌 ${josa(`'${x.example}'`, '은', '는')} 어느 것이 월인지 값만 봐서는 알 수 없어 ${x.order} 순서로 읽었습니다. 다르면 열 맞추기에서 순서를 골라 주세요.`);
  if (dc && !count(`x.${dc.name} <> ''`)) add('날짜', '주의', `${josa(dc.label, '이', '가')} 한 건도 없습니다. 날짜가 없어 기간을 보는 지표가 이 자료를 보지 못합니다. 원천에 날짜가 있으면 열 맞추기에서 이어 주세요.`);
  const clock = CLOCK[t.name];
  if (clock) {
    const [all, bare] = [`x.${clock.column} <> ''`, `substr(x.${clock.column}, 12) <= '00:00:00'`].map(count);
    if (all >= CLOCK_FROM && bare >= all * CLOCK_SHARE) add('시각', '주의', `시각이 없는 자료가 ${int(bare)}건입니다. ${clock.then}. 원천에 시각이 따로 있으면 열 맞추기에서 이어 주세요.`);
  }

  // 미래 날짜
  if (dc && t.name !== 'holidays') {
    const future = count(dc.type === 'month' ? `x.${dc.name} > substr(:today, 1, 7)` : `substr(x.${dc.name}, 1, 10) > :today`);
    if (future) add('미래 날짜', '주의', `${josa(dc.label, '이', '가')} 오늘보다 뒤인 자료가 ${int(future)}건 있습니다.`);
  }

  // 정해진 값
  for (const c of t.columns) {
    if (!c.enum || c.name === 'entity_code') continue;
    const odd = mart.all<{ v: string; n: number }>(`SELECT x.${c.name} AS v, count(*) AS n FROM ${t.name} x WHERE ${scope} AND x.${c.name} IS NOT NULL AND x.${c.name} NOT IN (SELECT value FROM json_each(:list)) GROUP BY 1 ORDER BY 2 DESC LIMIT 4`, { ...p, list: JSON.stringify([...c.enum, ...(s.kept?.[c.name] ?? [])]) });
    if (odd.length) add('모르는 값', '주의', `${c.label}에 모르는 값이 있습니다(${odd.map((o) => `'${o.v}' ${int(o.n)}건`).join(', ')}). 이 열을 보는 지표가 엉뚱하게 셀 수 있으니 열 맞추기에서 ${c.enum.slice(0, 4).join(', ')} 같은 값에 이어 주세요. 맞는 것이 없으면 '이 가운데 없음'을 고르시면 됩니다.`);
  }

  // 차변과 대변
  if (s.pairs?.off) add('차변과 대변의 합계', s.pairs.off > s.pairs.entries * MAX_SKIP && s.pairs.off >= OFF_FROM ? '실패' : '주의', `차변 합계와 대변 합계가 다른 전표가 ${int(s.pairs.off)}건 있습니다(예: ${s.pairs.example}). 빠진 줄이 없는지, 한 전표를 알아보는 열이 맞는지 확인해 주세요.`);
  else if (s.pairs) add('차변과 대변의 합계', '통과', '전표마다 차변 합계와 대변 합계가 같습니다.');
  if (t.name === 'journal_entries') {
    const bad = count('(x.account_debit IS NULL OR x.account_credit IS NULL OR x.amount_krw IS NULL)');
    add('차변과 대변', bad ? '주의' : '통과', bad ? `차변이나 대변 계정, 금액이 비어 있는 전표가 ${int(bad)}건 있습니다.` : '모든 전표에 차변과 대변 계정, 금액이 있습니다.');
  }
  return out;
}

/** 다른 표를 가리키는 번호가 실제로 있는지. 모든 표를 넣은 뒤에 본다 */
export function checkRefs(mart: Db, entity: string, t: TableDef): LoadCheck[] {
  const broken: string[] = [];
  let looked = 0;
  for (const c of t.columns) {
    if (!c.ref || c.name === 'entity_code') continue;
    const [name, col] = c.ref.split('.');
    const to = TABLE[name];
    const scope = hasEntity(to) && name !== 'entities' ? 'y.entity_code = :e' : '1 = 1';
    // 가리키는 표를 아직 수집하지 않았으면 견줄 것이 없다
    if (name === t.name || !mart.get(`SELECT 1 AS x FROM ${name} y WHERE ${scope} LIMIT 1`, { e: entity })) continue;
    looked += 1;
    const r = mart.get<{ n: number; v: string }>(`SELECT count(*) AS n, min(x.${c.name}) AS v FROM ${t.name} x WHERE x.entity_code = :e AND x.${c.name} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${name} y WHERE ${scope} AND y.${col} = x.${c.name})`, { e: entity });
    if (r?.n) broken.push(`${to.label}에 없는 ${c.label} ${int(r.n)}건(예: ${r.v})`);
  }
  if (!looked) return [];
  return [{ table: t.name, label: t.label, name: '이어진 자료', status: broken.length ? '주의' : '통과', detail: broken.length ? `${broken.slice(0, 4).join(', ')}이 있습니다.` : '다른 표를 가리키는 번호가 모두 실제로 있습니다.' }];
}

const keyLabel = (t: TableDef): string => {
  const names = t.key.filter((k) => k !== 'entity_code').map((k) => t.columns.find((c) => c.name === k)!.label);
  return names.join(', ');
};

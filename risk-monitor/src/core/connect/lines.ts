// 분개장처럼 전표 한 건이 차변 줄과 대변 줄로 나뉜 자료를 전표마다 묶어 차변과 대변의 짝으로 만든다.
// 짝으로 나눠도 전표의 합계와 계정마다의 합계는 원천과 같다.
import type { ColumnMapping, LinePair, SourceColumn, SourceRow, SourceValue, TableMapping } from './types.ts';
import type { Getter } from './transform.ts';
import { TABLE } from '../dict/tables.ts';
import { pairNo } from '../dict/voucher.ts';
import { aliasesOf } from './aliases.ts';
import { saysWon, unitOf } from './fx.ts';
import { plainName } from './names.ts';
import { endsTotal, parseNumber, toText } from './parse.ts';

/** 짝지은 행에서 '차변.계정코드'는 차변 줄의, '대변.계정코드'는 대변 줄의 계정코드다. 앞말이 없는 열은 차변 줄, 대변 줄, 전표의 첫 줄 순서로 찾은 값이다 */
export const DEBIT = '차변.';
export const CREDIT = '대변.';
/** 짝지어 나눈 금액 */
export const PAIR_AMOUNT = '짝.금액';
/** 전표번호. 짝이 여럿이면 뒤에 '[2]'처럼 몇 번째 짝인지 붙는다 */
export const PAIR_NO = '짝.번호';

/** 가리키는 이름에서 원천의 열 이름만. 짝지으며 만든 값이면 null */
export const lineColumn = (name: string): string | null => (name === PAIR_AMOUNT || name === PAIR_NO ? null : name.startsWith(DEBIT) || name.startsWith(CREDIT) ? name.slice(DEBIT.length) : name);
/** 짝지어야 생기는 이름인지 */
export const isPaired = (name: string): boolean => lineColumn(name) !== name;
/** 짝지으려고 읽어야 하는 열 */
export const pairColumns = (p: LinePair): string[] => [...new Set([...p.entry, p.debit, p.credit, ...(p.side ? [p.side.column] : [])])];

/** 묶을 때 정해진 열에만 넣을 수 있는 이름. 줄마다 다른 원천 열을 넣으면 전표의 번호와 금액이 어긋난다 */
const MADE: Record<string, string> = { je_no: PAIR_NO, amount_krw: PAIR_AMOUNT, account_debit: DEBIT, account_credit: CREDIT };
/** 이 열에 넣을 수 있는 이름인지. 정리일처럼 한쪽 줄의 값을 콕 집어 넣는 열도 있다 */
export const canHold = (m: TableMapping, column: string, name: string): boolean => (!m.pair ? !isPaired(name) : MADE[column] ? name.startsWith(MADE[column]) : lineColumn(name) != null);
/** 고르는 목록에 보일 이름인지. 묶을 때 정해지는 열이 아니면 원천의 열 이름만 보여 목록이 길어지지 않게 한다 */
export const offers = (m: TableMapping, column: string, name: string): boolean => canHold(m, column, name) && (!!MADE[column] || !isPaired(name));

/**
 * 차대 구분에 적는 말. 앞이 차변, 뒤가 대변이다. 더존은 결산 전표를 '결차', '결대'로 적고, 번호로는 1 출금, 2 입금, 3 차변, 4 대변, 5 결산차변, 6 결산대변이다.
 * 출금전표는 차변 계정만, 입금전표는 대변 계정만 적은 것이다
 */
const SIDES: [RegExp, RegExp] = [/^(차변?|결차|결산차변?|출금|debit|dr?|s|借方?|nợ|[135])$/i, /^(대변?|결대|결산대변?|입금|credit|cr?|h|[贷貸]方?|có|[246])$/i];
/** 이 말이 차변을 뜻하면 0, 대변을 뜻하면 1. '3.차변'처럼 번호를 앞에 단 것도 읽는다 */
export function sideOf(v: string): 0 | 1 | undefined {
  const s = v.replace(/^\d+\s*[.:)\-]\s*(?=\D)/, '').replace(/\s|\(.*?\)/g, '');
  return SIDES[0].test(s) ? 0 : SIDES[1].test(s) ? 1 : undefined;
}
/** 값을 보니 차대 구분이면 차변을 뜻하는 값과 대변을 뜻하는 값. worded면 '차'와 '대'가 글자로 적힌 것만 본다 */
export function sidesIn(values: string[] | undefined, worded = false): [string, string] | undefined {
  if (!values?.length || values.some((v) => sideOf(v) === undefined)) return undefined;
  const [d, c] = ([0, 1] as const).map((s) => values.filter((v) => sideOf(v) === s));
  if (worded) return d.some((v) => /차/.test(v)) && c.some((v) => /대/.test(v)) ? [d.join(', '), c.join(', ')] : undefined;
  return [d.join(', ') || other(c[0]), c.join(', ') || other(d[0])];
}
/** 한쪽 값만 보였을 때 나머지 쪽의 값. S의 짝은 H이고 1의 짝은 2다 */
const TWINS: [string, string][] = [['S', 'H'], ['DR', 'CR'], ['D', 'C'], ['차변', '대변'], ['차', '대'], ['1', '2'], ['3', '4'], ['5', '6'], ['Debit', 'Credit'], ['출금', '입금'], ['借', '贷']];
const other = (v: string): string => { const t = TWINS.find((p) => p.some((x) => x.toLowerCase() === v.toLowerCase())); return t ? t[sideOf(v) === 0 ? 1 : 0] : sideOf(v) === 0 ? '대변' : '차변'; };
/** 쉼표로 이은 값 */
export const wordsOf = (text: string): string[] => text.split(',').map((x) => x.trim()).filter(Boolean);
/** 묶은 금액을 넣는 방법. 법인 통화가 원화가 아니고 열 이름에도 원화라고 적혀 있지 않으면 환율을 곱한다 */
export function pairedAmount(c: { name: string; label?: string; unit?: number }, currency: string): Partial<ColumnMapping> {
  const factor = unitOf(c);
  return { ...(currency === 'KRW' || saysWon(c.name, c.label) ? {} : { transform: 'fx_krw' as const }), ...(factor ? { factor } : {}) };
}

/** 매핑을 묶어 읽는 것으로 바꾼다. 금액과 차대 구분처럼 묶는 데 쓴 열은 다른 자리에서 뺀다 */
export function pairUp(m: TableMapping, pair: LinePair, account: [string, string], amount: Partial<ColumnMapping> = {}, sure?: number): TableMapping {
  const spent = new Set([pair.debit, pair.credit, pair.side?.column, ...account]);
  const by = sure == null ? {} : { confidence: sure };
  const columns: Record<string, ColumnMapping> = Object.fromEntries(Object.entries(m.columns).filter(([, x]) => !x.from?.some((f) => spent.has(f))));
  columns.je_no = { from: [PAIR_NO], transform: 'trim', ...by };
  columns.account_debit = { from: [DEBIT + account[0]], transform: 'trim', ...by };
  columns.account_credit = { from: [CREDIT + account[1]], transform: 'trim', ...by };
  columns.amount_krw = { from: [PAIR_AMOUNT], transform: 'number', ...by, ...amount };
  return { ...m, pair, columns: Object.fromEntries(TABLE.journal_entries.columns.flatMap((c) => (columns[c.name] ? [[c.name, columns[c.name]]] : []))) };
}
/** 묶지 않고 한 줄을 한 건으로 읽는 것으로 되돌린다 */
export function pairOff(m: TableMapping): TableMapping {
  const { pair, ...rest } = m;
  const columns = Object.fromEntries(Object.entries(m.columns).filter(([, x]) => !x.from?.some(isPaired)));
  const names = aliasesOf('journal_entries', 'je_no').map(plainName);
  const no = pair?.entry.find((f) => names.includes(plainName(f))) ?? pair?.entry.find((f) => f !== m.columns.posting_date?.from?.[0]);
  return { ...rest, columns: { ...columns, ...(no ? { je_no: { from: [no], transform: 'trim' as const } } : {}) } };
}

export interface PairStats {
  /** 묶은 전표 수 */
  entries: number;
  /** 짝이 둘 이상인 전표 */
  split: number;
  /** 차변과 대변의 합계가 다른 전표 */
  off: number;
  example: string;
  /** 금액이 적힌 줄이 하나도 없는 전표 */
  empty: number;
  /** 줄마다 전기일이 다른 전표. 달마다 번호를 다시 매긴 파일을 날짜 없이 묶은 것이다 */
  mixed: number;
  mixedExample: string;
  /** 금액은 있는데 차변인지 대변인지 알 수 없어 넣지 못한 줄과 거기 적힌 값 */
  strange: number;
  strangeWords: Set<string>;
  /** 소계나 합계라서 뺀 줄 */
  totals: number;
  /** 앞의 파일에도 적혀 있어 다시 세지 않은 줄 */
  overlap: number;
}
export const pairStats = (): PairStats => ({ entries: 0, split: 0, off: 0, example: '', empty: 0, mixed: 0, mixedExample: '', strange: 0, strangeWords: new Set(), totals: 0, overlap: 0 });

export interface RowPart {
  rows: Getter[]; mains: SourceRow[]; read: number; dropped: number;
  /** 이어 읽는 표 가운데 몇 번째의 행인지 */
  at: number;
  /** 뺀 줄 가운데, 함께 읽는 표(전표 머리)에 번호가 아예 없는 줄. 다른 회사의 것이 아니라 파일이 빠진 것이다 */
  orphans?: { n: number; example: string; table: string };
}

interface Line { get: Getter; main: SourceRow; amount: number | null }
interface Entry { no: string; /** 줄에 적힌 전기일 */ days: Set<string>; debits: Line[]; credits: Line[]; first: Line; /** 같은 줄이 파일마다 몇 번 적혔는지 */ met: Map<string, { at: number; now: number; most: number }> }
interface Pair { debit?: Line; credit?: Line; amount: number | null }

const blank = (v: SourceValue | undefined): boolean => toText(v) == null;
/** 번호 앞에 붙이는 날짜는 20261201처럼 줄여 적는다 */
const compact = (s: string): string => { const d = /^(\d{4})\D(\d{1,2})\D(\d{1,2})(?!\d)/.exec(s); return d ? d[1] + d[2].padStart(2, '0') + d[3].padStart(2, '0') : s; };
/** 0.1을 여러 번 더하고 빼며 생기는 꼬리를 자른다 */
const tidy = (n: number): number => Number(n.toPrecision(15));
const same = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(0.005, Math.abs(a) * 1e-9);
const sum = (list: Line[]): number => list.reduce((a, l) => a + (l.amount ?? 0), 0);

/** 차변 줄과 대변 줄을 짝짓는다. 금액이 같은 줄끼리 먼저 잇고, 나머지는 적힌 순서대로 금액을 나눠 잇는다 */
export function pairsOf(debits: Line[], credits: Line[]): Pair[] {
  const some = (l: Line) => l.amount != null && l.amount !== 0;
  if (![...debits, ...credits].some(some)) return debits.length + credits.length ? [{ debit: debits[0], credit: credits[0], amount: (debits[0] ?? credits[0]).amount }] : [];
  // 전표를 통째로 음수로 적은 취소 전표는 계정을 그대로 두고 금액만 음수로 둔다
  const minus = [...debits, ...credits].every((l) => !some(l) || l.amount! < 0);
  const flip = (l: Line): Line => ({ ...l, amount: -l.amount! });
  const pick = (own: Line[], other: Line[]) => (minus ? own.filter(some).map(flip) : [...own.filter((l) => l.amount! > 0), ...other.filter((l) => l.amount! < 0).map(flip)]);
  const left = [pick(debits, credits), pick(credits, debits)].map((list, side) => list.map((l, at) => ({ l, at, side, rest: l.amount! })));
  const out: (Pair & { a: number; b: number })[] = [];
  const join = (d: typeof left[0][0] | undefined, c: typeof left[0][0] | undefined, amount: number) => { out.push({ debit: d?.l, credit: c?.l, amount: tidy(minus ? -amount : amount), a: d?.at ?? Infinity, b: c?.at ?? Infinity }); };
  const cents = (n: number) => Math.round(n * 100);
  const byAmount = new Map<number, typeof left[0]>();
  for (const c of left[1]) byAmount.set(cents(c.rest), [...(byAmount.get(cents(c.rest)) ?? []), c]);
  for (const d of left[0]) {
    const c = byAmount.get(cents(d.rest))?.shift();
    if (c) { join(d, c, d.rest); d.rest = 0; c.rest = 0; }
  }
  const [ds, cs] = left.map((list) => list.filter((x) => x.rest > 0));
  let [i, j] = [0, 0];
  while (i < ds.length && j < cs.length) {
    const [d, c] = [ds[i], cs[j]];
    const n = same(d.rest, c.rest) ? Math.max(d.rest, c.rest) : Math.min(d.rest, c.rest);
    join(d, c, n);
    for (const x of [d, c]) { x.rest = tidy(x.rest - n); if (x.rest <= 0.005) x.rest = 0; }
    if (!d.rest) i += 1;
    if (!c.rest) j += 1;
  }
  // 차변과 대변이 맞지 않는 전표도 금액을 버리지 않고 한쪽 계정을 비워 둔다
  for (const d of ds.slice(i)) join(d, undefined, d.rest);
  for (const c of cs.slice(j)) join(undefined, c, c.rest);
  return out.sort((x, y) => x.a - y.a || x.b - y.b).map(({ debit, credit, amount }) => ({ debit, credit, amount }));
}

/** 정한 값과, 정하지 않은 값도 뜻으로 읽어도 되는지. 차변에 H를 적어 두었으면 이 원천은 우리가 아는 말과 반대로 쓰는 것이라 뜻으로 읽지 않는다 */
const sideWords = (() => {
  const met = new WeakMap<object, { debit: Set<string>; credit: Set<string>; trust: boolean }>();
  return (side: NonNullable<LinePair['side']>) => {
    let x = met.get(side);
    if (!x) { const [d, c] = [wordsOf(side.debit), wordsOf(side.credit)]; x = { debit: new Set(d), credit: new Set(c), trust: d.every((v) => sideOf(v) !== 1) && c.every((v) => sideOf(v) !== 0) }; met.set(side, x); }
    return x;
  };
})();

/** 차변 줄인지 대변 줄인지와 금액. 둘 다 적힌 줄은 양쪽에 넣는다 */
export function sidesOf(get: Getter, p: Omit<LinePair, 'entry'>): { debit?: number | null; credit?: number | null } {
  const n = (f: string): number | null => parseNumber(get(f)) ?? null;
  const s = p.side && toText(get(p.side.column));
  if (s != null) {
    const words = sideWords(p.side!);
    const at = words.debit.has(s) ? 0 : words.credit.has(s) ? 1 : words.trust ? sideOf(s) : undefined;
    if (at === 0) return { debit: n(p.debit) };
    if (at === 1) return { credit: n(p.credit) };
  }
  if (p.debit === p.credit) {
    // 구분이 없는 한 열이면 차변은 양수, 대변은 음수로 적은 것이다
    const v = p.side ? null : n(p.debit);
    return !v ? {} : v > 0 ? { debit: v } : { credit: -v };
  }
  const [d, c] = [n(p.debit), n(p.credit)];
  return { ...(d ? { debit: d } : {}), ...(c ? { credit: c } : {}) };
}

const PIECE = 2000;

/** 줄을 모두 읽어 전표마다 묶은 뒤, 짝마다 한 행으로 돌려준다. 원천이 전표 순서로 정렬돼 있지 않아도 된다 */
export async function* pairLines(parts: AsyncIterable<RowPart>, m: TableMapping, stats: PairStats, limit?: number): AsyncGenerator<RowPart> {
  const p = m.pair!;
  // 번호와 날짜를 전표의 첫 줄에만 적는 엑셀이 많다
  const down = p.down ? [...new Set([...p.entry, ...(m.columns.posting_date?.from ?? [])])] : [];
  const accounts = [m.columns.account_debit, m.columns.account_credit].flatMap((x) => (x?.from ?? []).map((f) => lineColumn(f)).filter((f): f is string => f != null));
  const above = new Map<string, SourceValue>();
  const entries = new Map<string, Entry>();
  // 날짜가 전표 머리에 따로 있거나 이미 날짜까지 보고 묶으면 섞일 일이 없다
  const date = m.columns.posting_date?.from?.find((f) => !p.entry.includes(f) && !(m.lookups ?? []).some((l) => f.startsWith(`${l.as ?? l.source}.`)));
  const dayOf = (get: Getter): string | null => toText(get(date!))?.slice(0, 10) ?? null;
  const loose: { get: Getter; main: SourceRow }[] = [];
  let read = 0;
  let last = '';
  for await (const part of parts) {
    read += part.read;
    for (const [i, raw] of part.rows.entries()) {
      const main = part.mains[i];
      const nowhere = accounts.every((f) => blank(raw(f)) || endsTotal(raw(f)));
      if (nowhere && Object.values(main).some(endsTotal)) { stats.totals += 1; continue; }
      let get = raw;
      if (down.length) {
        const kept = new Map<string, SourceValue>();
        for (const f of down) { const v = raw(f); if (!blank(v)) above.set(f, v!); else if (!nowhere && above.has(f)) kept.set(f, above.get(f)!); }
        if (kept.size) get = (name) => (kept.has(name) ? kept.get(name) : raw(name));
      }
      const key = p.entry.map((f) => toText(get(f)));
      if (key.some((v) => v == null)) { loose.push({ get: () => null, main }); continue; }
      const id = key.join('\u0001');
      let e = entries.get(id);
      const day = date ? dayOf(get) : null;
      if (!e) { e = { no: key.map((v) => compact(v!)).join('-'), days: new Set(), debits: [], credits: [], first: { get, main, amount: null }, met: new Map() }; entries.set(id, e); }
      last = id;
      const s = sidesOf(get, p);
      if (s.debit === undefined && s.credit === undefined && p.side && parseNumber(get(p.debit))) {
        // 계정도 구분도 없이 금액만 있는 줄은 이름을 적지 않은 합계다
        if (nowhere) { stats.totals += 1; continue; }
        stats.strange += 1;
        if (stats.strangeWords.size < 4) stats.strangeWords.add(toText(get(p.side.column)) ?? '빈칸');
      }
      if (day) e.days.add(day);
      if (m.more?.length) {
        // 12월 파일에 11월 전표까지 들어 있으면 같은 줄이 두 파일에 다 있다. 앞의 파일에 이미 있던 줄은 다시 세지 않는다
        const same = JSON.stringify([accounts.map((f) => toText(get(f))), s.debit, s.credit]);
        const hit = e.met.get(same) ?? { at: part.at, now: 0, most: 0 };
        if (hit.at !== part.at) { hit.most = Math.max(hit.most, hit.now); hit.now = 0; hit.at = part.at; }
        hit.now += 1;
        e.met.set(same, hit);
        if (hit.now <= hit.most) { stats.overlap += 1; continue; }
      }
      if (s.debit !== undefined) e.debits.push({ get, main, amount: s.debit });
      if (s.credit !== undefined) e.credits.push({ get, main, amount: s.credit });
    }
    yield { ...part, rows: [], mains: [] };
  }
  // 앞부분만 읽는 미리 보기에서는 끝에서 잘린 전표를 뺀다
  if (limit && read >= limit && entries.size > 1) entries.delete(last);

  let out: RowPart = { rows: [], mains: [], read: 0, dropped: 0, at: 0 };
  for (const x of loose) { out.rows.push(x.get); out.mains.push(x.main); }
  for (const e of entries.values()) {
    const pairs = pairsOf(e.debits, e.credits);
    if (!pairs.length) { stats.empty += 1; continue; }
    stats.entries += 1;
    if (pairs.length > 1) stats.split += 1;
    if (!same(sum(e.debits), sum(e.credits))) { stats.off += 1; stats.example ||= e.no; }
    // 날짜마다 차변과 대변이 맞으면 서로 다른 전표가 한 번호로 묶인 것이다. 증빙일자처럼 줄마다 다른 날짜면 날짜로 나눴을 때 맞지 않는다
    else if (e.days.size > 1 && [...e.days].every((d) => same(...[e.debits, e.credits].map((list) => sum(list.filter((l) => dayOf(l.get) === d))) as [number, number]))) { stats.mixed += 1; stats.mixedExample ||= `${e.no} ${[...e.days].slice(0, 2).join(', ')}`; }
    for (const [i, { debit, credit, amount }] of pairs.entries()) {
      const no = pairNo(e.no, pairs.length > 1 ? i + 1 : undefined);
      out.rows.push((name) => {
        if (name === PAIR_AMOUNT) return amount;
        if (name === PAIR_NO) return no;
        if (name.startsWith(DEBIT)) return debit?.get(name.slice(DEBIT.length)) ?? null;
        if (name.startsWith(CREDIT)) return credit?.get(name.slice(CREDIT.length)) ?? null;
        const seen = [debit, credit, e.first].flatMap((l) => (l ? [l.get(name)] : []));
        // 빈 글자와 빈 칸은 뜻이 다를 수 있어(취소 구분이 비면 취소가 아니다) 원천의 것을 그대로 돌려준다
        return seen.find((v) => !blank(v)) ?? seen[0];
      });
      out.mains.push((debit ?? credit ?? e.first).main);
    }
    if (out.rows.length >= PIECE) { yield out; out = { rows: [], mains: [], read: 0, dropped: 0, at: 0 }; }
  }
  yield out;
}

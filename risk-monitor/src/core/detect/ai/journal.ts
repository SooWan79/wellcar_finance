// AI-JNL 드문 전표 조합. 차변과 대변 계정의 조합이 법인 안과 그룹 전체에서 얼마나 드문지, 작성자와 계정의 만남이 낯선지 본다.
import type { AiContext, AiFinding, AiResult, DetectorImpl } from './types.ts';
import type { Fact } from '../../types.ts';
import { voucherNo } from '../../dict/voucher.ts';
import { dateKo, int, josa, won } from '../../format.ts';
import { diffDays, hasTime, isWeekend } from '../../time.ts';
import { mad, median, rareMass, tailFit } from './ml.ts';
import { add, employeeNames, evidenceScores, groupBy, groupCodes, toFactors, topReason, wonRange } from './util.ts';
import type { Reason } from './util.ts';

interface Entry {
  entity_code: string; je_no: string; posting_date: string; entry_at: string; debit: string; credit: string; amount_krw: number; description: string | null; source: string; created_by: string | null;
}

const MIN_ENTITY = 100;
/** 이만큼 여러 달에 걸쳐 나온 조합은 건수가 적어도 정기 전표로 본다 */
const REGULAR_MONTHS = 5;
const KEYS = ['pair', 'group', 'creator', 'amount', 'time'] as const;
type Key = (typeof KEYS)[number];
const WEIGHT: Record<Key, number> = { pair: 1.2, group: 0.8, creator: 0.7, amount: 0.6, time: 0.4 };

export const detectors: DetectorImpl[] = [{ id: 'AI-JNL', run }];

interface Pair { n: number; months: Set<string>; amounts: number[] }
/** n은 함께 적힌 계정 조합의 수, vouchers는 전표 수. 한 줄에 차변과 대변이 하나씩인 전표뿐이면 둘이 같다 */
interface Book { n: number; vouchers: number; pairs: Map<string, Pair>; debit: Map<string, number>; credit: Map<string, number> }
const pairKey = (r: Pick<Entry, 'debit' | 'credit'>): string => `${r.debit}|${r.credit}`;
/** 한 전표에서 함께 적힌 것으로 셀 조합의 수. 계정이 아주 많은 전표는 넣을 때 맺은 짝만 센다 */
const MAX_COMBOS = 400;
/** 줄이 여럿인 전표에서 어느 줄끼리 짝이 되었는지는 금액의 우연이다. 드문 정도는 그 전표에 함께 적힌 차변과 대변을 모두 함께 쓰인 것으로 보고 잰다 */
function combosOf(rows: Entry[]): Pick<Entry, 'debit' | 'credit'>[] {
  if (rows.length === 1) return rows;
  const [debits, credits] = [[...new Set(rows.map((r) => r.debit))], [...new Set(rows.map((r) => r.credit))]];
  return debits.length * credits.length <= MAX_COMBOS ? debits.flatMap((debit) => credits.map((credit) => ({ debit, credit }))) : [...new Map(rows.map((r) => [pairKey(r), r])).values()];
}

function run(ctx: AiContext): AiResult {
  const rows = ctx.db.all<Entry>(`
    SELECT entity_code, je_no, posting_date, coalesce(entry_at, posting_date) AS entry_at, account_debit AS debit, account_credit AS credit, amount_krw, description, coalesce(source, '자동') AS source, created_by
    FROM journal_entries
    WHERE entity_code IN (SELECT value FROM json_each(:codes)) AND account_debit IS NOT NULL AND account_credit IS NOT NULL AND posting_date IS NOT NULL AND coalesce(is_reversal, 0) = 0 AND substr(coalesce(entry_at, posting_date), 1, 10) <= :today
    ORDER BY entity_code, posting_date, je_no`, { codes: groupCodes(ctx.db), today: ctx.today });
  const accounts = new Map(ctx.db.all<{ c: string; n: string }>('SELECT account_code AS c, account_name AS n FROM accounts').map((a) => [a.c, a.n]));
  const accountOf = (code: string) => accounts.get(code) ?? code;
  const nameOf = employeeNames(ctx.db, groupCodes(ctx.db));

  const lists = groupBy(rows, (r) => r.entity_code);
  const books = new Map<string, Book>();
  for (const [code, list] of lists) {
    const b: Book = { n: 0, vouchers: 0, pairs: new Map(), debit: new Map(), credit: new Map() };
    for (const rows of groupBy(list, (r) => voucherNo(r.je_no)).values()) {
      b.vouchers += 1;
      for (const x of combosOf(rows)) {
        const k = pairKey(x);
        let p = b.pairs.get(k);
        if (!p) { p = { n: 0, months: new Set(), amounts: [] }; b.pairs.set(k, p); }
        p.n += 1; p.months.add(rows[0].posting_date.slice(0, 7));
        b.n += 1; add(b.debit, x.debit); add(b.credit, x.credit);
      }
      for (const r of rows) b.pairs.get(pairKey(r))!.amounts.push(r.amount_krw);
    }
    books.set(code, b);
  }
  const findings: AiFinding[] = [];
  let scored = 0;
  for (const e of ctx.entities) {
    const list = lists.get(e.entity_code);
    if (!list || list.length < MIN_ENTITY) continue;
    scored += list.length;
    findings.push(...scoreEntity(list, books, accountOf, nameOf));
  }
  return { findings, scored };
}

function scoreEntity(list: Entry[], books: Map<string, Book>, accountOf: (c: string) => string, nameOf: ReturnType<typeof employeeNames>): AiFinding[] {
  const entity = list[0].entity_code;
  const book = books.get(entity) as Book;
  const others = [...books].filter(([c]) => c !== entity).map(([, b]) => b);
  const groupTotal = others.reduce((s, b) => s + b.n, 0);
  /** 조합마다 한 번만 계산한다 */
  const pairs = new Map<string, { inside: number; group: number; lift: number; elsewhere: number; elsewhereEntities: number; center: number; spread: number }>();
  const usage = new Map([...book.pairs].map(([k, p]) => [k, p.months.size >= REGULAR_MONTHS ? p.n : Math.min(p.n, 2 * p.months.size)]));
  for (const [k, p] of book.pairs) {
    const [d, c] = k.split('|');
    const elsewhere = others.reduce((s, b) => s + (b.pairs.get(k)?.n ?? 0), 0);
    const regular = p.months.size >= REGULAR_MONTHS;
    const byChance = ((book.debit.get(d) ?? 0) * (book.credit.get(c) ?? 0)) / book.n;
    const logs = p.amounts.map((x) => Math.log(Math.max(Math.abs(x), 1)));
    pairs.set(k, {
      inside: regular ? 0 : -Math.log(rareMass(usage, k)),
      group: regular || !groupTotal ? 0 : -Math.log((elsewhere + 1) / (groupTotal + 1)),
      // 두 계정이 저마다는 흔한데 서로 만난 적이 거의 없으면 더 낯설다
      lift: regular ? 0 : Math.min(2, Math.max(0, Math.log(byChance / p.n))),
      elsewhere, elsewhereEntities: others.filter((b) => b.pairs.has(k)).length, center: median(logs), spread: Math.max(mad(logs), 0.4),
    });
  }
  const debitOf = new Map([...groupBy(list, (r) => r.created_by ?? '')].map(([who, rs]) => { const m = new Map<string, number>(); for (const r of rs) add(m, r.debit); return [who, { n: rs.length, m }]; }));
  const debitLogs = new Map([...groupBy(list, (r) => r.debit)].map(([d, rs]) => { const logs = rs.map((r) => Math.log(Math.max(Math.abs(r.amount_krw), 1))); return [d, { center: median(logs), spread: Math.max(mad(logs), 0.4), amounts: rs.map((r) => Math.abs(r.amount_krw)) }]; }));
  const hours = new Map<string, number>();
  const hourOf = (r: Entry) => `${isWeekend(r.entry_at.slice(0, 10)) ? '주말' : '평일'} ${+r.entry_at.slice(11, 13)}시대`;
  for (const r of list) if (hasTime(r.entry_at)) add(hours, hourOf(r));

  const zAmount = list.map((r) => { const d = debitLogs.get(r.debit) as { center: number; spread: number }; return (Math.log(Math.max(Math.abs(r.amount_krw), 1)) - d.center) / d.spread; });
  const tail = tailFit(zAmount, 1.3, 0.5);
  const creatorCache = new Map<string, number>();
  const parts = list.map((r, i) => {
    const p = pairs.get(pairKey(r)) as { inside: number; group: number; lift: number };
    const ck = `${r.created_by ?? ''}|${r.debit}`;
    let creator = creatorCache.get(ck);
    if (creator == null) {
      const own = debitOf.get(r.created_by ?? '') as { n: number; m: Map<string, number> };
      const mix = new Map([...book.debit].map(([d, n]) => [d, (10 * n) / book.n + (own.m.get(d) ?? 0) - (d === r.debit ? 1 : 0)]));
      creator = own.n >= 20 ? -Math.log(rareMass(mix, r.debit)) : 0;
      creatorCache.set(ck, creator);
    }
    const s: Record<Key, number> = { pair: p.inside + p.lift, group: p.group, creator, amount: zAmount[i] > 0 ? -Math.log(tail(zAmount[i])) : 0, time: (r.source !== '수기' && r.source !== '반제') || !hasTime(r.entry_at) ? 0 : -Math.log(rareMass(hours, hourOf(r))) };
    return KEYS.map((k) => WEIGHT[k] * Math.max(0, Math.min(10, s[k]) - 1));
  });
  // 조합이 흔하면 금액이나 시각만으로는 알리지 않는다. 자동 전표는 틀에 맞춰 나오므로 낮춰 본다
  const evidence = parts.map((p, i) => (p[0] < 2 ? 0.45 : 1) * (list[i].source === '수기' ? 1 : 0.6) * p.reduce((a, b) => a + b, 0));
  const scores = evidenceScores(evidence, diffDays(list[0].posting_date, list[list.length - 1].posting_date), 5, 9);

  const out: AiFinding[] = [];
  scores.forEach((score, i) => {
    if (score < 40) return;
    const r = list[i];
    const p = book.pairs.get(pairKey(r)) as Pair;
    const g = pairs.get(pairKey(r)) as { elsewhere: number; elsewhereEntities: number };
    const [d, c] = [accountOf(r.debit), accountOf(r.credit)];
    const who = nameOf(entity, r.created_by);
    const own = debitOf.get(r.created_by ?? '') as { n: number; m: Map<string, number> };
    const usual = (debitLogs.get(r.debit) as { amounts: number[] }).amounts;
    const partner = [...book.pairs].filter(([k]) => k.startsWith(`${r.debit}|`) && k !== pairKey(r)).sort((a, b) => b[1].n - a[1].n)[0];
    const most = [...hours].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0];
    const reasons: Reason[] = [
      { key: 'pair', label: '계정 조합', value: `${d} / ${c}, 이 법인에서 ${p.n}건`, normal: partner ? `${josa(d, '은', '는')} 주로 ${accountOf(partner[0].split('|')[1])} 계정과 함께 쓰임` : `전표 ${int(book.vouchers)}건 가운데 드문 조합`, size: parts[i][0] },
      { key: 'group', label: '다른 법인의 사용', value: g.elsewhere ? `${g.elsewhereEntities}곳에서 ${int(g.elsewhere)}건` : '쓴 적 없음', normal: `다른 법인 전표 ${int(others.reduce((s, b) => s + b.vouchers, 0))}건과 비교`, size: parts[i][1] },
      { key: 'creator', label: '작성자와 계정', value: `${who}, ${d} 전표 ${own.m.get(r.debit) ?? 1}건`, normal: `이 작성자의 전표 ${int(own.n)}건`, size: parts[i][2] },
      { key: 'amount', label: '전표 금액', value: won(r.amount_krw), normal: `${josa(d, '은', '는')} 보통 ${wonRange(usual)}`, size: parts[i][3] },
      { key: 'time', label: '입력 시각', value: hasTime(r.entry_at) ? hourOf(r) : '-', normal: most ? `주로 ${most}` : '-', size: parts[i][4] },
    ];
    const facts: Fact[] = [
      { label: '차변 계정', value: `${d}(${r.debit})`, flag: true },
      { label: '대변 계정', value: `${c}(${r.credit})`, flag: true },
      { label: '금액', value: r.amount_krw, format: 'krw' },
      { label: '전기일', value: r.posting_date, format: 'date' },
      { label: '작성자', value: who },
      { label: '적요', value: r.description ?? '-' },
      { label: '이 조합의 전표 수', value: `이 법인 ${p.n}건, 다른 법인 ${int(g.elsewhere)}건` },
      { label: '입력 방식', value: r.source },
    ];
    out.push({
      entity_code: entity, ref_type: 'journal_entries', ref_id: r.je_no, event_date: r.entry_at.slice(0, 10), score,
      title: `${josa(d, '과', '와')} ${c}, 드문 계정 조합`,
      summary: `${dateKo(r.posting_date)} 전표에서 차변 ${josa(d, '과', '와')} 대변 ${josa(c, '으로', '로')} ${josa(won(r.amount_krw), '을', '를')} 처리했습니다. 이 조합은 전체 전표 ${int(book.vouchers)}건 가운데 ${p.n}건뿐이라 거래 내용을 확인할 필요가 있습니다.`,
      party: who, amount: r.amount_krw, facts, factors: toFactors(reasons), pattern: `pair:${r.debit}/${r.credit}|${topReason(reasons).key}`,
    });
  });
  return out;
}

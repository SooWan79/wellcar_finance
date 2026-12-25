// AI-DUP 비슷한 송장과 거래처. 번호를 살짝 바꾼 이중 청구와 이름을 달리해 두 번 등록된 거래처를 짝지어 찾는다.
import type { AiContext, AiFinding, AiResult, DetectorImpl } from './types.ts';
import type { Fact } from '../../types.ts';
import { dateKo, josa, pct, won } from '../../format.ts';
import { diffDays } from '../../time.ts';
import { normalizeName } from '../../db/functions.ts';
import { editDistance } from './ml.ts';
import { add, codesOf, groupBy, toFactors } from './util.ts';
import type { Reason } from './util.ts';

export const detectors: DetectorImpl[] = [{ id: 'AI-DUP', run }];

function run(ctx: AiContext): AiResult {
  const codes = codesOf(ctx);
  const a = invoices(ctx, codes);
  const b = vendors(ctx, codes);
  return { findings: [...a.findings, ...b.findings], scored: a.scored + b.scored };
}

// ───────────── 송장 ─────────────

interface Invoice { entity_code: string; invoice_id: string; vendor_id: string; vendor_name: string | null; no: string; at: string; written: string; amount: number; krw: number; po_no: string | null }

const LOOKALIKE: Record<string, string> = { O: '0', Q: '0', D: '0', I: '1', L: '1', S: '5', B: '8', Z: '2' };
const plain = (no: string): string => no.normalize('NFKC').toUpperCase().replace(/[^0-9A-Z가-힣]/g, '');
const LIKE = '[OQDILSBZ]+';
const TWIN = new RegExp(`(?<=\\d)${LIKE}(?=\\d|[^0-9A-Z가-힣]|$)|(?<=[^0-9A-Z가-힣]|^)${LIKE}(?=\\d{2})`, 'g');
/** 숫자 사이에 낀 닮은 글자를 숫자로 바꾸고 앞의 0을 뗀 뒤, 기호를 기준으로 나눈 토막. 토막이 같으면 사람 눈에는 같은 번호다 */
function canonical(no: string): string[] {
  let s = no.normalize('NFKC').toUpperCase();
  // 바꾼 글자 옆이 다시 숫자가 되면 이어서 바뀌므로 더 바뀌지 않을 때까지 돌린다
  for (let prev = ''; prev !== s;) { prev = s; s = s.replace(TWIN, (run) => [...run].map((c) => LOOKALIKE[c]).join('')); }
  return s.replace(/(?<!\d)0+(?=\d)/g, '').split(/[^0-9A-Z가-힣]+/).filter(Boolean);
}
/** 토막 수가 같으면 토막끼리 견준다. 2026-1-11과 2026-11-1은 이어 붙이면 같지만 다른 번호다 */
const sameNumber = (a: string[], b: string[]): boolean => (a.length === b.length ? a.every((x, i) => x === b[i]) : a.join('') === b.join(''));

interface Match { kind: 'look' | 'symbol' | 'zero' | 'tail' | 'letter'; label: string; strength: number }

/**
 * 두 송장번호가 '살짝 바꾼 같은 번호'인지 판단한다. 아니면 null.
 * 숫자가 다른 숫자로 바뀐 짝(INV-1001과 INV-1002)은 차례로 매긴 다른 송장이므로 짝으로 보지 않는다.
 */
export function matchNumbers(a: string, b: string): Match | null {
  const [pa, pb] = [plain(a), plain(b)];
  if (!pa || !pb || a === b || pa.length < 4 || pb.length < 4) return null;
  const [ga, gb] = [canonical(a), canonical(b)];
  const same = sameNumber(ga, gb);
  if (pa === pb) return same || ga.length !== gb.length ? { kind: 'symbol', label: '하이픈이나 띄어쓰기, 대소문자만 다름', strength: 0.93 } : null;
  const [ca, cb] = [ga.join(''), gb.join('')];
  if (same) return pa.length === pb.length ? { kind: 'look', label: '모양이 닮은 글자와 숫자만 바뀜', strength: 0.97 } : { kind: 'zero', label: '번호 앞의 0만 다름', strength: 0.9 };
  const [short, long] = ca.length < cb.length ? [ca, cb] : [cb, ca];
  if (long.startsWith(short) && /^[A-Z가-힣]{1,2}$/.test(long.slice(short.length))) return { kind: 'tail', label: `번호 끝에 ${long.slice(short.length)}만 붙음`, strength: 0.88 };
  if (ca.length === cb.length) {
    const diff = [...ca].map((ch, i) => (ch === cb[i] ? -1 : i)).filter((i) => i >= 0);
    if (diff.length === 1 && !/\d/.test(ca[diff[0]] + cb[diff[0]])) return { kind: 'letter', label: '글자 하나만 다름', strength: 0.72 };
  }
  return null;
}

/** matchNumbers가 짝으로 볼 두 번호는 이 열쇠 가운데 하나가 반드시 같다 */
function numberKeys(no: string): Set<string> {
  const c = canonical(no).join('');
  const keys = new Set([plain(no), c]);
  for (const n of [1, 2]) if (/^[A-Z가-힣]+$/.test(c.slice(-n))) keys.add(c.slice(0, -n));
  for (let i = 0; i < c.length; i += 1) if (!/\d/.test(c[i])) keys.add(`${c.slice(0, i)}?${c.slice(i + 1)}`);
  return keys;
}

function invoices(ctx: AiContext, codes: string): AiResult {
  const rows = ctx.db.all<Invoice>(`
    SELECT i.entity_code, i.invoice_id, i.vendor_id, v.vendor_name, i.vendor_invoice_no AS no, i.posting_date AS at, coalesce(i.invoice_date, i.posting_date) AS written, coalesce(i.amount, i.amount_krw) AS amount, i.amount_krw AS krw, i.po_no
    FROM ap_invoices i LEFT JOIN vendors v ON v.entity_code = i.entity_code AND v.vendor_id = i.vendor_id
    WHERE i.entity_code IN (SELECT value FROM json_each(:codes)) AND i.vendor_invoice_no IS NOT NULL AND i.amount_krw > 0 AND i.posting_date <= :today
    ORDER BY i.entity_code, i.vendor_id, i.posting_date, i.invoice_id`, { codes, today: ctx.today });
  const findings: AiFinding[] = [];
  for (const list of groupBy(rows, (r) => `${r.entity_code}|${r.vendor_id}`).values()) {
    const sameAmount = new Map<string, number>();
    for (const r of list) add(sameAmount, String(r.amount));
    // 모든 짝을 견주면 송장이 많은 거래처에서 느리므로, 번호 모양의 열쇠가 하나라도 같은 짝만 본다
    const buckets = new Map<string, number[]>();
    list.forEach((r, i) => { for (const k of numberKeys(r.no)) { const b = buckets.get(k); if (b) b.push(i); else buckets.set(k, [i]); } });
    const best = new Map<number, { score: number; first: Invoice; match: Match }>();
    for (const bucket of buckets.values()) {
      // 번호 칸에 늘 같은 말을 적는 거래처다
      if (bucket.length < 2 || bucket.length > 60) continue;
      for (let x = 0; x < bucket.length; x += 1) for (let y = x + 1; y < bucket.length; y += 1) {
        const [first, r] = [list[bucket[x]], list[bucket[y]]];
        const off = Math.abs(first.amount - r.amount) / Math.max(first.amount, r.amount);
        if (!(off <= 0.02)) continue;
        const match = matchNumbers(first.no, r.no);
        // 글자가 진짜로 다른 짝은 금액까지 똑같을 때만 의심한다
        if (!match || (match.kind === 'letter' && off > 0)) continue;
        const gap = diffDays(first.at, r.at);
        // 매달 같은 금액을 청구하는 거래처에서는 금액이 같다는 사실의 뜻이 작다
        const routine = (sameAmount.get(String(r.amount)) ?? 1) >= 4 ? 0.08 : 0;
        const strength = match.strength + (off === 0 ? 0.02 : -4 * off) - (gap > 180 ? 0.12 : gap > 90 ? 0.05 : 0) - routine;
        const score = Math.max(0, Math.min(99, 100 * strength));
        if (score >= 40 && score > (best.get(bucket[y])?.score ?? 0)) best.set(bucket[y], { score, first, match });
      }
    }
    for (const [i, { score, first, match }] of best) findings.push(invoiceFinding(list[i], first, match, score));
  }
  return { findings, scored: rows.length };
}

function invoiceFinding(r: Invoice, first: Invoice, match: Match, score: number): AiFinding {
  const vendor = r.vendor_name ?? r.vendor_id;
  const gap = diffDays(first.at, r.at);
  const same = r.amount === first.amount;
  const reasons: Reason[] = [
    { key: match.kind, label: '송장번호', value: `${r.no}, 앞선 송장 ${first.no}`, normal: '송장마다 뚜렷이 다른 번호', size: match.strength },
    { key: 'amount', label: '금액', value: same ? `${josa(won(r.krw), '으로', '로')} 똑같음` : `${won(r.krw)}, 앞선 송장 ${won(first.krw)}`, normal: '송장마다 다른 금액', size: same ? 0.6 : 0.3 },
    { key: 'gap', label: '두 송장의 간격', value: `${gap}일`, normal: '이중 청구는 대개 석 달 안에 나타남', size: gap <= 45 ? 0.25 : 0.05 },
  ];
  const facts: Fact[] = [
    { label: '거래처', value: vendor },
    { label: '이 송장의 번호', value: r.no, flag: true },
    { label: '앞선 송장의 번호', value: first.no, flag: true },
    { label: '이 송장의 금액', value: r.krw, format: 'krw', flag: same },
    { label: '앞선 송장의 금액', value: first.krw, format: 'krw' },
    { label: '이 송장의 전기일', value: r.at, format: 'date' },
    { label: '앞선 송장의 전기일', value: first.at, format: 'date' },
    { label: '앞선 송장의 전표번호', value: first.invoice_id },
  ];
  return {
    entity_code: r.entity_code, ref_type: 'ap_invoices', ref_id: r.invoice_id, event_date: r.at, score,
    title: `${vendor} 송장번호만 조금 다른 청구`,
    summary: `${dateKo(r.at)}에 올린 ${vendor} 송장 ${josa(r.no, '은', '는')} ${gap ? `${gap}일 앞서` : '같은 날'} 올린 ${josa(first.no, '과', '와')} ${match.kind === 'symbol' ? '기호만 다르고' : '거의 같은 번호이고'} 금액${same ? `도 ${josa(won(r.krw), '으로', '로')} 같습니다` : '도 비슷합니다'}. 같은 거래를 두 번 청구한 것인지 확인이 필요합니다.`,
    party: vendor, amount: r.krw, facts, factors: toFactors(reasons), pattern: `vendor:${r.vendor_id}|${match.kind}`, also: { ap_invoices: [first.invoice_id] },
  };
}

// ───────────── 거래처 ─────────────

interface Vendor { entity_code: string; vendor_id: string; vendor_name: string; biz_no: string | null; phone: string | null; account: string | null; address: string | null; ceo_name: string | null; created_date: string; last_at: string | null; total: number | null }

/** 바이그램이 겹치는 비율(0~1). 긴 이름에서 낱말 순서가 바뀐 경우까지 본다 */
function bigramOverlap(a: string, b: string): number {
  const grams = (s: string) => { const m = new Map<string, number>(); for (let i = 0; i + 1 < s.length; i += 1) add(m, s.slice(i, i + 2)); return m; };
  const [x, y] = [grams(a), grams(b)];
  let hit = 0;
  for (const [g, n] of x) hit += Math.min(n, y.get(g) ?? 0);
  return a.length + b.length > 2 ? (2 * hit) / (a.length + b.length - 2) : 0;
}

function vendors(ctx: AiContext, codes: string): AiResult {
  const rows = ctx.db.all<Vendor>(`
    SELECT v.entity_code, v.vendor_id, v.vendor_name, digits(v.biz_no) AS biz_no, digits(v.phone) AS phone, digits(v.bank_account) AS account, v.address, v.ceo_name, coalesce(v.created_date, '') AS created_date, i.last_at, i.total
    FROM vendors v
    LEFT JOIN (SELECT entity_code, vendor_id, max(posting_date) AS last_at, sum(amount_krw) AS total FROM ap_invoices WHERE entity_code IN (SELECT value FROM json_each(:codes)) AND posting_date <= :today GROUP BY 1, 2) i
      ON i.entity_code = v.entity_code AND i.vendor_id = v.vendor_id
    WHERE v.entity_code IN (SELECT value FROM json_each(:codes)) AND v.vendor_name IS NOT NULL
    ORDER BY v.entity_code, created_date, v.vendor_id`, { codes, today: ctx.today });
  const findings: AiFinding[] = [];
  for (const list of groupBy(rows, (r) => r.entity_code).values()) {
    const names = list.map((v) => normalizeName(v.vendor_name));
    // 모든 짝을 견주면 거래처가 많을 때 느리므로, 열쇠가 하나라도 같은 짝만 본다
    const buckets = new Map<string, number[]>();
    const put = (k: string, i: number) => { const b = buckets.get(k); if (!b) buckets.set(k, [i]); else if (b[b.length - 1] !== i) b.push(i); };
    list.forEach((v, i) => {
      if (v.biz_no) put(`b${v.biz_no}`, i);
      if (v.phone) put(`p${v.phone}`, i);
      if (v.account) put(`a${v.account}`, i);
      const s = names[i];
      if (s.length < 2) return;
      put(`n${s}`, i);
      // 한 글자를 지운 모양이 같으면 편집거리가 2 이하다
      if (s.length >= 4) for (let k = 0; k < s.length; k += 1) put(`n${s.slice(0, k)}${s.slice(k + 1)}`, i);
    });
    const best = new Map<number, { score: number; j: number; reasons: Reason[] }>();
    const done = new Set<number>();
    for (const bucket of buckets.values()) {
      if (bucket.length < 2 || bucket.length > 30) continue;
      for (let x = 0; x < bucket.length; x += 1) for (let y = x + 1; y < bucket.length; y += 1) {
        const [i, j] = [bucket[x], bucket[y]];
        const id = i * list.length + j;
        if (done.has(id)) continue;
        done.add(id);
        const hit = compareVendors(list[i], list[j], names[i], names[j]);
        if (hit && hit.score > (best.get(j)?.score ?? 0)) best.set(j, { ...hit, j: i });
      }
    }
    for (const [i, b] of best) if (b.score >= 40) findings.push(vendorFinding(list[i], list[b.j], b.score, b.reasons));
  }
  return { findings, scored: rows.length };
}

function compareVendors(a: Vendor, b: Vendor, na: string, nb: string): { score: number; reasons: Reason[] } | null {
  const edits = editDistance(na, nb, 2);
  const longer = Math.max(na.length, nb.length);
  const near = na === nb ? 1 : edits === 1 && longer >= 4 ? 0.8 : edits === 2 && longer >= 10 ? 0.6 : bigramOverlap(na, nb) >= 0.8 && longer >= 8 ? 0.6 : 0;
  const same = (x: string | null, y: string | null, min: number) => x != null && x.length >= min && x === y && !/^(\d)\1*$/.test(x);
  const biz = same(a.biz_no, b.biz_no, 6);
  const phone = same(a.phone, b.phone, 7);
  const account = same(a.account, b.account, 7);
  const address = !!a.address && a.address === b.address;
  if (!biz && !near) return null; // 이름이 다른데 전화나 계좌만 같은 곳은 연결망 탐지기가 맡는다
  const shared = +biz * 3 + +account * 2 + +phone * 2 + +address;
  // 이름만 비슷한 곳은 우연히 닮은 다른 회사일 수 있어 점수를 낮춘다
  const score = biz ? (near ? 97 : 90) : near === 1 ? (shared ? Math.min(95, 88 + 2 * shared) : 82) : shared >= 2 ? 80 + 15 * (near - 0.6) + 2 * shared : shared ? 62 : 45;
  const reasons: Reason[] = [
    { key: 'name', label: '상호', value: `${b.vendor_name}, 먼저 등록된 ${a.vendor_name}`, normal: '거래처마다 다른 상호', size: near },
    { key: 'biz', label: '사업자번호', value: biz ? '같음' : '다름', normal: '거래처마다 다름', size: biz ? 1.2 : 0 },
    { key: 'account', label: '계좌번호', value: account ? '같음' : '다름', normal: '거래처마다 다름', size: account ? 0.8 : 0 },
    { key: 'phone', label: '전화번호', value: phone ? '같음' : '다름', normal: '거래처마다 다름', size: phone ? 0.6 : 0 },
    { key: 'address', label: '주소', value: address ? '같음' : '다름', normal: '거래처마다 다름', size: address ? 0.3 : 0 },
  ];
  return { score, reasons: reasons.filter((r) => r.size > 0 || r.key === 'name' || r.key === 'biz') };
}

function vendorFinding(v: Vendor, first: Vendor, score: number, reasons: Reason[]): AiFinding {
  const shared = reasons.filter((r) => r.value === '같음').map((r) => r.label);
  const flag = (label: string) => shared.includes(label);
  const date = v.last_at && v.last_at > v.created_date ? v.last_at : v.created_date;
  const facts: Fact[] = [
    { label: '나중에 등록된 거래처', value: `${v.vendor_name}(${v.vendor_id})`, flag: true },
    { label: '먼저 등록된 거래처', value: `${first.vendor_name}(${first.vendor_id})`, flag: true },
    { label: '등록일', value: v.created_date || null, format: 'date' },
    { label: '먼저 등록된 날', value: first.created_date || null, format: 'date' },
    { label: '사업자번호', value: flag('사업자번호') ? '같음' : '다름', flag: flag('사업자번호') },
    { label: '계좌번호', value: flag('계좌번호') ? '같음' : '다름', flag: flag('계좌번호') },
    { label: '전화번호', value: flag('전화번호') ? '같음' : '다름', flag: flag('전화번호') },
    { label: '이 거래처의 누적 송장금액', value: v.total ?? 0, format: 'krw' },
  ];
  return {
    entity_code: v.entity_code, ref_type: 'vendors', ref_id: v.vendor_id, event_date: date, score,
    title: `두 번 등록된 듯한 거래처 ${v.vendor_name}`,
    summary: `${josa(v.vendor_name, '은', '는')} 먼저 등록된 ${josa(first.vendor_name, '과', '와')} ${shared.length ? `${josa(shared.join(', '), '이', '가')} 같습니다` : `상호가 ${pct(100 * reasons[0].size, 0)} 비슷합니다`}. 같은 업체가 두 번 등록되면 이중 지급을 막기 어려우므로 확인이 필요합니다.`,
    party: v.vendor_name, amount: v.total ?? null, facts, factors: toFactors(reasons), pattern: `vendor:${v.vendor_id}|same-as:${first.vendor_id}`, also: { vendors: [first.vendor_id] },
  };
}

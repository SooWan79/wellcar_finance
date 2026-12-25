// 글자로 된 문서에서 종류를 알아보고 항목을 뽑는다. 사진에서 읽은 글자, PDF, 메일, 엑셀이 모두 여기로 온다.
// 항목 이름을 찾아 그 오른쪽이나 바로 아래 줄에서 값을 읽는다.
import type { DocKind, DocLine } from '../api/contract.ts';
import { DOC_KINDS, KINDS } from './kinds.ts';
import type { FieldSpec } from './kinds.ts';
import { currencyIn, dateIn, digitsOf, distance, fixDigits, moneyIn, numbersIn } from './values.ts';

export type FieldValue = string | number | null;
export interface Extracted {
  kind: DocKind;
  values: Record<string, FieldValue>;
  /** 항목마다 얼마나 믿을 수 있는지 0~100 */
  confidence: Record<string, number>;
  /** 날짜를 다르게 읽을 수도 있을 때 그 값들 */
  alts: Record<string, string[]>;
  lines: DocLine[];
}

const MAX_CHARS = 200_000;
const MAX_LINES = 2_000;
export const MAX_ITEMS = 100;

/** 소문자로 바꾸고 성조 표시를 뗀다. 글자 자리는 그대로라 원문에서 같은 자리를 잘라 낼 수 있다 */
export function fold(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    const code = s.charCodeAt(i);
    if (code < 0x80) out += c.toLowerCase();
    else if (code >= 0xc0 && code < 0x1f00) out += c === 'đ' || c === 'Đ' ? 'd' : (c.toLowerCase().normalize('NFD')[0] ?? c);
    else out += c;
  }
  return out;
}

const HANGUL = /[가-힣\u4e00-\u9fff]/;
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const cache = new Map<string, RegExp>();
/** 항목 이름을 찾는 식. 글자 인식은 '합 계'처럼 글자를 벌려 놓곤 한다 */
function wordRe(word: string): RegExp {
  let re = cache.get(word);
  if (!re) {
    const cjk = HANGUL.test(word);
    const body = Array.from(word.replace(/\s+/g, ' '), (c) => (c === ' ' ? '\\s*' : escape(c))).join(cjk ? '\\s?' : '');
    re = new RegExp(cjk ? `(?<![가-힣\u4e00-\u9fff])${body}` : `(?<![a-z0-9])${body}(?![a-z])`);
    cache.set(word, re);
  }
  return re;
}

/** 값이 아니라 다른 항목의 이름이다. 여기서 값을 끊는다 */
const STOPS = ['대표자', '대표이사', '대표', '성명', '주소', '사업장', '전화', '업태', '종목', '공급받는자', '공급받는 자', '비고', '담당', '(인)', 'tel', 'address', 'phone', 'fax', 'bill to', 'ship to', 'swift', 'bank', 'dia chi', 'dien thoai', '地址', '电话'];

interface Line { raw: string; low: string }

function toLines(text: string): Line[] {
  return text.slice(0, MAX_CHARS).normalize('NFC').split(/\r?\n/).map((l) => l.replace(/[\t\u00a0\u3000]/g, '   ').replace(/[ㆍ·]{2,}|[.]{4,}|_{3,}|[|│┃]/g, '   ').trimEnd().slice(0, 1000)).filter((l) => l.trim())
    .slice(0, MAX_LINES).map((raw) => ({ raw, low: fold(raw) }));
}

function detectKind(lines: Line[]): DocKind {
  const head = lines.slice(0, 8).map((l) => l.low.replace(/\s+/g, ' ')).join('\n');
  const all = lines.slice(0, 200).map((l) => l.low.replace(/\s+/g, ' ')).join('\n');
  // 제목은 글자 한둘을 잘못 읽어도 알아본다
  const titles = lines.slice(0, 5).map((l) => l.low.replace(/\s+/g, ' ').trim()).filter((t) => t.length < 40);
  // 한글 이름은 '간이영수증', '전자세금계산서'처럼 앞에 다른 말이 붙는다
  const [headTight, allTight] = [head, all].map((t) => t.replace(/ /g, ''));
  let best: DocKind = 'unknown';
  let top = 2.5;
  for (const k of DOC_KINDS) {
    let n = 0;
    // 제목 자리에 있는 말은 두 번 센다
    for (const [w, weight] of KINDS[k].signs) { const ko = w.length >= 3 && HANGUL.test(w) ? w.replace(/ /g, '') : null; const re = wordRe(w); if (ko ? allTight.includes(ko) : re.test(all)) n += weight; if ((ko ? headTight.includes(ko) : re.test(head)) || (w.length >= 8 && titles.some((t) => distance(t, w) <= 2))) n += weight; }
    if (n > top) { top = n; best = k; }
  }
  return best;
}

/** 이름 뒤에 온 글에서 값만 남긴다 */
function readValue(spec: FieldSpec, rest: string): { value: FieldValue; alt?: string[]; doubt?: number } | null {
  const s = rest.replace(/^[\s:：.\-=)\]*#]+/, '').trim();
  if (!s) return null;
  switch (spec.type) {
    case 'money': case 'qty': {
      // 쉼표 자리가 어긋난 금액(15,4041,320)은 글자를 잘못 읽은 것이다. 틀린 값보다 빈 값이 낫다
      if (/\d{4,},\d{3}|,\d{4,}(?!\d)|,\d+\?/.test(fixDigits(s))) return null;
      const n = spec.type === 'money' ? moneyIn(s) : numbersIn(s)[0]?.value ?? null; return n == null ? null : { value: n };
    }
    case 'date': case 'datetime': { const d = dateIn(s, spec.type === 'datetime'); return d && { value: d.value, alt: d.alt }; }
    case 'currency': { const c = currencyIn(s) ?? /^[A-Z]{3}\b/.exec(s)?.[0]; return c ? { value: c } : null; }
    case 'bizno': {
      const kr = /(\d{3})\s?[-–.]\s?(\d{2})\s?[-–.]\s?(\d{5})(?!\d)/.exec(fixDigits(s));
      if (kr) return { value: `${kr[1]}-${kr[2]}-${kr[3]}` };
      const any = /[A-Z]{0,3}\s?\d[\d\s-]{6,16}\d/.exec(s);
      return any ? { value: any[0].replace(/\s/g, '') } : null;
    }
    case 'account': {
      const m = /[A-Z]{0,4}\d[\d\s-]{5,38}\d/.exec(fixDigits(s).replace(/\s?-\s?/g, '-'));
      return m && digitsOf(m[0]).length >= 8 ? { value: m[0].replace(/\s+/g, '') } : null;
    }
    case 'code': {
      if (spec.key === 'card_last4') { 
        const m = /(\d{4})\D*$/.exec(fixDigits(s.split(/\s{2,}|\(/)[0]));
        if (m) return { value: m[1] };
        // 별표 뒤의 0을 괄호로, 1을 ]로 읽는 일이 잦다
        const odd = /[()O][ ]?([\d()O\]]{3})$/.exec(s);
        const tail = odd && `0${odd[1].replace(/[()O]/g, '0').replace(/\]/g, '1')}`;
        return tail ? { value: tail, doubt: 35 } : null;
      }
      // 하이픈 앞뒤가 벌어진 번호는 붙인다
      const m = /[A-Z0-9][A-Z0-9\-/_.]{2,39}/i.exec(s.replace(/(?<=[A-Z0-9]) ?[-–] ?(?=[A-Z0-9])/gi, '-'));
      return m && /\d/.test(m[0]) ? { value: m[0].replace(/[.\-/]+$/, '').replace(spec.key === 'po_no' ? /^P0(?=[-\d])/i : /^$/, 'PO') } : null;
    }
    default: {
      const t = s.split(/\s{3,}/)[0].replace(/\s+/g, ' ').replace(/[\s,:;]+$/, '').replace(/^\(?(?:상호|법인명|명)\)?\s*[:：]?\s*/, '');
      return /[A-Za-z가-힣\u00c0-\u1eff\u4e00-\u9fff]{2}/.test(t) ? { value: t.slice(0, 120) } : null;
    }
  }
}

export function extractText(text: string, kindHint?: DocKind | null, base = 95): Extracted {
  const lines = toLines(text);
  const kind = kindHint && kindHint !== 'unknown' ? kindHint : detectKind(lines);
  const specs = KINDS[kind].fields;
  const out: Extracted = { kind, values: {}, confidence: {}, alts: {}, lines: [] };
  if (kind === 'unknown') return out;

  const labels = [...new Set([...specs.flatMap((x) => x.words), ...STOPS])].filter((w) => w.length > 1).map((w) => ({ w, re: wordRe(w) }));
  /** 다음 항목 이름이 나오면 거기서 끊는다 */
  const cut = (raw: string, low: string, own: string, same: string[]): string => {
    let end = raw.length;
    for (const l of labels) {
      if (own.includes(l.w) || same.includes(l.w)) continue;
      const m = l.re.exec(low);
      // 상호 안에 들어 있는 말('한빛은행 물류')은 이름표가 아니다. 앞이 벌어져 있거나 뒤에 쌍점이 있을 때만 끊는다
      if (!m || m.index === 0 || m.index >= end) continue;
      const [before, after] = [low.slice(0, m.index), low.slice(m.index + m[0].length)];
      // 'Bank Name: Ngan hang Hoa Sen'처럼 값이 이름표와 같은 말로 시작하기도 한다
      if (!/[^\s:：.\-=]/.test(before) && /^\s?[^\s:：]/.test(after)) continue;
      if (/\s$/.test(before) || /^\s*[:：]/.test(after)) end = m.index;
    }
    return raw.slice(0, end);
  };
  const countLabels = (low: string): number => { let n = 0; let left = low; for (const l of labels) { const m = l.re.exec(left); if (m) { n += 1; left = left.slice(0, m.index) + ' '.repeat(m[0].length) + left.slice(m.index + m[0].length); } } return n; };

  const table = itemTable(lines);
  out.lines = table.items;
  for (const spec of specs) {
    const tries: { value: FieldValue; alt?: string[]; score: number }[] = [];
    spec.words.forEach((w, rank) => {
      if (tries.some((t) => t.score >= base - 8)) return;
      for (const [i, l] of lines.entries()) {
        if (i >= table.from && i < table.to) continue;
        const m = wordRe(w).exec(l.low);
        if (!m) continue;
        const from = m.index + m[0].length;
        const penalty = Math.min(rank, 6);
        const right = readValue(spec, cut(l.raw.slice(from), l.low.slice(from), w, spec.words));
        if (right) { tries.push({ ...right, score: base - penalty - (right.doubt ?? 0) }); break; }
        const next = lines[i + 1];
        if (!next || (i + 1 >= table.from && i + 1 < table.to)) continue;
        // 이름이 가로로 늘어선 표는 같은 순서의 칸을 읽는다
        const heads = l.raw.trim().split(/\s{2,}/);
        const cells = next.raw.trim().split(/\s{2,}/);
        const at = heads.findIndex((h) => wordRe(w).test(fold(h)));
        let below: ReturnType<typeof readValue> = null;
        const isLabel = (x: string): boolean => labels.some((n) => n.re.exec(fold(x))?.index === 0);
        if (heads.length > 1 && heads.length === cells.length && at >= 0 && heads.filter(isLabel).length >= heads.length * 0.6 && !isLabel(cells[at])) below = readValue(spec, cells[at]);
        else if (countLabels(l.low) > 1 && spec.type === 'money') { const order = moneyOrder(l.low, specs, spec); const xs = numbersIn(next.raw); if (order.of === xs.length && xs[order.at]) below = { value: xs[order.at].value }; } else if (countLabels(l.low) <= 1 && countLabels(next.low) === 0) below = readValue(spec, next.raw);
        if (below) { tries.push({ ...below, score: base - penalty - 8 }); break; }
      }
    });
    if (!tries.length) { const v = readMisspelt(spec, lines, labels, cut); if (v) tries.push({ ...v, score: base - 12 }); }
    const best = tries.sort((a, b) => b.score - a.score)[0];
    if (!best) continue;
    out.values[spec.key] = best.value;
    out.confidence[spec.key] = Math.max(5, Math.round(best.score));
    if (best.alt?.length) out.alts[spec.key] = best.alt;
  }
  fallback(kind, lines, out, base);
  return out;
}

/** 이름표의 한 글자를 잘못 읽은 줄('승민번호 26110018')을 찾는다. 짧은 이름은 다른 항목과 헷갈려 넷 이상일 때만 */
function readMisspelt(spec: FieldSpec, lines: Line[], labels: { w: string; re: RegExp }[], cut: (raw: string, low: string, own: string, same: string[]) => string): ReturnType<typeof readValue> {
  const words = spec.words.map((w) => w.replace(/\s/g, '')).filter((w) => w.length >= (HANGUL.test(w) ? 4 : 7));
  for (const l of lines) {
    const head = /^\s*(\S+(?: \S+){0,3}?)(?=\s{2,}|\s*[:：])/.exec(l.low);
    if (!head) continue;
    const mine = head[1].replace(/\s/g, '');
    if (labels.some((x) => x.w.replace(/\s/g, '') === mine) || !words.some((w) => w.length === mine.length && distance(w, mine) === 1)) continue;
    const v = readValue(spec, cut(l.raw.slice(head[0].length), l.low.slice(head[0].length), mine, spec.words));
    if (v) return v;
  }
  return null;
}

/** 금액 이름이 한 줄에 늘어서 있을 때 몇 번째인지 */
function moneyOrder(low: string, specs: FieldSpec[], me: FieldSpec): { at: number; of: number } {
  const found = specs.filter((s) => s.type === 'money').flatMap((s) => { const at = Math.min(...s.words.map((w) => wordRe(w).exec(low)?.index ?? Infinity)); return Number.isFinite(at) ? [{ s, at }] : []; }).sort((a, b) => a.at - b.at);
  return { at: found.findIndex((x) => x.s === me), of: found.length };
}

const TITLES = /영수증|매출전표|신용카드|전자|세금계산서|거래명세|계약서|통장|invoice|receipt|hoa don|phieu|bill of lading|page|copy|original|고객용|감사합니다|welcome|thank/;
const NAME_LIKE = /[A-Za-z가-힣\u00c0-\u1eff\u4e00-\u9fff]{2}/;

/** 이름표 없이 적힌 것을 자리로 짐작한다. 영수증 맨 위의 상호가 그렇다 */
function fallback(kind: DocKind, lines: Line[], out: Extracted, base: number): void {
  const set = (key: string, value: FieldValue | undefined, score: number, alt?: string[]): void => {
    if (value == null || out.values[key] != null) return;
    out.values[key] = value;
    out.confidence[key] = Math.max(5, Math.round(score));
    if (alt?.length) out.alts[key] = alt;
  };
  const all = lines.map((l) => l.raw).join('\n');
  const spec = (key: string) => KINDS[kind].fields.find((x) => x.key === key);
  const partyKey = ({ receipt: 'merchant', invoice: 'supplier', statement: 'supplier' } as Partial<Record<DocKind, string>>)[kind];
  if (partyKey && out.values[partyKey] == null) {
    const top = lines.slice(0, 5).find((l) => NAME_LIKE.test(l.raw) && !TITLES.test(l.low) && !dateIn(l.raw) && !/[:：]/.test(l.raw) && !KINDS[kind].signs.some(([w]) => w.length >= 8 && distance(w, l.low.trim()) <= 2));
    // 두 칸짜리 줄이면 앞 칸은 잘못 읽은 이름표다
    if (top) set(partyKey, readValue({ key: partyKey, label: '', type: 'text', words: [] }, top.raw.trim().split(/\s{4,}/).at(-1) ?? '')?.value, base - 30);
  }
  if (spec('biz_no') && out.values.biz_no == null) { const m = /(?<!\d)\d{3}\s?-\s?\d{2}\s?-\s?\d{5}(?!\d)/.exec(fixDigits(all)); if (m) set('biz_no', m[0].replace(/\s/g, ''), base - 15); }
  if (kind === 'receipt') {
    if (out.values.used_at == null) { for (const l of lines) { const d = dateIn(l.raw, true); if (d) { set('used_at', d.value, base - 15, d.alt); break; } } }
    if (out.values.card_last4 == null) { const m = /[*xX#]{2,}[\s-]*(\d{4})(?!\d)/.exec(all); if (m) set('card_last4', m[1], base - 10); }
    // 시각이 다른 줄에 따로 적힌 영수증
    const day = out.values.used_at;
    if (typeof day === 'string' && day.length === 10) { const t = /(?<!\d)([01]\d|2[0-3])\s?:\s?([0-5]\d)(?:\s?:\s?([0-5]\d))?(?!\d)/.exec(fixDigits(all)); if (t) { const at = ` ${t[1]}:${t[2]}:${t[3] ?? '00'}`; out.values.used_at = day + at; if (out.alts.used_at) out.alts.used_at = out.alts.used_at.map((d) => d.slice(0, 10) + at); } }
  }
  if (kind === 'contract') {
    // '계약기간: 2026-01-01 ~ 2026-12-31'
    const l = lines.find((x) => /계\s?약\s?기\s?간|공\s?사\s?기\s?간|term|thoi han|合同期限/.test(x.low) && dateIn(x.raw));
    if (l) {
      const parts = l.raw.split(/\s*(?:~|∼|부터|to|den|至|–|—)\s*/i);
      const days = (parts.length > 1 ? parts : l.raw.split(/(?<=\d{4}[-./]\d{1,2}[-./]\d{1,2})/)).map((p) => dateIn(p)?.value).filter(Boolean);
      set('start_date', days[0], base - 3);
      if (days.length > 1) set('end_date', days.at(-1), base - 3);
    }
  }
  // 이름표를 못 알아봤으면 문서에 처음 나오는 날짜로 본다
  const dateKey = ({ tax_invoice: 'issue_date', invoice: 'issue_date', statement: 'delivery_date' } as Partial<Record<DocKind, string>>)[kind];
  if (dateKey && out.values[dateKey] == null) { for (const l of lines) { const d = dateIn(l.raw); if (d) { set(dateKey, d.value, base - 25, d.alt); break; } } }
  if (kind === 'statement') {
    const qty = out.lines.map((x) => x.qty).filter((x): x is number => x != null);
    if (qty.length) set('qty', qty.reduce((a, b) => a + b, 0), base - 5);
    if (out.lines.length) set('item', out.lines[0].name + (out.lines.length > 1 ? ` 외 ${out.lines.length - 1}건` : ''), base - 5);
  }
  if (out.values.currency == null) { const c = currencyIn(all); if (c) set('currency', c, base - 10); }
  if (kind === 'receipt' || kind === 'tax_invoice') {
    // '합계'를 못 읽었으면 공급가액과 세액으로 채운다
    const [s, v] = [out.values.supply, out.values.vat];
    if (typeof s === 'number' && typeof v === 'number') set('total', s + v, base - 20);
    // 사진에서 '23,727원'이 '23 7072'처럼 갈라지면 앞 조각만 읽힌다. 합계에 견줘 너무 작고 같은 줄에 숫자가 또 있으면 비워 둔다
    const t = out.values.total;
    if (typeof t === 'number' && typeof v === 'number' && v > 0 && v < t * 0.01 && lines.some((l) => /부\s?가\s?세|세\s?액|vat|tax/.test(l.low) && numbersIn(l.raw).length > 1)) { delete out.values.vat; delete out.confidence.vat; delete out.alts.vat; }
  }
}

// ───────────── 품목표 ─────────────

const HEADS = [/품\s?목|품\s?명|상\s?품|내\s?역|description|item|ten hang|dien giai|品名|货物/, /수\s?량|qty|quantity|so luong|数量/, /단\s?가|unit\s?price|price|don gia|单价/, /금\s?액|공\s?급\s?가\s?액|amount|thanh tien|金额/];
const TOTALS = /합\s?계|총\s?수?\s?량|총\s?액|소\s?계|부\s?가\s?세|세\s?액|공\s?급\s?가\s?액|total|vat|tax|tong|thue|合计|总计|결\s?제|받\s?을|면\s?세|과\s?세/;

function itemTable(lines: Line[]): { items: DocLine[]; from: number; to: number } {
  const none = { items: [], from: -1, to: -1 };
  const at = lines.findIndex((l) => HEADS.filter((h) => h.test(l.low)).length >= 3 && !/\d{3}/.test(l.low));
  if (at < 0) return none;
  const priced = HEADS[2].test(lines[at].low);
  const items: DocLine[] = [];
  let i = at + 1;
  for (; i < lines.length && items.length < MAX_ITEMS; i += 1) {
    if (TOTALS.test(lines[i].low)) break;
    const it = readItem(lines[i].raw, priced);
    // 숫자가 하나뿐인 줄은 품목이 아니라 이름을 잘못 읽은 합계 줄이다
    if (it && it.qty == null && it.unit_price == null) { if (items.length) break; continue; }
    if (it) items.push(it); else if (items.length && !NAME_LIKE.test(lines[i].raw)) break;
  }
  return { items, from: at, to: i };
}

function readItem(line: string, priced: boolean): DocLine | null {
  const raw = fixDigits(line);
  const xs = numbersIn(raw);
  if (!xs.length || !NAME_LIKE.test(raw)) return null;
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.005);
  const nameTo = (at: number) => raw.slice(0, at).replace(/^\s*\d{1,3}[.)]?\s+/, '').replace(/[\s:₩$€¥₫\\]+$/, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  for (let i = xs.length - 3; i >= 0; i -= 1) {
    const [q, u, a] = xs.slice(i, i + 3);
    if (near(q.value * u.value, a.value) && nameTo(q.at)) return { name: nameTo(q.at), qty: q.value, unit_price: u.value, amount: a.value };
  }
  if (priced && xs.length >= 3) { const [q, u, a] = xs.slice(-3); if (nameTo(q.at)) return { name: nameTo(q.at), qty: q.value, unit_price: u.value, amount: a.value }; }
  if (xs.length >= 2) { const [q, a] = xs.slice(-2); if (nameTo(q.at)) return { name: nameTo(q.at), qty: q.value, unit_price: null, amount: a.value }; }
  const a = xs.at(-1)!;
  return nameTo(a.at) ? { name: nameTo(a.at), qty: null, unit_price: null, amount: a.value } : null;
}

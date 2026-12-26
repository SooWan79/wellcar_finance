// 글자로 된 문서에서 종류를 알아보고 항목을 뽑는다. 사진에서 읽은 글자, PDF, 메일, 엑셀이 모두 여기로 온다.
// 항목 이름을 찾아 그 오른쪽이나 바로 아래 줄에서 값을 읽는다.
import type { DocKind, DocLine } from '../api/contract.ts';
import { DOC_KINDS, KINDS, TOTAL_KEY } from './kinds.ts';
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
/** 항목 이름을 찾는 식. 영수증은 '부     가     세'처럼 글자를 벌려 폭을 맞추고, 글자 인식도 '합 계'로 벌려 놓곤 한다. 'Sub Total'의 total과 'Hoa don thanh toan'의 thanh toan은 합계가 아니다 */
function wordRe(word: string): RegExp {
  let re = cache.get(word);
  if (!re) {
    const cjk = HANGUL.test(word);
    const body = (gap: string) => Array.from(word.replace(/\s+/g, ' '), (c) => (c === ' ' ? '\\s*' : escape(c))).join(gap);
    re = new RegExp(cjk ? `(?<![가-힣\u4e00-\u9fff])(?:${body('\\s?')}|${body('\\s{2,}')}(?![가-힣\u4e00-\u9fff]))` : `(?<![a-z0-9]|\\b(?:sub|don|phieu|thuc)[ -])${body('')}(?![a-z])`);
    cache.set(word, re);
  }
  return re;
}

/** 값이 아니라 다른 항목의 이름이다. 여기서 값을 끊는다 */
const STOPS = ['대표자', '대표이사', '대표', '성명', '주소', '사업장', '등록번호', '사업자등록번호', '사업자번호', '전화', '업태', '종목', '공급받는자', '공급받는 자', '비고', '담당', '(인)', '받은금액', '거스름돈', 'tel', 'address', 'phone', 'fax', 'bill to', 'ship to', 'swift', 'bank', 'dia chi', 'dien thoai', '地址', '电话'];

interface Line { raw: string; low: string }

/** 큰 제목은 글자 인식이 위아래 두 줄로 갈라 읽는다. 위쪽 조각은 받침이 빠지고 ㅜ가 ㅡ로 보여 '영수증'이 '여스즈'가, '매출전표'가 '츠저고'가 된다. 한 글자만 틀린 것과 함께 제 이름으로 되돌린다 */
const TORN = /[추츠즈]\s?[저져]\s?[표포고](?![가-힣])|여\s{0,3}[스ㅅ]\s{0,3}[즈츠=]|^\s*[스ㅅ]\s?즈\s*$|[경염명]\s?수\s?증(?![가-힣])|영\s?수\s?[중층즘](?![가-힣])|(?<![가-힣])영\s?수\s*$/;

function toLines(text: string): Line[] {
  return text.slice(0, MAX_CHARS).normalize('NFC').split(/\r?\n/).map((l) => l.replace(/[\t\u00a0\u3000]/g, '   ').replace(/[ㆍ·]{2,}|[.]{4,}|_{3,}|[|│┃]/g, '   ').trimEnd().slice(0, 1000)).filter((l) => l.trim())
    .slice(0, MAX_LINES).map((l, i) => { const raw = i < 8 ? l.replace(TORN, '영수증') : l; return { raw, low: fold(raw) }; });
}

/** 문서의 이름이거나 그 문서에만 있는 말의 무게. 이보다 가벼운 말('공급가액', '납품일')은 다른 문서에도 적힌다 */
const NAMED = 4;
/** 여기서 읽지 않는 문서의 제목. 빈칸을 뺀 글에서 찾는다 */
const OTHER_DOC = /(?:견적|발주|주문|청구|신청|결의|품의|보고|확인|증명|내역|이체|송금)[서증표]|^(?:quotation|quote|(?:purchase|sales)order|orderconfirmation)$/m;
/** 영수증 아래에 적는 안내. '세금계산서 대용으로 쓸 수 없습니다'가 적힌 문서는 세금계산서가 아니다. 빈칸을 뺀 글에서 찾는다 */
const NOT_TAX = /세금계산서(?:[^\n]{0,20}(?:않|못|없|안됩|불가)|[를로의]?\n?(?:대용|대신|대체|갈음))/g;
/** 카드나 현금으로 낸 줄. 해외 가게는 영수증에도 'Rechnung'이나 'TAX INVOICE'라고 적는다 */
const PAID = /(?<![a-z])(?:visa|master ?card|amex|girocard|kartenzahlung|karte|kartu|tunai|(?:credit|debit|by) card|cash|change)(?: (?:tend(?:er(?:ed)?)?|ending in|eur))?[^a-z\n]{0,24}\d|^bar(?: eur)?[^a-z\n]{1,20}\d/m;

function detectKind(lines: Line[]): DocKind {
  const head = lines.slice(0, 8).map((l) => l.low.replace(/\s+/g, ' ')).join('\n');
  const all = lines.slice(0, 200).map((l) => l.low.replace(/\s+/g, ' ')).join('\n');
  // 제목은 글자 한둘을 잘못 읽어도 알아본다
  const titles = lines.slice(0, 5).map((l) => l.low.replace(/\s+/g, ' ').trim()).filter((t) => t.length < 40);
  // 한글 이름은 '간이영수증', '전자세금계산서'처럼 앞에 다른 말이 붙는다
  const [headTight, allTight] = [head, all].map((t) => t.replace(/ /g, '').replace(NOT_TAX, ''));
  let best: DocKind = 'unknown';
  let top = 2.5;
  /** 고른 종류의 이름이 문서에 있는지 */
  let named = false;
  for (const k of DOC_KINDS) {
    let n = 0;
    let name = false;
    // 제목 자리에 있는 말은 두 번 센다
    for (const [w, weight] of KINDS[k].signs) {
      const ko = w.length >= 3 && HANGUL.test(w) ? w.replace(/ /g, '') : null;
      // 중국어 문서 이름은 '收银小票'처럼 다른 말에 이어 붙인 끝에 온다. '账户名称' 가운데의 '户名'은 아니다
      const re = /^[\u4e00-\u9fff]+$/.test(w) ? new RegExp(`(?<![\u4e00-\u9fff])${w}|${w}(?![\u4e00-\u9fff])`) : wordRe(w);
      const title = w.length >= 8 && titles.some((t) => distance(t, w) <= Math.floor(w.length / 6));
      const found = [ko ? allTight.includes(ko) : re.test(all), ko ? headTight.includes(ko) : re.test(head)].filter((x) => x || title).length;
      n += weight * found;
      if (found && weight >= NAMED) name = true;
    }
    if (n > top) { top = n; best = k; named = name; }
  }
  const other = OTHER_DOC.test(lines.slice(0, 5).map((l) => l.low.replace(/\s/g, '')).join('\n'));
  const slip = !other && looksReceipt(lines);
  if (named || best === 'receipt') return best === 'invoice' && slip && PAID.test(all) ? 'receipt' : best;
  return slip ? 'receipt' : other ? 'unknown' : best;
}

const CLOCK = /(?<!\d)([01]\d|2[0-3])\s?:\s?([0-5]\d)(?:\s?:\s?([0-5]\d))?(?!\d)/;
/** 제목이 없거나 제목을 못 읽은 영수증. 쓴 시각과 합계가 있고 사업자번호, 세금, 카드 가운데 하나가 함께 있다. 견적서와 발주서에는 시각을 적지 않는다 */
function looksReceipt(lines: Line[]): boolean {
  const some = lines.slice(0, 80);
  const low = some.map((l) => l.low).join('\n');
  const tight = low.replace(/[^\S\n]+/g, '');
  if (!/합계|총액|총금액|결제금액|승인금액|받을금액/.test(tight) && !(/금액/.test(tight) && /승인번호/.test(tight)) && !/(?<![a-z])(?:total|amount due|tong cong|tong tien|summe|gesamt|betrag|jumlah)(?![a-z])/.test(low)) return false;
  if (!/부가세|부가가치세|과세|면세|카드|현금|승인번호/.test(tight) && !/\b(?:tax|vat|card|cash|visa|master ?card|amex|auth|thue|mst|mwst|karte|ppn|kartu)\b/.test(low) && !/\d{3}-\d{2}-\d{5}(?!\d)/.test(fixDigits(low))) return false;
  const days = some.flatMap((l) => dateIn(l.raw, true)?.value ?? []);
  return days.some((d) => d.length > 10) || (days.length > 0 && CLOCK.test(fixDigits(low)));
}

/** 이름표 바로 뒤에 이런 말이 이어지면 다른 항목이다. '가맹점번호', '공급자 등록번호', '공급자 서명', '"을"이라 한다', 'Merchant Copy', '합계수량', '부가세 면세물품가액', '세금계산서', 'Tax ID' */
const OTHER: Partial<Record<FieldSpec['type'], RegExp>> = {
  text: /^\s?(?:(?:[가-힣]{0,5}번호|정보|코드|주소|전화|성명|대표자|서명|날인|확인|보관용|용)(?![가-힣])|(?:no|id|code|copy|signature)\b|["”'’]\s?이?라\s?(?:고|한|하|함|칭)|이라\s?(?:한다|하고|함|칭))/,
  money: /^[\s-]?(?:수량(?!\s?\/)|건수|과세|면세|포인트|할인|계산서|(?:items?|qty|quantity|pcs|tax|vat|discount|savings?|points?|id|no|number|reg|invoice)\b)/,
};

/** 번호에는 따옴표를 쓰지 않는다. 숫자 사이의 따옴표는 7의 획을 잘못 읽은 것이다 */
const MARK = /(?<=[\d-])["'’‘](?=\d)/g;

/** 가운데를 가린 카드번호의 뒤 네 자리. 장식으로 찍은 별표 아래의 연도는 아니다 */
const MASKED = /[*xX#+]{2,}[ .-]*(\d{4})(?![-./년\d])/;

/** 이름 뒤에 온 글에서 값만 남긴다. currency는 문서의 통화다 */
function readValue(spec: FieldSpec, rest: string, currency: string | null): { value: FieldValue; alt?: string[]; doubt?: number } | null {
  // 금액은 숫자에 바로 붙은 빼기표를 남긴다. '합계 - 45,200'이나 '합계-45,200'의 줄표는 빼기가 아니다
  let s = rest.replace(spec.type === 'money' ? /^(?:[\s:：.=)\]*#_]|-(?![₩￦$€£]?\d)|(?<![\s:：])-)+/ : /^[\s:：.\-=)\]*#_]+/, '').trim();
  if (['bizno', 'account', 'code'].includes(spec.type)) s = s.replace(MARK, '');
  if (!s) return null;
  switch (spec.type) {
    case 'money': case 'qty': {
      const n = spec.type === 'money' ? moneyIn(s, currencyIn(s) ?? currency) : numbersIn(s)[0]?.value ?? null; return n == null ? null : { value: n };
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
        const m = MASKED.exec(s) ?? /^\D{1,20}\((\d{4})\)/.exec(s) ?? /(\d{4})\D*$/.exec(fixDigits(s.split(/\s{2,}|\(|승인/)[0]));
        if (m) return { value: m[1] };
        // 별표 뒤의 0을 괄호로, 1을 ]로 읽는 일이 잦다
        const odd = /[()O][ ]?([\d()O\]]{3})$/.exec(s);
        const tail = odd && `0${odd[1].replace(/[()O]/g, '0').replace(/\]/g, '1')}`;
        return tail ? { value: tail, doubt: 35 } : null;
      }
      // 발주번호의 PO는 'P0'이나 'ㅁ0'으로 읽히기도 한다. 표의 세로줄이 그 앞에 'ㅇ'으로 붙기도 한다('_ㅇ ㅁ02610-0024')
      if (spec.key === 'po_no') s = s.replace(/^[^\dA-Za-z]{0,6}ㅁ(?=0\d)/, 'P');
      // 하이픈 앞뒤가 벌어진 번호는 붙인다
      const m = /[A-Z0-9][A-Z0-9\-/_.]{2,39}/i.exec(s.replace(/(?<=[A-Z0-9]) ?[-–] ?(?=[A-Z0-9])/gi, '-'));
      return m && /\d/.test(m[0]) ? { value: m[0].replace(/[.\-/]+$/, '').replace(spec.key === 'po_no' ? /^P0(?=[-\d])/i : /^$/, 'PO') } : null;
    }
    default: {
      // '수급인(을) : (주)다솜부품', '새벽건재 (대표 노을빛)', '새벽건재(이하 "을"이라 함)은'
      const t = s.replace(/^\([^()]{1,8}\)\s*[:：]\s*/, '').replace(/^\(?(?:상호|법인명|명)(?:\)\s*[:：]?|\s*[:：]|\s)[\s_]*/, '').replace(/\s*\((?:이하|대표(?:자|이사)?|점주|담당)(?![가-힣]).*$/, '').split(/\s{3,}/)[0].replace(/\s+/g, ' ').replace(/[\s,:;(]+$/, '');
      return NAME_LIKE.test(t) ? { value: t.slice(0, 120) } : null;
    }
  }
}

export function extractText(text: string, kindHint?: DocKind | null, base = 95): Extracted {
  const lines = toLines(text);
  const kind = kindHint && kindHint !== 'unknown' ? kindHint : detectKind(lines);
  const specs = KINDS[kind].fields;
  const out: Extracted = { kind, values: {}, confidence: {}, alts: {}, lines: [] };
  if (kind === 'unknown') return out;
  const korean = isKorean(lines);
  const currency = currencyIn(lines.map((l) => l.raw).join('\n')) ?? (korean ? 'KRW' : null);

  const labels = [...new Set([...specs.flatMap((x) => x.words), ...STOPS])].filter((w) => w.length > 1).map((w) => ({ w, re: wordRe(w) }));
  /** 다음 항목 이름이 나오면 거기서 끊는다 */
  const cut = (raw: string, low: string, own: string, same: string[]): string => {
    let end = raw.length;
    for (const l of labels) {
      if (own.includes(l.w) || same.includes(l.w)) continue;
      const m = l.re.exec(low);
      // 상호 안에 들어 있는 말('한들은행 물류')은 이름표가 아니다. 앞이 벌어져 있거나 뒤에 쌍점이 있을 때만 끊는다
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
  const pieces = table.items.reduce((t, x) => t + (x.qty ?? 0), 0);
  /** 표의 합계 줄에는 금액 앞에 수량의 합이 온다 */
  const afterPieces = (s: string): string => { const x = numbersIn(s); return pieces && x.length > 1 && x[0].value === pieces ? fixDigits(s).slice(x[0].at + x[0].raw.length) : s; };
  /** 공급받는 쪽의 칸이 먼저 오는 문서에서는 '공급자' 칸이 나올 때까지의 상호와 등록번호가 우리 것이다 */
  const [ours, theirs] = [/^[^가-힣a-z\d]*공\s*급\s*받\s*는\s*자(?!\s*(?:보\s*관\s*)?용)/, /^[^가-힣a-z\d]*공\s*급\s*자/].map((re) => lines.findIndex((l) => re.test(l.low)));
  for (const spec of specs) {
    const tries: { value: FieldValue; alt?: string[]; score: number }[] = [];
    spec.words.forEach((w, rank) => {
      if (tries.some((t) => t.score >= base - 8)) return;
      for (const [i, l] of lines.entries()) {
        if (i >= table.from && i < table.to) continue;
        if (ours >= 0 && i >= ours && i < theirs && (spec.type === 'text' || spec.type === 'bizno')) continue;
        const m = wordRe(w).exec(l.low);
        if (!m) continue;
        const from = m.index + m[0].length;
        if (OTHER[spec.type]?.test(l.low.slice(from))) continue;
        const penalty = Math.min(rank, 6);
        const rest = cut(l.raw.slice(from), l.low.slice(from), w, spec.words);
        const right = readValue(spec, spec.type === 'money' ? afterPieces(rest) : rest, currency);
        if (right) { tries.push({ ...right, score: base - penalty - (right.doubt ?? 0) }); break; }
        const next = lines[i + 1];
        // 'STORE #0042'의 아래 줄은 상호가 아니다
        if (!next || (i + 1 >= table.from && i + 1 < table.to) || (spec.type === 'text' && /\d/.test(rest))) continue;
        // 이름이 가로로 늘어선 표는 같은 순서의 칸을 읽는다
        const heads = l.raw.trim().split(/\s{2,}/);
        const cells = next.raw.trim().split(/\s{2,}/);
        // 맨 뒤의 수정사유와 비고 칸은 비어 있기 일쑤다
        while (heads.length > cells.length && /^(?:비\s?고|적\s?요|수정사유|remarks?)$/.test(fold(heads.at(-1)!))) heads.pop();
        const at = heads.findIndex((h) => wordRe(w).test(fold(h)));
        let below: ReturnType<typeof readValue> = null;
        const isLabel = (x: string): boolean => labels.some((n) => n.re.exec(fold(x))?.index === 0);
        if (heads.length > 1 && heads.length === cells.length && at >= 0 && heads.filter(isLabel).length >= heads.length * 0.6 && !isLabel(cells[at])) below = readValue(spec, cells[at], currency);
        else if (countLabels(l.low) > 1 && spec.type === 'money') { const order = moneyOrder(l.low, specs, spec); const xs = numbersIn(next.raw); if (order.of === xs.length && xs[order.at]) below = { value: xs[order.at].value }; } else if (countLabels(l.low) <= 1 && countLabels(next.low) === 0) below = readValue(spec, next.raw, currency);
        if (below) { tries.push({ ...below, score: base - penalty - 8 }); break; }
      }
    });
    if (!tries.length) { const v = readMisspelt(spec, lines, labels, cut, currency); if (v) tries.push({ ...v, score: base - 12 }); }
    const best = tries.sort((a, b) => b.score - a.score)[0];
    if (!best) continue;
    out.values[spec.key] = best.value;
    out.confidence[spec.key] = Math.max(5, Math.round(best.score));
    if (best.alt?.length) out.alts[spec.key] = best.alt;
  }
  const party = TOP_PARTY[kind];
  if (party && out.values[party] == null) {
    const top = topName(kind, lines, table.from, labels, korean);
    if (top) { out.values[party] = top.name; out.confidence[party] = Math.max(5, Math.round(base - (top.short ? 40 : 30))); }
  }
  fallback(kind, lines, out, base);
  // 취소하거나 되돌린 문서의 금액은 모두 음수로 둔다. 영수증의 한 금액에만 붙은 빼기표는 이름표와 값 사이에 그은 줄로 본다
  const sums = specs.filter((s) => s.type === 'money').flatMap((s) => { const v = out.values[s.key]; return typeof v === 'number' ? [[s.key, v] as const] : []; });
  const back = (kind === 'receipt' && lines.slice(0, 80).some((l) => CANCELLED.test(l.low.replace(/[^가-힣a-z\d]/g, '')))) || ((sums.length > 1 || kind !== 'receipt') && sums.every(([, v]) => v <= 0));
  for (const [k, v] of sums) out.values[k] = back ? -Math.abs(v) : Math.abs(v);
  return out;
}

/** 취소하거나 환불한 전표임을 알리는 줄. 기호와 빈칸을 뺀 글에서 찾는다. '취소 시 영수증을 지참해 주세요' 같은 안내 글과 '환불금액 0'은 아니다 */
const CANCELLED = /^(?:신용|체크|현금|카드|매출|전표|영수증|승인|거래|결제|구매|판매|주문|구분|유형|종류|고객용|가맹점용)*(?:취소|환불|반품)(?:전표|영수증|거래|승인|매출|결제|완료)*$|^(?:취소|환불|반품)(?:승인)?(?:일시|일자|시각|금액)[1-9]|^원(?:승인|거래)(?:일시|일자|번호)\d|^(?:sales?|transaction|type|receipt)*(?:refund(?:ed)?|void(?:ed)?|cancell?ed)(?:sales?|receipt|transaction)*$/;

/** 이름표의 한 글자를 잘못 읽은 줄('승민번호 26110018')을 찾는다. 짧은 이름은 다른 항목과 헷갈려 넷 이상일 때만 */
function readMisspelt(spec: FieldSpec, lines: Line[], labels: { w: string; re: RegExp }[], cut: (raw: string, low: string, own: string, same: string[]) => string, currency: string | null): ReturnType<typeof readValue> {
  const words = spec.words.map((w) => w.replace(/\s/g, '')).filter((w) => w.length >= (HANGUL.test(w) ? 4 : 7));
  for (const l of lines) {
    const head = /^\s*(\S+(?: \S+){0,3}?)(?=\s{2,}|\s*[:：])/.exec(l.low);
    if (!head) continue;
    const mine = head[1].replace(/\s/g, '');
    if (labels.some((x) => x.w.replace(/\s/g, '') === mine) || !words.some((w) => w.length === mine.length && distance(w, mine) === 1)) continue;
    const v = readValue(spec, cut(l.raw.slice(head[0].length), l.low.slice(head[0].length), mine, spec.words), currency);
    if (v) return v;
  }
  return null;
}

/** 금액 이름이 한 줄에 늘어서 있을 때 몇 번째인지 */
function moneyOrder(low: string, specs: FieldSpec[], me: FieldSpec): { at: number; of: number } {
  const found = specs.filter((s) => s.type === 'money').flatMap((s) => { const at = Math.min(...s.words.map((w) => wordRe(w).exec(low)?.index ?? Infinity)); return Number.isFinite(at) ? [{ s, at }] : []; }).sort((a, b) => a.at - b.at);
  return { at: found.findIndex((x) => x.s === me), of: found.length };
}

const NAME_LIKE = /[A-Za-z가-힣\u00c0-\u1eff\u4e00-\u9fff]{2}|[A-Z] ?& ?[A-Z]/;
/** 한글로 적은 문서인지 */
const isKorean = (lines: Line[]): boolean => lines.filter((l) => /[가-힣]{2}/.test(l.raw)).length * 4 >= lines.length;

// ───────────── 이름표 없는 상호 ─────────────

const TOP_PARTY: Partial<Record<DocKind, string>> = { receipt: 'merchant', invoice: 'supplier', statement: 'supplier' };
/** 문서 이름이 적힌 줄. 빈칸을 뺀 글에서 찾는다 */
const TITLES = /영수[증서]|매출전표|승인전표|계산서|명세[서표]|거래명세|납품서|견적서|계약서|통장사본|고[객개][용요]|가맹점용|보관용|지출증빙|^\W*(?:신용|카드|매출|승인|거래|결제)*(?:승인|취소)\W*$|hoadon|phieu|bienlai/;
/** 영문 문서 이름과 인사말. 다른 낱말이 섞인 'Original Waffle Barn' 같은 상호는 남는다 */
const TITLE_EN = /^\W*(?=.*\b(?:receipt|invoice|bill|folio|slip|statement|copy|void|refund|return|sales?|welcome|thanks?)\b)(?:(?:receipt|invoice|bill|folio|slip|statement|copy|original|duplicate|reprint|customer|merchant|cardholder|guest|sales?|cash|credit|debit|card|tax|commercial|proforma|official|void|refund|return|of|lading|welcome|to|thanks?|you|your|for|visit(?:ing)?|please|come|again)\b\W*)+$|^\W*(?:(?:tax|commercial|proforma|sales) )?(?:invoice|receipt)\b/;
/** 상호가 아닌 줄. 첫말 뒤에 한글이 바로 이어지면 '대표칼국수'나 '주문진횟집' 같은 상호다 */
const NOT_NAME = /^(?:대표(?:자|이사)?|점주|사장|주소|소재지|사업장\S*|사업자\S*|전화|테이블|좌석|객실|담당자?|직원|계산원|포스|주문|포장|배달|매장\s?(?:식사|이용|내)|일시불|\S*(?:번호|일시|일자|날짜|시간|시각|금액|구분|종류|방법|수단|성명))(?![가-힣])|귀\s?[하중]\s*$|(?:니다|세요|십시오|까요)[\s.~]*$|^(?:thank|dear)\b|^(?:no|order|table|check|ticket|server|cashier|guests?|terminal|register|pos|tid|mid)\b[\s.:#]*\d/;
const ADDRESS = /^(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충[북남청]|전[북남라]|경[북남상]|제주)\S*\s+\S*[시군구읍면](?!\S)|[가-힣\d](?:로|길)\s?\d[\d-]*(?:번길\s?\d[\d-]*)?\s*(?:[,(].*|\S*[층호])?$|[가-힣][동리]\s?\d+(?:-\d+)?(?:번지)?\s*(?:[,(].*|\S*[층호])?$|^\d+\w?\s.*,|,\s*(?:[a-z]{1,3}[- ])?\d{4,6}\b|\d.*\b(?:street|st|avenue|ave|blvd|road|rd|lane|ln|drive|dr|highway|hwy)\b|\d\s?号/;
/** 상호 뒤에 한 줄로 붙여 적은 대표자, 전화번호, 사업자번호 */
const TAIL = /(?:\s+\(?(?:대표(?:자|이사)?|점주|사업자\S*|주소|전화(?:번호)?|tel|fax|t(?=[.:])|\d?ㅜ)(?![가-힣a-z])|[\s(☎]*(?:0\d{1,2}[)\-. ]{1,2}\d{3,4}[-. ]\d{4}|1\d{3}-\d{4}|\d{3}\)? ?-?\d{3}-\d{4}|\d{3}-\d{2}-\d{5})).*$/i;
/** 품목이나 합계처럼 금액이 적힌 줄. 상호는 그 위에 있다 */
const PRICED = /\d{1,3}(?:[.,]\d{3})+\s?(?:원|d|vnd)?\s*$|[$€£₩]\s?\d/;

/** 받침을 뗀 글. 큰 글자의 위쪽만 읽히면 '매출전표'가 '매추저표'가 된다 */
const noFinal = (s: string): string => s.replace(/[가-힣]/g, (c) => String.fromCharCode(c.charCodeAt(0) - ((c.charCodeAt(0) - 0xac00) % 28)));

/** 'DKO', 'QV', 'W&K'처럼 짧은 영문. 갈라진 제목의 위쪽 조각('HAE', 'IN AB')과 모양이 같아 한글 문서에서는 자리를 보고 받는다. 결제 대행사와 카드의 이름은 상호가 아니다 */
const SHORT = /^(?!(?:nice|kicc|kis|ksnet|kovan|jtnet|smartro|koces|fdik|visa|master|amex|jcb|bc|van|pos|tel|fax|ic|no|vat|krw|ok)\b)(?!(?:.*\d){3})(?=(?:.*[a-z]){2})(?=.*[a-np-z])[a-z\d&.'’+ -]{2,12}$/;

/** 문서 이름 바로 아래나 맨 위에 이름표 없이 적힌 상호. short는 짧은 영문이라 덜 미더운 것 */
function topName(kind: DocKind, lines: Line[], table: number, labels: { w: string; re: RegExp }[], korean: boolean): { name: string; short: boolean } | null {
  const top = lines.slice(0, Math.min(10, ...[table, lines.findIndex((l) => PRICED.test(l.low))].filter((i) => i >= 0)));
  const word = korean ? /[가-힣]{2}|[A-Z][a-z]{2}|[A-Z]{5}|[a-z]{4}/ : /[A-Za-z\u00c0-\u1eff]{3}|[가-힣\u4e00-\u9fff]{2}|^[A-Z]{2}$|[A-Z] ?& ?[A-Z]/;
  const shop = KINDS[kind].fields.find((f) => f.key === TOP_PARTY[kind])!.words;

  const isTitle = (text: string): boolean => {
    const low = fold(text).trim();
    const tight = low.replace(/\s/g, '');
    return TITLES.test(tight) || (!HANGUL.test(low) && TITLE_EN.test(low))
      || KINDS[kind].signs.some(([w]) => (HANGUL.test(w) ? w.length >= 4 && distance(noFinal(w), noFinal(tight)) <= 1 : w.length >= 8 && distance(w, low) <= 2))
      // 갈라진 제목의 아래쪽 조각. 받침 ㅇ과 ㅜ가 'oOTo'나 'OT ㅇ'로 보인다
      || (korean && /(?<!\S)(?=\S*[tㅜ])[o0tㅇㅜ©]{2,}(?!\S)/.test(low));
  };
  /** 이름표로 시작하는 줄. 영문은 'Card House Cafe'처럼 상호의 첫 낱말일 수도 있어 값이 따라올 때만 */
  const isLabelled = (low: string): boolean => labels.some((n) => { const m = n.re.exec(low); return m?.index === 0 && (HANGUL.test(n.w) ? /^(?![가-힣])/ : /^\s*$|^\s{2,}|^\s*[:：#*\d]/).test(low.slice(m[0].length)); });
  /** 상호로 읽히는 줄. 상호가 있을 자리인데 알아볼 수 없게 읽힌 줄은 이름이 빈칸이고, 주소나 번호처럼 상호가 올 자리가 아니면 null */
  const nameOf = (l: Line): { name: string; sure: boolean; short: boolean } | null => {
    const bare = l.raw.replace(/^[^\p{L}\p{N}(]+/u, '').replace(TAIL, '');
    const low = fold(bare);
    if (/[:：]/.test(bare) || isLabelled(low) || dateIn(bare)) return null;
    // 상호와 문서 이름을 좌우에 적기도 한다
    const all = bare.trim().split(/\s{4,}/);
    const cells = all.filter((c) => !isTitle(c));
    if (!cells.length || (cells.length === 1 && (NOT_NAME.test(low) || ADDRESS.test(low)))) return null;
    // 두 칸이면 앞 칸은 잘못 읽은 '가맹점'이다. 제대로 읽힌 다른 이름표라면 그 값은 상호가 아니다
    const first = cells[0].replace(/\s/g, '');
    if (cells.length > 1 && /[가-힣]{2}/.test(first) && !shop.some((w) => w.length === first.length && distance(w, first) === 1)) return null;
    const name = cells.at(-1)!.replace(/\s+/g, ' ').replace(/[^\p{L}\p{N}).]+$/u, '');
    const sure = cells.length === 1;
    if (NOT_NAME.test(fold(name)) || !/\p{L}|^\d{1,2}$/u.test(name)) return null;
    const clean = !/[=|\\{}<>^_~ㄱ-ㅎㅏ-ㅣ]/.test(name);
    if (clean && word.test(name)) return { name: name.slice(0, 120), sure, short: false };
    // 'COV'는 'cov'로도 읽힌다. 대문자와 소문자가 섞인 것('iL', 'Jp')은 잘못 읽은 글이다
    if (clean && SHORT.test(name.toLowerCase()) && (name === name.toUpperCase() || name === name.toLowerCase())) return { name: name.toUpperCase(), sure, short: true };
    return all.length === 1 ? { name: '', sure, short: true } : null;
  };
  const title = top.findIndex((l) => l.raw.trim().split(/\s{4,}/).some(isTitle));
  const [above, below] = [top.slice(0, title + 1), top.slice(title + 1)].map((ls) => ls.flatMap((l) => nameOf(l) ?? []));
  const long = [...below, ...above].filter((x) => x.name && !x.short);
  const whole = below.filter((x) => x.sure);
  const got = title < 0
    // 제목을 못 찾았으면 짧은 영문은 다른 이름이 없을 때만 받는다. 제목의 조각이 먼저 오므로 맨 뒤의 것을 고른다
    ? long.find((x) => x.sure) ?? long[0] ?? below.filter((x) => x.name && !/^[aehnrs ]*$/i.test(x.name)).at(-1)
    // 상호는 제목 아래에 있다. 거기에 알아볼 수 없게 읽힌 줄뿐이면 그것이 상호이므로 제목 위의 조각을 대신 적지 않는다
    : whole.find((x) => x.name) ?? (whole.length ? undefined : long.find((x) => x.sure) ?? long[0]);
  if (!got) return null;
  // 'QV' 아래에 '광교중앙점'을 따로 적은 것
  const next = got.short ? below[below.indexOf(got) + 1] : undefined;
  return { name: next?.sure && /^[가-힣\d ]{2,14}점$/.test(next.name) ? `${got.name} ${next.name}` : got.name, short: got.short };
}

/** 이름표 없이 적힌 것을 자리로 짐작한다 */
function fallback(kind: DocKind, lines: Line[], out: Extracted, base: number): void {
  const set = (key: string, value: FieldValue | undefined, score: number, alt?: string[]): void => {
    if (value == null || out.values[key] != null) return;
    out.values[key] = value;
    out.confidence[key] = Math.max(5, Math.round(score));
    if (alt?.length) out.alts[key] = alt;
  };
  const all = lines.map((l) => l.raw).join('\n').replace(MARK, '');
  const spec = (key: string) => KINDS[kind].fields.find((x) => x.key === key);
  if (spec('biz_no') && out.values.biz_no == null) { const m = /(?<!\d)\d{3}\s?-\s?\d{2}\s?-\s?\d{5}(?!\d)/.exec(fixDigits(all)); if (m) set('biz_no', m[0].replace(/\s/g, ''), base - 15); }
  if (kind === 'receipt') {
    if (out.values.used_at == null) {
      // 교환 기한과 유효기간은 쓴 날이 아니다. 시각까지 적힌 날짜가 먼저다
      const days = lines.filter((l) => !/기\s?한|유효|만료|까지|expir|valid/.test(l.low)).flatMap((l) => dateIn(l.raw, true) ?? []);
      const d = days.find((x) => x.value.length > 10) ?? days[0];
      if (d) set('used_at', d.value, base - 15, d.alt);
    }
    // '카드 0010 승인 90112233'. 금액이나 날짜가 아닌 것만
    if (out.values.approval_no == null) { const m = /(?<![가-힣])승인\s{0,3}[:：#]?\s{0,3}(?!20\d\d[01]\d[0-3]\d(?!\d))([A-Z]?\d{6,10})(?!\d|[-./:,원]|\s?\d{1,2}:)/.exec(all); if (m) set('approval_no', m[1], base - 15); }
    if (out.values.card_last4 == null) { const m = MASKED.exec(all); if (m) set('card_last4', m[1], base - 10); }
    // 시각이 다른 줄에 따로 적힌 영수증. 타거나 들어온 때와 영업시간은 낸 때가 아니다
    const day = out.values.used_at;
    if (typeof day === 'string' && day.length === 10) { const t = CLOCK.exec(fixDigits(lines.filter((l) => !/입차|승차|체크인|영업\s?시간|上车|check-?in|open/.test(l.low)).map((l) => l.raw).join('\n'))); if (t) { const at = ` ${t[1]}:${t[2]}:${t[3] ?? '00'}`; out.values.used_at = day + at; if (out.alts.used_at) out.alts.used_at = out.alts.used_at.map((d) => d.slice(0, 10) + at); } }
  }
  // 통장 사본에는 은행 이름이 이름표 없이 제목 옆에 적혀 있다
  if (kind === 'bankbook') set('bank', /(?<![가-힣])[가-힣]{2,10}(?:은행|뱅크|금고|증권)(?![가-힣])/.exec(all)?.[0], base - 20);
  if (kind === 'contract') {
    // '…(이하 "갑"이라 한다)와 주식회사 라온정밀(이하 "을"이라 한다)은'
    const party = /(?:^|\)\s?[와과및,]\s)\s*((?:(?!\)\s?[와과및,]\s)[^\n]){2,60}?)\s?\(\s?이하\s?["“'‘「]?\s?을/m.exec(all);
    if (party) set('party', party[1].replace(/^(?:수급[인자]|공급[인자]|도급[인자]|수탁자|계약상대자)\s+/, ''), base - 10);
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
  // '합계' 대신 '계'나 '총 계'만 적은 서식. 수량의 합이 앞에 오기도 한다
  const [sumKey, sumLine] = [TOTAL_KEY[kind], lines.find((l) => /^[^가-힣a-z\d]*(?:총\s*)?계(?:\s{2,}|\s*[:：])/.test(l.low))];
  if (sumKey && sumLine) set(sumKey, numbersIn(sumLine.raw).map((x) => x.value).sort((a, b) => Math.abs(b) - Math.abs(a))[0], base - 15);
  if (out.values.currency == null) { const c = currencyIn(all); if (c) set('currency', c, base - 10); }
  if (kind === 'receipt' || kind === 'tax_invoice') {
    // '합계'를 못 읽었으면 공급가액과 세액으로 채운다
    const [s, v] = [out.values.supply, out.values.vat];
    if (typeof s === 'number' && typeof v === 'number') set('total', s + v, base - 20);
    // 사진에서 '23,727원'이 '23 7072'처럼 갈라지면 앞 조각만 읽힌다. 합계에 견줘 너무 작고 같은 줄에 숫자가 또 있으면 비워 둔다
    const t = out.values.total;
    // 고른 금액의 8%나 10%가 부가세이고 둘을 더한 금액이 따로 적혀 있으면, 고른 것은 부가세를 뺀 금액이다. 부가세를 넣은 합계라면 비율이 딱 떨어지지 않는다
    if (kind === 'receipt' && typeof t === 'number' && typeof v === 'number' && t && v) {
      const [sum, slack] = [Math.round((t + v) * 100) / 100, Number.isInteger(t) ? 1 : 0.011];
      if (Math.abs(v - (t * Math.round((v / t) * 100)) / 100) <= slack && lines.some((l) => numbersIn(l.raw).some((x) => x.value === sum))) { out.values.total = sum; out.confidence.total = Math.max(5, Math.round(base - 20)); }
    }
    // 쉼표를 숫자로 읽으면(11,273원이 118073) 부가세가 합계만큼 커지기도 한다. 부가세가 합계의 절반을 넘는 나라는 없다
    if (typeof t === 'number' && typeof v === 'number' && t > 0 && v > 0 && (v > t / 2 || (v < t * 0.01 && lines.some((l) => /부\s?가\s?세|세\s?액|vat|tax/.test(l.low) && numbersIn(l.raw).length > 1)))) { delete out.values.vat; delete out.confidence.vat; delete out.alts.vat; }
  }
}

// ───────────── 품목표 ─────────────

const HEADS = [/품\s*목|품\s*명|상\s*품|내\s*역|description|item|ten hang|dien giai|品名|货物/, /수\s*량|qty|quantity|so luong|数量/, /단\s*가|unit\s?price|price|don gia|单价/, /금\s*액|공\s*급\s*가\s*액|amount|thanh tien|金额/];
/** 품목표를 끝내는 줄. 벌려 쓴 이름은 줄 앞이나 빈칸 뒤에서만 찾는다. '라면 세트'와 '종합 계산기', 'Taxi'는 품목이다 */
const TOTALS = /합계|총액|소계|결제|(?<![가-힣])(?:합\s*계|총\s*계|계(?![가-힣])|총\s*수?\s*량|총\s*액|소\s*계|부\s*가\s*세|세\s*액|공\s*급\s*가\s*액|결\s*제|받\s*을|면\s*세|비?\s*과\s*세)|\b(?:sub)?total|\b(?:vat|tax|tong|thue)\b|合计|总计/;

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
  if (!xs.length) return null;
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.005);
  const nameTo = (at: number) => raw.slice(0, at).replace(/^\s*\d{1,3}[.)]?\s+/, '').replace(/[\s:₩$€¥₫\\]+$/, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  for (let i = xs.length - 3; i >= 0; i -= 1) {
    const [q, u, a] = xs.slice(i, i + 3);
    if (near(q.value * u.value, a.value) && nameTo(q.at)) return { name: nameTo(q.at), qty: q.value, unit_price: u.value, amount: a.value };
  }
  // 수량과 단가를 곱해 금액이 나오지 않으면 이름이 읽힌 줄만 품목으로 본다
  if (!NAME_LIKE.test(raw)) return null;
  if (priced && xs.length >= 3) { const [q, u, a] = xs.slice(-3); if (nameTo(q.at)) return { name: nameTo(q.at), qty: q.value, unit_price: u.value, amount: a.value }; }
  if (xs.length >= 2) { const [q, a] = xs.slice(-2); if (nameTo(q.at)) return { name: nameTo(q.at), qty: q.value, unit_price: null, amount: a.value }; }
  const a = xs.at(-1)!;
  return nameTo(a.at) ? { name: nameTo(a.at), qty: null, unit_price: null, amount: a.value } : null;
}

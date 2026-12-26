// 문서와 원장의 한 건을 항목마다 견주고, 함께 보아야 알 수 있는 것을 찾아 쉬운 말로 적는다.
//
// 판정 기준
//   금액  같은 통화면 1원(소수점 통화는 0.01)까지 일치, 국내 금액은 10원까지 비슷함. 통화가 다르면 그달 환율로 바꿔 3% 안이면 비슷함
//   날짜  같으면 일치, 이틀까지 비슷함(적은 날과 장부에 올린 날이 다르다). 계약서의 날짜는 하루만 달라도 불일치
//   시각  10분 안이면 일치, 하루 안이면 비슷함(시차와 자정)
//   이름  법인격 표기, 띄어쓰기, 성조 표시를 뺀 글자가 같으면 일치, 70% 넘게 닮으면 비슷함
//   번호  기호와 띄어쓰기를 빼고 같으면 일치, 0과 O처럼 헷갈리는 글자만 다르면 비슷함
import type { DocCompare, DocKind, EntityNode } from '../api/contract.ts';
import type { Db, SqlValue } from '../db/types.ts';
import { DetectConfig } from '../detect/config.ts';
import { dateKo, dateTimeKo, dec, int, josa, won } from '../format.ts';
import { addDays, diffDays, hasTime, isWeekend } from '../time.ts';
import type { Level } from '../types.ts';
import type { FieldValue } from './extract.ts';
import { KINDS, formatOf } from './kinds.ts';
import type { FieldSpec } from './kinds.ts';
import { comparableApproval, ledgerCurrency, minutesApart, moneyText, nearestDate, rateOf, sameApproval } from './match.ts';
import type { DocValues, Ledger } from './match.ts';
import { bizNoValid, digitSlip, digitsOf, distance, lookalike, nameLike, plain, wholeMoney } from './values.ts';

/** row가 있으면 그 항목의 불일치를 풀어 적은 것이라 확인할 것을 셀 때 한 번만 센다 */
export interface Finding { level: Level; text: string; row?: string; /** 돈이 엉뚱한 곳으로 나갈 수 있는 일. 알림을 만들면 '위험'이 된다 */ critical?: true }

export interface CompareEnv { mart: Db; sys: Db; today: string; tree: EntityNode[] }

const LEDGER_NAME: Record<string, string> = { card_transactions: '법인카드 사용 내역', ap_invoices: '매입 송장', goods_receipts: '입고 기록', purchase_orders: '발주서', contracts: '계약 대장', vendors: '거래처 등록 정보', ar_invoices: '매출 전표' };

type Verdict = Pick<DocCompare, 'verdict' | 'note'>;
const same = (note?: string): Verdict => ({ verdict: '일치', ...(note ? { note } : {}) });
const near = (note: string): Verdict => ({ verdict: '비슷함', note });
const differ = (note?: string): Verdict => ({ verdict: '불일치', ...(note ? { note } : {}) });

// ───────────── 항목마다 견주기 ─────────────

function money(env: CompareEnv, d: DocValues, l: Ledger, key: string, a: number, b: number): Verdict {
  // 취소 전표의 금액은 음수인데, 원장은 취소한 거래도 쓴 금액을 그대로 적어 두곤 한다
  if (cancelled(d) && a < 0 && b > 0) { const v = money(env, d, l, key, -a, b); return v.note ? v : { ...v, note: '취소한 금액이라 부호만 다릅니다.' }; }
  const cur = ledgerCurrency(l, key);
  const mine = d.currency ?? cur;
  if (mine !== cur) {
    const day = String(l.values.used_at ?? l.values.issue_date ?? l.values.delivery_date ?? l.values.signed_date ?? env.today);
    const [from, to] = [rateOf(env.mart, mine, day), cur === 'KRW' ? 1 : rateOf(env.mart, cur, day)];
    if (from == null || !to) return differ('환율이 없어 금액을 견주지 못했습니다.');
    const krw = Math.round(a * from);
    const gap = Math.abs(a * from - b * to) / Math.max(1, Math.abs(b * to));
    const how = `${josa(moneyText(a, mine), '을', '를')} ${+day.slice(5, 7)}월 환율로 바꾸면 ${won(krw)}입니다.`;
    return gap <= 0.03 ? near(how) : differ(how);
  }
  const gap = Math.abs(a - b);
  if (gap <= (wholeMoney(cur) ? 1 : 0.011)) return same(gap ? '소수점 아래를 반올림한 차이입니다.' : undefined);
  if (cur === 'KRW' && gap <= 10) return near('끝자리를 반올림한 차이로 보입니다.');
  // 거래명세서는 부가세를 넣기도 하고 빼기도 한다
  if (d.kind === 'statement' && Math.abs(a - b * 1.1) <= 10) return near('문서에는 부가세가 들어 있습니다.');
  const slip = digitSlip(a, b);
  return differ(`${moneyText(gap, cur)} 차이입니다.${slip === '자리 바뀜' ? ' 숫자 두 자리의 순서가 바뀐 모양입니다.' : slip ? ' 숫자 한 자리만 다릅니다.' : ''}`);
}

function name(a: FieldValue, b: SqlValue, sure: string | null): Verdict {
  const k = nameLike(a, b);
  if (k === 1) return same();
  if (k >= 0.7) return near('이름 표기가 조금 다릅니다.');
  return sure ? near(sure) : differ();
}

function number(a: FieldValue, b: SqlValue): Verdict {
  if (plain(a) === plain(b)) return same(String(a) === String(b) ? undefined : '기호와 띄어쓰기만 다릅니다.');
  if (lookalike(a) === lookalike(b)) return near('0과 O, 1과 l처럼 헷갈리는 글자만 다릅니다.');
  const [x, y] = [digitsOf(a).replace(/^0+/, ''), digitsOf(b).replace(/^0+/, '')];
  return x.length >= 8 && x === y ? near('숫자는 모두 같고 앞에 붙은 글자만 다릅니다.') : differ();
}
/** 사진에서 글자 하나를 잘못 읽거나 옮겨 적다가 틀린 모양 */
const oneOff = (a: unknown, b: unknown): boolean => { const [x, y] = [digitsOf(a), digitsOf(b)]; return x.length === y.length && x !== y && distance(x, y) <= 1; };

function date(kind: DocKind, a: string, b: string): Verdict {
  const gap = diffDays(b, a);
  if (gap === 0) return same();
  const how = `문서가 ${Math.abs(gap)}일 ${gap > 0 ? '늦습니다' : '빠릅니다'}.`;
  return Math.abs(gap) <= 2 && kind !== 'contract' ? near(how) : differ(how);
}

function time(a: string, b: string): Verdict {
  if (!hasTime(a) || !hasTime(b)) return date('receipt', a, b);
  const gap = minutesApart(a, b);
  if (gap <= 10) return same();
  const how = gap < 60 ? `${gap}분 차이입니다.` : gap < 1440 ? `${dec(gap / 60, 1)}시간 차이입니다.` : `${Math.round(gap / 1440)}일 차이입니다.`;
  return gap <= 1440 ? near(how) : differ(how);
}

/** 취소하거나 환불한 전표 */
export const cancelled = (d: DocValues): boolean => d.kind === 'receipt' && Number(d.values.total) < 0;

/** 한 발주를 여러 번 나눠 받았을 때 모두 더한 수량 */
function receivedOf(mart: Db, entity: string, po: SqlValue): { qty: number; times: number } {
  const r = mart.get<{ q: number | null; n: number }>("SELECT sum(qty) AS q, count(*) AS n FROM goods_receipts WHERE entity_code = :e AND po_no = :po AND coalesce(result, '') <> '불합격'", { e: entity, po });
  return { qty: Number(r?.q ?? 0), times: Number(r?.n ?? 0) };
}

export function compareRows(env: CompareEnv, d: DocValues, l: Ledger, confidence: Record<string, number>): { rows: DocCompare[]; picked: Record<string, string> } {
  const rows: DocCompare[] = [];
  /** 두 가지로 읽히는 날짜 가운데 원장을 보고 고른 것 */
  const picked: Record<string, string> = {};
  const sameNo = !!d.values.biz_no && digitsOf(d.values.biz_no) === digitsOf(l.values.biz_no);
  for (const f of KINDS[d.kind].fields) {
    if (!(f.key in l.values)) continue;
    const erp = l.values[f.key] ?? null;
    let doc = d.values[f.key] ?? null;
    if ((doc == null && erp == null) || (f.optional && doc == null)) continue;
    let v: Verdict;
    if (doc == null) v = { verdict: '문서에 없음' };
    else if (erp == null || erp === '') v = { verdict: '원장에 없음', ...(f.key === 'card_last4' && l.row.card_id ? { note: '원장의 카드번호로는 끝 네 자리를 알 수 없어 견주지 않았습니다.' } : {}) };
    else {
      if (f.type === 'date' || f.type === 'datetime') {
        const day = nearestDate(d, f.key, erp);
        if (day && day !== doc) { picked[f.key] = day; doc = day; }
      }
      v = verdictOf(env, d, l, f, doc, erp, sameNo);
      if (f.key in picked || (typeof doc === 'string' && d.alts[f.key]?.length && v.verdict !== '불일치')) v = { ...v, note: [`날짜가 두 가지로 읽혀 원장과 맞는 ${dateKo(String(doc))}로 보았습니다.`, v.note].filter(Boolean).join(' ') };
      if (v.verdict === '불일치' && (confidence[f.key] ?? 100) < 60) v = { ...v, note: [v.note, '글자를 잘못 읽었을 수 있으니 원본을 확인해 주세요.'].filter(Boolean).join(' ') };
    }
    const cur = d.currency ?? l.currency;
    rows.push({ key: f.key, label: f.label, doc, erp, format: formatOf(f, cur === ledgerCurrency(l, f.key) ? cur : ''), ...v });
  }
  return { rows, picked };
}

function verdictOf(env: CompareEnv, d: DocValues, l: Ledger, f: FieldSpec, doc: string | number, erp: string | number, sameNo: boolean): Verdict {
  switch (f.type) {
    case 'money': return money(env, d, l, f.key, Number(doc), Number(erp));
    case 'date': return date(d.kind, String(doc), String(erp));
    case 'datetime': {
      const v = time(String(doc), String(erp));
      return v.verdict === '불일치' && cancelled(d) && String(doc) > String(erp) ? near(`${v.note} 원장에는 취소하기 전에 쓴 때가 적혀 있습니다.`) : v;
    }
    case 'currency': return String(doc).toUpperCase() === String(erp).toUpperCase() ? same() : differ();
    case 'bizno': return digitsOf(doc) === digitsOf(erp) ? same() : differ();
    case 'account': return digitsOf(doc) === digitsOf(erp) ? same() : differ(oneOff(doc, erp) ? '숫자 한 자리만 다릅니다.' : undefined);
    case 'qty': {
      if (Number(doc) === Number(erp)) return same();
      const all = l.ref_type === 'goods_receipts' ? receivedOf(env.mart, l.entity_code, l.values.po_no) : null;
      if (all && all.times > 1 && all.qty === Number(doc)) return same(`${all.times}번 나눠 받은 수량을 더한 것과 같습니다.`);
      return differ(`문서가 ${dec(Math.abs(Number(doc) - Number(erp)), 2)}개 ${Number(doc) > Number(erp) ? '많습니다' : '적습니다'}.`);
    }
    case 'code':
      if (f.key === 'approval_no' && d.kind === 'receipt') {
        if (sameApproval(doc, erp)) return same();
        return comparableApproval(doc, erp) ? differ() : { verdict: '원장에 없음', note: '원장은 다른 번호 체계를 써서 견주지 않았습니다.' };
      }
      // 국세청 승인번호(24자리)와 거래처가 매긴 송장번호는 서로 다른 번호다
      if (f.key === 'approval_no' && plain(doc).length === 24 && plain(erp).length !== 24) return { verdict: '원장에 없음', note: '원장에는 거래처 송장번호만 있어 견주지 않았습니다.' };
      return number(doc, erp);
    default:
      if (f.key === 'bank') return name(doc, erp, d.values.account && digitsOf(d.values.account) === digitsOf(l.values.account) ? '계좌번호가 같아 같은 은행으로 보았습니다.' : null);
      if (f.key === 'item') { const v = name(doc, erp, null); return v.verdict === '불일치' ? near('거래처와 원장이 품명을 다르게 씁니다. 같은 물건인지 확인해 주세요.') : v; }
      return name(doc, erp, sameNo ? '사업자번호가 같아 같은 상대로 보았습니다.' : null);
  }
}

// ───────────── 함께 보아 알 수 있는 것 ─────────────

/** 다른 거래에 같은 번호로 올라 있는 곳이면 번호를 잘못 읽은 것이 아니다. 이름은 한 글자만 잘못 읽어도 달라지므로 보지 않는다. 가맹점 번호에는 색인이 없어 표를 한 번 훑는 편이 빠르다 */
function knownBizNo(mart: Db, d: DocValues, codes: string[]): boolean {
  const [table, column] = d.kind === 'receipt' ? ['card_transactions NOT INDEXED', 'merchant_biz_no'] : ['vendors', 'biz_no'];
  return !!mart.get(`SELECT 1 FROM ${table} WHERE ${column} IN (:biz, :digits) AND entity_code IN (SELECT value FROM json_each(:codes)) LIMIT 1`, { codes: JSON.stringify(codes), biz: d.values.biz_no, digits: digitsOf(d.values.biz_no) });
}

/** 문서만으로 알 수 있는 것 */
export function docFindings(env: CompareEnv, d: DocValues, l: Ledger | null, lineTotal: number | null, codes: string[]): Finding[] {
  const out: Finding[] = [];
  const v = d.values;
  const cur = d.currency ?? l?.currency ?? 'KRW';
  // 취소하거나 되돌린 문서는 금액이 음수라 크기로 견준다
  const n = (k: string): number | null => (typeof v[k] === 'number' ? Math.abs(v[k] as number) : null);
  const slack = wholeMoney(cur) ? 10 : 0.05;
  if (d.kind === 'tax_invoice') {
    const [s, t, sum] = [n('supply'), n('vat'), n('total')];
    if (s != null && t != null && sum != null && Math.abs(s + t - sum) > slack) out.push({ level: 2, text: `공급가액과 세액을 더하면 ${moneyText(s + t, cur)}인데 합계는 ${josa(moneyText(sum, cur), '으로', '로')} 적혀 있습니다.` });
    if (s != null && t && Math.abs(s * 0.1 - t) > Math.max(slack, s * 0.001)) out.push({ level: 1, text: `세액이 공급가액의 10%가 아닙니다. 10%라면 ${moneyText(Math.round(s * 0.1), cur)}입니다.` });
  }
  if (d.kind === 'receipt') { const [t, sum] = [n('vat'), n('total')]; if (t != null && sum && t > sum / 5) out.push({ level: 1, text: '부가세가 합계에 비해 큽니다. 금액을 다시 확인해 주세요.' }); }
  const total = n('total');
  // 품목 합계에는 세금이나 운송비가 빠져 있기도 하다(부가세율은 나라에 따라 27%까지 있다). 품목이 합계보다 많거나 그보다 더 벌어질 때만 알린다
  if (lineTotal && total && (lineTotal - total > slack * 2 || total - lineTotal * 1.27 > slack * 2)) out.push({ level: 1, text: `품목 금액을 더하면 ${moneyText(lineTotal, cur)}인데 합계는 ${moneyText(total, cur)}입니다.` });
  // 원장에 같은 번호가 있으면 잘못 읽은 것이 아니다
  if (bizNoValid(v.biz_no) === false && (!l || digitsOf(l.values.biz_no) !== digitsOf(v.biz_no)) && !knownBizNo(env.mart, d, codes)) out.push({ level: 1, text: '사업자번호의 검증 숫자가 맞지 않습니다. 잘못 읽었거나 실제로 없는 번호일 수 있습니다.' });
  for (const k of ['used_at', 'issue_date', 'delivery_date', 'signed_date', 'ship_date']) {
    if (typeof v[k] === 'string' && String(v[k]).slice(0, 10) > addDays(env.today, 1)) out.push({ level: 1, text: `문서의 날짜(${dateKo(String(v[k]))})가 오늘보다 뒤입니다. 날짜를 다시 확인해 주세요.` });
  }
  return out;
}

/** 원장과 함께 보아 알 수 있는 것 */
export function ledgerFindings(env: CompareEnv, d: DocValues, l: Ledger, rows: DocCompare[]): Finding[] {
  const out: Finding[] = [];
  const bad = (key: string) => rows.find((r) => r.key === key && r.verdict === '불일치');
  const cur = l.currency;
  let config: DetectConfig | null = null;
  const param = (id: string, key: string): number => { config ??= new DetectConfig(env.sys, env.tree); return Number(config.get(id, l.entity_code).params[key]); };
  const list = (id: string, key: string): string[] => { config ??= new DetectConfig(env.sys, env.tree); return config.get(id, l.entity_code).params[key] as string[]; };

  const total = bad('total') ?? bad('amount');
  if (total && typeof total.doc === 'number' && typeof total.erp === 'number' && (d.currency ?? cur) === ledgerCurrency(l, total.key)) {
    const slip = digitSlip(total.doc, total.erp);
    if (d.kind !== 'statement' || !bad('qty')) out.push({ level: 2, row: total.key, text: `문서의 ${josa(total.label, '은', '는')} ${moneyText(total.doc, cur)}인데 원장에는 ${josa(moneyText(total.erp, cur), '으로', '로')} 올라 있습니다.${slip === '자리 바뀜' ? ' 숫자 두 자리의 순서가 바뀐 모양이라 옮겨 적다가 생긴 차이일 수 있습니다.' : slip ? ' 숫자 한 자리만 다릅니다.' : ''}` });
  }

  if (l.ref_type === 'card_transactions') {
    const r = l.row;
    const at = String(r.used_at ?? '');
    const krw = l.amount_krw ?? 0;
    if (cancelled(d)) { if (krw > 0 && r.approval_status !== '취소') out.push({ level: 2, text: '취소 전표인데 원장에는 취소하지 않은 거래로 올라 있습니다. 취소한 내역이 카드사 자료에 들어왔는지 확인해 주세요.' }); }
    else if (r.approval_status === '취소') out.push({ level: 2, text: '원장에는 취소된 거래로 올라 있습니다. 취소한 뒤 다시 결제한 건이 있는지 확인해 주세요.' });
    const country = env.tree.find((e) => e.entity_code === l.entity_code)?.country ?? 'KR';
    const day = at.slice(0, 10);
    const holiday = day ? env.mart.get<{ n: string }>('SELECT holiday_name AS n FROM holidays WHERE country = :c AND holiday_date = :d', { c: country, d: day })?.n ?? (isWeekend(day) ? '주말' : null) : null;
    if (holiday && krw >= param('CRD-01', 'min_krw') && !list('CRD-01', 'exempt').includes(String(r.merchant_category))) out.push({ level: 1, text: `${holiday}에 쓴 거래입니다. 업무로 쓴 것인지 확인해 주세요.` });
    const [h, from, to] = [Number(at.slice(11, 13)), param('CRD-02', 'night_from'), param('CRD-02', 'night_to')];
    if (hasTime(at) && (from > to ? h >= from || h < to : h >= from && h < to) && krw >= param('CRD-02', 'min_krw') && !list('CRD-02', 'exempt').includes(String(r.merchant_category))) out.push({ level: 1, text: `밤늦은 시각(${at.slice(11, 16)})에 쓴 거래입니다. 업무로 쓴 것인지 확인해 주세요.` });
    if (list('CRD-03', 'categories').includes(String(r.merchant_category))) out.push({ level: 2, text: `카드 규정에서 제한한 업종(${r.merchant_category})입니다. 미리 승인을 받았는지 확인해 주세요.` });
  }

  if (l.row.vendor_status && l.row.vendor_status !== '정상') out.push({ level: 2, text: `거래처가 원장에 '${l.row.vendor_status}' 상태로 올라 있습니다. 지금도 거래할 수 있는 상대인지 확인해 주세요.` });

  if (['invoice', 'bankbook'].includes(d.kind) && d.values.account) out.push(...accountFindings(env, d, l, !!bad('account'), param('P2P-07', 'days')));
  if (d.kind === 'bankbook' && bad('holder')) out.push({ level: 3, row: 'holder', text: '통장의 예금주가 거래처 이름과 다릅니다. 대표자 개인 계좌로 받는 거래처라면 그 근거를 남겨 두었는지 확인해 주세요.' });

  if (l.ref_type === 'goods_receipts') {
    const q = bad('qty');
    if (q && Number(q.doc) > Number(q.erp)) {
      const over = Number(q.doc) - Number(q.erp);
      const worth = l.amount_krw && Number(q.erp) ? (l.amount_krw / Number(q.erp)) * over : 0;
      out.push({ level: 2, row: 'qty', text: `명세서에는 ${dec(Number(q.doc), 2)}개인데 창고에 들어온 수량은 ${dec(Number(q.erp), 2)}개입니다. 모자란 ${dec(over, 2)}개는 ${worth ? `발주 단가로 ${won(worth)}어치입니다.` : '어디에 있는지 확인이 필요합니다.'}` });
    }
  }
  if (l.ref_type === 'purchase_orders') out.push({ level: 2, text: '이 발주의 입고 기록이 원장에 없습니다. 물건을 받았는지, 입고 처리가 늦은 것인지 확인해 주세요.' });
  if (l.ref_type === 'ap_invoices' && l.row.vendor_invoice_no) {
    const twin = env.mart.get<{ invoice_id: string; posting_date: string }>('SELECT invoice_id, posting_date FROM ap_invoices WHERE entity_code = :e AND vendor_invoice_no = :no AND vendor_id = :v AND invoice_id <> :id ORDER BY posting_date DESC LIMIT 1', { e: l.entity_code, no: l.row.vendor_invoice_no, v: l.row.vendor_id, id: l.ref_id });
    if (twin) out.push({ level: 2, text: `같은 송장번호로 ${dateKo(twin.posting_date, env.today)}에 올린 매입 ${josa(twin.invoice_id, '이', '가')} 원장에 하나 더 있습니다. 같은 청구를 두 번 올린 것인지 확인해 주세요.` });
  }
  if (l.ref_type === 'ap_invoices' && l.row.po_no && Number(l.row.qty) > 0) {
    const got = receivedOf(env.mart, l.entity_code, l.row.po_no);
    const billed = Number(l.row.qty);
    if (!got.times) out.push({ level: 2, text: `발주 ${l.row.po_no}의 입고 기록이 없는데 청구를 받았습니다. 물건을 받았는지 확인해 주세요.` });
    else if (billed > got.qty * (1 + param('P2P-05', 'qty_pct') / 100)) out.push({ level: 2, text: `청구한 수량은 ${dec(billed, 2)}개인데 받은 수량은 ${dec(got.qty, 2)}개입니다.` });
  }
  if (l.ref_type !== 'contracts' && l.row.po_no) {
    const p = env.mart.get<{ po_date: string; po_no: string; unit_price: number | null; cno: string; end_date: string | null; auto_renew: number | null; price: number | null; signed_date: string | null }>(`SELECT p.po_no, p.po_date, p.unit_price, c.contract_no AS cno, c.end_date, c.auto_renew, c.signed_date, CASE WHEN coalesce(p.currency, '') = coalesce(c.currency, p.currency, '') AND coalesce(p.item_code, '') = coalesce(c.item_code, p.item_code, '') THEN c.unit_price END AS price
      FROM purchase_orders p JOIN contracts c ON c.entity_code = p.entity_code AND c.contract_no = p.contract_no WHERE p.entity_code = :e AND p.po_no = :po`, { e: l.entity_code, po: l.row.po_no });
    if (p) {
      if (p.end_date && !p.auto_renew && p.po_date > p.end_date) out.push({ level: 2, text: `이 거래의 발주는 ${dateKo(p.po_date, env.today)}에 냈는데, 근거인 계약 ${josa(p.cno, '은', '는')} ${dateKo(p.end_date, env.today)}에 끝났습니다.` });
      if (p.price && p.unit_price && p.unit_price > p.price * (1 + param('CTR-04', 'pct') / 100)) out.push({ level: 2, text: `발주 단가 ${josa(moneyText(p.unit_price, cur), '은', '는')} 계약 ${p.cno}의 단가 ${moneyText(p.price, cur)}보다 ${dec((p.unit_price / p.price - 1) * 100, 1)}% 비쌉니다.` });
    }
  }
  if (l.ref_type === 'contracts') out.push(...contractFindings(env, d, l, param('CTR-04', 'pct')));
  return out;
}

function accountFindings(env: CompareEnv, d: DocValues, l: Ledger, different: boolean, days: number): Finding[] {
  const out: Finding[] = [];
  const who = { e: l.entity_code, v: l.row.vendor_id as SqlValue };
  const mine = digitsOf(d.values.account);
  const changes = env.mart.all<{ at: string; old_value: string | null; new_value: string | null }>("SELECT changed_at AS at, old_value, new_value FROM vendor_changes WHERE entity_code = :e AND vendor_id = :v AND field = '계좌번호' ORDER BY changed_at DESC LIMIT 10", who);
  if (different) {
    const before = changes.find((c) => digitsOf(c.old_value) === mine);
    if (before) {
      const paid = env.mart.get<{ krw: number | null; at: string | null }>('SELECT sum(amount_krw) AS krw, max(paid_at) AS at FROM payments WHERE entity_code = :e AND vendor_id = :v AND paid_at >= :at', { ...who, at: before.at });
      out.push({ level: 3, critical: true, row: 'account', text: `문서에 적힌 계좌는 거래처 정보를 ${dateKo(before.at, env.today)}에 바꾸기 전의 계좌와 같습니다.${paid?.krw ? ` 바꾼 뒤 ${dateTimeKo(paid.at, env.today)}까지 ${won(paid.krw)}이 나갔습니다.` : ''} 계좌를 바꿔 달라고 한 사람이 정말 그 거래처인지, 알고 있던 전화번호로 확인해 주세요.` });
    } else if (oneOff(d.values.account, l.values.account)) out.push({ level: 2, row: 'account', text: '문서에 적힌 계좌가 등록된 거래처 계좌와 숫자 한 자리만 다릅니다. 글자를 잘못 읽었거나 등록할 때 잘못 적었을 수 있으니 원본과 견줘 주세요.' });
    else out.push({ level: 3, critical: true, row: 'account', text: '문서에 적힌 계좌가 원장에 등록된 거래처 계좌와 다릅니다. 송금하기 전에 거래처에 알고 있던 전화번호로 확인해 주세요.' });
  } else {
    const recent = changes.find((c) => digitsOf(c.new_value) === mine && diffDays(c.at, env.today) <= days);
    if (recent) out.push({ level: 1, text: `이 거래처의 계좌는 ${dateKo(recent.at, env.today)}에 바뀌었습니다. 바꿔 달라고 한 사람이 정말 그 거래처인지 확인해 주세요.` });
  }
  if (env.mart.get('SELECT 1 AS x FROM employees WHERE entity_code = :e AND bank_account IN (:raw, :erp) LIMIT 1', { e: l.entity_code, raw: String(d.values.account), erp: different ? null : (l.values.account ?? null) })) out.push({ level: 3, critical: true, text: '이 계좌번호는 같은 법인 임직원의 급여 계좌와 같습니다. 거래처와 임직원의 관계를 확인해 주세요.' });
  return out;
}

function contractFindings(env: CompareEnv, d: DocValues, l: Ledger, pct: number): Finding[] {
  const out: Finding[] = [];
  const r = l.row;
  const orders = env.mart.all<{ po_no: string; po_date: string; unit_price: number | null; amount_krw: number | null; currency: string; item_code: string | null }>("SELECT po_no, po_date, unit_price, amount_krw, currency, item_code FROM purchase_orders WHERE entity_code = :e AND vendor_id = :v AND contract_no = :c AND coalesce(status, '') <> '취소' ORDER BY po_date, po_no", { e: l.entity_code, v: r.vendor_id, c: l.ref_id });
  // 문서의 단가와 기간으로 본다. 원장의 계약 조건을 나중에 고쳤을 수 있어서다
  const price = typeof d.values.unit_price === 'number' && (d.currency ?? l.currency) === l.currency ? d.values.unit_price : Number(r.unit_price ?? 0);
  const over = orders.filter((o) => price > 0 && o.unit_price != null && o.currency === l.currency && (!r.item_code || !o.item_code || o.item_code === r.item_code) && o.unit_price > price * (1 + pct / 100));
  if (over.length) {
    const top = over.reduce((a, b) => (b.unit_price! > a.unit_price! ? b : a));
    const extra = over.reduce((t, o) => t + (o.amount_krw ?? 0) * (1 - price / o.unit_price!), 0);
    out.push({ level: 2, text: `이 계약으로 낸 발주 ${int(orders.length)}건 가운데 ${int(over.length)}건의 단가가 계약보다 비쌉니다. 가장 비싼 발주 ${josa(top.po_no, '은', '는')} 단가가 ${josa(moneyText(top.unit_price!, l.currency), '으로', '로')}, 계약 단가 ${moneyText(price, l.currency)}보다 ${dec((top.unit_price! / price - 1) * 100, 1)}% 높고, 더 낸 돈은 모두 ${won(extra)}입니다.` });
  }
  const end = String(d.values.end_date ?? r.end_date ?? '');
  const late = r.auto_renew || !end ? [] : orders.filter((o) => o.po_date > end);
  if (late.length) out.push({ level: 2, text: `계약이 끝난 ${dateKo(end, env.today)} 뒤에도 이 계약으로 발주를 ${int(late.length)}건(${won(late.reduce((t, o) => t + (o.amount_krw ?? 0), 0))}) 냈습니다.` });
  const signed = String(d.values.signed_date ?? r.signed_date ?? '');
  const early = signed ? orders.filter((o) => o.po_date < signed) : [];
  if (early.length) out.push({ level: 2, text: `계약서에 서명한 ${dateKo(signed, env.today)}보다 먼저 낸 발주가 ${int(early.length)}건 있습니다.` });
  return out;
}

// ───────────── 한두 문장 요약 ─────────────

export function summaryOf(l: Ledger, rows: DocCompare[], findings: Finding[]): string {
  const bad = rows.filter((r) => r.verdict === '불일치');
  const good = rows.filter((r) => r.verdict === '일치').length;
  const close = rows.filter((r) => r.verdict === '비슷함').length;
  const more = findings.filter((f) => f.level >= 2 && !f.row).length;
  const what = LEDGER_NAME[l.ref_type] ?? '원장';
  const rest = good + close;
  if (bad.length) return `${josa(bad.map((r) => r.label).join(', '), '이', '가')} ${josa(what, '과', '와')} 다릅니다.${rest ? ` 나머지 ${rest}개 항목은 ${close ? '맞거나 비슷합니다' : '맞습니다'}.` : ''}`;
  if (!rest) return `${josa(what, '과', '와')} 견줄 수 있는 항목이 없습니다.`;
  const first = close ? `${josa(what, '과', '와')} 견준 ${rest}개 항목 가운데 ${good}개는 같고 ${close}개는 비슷합니다.` : `${josa(what, '과', '와')} 견준 ${rest}개 항목이 모두 맞습니다.`;
  return more ? `${first} 다만 함께 확인할 것이 ${more}가지 있습니다.` : first;
}

/** 확인이 필요한 것의 수. 불일치 항목을 풀어 적은 문장은 따로 세지 않는다 */
export const mismatchCount = (rows: DocCompare[], findings: Finding[]): number => rows.filter((r) => r.verdict === '불일치').length + findings.filter((f) => f.level >= 2 && !f.row).length;

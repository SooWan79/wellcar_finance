// 증빙 화면의 말. 대사 결과를 한 문장으로 만들고, 상태와 원장을 쉬운 이름으로 부른다.
import type { DocCompare, DocDetail, DocKind, DocStatus } from '../../../core/api/contract.ts';
import { dec, int, josa, show, won } from '../../../core/format.ts';

export const STATUS: Record<DocStatus, { label: string; tone: 'gray' | 'blue' | 'red' | 'amber' }> = {
  불일치: { label: '불일치', tone: 'red' }, '확인 필요': { label: '확인 필요', tone: 'amber' }, '원장 없음': { label: '원장 없음', tone: 'amber' }, 일치: { label: '일치', tone: 'blue' },
  '확인 완료': { label: '확인 완료', tone: 'gray' }, 실패: { label: '읽지 못함', tone: 'amber' }, '읽는 중': { label: '읽는 중', tone: 'gray' },
};
export const STATUSES: DocStatus[] = ['불일치', '확인 필요', '원장 없음', '실패', '일치', '확인 완료'];

/** 문서 종류마다 견줄 수 있는 원장과, 그 원장에서 한 건을 가리키는 번호 이름 */
export const REFS: Record<DocKind, { types: string[]; no: string; what?: string }> = {
  receipt: { types: ['card_transactions'], no: '카드 사용 번호' }, tax_invoice: { types: ['ap_invoices'], no: '매입 전표 번호' }, invoice: { types: ['ap_invoices'], no: '매입 전표 번호' },
  statement: { types: ['goods_receipts', 'purchase_orders'], no: '입고 번호나 발주번호' }, contract: { types: ['contracts'], no: '계약번호', what: '계약' }, bankbook: { types: ['vendors'], no: '거래처 번호', what: '거래처' },
  bl: { types: ['ar_invoices'], no: '매출 전표 번호' }, unknown: { types: [], no: '원장 번호' },
};

/** 이 문서가 견주는 상대. 통장 사본은 거래가 아니라 거래처와 견준다 */
export const whatOf = (d: DocDetail): string => REFS[d.kind].what ?? '거래';

/** 한 화면에서 가장 크게 읽히는 문장. mark에 빨간 동그라미를 친다 */
export interface Headline { before: string; mark?: string; after: string }
export const plainHeadline = (h: Headline): string => h.before + (h.mark ?? '') + h.after;

/** 돈이 잘못 나가는 것부터 말한다 */
const FIRST = ['account', 'holder', 'qty', 'total', 'amount', 'unit_price', 'supply', 'vat', 'end_date', 'start_date'];
const rank = (r: DocCompare): number => { const i = FIRST.indexOf(r.key); return i < 0 ? FIRST.length : i; };
const subject = (s: string): string => josa(s, '이', '가').slice(s.length);

const currencyOf = (d: DocDetail): string => String(d.fields.find((f) => f.key === 'currency')?.value ?? 'KRW');
function gapText(d: DocDetail, r: DocCompare, gap: number): string {
  if (r.format === 'krw') return gap % 10_000 === 0 || gap >= 1_000_000 ? won(gap) : `${int(gap)}원`;
  return r.key === 'qty' ? `${dec(gap, 2)}개` : `${currencyOf(d)} ${dec(gap, 2)}`;
}
/** 문서가 원장보다 얼마나 많은지. 취소 전표의 금액은 음수라 크기로 견준다 */
const gapOf = (doc: number, erp: number): number => (doc < 0 ? Math.abs(doc) - Math.abs(erp) : doc - erp);
function mismatchHeadline(d: DocDetail, r: DocCompare): Headline {
  if (typeof r.doc === 'number' && typeof r.erp === 'number') {
    const gap = gapOf(r.doc, r.erp);
    const more = gap > 0;
    const verb = r.key === 'unit_price' ? (more ? ' 높습니다' : ' 낮습니다') : more ? ' 많습니다' : ' 적습니다';
    return { before: `${josa(r.label, '이', '가')} 원장보다 `, mark: gapText(d, r, Math.abs(gap)), after: verb };
  }
  return { before: '', mark: r.label, after: `${subject(r.label)} 원장과 다릅니다` };
}

export function headline(d: DocDetail): Headline {
  if (d.status === '실패') return { before: d.kind === 'unknown' ? '어떤 문서인지 알아보지 못했습니다' : `${d.kind_label}에서 읽은 값이 없습니다`, after: '' };
  if (d.status === '확인 완료') return { before: `확인을 마친 ${d.kind_label}입니다`, after: '' };
  if (!d.match) return { before: d.candidates.length ? `원장에서 비슷한 ${whatOf(d)} ${int(d.candidates.length)}건을 찾았습니다` : `원장에서 같은 ${josa(whatOf(d), '을', '를')} 찾지 못했습니다`, after: '' };
  const bad = d.match.rows.filter((r) => r.verdict === '불일치').sort((a, b) => rank(a) - rank(b));
  if (bad.length) return mismatchHeadline(d, bad[0]);
  if (d.mismatches) return { before: '항목은 모두 맞지만 확인할 것이 ', mark: `${int(d.mismatches)}가지`, after: ' 있습니다' };
  return { before: d.match.rows.some((r) => r.verdict === '비슷함') ? '원장과 맞는 문서입니다' : '모든 항목이 원장과 맞습니다', after: '' };
}
/** 문장 아래 한 줄. 무엇을 하면 되는지까지 말한다 */
export function subline(d: DocDetail): string {
  if (d.status === '실패') {
    // 왜 읽지 못했는지는 서버가 안다. 큰 글씨와 같은 첫 문장은 뺀다
    const why = d.findings.map((f) => f.text).join(' ').replace(`${plainHeadline(headline(d))}. `, '');
    return why || (d.canAct ? '문서 종류를 고르고 원본을 보며 항목을 적으면 원장과 견줍니다.' : '올린 사람이 항목을 적으면 원장과 견줍니다.');
  }
  if (d.status === '확인 완료') return '';
  // 확인할 것만 남은 때의 요약은 큰 글씨와 같은 말이라 되풀이하지 않는다
  if (d.match) return d.status === '확인 필요' ? '' : d.match.summary;
  return !d.canAct ? '' : d.candidates.length === 1 ? `이 ${josa(whatOf(d), '이', '가')} 맞는지 확인해 주세요. 맞으면 바로 견주고, 아니면 읽은 값부터 확인해 주세요.` : d.candidates.length ? `맞는 ${josa(whatOf(d), '을', '를')} 고르면 바로 견줍니다. 맞는 것이 없으면 읽은 값부터 확인해 주세요.` : '먼저 읽은 값이 맞는지 보고, 맞으면 알림을 만들어 담당자에게 확인을 맡겨 주세요.';
}

const ORDER: DocCompare['verdict'][] = ['불일치', '비슷함', '문서에 없음', '원장에 없음', '일치'];
/** 다른 항목이 먼저 온다. 같은 판정끼리는 문서에 적힌 순서를 지킨다 */
export const sortRows = (rows: DocCompare[]): DocCompare[] => [...rows].sort((a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict) || (a.verdict === '불일치' ? rank(a) - rank(b) : 0));
export function reasonOf(r: DocCompare): string {
  if (r.note) return r.note;
  if (r.verdict === '문서에 없음') return '문서에서 읽지 못해 견주지 않았습니다.';
  if (r.verdict === '원장에 없음') return '원장이 비어 있어 견주지 않았습니다.';
  if (r.verdict !== '불일치') return '';
  if (typeof r.doc === 'number' && typeof r.erp === 'number') {
    const gap = gapOf(r.doc, r.erp);
    const size = Math.abs(gap);
    return `문서가 ${r.format === 'krw' ? `${int(size)}원` : dec(size, 2)} ${gap > 0 ? '많습니다' : '적습니다'}.`;
  }
  return '';
}
/** 서로 다른 글자에만 표시하도록 값을 토막 낸다. 길이가 다르면 통째로 다른 것으로 본다 */
export function diffParts(a: string, b: string): { text: string; off: boolean }[] {
  if (a.length !== b.length) return [{ text: a, off: true }];
  const out: { text: string; off: boolean }[] = [];
  [...a].forEach((c, i) => { const off = c !== [...b][i]; const last = out.at(-1); if (last?.off === off) last.text += c; else out.push({ text: c, off }); });
  // 거의 다 다르면 토막 난 표시가 오히려 읽기 어렵다
  return out.filter((x) => x.off).length > 3 ? [{ text: a, off: true }] : out;
}
export const valueText = (v: string | number | null, format: DocCompare['format']): string => (v == null || v === '' ? '없음' : show(v, format));
/** 사람이 원본과 견줘 볼 값. 확신이 60보다 낮고(서버도 같은 기준으로 까닭을 붙인다), 원장과 똑같아 저절로 확인된 것은 뺀다 */
export function isUnsure(d: DocDetail, key: string): boolean {
  const f = d.fields.find((x) => x.key === key);
  return !!f && f.value != null && !f.edited && f.confidence < 60 && d.match?.rows.find((r) => r.key === key)?.verdict !== '일치';
}

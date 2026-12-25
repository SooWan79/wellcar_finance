// 데모 문서를 종이에 어떻게 적는지. 화면은 이 내용을 그대로 그리고, 읽는 쪽도 같은 말을 찾는다.
import type { DocLine, DocSample } from '../api/contract.ts';

export interface PaperRow { label: string; value: string; strong?: boolean }
export interface Paper {
  /** 문서 맨 위에 크게 */
  title: string;
  /** 제목 아래 작은 글(영수증의 가게 주소, 인보이스 발행 회사) */
  head: string[];
  rows: PaperRow[];
  table: { head: string[]; rows: string[][] } | null;
  /** 표 아래 금액 */
  totals: PaperRow[];
  foot: string[];
}

type Lang = 'ko' | 'en' | 'vi';
const group = (n: number, sep: string, dec: string): string => {
  const [i, f] = (Number.isInteger(n) ? String(n) : n.toFixed(2)).split('.');
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, sep) + (f ? dec + f : '');
};
/** 나라마다 다른 금액 표기. 베트남은 천 단위에 점을 찍는다 */
export function paperMoney(n: number, currency: string): string {
  if (currency === 'KRW') return `${group(n, ',', '.')}원`;
  if (currency === 'VND') return `${group(n, '.', ',')} VND`;
  if (currency === 'IDR') return `Rp ${group(n, '.', ',')}`;
  if (currency === 'EUR') return `${group(n, '.', ',')} EUR`;
  return `${currency} ${group(n, ',', '.')}`;
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function paperDate(d: string, lang: Lang): string {
  const [y, m, day] = [d.slice(0, 4), d.slice(5, 7), d.slice(8, 10)];
  if (lang === 'ko') return `${y}년 ${+m}월 ${+day}일`;
  return lang === 'vi' ? `${day}/${m}/${y}` : `${day} ${MON[+m - 1]} ${y}`;
}

export function paperOf(s: Pick<DocSample, 'layout' | 'data'>): Paper {
  const t = (k: string): string => (s.data[k] == null ? '' : String(s.data[k]));
  const lang = (t('language') || 'ko') as Lang;
  const cur = t('currency') || 'KRW';
  const money = (k: string): string => (s.data[k] && typeof s.data[k] === 'number' ? paperMoney(s.data[k] as number, cur) : '');
  const day = (k: string): string => (t(k) ? paperDate(t(k), lang) : '');
  const items = (Array.isArray(s.data.lines) ? s.data.lines : []) as DocLine[];
  const plain = (n: number | null): string => (n == null ? '' : ['VND', 'IDR', 'EUR'].includes(cur) ? group(n, '.', ',') : group(n, ',', '.'));
  const table = (...head: string[]) => (items.length ? { head, rows: items.map((x) => [x.name, plain(x.qty), plain(x.unit_price), plain(x.amount)]) } : null);
  const rows = (...xs: [string, string, boolean?][]): PaperRow[] => xs.filter((x) => x[1]).map(([label, value, strong]) => ({ label, value, ...(strong ? { strong } : {}) }));
  const L = (ko: string, en: string, vi: string): string => ({ ko, en, vi })[lang];

  switch (s.layout) {
    case 'receipt': return {
      title: L('영수증', 'RECEIPT', 'HOÁ ĐƠN BÁN LẺ'), head: [t('address')].filter(Boolean),
      rows: rows([L('가맹점', 'Merchant', 'Cửa hàng'), t('merchant')], [L('사업자번호', 'Tax ID', 'MST'), t('biz_no')], [L('거래일시', 'Date', 'Ngày'), lang === 'ko' ? t('used_at').slice(0, 16) : `${day('used_at')} ${t('used_at').slice(11, 16)}`], [L('카드번호', 'Card No', 'Số thẻ'), t('card_last4') && `****-****-****-${t('card_last4')}`], [L('승인번호', 'Approval No', 'Mã chuẩn chi'), t('approval_no')]),
      table: table(L('품목', 'Item', 'Tên hàng'), L('수량', 'Qty', 'Số lượng'), L('단가', 'Price', 'Đơn giá'), L('금액', 'Amount', 'Thành tiền')),
      totals: rows([L('공급가액', 'Subtotal', 'Tiền hàng'), money('supply')], [L('부가세', 'VAT', 'Thuế GTGT'), money('vat')], [L('합계', 'TOTAL', 'TỔNG CỘNG'), money('total'), true]),
      foot: [L('이용해 주셔서 감사합니다', 'Thank you', 'Xin cảm ơn quý khách')],
    };
    case 'tax_invoice': return {
      title: '전자세금계산서', head: [],
      rows: rows(['승인번호', t('approval_no')], ['작성일자', day('issue_date')], ['공급자', t('supplier')], ['등록번호', t('biz_no')], ['대표자', t('ceo')], ['주소', t('address')], ['공급받는자', t('buyer')]),
      table: table('품목', '수량', '단가', '금액'), totals: rows(['공급가액', money('supply')], ['세액', money('vat')], ['합계금액', money('total'), true]), foot: ['이 금액을 청구합니다'],
    };
    case 'invoice': return {
      title: 'COMMERCIAL INVOICE', head: [t('address')].filter(Boolean),
      rows: rows(['Supplier', t('supplier')], ['Invoice No', t('invoice_no')], ['Invoice Date', day('issue_date')], ['PO No', t('po_no')], ['Bill To', t('buyer')], ['Currency', cur]),
      table: table('Description', 'Qty', 'Unit Price', 'Amount'), totals: rows(['Subtotal', money('supply')], ['VAT', money('vat')], ['Total Amount', money('total'), true]),
      foot: [t('bank') && `Bank Name: ${t('bank')}`, t('account') && `Account No: ${t('account')}`].filter(Boolean),
    };
    case 'statement': return {
      title: '거래명세서', head: [],
      rows: rows(['공급자', t('supplier')], ['사업자번호', t('biz_no')], ['발주번호', t('po_no')], ['납품일', day('delivery_date')], ['공급받는자', t('buyer')]),
      table: table('품목', '수량', '단가', '금액'), totals: rows(['총수량', plain(Number(s.data.qty))], ['합계금액', money('total'), true]), foot: ['위와 같이 납품합니다'],
    };
    case 'contract': return {
      title: '단가계약서', head: [t('title')].filter(Boolean),
      rows: rows(['계약번호', t('contract_no')], ['계약상대자', t('party')], ['발주자', t('buyer')], ['품목명', t('item')], ['계약단가', money('unit_price'), true], ['계약금액', money('amount')], ['계약시작일', day('start_date')], ['계약만료일', day('end_date')], ['계약체결일', day('signed_date')]),
      table: null, totals: [], foot: ['두 회사는 위 조건으로 계약하고 각자 서명한 계약서를 한 부씩 보관합니다'],
    };
    case 'bankbook': return {
      title: '통장 사본', head: ['보통예금'],
      rows: rows(['은행명', t('bank')], ['계좌번호', t('account'), true], ['예금주', t('holder')], ['계좌개설일', day('opened_date')]), table: null, totals: [], foot: ['위 계좌가 개설되어 있음을 확인합니다'],
    };
  }
}

/** 글자로만 적은 문서. 읽는 규칙을 시험할 때 쓴다 */
export function paperText(p: Paper): string {
  const row = (r: PaperRow): string => `${r.label}   ${r.value}`;
  return [p.title, ...p.head, ...p.rows.map(row), ...(p.table ? [p.table.head.join('   '), ...p.table.rows.map((r) => r.join('   '))] : []), ...p.totals.map(row), ...p.foot].join('\n');
}

// 표와 열 이름을 낱말로 나눠 비교한다. '거래처코드', 'VENDOR_CD', 'supplierId'가 모두 [vendor, id]가 된다.

/** 뜻이 같은 말. 앞의 이름으로 통일한다 */
const WORDS: Record<string, string[]> = {
  vendor: ['supplier', 'vend', 'partner', 'creditor', '거래처', '공급업체', '공급자', '협력사', '매입처', '업체', '벤더'],
  customer: ['client', 'buyer', 'cust', 'debtor', '고객', '매출처', '바이어'],
  employee: ['emp', 'staff', 'personnel', 'worker', '사원', '직원', '임직원', '사번'],
  id: ['code', 'cd', 'no', 'num', 'number', 'key', 'seq', 'idx', '코드', '번호', '아이디', '순번', '사번'],
  name: ['nm', 'nam', 'title', '이름', '성명', '명칭', '명'],
  date: ['dt', 'day', 'ymd', 'dat', '일자', '날짜', '일'],
  at: ['time', 'datetime', 'timestamp', 'dttm', '일시', '시각', '시간'],
  month: ['ym', 'yyyymm', 'period', '연월', '년월', '월'],
  amount: ['amt', 'sum', 'total', 'value', 'price_total', '금액', '합계', '총액'],
  krw: ['won', 'local', 'lc', 'base', '원화', '원'],
  qty: ['quantity', 'cnt', 'count', '수량', '건수'],
  price: ['unitprice', '단가', '가격'],
  unit: ['uom', '단위'],
  currency: ['cur', 'curr', 'ccy', 'crcy', 'waers', '통화'],
  account: ['acct', 'acc', '계좌', '계정'],
  bank: ['은행'],
  po: ['purchaseorder', '발주', '구매오더', '구매'],
  so: ['salesorder', '수주', '판매오더', '주문'],
  gr: ['receipt', 'receiving', '입고', '검수'],
  invoice: ['inv', 'bill', '송장', '세금계산서', '매입', '청구'],
  payment: ['pay', 'paid', 'remittance', '지급', '송금', '이체'],
  ar: ['receivable', 'sales', 'revenue', '매출', '채권'],
  item: ['material', 'matnr', 'product', 'goods', 'sku', '품목', '자재', '제품', '상품'],
  dept: ['department', 'division', 'costcenter', 'org', '부서', '팀'],
  status: ['stat', 'state', '상태', '구분'],
  type: ['kind', 'category', 'class', '유형', '종류', '업종', '분류'],
  created: ['create', 'reg', 'registered', 'insert', 'entry', '등록', '작성', '입력', '생성'],
  approved: ['approve', 'approver', 'appr', 'approval', '승인', '승인자', '결재', '결재자'],
  by: ['user', 'person', 'writer', '작성자', '담당자', '자'],
  due: ['maturity', 'expire', 'expiry', '기일', '만기', '납기'],
  posting: ['post', '전기'],
  description: ['desc', 'memo', 'remark', 'note', 'text', 'comment', '적요', '비고', '메모', '내용'],
  biz: ['business', 'tax', 'vat', 'brn', '사업자', '사업자등록'],
  phone: ['tel', 'telephone', 'mobile', '전화', '연락처'],
  address: ['addr', '주소'],
  holder: ['예금주', '수취인'],
  ceo: ['representative', 'owner', '대표자', '대표'],
  country: ['nation', 'land', '국가', '나라'],
  contract: ['계약'],
  card: ['카드'],
  merchant: ['store', 'shop', '가맹점', '상호'],
  approval: ['승인번호'],
  journal: ['je', 'gl', 'voucher', 'slip', 'docu', '전표', '분개'],
  reason: ['cause', '사유', '원인'],
  start: ['from', 'begin', '시작'], end: ['to', 'finish', '종료', '만료'],
  salary: ['payroll', 'wage', '급여', '월급'],
  used: ['usage', '사용'], transaction: ['txn', 'trx', 'tran', 'trans', '거래'],
  stock: ['inventory', '재고'], warehouse: ['wh', 'storage', '창고'],
  debit: ['dr', '차변'], credit: ['cr', '대변', '여신'],
  receiptdoc: ['영수증'], ship: ['shipping', 'delivery', '출하', '선적'],
};

const CANON = new Map<string, string>();
for (const [k, list] of Object.entries(WORDS)) { CANON.set(k, k); for (const w of list) if (!CANON.has(w)) CANON.set(w, k); }
const HANGUL = [...CANON.keys()].filter((w) => /[가-힣]/.test(w)).sort((a, b) => b.length - a.length);
/** 뜻을 바꾸지 않는 앞뒤 말 */
const NOISE = new Set(['tb', 'tbl', 't', 'z', 'zt', 'm', 'mst', 'master', 'v', 'vw', 'f', 'the', 'of', 'is', 'info', 'list', 'data', 'hdr', 'header', 'head', '머리', '헤더', 'dtl', 'detail', '정보', '목록', '내역', '여부', '기본', '관리', '현황', '대장', '마스터', '자료', '테이블', '명세', '명세서', '리스트', '집계', '일람', '일람표']);

/** 모르는 말 뒤에 붙어도 떼어 낼 말. '산업재해현황'은 '산업재해'다 */
const TAILS = [...NOISE].filter((w) => /^[가-힣]{2,}$/.test(w));

/** 같은 이름을 수십만 번 견주므로 한 번 계산한 값을 기억한다 */
function memo<V>(f: (k: string) => V, max: number): (k: string) => V {
  const seen = new Map<string, V>();
  return (k) => {
    let v = seen.get(k);
    if (v === undefined) { v = f(k); if (seen.size >= max) seen.clear(); seen.set(k, v); }
    return v;
  };
}

/** 비교용 이름: 소문자와 숫자, 한글만 */
export const plainName = memo((s: string): string => s.toLowerCase().replace(/\([^)]*\)/g, '').replace(/[^0-9a-z가-힣]/g, ''), 20000);

const singular = (w: string): string => (w.length > 3 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w) ? w.slice(0, -1) : w);

function splitHangul(w: string): string[] {
  const out: string[] = [];
  let left = w;
  while (left) {
    const hit = HANGUL.find((h) => left.startsWith(h));
    if (hit) { out.push(CANON.get(hit)!); left = left.slice(hit.length); continue; }
    // 사전에 없는 부분은 다음에 아는 말이 나올 때까지 한 낱말로 본다
    let n = 1;
    while (n < left.length && !HANGUL.some((h) => h.length > 1 && left.startsWith(h, n)) && !TAILS.some((h) => left.startsWith(h, n))) n += 1;
    out.push(left.slice(0, n));
    left = left.slice(n);
  }
  return out;
}

export const tokens = memo((name: string): string[] => {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[^0-9a-z가-힣]+/).filter(Boolean);
  const canon = words.flatMap((w) => (/[가-힣]/.test(w) ? splitHangul(w) : [CANON.get(w) ?? CANON.get(singular(w)) ?? singular(w)]));
  const kept = canon.filter((w) => !NOISE.has(w));
  return [...new Set(kept.length ? kept : canon)];
}, 20000);

/** 두 이름이 얼마나 닮았는지 0~1 */
export function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (plainName(a) === plainName(b)) return 1;
  const [x, y] = [tokens(a), tokens(b)];
  let both = 0;
  for (const w of x) if (y.includes(w)) both += 1;
  const all = x.length + y.length - both;
  return all ? (both / all) * 0.9 : 0;
}

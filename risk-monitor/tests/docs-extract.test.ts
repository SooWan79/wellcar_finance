// 글자에서 항목을 뽑는 해석기. 나라마다 다른 적는 법과 글자 인식이 흔히 틀리는 모양
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractText } from '../src/core/docs/extract.ts';
import { bizNoValid, cleanValue, dateIn, digitSlip, lookalike, moneyIn, nameLike } from '../src/core/docs/values.ts';
import { stopwatch } from './helpers/clock.ts';

const pick = (text: string, ...keys: string[]) => { const x = extractText(text); return [x.kind, ...keys.map((k) => x.values[k] ?? null)]; };

test('금액: 나라마다 다른 천 단위와 소수점', () => {
  const cases: [string, number][] = [['45,200원', 45200], ['₩ 1,234,567', 1234567], ['1.250.000 VND', 1250000], ['1.250,50 EUR', 1250.5], ['USD 1,250.50', 1250.5], ["CHF 1'250.50", 1250.5], ['¥ 12,000', 12000], ['1 250 000', 1250000], ['12.500,00', 12500]];
  for (const [t, n] of cases) assert.equal(moneyIn(t), n, t);
});

test('날짜: 여러 모양과 두 가지로 읽히는 날짜', () => {
  const cases: [string, string][] = [['2026-12-10', '2026-12-10'], ['2026.12.10', '2026-12-10'], ['2026년 12월 3일', '2026-12-03'], ['26/12/10', '2026-12-10'], ['10 Dec 2026', '2026-12-10'], ['December 3, 2026', '2026-12-03'], ['25/12/2026', '2026-12-25'], ['20261210', '2026-12-10']];
  for (const [t, d] of cases) assert.equal(dateIn(t)?.value, d, t);
  const two = dateIn('03/04/2026')!;
  assert.deepEqual([two.value, ...two.alt].sort(), ['2026-03-04', '2026-04-03']);
  assert.equal(dateIn('2026-13-45'), null);
  assert.equal(dateIn('2026-12-10 18:30', true)?.value, '2026-12-10 18:30:00');
});

test('종류마다 항목을 뽑는다', () => {
  assert.deepEqual(pick('신용카드 매출전표\n가맹점명 : 가온식당\n사업자번호 123-45-67891\n거래일시 2026/12/10 12:30:11\n승인번호 30012345\n카드번호 5214-54**-****-0012\n공급가액 41,091\n부가세 4,109\n합계 45,200원', 'merchant', 'biz_no', 'used_at', 'total', 'vat', 'card_last4', 'approval_no'),
    ['receipt', '가온식당', '123-45-67891', '2026-12-10 12:30:11', 45200, 4109, '0012', '30012345']);
  assert.deepEqual(pick('COMMERCIAL INVOICE\nSeller: Willow Fork Freight Inc.\nInvoice No: INV-1\nInvoice Date: December 3, 2026\nP.O. No: PO2612-0001\nTotal Amount: USD 1,250.50\nBank: First Bank\nAccount No: 123456789012', 'supplier', 'invoice_no', 'issue_date', 'po_no', 'total', 'currency', 'account'),
    ['invoice', 'Willow Fork Freight Inc.', 'INV-1', '2026-12-03', 'PO2612-0001', 1250.5, 'USD', '123456789012']);
  assert.deepEqual(pick('HÓA ĐƠN BÁN LẺ\nNhà hàng Hoa Ban\nNgày: 10/11/2026 18:29\nTổng cộng: 2.103.000 đ', 'used_at', 'total', 'currency'), ['receipt', '2026-11-10 18:29:00', 2103000, 'VND']);
  assert.deepEqual(pick('통장 사본\n은행명 솔향은행\n계좌번호 726-699004-12433\n예금주 가온부품', 'bank', 'account', 'holder'), ['bankbook', '솔향은행', '726-699004-12433', '가온부품']);
  assert.deepEqual(pick('BILL OF LADING\nB/L No: NRB12345678\nShipper: Nuribel Electronics\nConsignee: Harbor Trading LLC\nOn Board Date: 2026-12-01', 'bl_no', 'ship_date', 'consignee'), ['bl', 'NRB12345678', '2026-12-01', 'Harbor Trading LLC']);
});

test('글자를 잘못 읽은 자리는 틀린 값 대신 비우거나 확신을 낮춘다', () => {
  const x = extractText('전자세금계산서\n공급가액  14,001,200원\n세액  1,400,120원\n합계금액  15,4041,320원');
  assert.equal(x.values.total, 15401320, '합계를 못 읽으면 공급가액과 세액을 더한다');
  assert.ok(x.confidence.total < x.confidence.supply);
  const r = extractText('영수증\n카드번호   wRkk wrk xR) 014\n품목   수량   단가   금액\n식사   2   10,000   20,000\n공굽가맥   18,182원\n합계   20,000원');
  assert.equal(r.values.card_last4, '0014');
  assert.ok(r.confidence.card_last4 < 65);
  assert.deepEqual(r.lines.map((l) => l.amount), [20000]);
});

test('사진에서 쉼표를 놓쳐 갈라진 금액은 잇거나 비운다', () => {
  const vat = (line: string) => extractText(`영수증\n상호   가온한식당\n거래일시   2026-12-18 19:42\n${line}\n합계      261,000원`, null, 80).values.vat;
  assert.equal(vat('부가세     23 727원'), 23727);
  assert.equal(vat('부가세     23.727원'), 23727);
  assert.equal(vat('부가세     23 7072]'), undefined);
  // 면세품과 함께 산 봉투값처럼 정말 작은 세액은 그대로 둔다
  assert.equal(vat('부가세     9원'), 9);
});

test('제목만 보고도 종류를 안다', () => {
  for (const [t, k] of [['전자세금계산서', 'tax_invoice'], ['간이영수증', 'receipt'], ['간 이 영 수 증', 'receipt'], ['거래명세표', 'statement'], ['하도급계약서', 'contract'], ['통장사본', 'bankbook'], ['COMMERCIAL INVOICE', 'invoice'], ['HÓA ĐƠN BÁN LẺ', 'receipt'], ['BILL OF LADING', 'bl'], ['회의록', 'unknown']]) assert.equal(extractText(t).kind, k, t);
});

test('빈 글, 뜻 없는 글, 아주 긴 글', () => {
  assert.deepEqual(extractText('').values, {});
  assert.equal(extractText('오늘 점심은 무엇을 먹을까요').kind, 'unknown');
  const t = stopwatch();
  extractText(`영수증\n${'합계 1,000 '.repeat(100_000)}`); extractText(`${'가나다 1 2 3 4\n'.repeat(50_000)}`);
  assert.ok(t() < 3000, `${Math.round(t())}ms`);
});

test('사람이 적은 값을 항목의 형식에 맞춘다', () => {
  const cases: [string, string, string | number | null, string | number | null][] = [
    ['money', 'total', '45,200원', 45200], ['money', 'total', 45200, 45200], ['money', 'total', '많이', null], ['date', 'issue_date', '2026.12.3', '2026-12-03'], ['date', 'issue_date', '2026-02-31', null], ['datetime', 'used_at', '2026-12-03T18:30', '2026-12-03 18:30:00'],
    ['currency', 'currency', 'usd', 'USD'], ['bizno', 'biz_no', '1234567891', '123-45-67891'], ['code', 'card_last4', '5214-54**-****-0012', '0012'], ['code', 'card_last4', '12', null], ['account', 'account', '12', null], ['text', 'merchant', '  가온   식당 ', '가온 식당'], ['money', 'total', null, null], ['money', 'total', '1e400', null],
  ];
  for (const [type, key, v, want] of cases) assert.equal(cleanValue(type, key, v), want, `${type} ${v}`);
});

test('비슷한 이름, 자리가 바뀐 숫자, 헷갈리는 글자', () => {
  assert.equal(nameLike('(주)가온부품', '주식회사 가온부품'), 1);
  assert.equal(nameLike('Công ty TNHH Gia Bình', 'CONG TY TNHH GIA BINH'), 1);
  assert.ok(nameLike('가온부품', '다솜물산') < 0.7);
  assert.equal(digitSlip(25000, 52000), '자리 바뀜');
  assert.equal(digitSlip(81000, 71000), '한 자리');
  assert.equal(digitSlip(1000, 98765), null);
  assert.equal(lookalike('PO2612-OO1'), lookalike('P02612-001'));
  assert.equal(bizNoValid('123-45-67891'), true);
  assert.equal(bizNoValid('123-45-67890'), false);
  assert.equal(bizNoValid('DE123456789'), null);
});

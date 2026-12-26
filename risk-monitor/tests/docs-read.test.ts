// 사진에서 읽은 글의 여러 모양. 짧은 영수증, 짧은 영문 상호, 잘못 읽은 제목의 조각, 점으로 끊은 금액
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractText } from '../src/core/docs/extract.ts';
import { currencyIn, moneyIn, nameLike } from '../src/core/docs/values.ts';

const SHOP = '솔내한우 광교\n사업자번호 214-86-51230\n';
const SUMS = '공급가액    169,091\n부가세    16,909\n합계    186,000\n';
const AT = '거래일시 2026-12-20 13:10\n';
const kindOf = (text: string): string => extractText(text).kind;

test('제목을 못 읽은 짧은 영수증도 세금계산서가 되지 않는다', () => {
  const cases: [string, string][] = [
    ['제목 못 읽음', `HAE\noOTo\n${SHOP}${AT}한우 정식 186,000\n${SUMS}`],
    ['제목 없음, 승인번호 있음', `${SHOP}2026-12-20 13:10\n한우 정식 186,000\n${SUMS}카드결제 186,000\n승인번호 26110018`],
    ['국세청 문의 안내', `HAE\noOTo\n${SHOP}${AT}${SUMS}현금영수증 문의 국세청 126`],
    ['세금계산서 대용 안내', `HAE\noOTo\n${SHOP}${AT}한우 정식 186,000\n${SUMS}승인번호 26110018\n이 전표는 세금계산서 대용으로 사용할 수 있습니다`],
    ['세금계산서를 발행하지 않는다는 안내', `HAE\noOTo\n${SHOP}${AT}${SUMS}신용카드 매출전표로 매입세액 공제가 되므로 세금계산서는 따로 발행하지 않습니다`],
    ['납품일이 적힌 영수증', '두리철물\n사업자번호 214-86-51230\n2026-12-20 13:10\n납품일 2026-12-22\n합계 186,000\n카드 186,000'],
    ['베트남 식당', 'NHA HANG HOA BAN\nHOA DON\nNgay 15/12/2026 12:35\nMST 0401234567\nTong cong 669.600 d\nTien mat 700.000'],
    ['독일 식당', 'Gasthaus Lindenhof\nHauptstrasse 14, 60311 Frankfurt\nRechnung Nr. 4471\n18.12.2026 19:42\nSumme EUR 51,80\nMwSt 19% 8,27\nBar 60,00'],
    ['태국 식당', 'SOM TAM HOUSE\nTAX INVOICE (ABB)\nTAX ID 0105551234567\nDate 18/12/2026 19:42\nTotal 1,250.00\nVAT 7% 81.78\nCash 1,300.00'],
  ];
  for (const [about, text] of cases) assert.equal(kindOf(text), 'receipt', about);
  // 가맹점과 쓴 때도 함께 읽는다
  const x = extractText(cases[0][1]);
  assert.deepEqual([x.values.merchant, x.values.used_at, x.values.total, x.values.vat], ['솔내한우 광교', '2026-12-20 13:10:00', 186000, 16909]);
});

test('영수증이 아닌 문서는 시각과 금액이 있어도 영수증으로 보지 않는다', () => {
  const bill = '작성일자 2026-12-20\n공급가액 2,000,000\n세액 200,000\n합계금액 2,200,000\n';
  const cases: [string, string, string][] = [
    ['tax_invoice', '출력한 시각이 있는 세금계산서', `전자세금계산서\n공급자 (주)다솜부품 234-56-78901\n${bill}출력일시 2026-12-21 09:10`],
    ['tax_invoice', '제목을 못 읽은 세금계산서', `AI AAA AN\n승인번호 20261220-41000000-12345678\n공급자 상호 (주)다솜부품\n공급받는자 상호 누리벨전자(주)\n${bill}`],
    ['statement', '거래명세표', `거래명세표\n(공급받는자용)\n공급자 (주)다솜부품\n납품일 2026-12-20\n${bill}출력일시 2026-12-20 09:10`],
    ['invoice', '인보이스', 'COMMERCIAL INVOICE\nSupplier Nordfeld Chemie GmbH\nInvoice No INV-1\nInvoice Date 2026-12-20\nBill To Nuribel\nTotal Amount 1.250,50 EUR\nVAT 100,00 EUR\nPrinted 2026-12-20 10:11'],
    ['unknown', '견적서', `견 적 서\n2026-12-03 10:00\n사업자번호 215-87-30012\n공급가액 3,000,000\n부가세 300,000\n합계금액 3,300,000원`],
    ['unknown', '발주서', '발 주 서\n발주일시 2026-12-01 09:00\n납품일 2026-12-10\n사업자번호 215-87-30012\n공급가액 3,000,000\n합계 3,300,000원'],
  ];
  for (const [want, about, text] of cases) assert.equal(kindOf(text), want, about);
});

test('짧은 영문 상호를 제목의 조각과 가려 읽는다', () => {
  const tail = '사업자번호 214-86-51230\n거래일시 2026-12-20 13:10\n합계 186,000원\n카드번호 5310-****-****-1234\n승인번호 26110018';
  const road = '경기도 수원시 영통구 광교로 12\n';
  const cases: [string, string | null][] = [
    ['영수증\nDKO\n', 'DKO'], ['DKO\n', 'DKO'], ['신용카드 매출전표\nW&K\n', 'W&K'], ['영수증\nQV\n', 'QV'], ['영수증\n가맹점명 W&K\n', 'W&K'],
    // 큰 제목의 위쪽 조각이 먼저 온다
    ['HAE\n영수증\nDKO\n', 'DKO'], ['즈저고\n매출전표\nDKO\n', 'DKO'], ['요키ㄷ      추저표\n신용카드 매출전표\nDKO\n', 'DKO'], ['드 미츠저고\n신용카드매출전표\ncov\n', 'COV'], ['HAE\noTo\nDKO\n', 'DKO'],
    ['영수증\nQV\n광교중앙점\n', 'QV 광교중앙점'],
    // 상호를 못 읽었으면 조각을 대신 적지 않는다
    ['HAE\noOTo\n04\n', null], ['즈저고\n매출전표\n5\\주유소\n', null], ['추저포\n영수증\n', null], ['영수증\nKICC\n', null],
  ];
  for (const [top, want] of cases) assert.equal(extractText(`${top}${road}${tail}`).values.merchant ?? null, want, top);
  // 짧은 이름은 잘못 읽었을 수 있어 확신을 낮춘다. 원장과 같으면 화면은 다시 보라고 하지 않는다
  assert.ok(extractText(`영수증\nDKO\n${road}${tail}`).confidence.merchant < 60);
  assert.ok(nameLike('QV', 'QV 광교중앙점') >= 0.7);
  assert.ok(nameLike('QV', 'QVC상사') < 0.7 && nameLike('한우', '한우명가') < 0.7, '두 글자는 우연히 겹칠 수 있다');
});

test('제목을 잘못 읽은 조각은 통화가 되지 않고, 금액 옆의 기호는 통화다', () => {
  for (const junk of ['[Rp —', '$ —', '€ ~', 'Rs —', '£ =']) {
    const x = extractText(`${junk}\nIN AB\n신용카드 매출전표\n${SHOP}${AT}합계    186,000\n카드번호 5310-****-****-1234`);
    assert.deepEqual([x.values.currency ?? null, x.values.total, x.values.merchant], [null, 186000, '솔내한우 광교'], junk);
  }
  const cases: [string, string | null][] = [['Rp 149.850', 'IDR'], ['Rp149.850', 'IDR'], ['Amount ($)\n12.50', 'USD'], ['Price $\n12.50', 'USD'], ['(단위: €)', 'EUR'], ['Betrag in €\n12,50', 'EUR'], ['12,50 €', 'EUR'], ['S$ 45.00', 'SGD'], ['US$45', 'USD'], ['₩ 45,000', 'KRW'], ['$', 'USD'], ['합계 (£)', 'GBP'], ['¥ 1,234', null]];
  for (const [text, want] of cases) assert.equal(currencyIn(text), want, text);
});

test('점으로 천 단위를 끊은 금액도 끝에 붙은 글자를 떼고, 자리가 어긋나면 비운다', () => {
  const cases: [string, number | null][] = [
    ['6.612.411.4711 VND', 6612411471], ['12.450.0001 đ', 12450000], ['383.0000 VND', 383000], ['6,612,411,4711원', 6612411471], ['1.234.567,89 EUR', 1234567.89], ['1.250,50 EUR', 1250.5], ['USD 1,234.5678', 1234.5678], ['₹1,23,456.00', 123456],
    // 어느 조각도 금액이 아니다
    ['6.612.4113.471 VND', null], ['1.234.5661,69 EUR', null], ['6,612,4113,471원', null], ['528,1241/,000원', null], ['1,23,456원', null],
  ];
  for (const [text, want] of cases) assert.equal(moneyIn(text), want, text);
  // 금액 칸에 통화가 없으면 문서의 통화로 읽는다
  const vn = extractText('COMMERCIAL INVOICE\nSupplier: Gia Binh Trading\nInvoice No: INV-7\nInvoice Date: 2026-12-05\nCurrency: VND\nTotal Amount: 383.0000');
  assert.deepEqual([vn.kind, vn.values.total, vn.values.currency], ['invoice', 383000, 'VND']);
  const tax = extractText('전자세금계산서\n공급자 (주)다솜부품\n공급가액 480,110,000원   세액 48,011,000원   합계금액 528,1241/,000원');
  assert.equal(tax.values.total, 528121000, '어긋난 합계는 공급가액과 세액으로 채운다');
  assert.equal(extractText(`영수증\n${SHOP}${AT}공급가액 112,727원\n부가세 118073\n합계 124,000원`).values.vat ?? null, null, '합계만큼 큰 부가세는 쉼표를 숫자로 읽은 것이다');
});

test('표의 세로줄이 앞에 붙어 읽혀도 발주번호를 되찾는다', () => {
  const read = (no: string): unknown => extractText(`거래명세서\n공급자    (주)가온부품\n발주번호 ${no}          납품일    2026년 12월 14일\n총수량    100          합계금액    100,000원`).values.po_no;
  for (const no of ['PO2612-0002', 'P02612-0002', 'ㅁ02612-0002', '_ㅇ ㅁ02612-0002', '| ㅁ02612-0002']) assert.equal(read(no), 'PO2612-0002', no);
  assert.equal(read('_ 4500012345'), '4500012345');
});

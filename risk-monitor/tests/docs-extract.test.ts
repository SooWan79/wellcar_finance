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

// 아래의 어긋난 글자는 IBM Plex Sans KR로 그린 견본을 서버의 글자 인식으로 읽은 그대로다
const BODY = '사업자번호                             123-45-67891\n거래일시                             2026-12-20 13:10\n합계                                   186,000원';
const shop = (text: string) => pick(text, 'merchant')[1];

test('큰 제목을 잘못 읽은 조각은 가맹점이 되지 않는다', () => {
  for (const top of ['ANA\n영수증', 'AN = \n영수증', 'HAE\noOTo', 'HAE\nOTTO', '여 스 즈\noO To', '여스즈\nㅇㅇ', '여 A=\nOT ㅇ', 'aA=\nOT ©', 'oa A=\nOT oOo', '여       스 =\n은 ㅠㅜ       [=', '2       | HAR\n간 0   oO To', '허그여스즈\n현금영수증', 'SIAC AR\n면금영수증', '{AH AE\nO00 O0O0TOo',
    'HAE ( 고개 용)\noTo\\l--T0o', '여스즈(고개요\n으ㅜㄷ (고 = 2)', '풋괴그\n매출전표', '매추저표\n= a', '드        >=      ir\n신용카드 매출전표', '영수증\n(고객용)', 'RECEIPT 영수증', '[ 영 수 증 ]\n어서오세요. 오늘도 좋은 하루 되세요']) {
    assert.deepEqual(pick(`${top}\n솔내한우 광교\n${BODY}`, 'merchant', 'biz_no', 'used_at', 'total'), ['receipt', '솔내한우 광교', '123-45-67891', '2026-12-20 13:10:00', 186000], top);
  }
  assert.equal(shop(`솔내한우 광교\n영수증\n${BODY}`), '솔내한우 광교', '제목이 상호보다 아래에 있기도 하다');
  assert.equal(shop(`HAE\noOTo\n${BODY}`), null, '상호가 없으면 제목 조각을 넣지 않는다');
  assert.equal(shop('yd                    Ve\nHOA DON BAN L\nNha hang Hoa Ban\nMST        0401234567\nNgay       15/12/2026 12:35\nTong cong  669.600 d'), 'Nha hang Hoa Ban');
});

test('이름표 없이 적힌 상호를 주소, 전화번호, 사람 이름, 안내 글과 가려낸다', () => {
  const cases: [string, string][] = [
    ['영수증\n서울특별시 강남구 논현로 508\nTEL. 02-508-2277\n달빛초밥 역삼점', '달빛초밥 역삼점'],
    ['경기 용인시 수지구 포은대로 552 T:031-271-8800\n대표 오태식 / 135-85-40127\n산들마트 수지점', '산들마트 수지점'],
    ['*** 영 수 증 ***\n돌담길칼국수   T. 031-885-2210', '돌담길칼국수'],
    ['정성을 담은 한 끼\nHAE\noOTo\n(주)새봄에프앤비 판교점 대표: 김단비', '(주)새봄에프앤비 판교점'],
    ['바른참치\n서초법원점\n서울 서초구 서초대로 256 1층', '바른참치'],
    ['영수증\nNORTH PIER ROASTERS\n제주특별자치도 제주시 구좌읍 해맞이해안로 1088', 'NORTH PIER ROASTERS'],
    ['RECEIPT 영수증\nMORI Coffee & 베이커리', 'MORI Coffee & 베이커리'],
    // 이름표나 제목과 같은 말로 시작하는 상호
    ['영수증\n대표칼국수', '대표칼국수'], ['영수증\n주문진횟집', '주문진횟집'], ['영수증\n종로 3가 새참국수', '종로 3가 새참국수'], ['영수증\n명자네칼국수 을지로점', '명자네칼국수 을지로점'], ['영수증\n상호: 명자네칼국수 을지로점', '명자네칼국수 을지로점'], ['간이영수증\n대한빛전자 용산점', '대한빛전자 용산점'], ['삼영수중펌프\n영수증', '삼영수중펌프'],
  ];
  for (const [top, want] of cases) assert.equal(shop(`${top}\n${BODY}`), want, top);
  const us = '\n12/18/26        9:14 AM\nOrder 88\nLatte           $4.50\nTotal           $4.50\nVISA ************0107';
  for (const [top, want] of [['RIVERBEND COFFEE CO.\nRECEIPT', 'RIVERBEND COFFEE CO.'], ['Welcome!\nOriginal Waffle Barn\n1840 Harbor Ave, Austin, TX 78702\n(512) 555-0142', 'Original Waffle Barn'], ['CUSTOMER COPY\nCard House Cafe', 'Card House Cafe']]) assert.equal(shop(top + us), want, top);
  // 큰 글씨로 적은 인보이스의 보낸 곳. 제목과 좌우로 나란하기도 하다
  assert.equal(pick('Bluefin Sensors GmbH                                 INVOICE\nHafenstrasse 12, 20457 Hamburg, Germany\nInvoice No.      BF-26-11873\nTotal Due        EUR 3,127.32', 'supplier')[1], 'Bluefin Sensors GmbH');
});

test('이름표에 다른 말이 붙으면 다른 항목이다', () => {
  assert.deepEqual(pick('신용승인\n가맹점번호     00184472210\n상호     새봄약국\n거래금액     16,364\n부가세     1,636\n합 계     18,000', 'merchant', 'total', 'vat'), ['receipt', '새봄약국', 18000, 1636]);
  assert.deepEqual(pick('매 출 전 표\n[가맹점 정보]\n상호     노을횟집\n승인금액     132,000원\n부가세 과세물품가액     120,000\n부가세     12,000', 'merchant', 'total', 'vat'), ['receipt', '노을횟집', 132000, 12000]);
  assert.deepEqual(pick('온라인 결제 영수증\n판매자 사업자번호     215-87-30012\n판매자     모두문구\n결제금액     88,000원', 'merchant', 'biz_no'), ['receipt', '모두문구', '215-87-30012']);
  assert.deepEqual(pick('RECEIPT\nMaple Yard Hardware\nTel (503) 555-0178   Tax ID 93-1184402\nSub Total     $51.25\nTotal Savings     $4.00\nSales Tax 8.25%     $4.23\nTotal Items     3\nTOTAL     $55.48', 'total', 'vat', 'currency'), ['receipt', 55.48, 4.23, 'USD']);
  assert.deepEqual(pick('거래명세표\n공급자 등록번호 234-56-78901     공급받는자 등록번호 110-81-00012\n상호(법인명) _ (주)다솜부품     상호(법인명)     누리벨전자(주)\n합계수량     800\n합계금액     1,369,500원', 'supplier', 'qty', 'total'), ['statement', '(주)다솜부품', 800, 1369500]);
  assert.deepEqual(pick('전자세금계산서\n공급받는자\n등록번호 110-81-00012\n상호 누리벨전자(주)\n공급자\n등록번호 234-56-78901\n상호 (주)다솜부품\n합계금액 2,200,000', 'supplier', 'biz_no'), ['tax_invoice', '(주)다솜부품', '234-56-78901'], '우리 칸이 먼저 오기도 한다');
  assert.deepEqual(pick('거래명세표\n(공급받는자용)\n등록번호 234-56-78901\n상호 (주)다솜부품\n합계금액 2,200,000\n공급자 서명', 'supplier'), ['statement', '(주)다솜부품'], '받는 쪽이 갖는 문서라는 말이지 칸 이름이 아니다');
  assert.equal(pick('용 역 계 약 서\n발주자(갑) : 누리벨오토모티브(주)\n수급인(을) : 주식회사 은가비운수', 'party')[1], '주식회사 은가비운수');
  assert.equal(pick('영수증\n가게 : 엄마손김밥 판교점\n합계     25,500', 'merchant')[1], '엄마손김밥 판교점');
  assert.deepEqual(pick('MAPLE & PINE HARDWARE\nSTORE #0042  (617) 555-0190\n145 Mill St, Cambridge MA 02139\nTAX 1 6.250 %   1.09\nTOTAL   18.57\nVISA TEND   18.57\n12/16/26   16:42:08', 'merchant', 'total', 'vat'), ['receipt', 'MAPLE & PINE HARDWARE', 18.57, 1.09], '점포 번호 아래 줄은 상호가 아니고, 세율은 세금이 아니다');
  assert.deepEqual(pick('통장사본\n한들은행\n예금주 : (주)한결정공\n계좌번호 : 302-0912-3345-11', 'bank', 'holder', 'account'), ['bankbook', '한들은행', '(주)한결정공', '302-0912-3345-11']);
});

test('영수증의 합계는 실제로 낸 금액이다', () => {
  const sums = (body: string) => pick(`영수증\n상호: 산들마트\n${body}`, 'total', 'vat').slice(1);
  assert.deepEqual(sums('부 가 세     7,064\n합 계     127,500\n할인금액     -3,000\n결제대상금액     124,500'), [124500, 7064]);
  assert.deepEqual(sums('판매합계     33,000\n쿠폰할인     3,000\n받을금액     30,000\n받은금액     50,000\n거스름돈     20,000'), [30000, null]);
  assert.deepEqual(sums('공급가액     12,545\n부가세(10%)     1,255\n총 합계     13,800원'), [13800, 1255]);
  assert.deepEqual(sums('부가세     11,364%\n합계     125,000원'), [125000, 11364], "'원'을 %로 읽기도 한다");
  assert.deepEqual(sums('금 액     95,455\n세 금     9,545\n봉사료     0\n합 계     105,000'), [105000, 9545]);
  assert.deepEqual(sums('합 계 수 량 / 금 액   3     3,500\n과 세 물 품 가 액          3,182\n부     가     세             318\n합           계          3,500'), [3500, 318], '폭을 맞추려고 글자를 벌려 적는다');
  assert.deepEqual(sums('총구매액     19,500\n받은금액     20,000\n거스름돈     500'), [19500, null], '받은금액은 받을금액을 잘못 읽은 것이 아니다');
  for (const w of ['요 금', '운임합계', '총 수납금액', '영수액', '이용요금']) assert.deepEqual(sums(`${w}     25,000 원`), [25000, null], w);
  // '합계금액'을 'ZAZA'로 읽었다. 판매금액은 부가세를 뺀 금액이다
  assert.deepEqual(sums('판매금액     21,818\n부가세     2,182\nZAZA     24,000'), [24000, 2182]);
  assert.deepEqual(sums('합계     74,000원\n부가세     6,72"원'), [74000, null], '틀린 값보다 빈 값이 낫다');
});

test('해외법인이 있는 나라의 영수증', () => {
  assert.deepEqual(pick('Quan An Que Huong\n12 Tran Phu, Q. Hai Chau, Da Nang\nHoa don ban le\nNgay: 16/12/2026  Gio: 12:22\nTong tien     165.000\nThue GTGT (8%)     13.200\nThanh toan     178.200 VND', 'merchant', 'used_at', 'total', 'vat', 'currency'), ['receipt', 'Quan An Que Huong', '2026-12-16 12:22:00', 178200, 13200, 'VND'], '세금을 더한 금액이 따로 있으면 그것이 합계다');
  assert.deepEqual(pick('Gasthaus Lindenhof\nHauptstrasse 14, 60311 Frankfurt am Main\nRECHNUNG / BEWIRTUNGSBELEG\nDatum 18.12.2026   Uhrzeit 19:42\nSumme EUR     51,80\nMwSt 19%     8,27\nKartenzahlung VISA\n****0107', 'merchant', 'used_at', 'total', 'vat', 'currency', 'card_last4'), ['receipt', 'Gasthaus Lindenhof', '2026-12-18 19:42:00', 51.8, 8.27, 'EUR', '0107']);
  assert.deepEqual(pick('Markthaus Sonnenweg GmbH\nRingstrasse 5\nQuittung\nBetrag EUR     23,40\ninkl. MwSt.     3,74\n14.12.2026 11:08\nKarte ****0107', 'merchant', 'used_at', 'total', 'vat', 'card_last4'), ['receipt', 'Markthaus Sonnenweg GmbH', '2026-12-14 11:08:00', 23.4, 3.74, '0107']);
  assert.deepEqual(pick('RUMAH MAKAN MELATI JAYA\nJl. Sudirman No. 45, Jakarta\nNPWP 01.234.567.8-901.000\nTanggal: 15/12/2026 12:40\nPPN 11%     14.850\nTotal Bayar     Rp 149.850\nKartu Kredit ****0107', 'merchant', 'used_at', 'total', 'vat', 'currency'), ['receipt', 'RUMAH MAKAN MELATI JAYA', '2026-12-15 12:40:00', 149850, 14850, 'IDR']);
  assert.deepEqual(pick('BLUE MESA FUEL #1184\n2200 Route 9, Tucson AZ\n12/17/26 07:15 AM\nFUEL TOTAL $36.96\nVISA XXXXXXXXXXXX0107\nAUTH 04417C', 'merchant', 'used_at', 'total', 'approval_no'), ['receipt', 'BLUE MESA FUEL #1184', '2026-12-17 07:15:00', 36.96, '04417C']);
  assert.deepEqual(pick('CÀ PHÊ SÔNG HÀN\nHÓA ĐƠN THANH TOÁN\nSố HĐ: 002817\nNgày: 15-12-2026 09:20\nTổng cộng    200.000\nGiảm giá    20.000\nThanh toán    180.000 đ\nThanh toán bằng thẻ: ****0107', 'merchant', 'used_at', 'total', 'card_last4'), ['receipt', 'CÀ PHÊ SÔNG HÀN', '2026-12-15 09:20:00', 180000, '0107'], '깎은 뒤 낸 금액이다');
  assert.deepEqual(pick('SPICE GARDEN RESTAURANT\nMG Road, Pune 411001\nBill No: 4471\nDate: 14/12/2026 20:15\nCGST 2.5%    17.00\nGrand Total    Rs. 714.00\nPaid by Card XXXX0107', 'merchant', 'used_at', 'total', 'currency'), ['receipt', 'SPICE GARDEN RESTAURANT', '2026-12-14 20:15:00', 714, 'INR']);
  assert.deepEqual(pick('苏州市出租汽车发票\n日期 2026-12-16\n上车 18:02\n下车 18:31\n金额 ¥ 38.00', 'used_at', 'total'), ['receipt', '2026-12-16 18:31:00', 38], '탄 때가 아니라 내린 때 낸다');
  assert.deepEqual(pick('太湖人家餐厅\n收银小票\n2026-12-15 19:22\n合计  150.00\n实付  140.00', 'merchant', 'used_at', 'total'), ['receipt', '太湖人家餐厅', '2026-12-15 19:22:00', 140]);
  assert.equal(pick('电子发票\n账户名称 苏州新桥精密\n日期 2026-12-16\n合计 1,000.00')[0], 'invoice', '이어 쓴 말 가운데의 户名은 예금주가 아니다');
});

test('취소하거나 되돌린 문서의 금액은 음수다', () => {
  const sums = (text: string) => pick(text, 'total', 'vat').slice(1);
  const body = '가맹점명: 가온식당\n합계     45,200원\n부가세     4,109원';
  for (const t of [`신용카드 매출전표(취소)\n${body}`, `신용카드 매출전표\n[ 승인취소 ]\n${body}`, `신용카드 매출전표\n거래구분: 취소\n${body}`, `신용카드 매출전표\n${body}\n원승인일자     2026-12-10`, `반품 영수증\n${body}`, '신용카드 매출전표\n합계     -45,200원\n부가세     -4,109원']) assert.deepEqual(sums(t), [-45200, -4109], t);
  assert.deepEqual(sums('Maple Yard Hardware\n** REFUND **\n12/15/2026 11:20 AM\nTax     -$1.18\nTotal     -$15.43'), [-15.43, -1.18]);
  assert.deepEqual(sums('수정전자세금계산서\n공급가액     -1,200,000\n세액     -120,000\n합계금액     -1,320,000'), [-1320000, -120000]);
  // 안내 글과 0원, 이름표와 값 사이에 그은 줄은 취소가 아니다
  for (const t of [`영수증\n${body}\n취소 시에는 이 전표와 카드를 함께 가지고 오셔야 합니다.\n취소/환불 안내\n환불금액     0`, `영수증\n${body}\n교환 및 환불은 30일 안에 할 수 있습니다`, `영수증\n합계 - 45,200원\n부가세 : 4,109원`, `영수증\n합계 -45,200원\n부가세 4,109원`]) assert.deepEqual(sums(t), [45200, 4109], t);
});

test('제목이 없거나 못 읽은 영수증, 해외 영수증', () => {
  assert.deepEqual(pick('담온국수\n서울특별시 마포구 양화로 45\n사업자 113-86-24517 대표 서미란\n2026-12-17 12:21:08\n합계     25,000\n부가세     2,273', 'merchant', 'biz_no', 'used_at', 'total'), ['receipt', '담온국수', '113-86-24517', '2026-12-17 12:21:08', 25000]);
  assert.deepEqual(pick('Willow Fork Diner\n1840 Harbor Ave, Austin, TX 78702\nDate: 12/16/2026     7:48 PM\nTax     8.33\nTotal     $129.33\nVISA ************4417', 'merchant', 'used_at', 'total', 'currency', 'card_last4'), ['receipt', 'Willow Fork Diner', '2026-12-16 19:48:00', 129.33, 'USD', '4417']);
  assert.deepEqual(pick('NGAN HANG SONG CAU\nHOA DON THANH TOAN\nKHACH SAN BIEN XANH\nNGAY GIO     14/12/2026 21:05\nTONG CONG     1.980.000 d', 'used_at', 'total', 'currency'), ['receipt', '2026-12-14 21:05:00', 1980000, 'VND']);
  assert.deepEqual(pick('The Copper Kettle\n14 Mill Lane, Bristol BS1 4QA\nDate     09 Dec 2026  13:22\nTotal     £60.75\nVisa     **** 0025', 'merchant', 'total', 'currency'), ['receipt', 'The Copper Kettle', 60.75, 'GBP']);
  assert.deepEqual(pick('Gyeongpo Lake Hotel\nRECEIPT\nGuest     Hong Gildong\nTotal     W363,000', 'merchant', 'total', 'currency'), ['receipt', 'Gyeongpo Lake Hotel', 363000, 'KRW'], '원 표시를 W로 읽는다');
  for (const top of ['신용승인\n푸른들주유소', '푸른들주유소']) assert.deepEqual(pick(`${top}\n137-12-90045  대표 정하윤\n2026-12-10 18:22:51   POS 02\n금액  70,000원\n부가세 6,364원\n카드 9410-61**-****-0031\n승인번호 30200931`, 'merchant', 'biz_no', 'used_at', 'total', 'approval_no'), ['receipt', '푸른들주유소', '137-12-90045', '2026-12-10 18:22:51', 70000, '30200931'], top);
  // 시각과 합계가 있어도 영수증이 아닌 것
  for (const t of ['견 적 서\n2026-12-03 10:00\n사업자번호 215-87-30012\n합계금액     3,300,000원', '이체확인증\n거래일시     2026-12-04 10:22:31\n합계     500,000원\n사업자번호 215-87-30012', '청 구 서\n2026-12-01 09:00\n합계     3,300,000원\n부가세     300,000원', '회의 메모\n2026-12-01 09:00\n카드 사용 금액을 살펴보기로 했습니다']) assert.equal(extractText(t).kind, 'unknown', t);
});

test('번호와 품목표에서 자주 틀리는 자리', () => {
  // 7의 획을 따옴표로, PO의 P를 ㅁ으로 읽는다
  assert.deepEqual(pick("영수증\n사업자번호     215-8'7-30012\n승인번호     003182'74\n별빛카드     5214-54**-****-010'7\n합계     8,000", 'biz_no', 'approval_no', 'card_last4'), ['receipt', '215-87-30012', '00318274', '0107']);
  assert.equal(pick('*** 영 수 증 ***\n2026-12-20 13:10\n합계     8,000', 'card_last4')[1], null, '장식 별표 아래의 연도는 카드번호가 아니다');
  assert.equal(pick('영수증\n카드 5214-54**-****-0044 승인 30551920\n합계     8,000', 'card_last4')[1], '0044');
  const x = extractText('거래명세표\n발주번호 ㅁ02612-0088\n품목     규격     수량     단가     공급가액     세액\n커넥터 C-20     20P     500     1,200     600,000     60,000\nS| A H-7     7P     300     2,150     645,000     64,500\n합계금액 1,369,500원');
  assert.deepEqual([x.values.po_no, x.values.qty, x.lines.map((l) => l.amount)], ['PO2612-0088', 800, [600000, 645000]], '품명을 못 읽은 줄도 수량과 금액이 맞으면 품목이다');
  assert.deepEqual(pick('거래명세표\n상호     두리철물\n품목     수량     단가     금액     비고\n볼트     10     500     5,000\n합계     5,000', 'qty', 'total'), ['statement', 10, 5000], '비고 칸은 비어 있기 일쑤다');
  assert.deepEqual(pick('전자세금계산서\n작성일자   공급가액   세액   수정사유   비고\n2026/12/03   12,500,000   1,250,000\n합계금액   13,750,000', 'issue_date', 'supply', 'vat', 'total'), ['tax_invoice', '2026-12-03', 12500000, 1250000, 13750000]);
  assert.deepEqual(pick('납품확인서\n품명     수량     단가     금액\n브라켓     1,200     850     1,020,000\n와셔     5,000     12     60,000\n합계     6,200          1,080,000', 'qty', 'total'), ['statement', 6200, 1080000], '표의 합계 줄에는 수량의 합이 금액보다 먼저 온다');
  // 품명에 '면 세', '과 세', '합 계', 'tax'가 들어 있어도 합계 줄이 아니다
  const names = (t: string) => extractText(t).lines.map((l) => l.name);
  assert.deepEqual(names('영수증\n품목     수량     단가     금액\n라면 세트     2     9,000     18,000\n사과 세트     1     30,000     30,000\n종합 계산기     1     12,000     12,000\n합     계     60,000'), ['라면 세트', '사과 세트', '종합 계산기']);
  assert.deepEqual(names('RECEIPT\nItem     Qty     Price     Amount\nTaxi hire     1     30.00     30.00\nBBQ tongs     2     8.00     16.00\nSubtotal     46.00'), ['Taxi hire', 'BBQ tongs']);
});

test('서식마다 다르게 적는 자리', () => {
  // 카드 앱 화면은 이름표 아래에 값을 적고 카드 끝자리를 괄호에 둔다. 무인 결제기는 번호의 이름을 줄여 적는다
  assert.deepEqual(pick('이용내역 상세\n가맹점명\n솔바람정육식당\n승인금액\n186,000원\n승인일시\n2026.12.20 13:10\n이용카드\n누리 법인카드 (0010)\n승인번호\n26110018', 'merchant', 'total', 'used_at', 'card_last4', 'approval_no'), ['receipt', '솔바람정육식당', 186000, '2026-12-20 13:10:00', '0010', '26110018']);
  assert.deepEqual(pick('영수증\n맛나분식\n2026-12-22 12:05\n결제금액  8,500\n카드 0010 승인 90112233', 'card_last4', 'approval_no'), ['receipt', '0010', '90112233']);
  for (const x of ['승인 20261220 12:10', '승인 186000원']) assert.equal(pick(`영수증\n맑은식당\n${x}\n합계 186,000`, 'approval_no')[1], null, `${x}: 승인한 날과 금액은 번호가 아니다`);
  assert.equal(pick('햇살문구 마포점\n교환/환불 기한 2027-01-02\n주문번호 20261219-0031\n2026-12-19(토) 11:21\n합계 금액     52,000\n신용카드     52,000', 'used_at')[1], '2026-12-19 11:21:00', '교환 기한은 쓴 날이 아니다');
  assert.equal(pick('HÓA ĐƠN BÁN LẺ\nCửa hàng: Tạp hóa Minh Châu\nNgày 14 tháng 12 năm 2026\nCộng: 170.000 đ', 'total')[1], 170000);
  // '합계' 대신 '계'만 적는 서식
  const goods = '거래명세서\n공급자: 새벽건재 (대표 노을빛)\n작성일 2026-12-11\n품목     수량     단가     금액\n시멘트     200     5,500     1,100,000\n계측기     10     38,000     380,000\n';
  for (const sum of ['계', '총 계']) assert.deepEqual(pick(`${goods}${sum}     210          1,480,000\n공급자 서명`, 'supplier', 'qty', 'total'), ['statement', '새벽건재', 210, 1480000], sum);
  assert.equal(pick('거래명세표\n공급자 서명\n상호 (주)다솜부품\n합계 1,000', 'supplier')[1], '(주)다솜부품', '서명란은 상호가 아니다');
  // 계약서 첫 문장은 두 회사를 '갑'과 '을'로 부르겠다고 적는다
  const deal = (first: string) => pick(`물품공급계약서\n${first} 다음과 같이 계약한다.\n계약금액 12,000,000원`, 'party')[1];
  assert.equal(deal('누리벨전자 주식회사(이하 "갑"이라 한다)와 (주)라온정밀(이하 "을"이라 한다)은'), '(주)라온정밀');
  assert.equal(deal("도급인 누리벨건설(주)(이하 '갑'이라 함)과 수급인 새벽건재(이하 '을'이라 함)는"), '새벽건재');
  assert.equal(pick('영수증\n상호 라고운식당\n합계 9,000', 'merchant')[1], '라고운식당', "'라 한다'로 시작하는 상호가 아니다");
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

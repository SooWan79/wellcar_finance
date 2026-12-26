// 해외법인의 파일: 열 이름과 값이 그 나라 말로 적힌 자료를 저절로 맞추고 금액을 잃지 않는지 본다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HEADS, inKorean } from '../src/core/connect/abroad.ts';
import { ALIASES, valueOf } from '../src/core/connect/aliases.ts';
import { currencyOf, scaleOf } from '../src/core/connect/fx.ts';
import { plainName } from '../src/core/connect/names.ts';
import { endsTotal, onlyTotal, parseDate, parseMonth } from '../src/core/connect/parse.ts';
import { TABLE } from '../src/core/dict/tables.ts';
import { fixture } from './helpers/fixture.ts';
import { feed, xlsx } from './helpers/files.ts';

const rates = (f: ReturnType<typeof fixture>) => f.add('fx_rates', ...Object.entries({ CNY: 190, VND: 0.054, EUR: 1500, INR: 16 }).map(([currency, rate_krw]) => ({ month: '2026-11', currency, rate_krw })));

test('다른 나라 말로 적힌 열 이름을 우리말로 옮기고, 모르는 이름은 그대로 둔다', () => {
  assert.equal(inKorean('付款金额（元）'), '지급금액');
  assert.equal(inKorean('供应商名称 Vendor Name'), '공급사명');
  assert.equal(inKorean('Ngày thanh toán / Payment date'), '지급일자');
  // 부호를 빼고 적은 베트남어도 알아보지만, 부호를 빼면 다른 말이 되는 짧은 말은 그대로 둔다
  assert.equal(inKorean('So tien thanh toan'), '지급금액');
  assert.equal(inKorean('Nợ'), '차변');
  for (const x of ['No', 'Co', 'NO.', '지급일자', 'Projekt', '税务局', '']) assert.equal(inKorean(x), undefined, x);
});

test('옮긴 우리말 이름은 모두 자동 맞추기가 아는 말이고, 한 말을 두 뜻으로 적지 않는다', () => {
  const known = new Set(Object.values(ALIASES).flat().map(plainName));
  // 은행 거래와 분개장의 금액을 가르는 규칙, 줄의 차례를 아는 규칙이 쓰는 말
  const rules = ['순번', '일자', '금액', '거래시각', '출금액', '입금액', '잔액', '차변', '대변', '대변금액', '차대구분', '카드번호', '창고', '주문일자', '수주번호', '발주번호', '품명', '품번'];
  const labels = new Set(Object.values(TABLE).flatMap((t) => t.columns.flatMap((c) => [c.label, ...(c.synonyms ?? [])])).map(plainName));
  assert.deepEqual(Object.keys(HEADS).filter((k) => !known.has(plainName(k)) && !labels.has(plainName(k)) && !rules.includes(k)), []);
  const met = new Map<string, string>();
  const twice = Object.entries(HEADS).flatMap(([k, list]) => list.flatMap((w) => { const was = met.get(w); met.set(w, k); return was ? [`${w}: ${was}, ${k}`] : []; }));
  assert.deepEqual(twice, []);
});

test('그 나라 말로 적은 날짜, 통화, 단위, 합계, 상태를 읽는다', () => {
  assert.equal(parseDate('2026年11月3日'), '2026-11-03');
  assert.equal(parseMonth('2026年11月'), '2026-11');
  assert.deepEqual(['人民币', '美元', 'VNĐ', 'đồng', 'Rupiah', 'Euro'].map((x) => currencyOf(x)?.code), ['CNY', 'USD', 'VND', 'VND', 'IDR', 'EUR']);
  assert.deepEqual(['金额(万元)', 'Số tiền (nghìn đồng)', 'Betrag (TEUR)', '금액'].map((x) => scaleOf(x)), [10000, 1000, 1000, null]);
  for (const x of ['合计', '本月合计', '本年累计', 'Tổng cộng', 'Cộng phát sinh', 'Summe']) assert.ok(onlyTotal(x), x);
  // 사람 이름과 상호의 끝 글자다
  for (const x of ['Nguyễn Văn Cộng', '合计科技有限公司', 'Jumlah Motor']) assert.ok(!endsTotal(x), x);
  const method = TABLE.payments.columns.find((c) => c.name === 'method')!;
  assert.deepEqual(['电汇', 'Chuyển khoản', 'Tiền mặt', 'Überweisung', '모름'].map((v) => valueOf('payments', method, v)), ['계좌이체', '계좌이체', '현금', '계좌이체', null]);
});

test('중국 법인의 분개장: 차변 줄과 대변 줄을 묶고 합계 줄은 빼며, 금액의 합이 원천과 같다', async () => {
  const f = fixture();
  rates(f);
  const rows = Array.from({ length: 12 }, (_, i) => i + 1).flatMap((i) => [[`2026年11月${i}日`, `记-${i}`, '支付货款', '2202', '应付账款', i * 1000.5, null, '李雷'], [`2026年11月${i}日`, `记-${i}`, '支付货款', '1002', '银行存款', null, i * 1000.5, '李雷']]);
  const r = await feed(f, { 凭证: xlsx({ 凭证: { rows: [['日期', '凭证字号', '摘要', '科目编码', '科目名称', '借方金额', '贷方金额', '制单人'], ...rows, [null, null, '本月合计', null, null, 78039, 78039, null]] } }) }, { country: 'CN', currency: 'CNY' });
  assert.deepEqual(r.all('SELECT count(*) AS n, round(sum(amount_krw)) AS s, min(posting_date) AS a FROM journal_entries'), [{ n: 12, s: 78039 * 190, a: '2026-11-01' }]);
});

test('베트남 법인의 지급: 점으로 나눈 금액과 부호 있는 이름을 읽고, 화면에 보일 우리말 이름을 함께 준다', async () => {
  const f = fixture();
  rates(f);
  const r = await feed(f, { 'Thanh toán': `STT,Số UNC,Ngày thanh toán,Mã nhà cung cấp,Tên nhà cung cấp,Số tiền thanh toán,Loại tiền,Hình thức thanh toán,Số tài khoản thụ hưởng,Người lập
    1,UNC01,03/11/2026,NCC01,Công ty Tân Bình,203.237.000,VNĐ,Chuyển khoản,0071000000001,Nguyễn Văn Cộng
    2,UNC02,14/11/2026,NCC02,Công ty Hoà Bình,461.000,VNĐ,Tiền mặt,0071000000002,Nguyễn Văn Cộng
    ,,,,Tổng cộng,203.698.000,,,,` }, { country: 'VN', currency: 'VND' });
  assert.deepEqual(r.all('SELECT payment_id AS id, amount, currency, method, created_by AS who FROM payments ORDER BY payment_id'), [
    { id: 'UNC01', amount: 203237000, currency: 'VND', method: '계좌이체', who: 'Nguyễn Văn Cộng' }, { id: 'UNC02', amount: 461000, currency: 'VND', method: '현금', who: 'Nguyễn Văn Cộng' }]);
  assert.equal((await r.source.columns('Thanh toán')).find((c) => c.name === 'Ngày thanh toán')?.label, '지급일자');
});

test('받는 사람은 거래처 코드가 아니라 거래처 이름으로 채운다', async () => {
  const load = async (code: string, name: string, codes: string[], names: string[], country: string, currency: string) => {
    const f = fixture();
    rates(f);
    const r = await feed(f, { 지급: `지급번호,지급일자,${code},${name},지급금액\n${codes.map((c, i) => `P${i},2026-11-0${i + 1},${c},${names[i]},${(i + 1) * 1000}`).join('\n')}` }, { country, currency });
    return [r.cols('payments').vendor_id, r.cols('payments').payee_name];
  };
  assert.deepEqual(await load('Mã nhà cung cấp', 'Tên nhà cung cấp', ['NCC1', 'NCC2', 'NCC1'], ['Công ty Tân Bình', 'Công ty Hoà Bình', 'Công ty Tân Bình'], 'VN', 'VND'), ['Mã nhà cung cấp', 'Tên nhà cung cấp']);
  assert.deepEqual(await load('供应商编码', '供应商名称', ['SUP-1', 'SUP-2', 'SUP-1'], ['苏州明达电子有限公司', '上海远东贸易公司', '苏州明达电子有限公司'], 'CN', 'CNY'), ['供应商编码', '供应商名称']);
  assert.deepEqual(await load('벤더코드', '벤더명', ['VEN01', 'VEN02', 'VEN03'], ['한빛정밀', 'Global Parts 2', '나루상사'], 'KR', 'KRW'), ['벤더코드', '벤더명']);
});

test('분개장, 송장, 통장, 매출도 나라마다 다른 모양 그대로 알아본다', async () => {
  const load = async (name: string, text: string, country: string, currency: string) => { const f = fixture(); rates(f); return feed(f, { [name]: text }, { country, currency }); };
  const vn = await load('Sheet1', 'Ngày hạch toán,Ngày chứng từ,Số chứng từ,Diễn giải,TK Nợ,TK Có,Số tiền\n03/11/2026,03/11/2026,CT01,Mua hàng,1561,331,1500000\n14/11/2026,14/11/2026,CT02,Mua hàng,1561,331,2500000', 'VN', 'VND');
  assert.deepEqual(vn.all('SELECT count(*) AS n, round(sum(amount_krw)) AS s, min(account_debit) AS d FROM journal_entries'), [{ n: 2, s: 216000, d: '1561' }]);
  const de = await load('Export', 'Rechnungsnummer;Rechnungsdatum;Lieferantennummer;Lieferant;Nettobetrag;MwSt;Bruttobetrag;Währung\nRE-1;03.11.2026;70001;Muster Chemie GmbH;1.000,00;190,00;1.190,00;EUR\nRE-2;14.11.2026;70002;Beispiel AG;100,50;19,10;119,60;EUR', 'DE', 'EUR');
  assert.deepEqual(de.all('SELECT invoice_id AS id, supply_amount AS net, vat_amount AS tax, amount FROM ap_invoices ORDER BY 1'), [{ id: 'RE-1', net: 1000, tax: 190, amount: 1190 }, { id: 'RE-2', net: 100.5, tax: 19.1, amount: 119.6 }]);
  // 전표일자(Belegdatum)가 앞 칸에 있어도 장부에 올린 날(Buchungsdatum)로 본다
  const gl = await load('Export', 'Belegnummer;Belegdatum;Buchungsdatum;Sollkonto;Habenkonto;Betrag;Buchungstext\nB1;28.10.2026;03.11.2026;5400;1600;1.000,50;Wareneinkauf\nB2;29.10.2026;14.11.2026;5400;1600;250,00;Wareneinkauf', 'DE', 'EUR');
  assert.deepEqual(gl.all('SELECT je_no AS id, posting_date AS day, round(amount_krw) AS s FROM journal_entries ORDER BY 1'), [{ id: 'B1', day: '2026-11-03', s: 1500750 }, { id: 'B2', day: '2026-11-14', s: 375000 }]);
  // 은행이 준 명세의 借는 출금, 贷는 입금이다
  const cn = await load('对账单', '流水号,交易日期,借贷标志,交易金额,对方单位\nL1,2026-11-03,借,1000.5,苏州明达电子有限公司\nL2,2026-11-14,贷,700,上海远东贸易公司', 'CN', 'CNY');
  assert.deepEqual(cn.all('SELECT txn_id AS id, direction AS d, round(amount_krw) AS s, counterparty_name AS who FROM bank_transactions ORDER BY 1'), [{ id: 'L1', d: '출금', s: 190095, who: '苏州明达电子有限公司' }, { id: 'L2', d: '입금', s: 133000, who: '上海远东贸易公司' }]);
  const vnSales = await load('Bán hàng', 'Số hóa đơn,Ngày hóa đơn,Mã khách hàng,Tên khách hàng,Tổng tiền thanh toán\n0001,03/11/2026,KH01,Công ty Khách Một,1500000\n0002,14/11/2026,KH02,Công ty Khách Hai,2500000', 'VN', 'VND');
  assert.deepEqual(vnSales.all('SELECT ar_id AS id, customer_id AS who, amount FROM ar_invoices ORDER BY 1'), [{ id: '0001', who: 'KH01', amount: 1500000 }, { id: '0002', who: 'KH02', amount: 2500000 }]);
  const inr = await load('Statement', 'Transaction Date,Narration,UTR No,Withdrawal Amt,Deposit Amt,Closing Balance\n03/11/2026,NEFT ACME,UTR1,1500.5,,9000\n14/11/2026,NEFT BETA,UTR2,,700,9700', 'IN', 'INR');
  assert.deepEqual(inr.all('SELECT direction AS d, round(amount_krw) AS s FROM bank_transactions ORDER BY txn_id'), [{ d: '출금', s: 24008 }, { d: '입금', s: 11200 }]);
});

// 올린 파일의 형식을 내용으로 알아보고 글자를 꺼내는 일
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { writeXlsx } from '../src/core/connect/xlsx-write.ts';
import { extractText } from '../src/core/docs/extract.ts';
import { DOC_LIMIT, checkImage, fromBase64, imageSize, served, sniff } from '../src/core/docs/files.ts';
import { readMail } from '../src/core/docs/mail.ts';
import { csvText, htmlText, tagsOf, xlsxText } from '../src/core/docs/plaintext.ts';
import { readTaxXml, xmlText } from '../src/core/docs/taxxml.ts';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const raw = (...n: (number | string)[]): Uint8Array => Uint8Array.from(n.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])));
const png = (w: number, h: number): Uint8Array => { const b = new Uint8Array(40); b.set(raw(0x89, 'PNG\r\n', 0x1a, '\n', 0, 0, 0, 13, 'IHDR')); new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h); return b; };

test('이름이 아니라 내용으로 형식을 알아본다', () => {
  const cases: [Uint8Array, string, string][] = [
    [png(10, 10), 'a.pdf', 'png'], [raw(0xff, 0xd8, 0xff, 0xe0), 'a.png', 'jpeg'], [raw('RIFF', 0, 0, 0, 0, 'WEBPVP8 '), 'a.jpg', 'webp'], [raw('GIF89a'), 'x', 'gif'], [bytes('%PDF-1.7\n'), 'x.txt', 'pdf'], [bytes('\n\n%PDF-1.4'), 'x', 'pdf'],
    [bytes('<!DOCTYPE html><html><body>영수증</body></html>'), '영수증.png', 'html'], [bytes('<?xml version="1.0"?><TaxInvoice/>'), 'a.txt', 'xml'], [bytes('From: a@b.example\nSubject: x\nDate: y\n\n본문'), 'a.txt', 'eml'],
    [bytes('가맹점,합계\n가나,100'), 'a.csv', 'csv'], [bytes('가맹점 가나\n합계 100'), 'a.dat', 'txt'], [writeXlsx([{ name: 's', columns: [{ header: 'a' }], rows: [['b']] }]), 'a.zip', 'xlsx'],
  ];
  for (const [b, name, want] of cases) assert.equal(sniff(b, name), want, name);
});

test('읽을 수 없는 형식은 어떻게 하면 되는지 알려 준다', () => {
  const cases: [Uint8Array, string, RegExp][] = [
    [new Uint8Array(), 'a.png', /빈 파일/], [bytes('  \n '), 'a.txt', /빈 파일/], [raw(0, 0, 0, 24, 'ftypheic', 0, 0), 'a.heic', /jpg나 png로 바꿔/], [raw(0, 0, 0, 24, 'ftypmp42'), 'a.mp4', /동영상/],
    [raw(0xd0, 0xcf, 0x11, 0xe0), 'a.xls', /xlsx로/], [raw('PK', 3, 4, 'word/document.xml'), 'a.docx', /PDF로 저장/], [raw('PK', 3, 4, 'a.txt'), 'a.zip', /압축 파일은 풀어서/], [raw('II', 0x2a, 0), 'a.tif', /tif/], [raw('MZ', 0x90, 0, 3), 'a.png', /읽을 수 없는 형식/],
    [bytes('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'), 'a.png', /svg/], [Uint8Array.from({ length: 500 }, (_, i) => (i * 37) % 32), 'a.bin', /읽을 수 없는 형식/],
  ];
  for (const [b, name, re] of cases) assert.throws(() => sniff(b, name), (e: Error & { status?: number }) => e.status === 400 && re.test(e.message), name);
});

test('펼치면 너무 커지는 사진과 깨진 사진을 막는다', () => {
  assert.deepEqual(imageSize('png', png(800, 600)), [800, 600]);
  assert.deepEqual(imageSize('jpeg', raw(0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xc0, 0, 17, 8, 2, 88, 3, 32, 3, 0, 0, 0)), [800, 600]);
  checkImage('png', png(4000, 3000));
  assert.throws(() => checkImage('png', png(50_000, 50_000)), /너무 큽니다/);
  assert.throws(() => checkImage('png', png(30_000, 10)), /너무 큽니다/);
  assert.throws(() => checkImage('jpeg', raw(0xff, 0xd8, 0xff, 0xe0)), /깨져/);
  assert.throws(() => checkImage('png', png(0, 10)), /깨져/);
});

test('본문은 20MB까지 받는다', () => {
  assert.deepEqual([...fromBase64('data:image/png;base64,AQID')], [1, 2, 3]);
  assert.throws(() => fromBase64('A'.repeat(Math.ceil((DOC_LIMIT + 3) / 3) * 4)), /20MB/);
  assert.throws(() => fromBase64('!!!'), /다시 올려/);
});

test('html과 xml은 내려받기로만 내보낸다', () => {
  for (const m of ['text/html', 'text/xml', 'image/svg+xml', 'message/rfc822', '이상한 것']) assert.deepEqual(served(m), { type: 'application/octet-stream', inline: false }, m);
  assert.equal(served('image/png').inline, true);
});

test('html에서 보이는 글만 꺼낸다', () => {
  const t = htmlText('<html><head><title>x</title><style>a{}</style></head><body><!-- 숨김 --><script>alert("합계 1원")</script><table><tr><td>합계</td><td>45,200&nbsp;원</td></tr></table><p>가맹점 &amp; 상점</p></body></html>');
  assert.match(t, /합계\s+45,200/);
  assert.match(t, /가맹점 & 상점/);
  assert.doesNotMatch(t, /alert|숨김|a\{\}/);
});

test('닫히지 않은 태그가 많아도 빨리 끝난다', () => {
  const t = performance.now();
  htmlText('<!--'.repeat(200_000)); htmlText('<script>'.repeat(100_000)); htmlText('<'.repeat(500_000)); tagsOf('<row a="1">'.repeat(100_000), 'row');
  readMail(bytes(`From: a\nContent-Type: multipart/mixed; boundary=x\n\n${'--x\n'.repeat(100_000)}`));
  assert.ok(performance.now() - t < 3000, `${Math.round(performance.now() - t)}ms`);
});

test('엑셀과 CSV의 표를 읽는다', async () => {
  const rows: (string | number | null)[][] = [['거래명세서', null, null, null], ['공급자', '가온부품', null, null], ['발주번호', 'PO2612-0001', null, null], ['품목', '수량', '단가', '금액'], ['나사', 10, 1500, 15000], ['합계', null, null, 15000]];
  const x = extractText(await xlsxText(writeXlsx([{ name: '명세서', columns: [{ header: '납품일' }, { header: '2026-12-10' }, { header: '' }, { header: '' }], rows }])));
  assert.equal(x.kind, 'statement');
  assert.deepEqual([x.values.supplier, x.values.po_no, x.values.delivery_date, x.values.total], ['가온부품', 'PO2612-0001', '2026-12-10', 15000]);
  assert.deepEqual(x.lines, [{ name: '나사', qty: 10, unit_price: 1500, amount: 15000 }]);
  const c = extractText(csvText(bytes('영수증\n가맹점,가온식당\n사용일시,2026-12-10 12:30\n합계,"45,200"\n')));
  assert.deepEqual([c.kind, c.values.merchant, c.values.used_at, c.values.total], ['receipt', '가온식당', '2026-12-10 12:30:00', 45200]);
});

test('부풀어 오르는 엑셀은 풀지 않는다', async () => {
  // 0으로 채운 200MB짜리 시트 한 장
  const name = bytes('xl/worksheets/sheet1.xml');
  const chunk = deflateRawSync(new Uint8Array(200 * 1024 * 1024));
  const head = (sig: number, extra: number[]): Uint8Array => { const b = new Uint8Array(sig === 0x04034b50 ? 30 : 46); const v = new DataView(b.buffer); v.setUint32(0, sig, true); const o = sig === 0x04034b50 ? 8 : 10; v.setUint16(o, 8, true); v.setUint32(o + 10, chunk.length, true); v.setUint32(o + 14, extra[0], true); v.setUint16(o + 18, name.length, true); return b; };
  // 풀린 크기를 작게 속여 적는다
  const local = head(0x04034b50, [1000]); const central = head(0x02014b50, [1000]);
  const end = new Uint8Array(22); const e = new DataView(end.buffer); e.setUint32(0, 0x06054b50, true); e.setUint16(8, 1, true); e.setUint16(10, 1, true); e.setUint32(12, 46 + name.length, true); e.setUint32(16, 30 + name.length + chunk.length, true);
  const zip = new Uint8Array(Buffer.concat([local, name, chunk, central, name, end]));
  const t = performance.now();
  await assert.rejects(xlsxText(zip), (x: Error & { status?: number }) => x.status === 400);
  assert.ok(performance.now() - t < 5000);
});

const TAX = (enc = 'UTF-8') => `<?xml version="1.0" encoding="${enc}"?>
<TaxInvoice xmlns="urn:kr:or:kec:standard:Tax:ReusableAggregateBusinessInformationEntitySchemaModule:1:0"><TaxInvoiceDocument><IssueID>202612100000000000000001</IssueID><TypeCode>0101</TypeCode><IssueDateTime>20261210</IssueDateTime></TaxInvoiceDocument>
<TaxInvoiceTradeSettlement><InvoicerParty><ID>1234567891</ID><NameText>가온부품 &amp; 상사</NameText><SpecifiedPerson><NameText>홍가온</NameText></SpecifiedPerson></InvoicerParty><InvoiceeParty><ID>2222222222</ID><NameText>누리벨전자</NameText></InvoiceeParty>
<SpecifiedMonetarySummation><ChargeTotalAmount>1000000</ChargeTotalAmount><TaxTotalAmount>100000</TaxTotalAmount><GrandTotalAmount>1100000</GrandTotalAmount></SpecifiedMonetarySummation></TaxInvoiceTradeSettlement>
<TaxInvoiceTradeLineItem><SequenceNumeric>1</SequenceNumeric><NameText>나사</NameText><ChargeableUnitQuantity>100</ChargeableUnitQuantity><UnitPrice><UnitAmount>10000</UnitAmount></UnitPrice><InvoiceAmount>1000000</InvoiceAmount></TaxInvoiceTradeLineItem></TaxInvoice>`;

test('전자세금계산서 XML은 정해진 칸을 그대로 읽는다', () => {
  const x = readTaxXml(xmlText(bytes(TAX())))!;
  assert.deepEqual(x.values, { supplier: '가온부품 & 상사', biz_no: '123-45-67891', issue_date: '2026-12-10', supply: 1000000, vat: 100000, total: 1100000, approval_no: '202612100000000000000001', currency: 'KRW' });
  assert.deepEqual(x.lines, [{ name: '나사', qty: 100, unit_price: 10000, amount: 1000000 }]);
  assert.deepEqual(readTaxXml(TAX().replace(/<(\/?)(?=[A-Z])/g, '<$1ns:'))?.values.total, 1100000, '이름표가 붙은 태그');
  assert.equal(readTaxXml('<?xml version="1.0"?><note>안녕</note>'), null);
  assert.equal(readTaxXml('<TaxInvoiceDocument></TaxInvoiceDocument><TaxInvoiceTradeSettlement></TaxInvoiceTradeSettlement>'), null);
});

test('메일에서 제목, 본문, 첨부를 꺼낸다', () => {
  const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
  const file = '가'.repeat(200);
  const eml = `From: =?UTF-8?B?${b64('가온부품')}?= <a@b.example>\r\nSubject: =?UTF-8?B?${b64('12월 ')}?=\r\n =?UTF-8?Q?=EC=B2=AD=EA=B5=AC?=\r\nDate: Thu, 10 Dec 2026 10:00:00 +0900\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="=_a.b+c"\r\n\r\n--=_a.b+c\r\nContent-Type: multipart/alternative; boundary=in\r\n\r\n--in\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n=ED=95=A9=EA=\r\n=B3=84 1,000\r\n--in\r\nContent-Type: text/html\r\n\r\n<p>x</p>\r\n--in--\r\n--=_a.b+c\r\nContent-Type: image/png; name="logo.png"\r\nContent-Disposition: attachment\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64('로'.repeat(900))}\r\n--=_a.b+c\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename*=UTF-8''%EB%AC%B8%EC%84%9C.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(file)}\r\n--=_a.b+c--\r\n`;
  const m = readMail(bytes(eml));
  assert.equal(m.from, '가온부품 <a@b.example>');
  assert.equal(m.subject, '12월 청구');
  assert.equal(m.text, '합계 1,000');
  assert.deepEqual(m.files.map((f) => f.name), ['문서.pdf', 'logo.png'], '문서 형식이 그림보다 먼저다');
  assert.equal(Buffer.from(m.files[0].data).toString('utf8'), file);
  assert.equal(readMail(bytes('From: a\nSubject: b\nContent-Type: text/html\n\n<p>합계 <b>5원</b></p>')).text.replace(/\s+/g, ' ').trim(), '합계 5원');
  assert.deepEqual(readMail(bytes('엉망')).files, []);
});

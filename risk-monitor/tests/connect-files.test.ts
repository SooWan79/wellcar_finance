import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { automap } from '../src/core/connect/automap.ts';
import { openFiles, parseCsv, readFiles } from '../src/core/connect/files.ts';
import { memorySource } from '../src/core/connect/memory.ts';
import { openZip } from '../src/core/connect/zip.ts';
import { writeXlsx } from '../src/core/connect/xlsx-write.ts';
import { parseDate, parseDateTime, parseFlag, parseMonth, parseNumber, shiftDecimal, toText } from '../src/core/connect/parse.ts';
import { compileRow, rateFinder } from '../src/core/connect/transform.ts';
import type { ColumnMapping, SourceRow } from '../src/core/connect/types.ts';
import { TABLE } from '../src/core/dict/tables.ts';
import { TODAY } from './helpers/fixture.ts';

const utf8 = (s: string) => new TextEncoder().encode(s);
/** '거래처코드,거래처명\n1001,한빛정밀' 을 CP949로 적은 바이트 */
const CP949 = Buffer.from('b0c5b7a1c3b3c4dab5e52cb0c5b7a1c3b3b8ed0a313030312cc7d1bafbc1a4b9d00a313030322cf8a80a', 'hex');

test('CSV: 구분자, 따옴표, 줄바꿈, BOM, 위에 있는 제목을 알아본다', async () => {
  const [a] = await readFiles([{ name: '지급.csv', data: utf8('\uFEFF2026년 지급 내역\r\n작성일,2026-12-24\r\n지급번호,받는 사람,금액,메모\r\nP1,"한빛, 정밀","1,234,000","두 줄\n""메모"""\r\n\r\nP2,대성,500-,\r\n') }]);
  assert.equal(a.name, '지급');
  assert.deepEqual(a.columns.map((c) => c.name), ['지급번호', '받는 사람', '금액', '메모']);
  assert.deepEqual(a.rows, [{ 지급번호: 'P1', '받는 사람': '한빛, 정밀', 금액: '1,234,000', 메모: '두 줄\n"메모"' }, { 지급번호: 'P2', '받는 사람': '대성', 금액: '500-', 메모: null }]);
  assert.deepEqual(parseCsv('a;b\n1,5;2\n3,5;4'), [['a', 'b'], ['1,5', '2'], ['3,5', '4']]);
  assert.deepEqual(parseCsv('a\tb\n1\t'), [['a', 'b'], ['1', null]]);
  assert.deepEqual(parseCsv('sep=|\na|b\n1|2'), [['a', 'b'], ['1', '2']]);
  const [dup] = await readFiles([{ name: 'x.csv', data: utf8('코드,금액,금액\nA,1,2') }]);
  assert.deepEqual(dup.rows, [{ 코드: 'A', 금액: '1', '금액 (2)': '2' }]);
});

test('칸을 합쳐 두 줄로 나눈 머리글은 한 줄로 합쳐 읽는다', async () => {
  const read = async (text: string, name = '법인카드') => (await readFiles([{ name: `${name}.csv`, data: utf8(text) }]))[0];
  const card = await read('법인카드 사용 내역\n\n승인번호,카드번호,사용자,,사용일시,가맹점,,,이용금액\n,,사번,성명,,가맹점명,사업자번호,업종,\nT1,C1,E1,김지후,2026-12-01 19:20,한밭식당,110-11-10001,일반음식점,"48,000"\nT2,C1,E1,김지후,2026-12-02 21:10,달빛주점,110-11-10002,유흥주점,"470,000"\n');
  assert.deepEqual(card.columns.map((c) => c.name), ['승인번호', '카드번호', '사번', '성명', '사용일시', '가맹점명', '사업자번호', '업종', '이용금액']);
  assert.deepEqual(card.columns.map((c) => c.label).filter(Boolean), ['사용자 사번', '사용자 성명', '가맹점 가맹점명', '가맹점 사업자번호', '가맹점 업종']);
  assert.deepEqual(card.rows.map((r) => [r.승인번호, r.업종, r.이용금액]), [['T1', '일반음식점', '48,000'], ['T2', '유흥주점', '470,000']]);
  const [m] = await automap(memorySource({ version: '시험', tables: async () => [card] }), { entity: { currency: 'KRW', country: 'KR' } });
  assert.deepEqual([m.target, m.columns.merchant_category?.from, m.columns.merchant_name?.from, m.columns.emp_id?.from], ['card_transactions', ['업종'], ['가맹점명'], ['사번']]);

  // 합친 칸이 많아 아랫줄이 더 차 있어도 윗줄까지 읽는다. 같은 이름은 윗줄 이름으로 가려낸다
  const pay = await read('지급번호,보내는 계좌,,받는 계좌,,금액\n,은행,계좌번호,은행,계좌번호,\nP1,한빛은행,110-1,가람은행,220-2,"1,000"\n');
  assert.deepEqual(pay.columns.map((c) => c.label ?? c.name), ['지급번호', '보내는 계좌 은행', '보내는 계좌 계좌번호', '받는 계좌 은행', '받는 계좌 계좌번호', '금액']);
  assert.equal(pay.rows.length, 1);

  // 묶음마다 이름이 있고 아랫줄에 같은 이름이 되풀이되거나, 한 칸짜리 이름을 아랫줄에만 적은 것도 두 줄 머리글이다
  const want = [['발주번호', '발주일', '공급처 코드', '공급처 명칭', '품목 코드', '품목 명칭'], 'PO1', 'V001', 'M100'];
  for (const text of ['발주 정보,,공급처,,품목,,금액,\n발주번호,발주일,코드,명칭,코드,명칭,공급가액,부가세\nPO1,2026-12-01,V001,한빛정밀,M100,볼트,1000,100\n', ',,공급처,,품목,,\n발주번호,발주일,코드,명칭,코드,명칭,금액\nPO1,2026-12-01,V001,한빛정밀,M100,볼트,1000\n', '2026년 발주 내역\n\n,,공급처,,품목,,\n발주번호,발주일,코드,명칭,코드,명칭,금액\nPO1,2026-12-01,V001,한빛정밀,M100,볼트,1000\n']) {
    const t = await read(text, '발주');
    const [r] = t.rows;
    assert.deepEqual([t.columns.slice(0, 6).map((c) => (/^발주 정보/.test(c.label ?? '') ? c.name : c.label ?? c.name)), r.발주번호, r.코드, r['코드 (2)']], want);
    const [po] = await automap(memorySource({ version: '시험', tables: async () => [t] }), { entity: { currency: 'KRW', country: 'KR' } });
    assert.deepEqual([po.target, po.columns.vendor_id?.from, po.columns.item_code?.from], ['purchase_orders', ['코드'], ['코드 (2)']]);
  }

  // 머리글이 한 줄이면 글자뿐인 첫 자료를 머리글로 보지 않는다
  for (const text of ['부서코드,부서명,본부\n재경,재경팀,\n구매,구매팀,경영본부\n', '이름,직급,부서\n김지후,과장,재경팀\n']) assert.equal((await read(text)).rows.length, text.split('\n').length - 2);
});

test('CP949로 저장한 CSV를 읽는다', async () => {
  const [t] = await readFiles([{ name: '거래처.csv', data: new Uint8Array(CP949) }]);
  assert.deepEqual(t.columns.map((c) => c.name), ['거래처코드', '거래처명']);
  assert.equal(t.rows[0].거래처명, '한빛정밀');
  await assert.rejects(readFiles([{ name: 'a.csv', data: new Uint8Array([1, 0, 2, 0, 3]) }]), /a\.csv: 글자 파일이 아닙니다/);
});

test('엑셀 쓰기: 다시 읽으면 같은 값이고 수식은 글자로 남는다', async () => {
  const data = writeXlsx([
    { name: '지급/내역', columns: [{ header: '번호' }, { header: '날짜', width: 14 }, { header: '일시' }, { header: '금액' }, { header: '메모' }], rows: [['P1', '2026-12-24', '2026-12-24 23:41:05', 1234.5, '=1+1'], ['0012', null, null, -3, ' <b>&"한글"\u0001 '], ['@x', '1950-01-31', '2026-01-01 00:00:00', 0, '+82-2']] },
    { name: '지급/내역', columns: [{ header: '이름' }], rows: [['둘째 시트']] },
  ]);
  const [a, b] = await readFiles([{ name: 'out.xlsx', data }]);
  assert.equal(a.name, 'out/지급 내역');
  assert.equal(b.name, 'out/지급 내역 (2)');
  assert.deepEqual(a.rows.map((r) => Object.values(r)), [['P1', '2026-12-24', '2026-12-24 23:41:05', 1234.5, '=1+1'], ['0012', null, null, -3, '<b>&"한글"'], ['@x', '1950-01-31', '2026-01-01', 0, '+82-2']]);
});

test('엑셀 쓰기: 가로 용지에 맞춰 인쇄되고 머리글이 쪽마다 나온다', () => {
  const long = '여러 줄로 나눠 적어야 할 만큼 긴 설명입니다. 옆 칸에 가려지지 않게 칸 안에서 줄을 바꿉니다.';
  const text = new TextDecoder().decode(writeXlsx([
    { name: "통제'기술서", columns: [{ header: '이름', width: 20 }, { header: '금액' }, { header: '비중', format: 'pct' }, { header: '점수' }], rows: [['짧은 글', 1_500_000, 12.3, 4], [long, 900, 7, 5]], print: { wide: 2, repeat: 2 } },
    { name: '안내', columns: [{ header: '설명' }], rows: [['한 줄']] },
  ]));
  assert.match(text, /<pageSetup paperSize="9" fitToWidth="2" fitToHeight="0" orientation="landscape"\/>/);
  assert.match(text, /<pageSetup paperSize="9" fitToWidth="1" /);
  assert.match(text, /localSheetId="0">'통제''기술서'!\$A:\$B,'통제''기술서'!\$1:\$1</);
  assert.match(text, /localSheetId="1">'안내'!\$1:\$1</);
  assert.match(text, /<autoFilter ref="A1:D3"\/>/);
  const style = (ref: string): number => Number(new RegExp(`<c r="${ref}" s="(\\d+)"`).exec(text)?.[1]);
  const looks = [.../<cellXfs[^>]*>(.*)<\/cellXfs>/.exec(text)![1].matchAll(/<xf .*?<\/xf>/g)].map((m) => m[0]);
  assert.match(looks[style('A3')], /wrapText="1"/); assert.doesNotMatch(looks[style('A2')], /wrapText/);
  assert.match(looks[style('B3')], /numFmtId="3"/); assert.match(looks[style('C2')], /numFmtId="166"/); assert.match(looks[style('D2')], /numFmtId="0"/);
});

test('엑셀 쓰기: LibreOffice가 열고, 수식으로 계산하지 않는다', { skip: !existsSync('/usr/bin/soffice') }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'rm-xlsx-'));
  try {
    writeFileSync(join(dir, 'a.xlsx'), writeXlsx([{ name: '리스크 Pool', columns: [{ header: '이름' }, { header: '날짜' }, { header: '금액' }], rows: [['=1+1', '2026-12-24', 1500000], ['-2+3', '2026-01-02 03:04:05', -1.5], ['누리벨 & 전자', null, null]] }]));
    execFileSync('/usr/bin/soffice', [`-env:UserInstallation=file://${dir}/profile`, '--headless', '--convert-to', 'csv:Text - txt - csv (StarCalc):44,34,76,1', '--outdir', dir, join(dir, 'a.xlsx')], { timeout: 18_000, stdio: 'pipe' });
    // 글자 칸만 따옴표로 감싸 나온다. 날짜와 금액에 따옴표가 없으면 진짜 날짜와 숫자다
    assert.equal(readFileSync(join(dir, 'a.csv'), 'utf8').replace(/^\uFEFF/, '').trim(), '"이름","날짜","금액"\n"=1+1",2026-12-24,1500000\n"-2+3",2026-01-02 03:04:05,-1.5\n"누리벨 & 전자",,');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/** 압축을 쓰는 작은 ZIP을 만든다 */
function zip(files: Record<string, string | Buffer>): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text);
    const body = deflateRawSync(raw);
    const n = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, body); central.push(c, n); at += 30 + n.length + body.length;
  }
  const dir = Buffer.concat(central);
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, dir, e]));
}
const book = (sheet: string, extra: Record<string, string> = {}) => zip({
  'xl/workbook.xml': '<x:workbook xmlns:x="m" xmlns:r="r"><x:sheets><x:sheet name="계산" sheetId="1" state="hidden" r:id="rId9"/><x:sheet name="지급 &amp; 송금" sheetId="2" r:id="rId1"/></x:sheets></x:workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="t" Target="/xl/worksheets/s.xml"/></Relationships>',
  'xl/worksheets/s.xml': sheet, ...extra,
});

test('엑셀 읽기: 공유 문자열, 날짜 서식, 이름공간, 건너뛴 칸, 숨긴 시트', async () => {
  const data = book('<x:worksheet><x:sheetData><x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c><x:c r="B1" t="s"><x:v>1</x:v></x:c><x:c r="D1" t="inlineStr"><x:is><x:t>금액</x:t></x:is></x:c></x:row><x:row r="3"><x:c r="A3" t="s"><x:v>2</x:v></x:c><x:c r="B3" s="1"><x:v>46380</x:v></x:c><x:c r="C3"/><x:c r="D3" s="2"><x:v>1.5E6</x:v></x:c></x:row><x:row r="4"><x:c r="A4" t="str"><x:f>A1</x:f><x:v>P2</x:v></x:c><x:c r="B4" s="3"><x:v>46380.5</x:v></x:c><x:c r="D4" t="e"><x:v>#N/A</x:v></x:c></x:row></x:sheetData></x:worksheet>', {
    'xl/sharedStrings.xml': '<sst><si><t>지급번호</t></si><si><r><t>지급</t></r><r><t xml:space="preserve"> 일자</t></r><rPh sb="0" eb="1"><t>읽기</t></rPh></si><si><t>P1</t></si></sst>',
    'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="170" formatCode="[$-412]yyyy&quot;년&quot; m&quot;월&quot;"/><numFmt numFmtId="171" formatCode="[Red]#,##0"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="171"/><xf numFmtId="170"><alignment/></xf></cellXfs></styleSheet>',
  });
  const tables = await readFiles([{ name: 'pay.xlsx', data }]);
  assert.deepEqual(tables.map((t) => t.name), ['pay/지급 & 송금']);
  assert.deepEqual(tables[0].rows, [{ 지급번호: 'P1', '지급 일자': '2026-12-24', 금액: 1500000 }, { 지급번호: 'P2', '지급 일자': '2026-12-24 12:00:00', 금액: null }]);
});

test('부풀어 오르는 압축 파일, 깨진 파일, 옛 엑셀을 막는다', async () => {
  const bomb = zip({ 'a.xml': Buffer.alloc(5_000_000, 65) });
  assert.ok(bomb.length < 10_000);
  await assert.rejects(openZip(bomb, 1_000_000).text('a.xml'), /크기가 너무 큰/);
  assert.throws(() => openZip(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]), 100), /암호가 걸려/);
  assert.throws(() => openZip(utf8('그냥 글자'), 100), /엑셀\(xlsx\) 파일이 아닙니다/);
  const cut = book('<a/>');
  await assert.rejects(readFiles([{ name: 'x.xlsx', data: cut.slice(0, cut.length - 60) }]), /x\.xlsx/);
});

test('파일 원천은 조건과 묶음을 지킨다', async () => {
  const s = openFiles([{ name: 'a.csv', data: utf8(`번호,일자\n${Array.from({ length: 25 }, (_, i) => `A${i},2026-12-${String(i + 1).padStart(2, '0')}`).join('\n')}`) }]);
  assert.equal(await s.count('a', [{ column: '일자', op: '>', value: '2026-12-20' }]), 5);
  const sizes: number[] = [];
  for await (const r of s.read('a', { batch: 10 })) sizes.push(r.length);
  assert.deepEqual(sizes, [10, 10, 5]);
  // 날짜는 적힌 모양이 달라도 앞뒤로 견준다
  const slash = openFiles([{ name: 'c.csv', data: utf8('번호,일자\n1,2026/12/2\n2,2026/12/10\n3,2026. 12. 9.\n') }]);
  assert.equal(await slash.count('c', [{ column: '일자', op: '>=', value: '2026-12-09' }]), 2);
  await assert.rejects(s.columns('b'), /'b' 표가 없습니다/);
  await assert.rejects(async () => { for await (const _ of s.read('a', { columns: ['없음'], batch: 1 })); }, /'없음' 열이 없습니다/);
});

test('숫자를 읽는다', () => {
  const cases: [unknown, number | null | undefined][] = [['1,234.5', 1234.5], ['1.234,56', 1234.56], ['1234,5', 1234.5], ['1,234', 1234], ['1.500', 1.5], ['1.234.567', 1234567], ['0,125', 0.125], ['500.00-', -500], ['(1,200)', -1200], ['₩3,000', 3000], ['3,000원', 3000], ['USD 12.5', 12.5], ['12.5%', 12.5], ['', null], ['-', null], ['가나', undefined], ['12-34', undefined], [12n, 12], [true, 1], ['1.2E+05', 120000], ['-0', 0], ['△30,000', -30000]];
  for (const [v, want] of cases) assert.equal(parseNumber(v as never), want, String(v));
  assert.equal(shiftDecimal('12345.67', 2), '1234567');
  assert.equal(shiftDecimal('5', -2), '0.05');
  assert.equal(shiftDecimal('-1.5', 2), '-150');
  assert.equal(Number(shiftDecimal('0.29', 2)), 29);
});

test('날짜와 일시를 읽는다', () => {
  const cases: [unknown, string | null | undefined][] = [
    ['20261224', '2026-12-24'], ['00000000', null], ['0000-00-00', null], ['0000-00-00 00:00:00', null], ['99991231', null], ['2026.1.2', '2026-01-02'], ['2026/12/24 03:04', '2026-12-24'], ['2026년 12월 24일', '2026-12-24'], ['24.12.2026', '2026-12-24'], ['24/12/2026', '2026-12-24'], ['03/04/2026', '2026-04-03'],
    ['24-DEC-26', '2026-12-24'], ['26-12-24', '2026-12-24'], [46380, '2026-12-24'], ['46380', '2026-12-24'], ['2026-02-30', undefined], ['가나다', undefined], ['', null], ['2026. 12. 24.', '2026-12-24'],
  ];
  for (const [v, want] of cases) assert.equal(parseDate(v as never), want, String(v));
  assert.equal(parseDate('03/04/2026', { monthFirst: true }), '2026-03-04');
  assert.equal(parseDateTime('2026-12-24 오후 3:05:00'), '2026-12-24 15:05:00');
  assert.equal(parseDateTime('2026-12-24 12:00 AM'), '2026-12-24 00:00:00');
  assert.equal(parseDateTime('20261224234105'), '2026-12-24 23:41:05');
  assert.equal(parseDateTime('2026-12-24T03:00:00Z', { timezone: 'Asia/Seoul' }), '2026-12-24 12:00:00');
  assert.equal(parseDateTime('2026-07-01 00:30:00+09', { timezone: 'America/Los_Angeles' }), '2026-06-30 08:30:00');
  assert.equal(parseMonth('202612'), '2026-12');
  assert.equal(parseMonth('2026년 1월'), '2026-01');
  assert.equal(parseMonth('2026-13'), undefined);
  assert.equal(parseFlag('X'), 1);
  assert.equal(parseFlag(''), 0);
  assert.equal(parseFlag(null), null);
  assert.equal(toText(new Uint8Array([0xea, 0xb0, 0x80])), '가');
  assert.equal(toText(new Uint8Array([0xff, 0x01])), 'FF01');
});

test('변환: SAP 금액, 환율, 변환표, 이어 붙이기, 법인 강제', () => {
  const issues: string[] = [];
  const env = { entity: { entity_code: 'VN11', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', country: 'VN' }, rate: rateFinder([{ month: '2026-10', currency: 'USD', rate_krw: 1300 }, { month: '2026-12', currency: 'USD', rate_krw: 1400 }]), issue: (t: string) => { issues.push(t); } };
  const t = TABLE.payments;
  const run = (columns: Record<string, ColumnMapping>, row: SourceRow) => Object.fromEntries(compileRow(t, columns, env)((n) => row[n]).map((v, i) => [t.columns[i].name, v]));
  const sap = run({ entity_code: { from: ['BUKRS'] }, payment_id: { from: ['BELNR', 'GJAHR'], transform: 'concat' }, vendor_id: { from: ['LIFNR'], transform: 'strip_zero' }, paid_at: { from: ['D', 'T'], transform: 'datetime' }, amount: { from: ['W', 'C'], transform: 'sap_amount' }, currency: { from: ['C'] }, amount_krw: { transform: 'fx_krw' }, method: { from: ['M'], transform: 'code', codes: { T: '계좌이체', '*': '현금' } } },
    { BUKRS: '9999', BELNR: '1500000001', GJAHR: '2026', LIFNR: '0000100234', D: '20261224', T: '234105', W: '1234.50-', C: 'USD', M: 'Q' });
  assert.deepEqual([sap.entity_code, sap.payment_id, sap.vendor_id, sap.paid_at, sap.amount, sap.amount_krw, sap.method], ['VN11', '15000000012026', '100234', '2026-12-24 23:41:05', -1234.5, -1728300, '현금']);
  const vnd = run({ amount: { from: ['W', 'C'], transform: 'sap_amount' }, currency: { from: ['C'] }, amount_krw: { transform: 'fx_krw' }, paid_at: { from: ['D'] } }, { W: '50000.00', C: 'VND', D: '2026-12-01' });
  assert.equal(vnd.amount, 5_000_000);
  assert.equal(vnd.amount_krw, null);
  assert.match(issues.at(-1)!, /VND 환율이 없어 지급금액\(원\)을 비워/);
  const nov = run({ amount_krw: { from: ['A', 'C', 'D'], transform: 'fx_krw' }, method: { from: ['M'], transform: 'code', codes: { T: '계좌이체' } }, paid_at: { value: `${TODAY} 01:00:00` } }, { A: 10, C: 'usd', D: '2026-11-30', M: 'Z' });
  assert.deepEqual([nov.amount_krw, nov.method, nov.paid_at], [13000, 'Z', '2026-12-24 01:00:00']);
  assert.match(issues.at(-1)!, /변환표에 없는 값/);
});

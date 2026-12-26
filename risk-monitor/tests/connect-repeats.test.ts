// 번호가 같은 행이 또 있을 때: 줄의 차례를 적은 열, 품목마다 나눈 줄, 되풀이한 합계, 기간이 겹친 파일, 카드 취소, 처음부터 다시 매긴 번호
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.ts';
import { feed } from './helpers/files.ts';
import type { FeedOptions } from './helpers/files.ts';
import type { TableMapping } from '../src/core/connect/types.ts';
import type { Watermark } from '../src/core/connect/sync.ts';

const WHO = ['한빛정밀', '대성부품', '가람상사', '누리포장', '다온철강'];
const csv = (head: string, rows: (string | number)[][]): string => `${head}\n${rows.map((r) => r.join(',')).join('\n')}`;
const day = (month: number, i: number): string => `2026-${String(month).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`;
const sum = (table: string): string => `SELECT count(*) AS n, sum(amount_krw) AS s FROM ${table}`;
/** 저절로 맞춘 것에서 몇 열만 사람이 바꾼 매핑 */
const change = (list: TableMapping[], target: string, by: Partial<TableMapping>, columns: TableMapping['columns'] = {}): TableMapping[] => list.map((m) => (m.target === target ? { ...m, ...by, columns: { ...m.columns, ...columns } } : m));

test('엑셀의 No 칸은 거래의 번호로 쓰지 않아 달마다 1번부터여도 한 건도 사라지지 않는다', async () => {
  const kinds: [string, string, (i: number, m: number) => (string | number)[]][] = [
    ['지급대장', '지급일자,거래처명,지급금액,입금계좌', (i, m) => [day(m, i), WHO[i % 5], 1000 * (i + m), `110-${i % 5}`]],
    ['은행거래내역', '거래일시,적요,출금액,입금액', (i, m) => [`${day(m, i)} 10:00:00`, WHO[i % 5], 1000 * (i + m), 0]],
    ['매입내역', '작성일자,거래처코드,거래처명,합계금액', (i, m) => [day(m, i), `V${i % 5}`, WHO[i % 5], 1100 * (i + m)]],
    ['매출내역', '매출일자,고객코드,고객명,합계금액', (i, m) => [day(m, i), `C${i % 5}`, WHO[i % 5], 1100 * (i + m)]],
    ['입고내역', '입고일자,거래처코드,품목코드,입고수량', (i, m) => [day(m, i), `V${i % 5}`, `M${i % 7}`, i + m]],
    ['법인카드 이용내역', '이용일자,카드번호,가맹점명,이용금액', (i, m) => [day(m, i), `5310-${i % 3}`, `${WHO[i % 5]} 식당`, 1000 * (i + m)]],
  ];
  const [n, months] = [12, [9, 10, 11]];
  for (const no of ['No', 'No.', '#', '순번', '번호', '일련번호']) for (const [name, head, row] of kinds) {
    const r = await feed(fixture(), Object.fromEntries(months.map((m) => [`${name}_${m}월`, csv(`${no},${head}`, Array.from({ length: n }, (_, i) => [i + 1, ...row(i, m)]))])));
    const key = r.mappings[0]?.target;
    assert.ok(key, `${name} ${no}: 맞춘 표가 없음`);
    assert.deepEqual([r.out.status === '실패', r.all(`SELECT count(*) AS n FROM ${key}`)], [false, [{ n: n * months.length }]], `${name} ${no}`);
    assert.equal(r.said('열쇠 중복')[0][0], '통과', `${name} ${no}`);
  }
  // 이름은 번호 같아도 달마다 처음부터 다시 매긴 것이면 내용으로 번호를 짓는다
  const again = await feed(fixture(), Object.fromEntries(months.map((m) => [`지급대장_${m}월`, csv('지급번호,지급일자,거래처명,지급금액,입금계좌', Array.from({ length: n }, (_, i) => [`P-${i + 1}`, day(m, i), WHO[i % 5], 1000 * (i + m), `110-${i % 5}`]))])));
  assert.deepEqual([again.of('payments')!.columns.payment_id.transform, again.all(sum('payments'))[0].n, again.out.status], ['made', 36, '완료']);
  // 사람이 그 번호를 골라 두면 덮어쓰지 않고 멈춘다
  const f = fixture();
  const chosen = change(again.mappings, 'payments', {}, { payment_id: { from: ['지급번호'], transform: 'trim' } });
  const files = Object.fromEntries(months.map((m) => [`지급대장_${m}월`, csv('지급번호,지급일자,거래처명,지급금액,입금계좌', Array.from({ length: n }, (_, i) => [`P-${i + 1}`, day(m, i), WHO[i % 5], 1000 * (i + m), `110-${i % 5}`]))]));
  const no = await feed(f, files, { mappings: chosen });
  assert.deepEqual([no.out.status, no.all(sum('payments'))[0].n], ['실패', 0]);
  assert.match(no.out.error!, /파일마다 번호를 따로 매긴 것 같아 덮어쓰지 않고 멈췄습니다\. 열 맞추기에서 지급번호를 '내용으로 번호 지어 붙이기'로 바꿔 주세요/);
});

test('한 건을 품목마다 한 줄로 적은 발주는 더해서 한 건으로 넣는다', async () => {
  const head = '발주번호,순번,발주일자,거래처코드,품목코드,수량,단가,발주금액,납기일';
  const rows = [
    ['PO1', 1, '2026-12-01', 'V1', 'M1', 10, 100, 1000, '2026-12-20'], ['PO1', 2, '2026-12-01', 'V1', 'M2', 5, 400, 2000, '2026-12-20'],
    ['PO2', 1, '2026-12-02', 'V2', 'M3', 1, 700, 700, '2026-12-21'],
    // 납기만 나눈 줄은 품목과 단가가 같으니 그대로 둔다
    ['PO3', 1, '2026-12-03', 'V1', 'M1', 10, 100, 1000, '2026-12-20'], ['PO3', 2, '2026-12-03', 'V1', 'M1', 10, 100, 1000, '2026-12-27'],
  ];
  const r = await feed(fixture(), { 발주대장: csv(head, rows) });
  assert.deepEqual(r.all('SELECT po_no AS no, item_code AS item, qty, unit_price AS price, amount_krw AS n FROM purchase_orders ORDER BY 1'), [
    { no: 'PO1', item: null, qty: 15, price: null, n: 3000 }, { no: 'PO2', item: 'M3', qty: 1, price: 700, n: 700 }, { no: 'PO3', item: 'M1', qty: 20, price: 100, n: 2000 }]);
  assert.deepEqual([r.said('번호가 같은 줄').length, r.said('금액 합계')[0][0], r.out.status], [1, '통과', '완료']);
  assert.match(r.said('번호가 같은 줄')[0][1], /^발주번호가 같은 줄이 4줄 있습니다\(예: PO1\)\. .*더해 2건으로 넣었습니다\. 품목이나 단가가 여러 가지인 1건은/);
  // 기간이 겹친 파일을 함께 올려도 두 번 더하지 않는다
  const two = await feed(fixture(), { 발주대장_11월: csv(head, rows.slice(0, 3)), 발주대장_12월: csv(head, rows) });
  assert.deepEqual(two.all(sum('purchase_orders')), [{ n: 3, s: 5700 }]);
});

test('송장 한 건이 발주 여러 건의 것이면 발주마다 나누고, 합계를 줄마다 되풀이한 목록은 한 번만 센다', async () => {
  const lines = await feed(fixture(), { 매입송장: csv('송장전표번호,작성일자,거래처코드,발주번호,품목코드,수량,단가,금액', [
    ['AP1', '2026-12-01', 'V1', 'PO1', 'M1', 1, 100, 100], ['AP1', '2026-12-01', 'V1', 'PO1', 'M2', 1, 200, 200], ['AP1', '2026-12-01', 'V1', 'PO2', 'M1', 4, 100, 400],
    ['AP2', '2026-12-02', 'V2', 'PO3', 'M1', 1, 800, 800], ['AP2', '2026-12-02', 'V2', 'PO3', 'M4', 1, 1600, 1600]]) });
  assert.deepEqual(lines.all('SELECT invoice_id AS id, po_no AS po, amount_krw AS n FROM ap_invoices ORDER BY 1'), [{ id: 'AP1', po: 'PO1', n: 300 }, { id: 'AP1-2', po: 'PO2', n: 400 }, { id: 'AP2', po: 'PO3', n: 2400 }]);
  assert.match(lines.said('번호가 같은 줄')[0][1], /그 가운데 1건은 발주번호가 줄마다 달라 번호 뒤에 -2를 붙여 나눴습니다/);

  // 홈택스 품목별 목록: 합계금액은 송장의 것이고 줄마다 다른 것은 품목뿐이다
  const tax = await feed(fixture(), { 매입전자세금계산서목록: csv('작성일자,승인번호,공급자사업자등록번호,상호,합계금액,공급가액,세액,품목명,품목공급가액', [
    ['2026-12-01', '20261201-1', '101-81-00001', '한빛정밀', 1100, 1000, 100, '볼트', 300], ['2026-12-01', '20261201-1', '101-81-00001', '한빛정밀', 1100, 1000, 100, '너트', 700],
    ['2026-12-02', '20261202-1', '102-81-00002', '대성부품', 2200, 2000, 200, '판재', 1500], ['2026-12-02', '20261202-1', '102-81-00002', '대성부품', 2200, 2000, 200, '절단', 500]]) });
  assert.deepEqual([tax.cols('ap_invoices').invoice_id, tax.all('SELECT count(*) AS n, sum(amount_krw) AS s, sum(supply_amount) AS b FROM ap_invoices')], ['승인번호', [{ n: 2, s: 3300, b: 3000 }]]);
  assert.match(tax.said('번호가 같은 줄')[0][1], /줄마다 한 건의 합계가 되풀이되어 있어 한 번씩만 세고 2건으로/);

  // 지급 한 건으로 송장 여러 장을 갚은 것은 송장마다 나눈다
  const pay = await feed(fixture(), { 지급내역: csv('지급번호,지급일자,거래처코드,송장전표번호,지급금액', [['P1', '2026-12-10', 'V1', 'AP1', 300], ['P1', '2026-12-10', 'V1', 'AP2', 300], ['P2', '2026-12-11', 'V2', 'AP3', 500]]) });
  assert.deepEqual(pay.all('SELECT payment_id AS id, invoice_id AS ap, amount_krw AS n FROM payments ORDER BY 1'), [{ id: 'P1', ap: 'AP1', n: 300 }, { id: 'P1-2', ap: 'AP2', n: 300 }, { id: 'P2', ap: 'AP3', n: 500 }]);
});

test('차변과 대변을 한 줄에 적은 분개장은 전표의 줄을 모두 남기고, 날마다 매긴 번호에는 날짜를 붙인다', async () => {
  const head = '전표일자,전표번호,차변계정,대변계정,금액,적요';
  const oct = [['2026-10-05', 1, '5100', '2100', 100, '자재'], ['2026-10-05', 1, '1350', '2100', 10, '부가세'], ['2026-10-05', 2, '8110', '1030', 50, '회식'], ['2026-10-06', 1, '8220', '1030', 70, '교통'], ['2026-10-06', 2, '8220', '1030', 80, '교통'], ['2026-10-07', 1, '8220', '1030', 90, '교통']];
  const r = await feed(fixture(), { 분개장: csv(head, oct) });
  assert.deepEqual([r.all(sum('journal_entries')), r.out.status], [[{ n: 6, s: 400 }], '완료']);
  assert.deepEqual(r.all<{ no: string }>('SELECT je_no AS no FROM journal_entries ORDER BY 1').map((x) => x.no), ['20261005-1[1]', '20261005-1[2]', '20261005-2', '20261006-1', '20261006-2', '20261007-1']);
  assert.match(r.said('날마다 매긴 번호')[0][1], /번호 앞에 날짜를 붙였습니다/);
  const nov = [['2026-11-05', 1, '5100', '2100', 1000, '자재'], ['2026-11-05', 1, '5100', '2100', 1000, '자재']];
  const two = await feed(fixture(), { 분개장_10월: csv(head, oct), 분개장_11월: csv(head, [...oct.slice(3), ...nov]) });
  assert.deepEqual(two.all(sum('journal_entries')), [{ n: 8, s: 2400 }]);
});

test('카드 취소는 앞의 승인과 짝짓고, 일부만 취소한 것과 다른 카드의 같은 번호는 따로 남긴다', async () => {
  const head = '승인번호,카드번호,이용일시,가맹점명,이용금액';
  const use = [['10000001', 'C1', '2026-11-03 12:00:00', '한밭식당', 10000], ['10000002', 'C1', '2026-11-04 12:00:00', '달빛호텔', 200000], ['10000003', 'C2', '2026-11-05 12:00:00', '나루마트', 30000], ['10000004', 'C2', '2026-11-06 12:00:00', '새벽주유소', 40000]];
  const net = "SELECT sum(CASE WHEN amount_krw < 0 OR approval_status IS NOT '취소' THEN amount_krw ELSE 0 END) AS s, count(*) AS n, sum(approval_status = '취소') AS x FROM card_transactions";
  // 음수로 적은 취소와 일부 취소, 카드가 다른 같은 번호
  const a = await feed(fixture(), { 카드이용내역_11월: csv(head, use), 카드이용내역_12월: csv(head, [['10000001', 'C1', '2026-12-01 09:00:00', '한밭식당', -10000], ['10000002', 'C1', '2026-12-02 09:00:00', '달빛호텔', -50000], ['10000003', 'C1', '2026-12-03 09:00:00', '가온서점', 5000]]) });
  assert.deepEqual(a.all(net), [{ s: 200000 - 50000 + 30000 + 40000 + 5000, n: 6, x: 1 }]);
  assert.deepEqual(a.all("SELECT txn_id AS id, amount_krw AS n FROM card_transactions WHERE txn_id LIKE '%-%' ORDER BY 1"), [{ id: '10000002-취소', n: -50000 }, { id: '10000003-2', n: 5000 }]);
  assert.match(a.said('카드 취소')[0][1], /취소 1건\(1만 원\)을 앞의 승인과 짝지어 '취소'로 바꿨습니다\. 일부만 취소한 1건은 취소한 금액을 음수로/);
  // 구분 열에 적은 취소. 최신순으로 적은 파일에서는 취소가 먼저 나온다
  const b = await feed(fixture(), { 카드이용내역: csv(`${head},승인구분`, [['10000001', 'C1', '2026-12-01 09:00:00', '한밭식당', 10000, '취소'], ...use.map((x) => [...x, '승인'])]) });
  assert.deepEqual(b.all(net), [{ s: 270000, n: 4, x: 1 }]);
  assert.deepEqual(b.all("SELECT used_at AS t FROM card_transactions WHERE approval_status = '취소'"), [{ t: '2026-11-03 12:00:00' }]);
  assert.equal(b.out.status, '완료');
});

test('새것만 더할 때도 취소를 앞의 승인에 잇고, 번호가 겹치면 덮어쓰지 않는다', async () => {
  const head = '승인번호,카드번호,이용일시,가맹점명,이용금액';
  const f = fixture();
  const first = await feed(f, { 카드이용내역: csv(head, [['10000001', 'C1', '2026-11-03 12:00:00', '한밭식당', 10000], ['10000002', 'C1', '2026-11-20 12:00:00', '달빛호텔', 200000]]) });
  const append = change(first.mappings, 'card_transactions', { mode: 'append', watermarkColumn: '이용일시' });
  const mark = new Map<string, Watermark>([['card_transactions', '2026-11-20 12:00:00']]);
  const next = { 카드이용내역: csv(head, [['10000002', 'C1', '2026-11-20 12:00:00', '달빛호텔', 200000], ['10000001', 'C1', '2026-12-01 09:00:00', '한밭식당', -10000], ['10000003', 'C1', '2026-12-02 09:00:00', '나루마트', 7000]]) };
  // 같은 자료를 다시 받아도 결과가 같다
  for (let i = 0; i < 2; i += 1) {
    const r = await feed(f, next, { mappings: append, watermarks: mark });
    assert.deepEqual(r.all('SELECT txn_id AS id, used_at AS t, amount_krw AS n, approval_status AS st FROM card_transactions ORDER BY 1'), [
      { id: '10000001', t: '2026-11-03 12:00:00', n: 10000, st: '취소' }, { id: '10000002', t: '2026-11-20 12:00:00', n: 200000, st: null }, { id: '10000003', t: '2026-12-02 09:00:00', n: 7000, st: null }], `${i}번째`);
  }

  const pay = (rows: (string | number)[][]) => ({ 지급내역: csv('지급번호,지급일자,거래처코드,지급금액', rows) });
  const g = fixture();
  const old = [['1', '2026-11-03', 'V1', 100], ['2', '2026-11-04', 'V2', 200], ['3', '2026-11-05', 'V3', 300], ['4', '2026-11-06', 'V4', 400]];
  const base = await feed(g, pay(old));
  const more = (o: FeedOptions = {}): FeedOptions => ({ mappings: change(base.mappings, 'payments', { mode: 'append', watermarkColumn: '지급일자' }), watermarks: new Map([['payments', '2026-11-06']]), ...o });
  // 12월에 번호를 1번부터 다시 매겼다
  const bad = await feed(g, pay([['1', '2026-12-03', 'V5', 500], ['2', '2026-12-04', 'V6', 600], ['3', '2026-12-05', 'V7', 700]]), more());
  assert.deepEqual([bad.out.status, bad.all(sum('payments'))], ['실패', [{ n: 4, s: 1000 }]]);
  assert.match(bad.out.error!, /앞에 받은 자료와 번호가 겹쳐 덮어쓰지 않고 멈췄습니다/);
  // 한 건만 겹치면 -2를 붙이고, 금액만 고친 것은 바꾼다. 다시 받아도 -3이 생기지 않는다
  for (let i = 0; i < 2; i += 1) {
    const r = await feed(g, pay([['4', '2026-11-06', 'V4', 450], ['1', '2026-12-03', 'V5', 500], ['5', '2026-12-04', 'V1', 600]]), more());
    assert.deepEqual(r.all('SELECT payment_id AS id, amount_krw AS n FROM payments ORDER BY 1'), [{ id: '1', n: 100 }, { id: '1-2', n: 500 }, { id: '2', n: 200 }, { id: '3', n: 300 }, { id: '4', n: 450 }, { id: '5', n: 600 }], `${i}번째`);
    if (!i) assert.deepEqual([r.said('바뀐 자료')[0][0], r.said('겹친 번호')[0][0]], ['주의', '주의']);
  }
});

test('파일 사이에서 번호가 같으면 똑같은 것, 고친 것, 다른 거래를 가린다', async () => {
  const head = '지급번호,지급일자,거래처코드,지급금액,지급방법';
  const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => [`P${from + i}`, day(11, from + i), `V${i % 5}`, 100 * (from + i), '이체']);
  const r = await feed(fixture(), {
    지급내역_1: csv(head, rows(1, 20)),
    // P19는 금액을 고쳤고, P20은 다른 거래의 번호와 겹쳤다. P18은 그대로다
    지급내역_2: csv(head, [['P18', day(11, 18), 'V2', 1800, '어음'], ['P19', day(11, 19), 'V3', 1999, '이체'], ['P20', '2026-12-05', 'V1', 77, '이체'], ...rows(21, 20)]),
  });
  assert.deepEqual(r.all("SELECT payment_id AS id, amount_krw AS n, method AS m FROM payments WHERE payment_id IN ('P18', 'P19', 'P20', 'P20-2') ORDER BY 1"), [{ id: 'P18', n: 1800, m: '어음' }, { id: 'P19', n: 1999, m: '계좌이체' }, { id: 'P20', n: 2000, m: '계좌이체' }, { id: 'P20-2', n: 77, m: '계좌이체' }]);
  assert.deepEqual([r.all(sum('payments'))[0].n, r.said('바뀐 자료').length, r.said('겹친 번호').length, r.said('금액 합계')[0][0]], [41, 1, 1, '통과']);
  // 본사와 공장이 번호를 따로 매겨 날짜와 상대까지 우연히 같다. 저절로 맞출 때는 번호를 짓고, 번호를 지을 수 없는 발주는 멈춘다
  const site = (n: number, by: number) => Array.from({ length: n }, (_, i) => [`P${i + 1}`, day(12, i), `V${i % 3}`, by + i, '이체']);
  const both = await feed(fixture(), { 지급내역_본사: csv(head, site(25, 1000)), 지급내역_공장: csv(head, site(18, 5000)) });
  assert.deepEqual([both.of('payments')!.columns.payment_id.transform, both.all(sum('payments'))[0].n], ['made', 43]);
  const po = (by: number) => csv('발주번호,발주일자,거래처코드,품목코드,수량,단가,발주금액', Array.from({ length: 9 }, (_, i) => [`PO${i + 1}`, day(12, i), `V${i % 3}`, 'M1', by, 10 + i, by * (10 + i)]));
  const stop = await feed(fixture(), { 발주대장_본사: po(1), 발주대장_공장: po(7) });
  assert.deepEqual([stop.out.status, stop.said('다시 매긴 번호').length], ['실패', 1]);
  assert.match(stop.out.error!, /파일마다 연결을 따로 만들고 번호 앞에 붙일 글자를 다르게 정해 주세요/);
  // 기준정보는 뒤 파일의 것이 고친 것이다
  const v = await feed(fixture(), { 거래처_1: '거래처코드,거래처명,사업자등록번호\nV1,한빛,101-81-00001\nV2,대성,102-81-00002', 거래처_2: '거래처코드,거래처명,사업자등록번호\nV1,한빛정밀,101-81-00001\nV3,가람,103-81-00003' });
  assert.deepEqual(v.all('SELECT vendor_id AS id, vendor_name AS name FROM vendors ORDER BY 1'), [{ id: 'V1', name: '한빛정밀' }, { id: 'V2', name: '대성' }, { id: 'V3', name: '가람' }]);
});

test('번호가 없는 거래가 두 파일에 다 있으면, 겹쳐 내려받은 것인지 다른 계좌의 것인지 그날의 거래를 견주어 가린다', async () => {
  const head = '거래일시,적요,출금액,입금액';
  const fee = (d: string) => [`${d} 09:00:00`, '이체 수수료', 500, 0];
  const own = (seed: number) => Array.from({ length: 12 }, (_, i) => [`${day(12, i)} 10:0${i % 6}:00`, WHO[(i + seed) % 5], 1000 * (i + 1) + seed, 0]);
  // 두 계좌에서 같은 날 같은 시각에 수수료가 나갔다
  const two = await feed(fixture(), { '입출금내역_한빛은행': csv(head, [fee('2026-12-01'), fee('2026-12-02'), ...own(1)]), '입출금내역_가람은행': csv(head, [fee('2026-12-01'), fee('2026-12-02'), ...own(2)]) });
  assert.equal(two.all(sum('bank_transactions'))[0].n, 28);
  assert.match(two.said('겹친 거래')[0][1], /거래 2건이 다른 파일에도 있지만, 그날의 나머지 거래가 달라 다른 계좌의 거래로 보고 모두/);
  // 같은 계좌를 기간이 겹치게 내려받았다
  const lap = await feed(fixture(), { '입출금내역_1': csv(head, own(1)), '입출금내역_2': csv(head, [...own(1).slice(4), [`2026-12-20 10:00:00`, '한빛정밀', 77, 0]]) });
  assert.deepEqual([lap.all(sum('bank_transactions'))[0].n, lap.out.status, lap.said('겹친 거래')], [13, '완료', []]);
});

test('지어 붙인 번호는 날짜와 이름을 다르게 적어도 같고, 휴가와 출장, 접속 기록에도 짓는다', async () => {
  const ids = (r: Awaited<ReturnType<typeof feed>>) => r.all<{ id: string }>('SELECT payment_id AS id FROM payments ORDER BY 1').map((x) => x.id);
  const a = await feed(fixture(), { 지급대장: '지급일자,예금주,지급금액,입금계좌,수수료\n2026-12-01,(주)한빛정밀,"1,000",110-222-333,0' });
  const b = await feed(fixture(), { 지급대장: '지급일자,예금주,지급금액,입금계좌,수수료\n2026.12.1,㈜ 한빛정밀,1000.0,110222333,' });
  assert.deepEqual(ids(a), ids(b));

  const leave = await feed(fixture(), { 휴가대장: '사번,성명,휴가종류,시작일,종료일\nE1,강하늘,연차,2026-12-01,2026-12-02\nE1,강하늘,병가,2026-12-01,2026-12-01\nE2,노을,경조휴가,2026-12-03,2026-12-05' });
  assert.deepEqual(leave.all('SELECT emp_id AS e, leave_type AS k FROM leaves ORDER BY 1, 2'), [{ e: 'E1', k: '병가' }, { e: 'E1', k: '연차' }, { e: 'E2', k: '경조' }]);
  const trip = await feed(fixture(), { 출장내역: '사번,출장국가,출장도시,출장시작일,출장종료일\nE1,VN,하노이,2026-12-01,2026-12-04\nE2,CN,쑤저우,2026-12-02,2026-12-03' });
  assert.deepEqual(trip.all('SELECT count(*) AS n FROM business_trips'), [{ n: 2 }]);
  // 근태 기록과 교육 이력은 임직원 명부도 휴가도 아니다
  const no = await feed(fixture(), { 근태현황: csv('근무일자,사번,성명,출근시각,퇴근시각', Array.from({ length: 20 }, (_, i) => [day(12, i), `E${i % 3}`, WHO[i % 3], '09:00', '18:00'])), 교육이력: '사번,성명,교육과정,시작일,종료일\nE1,강하늘,정보보호,2026-12-01,2026-12-01\nE2,노을,윤리경영,2026-12-02,2026-12-02' });
  assert.deepEqual(no.mappings.map((m) => m.target), []);
});

test('한 달에 한 줄인 표를 나눠 적은 것은 더하고, 다시 받은 것은 한 번만, 고친 것은 뒤의 것으로 넣는다', async () => {
  const PAY = '귀속월,사번,성명,기본급,연장수당,지급총액,지급일';
  const of = (n: number, base: number, extra: number, date: string): (string | number)[][] => Array.from({ length: n }, (_, i) => ['2026-11', `E${i + 1}`, `김${i + 1}`, base + i, extra, base + i + extra, date]);
  const total = 'SELECT count(*) AS n, sum(gross_pay_krw) AS s, sum(base_pay_krw) AS b FROM payroll';
  const [pay, bonus] = [of(6, 3_000_000, 100_000, '2026-11-25'), of(6, 5_000_000, 0, '2026-11-10')];
  const both = [{ n: 6, s: 6 * 8_100_000 + 30, b: 6 * 8_000_000 + 30 }];
  const why = /사번이 같은 12줄은 급여와 상여처럼 같은 달에 나눠 준 것으로 보고 금액을 더해 6건으로 넣었습니다\(예: E1\)/;

  // 주는 날이 떨어져 있으면 이름과 상관없이 따로 준 것이다
  const days = await feed(fixture(), { '급여대장(1차)': csv(PAY, pay), '급여대장(2차)': csv(PAY, bonus) });
  assert.deepEqual([days.out.status, days.all(total)], ['완료', both]);
  assert.match(days.said('나눠 적은 줄')[0][1], why);
  // 계좌와 지급일은 금액이 큰 쪽의 것이다
  assert.deepEqual(days.all('SELECT DISTINCT pay_date AS d FROM payroll'), [{ d: '2026-11-10' }]);

  // 지급일이 없으면 파일 이름의 '상여'를 본다
  const bare = (rows: (string | number)[][]): (string | number)[][] => rows.map((r) => r.slice(0, 6));
  const named = await feed(fixture(), { 급여대장: csv(PAY.replace(',지급일', ''), bare(pay)), 상여대장: csv(PAY.replace(',지급일', ''), bare(bonus)) });
  assert.deepEqual([named.out.status, named.all(total)], ['완료', both]);

  // 한 장에 급여와 상여를 함께 적은 것
  const one = await feed(fixture(), { 급여대장: csv(`급여구분,${PAY}`, [...pay.map((r) => ['급여', ...r]), ...bonus.map((r) => ['상여', ...r])]) });
  assert.deepEqual([one.out.status, one.all(total)], ['완료', both]);

  // 같은 자료를 다시 내려받으면 한 번만, 고쳐서 다시 올리면 뒤의 것
  const twice = await feed(fixture(), { '급여대장 11월': csv(PAY, pay), '급여대장 11월 다시': csv(PAY, pay) });
  assert.deepEqual([twice.out.status, twice.all(total)[0].s], ['완료', 6 * 3_100_000 + 15]);
  const fixed = await feed(fixture(), { '급여대장 11월': csv(PAY, pay), '급여대장 11월 수정': csv(PAY, of(6, 3_200_000, 100_000, '2026-11-25')) });
  assert.deepEqual([fixed.out.status, fixed.all(total)[0].s], ['주의', 6 * 3_300_000 + 15]);
  assert.match(fixed.said('바뀐 자료')[0][1], /6건 있어 뒤 파일의 것으로 바꿨습니다.*파일 이름에 '상여'라고 적거나 지급일을 이어 주세요/);

  // 급여와 상여를 함께 받는데 급여만 고쳐서 다시 올려도 상여는 남는다
  const three = await feed(fixture(), { 급여대장: csv(PAY, pay), 상여대장: csv(PAY, bonus), '급여대장 수정': csv(PAY, of(6, 3_200_000, 100_000, '2026-11-25')) });
  assert.deepEqual(three.all(total), [{ n: 6, s: 6 * 8_300_000 + 30, b: 6 * 8_200_000 + 30 }]);

  // 재고를 로트마다 적은 자료
  const lots = await feed(fixture(), { '월말 재고': csv('기준월,품목코드,창고,로트번호,수량,재고금액', Array.from({ length: 24 }, (_, i) => ['2026-11', `M${i % 6}`, '본사', `L${i}`, 10 + i, 1000 * (i + 1)])) });
  assert.deepEqual([lots.out.status, lots.all('SELECT count(*) AS n, sum(qty) AS q, sum(value_krw) AS s FROM inventory_balances')], ['완료', [{ n: 6, q: 24 * 10 + 276, s: 300_000 }]]);
  assert.match(lots.said('나눠 적은 줄')[0][1], /같은 24줄은 로트나 위치마다 나눠 적은 것으로 보고 금액을 더해 6건으로/);

  // 사번에 부서를 이으면 한 사람의 급여가 아니라 부서의 합이 된다. 더하지 않고 멈춘다
  const dept = await feed(fixture(), { 급여대장: csv(`부서,${PAY}`, pay.map((r) => ['영업팀', ...r])) });
  const wrong = await feed(fixture(), { 급여대장: csv(`부서,${PAY}`, pay.map((r) => ['영업팀', ...r])) }, { mappings: change(dept.mappings, 'payroll', {}, { emp_id: { from: ['부서'], transform: 'trim' } }) });
  assert.deepEqual([wrong.out.status, wrong.said('열쇠 중복')[0][0]], ['실패', '실패']);
});

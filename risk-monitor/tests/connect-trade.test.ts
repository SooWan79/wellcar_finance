// 매입과 매출은 열이 똑같은 파일이 많다. 서로 바꿔 넣거나 한데 섞지 않는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.ts';
import { testApp } from './helpers/app.ts';
import { KR, feed } from './helpers/files.ts';
import type { MapReview } from '../src/core/api/contract.ts';

const day = (i: number): string => `2026-11-${String(1 + (i % 28)).padStart(2, '0')}`;
const lines = (head: string, rows: (string | number)[][]): string => [head, ...rows.map((r) => r.join(','))].join('\n');
const US = '777-88-00123';
/** 국세청에서 내려받은 목록은 매입과 매출의 열이 똑같다. 파는 쪽과 사는 쪽의 번호가 다를 뿐이다 */
const tax = (sell: boolean, n: number): string => lines('작성일자,승인번호,공급자사업자등록번호,상호,공급받는자사업자등록번호,상호,합계금액,공급가액,세액', Array.from({ length: n }, (_, i) => {
  const [them, name] = [`10${i % 6}-81-0000${i % 6}`, `거래처${i % 6}`];
  const both = sell ? [US, '우리회사', them, name] : [them, name, US, '우리회사'];
  return [day(i), `20261130-${sell ? 'S' : 'P'}${1000 + i}`, ...both, 1100 * (i + 1), 1000 * (i + 1), 100 * (i + 1)];
}));
const sum = (t: string, who: string): string => `SELECT count(*) AS n, sum(amount_krw) AS s, count(DISTINCT ${who}) AS k FROM ${t}`;
const total = (n: number): number => 1100 * (n * (n + 1)) / 2;

test('매출 세금계산서 목록은 매출로, 매입 목록은 매입으로 넣는다', async () => {
  const r = await feed(fixture(), { '매출전자세금계산서목록(1~20)': tax(true, 20), '매입전자세금계산서목록(1~30)': tax(false, 30) });
  assert.deepEqual([r.out.status, r.wrong], ['완료', []]);
  assert.deepEqual(r.mappings.map((m) => [m.target, m.source, m.more]), [['ap_invoices', '매입전자세금계산서목록(1~30)', undefined], ['ar_invoices', '매출전자세금계산서목록(1~20)', undefined]]);
  assert.deepEqual([r.all(sum('ap_invoices', 'vendor_id')), r.all(sum('ar_invoices', 'customer_id'))], [[{ n: 30, s: total(30), k: 6 }], [{ n: 20, s: total(20), k: 6 }]]);
});

test('이름에 뜻이 없거나 이름을 잘못 붙인 목록도, 누가 누구에게 준 것인지로 가린다', async () => {
  for (const [name, sell] of [['세금계산서 목록', true], ['세금계산서 목록', false], ['매입 세금계산서', true], ['고객사 제출용', false]] as const) {
    const r = await feed(fixture(), { [name]: tax(sell, 12) });
    assert.deepEqual(r.mappings.map((m) => m.target), [sell ? 'ar_invoices' : 'ap_invoices'], `${name} ${sell}`);
  }
});

test('매입과 매출을 함께 적은 장부와 거래처 명부는 구분 칸으로 나눠 읽는다', async () => {
  const kinds = ['매입', '매출', '매입', '매입(불공)'];
  const book = lines('일자,구분,품목,공급가액,부가세,합계,거래처코드,거래처명', Array.from({ length: 24 }, (_, i) => [day(i), kinds[i % 4], '자재', 1000, 100, 1100 + i, `C${i % 5}`, `거래처${i % 5}`]));
  const r = await feed(fixture(), { 매입매출장: `${book}\n,합계,,24000,2400,26676,,` });
  assert.deepEqual(r.mappings.map((m) => [m.target, m.filter]), [['ap_invoices', [{ column: '구분', values: ['매입', '매입(불공)'] }]], ['ar_invoices', [{ column: '구분', values: ['매출'] }]]]);
  assert.deepEqual([r.all('SELECT count(*) AS n FROM ap_invoices')[0].n, r.all('SELECT count(*) AS n FROM ar_invoices')[0].n, r.out.status], [18, 6, '완료']);
  // 나누는 데 쓴 열을 지급 상태로 읽지 않는다
  assert.equal(r.of('ap_invoices')!.columns.status, undefined);

  const list = await feed(fixture(), { 거래처: lines('거래처코드,거래처명,거래처구분,사업자등록번호', [['C1', '한빛', '매출처', '101-81-00001'], ['C2', '대성', '매입처', '102-81-00002'], ['C3', '가람', '매입매출처', '103-81-00003'], ['C4', '다온', '매입처', '104-81-00004']]) });
  assert.deepEqual([list.all('SELECT vendor_id AS id FROM vendors ORDER BY 1'), list.all('SELECT customer_id AS id FROM customers ORDER BY 1')], [[{ id: 'C2' }, { id: 'C3' }, { id: 'C4' }], [{ id: 'C1' }, { id: 'C3' }]]);
  // 구분이 없는 거래처 목록은 물건을 사 오는 거래처로 본다
  const plain = await feed(fixture(), { 거래처: lines('거래처코드,거래처명,사업자등록번호', [['C1', '한빛', '101-81-00001'], ['C2', '대성', '102-81-00002']]) });
  assert.deepEqual(plain.mappings.map((m) => m.target), ['vendors']);
});

test('비용의 종류를 적은 구분은 나누지 않는다', async () => {
  const kinds = ['외주', '자재', '판매관리비', '판매촉진'];
  const r = await feed(fixture(), { 매입장: lines('전표번호,일자,비용구분,거래처코드,합계', Array.from({ length: 12 }, (_, i) => [`A${i}`, day(i), kinds[i % 4], `V${i % 3}`, 1000 + i])) });
  assert.deepEqual([r.mappings.map((m) => [m.target, m.filter]), r.all('SELECT count(*) AS n FROM ap_invoices')[0].n], [[['ap_invoices', undefined]], 12]);
});

test('지급예정과 미지급은 지급에, 반품은 매출에 넣지 않고, 입금과 출금만 따로 적은 두 파일은 이어 읽지 않는다', async () => {
  const pay = (from: number): string => lines('지급번호,지급일자,거래처코드,지급금액', Array.from({ length: 8 }, (_, i) => [`P${from + i}`, day(i), `V${i % 3}`, 1000 + i]));
  const r = await feed(fixture(), { 지급내역_11월: pay(1), 지급내역_10월: pay(20), 지급예정내역_12월: pay(40), 미지급내역_11월: pay(60) });
  assert.deepEqual(r.mappings.map((m) => [m.target, m.source, m.more]), [['payments', '지급내역_10월', ['지급내역_11월']]]);
  assert.equal(r.all('SELECT count(*) AS n FROM payments')[0].n, 16);

  const sale = (from: number): string => lines('매출번호,매출일자,고객코드,매출금액', Array.from({ length: 6 }, (_, i) => [`S${from + i}`, day(i), `C${i % 3}`, 1000 + i]));
  const back = await feed(fixture(), { 매출내역: sale(1), 매출반품내역: sale(50) });
  assert.deepEqual([back.of('ar_invoices')!.source, back.of('ar_invoices')!.more, back.all('SELECT count(*) AS n FROM ar_invoices')[0].n], ['매출내역', undefined, 6]);

  const bank = (from: number): string => lines('거래번호,거래일시,계좌번호,거래금액,상대예금주,상대계좌', Array.from({ length: 6 }, (_, i) => [`T${from + i}`, `${day(i)} 10:00:00`, '110-222-333444', 1000 + i, `거래처${i}`, `220-333-44455${i}`]));
  const two = await feed(fixture(), { 입금내역: bank(1), 출금내역: bank(50) });
  assert.equal(two.mappings.filter((m) => m.more?.length).length, 0);
});

test('뜻이 반대인 파일은 함께 받으라고 하지 않는다', async () => {
  const a = testApp();
  const up = async (files: Record<string, string>) => (await a.call('admin', 'POST', '/api/connectors/upload', { entity_code: KR.entity_code, name: '세금계산서', files: Object.entries(files).map(([name, text]) => ({ name: `${name}.csv`, data: Buffer.from(text).toString('base64') })) })).json;
  const { id } = await up({ 매입목록_10월: tax(false, 12) });
  const maps = (await a.call('admin', 'POST', `/api/connectors/${id}/automap`, {})).json;
  await a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings: maps });
  const later = await up({ 매입목록_11월: tax(false, 10), 매출목록_11월: tax(true, 10) });
  assert.deepEqual(later.fresh.map((f: { table: string; same: { target: string }[] }) => [f.table, f.same.map((s) => s.target)]), [['매입목록_11월', ['ap_invoices']], ['매출목록_11월', []]]);
  const seen: MapReview = (await a.call('admin', 'POST', `/api/connectors/${id}/review`, { mappings: maps })).json;
  assert.equal(seen.unused.find((u) => u.name === '매출목록_11월')!.guess, 'ar_invoices');
});

// 여러 회사의 자료가 섞인 파일에서 이 법인의 것만 읽는지, 그러지 못하면 말하는지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.ts';
import { KR, feed } from './helpers/files.ts';
import { automap } from '../src/core/connect/automap.ts';
import { companyNote, sameCompany } from '../src/core/connect/company.ts';
import { syncAll } from '../src/core/connect/sync.ts';

const paid = (head: string, values: string[]): string => `${head},지급번호,지급일자,예금주,지급금액\n${values.map((v, i) => `${v},P${i + 1},2026-12-0${(i % 9) + 1},거래처${i % 3},${1000 * (i + 1)}`).join('\n')}`;
const ids = 'SELECT payment_id AS id FROM payments ORDER BY 1';

test('회사 코드의 앞자리 0, 소수점, 대소문자가 달라도 같은 회사로 읽는다', async () => {
  for (const [code, mine, other] of [['0100', '100', '200'], ['100', '0100', '0200'], ['1000', '1000.0', '2000.0'], ['KR10', 'kr10', 'kr20'], ['1000', '1000 ', '2000 ']]) {
    const r = await feed(fixture(), { 지급내역: paid('회사코드', [mine, mine, other]) }, { company: code });
    assert.deepEqual([r.out.status, r.all(ids)], ['완료', [{ id: 'P1' }, { id: 'P2' }]], `${code}와 ${mine}`);
  }
  assert.deepEqual([sameCompany('한빛유통(주)', '㈜ 한빛유통'), sameCompany('100', '1000'), sameCompany('A01', 'A1')], [true, false, false]);
});

test('회사 이름이 어떤 열에 적혀 있어도 적은 이름의 자료만 읽는다', async () => {
  for (const head of ['회사명', '법인명', '소속법인', '계열사명', '법인구분', '사업장명', '회사', '관리단위']) {
    const r = await feed(fixture(), { 지급내역: paid(head, ['한빛유통', '한빛유통', '한빛정밀', '한빛유통']) }, { company: '한빛유통' });
    assert.deepEqual([r.out.status, r.all(ids).length, r.said('회사 구분')], ['완료', 3, [['통과', `${head} 열의 값이 '한빛유통'인 자료만 읽었습니다.`]]], head);
  }
});

test('적은 회사 코드의 자료가 한 건도 없으면 0건으로 끝내지 않고 원천에 적힌 코드를 알려 준다', async () => {
  const f = fixture();
  await feed(f, { 지급내역: paid('회사코드', ['1000', '1000', '2000']) }, { company: '1000' });
  const r = await feed(f, { 지급내역: paid('회사코드', ['1000', '1000', '2000']) }, { company: '1001' });
  assert.equal(r.out.status, '실패');
  assert.deepEqual(r.said('회사 구분'), [['실패', "회사 코드 '1001'의 자료가 한 건도 없습니다. 원천에는 '1000', '2000'이 적혀 있습니다. 연결 설정의 회사 코드를 고친 뒤 '맞춘 표 고치기'에서 '다시 맞추기'를 누르거나, 이 표를 열고 '받는 방식과 함께 읽는 표'에서 이 법인의 값을 골라 주세요."]]);
  assert.equal(r.all(ids).length, 2, '앞의 자료는 그대로 둔다');

  // 다른 표에는 그 코드가 있으면 이 법인에 그런 자료가 없는 것이다
  const two = await feed(fixture(), { 지급내역: paid('회사코드', ['1000', '1000', '1000']), 매입송장: '회사코드,송장번호,거래처코드,작성일자,금액\n2000,I1,V1,2026-12-01,5000\n2000,I2,V1,2026-12-02,6000' }, { company: '1000' });
  assert.deepEqual([two.out.status, two.said('회사 구분').map((x) => x[1])], ['완료', ["이 표에는 회사 코드 '1000'의 자료가 없습니다.", "회사코드 열의 값이 '1000'인 자료만 읽었습니다."]]);
});

test('회사 코드를 적지 않았는데 여러 회사가 섞여 있으면 넣지 않거나 알려 준다', async () => {
  // 이름만 봐도 회사 열이면 멈춘다
  const sure = await feed(fixture(), { 지급내역: paid('회사코드', ['1000', '1000', '2000']) });
  assert.deepEqual([sure.out.status, sure.all(ids).length], ['실패', 0]);
  // 회사일 수도 있는 열이면 넣되 확인할 것으로 알린다
  const names = Array.from({ length: 12 }, (_, i) => (i % 4 ? '한빛유통' : '한빛정밀'));
  const maybe = await feed(fixture(), { 지급내역: paid('계열사명', names) });
  assert.equal(maybe.out.status, '주의');
  assert.match(String(maybe.said('회사 구분')[0]), /주의,계열사명 열에 '한빛정밀', '한빛유통'이 함께 적혀 있습니다\. 여러 회사의 자료면/);
  // 모두 이 법인의 자료라고 확인한 표, 한 회사만 적힌 파일, 가짓수가 많은 거래처 이름, 한 회사 안의 여러 공장에는 묻지 않는다
  const whole = maybe.mappings.map((m) => ({ ...m, whole: true }));
  assert.deepEqual((await feed(fixture(), { 지급내역: paid('계열사명', names) }, { mappings: whole })).wrong, []);
  assert.deepEqual((await feed(fixture(), { 지급내역: paid('계열사명', names.map(() => '한빛유통')) })).wrong, []);
  assert.deepEqual((await feed(fixture(), { 지급내역: paid('관계사명', names.map((_, i) => `상사${i}`)) })).wrong, []);
  assert.deepEqual((await feed(fixture(), { 지급내역: paid('사업장명', names.map((_, i) => `${(i % 2) + 1}공장`)) })).wrong, []);
});

test('회사 이름이 거래처를 뜻하는 표에서는 회사로 거르지 않는다', async () => {
  const r = await feed(fixture(), { 거래처: '거래처코드,회사명,사업자번호\nV1,한빛정밀,104-81-27361\nV2,대성부품,220-81-83676\nV3,가람상사,113-86-12345' }, { company: '한빛정밀' });
  assert.deepEqual([r.cols('vendors').vendor_name, r.of('vendors')?.filter, r.all('SELECT count(*) AS n FROM vendors')], ['회사명', undefined, [{ n: 3 }]]);
});

test('회사 차례로 적힌 큰 표에서 이 법인이 한참 뒤에 나와도 찾는다', async () => {
  const rows = Array.from({ length: 6000 }, (_, i) => ({ 소속: i < 5500 ? '한빛정밀' : '한빛유통', 지급번호: `P${i}`, 지급일자: '2026-12-01', 예금주: '가람상사', 지급금액: 1000 }));
  const { memorySource } = await import('../src/core/connect/memory.ts');
  const f = fixture();
  const s = memorySource({ version: '시험', tables: async () => [{ name: '지급내역', kind: 'table', rows, columns: Object.keys(rows[0]).map((name) => ({ name, type: '글자' })) }] });
  const mappings = await automap(s, { entity: KR, company: '한빛유통' });
  assert.deepEqual(mappings[0].filter, [{ column: '소속', values: ['한빛유통'] }]);
  const out = await syncAll({ mart: f.mart, runId: 'R1', entity: KR, source: s, mappings, watermarks: new Map(), today: '2026-12-24', send: () => {}, company: '한빛유통' });
  assert.deepEqual([out.status, out.tables[0].written], ['완료', 500]);
  assert.equal(await companyNote(s, mappings[0], '한빛유통'), null);
});

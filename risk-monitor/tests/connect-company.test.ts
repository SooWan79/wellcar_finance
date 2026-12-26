// 여러 회사의 자료가 섞인 파일에서 이 법인의 것만 읽는지, 그러지 못하면 말하는지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.ts';
import { KR, feed } from './helpers/files.ts';
import type { FeedOptions } from './helpers/files.ts';
import { automap } from '../src/core/connect/automap.ts';
import { askCompany, companiesIn, companyNote, companyValues, filterBy, joinedCompany, mixedIn, onlyOurs, recode, sameCompany } from '../src/core/connect/company.ts';
import { syncAll } from '../src/core/connect/sync.ts';
import type { TableMapping } from '../src/core/connect/types.ts';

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
    assert.deepEqual([r.out.status, r.all(ids).length, r.said('회사 구분')], ['완료', 3, [['통과', `${head} 열의 값이 '한빛유통'인 자료만 읽었습니다. '한빛정밀' 1줄은 다른 회사의 자료로 보고 읽지 않았습니다.`]]], head);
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
  assert.equal(await companyNote(s, mappings[0], { code: '한빛유통' }), null);
});

const at = (r: Awaited<ReturnType<typeof feed>>, target: string, more: Partial<TableMapping>): TableMapping[] => r.mappings.map((m) => (m.target === target ? { ...m, ...more } : m));

test('조건 때문에 읽지 않은 줄은 값마다 세어 알리고, 읽지 않기로 확인한 것은 다시 묻지 않는다', async () => {
  // 다른 회사의 것은 몇 줄인지만 적고, 회사가 빈 줄은 이 법인의 것일 수 있어 묻는다
  const file = { 지급내역: paid('회사코드', ['1000', '1000', '2000', '2000', '2000', '3000', '', '']) };
  const r = await feed(fixture(), file, { company: '1000' });
  assert.deepEqual([r.out.status, r.all(ids).length], ['주의', 2]);
  assert.deepEqual(r.said('회사 구분'), [['통과', "회사코드 열의 값이 '1000'인 자료만 읽었습니다. '2000' 3줄, '3000' 1줄은 다른 회사의 자료로 보고 읽지 않았습니다."]]);
  assert.deepEqual(r.said('회사가 빈 줄'), [['주의', "회사코드 열이 빈 줄 2건은 읽지 않았습니다. 이 법인의 자료면 '받는 방식과 함께 읽는 표'에서 '빈칸'에도 표시하고, 아니면 '고른 값만 읽기'를 눌러 주세요."]]);
  const [f] = r.of('payments')!.filter!;
  assert.deepEqual((await feed(fixture(), file, { company: '1000', mappings: at(r, 'payments', { filter: [{ ...f, skip: [''] }] }) })).wrong, []);
  const both = await feed(fixture(), file, { company: '1000', mappings: at(r, 'payments', { filter: [{ ...f, values: ['1000', ''] }] }) });
  assert.deepEqual([both.out.status, both.all(ids).length, both.wrong], ['완료', 4, []]);
  // 회사와 상관없는 조건은 무엇이든 새 값이 생기면 묻는다
  const kinds = (list: string[]) => ({ 지급내역: `지급번호,지급일자,예금주,지급금액,구분\n${list.map((v, i) => `P${i},2026-12-0${i + 1},거래처${i},${1000 * (i + 1)},${v}`).join('\n')}\n합계,,,99000,` });
  const base = await feed(fixture(), kinds(['정상', '정상', '반려']));
  const only = at(base, 'payments', { filter: [{ column: '구분', values: ['정상'] }] });
  const asked = await feed(fixture(), kinds(['정상', '정상', '반려']), { mappings: only });
  assert.deepEqual([asked.out.status, asked.said('읽지 않은 줄')], ['주의', [['주의', "구분 열의 값이 '정상'인 줄만 읽었습니다. '반려' 1줄은 읽지 않았습니다. 받아야 할 자료면 '받는 방식과 함께 읽는 표'에서 그 값에도 표시하고, 아니면 '고른 값만 읽기'를 눌러 주세요."]]]);
  const seen = at(base, 'payments', { filter: [{ column: '구분', values: ['정상'], skip: ['반려'] }] });
  assert.deepEqual((await feed(fixture(), kinds(['정상', '정상', '반려']), { mappings: seen })).said('거르는 조건'), [['통과', "구분 열의 값이 '정상'인 줄만 읽었습니다. '반려' 1줄은 읽지 않았습니다."]]);
  assert.match(String((await feed(fixture(), kinds(['정상', '긴급', '반려']), { mappings: seen })).said('읽지 않은 줄')), /주의,구분 열의 값이 '정상'인 줄만 읽었습니다\. '긴급' 1줄은 읽지/);
});

test('파일마다 회사를 적은 모양이 조금 달라도 모두 읽고, 이 법인의 줄이 없는 파일은 알린다', async () => {
  const month = (m: string, who: string[]): string => `회사명,지급번호,지급일자,예금주,지급금액\n${who.map((w, i) => `${w},${m}-${i},2026-${m}-0${i + 1},거래처${i},${1000 * (i + 1)}`).join('\n')}`;
  const r = await feed(fixture(), { 지급내역_10월: month('10', ['(주)한빛유통', '한빛정밀']), 지급내역_11월: month('11', ['한빛유통', '㈜한빛유통', '한빛정밀']), 지급내역_12월: month('12', ['한빛유통 ', '한빛정밀']) }, { company: '한빛유통' });
  assert.deepEqual([r.out.status, r.all(ids).map((x) => x.id)], ['완료', ['10-0', '11-0', '11-1', '12-0']]);
  assert.match(String(r.said('회사 구분')), /'한빛정밀' 3줄은 다른 회사의 자료로 보고 읽지 않았습니다/);
  const none = await feed(fixture(), { 지급내역_10월: month('10', ['한빛유통', '한빛정밀']), 지급내역_11월: month('11', ['한빛테크', '한빛테크']) }, { company: '한빛유통' });
  assert.equal(none.out.status, '주의');
  assert.deepEqual(none.said('읽을 것이 없는 파일'), [['주의', "'지급내역_11월'에는 회사명 열의 값이 '한빛유통'인 줄이 한 건도 없습니다. 거기에는 '한빛테크'가 적혀 있습니다. 이 법인의 자료면 '받는 방식과 함께 읽는 표'에서 그 값에도 표시하고, 아니면 '고른 값만 읽기'를 눌러 주세요."]]);
});

test('회사가 아니라 공장을 적은 열에서 코드로 골랐으면 빠지는 공장이 있다고 알린다', async () => {
  const file = { 지급내역: paid('사업장코드', ['1000', '1000', '1100', '1200']) };
  const r = await feed(fixture(), file, { company: '1000' });
  assert.deepEqual([r.out.status, r.all(ids).length], ['주의', 2]);
  assert.match(String(r.said('회사 구분')), /주의,사업장코드 열의 값이 '1000'인 줄만 읽고 '1100', '1200'은 읽지 않습니다\. 이 열이 한 회사 안의 공장이나 부서를 적은 것이면/);
  const whole = await feed(fixture(), file, { company: '1000', mappings: r.mappings.map((m) => ({ ...filterBy(m, null), whole: true })) });
  assert.deepEqual([whole.out.status, whole.all(ids).length], ['완료', 4]);
  const [f] = r.of('payments')!.filter!;
  assert.deepEqual((await feed(fixture(), file, { company: '1000', mappings: at(r, 'payments', { filter: [{ ...f, skip: ['1100', '1200'] }] }) })).wrong, []);
});

test('흔하지 않은 이름의 회사 열도 이 법인이 적혀 있으면 알아본다', async () => {
  for (const head of ['법인(회사)명', '회원사', '그룹사명', '사용법인', 'Company_Text']) {
    const r = await feed(fixture(), { 지급내역: paid(head, ['한빛유통', '한빛유통', '한빛정밀', '한빛유통']) }, { company: '한빛유통' });
    assert.deepEqual([r.out.status, r.all(ids).length, r.of('payments')?.filter], ['완료', 3, [{ column: head, values: ['한빛유통'] }]], head);
    // 코드를 적지 않아도 이 법인과 다른 회사가 섞여 있으면 넣지 않는다
    const mixed = await feed(fixture(), { 지급내역: paid(head, ['한빛유통', '한빛유통', '한빛정밀', '한빛유통']) }, { names: ['한빛유통(주)'] });
    assert.deepEqual([mixed.out.status, mixed.all(ids).length], ['실패', 0], head);
  }
  // 카드회사나 거래 상대를 적은 열은 회사로 보지 않는다
  for (const head of ['카드회사', '거래상대회사', '지급회사명', '회사주소', '법인번호']) {
    const r = await feed(fixture(), { 지급내역: paid(head, ['가온', '가온', '나래', '가온']) }, { names: ['한빛유통'] });
    assert.deepEqual([r.of('payments')?.filter, r.said('회사 구분')], [undefined, []], head);
  }
  // 카드사가 그룹에 주는 자료의 사업자번호는 가맹점이 아니라 카드를 쓴 회사의 번호다
  const card = (numbers: string[]): string => `승인번호,카드번호,이용일시,가맹점명,사업자번호,이용금액\n${Array.from({ length: 24 }, (_, i) => `C${i},5310-1234-0000-000${i % 3},2026-12-0${(i % 9) + 1} 12:0${i % 6},가게${i % 12},${numbers[i % numbers.length]},${1000 * (i + 1)}`).join('\n')}`;
  const group = await feed(fixture(), { 법인카드: card(['777-88-00123', '777-88-00456']) });
  assert.deepEqual([group.cols('card_transactions').merchant_biz_no, group.out.status], [undefined, '주의']);
  assert.match(String(group.said('회사 구분')), /사업자번호 열에 '777-88-00123', '777-88-00456'이 함께 적혀 있습니다/);
  const shops = await feed(fixture(), { 법인카드: card(Array.from({ length: 12 }, (_, i) => `777-88-001${i + 10}`)) });
  assert.deepEqual([shops.cols('card_transactions').merchant_biz_no, shops.said('회사 구분')], ['사업자번호', []]);
});

test('계열사마다 시트나 파일을 나눈 자료에서는 이 법인의 것만 읽는다', async () => {
  const sheet = (tag: string, n: number): string => `지급번호,지급일자,예금주,지급금액\n${Array.from({ length: n }, (_, i) => `${tag}${i},2026-12-0${i + 1},거래처${i},${1000 * (i + 1)}`).join('\n')}`;
  const who = { names: ['누리상사(주)', '누리상사'], rivals: ['누리유통', '누리물류'] };
  const of = async (files: Record<string, string>, o: FeedOptions = who) => { const r = await feed(fixture(), files, o); const m = r.of('payments'); return [m ? [m.source, ...(m.more ?? [])] : [], r.out.status]; };
  assert.deepEqual(await of({ '지급내역_누리상사': sheet('A', 3), '지급내역_누리유통': sheet('B', 4), '지급내역_누리물류': sheet('C', 5) }), [['지급내역_누리상사'], '완료']);
  // 등록하지 않은 회사라도 이 법인의 이름이 적히는 자리에 다른 이름이 있으면 다른 회사의 것이다. 달만 다른 것은 모두 읽는다
  const alone = { names: ['누리상사'] };
  assert.deepEqual(await of({ '누리상사_지급내역_10월': sheet('A', 3), '누리상사_지급내역_11월': sheet('B', 4), '가람유통_지급내역_10월': sheet('C', 5), '가람유통_지급내역_11월': sheet('D', 6) }, alone), [['누리상사_지급내역_10월', '누리상사_지급내역_11월'], '완료']);
  assert.deepEqual(await of({ '지급내역_10월': sheet('A', 3), '지급내역_11월': sheet('B', 4), '지급내역(누리상사)_12월': sheet('C', 5) }, alone), [['지급내역_10월', '지급내역_11월', '지급내역(누리상사)_12월'], '완료']);
  assert.deepEqual(await of({ '누리상사 본사 지급내역': sheet('A', 3), '누리상사 공장 지급내역': sheet('B', 4) }, alone), [['누리상사 공장 지급내역', '누리상사 본사 지급내역'], '완료']);
  // 회사 코드로 나눈 파일
  assert.deepEqual(await of({ '1000_지급내역': sheet('A', 3), '2000_지급내역': sheet('B', 4) }, { company: '1000' }), [['1000_지급내역'], '완료']);
  // 이름이 다른 법인의 것뿐이면 넣되 묻는다
  assert.deepEqual(await of({ '지급내역_누리유통': sheet('B', 4) }), [['지급내역_누리유통'], '주의']);
});

test('거래의 상대가 이 법인 자신이면 열이나 넣을 곳을 잘못 이은 것이다', async () => {
  const rows = (who: string[]): string => `지급번호,지급일자,예금주,지급금액\n${who.map((w, i) => `P${i},2026-12-0${i + 1},${w},${1000 * (i + 1)}`).join('\n')}`;
  const r = await feed(fixture(), { 지급내역: rows(['한빛유통(주)', '한빛유통', '(주)한빛유통', '한빛유통', '한빛유통', '가람상사']) }, { names: ['한빛유통'] });
  assert.deepEqual([r.out.status, r.said('받는 곳')], ['실패', [['실패', "받는 곳이 이 법인('한빛유통')으로 적힌 자료가 5건입니다. 거래처에서 받은 돈을 지급으로 이은 것 같습니다. 맞춘 표에서 넣을 곳을 확인해 주세요."]]]);
  // 자기 계좌로 옮긴 몇 건은 흔하다
  assert.deepEqual((await feed(fixture(), { 지급내역: rows(['한빛유통', '한빛유통', '가람상사', '나래상사', '다온상사', '라움상사']) }, { names: ['한빛유통'] })).wrong, []);
});

test('연결 설정의 회사 코드를 바꾸면 거르던 값도 바뀌고, 앞의 기준값은 지운다', async () => {
  const m: TableMapping = { target: 'payments', source: '지급', columns: { payment_id: { from: ['번호'] }, entity_code: { from: ['회사코드'] } }, mode: 'replace', enabled: true, filter: [{ column: '상태', values: ['1000'] }, { column: '회사코드', values: ['1000', '1000.0'], skip: [''] }], lookups: [{ source: '머리', on: { 번호: '번호' }, filter: [{ column: '회사코드', values: ['1000'] }] }] };
  const next = recode(m, '1000', '2000');
  assert.deepEqual([next.filter, next.lookups![0].filter], [[{ column: '상태', values: ['1000'] }, { column: '회사코드', values: ['2000'] }], [{ column: '회사코드', values: ['2000'] }]]);
  assert.deepEqual([recode(m, '1000', undefined).filter, recode(m, '1000', undefined).lookups![0].filter], [[{ column: '상태', values: ['1000'] }], undefined]);
  assert.equal(recode(m, undefined, '2000'), m);
  assert.deepEqual(recode({ ...m, filter: [{ column: '회사코드', values: ['한빛유통'] }], lookups: undefined }, '1000', '2000').filter, [{ column: '회사코드', values: ['한빛유통'] }]);
});

test('여러 표에 회사가 섞여 있으면 한 번 고른 값을 모든 표에 적용한다. 회사가 전표 머리에만 적힌 자료도 그렇다', async () => {
  const files = {
    지급내역: paid('회사코드', ['1000', '2000', '1000']),
    매입송장: '회사코드,송장번호,거래처코드,작성일자,금액\n2000,I1,V1,2026-12-01,5000\n2000,I2,V1,2026-12-02,6000',
    전표머리: '회사코드,전표번호,전표일자,적요\n1000,D1,2026-12-01,사무용품\n2000,D2,2026-12-02,수선비\n1000,D3,2026-12-03,통신비',
    전표줄: `전표번호,줄번호,계정코드,차대구분,금액\n${['D1', 'D2', 'D3'].map((d, i) => `${d},1,8300,차변,${1000 * (i + 1)}\n${d},2,1010,대변,${1000 * (i + 1)}`).join('\n')}`,
  };
  const f = fixture();
  const first = await feed(f, files);
  assert.deepEqual([first.out.status, first.said('회사 구분').map((x) => x[0]).sort()], ['실패', ['실패', '실패']], '여러 회사가 적힌 두 표에서 멈춘다');
  const journal = first.mappings.find((m) => m.target === 'journal_entries')!;
  assert.deepEqual([journal.columns.entity_code.from, joinedCompany(journal)?.column], [['전표머리.회사코드'], '회사코드']);

  const seen: Record<string, string[]> = {};
  for (const m of first.mappings) { const list = await companiesIn(first.source, m); if (list.length) seen[m.target] = list; }
  assert.deepEqual(seen, { payments: ['1000', '2000'], ap_invoices: ['2000'], journal_entries: ['1000', '2000'] });
  assert.deepEqual(mixedIn(first.mappings, seen).map((m) => m.target).sort(), ['journal_entries', 'payments']);
  assert.match(String(await askCompany(first.source, journal, { names: ['누리벨전자'] })), /전표머리\.회사코드 열에 '1000', '2000'이 함께 적혀 있습니다/);

  const next = onlyOurs(first.mappings, seen, ['1000']);
  assert.deepEqual([mixedIn(next, seen), next.map((m) => companyValues(m)[0])], [[], next.map(() => '1000')]);
  const r = await feed(f, files, { mappings: next });
  assert.deepEqual([r.out.status, r.all(ids).map((x) => x.id), r.all('SELECT count(*) AS n FROM ap_invoices'), r.all('SELECT je_no AS no, amount_krw AS krw FROM journal_entries ORDER BY 1')], [r.out.status, ['P1', 'P3'], [{ n: 0 }], [{ no: 'D1', krw: 1000 }, { no: 'D3', krw: 3000 }]]);
  assert.deepEqual(r.said('회사 구분').filter((x) => x[0] !== '통과'), []);
  assert.deepEqual(r.said('짝 없는 줄'), [], '다른 회사의 줄을 짝이 없다고 하지 않는다');

  // 고른 것을 무르거나 다른 열로 바꾸면 함께 읽는 표의 조건도 사라진다
  const back = filterBy(next.find((m) => m.target === 'journal_entries')!, '전표머리.회사코드', []);
  assert.deepEqual([back.lookups![0].filter, back.lookups![0].required, back.columns.entity_code.from], [undefined, undefined, ['전표머리.회사코드']]);
  const whole = filterBy(next.find((m) => m.target === 'journal_entries')!, null);
  assert.deepEqual([whole.lookups![0].filter, whole.columns.entity_code], [undefined, undefined]);
});

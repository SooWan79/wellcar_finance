// 한 자료가 여러 파일로 나뉘어 올 때: 달마다 나눈 파일, 기간이 겹친 파일, 열이 조금 다른 파일, 이름이 같은 다른 달의 파일
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.ts';
import { testApp } from './helpers/app.ts';
import type { TestApp } from './helpers/app.ts';
import { feed } from './helpers/files.ts';
import type { FreshSheet, MapReview } from '../src/core/api/contract.ts';

const pays = (rows: [string, string, string, number][], no = true): string => `${no ? '지급번호,' : ''}지급일자,예금주,지급금액,입금계좌\n${rows.map(([id, day, who, n]) => `${no ? `${id},` : ''}${day},${who},${n},110-${who.length}`).join('\n')}`;
const cards = (month: string, n: number, extra = false): string => `승인번호,카드번호,이용일시,가맹점명,업종,이용금액${extra ? ',정산상태' : ''}\n${Array.from({ length: n }, (_, i) => `C${month}${i},5310-1234-0000-00${i % 3},2026-${month}-0${(i % 9) + 1} 12:1${i % 10},한밭식당,일반음식점,${10000 + i}${extra ? ',정산완료' : ''}`).join('\n')}`;
const OCT: [string, string, string, number][] = [['P1', '2026-10-05', '한빛정밀', 1000], ['P2', '2026-10-20', '대성부품', 2000]];
const NOV: [string, string, string, number][] = [['P3', '2026-11-05', '한빛정밀', 4000], ['P4', '2026-11-20', '가람상사', 8000]];
const total = 'SELECT count(*) AS n, sum(amount_krw) AS s FROM payments';

test('달마다 나눈 파일은 종류마다 하나로 묶어 읽는다', async () => {
  const r = await feed(fixture(), { 지급내역_10월: pays(OCT), 지급내역_11월: pays(NOV), 법인카드_10월: cards('10', 4), 법인카드_11월: cards('11', 5), 법인카드_9월: cards('09', 3) });
  assert.deepEqual(r.mappings.map((m) => [m.target, m.source, m.more]), [['payments', '지급내역_10월', ['지급내역_11월']], ['card_transactions', '법인카드_9월', ['법인카드_10월', '법인카드_11월']]]);
  assert.deepEqual([r.out.status, r.all(total), r.all('SELECT count(*) AS n FROM card_transactions')], ['완료', [{ n: 4, s: 15000 }], [{ n: 12 }]]);
});

test('기간이 겹친 파일을 함께 올려도 같은 거래를 두 번 넣지 않는다', async () => {
  // 처음부터 다시 내려받은 파일끼리는 절반 넘게 겹칠 수 있다
  const twice = await feed(fixture(), { 지급내역_10월: pays(OCT), 지급내역_11월: pays([...OCT, ...NOV]), 지급내역_12월: pays([...OCT, ...NOV]) });
  assert.deepEqual([twice.out.status, twice.all(total)], ['완료', [{ n: 4, s: 15000 }]]);
  assert.deepEqual(twice.said('건수'), [['통과', '원천 10건 가운데 4건을 넣었습니다. 여러 파일에 겹쳐 적힌 6건은 한 번만 넣었습니다.']]);
  // 번호가 없는 자료도 내용으로 알아보고, 다른 거래일 수 있으니 말해 준다. 한 파일 안의 똑같은 두 건은 둘 다 넣는다
  const same: [string, string, string, number] = ['', '2026-11-20', '가람상사', 8000];
  const bare = await feed(fixture(), { 지급내역_10월: pays(OCT, false), 지급내역_11월: pays([...OCT, ...NOV, same], false) });
  assert.deepEqual([bare.out.status, bare.all(total)], ['주의', [{ n: 5, s: 23000 }]]);
  assert.match(bare.said('겹친 거래')[0][1], /여러 파일에 2건 있어 같은 거래로 보고 한 번만/);
  // 한 파일 안에서 번호가 되풀이되면 번호가 아닌 열이다. 저절로 맞출 때는 내용으로 번호를 짓고, 사람이 그 열을 고르면 멈춘다
  const same4 = { 지급내역: pays([['P1', '2026-10-05', '한빛정밀', 1000], ['P1', '2026-10-06', '한빛정밀', 2000], ['P1', '2026-10-07', '한빛정밀', 3000], ['P1', '2026-10-08', '한빛정밀', 4000]]) };
  const wrong = await feed(fixture(), same4);
  assert.deepEqual([wrong.out.status, wrong.all(total)], ['완료', [{ n: 4, s: 10000 }]]);
  const m = wrong.of('payments')!;
  const picked = await feed(fixture(), same4, { mappings: [{ ...m, columns: { ...m.columns, payment_id: { from: ['지급번호'], transform: 'trim' } } }] });
  assert.deepEqual([picked.out.status, picked.said('다시 매긴 번호')[0][0], picked.all(total)[0]], ['실패', '실패', { n: 0, s: null }]);
});

test('분개장이 겹쳐도 전표의 금액이 두 배가 되지 않고, 계정마다 시트를 나눈 원장은 합쳐 읽는다', async () => {
  const head = '전표일자,전표번호,계정코드,계정명,차변금액,대변금액,적요\n';
  const entry = (no: string, day: string, n: number): [string, string] => [`${day},${no},5100,원재료비,${n},0,자재`, `${day},${no},2100,미지급금,0,${n},자재`];
  const list = [entry('1', '2026-10-05', 1000), entry('2', '2026-10-06', 2000), entry('3', '2026-11-07', 4000), entry('4', '2026-11-08', 8000)];
  const want = [{ n: 4, s: 15000 }];
  const sum = 'SELECT count(*) AS n, sum(amount_krw) AS s FROM journal_entries';
  const lap = await feed(fixture(), { 분개장_10월: head + list.slice(0, 2).flat().join('\n'), 분개장_11월: head + list.flat().join('\n') });
  assert.deepEqual([lap.out.status, lap.all(sum)], ['완료', want]);
  assert.match(lap.out.checks.find((c) => c.table === 'journal_entries' && c.name === '건수')!.detail, /여러 파일에 겹쳐 적힌 4줄은 한 번만 읽었습니다/);
  const split = await feed(fixture(), { 원장_원재료비: head + list.map((x) => x[0]).join('\n'), 원장_미지급금: head + list.map((x) => x[1]).join('\n') });
  assert.deepEqual([split.out.status, split.all(sum)], ['완료', want]);
});

test('같은 자료인데 열이 다른 파일은 엉뚱한 표로 보내지 않고 따로 받으라고 알린다', async () => {
  const a = testApp();
  const up = async (files: Record<string, string>): Promise<{ id: string; fresh: FreshSheet[] }> => (await a.call('admin', 'POST', '/api/connectors/upload', { entity_code: 'KR10', name: '카드', files: Object.entries(files).map(([name, text]) => ({ name: `${name}.csv`, data: Buffer.from(text).toString('base64') })) })).json;
  const { id } = await up({ 법인카드_본사: cards('11', 6, true), 법인카드_공장: cards('10', 6) });
  const maps = (await a.call('admin', 'POST', `/api/connectors/${id}/automap`, {})).json;
  assert.deepEqual(maps.map((m: { target: string; source: string }) => [m.target, m.source]), [['card_transactions', '법인카드_본사']]);
  const seen: MapReview = (await a.call('admin', 'POST', `/api/connectors/${id}/review`, { mappings: maps })).json;
  assert.deepEqual(seen.unused.map((t) => [t.name, t.same, t.like]), [['법인카드_공장', [], { target: 'card_transactions', source: '법인카드_본사', lack: ['정산상태'] }]]);
  await a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings: maps });

  // 저장하고 수집해도 이 파일은 받지 않은 것이라 '완료'라고 하지 않는다
  const run = (await a.lines('admin', 'POST', `/api/connectors/${id}/sync`, {})).events.at(-1).run;
  assert.equal(run.status, '주의');
  assert.match(run.checks.find((c: { name: string }) => c.name === '받지 않은 파일').detail, /'법인카드_공장'은 '법인카드_본사'와 같은 자료로 보이지만 정산상태가 없어/);
  // 지우면 더는 말하지 않는다. 받고 있는 파일은 지울 수 없다
  const drop = (name: string) => a.call('admin', 'DELETE', `/api/connectors/${id}/files?name=${encodeURIComponent(name)}`);
  assert.deepEqual((await a.call('admin', 'GET', `/api/connectors/${id}`)).json.files.map((f: { name: string; used: string[] }) => [f.name, f.used]), [['법인카드_공장.csv', []], ['법인카드_본사.csv', ['card_transactions']]]);
  const no = await drop('법인카드_본사.csv');
  assert.equal(no.status, 400);
  assert.match(no.json.error.message, /법인카드 사용내역에 받을 자료가 없습니다|받을 자료가 없습니다/);
  assert.deepEqual((await drop('법인카드_공장.csv')).json.files.map((f: { name: string }) => f.name), ['법인카드_본사.csv']);
  assert.equal((await a.lines('admin', 'POST', `/api/connectors/${id}/sync`, {})).events.at(-1).run.status, '완료');
  assert.equal((await drop('법인카드_본사.csv')).status, 400);

  // 나중에 올린 시트도 똑같이 견준다. 읽는 열이 다 있으면 이어 받을 수 있고, 새로 생긴 열은 읽지 않는다고 알린다
  const { fresh } = await up({ 법인카드_지점: cards('09', 3), 법인카드_12월: cards('12', 3, true).replace('정산상태', '정산상태,비고').replaceAll('정산완료', '정산완료,x') });
  assert.deepEqual(fresh.map((x) => [x.table, x.same, x.like?.lack]), [['법인카드_12월', [{ target: 'card_transactions', source: '법인카드_본사', extra: ['비고'] }], undefined], ['법인카드_지점', [], ['정산상태']]]);
});

test('이름이 같아도 다른 달의 파일이면 앞의 것을 지우지 않는다', async () => {
  const a = testApp();
  const up = async (text: string): Promise<{ id: string; fresh: FreshSheet[] }> => (await a.call('admin', 'POST', '/api/connectors/upload', { entity_code: 'KR10', name: '지급', files: [{ name: '지급내역.csv', data: Buffer.from(text).toString('base64') }] })).json;
  const collect = async (id: string) => (await a.lines('admin', 'POST', `/api/connectors/${id}/sync`, {})).events.at(-1).run;
  const files = (b: TestApp, id: string) => b.sys.all<{ name: string }>('SELECT name FROM upload_files WHERE connector_id = :id ORDER BY name', { id }).map((r) => r.name);
  const { id } = await up(pays(OCT));
  await a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings: (await a.call('admin', 'POST', `/api/connectors/${id}/automap`, {})).json });
  assert.equal((await collect(id)).status, '완료');

  const next = await up(pays(NOV));
  assert.deepEqual([next.id, files(a, id)], [id, ['지급내역 2026-11.csv', '지급내역.csv']]);
  assert.deepEqual(next.fresh.map((x) => [x.table, x.same.map((s) => s.source), x.apart]), [['지급내역 2026-11', ['지급내역'], { file: '지급내역.csv', was: '2026-10', now: '2026-11' }]]);
  // 어디에 쓸지 정하기 전에는 앞의 자료가 그대로다. 읽지 않은 파일이 있다고 알린다
  const asked = await collect(id);
  assert.deepEqual([asked.status, a.mart.all(total).map((r) => ({ ...r })), asked.checks.filter((x: { name: string }) => x.name === '받지 않은 파일').map((x: { detail: string }) => x.detail)],
    ['주의', [{ n: 2, s: 3000 }], ["'지급내역 2026-11'은 지금 받는 '지급내역'과 열 이름이 같지만 어디에 쓸지 정하지 않아 읽지 않았습니다. '맞춘 표 고치기'에서 '함께 받기'나 '쓰지 않기'를 눌러 주세요."]]);
  const [m] = (await a.call('admin', 'GET', `/api/connectors/${id}`)).json.mappings;
  await a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings: [{ ...m, more: ['지급내역 2026-11'] }] });
  assert.deepEqual([(await collect(id)).status, a.mart.all(total).map((r) => ({ ...r }))], ['완료', [{ n: 4, s: 15000 }]]);

  // 이어 받던 파일 하나를 지우면 나머지만 읽는다
  const left = (await a.call('admin', 'DELETE', `/api/connectors/${id}/files?name=${encodeURIComponent('지급내역.csv')}`)).json;
  assert.deepEqual([left.files.map((f: { name: string; used: string[] }) => [f.name, f.used]), left.mappings[0].source, left.mappings[0].more], [[['지급내역 2026-11.csv', ['payments']]], '지급내역 2026-11', undefined]);
  assert.deepEqual([(await collect(id)).status, a.mart.all(total).map((r) => ({ ...r }))], ['완료', [{ n: 2, s: 12000 }]]);
  await up(pays(OCT));
  await a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings: [{ ...left.mappings[0], more: ['지급내역'] }] });
  assert.deepEqual([(await collect(id)).status, a.mart.all(total).map((r) => ({ ...r }))], ['완료', [{ n: 4, s: 15000 }]]);

  // 기간이 겹치는 같은 이름의 파일은 고친 파일이므로 예전처럼 바꾼다
  const fixed = await up(pays([...OCT, ['P9', '2026-10-30', '누리포장', 500]]));
  assert.deepEqual([fixed.fresh, files(a, id)], [[], ['지급내역 2026-11.csv', '지급내역.csv']]);
  assert.deepEqual([(await collect(id)).status, a.mart.all(total).map((r) => ({ ...r }))], ['완료', [{ n: 5, s: 15500 }]]);
});

// 전표 머리와 줄이 달마다 파일로 나뉜 자료: 머리도 이어 찾고, 머리가 빠진 줄은 말없이 버리지 않는다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TODAY, fixture } from './helpers/fixture.ts';
import { testApp } from './helpers/app.ts';
import { KR, feed } from './helpers/files.ts';
import type { FreshSheet, MapReview } from '../src/core/api/contract.ts';
import { dropSheets, joinSheets, kinOf, sourcesOf } from '../src/core/connect/heads.ts';
import type { Heads } from '../src/core/connect/heads.ts';
import { memorySource, sampleOf } from '../src/core/connect/memory.ts';
import { joinedRows } from '../src/core/connect/reader.ts';
import { syncAll } from '../src/core/connect/sync.ts';
import type { SourceConnection, SourceRow, TableMapping } from '../src/core/connect/types.ts';

const two = (n: number): string => String(n).padStart(2, '0');
const head = (month: string, n: number): string => `전표번호,전기일자,작성자,적요\n${Array.from({ length: n }, (_, i) => `J${month}${two(i)},2026-${month}-${two((i % 28) + 1)},E${i % 3},자재 매입`).join('\n')}`;
const line = (month: string, n: number, from: number): string => `전표번호,계정코드,계정명,차변금액,대변금액\n${Array.from({ length: n }, (_, i) => `J${month}${two(i)},5100,원재료비,${from + i},0\nJ${month}${two(i)},2100,미지급금,0,${from + i}`).join('\n')}`;
const OCT = { 전표머리_10월: head('10', 20), 전표상세_10월: line('10', 20, 1000) };
const NOV = { 전표머리_11월: head('11', 25), 전표상세_11월: line('11', 25, 2000) };
const months = 'SELECT substr(posting_date, 1, 7) AS m, count(*) AS n, sum(amount_krw) AS s FROM journal_entries GROUP BY 1 ORDER BY 1';
const BOTH = [{ m: '2026-10', n: 20, s: 20190 }, { m: '2026-11', n: 25, s: 50300 }];

test('머리와 줄이 모두 달마다 나뉜 파일을 함께 올리면 두 달을 다 읽는다', async () => {
  const r = await feed(fixture(), { ...OCT, ...NOV });
  const m = r.of('journal_entries')!;
  assert.deepEqual([m.source, m.more, m.lookups!.map((l) => [l.source, l.more])], ['전표상세_10월', ['전표상세_11월'], [['전표머리_10월', ['전표머리_11월']]]]);
  assert.deepEqual([r.out.status, r.wrong, r.all(months)], ['완료', [], BOTH]);
  assert.deepEqual(sourcesOf(m).sort(), ['전표머리_10월', '전표머리_11월', '전표상세_10월', '전표상세_11월']);
});

test('다음 달의 머리와 줄은 저마다 제자리에 이어 붙이고, 머리 파일을 빼면 말없이 빠뜨리지 않고 멈춘다', async () => {
  const oct = await feed(fixture(), OCT);
  const m = oct.of('journal_entries')!;
  const heads: Heads = new Map(Object.entries({ ...OCT, ...NOV }).map(([name, text]) => [name, { table: { name, kind: 'sheet' }, names: text.split('\n')[0].split(',') }]));
  assert.deepEqual(['전표머리_11월', '전표상세_11월'].map((s) => kinOf([m], heads, s).map((k) => [k.target, k.source, k.lack])), [[['journal_entries', '전표머리_10월', []]], [['journal_entries', '전표상세_10월', []]]]);
  const both = joinSheets(joinSheets(m, '전표머리_10월', ['전표머리_11월']), '전표상세_10월', ['전표상세_11월']);
  assert.deepEqual((await feed(fixture(), { ...OCT, ...NOV }, { mappings: [both] })).all(months), BOTH);
  // 새 달의 것으로 바꾸면 열을 가리키는 앞 표의 이름은 그대로 두고 읽는 곳만 바뀐다
  const only = joinSheets(joinSheets(m, '전표머리_10월', ['전표머리_11월'], true), '전표상세_10월', ['전표상세_11월'], true);
  const nov = await feed(fixture(), NOV, { mappings: [only] });
  assert.deepEqual([nov.out.status, nov.all(months)], ['완료', [BOTH[1]]]);
  // 11월 머리를 지우면 11월 줄은 머리를 찾지 못한다. 다른 회사의 줄이라고 말하지 않는다
  const bare = dropSheets(both, (s) => s === '전표머리_11월');
  const gone = await feed(fixture(), { ...OCT, 전표상세_11월: NOV.전표상세_11월 }, { mappings: [bare] });
  assert.equal(gone.out.status, '실패');
  assert.match(gone.said('짝 없는 줄').join(), /^실패,'전표머리_10월'에서 번호를 찾지 못한 줄이 50건 있어 넣지 않았습니다\(예: J1100\)\. 전표 머리가 적힌 파일을 빠뜨리지 않았는지/);
  assert.doesNotMatch(gone.said('건수').join(), /다른 회사/);
  // 앞 파일을 지우면 뒤 파일이 그 자리를 잇는다
  const later = dropSheets(both, (s) => s.endsWith('10월'));
  assert.deepEqual([later.source, later.more, later.lookups![0].source, later.lookups![0].as], ['전표상세_11월', undefined, '전표머리_11월', '전표머리_10월']);
  assert.deepEqual((await feed(fixture(), NOV, { mappings: [later] })).all(months), [BOTH[1]]);
});

test('머리 몇 건만 빠졌으면 나머지는 넣고 주의로 알리며, 다른 회사의 줄은 머리가 없는 줄로 세지 않는다', async () => {
  const table = (rows: SourceRow[]) => ({ rows, columns: Object.keys(rows[0]).map((name) => ({ name, type: 'text', sample: sampleOf(rows, name) })) });
  const no = (i: number): string => `D${two(i)}`;
  const HEAD = Array.from({ length: 40 }, (_, i) => ({ BUKRS: i % 2 ? '2000' : '1000', DOC: no(i), DAY: '2026-11-03' })).filter((_, i) => i !== 4);
  const LINE = Array.from({ length: 40 }, (_, i) => [{ DOC: no(i), ACC: '5100', DR: '100', CR: '0' }, { DOC: no(i), ACC: '2100', DR: '0', CR: '100' }]).flat();
  const open = (local: boolean): SourceConnection => ({ ...memorySource({ version: '시험', tables: async () => [{ name: 'HEAD', kind: 'table', ...table(HEAD) }, { name: 'LINE', kind: 'table', ...table(LINE) }] }), local });
  const m: TableMapping = {
    target: 'journal_entries', source: 'LINE', mode: 'replace', enabled: true, pair: { entry: ['DOC'], debit: 'DR', credit: 'CR' },
    lookups: [{ source: 'HEAD', on: { DOC: 'DOC' }, required: true, filter: [{ column: 'BUKRS', values: ['1000'] }] }],
    columns: { je_no: { from: ['짝.번호'], transform: 'trim' }, posting_date: { from: ['HEAD.DAY'], transform: 'date' }, account_debit: { from: ['차변.ACC'], transform: 'trim' }, account_credit: { from: ['대변.ACC'], transform: 'trim' }, amount_krw: { from: ['짝.금액'], transform: 'number' } },
  };
  for (const local of [true, false]) {
    const f = fixture();
    const out = await syncAll({ mart: f.mart, runId: 'R1', entity: KR, source: open(local), mappings: [m], watermarks: new Map(), today: TODAY, send: () => {} });
    const say = (name: string) => out.checks.filter((c) => c.name === name).map((c) => `${c.status} ${c.detail}`).join();
    assert.deepEqual([out.error, out.status], [null, '주의']);
    assert.match(say('짝 없는 줄'), /^주의 'HEAD'에서 번호를 찾지 못한 줄이 2건 있어 넣지 않았습니다\(예: D04\)/);
    assert.match(say('건수'), /다른 회사의 줄 40건은 뺐습니다/);
    assert.equal(f.mart.get<{ n: number }>('SELECT count(*) AS n FROM journal_entries')!.n, 19);
  }
});

test('머리와 줄에서 번호의 0이나 날짜를 달리 적었어도 이어 찾고, 어느 것인지 알 수 없으면 찾지 못한 것으로 본다', async () => {
  const rows = { H: [{ DAY: '2026-11-03', NO: '0012', WHO: 'E1' }, { DAY: '2026-11-04', NO: '0012', WHO: 'E2' }, { DAY: '2026-11-05', NO: '7', WHO: 'E3' }, { DAY: '2026-11-05', NO: '007', WHO: 'E4' }], L: [{ DAY: '20261103', NO: '12' }, { DAY: '2026-11-04 00:00:00', NO: '12.0' }, { DAY: '2026.11.5', NO: '7' }, { DAY: '2026.11.5', NO: '07' }] };
  const source = memorySource({ version: '시험', tables: async () => Object.entries(rows).map(([name, list]) => ({ name, kind: 'table' as const, rows: list, columns: Object.keys(list[0]).map((c) => ({ name: c, type: 'text', sample: sampleOf(list, c) })) })) });
  const m = { target: 'journal_entries', source: 'L', mode: 'replace', enabled: true, lookups: [{ source: 'H', on: { DAY: 'DAY', NO: 'NO' } }], columns: { je_no: { from: ['NO'] }, created_by: { from: ['H.WHO'] } } } as TableMapping;
  const got: unknown[] = [];
  for await (const part of joinedRows(source, m, { batch: 100 })) for (const get of part.rows) got.push(get('H.WHO') ?? null);
  assert.deepEqual(got, ['E1', 'E2', null, null]);
});

test('다음 달 파일을 올리면 머리는 머리에, 줄은 줄에 잇도록 물어보고, 지운 파일은 그 자리에서 빠진다', async () => {
  const a = testApp();
  const up = async (files: Record<string, string>): Promise<{ id: string; fresh: FreshSheet[] }> => (await a.call('admin', 'POST', '/api/connectors/upload', { entity_code: 'KR10', name: '전표', files: Object.entries(files).map(([name, text]) => ({ name: `${name}.csv`, data: Buffer.from(text).toString('base64') })) })).json;
  const { id } = await up(OCT);
  const maps: TableMapping[] = (await a.call('admin', 'POST', `/api/connectors/${id}/automap`, {})).json;
  await a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings: maps });
  const { fresh } = await up(NOV);
  assert.deepEqual(fresh.map((x) => [x.table, x.same.find((s) => s.target === 'journal_entries')?.source]), [['전표머리_11월', '전표머리_10월'], ['전표상세_11월', '전표상세_10월']]);
  const next = maps.map((m) => fresh.reduce((to, x) => x.same.filter((s) => s.target === m.target).reduce((y, s) => joinSheets(y, s.source, [x.table]), to), m));
  const seen: MapReview = (await a.call('admin', 'POST', `/api/connectors/${id}/review`, { mappings: next })).json;
  assert.deepEqual(seen.unused, []);
  assert.equal((await a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings: next })).status, 200);
  const run = (await a.lines('admin', 'POST', `/api/connectors/${id}/sync`, {})).events.at(-1).run;
  assert.deepEqual([run.checks.filter((c: { status: string }) => c.status === '실패'), a.mart.all(months.replace('GROUP', "WHERE entity_code = 'KR10' GROUP")).map((r) => ({ ...r }))], [[], BOTH]);
  // 두 달의 머리를 차례로 지운다. 마지막 하나는 읽을 머리가 없어지므로 지우지 못한다
  const drop = async (name: string) => (await a.call('admin', 'DELETE', `/api/connectors/${id}/files?name=${encodeURIComponent(name)}`)).status;
  assert.deepEqual([await drop('전표머리_10월.csv'), await drop('전표머리_11월.csv')], [200, 400]);
  const left: TableMapping[] = (await a.call('admin', 'GET', `/api/connectors/${id}`)).json.mappings;
  assert.deepEqual(left.find((m) => m.target === 'journal_entries')!.lookups!.map((l) => [l.source, l.as, l.more]), [['전표머리_11월', '전표머리_10월', undefined]]);
});

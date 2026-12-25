// 통제기술서(엑셀) 받기와 올리기: 실제 파일로 만들었다가 다시 읽는다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { testApp } from './helpers/app.ts';
import { writeXlsx } from '../src/core/connect/xlsx-write.ts';
import type { SheetData } from '../src/core/connect/xlsx-write.ts';
import { readFiles } from '../src/core/connect/files.ts';
import { parseRcm, pickRcm, rcmSheet } from '../src/core/pool/rcm.ts';
import { allRisks } from '../src/core/library/index.ts';
import type { PoolImportResult, PoolImportRow, PoolView } from '../src/core/api/contract.ts';

const read = async (sheets: SheetData[]): Promise<PoolImportRow[]> => {
  const picked = pickRcm(await readFiles([{ name: 'RCM.xlsx', data: writeXlsx(sheets) }]));
  assert.ok(picked, '통제기술서 시트를 찾지 못했습니다');
  return parseRcm(picked.rows);
};
const at = (s: SheetData, head: string): number => { const i = s.columns.findIndex((c) => c.header.startsWith(head)); assert.ok(i >= 0, head); return i; };

test('받은 파일을 그대로 올리면 바뀌는 것이 없고, 고친 칸만 반영된다', async () => {
  const a = await demoApp();
  const v = (await a.call<PoolView>('kr10', 'GET', '/api/pool/KR10')).json;
  const sheets = rcmSheet(v);
  const [main, guide] = sheets;
  assert.deepEqual([main.rows.length, guide.name], [v.items.length, '작성 안내']);
  for (const h of ['리스크 번호', '리스크 설명', '원인', '예상되는 영향', '통제 활동', '발생가능성', '영향도', '현재 점수', '담당자', '연결 지표', '근거 규정', '메모']) at(main, h);
  assert.ok(main.rows.every((r) => r.length === main.columns.length));

  const same = await read(sheets);
  assert.equal(same.length, v.items.length);
  const first = await a.call<PoolImportResult>('kr10', 'POST', '/api/pool/KR10/import', { rows: same });
  assert.deepEqual([first.status, first.json.added, first.json.updated, first.json.unchanged, first.json.unknown, first.json.errors], [200, 0, 0, v.items.length, [], []]);

  // 아직 담지 않은 것을 번호만 적어 더한다. 소문자, 앞뒤 빈칸, 0을 뺀 번호도 알아본다
  const out = allRisks(a.sys).find((r) => /-0\d$/.test(r.id) && !v.items.some((x) => x.risk.id === r.id))!.id;
  const on = main.rows.findIndex((r) => r[at(main, '적용 여부')] === '적용');
  const id = String(main.rows[on][0]);
  main.rows[on][at(main, '발생가능성')] = '１점';
  main.rows[on][at(main, '메모')] = '=SUM(1,2) "따옴표" <태그> & 줄\n바꿈';
  main.rows.push(main.columns.map(() => null), main.columns.map((_, i) => (i === 0 ? ` ${out.replace(/-0(\d)$/, '-$1').toLowerCase()} ` : null)), main.columns.map((_, i) => (i === 0 ? 'R-ZZZ-01' : null)));
  const edited = await a.call<PoolImportResult>('kr10', 'POST', '/api/pool/KR10/import', { rows: await read(sheets) });
  assert.deepEqual([edited.json.added, edited.json.updated, edited.json.unknown, edited.json.errors], [1, 1, ['R-ZZZ-01'], []]);
  const x = edited.json.view.items.find((i) => i.risk.id === id)!;
  assert.deepEqual([x.likelihood, x.note], [1, '=SUM(1,2) "따옴표" <태그> & 줄\n바꿈']);
  // 고친 뒤 다시 받아 올려도 그대로다
  const third = await a.call<PoolImportResult>('kr10', 'POST', '/api/pool/KR10/import', { rows: await read(rcmSheet(edited.json.view)) });
  assert.deepEqual([third.json.added, third.json.updated, third.json.errors], [0, 0, []]);
  a.close();
});

test('줄바꿈, 제어 문자, 날짜처럼 생긴 메모도 왕복하면 그대로다', async () => {
  const a = testApp();
  const notes = ['2026-12-01', '0012', '첫 줄\r\n둘째 줄\u0007', "'작은따옴표", '-3점'];
  const ids = ['R-P2P-01', 'R-P2P-02', 'R-P2P-03', 'R-P2P-04', 'R-P2P-05'];
  await a.call('kr10', 'POST', '/api/pool/KR10/add', { riskIds: ids });
  for (const [i, id] of ids.entries()) assert.equal((await a.call('kr10', 'PUT', `/api/pool/KR10/${id}`, { note: notes[i] })).status, 200);
  const r = await a.call<PoolImportResult>('kr10', 'POST', '/api/pool/KR10/import', { rows: await read(rcmSheet((await a.call('kr10', 'GET', '/api/pool/KR10')).json)) });
  assert.deepEqual([r.json.updated, r.json.unchanged, r.json.errors], [0, 5, []]);
});

test('빈 Pool도 양식으로 받을 수 있다', async () => {
  const a = testApp();
  const sheets = rcmSheet((await a.call<PoolView>('kr10', 'GET', '/api/pool/KR10')).json);
  assert.equal(sheets[0].rows.length, 0);
  sheets[0].rows.push(sheets[0].columns.map((c) => (c.header === '리스크 번호' ? 'R-P2P-01' : null)));
  assert.deepEqual(await read(sheets), [{ risk_id: 'R-P2P-01', likelihood: null, impact: null, note: null, status: null }]);
});

test('열 순서와 이름 표기가 달라도 읽고, 번호 열이 없으면 알려 준다', () => {
  assert.deepEqual(parseRcm([{ 비고: ' 메모 ', '발생 가능성 (1~5)': '03', '리스크  번호': 'R-P2P-01 ', 상태: '적용', 영향: '글' }, { 비고: null, '리스크  번호': '  ' }, { '리스크  번호': null, '발생 가능성 (1~5)': '높음' }]), [
    { risk_id: 'R-P2P-01', likelihood: 3, impact: null, note: '메모', status: '적용' },
    { risk_id: '', likelihood: '높음', impact: null, note: null, status: null },
  ]);
  assert.throws(() => parseRcm([{ 이름: 'x' }]), /'리스크 번호' 열을 찾지 못했습니다/);
  assert.throws(() => parseRcm([]), /열을 찾지 못했습니다/);
  assert.equal(pickRcm([{ rows: [{ 이름: 'x' }] }]), undefined);
});

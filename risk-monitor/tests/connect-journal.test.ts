// 차변과 대변이 줄로 나뉜 분개장: 계정마다의 합계와 전표의 합계가 원천과 같아야 한다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TODAY, fixture } from './helpers/fixture.ts';
import type { Fixture } from './helpers/fixture.ts';
import { testApp } from './helpers/app.ts';
import { automap } from '../src/core/connect/automap.ts';
import { readFiles } from '../src/core/connect/files.ts';
import { pairOff, pairUp, pairedAmount } from '../src/core/connect/lines.ts';
import { memorySource, sampleOf } from '../src/core/connect/memory.ts';
import type { MemoryTable } from '../src/core/connect/memory.ts';
import { syncAll } from '../src/core/connect/sync.ts';
import type { SourceRow, TableMapping } from '../src/core/connect/types.ts';
import { checkMapping } from '../src/core/services/connectors.ts';

const KR = { entity_code: 'KR10', currency: 'KRW', timezone: 'Asia/Seoul', country: 'KR' };
type Row = Record<string, string | number | null>;

/** 글자로 적은 표를 CSV 파일처럼 올린다. 칸은 |로 나눈다 */
const sheet = async (text: string, name = '분개장'): Promise<MemoryTable[]> => readFiles([{ name: `${name}.csv`, data: Buffer.from(text.trim().split('\n').map((l) => l.trim().split('|').map((c) => `"${c.trim()}"`).join(',')).join('\n')) }]);
const db = (tables: Record<string, SourceRow[]>): MemoryTable[] => Object.entries(tables).map(([name, rows]) => ({ name, kind: 'table', rows, columns: [...new Set(rows.flatMap((r) => Object.keys(r)))].map((c) => ({ name: c, type: 'text', sample: sampleOf(rows, c) })) }));

async function load(f: Fixture, tables: MemoryTable[], o: { mappings?: TableMapping[]; company?: string } = {}) {
  const source = memorySource({ version: '시험', tables: async () => tables });
  const mappings = o.mappings ?? await automap(source, { entity: KR, company: o.company });
  const out = await syncAll({ mart: f.mart, runId: 'R1', entity: KR, source, mappings, watermarks: new Map(), today: TODAY, send: () => {}, company: o.company });
  const rows = f.mart.all<Row>('SELECT je_no AS no, posting_date AS date, account_debit AS d, account_credit AS c, amount_krw AS n, description AS t FROM journal_entries ORDER BY rowid').map((r) => ({ ...r }));
  /** 계정마다 차변과 대변에 적힌 금액의 합계 */
  const sums = (side: 'd' | 'c') => Object.fromEntries([...new Set(rows.map((r) => r[side]))].sort().map((a) => [String(a), rows.filter((r) => r[side] === a).reduce((s, r) => s + Number(r.n), 0)]));
  return { mappings, out, rows, debit: sums('d'), credit: sums('c'), told: out.checks.filter((c) => c.table === 'journal_entries'), je: mappings.find((m) => m.target === 'journal_entries') };
}

test('전표번호가 날마다 새로 시작하고 번호를 첫 줄에만 적은 분개장', async () => {
  const f = fixture();
  const x = await load(f, await sheet(`
    전표일자   | 전표번호 | 계정코드 | 계정명     | 차변금액  | 대변금액  | 적요
    2026-12-01 | 1        | 811      | 급여       | 3,000,000 |           | 12월 급여
               |          | 817      | 세금과공과 | 200,000   |           | 국민연금 회사 부담분
               |          | 254      | 예수금     |           | 500,000   | 소득세
               |          | 103      | 보통예금   |           | 2,700,000 | 급여 이체
    2026-12-02 | 1        | 830      | 소모품비   | 50,000    |           | 사무용품
               |          | 101      | 현금       |           | 50,000    | 사무용품
               | 2        | 103      | 보통예금   | 1,100,000 |           | 외상 대금 입금
               |          | 108      | 외상매출금 |           | 1,100,000 | 외상 대금 입금
               |          |          | 합계       | 4,350,000 | 4,350,000 |
  `));
  assert.equal(x.out.error, null);
  assert.deepEqual(x.je!.pair, { entry: ['전표일자', '전표번호'], debit: '차변금액', credit: '대변금액', down: true });
  assert.deepEqual(x.debit, { 103: 1_100_000, 811: 3_000_000, 817: 200_000, 830: 50_000 });
  assert.deepEqual(x.credit, { 101: 50_000, 103: 2_700_000, 108: 1_100_000, 254: 500_000 });
  // 짝이 여럿이면 번호 뒤에 순서를 붙이고, 하나면 그대로 둔다
  assert.deepEqual([...new Set(x.rows.map((r) => String(r.no).split('[')[0]))], ['20261201-1', '20261202-1', '20261202-2']);
  assert.ok(x.rows.filter((r) => String(r.no).startsWith('20261201')).every((r) => /\[\d\]$/.test(String(r.no)) && r.date === '2026-12-01'));
  assert.deepEqual(x.rows.at(-1), { no: '20261202-2', date: '2026-12-02', d: '103', c: '108', n: 1_100_000, t: '외상 대금 입금' });
  // 분개장에 적힌 계정과목으로 계정 이름을 채운다
  assert.deepEqual(f.mart.all<Row>("SELECT account_code AS k, account_name AS v FROM accounts WHERE account_code IN ('811', '103', '108') ORDER BY 1").map((r) => [r.k, r.v]), [['103', '보통예금'], ['108', '외상매출금'], ['811', '급여']]);
  assert.ok(x.told.some((c) => c.detail.includes('분개장 9줄을 전표 3건으로 묶었습니다') && c.detail.includes('합계 줄 1건은 뺐습니다')), JSON.stringify(x.told));
  assert.ok(x.told.some((c) => c.name === '차변과 대변의 합계' && c.status === '통과'));
});

test('취소 전표, 차대가 맞지 않는 전표, 한 줄뿐인 전표도 금액을 잃지 않는다', async () => {
  const f = fixture();
  const x = await load(f, await sheet(`
    전표일자   | 전표번호 | 계정코드 | 계정명     | 차변      | 대변      | 적요
    20261201   | A-1      | 811      | 급여       | -500,000  |           | 급여 취소
    20261201   | A-1      | 103      | 보통예금   |           | -500,000  | 급여 취소
    20261202   | A-2      | 830      | 소모품비   | 70,000    |           | 사무용품
    20261202   | A-2      | 135      | 부가세대급금 | 7,000   |           | 사무용품
    20261202   | A-2      | 253      | 미지급금   |           | 80,000    | 사무용품
    20261202   | A-2      | 830      | 소모품비   | -3,000    |           | 에누리
    20261203   | A-3      | 811      | 급여       | 40,000    |           | 줄 하나가 빠진 전표
    20261204   | A-4      | 811      | 급여       | 0         | 0         | 금액 없음
  `));
  assert.equal(x.out.error, null);
  // 통째로 음수인 전표는 계정을 그대로 두고 금액만 음수다
  assert.deepEqual(x.rows.filter((r) => String(r.no).startsWith('A-1')), [{ no: 'A-1', date: '2026-12-01', d: '811', c: '103', n: -500_000, t: '급여 취소' }]);
  // 섞여 있는 음수는 반대쪽으로 옮겨 짝짓는다. 계정마다 차변에서 대변을 뺀 값은 원천과 같다
  const net = (a: string) => x.rows.filter((r) => String(r.no).startsWith('A-2')).reduce((s, r) => s + (r.d === a ? Number(r.n) : 0) - (r.c === a ? Number(r.n) : 0), 0);
  assert.deepEqual([net('830'), net('135'), net('253')], [67_000, 7_000, -80_000]);
  assert.deepEqual(x.rows.filter((r) => String(r.no).startsWith('A-3')).map((r) => [r.d, r.c, r.n]), [['811', null, 40_000]]);
  assert.ok(!x.rows.some((r) => String(r.no).startsWith('A-4')) && x.told.some((c) => c.detail.includes('금액이 없는 전표 1건은 뺐습니다')));
  const off = x.told.find((c) => c.name === '차변과 대변의 합계')!;
  assert.deepEqual([off.status, /다른 전표가 2건 있습니다\(예: A-2\)/.test(off.detail)], ['주의', true]);
});

test('차변 계정과 대변 계정이 따로 적힌 줄, 한 금액 열에 차대 구분이 있는 줄, 부호로 가른 줄', async () => {
  const t = fixture();
  const T = await load(t, await sheet(`
    기표일     | 전표번호 | 차변계정 | 차변금액 | 대변계정 | 대변금액 | 적요
    2026-12-01 | 11       | 501      | 900      | 251      | 1,000    | 원재료
    2026-12-01 | 11       | 135      | 100      |          |          | 원재료
    2026-12-02 | 12       | 251      | 1,000    | 103      | 1,000    | 지급
  `));
  assert.deepEqual([T.debit, T.credit], [{ 135: 100, 251: 1_000, 501: 900 }, { 103: 1_000, 251: 1_000 }]);

  const s = fixture();
  const S = await load(s, db({ GL_LINE: [
    { DOC_NO: '7001', GL_DATE: '20261201', LINE: 1, ACCT_CD: '53100', ACCT_NM: '접대비', DC: 'D', AMT: 1000, REMARK: '식대' }, { DOC_NO: '7001', GL_DATE: '20261201', LINE: 2, ACCT_CD: '53200', ACCT_NM: '회의비', DC: 'D', AMT: 500, REMARK: '회의' },
    { DOC_NO: '7001', GL_DATE: '20261201', LINE: 3, ACCT_CD: '21300', ACCT_NM: '미지급금', DC: 'C', AMT: 1500, REMARK: '카드' }, { DOC_NO: '7002', GL_DATE: '20261202', LINE: 1, ACCT_CD: '21300', ACCT_NM: '미지급금', DC: 'D', AMT: 1500, REMARK: '결제' },
    { DOC_NO: '7002', GL_DATE: '20261202', LINE: 2, ACCT_CD: '11100', ACCT_NM: '보통예금', DC: 'C', AMT: 1500, REMARK: '결제' }] }));
  assert.deepEqual(S.je!.pair, { entry: ['DOC_NO'], debit: 'AMT', credit: 'AMT', side: { column: 'DC', debit: 'D', credit: 'C' } });
  assert.deepEqual([S.debit, S.credit], [{ 21300: 1_500, 53100: 1_000, 53200: 500 }, { 11100: 1_500, 21300: 1_500 }]);

  const g = fixture();
  const G = await load(g, db({ 'G/L Entry': [
    { 'Posting Date': '2026-12-01', 'Document No.': 'JE#1001', 'G/L Account No.': '6100', Amount: '250.5', Description: 'Office' }, { 'Posting Date': '2026-12-01', 'Document No.': 'JE#1001', 'G/L Account No.': '1000', Amount: '-250.5', Description: 'Office' },
    { 'Posting Date': '2026-12-02', 'Document No.': 'JE#1002', 'G/L Account No.': '6200', Amount: '80', Description: 'Rent' }, { 'Posting Date': '2026-12-02', 'Document No.': 'JE#1002', 'G/L Account No.': '1000', Amount: '-80', Description: 'Rent' }] }));
  assert.deepEqual(G.rows.map((r) => [r.no, r.d, r.c, r.n]), [['JE#1001', '6100', '1000', 250.5], ['JE#1002', '6200', '1000', 80]]);
});

test('한 줄에 차변과 대변이 다 있는 분개장은 묶지 않는다', async () => {
  const f = fixture();
  const x = await load(f, await sheet(`
    전표일자   | 전표번호 | 차변계정 | 대변계정 | 금액  | 적요
    2026-12-01 | 1        | 811      | 103      | 1,000 | 급여
    2026-12-02 | 2        | 830      | 101      | 500   | 비품
  `));
  assert.equal(x.je!.pair, undefined);
  assert.deepEqual(x.rows.map((r) => [r.no, r.d, r.c, r.n]), [['1', '811', '103', 1_000], ['2', '830', '101', 500]]);
});

test('달마다 나뉜 시트를 이어 읽고, 같은 파일을 두 번 넣어도 같다', async () => {
  const f = fixture();
  const month = (m: string, n: number) => sheet(`
    전표일자    | 전표번호 | 계정과목   | 차변금액 | 대변금액 | 적요
    2026-${m}-05 | 1        | 급여       | ${n}     |          | 급여
    2026-${m}-05 | 1        | 복리후생비 | 10       |          | 식대
    2026-${m}-05 | 1        | 보통예금   |          | ${n + 10} | 이체
  `, `분개장_${m}월`);
  const tables = [...await month('11', 100), ...await month('12', 200)];
  const once = await load(f, tables);
  assert.deepEqual([once.debit, once.credit], [{ 급여: 300, 복리후생비: 20 }, { 보통예금: 320 }]);
  assert.deepEqual([...new Set(once.rows.map((r) => String(r.no)))], ['20261105-1[1]', '20261105-1[2]', '20261205-1[1]', '20261205-1[2]']);
  const twice = await load(f, tables, { mappings: once.mappings });
  assert.deepEqual(twice.rows, once.rows);
  assert.equal(twice.out.error, null);
});

test('회사마다 줄이 섞인 DB의 전표 줄은 머리에서 고른 것만 묶고, 뺀 줄을 다른 회사 탓으로 돌리지 않는다', async () => {
  const f = fixture();
  const line = (CD_COMPANY: string, NO_DOCU: string, TP_DRCR: string, CD_ACCT: string, n: number, CD_DOCU = '11') => ({ CD_COMPANY, NO_DOCU, NO_DOLINE: 1, TP_DRCR, CD_ACCT, AM_DR: TP_DRCR === '1' ? n : 0, AM_CR: TP_DRCR === '2' ? n : 0, DT_ACCT: '20261210', DT_WRITE: '20261210', TM_WRITE: '101500', NM_NOTE: '비품', CD_DOCU, ID_WRITE: '1', ID_ACCEPT: '2', YN_REVERSE: 'N', DT_BAN: null, NO_REF: null });
  const x = await load(f, db({
    FI_DOCU: [line('1000', 'F1', '1', '830', 700), line('1000', 'F1', '1', '135', 70), line('1000', 'F1', '2', '253', 770), line('2000', 'F1', '1', '830', 9_999), line('2000', 'F1', '2', '253', 9_999)],
    MA_PARTNER: [{ CD_COMPANY: '1000', CD_PARTNER: '1', LN_PARTNER: '상사', NO_COMPANY: '104-81-27361' }],
  }), { company: '1000' });
  assert.deepEqual(x.je!.pair, { entry: ['NO_DOCU'], debit: 'AM_DR', credit: 'AM_CR', side: { column: 'TP_DRCR', debit: '1', credit: '2' } });
  assert.deepEqual([x.debit, x.credit], [{ 135: 70, 830: 700 }, { 253: 770 }]);
});

test('입금과 출금을 대변과 차변으로 적은 은행 거래는 분개장으로 보지 않는다', async () => {
  const f = fixture();
  const x = await load(f, db({ 'Bank Statement': [
    { 'Transaction No': 'T1', 'Account No': '110-2-777123', 'Transaction Date': '2026-12-01 10:00', Debit: '1,000', Credit: '', Balance: '9,000', Counterparty: 'ACME' },
    { 'Transaction No': 'T2', 'Account No': '110-2-777123', 'Transaction Date': '2026-12-02 11:00', Debit: '', Credit: '500', Balance: '9,500', Counterparty: 'Foo' }] }));
  assert.equal(x.je, undefined);
});

test('새것만 받을 때 고쳐진 전표는 앞에 넣은 짝을 지우고 새로 넣는다', async () => {
  const f = fixture();
  const line = (no: string, day: string, acct: string, dr: number, cr: number) => ({ SLIP_NO: no, GL_DATE: day, ACCT_CD: acct, DR_AMT: dr, CR_AMT: cr, REMARK: '비품' });
  const first = [line('S1', '20261201', '830', 100, 0), line('S1', '20261201', '253', 0, 100), line('S2', '20261202', '811', 50, 0), line('S2', '20261202', '103', 0, 50)];
  const x = await load(f, db({ GL_SLIP: first }));
  assert.deepEqual(x.rows.map((r) => r.no), ['S1', 'S2']);
  const mappings = x.mappings.map((m) => (m.target === 'journal_entries' ? { ...m, mode: 'append' as const, watermarkColumn: 'GL_DATE' } : m));
  // S1에 부가세 줄이 더해져 짝이 둘이 되고, S2는 그대로다
  const y = await load(f, db({ GL_SLIP: [line('S1', '20261201', '830', 100, 0), line('S1', '20261201', '135', 10, 0), line('S1', '20261201', '253', 0, 110), ...first.slice(2)] }), { mappings });
  assert.equal(y.out.error, null);
  assert.deepEqual([y.debit, y.credit], [{ 135: 10, 811: 50, 830: 100 }, { 103: 50, 253: 110 }]);
  // 다시 한 줄짜리로 고쳐지면 짝도 하나로 돌아온다
  const z = await load(f, db({ GL_SLIP: first }), { mappings });
  assert.deepEqual([z.debit, z.credit, z.rows.length], [{ 811: 50, 830: 100 }, { 103: 50, 253: 100 }, 2]);
});

test('이름을 알아볼 수 없는 표도 넣을 곳을 고르면 비슷한 열을 이어 주고, 묶는 것과 푸는 것은 서로 되돌린다', async () => {
  const f = fixture();
  const cols = (m: TableMapping) => Object.fromEntries(Object.entries(m.columns).map(([k, x]) => [k, x.from?.join('+')]));
  const book = db({ 장부: [{ 일자: '2026-12-19', 번호: 'A1', 과목: '830', 구분값: '가', 금액란: 5000, 내용: '연말 정리' }, { 일자: '2026-12-19', 번호: 'A1', 과목: '253', 구분값: '나', 금액란: 5000, 내용: '연말 정리' }] });
  const find = (tables: MemoryTable[], to?: string) => automap(memorySource({ version: '시험', tables: async () => tables }), { entity: KR, only: ['장부'], to });
  assert.deepEqual(await find(book), []);
  const [m] = await find(book, 'journal_entries');
  assert.deepEqual(cols(m), { je_no: '번호', posting_date: '일자', description: '내용' });
  // 번호 열이 없어도 찾은 열만 이어 준다
  const [loose] = await find(db({ 장부: [{ 일자: '2026-12-19', 내용: '연말 정리' }] }), 'journal_entries');
  assert.deepEqual(cols(loose), { posting_date: '일자', description: '내용' });
  // 화면에서 사람이 고른 대로 묶는다
  const paired = pairUp(m, { entry: ['번호'], debit: '금액란', credit: '금액란', side: { column: '구분값', debit: '가', credit: '나' } }, ['과목', '과목'], pairedAmount({ name: '금액란' }, 'KRW'));
  checkMapping(paired);
  const { rows } = await load(f, book, { mappings: [paired] });
  assert.deepEqual(rows, [{ no: 'A1', date: '2026-12-19', d: '830', c: '253', n: 5000, t: '연말 정리' }]);
  assert.deepEqual(cols(pairOff(paired)), cols(m));
  // 묶을 때 정해진 열이 아닌 것을 전표번호나 금액에 넣으면 저장하지 않는다
  for (const [column, from] of [['je_no', '번호'], ['amount_krw', '금액란'], ['account_credit', '차변.과목'], ['description', '짝.금액']]) assert.throws(() => checkMapping({ ...paired, columns: { ...paired.columns, [column]: { from: [from] } } }), /넣을 수 없습니다/, column);
  checkMapping({ ...paired, columns: { ...paired.columns, cleared_date: { from: ['차변.일자'], transform: 'date' } } });
  assert.equal(pairedAmount({ name: '금액란' }, 'VND').transform, 'fx_krw');
  assert.equal(pairedAmount({ name: '금액(천원)' }, 'KRW').factor, 1000);
});

test('분개장 파일을 올려 저장하고 탐지하고 질문한다', async () => {
  const a = testApp({ mode: 'demo' });
  const at = '2026-12-19 23:10';
  const csv = Buffer.from([
    '전표일자,전표번호,입력일시,입력방식,작성자사번,승인자사번,계정코드,계정명,차변금액,대변금액,적요',
    ...[['A1', '830', '소모품비', '40000000', ''], ['A1', '135', '부가세대급금', '4000000', ''], ['A1', '811', '급여', '16000000', ''], ['A1', '253', '미지급금', '', '60000000'],
      ['A2', '830', '소모품비', '7000000', ''], ['A2', '253', '미지급금', '', '7000000'], ['A3', '811', '급여', '30000000', ''], ['A3', '103', '보통예금', '', '20000000'], ['A3', '254', '예수금', '', '10000000']]
      .map(([no, ...x]) => ['2026-12-19', no, at, '수기', 'E1', 'E2', ...x, '연말 정리'].join(',')),
  ].join('\n'));
  a.add('employees', { emp_id: 'E1', emp_name: '김지후' }, { emp_id: 'E2', emp_name: '박서윤' });
  a.sys.run("INSERT INTO pool_items (entity_code, risk_id) VALUES ('KR10', 'R-R2R-01')");
  const id = (await a.call('admin', 'POST', '/api/connectors/upload', { entity_code: 'KR10', name: '분개장', files: [{ name: '분개장_12월.csv', data: csv.toString('base64') }] })).json.id;
  const path = `/api/connectors/${id}`;
  const maps: TableMapping[] = (await a.call('admin', 'POST', `${path}/automap`, {})).json;
  const je = maps.find((m) => m.target === 'journal_entries')!;
  assert.deepEqual(je.pair, { entry: ['전표번호'], debit: '차변금액', credit: '대변금액' });
  const bad = async (m: Partial<TableMapping>) => { const r = await a.call('admin', 'PUT', `${path}/mappings`, { mappings: [{ ...je, ...m }] }); return [r.status, r.json.error?.message ?? '']; };
  assert.match(String((await bad({ pair: undefined })).join()), /^400,.*차변 줄과 대변 줄을 묶을 때만/);
  assert.match(String((await bad({ mode: 'append', watermarkColumn: '적요' })).join()), /^400,.*전표일자나 전표번호만/);
  assert.match(String((await bad({ mode: 'append', watermarkColumn: '전표일자', pair: { ...je.pair!, down: true } })).join()), /^400,.*첫 줄에만/);
  assert.match(String((await bad({ pair: { ...je.pair!, side: { column: '적요', debit: '차', credit: '차' } } })).join()), /^400,.*서로 다르게/);
  const saved = await a.call('admin', 'PUT', `${path}/mappings`, { mappings: maps });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.deepEqual(saved.json.mappings.find((m: TableMapping) => m.target === 'journal_entries').pair, je.pair);
  const view = (await a.call('admin', 'POST', `${path}/preview`, { mapping: je })).json;
  assert.ok(view.rows.length >= 6 && view.rows.some((r: unknown[]) => r.includes('A1[1]')), JSON.stringify(view));
  const run = (await a.lines('admin', 'POST', `${path}/sync`, {})).events.at(-1);
  assert.equal(run.run?.error, null, JSON.stringify(run));

  // 전표 셋이 다섯 행이 넘게 나뉘어도 알림은 전표마다 하나다
  const alerts = () => a.mart.all<Row>("SELECT alert_id, ref_id, amount_krw, status FROM risk_alerts WHERE indicator_id = 'R2R-01' ORDER BY ref_id").map((r) => [r.ref_id, r.amount_krw, r.status]);
  assert.deepEqual(alerts(), [['A1[1]', 60_000_000, '신규'], ['A3[1]', 30_000_000, '신규']]);
  // 짝의 순서가 바뀌거나 한 줄짜리로 고쳐져도 같은 알림이 이어진다
  a.mart.run("DELETE FROM journal_entries WHERE je_no LIKE 'A1%'");
  a.add('journal_entries', { je_no: 'A1', posting_date: '2026-12-19', entry_at: `${at}:00`, source: '수기', created_by: 'E1', approved_by: 'E2', account_debit: '830', account_credit: '253', amount_krw: 55_000_000, description: '연말 정리' });
  await a.ctx.detect({ trigger: '직접 실행' });
  assert.deepEqual(alerts(), [['A1', 55_000_000, '신규'], ['A3[1]', 30_000_000, '신규']]);
  const alert = a.mart.get<{ id: string }>("SELECT alert_id AS id FROM risk_alerts WHERE ref_id = 'A3[1]'")!.id;
  const detail = (await a.call('admin', 'GET', `/api/alerts/${alert}`)).json;
  assert.ok(detail.records.some((b: { label: string; ref_id: string }) => b.label === '같은 전표의 다른 줄' && b.ref_id === 'A3[2]'), JSON.stringify(detail.records.map((b: { label: string }) => b.label)));

  // 질문의 건수와 건별 금액도 전표로 센다
  const ask = async (question: string) => (await a.lines('admin', 'POST', '/api/ask', { question, threadId: null })).events.at(-1).turn;
  const many = await ask('이번 달 수기 전표 몇 건이야');
  assert.equal(many.data.result.rows[0].at(-1), 3, many.data.sql);
  // 한 줄에 적힌 금액이 아니라 전표의 합계로 견준다
  const big = await ask('이번 달 2천만 원 넘는 수기 전표 보여줘');
  assert.match(big.answer, /모두 2건이고, 전표금액을 모두 더하면 8,500만 원입니다\. 전표 합계가 가장 큰 것은 .* 5,500만 원/, big.answer);
  assert.deepEqual(big.data.result.rows.map((r: unknown[]) => r.at(-1)), ['A1', 'A3[1]', 'A3[2]'], big.data.sql);
  const top = await ask('이번 달 가장 큰 전표 2건');
  assert.deepEqual(top.data.result.rows.map((r: unknown[]) => r.at(-1)), ['A1', 'A3[1]', 'A3[2]'], top.data.sql);
  assert.match(top.answer, /계정의 짝마다 한 줄/);
  const mean = await ask('이번 달 전표 한 건당 평균 금액');
  assert.equal(Math.round(Number(mean.data.result.rows[0][0])), Math.round(92_000_000 / 3), mean.data.sql);
  // 전표 하나에 계정이 여럿이라, 계정마다 센 건수를 더해 전체라고 하지 않는다
  const by = await ask('이번 달 계정별 전표 건수');
  assert.match(by.answer, /전체로 보면 3건입니다/, by.answer);
  const pay = await ask('이번 달 2천만 원 넘는 급여 계정 전표 보여줘');
  assert.match(pay.answer, /모두 1건이고, 전표금액을 모두 더하면 3,000만 원/, pay.answer);
  const night = await ask('이번 달 휴일이나 심야에 손으로 넣은 전표 보여줘');
  assert.match(night.answer, /확인이 필요한 건은 2건이고, 전표 금액을 모두 더하면 8,500만 원/, night.answer);
});

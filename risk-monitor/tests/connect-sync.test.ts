// 자동 매핑과 수집: 회사 섞임, 되돌리기, 증분, 점검
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TODAY, fixture } from './helpers/fixture.ts';
import type { Fixture } from './helpers/fixture.ts';
import { memorySource, sampleOf } from '../src/core/connect/memory.ts';
import { automap } from '../src/core/connect/automap.ts';
import { syncAll } from '../src/core/connect/sync.ts';
import type { Tally, Watermark } from '../src/core/connect/sync.ts';
import { checkMapping } from '../src/core/services/connectors.ts';
import type { SourceConnection, SourceRow, TableMapping } from '../src/core/connect/types.ts';

const KR10 = { entity_code: 'KR10', currency: 'KRW', timezone: 'Asia/Seoul', country: 'KR' };
const source = (tables: Record<string, SourceRow[]>): SourceConnection => memorySource({
  version: '시험', tables: async () => Object.entries(tables).map(([name, rows]) => ({ name, kind: 'table' as const, rows, columns: [...new Set(rows.flatMap((r) => Object.keys(r)))].map((c) => ({ name: c, type: 'text', sample: sampleOf(rows, c) })) })),
});
const sync = (f: Fixture, s: SourceConnection, mappings: TableMapping[], watermarks = new Map<string, Watermark>()) => syncAll({ mart: f.mart, runId: 'R1', entity: KR10, source: s, mappings, watermarks, today: TODAY, send: () => {} });
const vendors = (f: Fixture, entity = 'KR10') => f.mart.all<{ vendor_id: string; vendor_name: string }>('SELECT vendor_id, vendor_name FROM vendors WHERE entity_code = :entity ORDER BY vendor_id', { entity }).map((r) => ({ ...r }));

const LFA1 = [{ LIFNR: '0000000101', NAME1: '한빛정밀', LAND1: 'KR', STCD2: '1048127361' }, { LIFNR: '0000000102', NAME1: '대성부품', LAND1: 'KR', STCD2: '2208183676' }];
const LFB1 = [{ LIFNR: '0000000101', BUKRS: '1000' }, { LIFNR: '0000000102', BUKRS: '2000' }];
const LFBK = [{ LIFNR: '0000000101', BANKL: '004', BANKN: '12345678901', KOINH: '한빛정밀' }];

test('여러 회사가 섞인 SAP 표는 회사 코드로 걸러 이 법인 것만 넣는다', async () => {
  const f = fixture();
  f.add('vendors', { entity_code: 'KR10', vendor_id: 'OLD', vendor_name: '옛 거래처' }, { entity_code: 'KR30', vendor_id: 'V9', vendor_name: '건설 거래처' });
  const s = source({ LFA1, LFB1, LFBK, CSKS: [{ BUKRS: '1000', KOSTL: '0000004100' }, { BUKRS: '2000', KOSTL: '0000009100' }] });
  const mappings = await automap(s, { entity: KR10, company: '1000' });
  assert.deepEqual(mappings.map((m) => [m.target, m.origin]), [['departments', 'SAP 표준'], ['vendors', 'SAP 표준']]);
  const out = await sync(f, s, mappings);
  assert.equal(out.error, null);
  assert.deepEqual(vendors(f), [{ vendor_id: '101', vendor_name: '한빛정밀' }]);
  assert.deepEqual(vendors(f, 'KR30'), [{ vendor_id: 'V9', vendor_name: '건설 거래처' }]);

  // 표 하나만 골라 이어도 회사 코드가 있는 표를 찾아 함께 거른다
  assert.deepEqual(await automap(s, { entity: KR10, company: '1000', only: ['LFA1'] }), mappings.filter((m) => m.target === 'vendors'));

  // 회사 코드를 적지 않으면 어느 회사 것인지 알 수 없으므로 넣지 않는다
  const all = await automap(s, { entity: KR10 });
  const mixed = await sync(f, s, all);
  assert.equal(mixed.status, '실패');
  assert.match(mixed.checks.find((c) => c.status === '실패')!.detail, /회사 코드/);
  assert.deepEqual(vendors(f), [{ vendor_id: '101', vendor_name: '한빛정밀' }]);
});

const byName = (rows: SourceRow[]): Record<string, SourceRow[]> => ({ 거래처목록: rows });
const simple: TableMapping = { target: 'vendors', source: '거래처목록', mode: 'replace', enabled: true, columns: { vendor_id: { from: ['코드'] }, vendor_name: { from: ['이름'] }, created_date: { from: ['등록일'] } } };

test('이름만 보고 잇는다', async () => {
  const s = source({ 거래처마스터: [{ 거래처코드: 'A1', 거래처명: '한빛', 사업자등록번호: '104-81-27361', 계좌번호: '123-45', 등록일자: '2026-01-02' }], TB_LOG: [{ seq: 1, msg: 'x' }] });
  const [m, ...rest] = await automap(s, { entity: KR10 });
  assert.equal(rest.length, 0);
  assert.deepEqual([m.target, m.origin, m.columns.vendor_id.from, m.columns.vendor_name.from, m.columns.biz_no.from, m.columns.bank_account.from, m.columns.created_date.from], ['vendors', '이름 비교', ['거래처코드'], ['거래처명'], ['사업자등록번호'], ['계좌번호'], ['등록일자']]);
});

test('파일 이름이 어느 표와 닮았어도 열이 훨씬 잘 맞는 표로 잇는다', async () => {
  const used = [{ 카드번호: '5525-1111-2222-3333', 사용일시: '2026-12-03 12:10', 가맹점: '달빛초밥', 업종: '일반음식점', 이용금액: '58500', 통화: 'KRW', 사번: 'E1010', 승인번호: '38475610' }, { 카드번호: '5525-1111-2222-3333', 사용일시: '2026-12-05 23:41', 가맹점: '새벽포차', 업종: '유흥주점', 이용금액: '150000', 통화: 'KRW', 사번: 'E1010', 승인번호: '38475611' }];
  const owned = [{ 카드번호: '5525-1111-2222-3333', 사번: 'E1010', 카드구분: '개인형', 월한도: '3000000', 상태: '정상', 발급일: '2025-01-02' }, { 카드번호: '5525-1111-2222-4444', 사번: 'E1011', 카드구분: '공용', 월한도: '5000000', 상태: '정상', 발급일: '2025-02-02' }];
  const targets = async (name: string, rows: SourceRow[]) => (await automap(source({ [name]: rows }), { entity: KR10 })).map((m) => m.target);
  for (const name of ['법인카드_12월', '법인카드', '카드', '카드사용내역', '12월']) assert.deepEqual(await targets(name, used), ['card_transactions'], name);
  for (const name of ['법인카드', '카드목록']) assert.deepEqual(await targets(name, owned), ['cards'], name);

  // 두 건이 모두 들어간다. 카드 목록으로 읽으면 같은 카드라 한 건으로 줄어든다
  const f = fixture();
  f.add('employees', { entity_code: 'KR10', emp_id: 'E1010', emp_name: '홍길동' });
  const s = source({ 법인카드_12월: used });
  const out = await sync(f, s, await automap(s, { entity: KR10 }));
  assert.equal(out.error, null);
  assert.equal(f.mart.get<{ n: number }>("SELECT count(*) AS n FROM card_transactions WHERE entity_code = 'KR10'")?.n, 2);
});

test('도중에 실패하면 이미 읽은 표도 넣지 않는다', async () => {
  const f = fixture();
  f.add('vendors', { vendor_id: 'OLD', vendor_name: '옛 거래처' });
  const good = source(byName([{ 코드: 'A', 이름: '가', 등록일: '2026-01-01' }]));
  const broken: SourceConnection = { ...good, count: async () => null, async* read(name, o) { if (name === '사용자') { yield [{ 아이디: 'U1' }]; throw new Error('끊김'); } yield* good.read(name, o); } };
  const out = await sync(f, broken, [simple, { target: 'customers', source: '사용자', mode: 'replace', enabled: true, columns: { customer_id: { from: ['아이디'] }, customer_name: { from: ['아이디'] } } }]);
  assert.equal(out.status, '실패');
  assert.ok(out.error);
  assert.deepEqual(vendors(f), [{ vendor_id: 'OLD', vendor_name: '옛 거래처' }]);
  assert.equal(f.mart.get<{ n: number }>("SELECT count(*) AS n FROM sqlite_temp_schema WHERE name LIKE 'stage%'")!.n, 0, '임시 표를 지운다');
});

test('점검에 걸리면 기존 자료를 지킨다', async () => {
  const f = fixture();
  f.add('vendors', { vendor_id: 'OLD', vendor_name: '옛 거래처' });
  for (const [why, rows] of [['빈 원천', []], ['필수 값 없음', Array.from({ length: 10 }, (_, i) => ({ 코드: null, 이름: `이름${i}`, 등록일: null }))], ['열쇠 겹침', Array.from({ length: 10 }, (_, i) => ({ 코드: 'A', 이름: `이름${i}`, 등록일: null }))]] as [string, SourceRow[]][]) {
    const s = source({ 거래처목록: rows.length ? rows : [{ 코드: 'x', 이름: 'x', 등록일: 'x' }] });
    const out = await sync(f, rows.length ? s : { ...s, count: async () => 0, async* read() {} }, [simple]);
    assert.equal(out.status, '실패', why);
    assert.deepEqual(vendors(f), [{ vendor_id: 'OLD', vendor_name: '옛 거래처' }], why);
    assert.ok(!/→|!/.test(out.checks.map((c) => c.detail).join()), why);
  }
});

test('읽지 못한 날짜는 비우고 주의로 알린다', async () => {
  const f = fixture();
  const out = await sync(f, source(byName([{ 코드: 'A', 이름: '가', 등록일: '모름' }, { 코드: 'B', 이름: '나', 등록일: '2026.3.1' }])), [simple]);
  assert.equal(out.status, '주의');
  assert.equal(out.error, null);
  assert.match(out.checks.map((c) => c.detail).join(' '), /'모름'/);
  assert.equal(f.mart.get<{ d: string }>("SELECT created_date AS d FROM vendors WHERE vendor_id = 'B'")!.d, '2026-03-01');
});

test('증분 수집은 기준값부터 읽고, 고친 행은 바꾸며 옛 행은 지우지 않는다', async () => {
  const f = fixture();
  const m: TableMapping = { target: 'payments', source: 'PAY', mode: 'append', watermarkColumn: 'UPDATED', enabled: true, columns: { payment_id: { from: ['ID'] }, vendor_id: { value: 'V1' }, paid_at: { from: ['UPDATED'] }, amount: { from: ['AMT'] }, currency: { value: 'KRW' }, amount_krw: { from: ['AMT'] } } };
  const list = () => f.mart.all<{ payment_id: string; amount: number }>('SELECT payment_id, amount FROM payments ORDER BY payment_id').map((r) => `${r.payment_id}:${r.amount}`);
  const marks = new Map<string, Watermark>();
  const first = await sync(f, source({ PAY: [{ ID: 'P1', UPDATED: '2026-12-01 10:00:00', AMT: '100' }, { ID: 'P2', UPDATED: '2026-12-02 10:00:00', AMT: '200' }] }), [m], marks);
  assert.equal(first.error, null);
  for (const [k, v] of first.watermarks) marks.set(k, v);
  const second = await sync(f, source({ PAY: [{ ID: 'P0', UPDATED: '2026-11-01 10:00:00', AMT: '1' }, { ID: 'P2', UPDATED: '2026-12-02 10:00:00', AMT: '250' }, { ID: 'P3', UPDATED: '2026-12-03 10:00:00', AMT: '300' }] }), [m], marks);
  assert.equal(second.error, null);
  assert.equal(second.tables[0].read, 2);
  assert.deepEqual(list(), ['P1:100', 'P2:250', 'P3:300']);
  for (const [k, v] of second.watermarks) marks.set(k, v);
  // 새 자료가 없는 날도 실패가 아니다
  const third = await sync(f, source({ PAY: [{ ID: 'P0', UPDATED: '2026-11-01 10:00:00', AMT: '1' }] }), [m], marks);
  assert.equal(third.error, null);
  assert.deepEqual(list(), ['P1:100', 'P2:250', 'P3:300']);
});

test('기준값은 글자 순서가 아니라 날짜와 번호의 앞뒤로 견주고, 합계 줄에서는 뽑지 않는다', async () => {
  const cases: [string, string[], string[], string][] = [
    ['2026/12/2 모양', ['2026/12/1', '2026/12/2'], ['2026/12/2', '2026/12/10'], '2026-12-10'],
    ['달이 한 자리', ['2026-9-29', '2026-9-30'], ['2026-9-30', '2026-10-01'], '2026-10-01'],
    ['점으로 나눈 날짜', ['2026.12.01', '2026.12.02'], ['2026.12.02', '2026.12.10'], '2026-12-10'],
    ['번호의 자릿수가 늘어남', ['P8', 'P9'], ['P9', 'P10'], 'P10'],
    ['숫자 번호', ['8', '9'], ['9', '10'], '10'],
  ];
  for (const [name, one, two, last] of cases) {
    const f = fixture();
    const m: TableMapping = { target: 'payments', source: 'PAY', mode: 'append', watermarkColumn: 'KEY', enabled: true, columns: { payment_id: { from: ['ID'] }, paid_at: { value: '2026-12-01' }, amount_krw: { from: ['AMT'] } } };
    const rows = (keys: string[], from: number) => keys.map((KEY, i) => ({ ID: `A${from + i}`, KEY, AMT: '100' }));
    const marks = new Map<string, Watermark>((await sync(f, source({ PAY: [...rows(one, 1), { ID: '합계', KEY: '합계', AMT: '200' }] }), [m])).watermarks);
    // 기준값과 같은 것까지 다시 읽어야 같은 날 뒤늦게 들어온 거래를 놓치지 않는다
    const next = await sync(f, source({ PAY: [...rows(one, 1).slice(0, 1), ...rows(two, 2)] }), [m], marks);
    assert.deepEqual([next.error, next.tables[0].read, next.watermarks.get('payments'), f.mart.get<{ n: number }>('SELECT count(*) AS n FROM payments')!.n], [null, 2, last, 3], name);
  }
  // 예전에 합계 줄에서 잘못 적힌 기준값은 버리고 처음부터 다시 받는다
  const f = fixture();
  const m: TableMapping = { target: 'payments', source: 'PAY', mode: 'append', watermarkColumn: 'KEY', enabled: true, columns: { payment_id: { from: ['ID'] }, paid_at: { from: ['KEY'] }, amount_krw: { from: ['AMT'] } } };
  assert.equal((await sync(f, source({ PAY: [{ ID: 'P1', KEY: '2026-12-01', AMT: '1' }] }), [m], new Map([['payments', '합계']]))).tables[0].read, 1);
});

test('원천이 번호를 글자로 견주면, 자릿수가 늘 때 새 자료를 놓치는 열로는 가려내지 못하게 한다', async () => {
  const m: TableMapping = { target: 'payments', source: 'PAY', mode: 'append', watermarkColumn: 'ID', enabled: true, columns: { payment_id: { from: ['ID'] }, paid_at: { value: '2026-12-01' }, amount_krw: { from: ['AMT'] } } };
  const text = (ids: string[]): SourceConnection => ({ ...source({ PAY: ids.map((ID) => ({ ID, AMT: '1' })) }), textOrder: true });
  assert.match((await sync(fixture(), text(['P8', 'P9']), [m])).error ?? '', /자릿수가 늘어나면 앞뒤가 뒤바뀌어/);
  for (const ids of [['P0008', 'P0009'], ['2026-12-01', '2026-12-02'], ['4900000001', '4900000002']]) assert.equal((await sync(fixture(), text(ids), [m])).error, null, ids[0]);
});

test('수집할 수 없는 매핑을 고쳐 쓸 수 있는 말로 거절한다', () => {
  assert.doesNotThrow(() => checkMapping(simple));
  assert.throws(() => checkMapping({ ...simple, target: 'sqlite_schema' }), /수집할 수 없는 표/);
  assert.throws(() => checkMapping({ ...simple, columns: { ...simple.columns, 'x"; DROP TABLE vendors': { value: 1 } } }), /열이 없습니다/);
  assert.throws(() => checkMapping({ ...simple, columns: { vendor_name: { from: ['이름'] } } }), /에 넣을 열 가운데 .+가 비어 있습니다/);
  assert.throws(() => checkMapping({ ...simple, mode: 'append' }), /새것을 가려낼 열/);
});

test('카드사 자료에 사용자가 없으면 카드 대장에서 찾고, 공용 카드는 비워 둔다', async () => {
  const f = fixture();
  f.add('cards', { card_id: 'C1', emp_id: 'E7', card_type: '개인형' }, { card_id: 'C2', emp_id: 'E8', card_type: '공용' });
  const uses = [{ no: '1', card: 'C1', emp: null }, { no: '2', card: 'C2', emp: null }, { no: '3', card: 'C1', emp: 'E9' }, { no: '4', card: '모르는 카드', emp: '' }].map((r) => ({ ...r, at: '2026-12-01 12:10:00', shop: '한밭식당', krw: 12000 }));
  const out = await sync(f, source({ 승인내역: uses }), [{ target: 'card_transactions', source: '승인내역', mode: 'replace', enabled: true, columns: { txn_id: { from: ['no'] }, card_id: { from: ['card'] }, emp_id: { from: ['emp'] }, used_at: { from: ['at'] }, merchant_name: { from: ['shop'] }, amount: { from: ['krw'] }, currency: { from: [], value: 'KRW' }, amount_krw: { from: ['krw'] } } }]);
  assert.equal(out.error, null);
  assert.deepEqual(f.mart.all<{ emp_id: string | null }>('SELECT emp_id FROM card_transactions ORDER BY txn_id').map((r) => r.emp_id || null), ['E7', null, 'E9', null]);
});

test('거래일로 새것을 가려내다 앞 날짜로 늦게 들어온 자료를 놓치면 몇 건인지 알리고, 처음부터 다시 받으면 들어온다', async () => {
  const f = fixture();
  const m: TableMapping = { target: 'payments', source: 'PAY', mode: 'append', watermarkColumn: 'PAID', enabled: true, columns: { payment_id: { from: ['ID'] }, paid_at: { from: ['PAID'] }, amount: { from: ['AMT'] }, currency: { value: 'KRW' }, amount_krw: { from: ['AMT'] } } };
  let marks = new Map<string, Watermark>();
  let tallies: Map<string, Tally> = new Map();
  const run = async (days: [string, string][], full = false) => {
    const out = await syncAll({ mart: f.mart, runId: 'R1', entity: KR10, source: source({ PAY: days.map(([ID, PAID]) => ({ ID, PAID, AMT: '100' })) }), mappings: [m], watermarks: marks, tallies, full, today: TODAY, send: () => {} });
    [marks, tallies] = [out.watermarks, out.tallies];
    return { out, ids: f.mart.all<{ payment_id: string }>('SELECT payment_id FROM payments ORDER BY payment_id').map((r) => r.payment_id).join(' '), missed: out.checks.filter((c) => c.name === '놓친 자료') };
  };
  const base: [string, string][] = [['P1', '2026-11-28'], ['P2', '2026-12-01'], ['P3', '2026-12-02']];
  assert.deepEqual((await run(base)).out.status, '완료');
  assert.deepEqual(tallies.get('payments'), { total: 3, tail: 1, missed: 0 });
  // 같은 날 뒤늦게 들어온 것(P4)과 새것(P5)은 읽고, 앞 달 날짜로 들어온 것(L1, L2)은 읽지 못한다
  const late: [string, string][] = [...base, ['P4', '2026-12-02'], ['P5', '2026-12-03'], ['L1', '2026-11-30'], ['L2', '2026-11-30']];
  const second = await run(late);
  assert.deepEqual([second.out.status, second.ids, second.missed.map((c) => [c.status, c.ask])], ['주의', 'P1 P2 P3 P4 P5', [['주의', 'full']]]);
  assert.match(second.missed[0].detail, /읽지 못한 자료가 2건 있습니다/);
  // 다시 받을 때까지 잊지 않고 알린다
  assert.match((await run([...late, ['P6', '2026-12-04']])).missed[0].detail, /2건/);
  const all = await run([...late, ['P6', '2026-12-04']], true);
  assert.deepEqual([all.out.status, all.ids, all.missed], ['완료', 'L1 L2 P1 P2 P3 P4 P5 P6', []]);
  assert.deepEqual((await run([...late, ['P6', '2026-12-04']])).missed, []);
});

test('처음부터 다시 받으면 원천에서 지운 자료는 빠지고, 원천이 더는 주지 않는 앞 기간의 자료는 남는다', async () => {
  const f = fixture();
  const m: TableMapping = { target: 'payments', source: 'PAY', mode: 'append', watermarkColumn: 'PAID', enabled: true, columns: { payment_id: { from: ['ID'] }, paid_at: { from: ['PAID'] }, amount: { from: ['AMT'] }, currency: { value: 'KRW' }, amount_krw: { from: ['AMT'] } } };
  const run = (days: [string, string][], watermarks = new Map<string, Watermark>(), full = false) => syncAll({ mart: f.mart, runId: 'R1', entity: KR10, source: source({ PAY: days.map(([ID, PAID]) => ({ ID, PAID, AMT: '100' })) }), mappings: [m], watermarks, full, today: TODAY, send: () => {} });
  const year = Array.from({ length: 12 }, (_, i): [string, string] => [`P${String(i + 1).padStart(2, '0')}`, `2026-${String(i + 1).padStart(2, '0')}-05`]);
  const first = await run(year);
  // 원천은 이제 7월부터만 주고, 9월 것 하나를 지웠다
  const again = await run(year.filter(([id]) => id > 'P06' && id !== 'P09'), first.watermarks, true);
  assert.equal(again.error, null);
  assert.equal(f.mart.all<{ payment_id: string }>('SELECT payment_id FROM payments ORDER BY payment_id').map((r) => r.payment_id).join(' '), 'P01 P02 P03 P04 P05 P06 P07 P08 P10 P11 P12');
});

test('새것을 가려낼 열은 고친 시각이나 입력 시각을 먼저 고르고, 없으면 거래일을 고른다', async () => {
  const row = { 지급번호: 'P1', 지급일자: '2026-12-01', 예금주: '한빛정밀', 지급금액: '100', 입금계좌: '110-123' };
  const pick = async (more: SourceRow, nullable?: boolean) => {
    const s = source({ 지급내역: [{ ...row, ...more }, { ...row, 지급번호: 'P2', ...more }] });
    const [m] = await automap({ ...s, columns: async (t) => (await s.columns(t)).map((c) => (nullable == null ? c : { ...c, nullable })) }, { entity: KR10 });
    return m.watermarkColumn;
  };
  assert.deepEqual([await pick({}), await pick({ 입력일시: '2026-12-01 10:00:00' }), await pick({ updated_at: '2026-12-01 10:00:00' }), await pick({ updated_at: '2026-12-01 10:00:00' }, false)], ['지급일자', '입력일시', '지급일자', 'updated_at']);
  // 앞뒤를 견줄 수 없는 날짜로는 가려내지 않는다
  assert.equal(await pick({ 입력일시: '01/02/26 10:00' }), '지급일자');
});

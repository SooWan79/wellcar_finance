// 실제 회사의 자료로 붙였을 때 틀리던 것: 함께 채우는 표, 현지 통화, 환율과 금액 단위, 빠진 열, 모르는 값
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TODAY, fixture } from './helpers/fixture.ts';
import type { Fixture } from './helpers/fixture.ts';
import { testApp } from './helpers/app.ts';
import type { TestApp } from './helpers/app.ts';
import { memorySource, sampleOf } from '../src/core/connect/memory.ts';
import { ofCompany } from '../src/core/connect/company.ts';
import { automap } from '../src/core/connect/automap.ts';
import { CLOCK } from '../src/core/connect/checks.ts';
import { columnNeeds, usedColumns } from '../src/core/connect/needs.ts';
import { syncAll } from '../src/core/connect/sync.ts';
import type { SyncInput } from '../src/core/connect/sync.ts';
import { SOURCE_TABLES, TABLES } from '../src/core/dict/tables.ts';
import { INDICATOR } from '../src/core/detect/catalog.ts';
import { ALL_RULES } from '../src/core/detect/rules/index.ts';
import type { ConnectorDrivers, SourceConnection, SourceRow, TableMapping } from '../src/core/connect/types.ts';
import { problems, review } from '../src/web/pages/connect/data.ts';

const KR = { entity_code: 'KR10', currency: 'KRW', timezone: 'Asia/Seoul', country: 'KR' };
const VN = { entity_code: 'VN11', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', country: 'VN' };
const source = (tables: Record<string, SourceRow[]>): SourceConnection => memorySource({
  version: '시험', tables: async () => Object.entries(tables).map(([name, rows]) => ({ name, kind: 'table' as const, rows, columns: [...new Set(rows.flatMap((r) => Object.keys(r)))].map((c) => ({ name: c, type: 'text', sample: sampleOf(rows, c) })) })),
});
const run = (f: Fixture, s: SourceConnection, mappings: TableMapping[], o: Partial<SyncInput> = {}) => syncAll({ mart: f.mart, runId: 'R1', entity: KR, source: s, mappings, watermarks: new Map(), today: TODAY, send: () => {}, ...o });
const auto = async (f: Fixture, tables: Record<string, SourceRow[]>, entity = KR, o: Partial<SyncInput> = {}) => {
  const s = source(tables);
  const mappings = await automap(s, { entity });
  return { mappings, col: (t: string, c: string) => mappings.find((m) => m.target === t)?.columns[c], out: await run(f, s, mappings, { entity, ...o }) };
};
const cols = (m: TableMapping): Record<string, string | undefined> => Object.fromEntries(Object.entries(m.columns).map(([k, v]) => [k, v.from?.join('+')]));

// ───────────── 두 연결이 한 표를 함께 채운다 ─────────────

const vendorsFile = (n: number, p = 'V') => Buffer.from(`거래처코드,거래처명\n${Array.from({ length: n }, (_, i) => `${p}${i},상사${i}`).join('\n')}`).toString('base64');
async function upload(a: TestApp, name: string, file: string, id?: string): Promise<string> {
  const c = (await a.call('admin', 'POST', '/api/connectors/upload', { entity_code: 'KR10', name, ...(id ? { id } : {}), files: [{ name: '거래처.csv', data: file }] })).json;
  if (!id) await a.call('admin', 'PUT', `/api/connectors/${c.id}/mappings`, { mappings: (await a.call('admin', 'POST', `/api/connectors/${c.id}/automap`, {})).json });
  return c.id;
}
const collect = async (a: TestApp, id: string, body = {}) => (await a.lines('admin', 'POST', `/api/connectors/${id}/sync`, body)).events.at(-1).run;
const count = (a: TestApp): number => a.mart.get<{ n: number }>('SELECT count(*) AS n FROM vendors')!.n;

test('연결이 둘이면 서로가 넣은 행을 지우지도 덮어쓰지도 않는다', async () => {
  const a = testApp();
  const main = await upload(a, '본사 장부', vendorsFile(120));
  assert.equal((await collect(a, main)).status, '완료');
  const plant = await upload(a, '공장 장부', vendorsFile(1, 'Z'));
  assert.equal((await collect(a, plant)).status, '완료');
  assert.equal(count(a), 121);
  assert.equal((await collect(a, main)).status, '완료');
  assert.equal(count(a), 121);
  assert.deepEqual([main, plant].map((id) => a.sys.get<{ id: string }>('SELECT id FROM connectors WHERE id = :id', { id })?.id === id), [true, true]);
  assert.equal((await a.call('admin', 'GET', `/api/connectors/${plant}`)).json.connector.rows, 1, '연결마다 제가 넣은 행만 센다');

  // 번호가 겹치면 멈추고 어느 연결과 몇 건이 겹치는지 알린다
  const same = await upload(a, '겹치는 장부', vendorsFile(5));
  const bad = await collect(a, same);
  assert.equal(bad.status, '실패');
  assert.match(bad.error, /'본사 장부' 연결이 넣은 자료와 거래처코드가 같은 것이 5건/);
  assert.equal(count(a), 121);
  const maps = (await a.call('admin', 'GET', `/api/connectors/${same}`)).json.mappings as TableMapping[];
  assert.deepEqual((await a.call('admin', 'POST', `/api/connectors/${same}/review`, { mappings: maps })).json.shared, { vendors: ['본사 장부', '공장 장부'] });
  maps[0].columns.vendor_id.prefix = 'P-';
  await a.call('admin', 'PUT', `/api/connectors/${same}/mappings`, { mappings: maps });
  assert.equal((await collect(a, same)).status, '완료');
  assert.equal(count(a), 126);

  // 지운 연결이 넣은 행은 주인이 없으므로 다음 수집이 치운다
  await a.call('admin', 'DELETE', `/api/connectors/${plant}`);
  await collect(a, main);
  assert.equal(count(a), 125);
});

test('넣어 둔 자료가 크게 줄면 멈추고, 사람이 확인하면 바꾼다', async () => {
  const a = testApp();
  const id = await upload(a, '본사 장부', vendorsFile(120));
  await collect(a, id);
  await upload(a, '본사 장부', vendorsFile(3), id);
  const bad = await collect(a, id);
  assert.deepEqual([bad.status, count(a), bad.checks.find((c: { status: string }) => c.status === '실패').ask], ['실패', 120, 'drop']);
  assert.equal((await collect(a, id, { allowDrop: true })).status, '주의');
  assert.equal(count(a), 3);
  assert.match(a.sys.get<{ detail: string }>("SELECT detail FROM audit_log WHERE action = '자료 수집' ORDER BY rowid DESC")!.detail, /줄어든 자료로 바꿈/);
  // 자료가 적을 때는 늘고 주는 것이 흔해 묻지 않는다
  await upload(a, '본사 장부', Buffer.from('거래처코드,거래처명\nV0,상사').toString('base64'), id);
  assert.notEqual((await collect(a, id)).status, '실패');
});

test('어느 연결이 넣었는지 적는 열은 사전에 없다', () => {
  assert.ok(!TABLES.some((t) => t.columns.some((c) => c.name === '_src')));
  const f = fixture();
  for (const t of SOURCE_TABLES) assert.ok(f.mart.all<{ name: string }>(`PRAGMA table_info(${t.name})`).some((c) => c.name === '_src'), t.name);
});

// ───────────── 통화, 환율, 단위 ─────────────

const SLIP = [{ 전표번호: '1', 전기일자: '2026-12-09', 차변계정: '811', 대변계정: '111', 전표금액: '100,000,000' }];
const PAY = [{ 지급번호: 'P1', 지급일자: '2026-12-09', 거래처코드: 'V1', 지급금액: '100,000,000' }];
const RATE = [{ 년월: '202612', 통화: 'VND', 매매기준율: '5.64' }, { 년월: '202612', 통화: 'USD', 매매기준율: '1,436' }];

test('현지 통화 금액은 환율로 원화를 계산하고, 환율이 없으면 먼저 받으라고 알린다', async () => {
  const f = fixture();
  const none = await auto(f, { 지급내역: PAY, 전표: SLIP }, VN);
  assert.deepEqual([none.out.status, none.col('payments', 'currency')?.value, none.col('payments', 'amount')?.from], ['실패', 'VND', ['지급금액']]);
  assert.match(none.out.error!, /VND 환율이 없어 원화 금액을 계산하지 못한 자료가 1건.+'환율' 표를 먼저/);
  // 같은 수집에 환율이 있으면 그것을 먼저 넣고 쓴다
  const both = await auto(f, { 지급내역: PAY, 전표: SLIP, 월환율: RATE }, VN);
  assert.equal(both.out.error, null);
  assert.deepEqual({ ...f.mart.get<object>('SELECT p.amount, p.currency, p.amount_krw, j.amount_krw AS slip FROM payments p, journal_entries j') }, { amount: 1e8, currency: 'VND', amount_krw: 5_640_000, slip: 5_640_000 });
  // 이름에 원화라고 적힌 열은 그대로 쓴다
  const won = await auto(fixture(), { 지급내역: PAY.map(({ 지급금액, ...r }) => ({ ...r, '지급금액(원)': 지급금액 })) }, VN);
  assert.equal(won.col('payments', 'amount_krw')?.transform, 'number');
});

test('외화인데 거래 금액과 원화 금액이 같으면 멈춘다', async () => {
  const f = fixture();
  const m: TableMapping = { target: 'payments', source: '지급', mode: 'replace', enabled: true, columns: { payment_id: { from: ['지급번호'] }, vendor_id: { from: ['거래처코드'] }, paid_at: { from: ['지급일자'] }, amount: { from: ['지급금액'] }, currency: { value: 'VND' }, amount_krw: { from: ['지급금액'] } } };
  const out = await run(f, source({ 지급: PAY }), [m], { entity: VN });
  assert.equal(out.status, '실패');
  assert.match(out.error!, /거래 금액과 원화 금액이 똑같은 자료가 1건/);
});

test('100 단위로 고시한 환율은 1 단위로 바꾸고, 단위가 틀린 환율은 넣지 않는다', async () => {
  const f = fixture();
  const list = () => f.mart.all<{ k: string }>("SELECT month || ' ' || currency || ' ' || rate_krw AS k FROM fx_rates ORDER BY 1").map((r) => r.k);
  const a = await auto(f, { 월환율: [...RATE, { 년월: '202612', 통화: 'JPY', 매매기준율: '940' }, { 년월: '202611', 통화: 'USD', 매매기준율: '0' }, { 년월: '202610', 통화: 'USD', 매매기준율: '' }] });
  assert.equal(a.out.error, null);
  assert.deepEqual(list(), ['2026-12 JPY 9.4', '2026-12 USD 1436.0', '2026-12 VND 0.0564']);
  assert.ok(a.col('fx_rates', 'rate_krw')!.confidence! < 80, '사람이 확인하게 한다');
  // 0이나 빈 환율은 이미 있는 환율을 덮어쓰지 않는다
  await auto(f, { 월환율: [{ 년월: '202612', 통화: 'USD', 매매기준율: '0' }, { 년월: '202612', 통화: 'JPY', 매매기준율: '941' }, { 년월: '202611', 통화: 'JPY', 매매기준율: '939' }] });
  assert.ok(list().includes('2026-12 USD 1436.0'));
  const unit = await auto(f, { 월환율: [{ 년월: '202609', 통화코드: 'VND', 매매기준율: '5.5', 환율단위: 100 }, { 년월: '202609', 통화코드: 'USD', 매매기준율: '1390', 환율단위: 1 }] });
  assert.deepEqual(unit.col('fx_rates', 'rate_krw')?.from, ['매매기준율', '환율단위']);
  assert.ok(list().includes('2026-09 VND 0.055') && list().includes('2026-09 USD 1390.0'), list().join());

  const before = list();
  const wrong = await auto(f, { 월환율: [{ 년월: '202612', 통화: 'USD', 매매기준율: '1.436' }] });
  assert.match(wrong.out.error!, /1USD에 1.436원으로 읽혔습니다/);
  assert.deepEqual(list(), before);
});

test('날짜마다 있는 환율은 그달의 마지막 날 값을 쓴다', async () => {
  const f = fixture();
  const { out } = await auto(f, { 일별환율: ['2026-11-28', '2026-11-30', '2026-11-29', '2026-12-01'].map((d, i) => ({ 기준일: d, 통화: 'USD', 매매기준율: 1400 + i })) });
  assert.equal(out.error, null);
  assert.deepEqual(f.mart.all<{ month: string; rate_krw: number }>('SELECT month, rate_krw FROM fx_rates ORDER BY 1').map((r) => [r.month, r.rate_krw]), [['2026-11', 1401], ['2026-12', 1403]]);
  assert.ok(!out.checks.some((c) => c.name === '열쇠 중복' && c.status !== '통과'));
});

test('열 이름에 적힌 천원, 백만원 단위를 곱한다', async () => {
  const f = fixture();
  const { col, out } = await auto(f, { '카드 대장': [{ 카드번호: '5310-1', 소지자사번: '7', '월한도(천원)': '5,000' }] });
  assert.equal(out.error, null);
  assert.deepEqual([col('cards', 'monthly_limit_krw')?.factor, col('cards', 'monthly_limit_krw')!.confidence! < 80], [1000, true]);
  assert.equal(f.mart.get<{ v: number }>('SELECT monthly_limit_krw AS v FROM cards')!.v, 5_000_000);
});

// ───────────── 회사 코드 ─────────────

test('저절로 맞추지 못한 표를 직접 이어도 이 법인의 회사 자료만 읽고, 거르지 않으면 어느 열인지 알린다', async () => {
  const rows = Array.from({ length: 6 }, (_, i) => ({ NO_TX: `BK${i + 1}`, DT_TX: '2026-12-01 10:10:00', AM_TX: String(1000 * (i + 1)), CD_COMPANY: i === 1 ? '2000' : '1000' }));
  const a = testApp({ drivers: { available: () => ['sqlite'], open: async () => source({ FI_BANK_TX: rows, 은행기록: rows.map(({ CD_COMPANY: _, ...r }) => r) }) } });
  const { id } = (await a.call('admin', 'POST', '/api/connectors', { entity_code: 'KR10', name: '은행', kind: 'sqlite', config: { file: 'bank.db', company: '1000' } })).json;
  const by = (table: string): TableMapping => ({ target: 'bank_transactions', source: table, mode: 'replace', enabled: true, columns: { txn_id: { from: ['NO_TX'] }, txn_at: { from: ['DT_TX'], transform: 'datetime' }, amount_krw: { from: ['AM_TX'], transform: 'number' } } });
  const look = async (m: TableMapping): Promise<string[]> => (await a.call('admin', 'POST', `/api/connectors/${id}/preview`, { mapping: m })).json.issues;
  const load = async (m: TableMapping) => { await a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings: [m] }); return collect(a, id); };
  const ids = () => a.mart.all<{ id: string }>('SELECT txn_id AS id FROM bank_transactions ORDER BY 1').map((r) => r.id);

  // 화면은 '이어 주기'를 누르면 원천의 열을 읽어 이렇게 시작한다
  const own = ofCompany(by('FI_BANK_TX'), (await a.call('admin', 'GET', `/api/connectors/${id}/columns?table=FI_BANK_TX`)).json, { code: '1000' });
  assert.deepEqual([own.columns.entity_code.from, own.filter], [['CD_COMPANY'], [{ column: 'CD_COMPANY', values: ['1000'] }]]);
  assert.deepEqual(await look(own), []);
  assert.deepEqual((await load(own)).checks.filter((c: { status: string }) => c.status !== '통과'), []);
  assert.deepEqual(ids(), ['BK1', 'BK3', 'BK4', 'BK5', 'BK6']);

  const checked = (run: { checks: { name: string; status: string; detail: string }[] }) => run.checks.filter((c) => c.name === '회사 구분').map((c) => [c.status, c.detail]);
  const [why] = await look(by('FI_BANK_TX'));
  assert.match(why, /^회사가 적힌 열\(CD_COMPANY\)로 거르지 않아 다른 회사의 자료도/);
  assert.deepEqual(checked(await load(by('FI_BANK_TX'))), [['주의', why]]);
  // 회사가 적힌 열이 없는 표도 말없이 넘어가지 않는다. 모두 이 법인의 자료라고 사람이 확인하면 더 묻지 않는다
  const [lost] = await look(by('은행기록'));
  assert.match(lost, /^회사 코드 1000이 적힌 열을 찾지 못해 표 전체를 이 법인의 자료로 읽습니다/);
  assert.deepEqual(checked(await load(by('은행기록'))), [['주의', lost]]);
  assert.deepEqual([await look({ ...by('은행기록'), whole: true }), checked(await load({ ...by('은행기록'), whole: true }))], [[], []]);
});

// ───────────── 합계 줄 ─────────────

test('합계 줄은 자료로 넣지도 세지도 않고, 합계 줄을 빼고도 맞지 않을 때만 알린다', async () => {
  const pay = (no: string | null, day: string | null, name: string, krw: string) => ({ 지급번호: no, 지급일: day, 예금주: name, 지급금액: krw });
  const pays = [pay('P1', '2026-12-01', '한빛정밀', '1,000'), pay('TOTAL-02', '2026-12-02', '계룡상사', '2,000'), pay('P3', '2026-12-03', '합계식당', '3,000')];
  const go = async (rows: SourceRow[]) => {
    const f = fixture();
    const { out } = await auto(f, { 지급내역: rows });
    return { n: f.mart.get<{ n: number }>('SELECT count(*) AS n FROM payments')!.n, look: out.checks.filter((c) => c.status !== '통과').map((c) => c.name), count: out.checks.find((c) => c.name === '건수')!.detail };
  };
  for (const [no, text] of [[null, '합계'], [null, '총 계'], [null, '12월 소계'], [null, 'Grand Total'], [null, '(누계)'], ['계', ''], ['합 계', '3건']] as const) {
    assert.deepEqual(await go([...pays, pay(no, null, text, '6,000')]), { n: 3, look: [], count: '원천 4건 가운데 3건을 넣었습니다. 합계 줄 1건(적힌 금액 6,000원)은 뺐습니다.' }, `${no} ${text}`);
  }
  // 번호가 빠진 진짜 거래는 건너뛴 것과 금액이 모자란 것을 그대로 알린다
  assert.deepEqual((await go([...pays, pay(null, '2026-12-04', '대성산업', '500'), pay(null, null, '합계', '6,500')])).look, ['필수 값', '금액 합계']);
  // 번호만 있으면 되는 표에서 번호 자리에 합계라고 적은 줄이 송장 한 건이 되지 않는다
  const f = fixture();
  await auto(f, { 매입송장: [{ 송장번호: 'A1', 거래처번호: 'V1', 발행일: '2026-12-01', 합계금액: '1,000' }, { 송장번호: '합계', 거래처번호: null, 발행일: null, 합계금액: '1,000' }] });
  assert.deepEqual(f.mart.all<{ id: string }>('SELECT invoice_id AS id FROM ap_invoices').map((r) => r.id), ['A1']);
});

// ───────────── 날짜와 시각 ─────────────

test('흔한 날짜 이름을 표마다 알맞은 열에 잇고, 날짜가 하나뿐인 송장은 확인받는다', async () => {
  const { mappings } = await auto(fixture(), {
    매입송장: [{ 송장번호: 'A1', 거래처번호: 'V1', 발행일: '2026-12-01', 회계일: '2026-12-03', 지급예정일: '2026-12-31', 합계금액: '1,000' }],
    매출채권: [{ 매출번호: 'S1', 고객번호: 'C1', 출고일: '2026-12-01', 발행일: '2026-12-02', 만기일: '2026-12-31', 매출금액: '2,000' }],
    전표: [{ 전표번호: 'J1', 회계일: '2026-12-01', 작성일: '2026-12-02', 차변: '811', 대변: '111', 금액: '700' }],
    지급내역: [{ 지급번호: 'P1', 'Payment Date': '2026-12-01', 예금주: '한빛정밀', 은행명: '한빛은행', 계좌번호: '110-222-333444', 지급금액: '1,000' }],
    법인카드사용내역: [{ 승인번호: 'T1', 카드번호: 'C1', 결제일: '2026-12-01', 가맹점: '한밭식당', 이용금액: '9,000' }],
  });
  const by = Object.fromEntries(mappings.map((m) => [m.target, cols(m)]));
  assert.deepEqual([by.ap_invoices.invoice_date, by.ap_invoices.posting_date, by.ap_invoices.due_date], ['발행일', '회계일', '지급예정일']);
  assert.deepEqual([by.ar_invoices.ship_date, by.ar_invoices.revenue_date, by.ar_invoices.due_date], ['출고일', '발행일', '만기일']);
  assert.deepEqual([by.journal_entries.posting_date, by.journal_entries.entry_at], ['회계일', '작성일']);
  assert.deepEqual([by.payments.paid_at, by.payments.payee_bank, by.payments.payee_account, by.card_transactions.used_at], ['Payment Date', '은행명', '계좌번호', '결제일']);

  const one = (await auto(fixture(), { 매입송장: [{ 송장번호: 'A1', 거래처번호: 'V1', 발행일: '2026-12-01', 합계금액: '1,000' }] })).mappings[0];
  assert.deepEqual([one.columns.invoice_date.from, one.columns.posting_date.from], [['발행일'], ['발행일']]);
  assert.deepEqual(review(one).weak.map((c) => c.label), ['전기일']);
});

test('기준 날짜가 비면 저장하기 전에도, 받은 뒤에도 기간을 보지 못한다고 알린다', async () => {
  const f = fixture();
  const rows = [{ 전표번호: 'J1', 처리한때: '2026-12-01', 차변: '811', 대변: '111', 금액: '700' }];
  const { mappings: [m], out } = await auto(f, { 전표: rows });
  assert.deepEqual([review(m).undated.map((c) => c.label), problems(review(m))], [['전기일'], 1]);
  const told = (checks: typeof out.checks) => checks.filter((c) => c.name === '날짜').map((c) => [c.status, c.detail]);
  assert.deepEqual(told(out.checks), [['주의', '전기일이 한 건도 없습니다. 날짜가 없어 기간을 보는 지표가 이 자료를 보지 못합니다. 원천에 날짜가 있으면 열 맞추기에서 이어 주세요.']]);
  assert.deepEqual([out.status, f.mart.get<{ n: number }>('SELECT count(*) AS n FROM journal_entries')!.n], ['주의', 1]);
  const fixed = { ...m, columns: { ...m.columns, posting_date: { from: ['처리한때'], transform: 'date' as const } } };
  assert.equal(problems(review(fixed)), 0);
  assert.deepEqual(told((await run(f, source({ 전표: rows }), [fixed])).checks), []);
});

test('시각이 없는 자료는 몇 건인지와 무엇을 찾지 못하는지 알린다', async () => {
  const told = async (table: string, n: number, row: (i: number) => SourceRow) => (await auto(fixture(), { [table]: Array.from({ length: n }, (_, i) => row(i)) })).out.checks.filter((c) => c.name === '시각').map((c) => `${c.status} ${c.detail}`);
  const use = (at: (i: number) => string) => (i: number) => ({ 승인번호: `T${i}`, 카드번호: 'C1', 사용일시: at(i), 가맹점명: '한밭식당', 이용금액: '1,000' });
  assert.deepEqual(await told('법인카드사용내역', 6, use(() => '2026-12-01')), ['주의 시각이 없는 자료가 6건입니다. 심야 사용이나 분할 결제처럼 시각을 보는 지표는 이 자료를 빼고 봅니다. 원천에 시각이 따로 있으면 열 맞추기에서 이어 주세요.']);
  assert.match((await told('은행거래', 6, (i) => ({ 거래번호: `B${i}`, 거래일시: '20261201', 입출금구분: '출금', 거래금액: '1,000' })))[0], /^주의 시각이 없는 자료가 6건입니다\. 심야 이체는/);
  // 몇 건뿐이거나, 정말 0시에 쓴 것이 섞인 정도면 말하지 않는다
  assert.deepEqual(await told('법인카드사용내역', 4, use(() => '2026-12-01')), []);
  assert.deepEqual(await told('법인카드사용내역', 10, use((i) => (i < 2 ? '2026-12-01 10:00:00' : '2026-12-01 00:00:00'))), []);
  // 지급에는 시각까지 보는 지표가 없다
  assert.deepEqual(await told('지급내역', 6, (i) => ({ 지급번호: `P${i}`, 지급일: '2026-12-01', 지급금액: '1,000' })), []);
  // 시각을 모르는 행을 빼는 지표가 늘면 그 표에서도 알려야 한다
  assert.deepEqual(ALL_RULES.filter((r) => r.sql.includes("> '00:00:00'") && !INDICATOR[r.id].tables.some((t) => CLOCK[t])).map((r) => r.id), []);
});

// ───────────── 자동 맞추기 ─────────────

test('국내 전산에서 흔한 열 이름을 알아보고, 받는 계좌에 날짜를 잇지 않는다', async () => {
  const f = fixture();
  const { mappings, out } = await auto(f, {
    사원정보: [{ 사번: '1', 성명: '가', 직위: '과장', 입사일자: '20150101', 퇴사일자: '20260831', 재직구분: '1', 급여계좌: '333-001-12345', 휴대폰: '010-1234-5678' }],
    거래처정보: [{ 거래처번호: '0000100001', 상호: '한빛정밀', 사업자등록번호: '104-81-27361', 대표자: '가', 계좌번호: '110-2-777123', 등록일자: '20200101', 등록사번: '1' }],
    거래처변경이력: [{ 변경순번: 1, 거래처번호: '100001', 변경일시: '2026-12-01 10:00:00', 변경항목: '계좌', 변경전: '110-1', 변경후: '110-2', 변경자: '1' }],
    지급내역: [{ 지급번호: '1', 거래처번호: '100001', 지급일자: '20261209', 지급시각: '143000', 지급금액: '1,000', 기안자: '1', 결재자: '2' }],
    전표머리: [{ 전표번호: 'J1', 전기일자: '20261209', 입력일시: '2026-12-09 10:00:00', 적요: '가', 작성자: '1' }],
    전표줄: [{ 전표번호: 'J1', 행번: 1, 차대구분: 'S', 계정코드: '811', 금액: '700' }, { 전표번호: 'J1', 행번: 2, 차대구분: 'S', 계정코드: '135', 금액: '300' }, { 전표번호: 'J1', 행번: 3, 차대구분: 'H', 계정코드: '111', 금액: '1,000' }],
  });
  const by = Object.fromEntries(mappings.map((m) => [m.target, cols(m)]));
  assert.deepEqual([by.employees.hire_date, by.employees.resign_date, by.employees.phone, by.employees.bank_account], ['입사일자', '퇴사일자', '휴대폰', '급여계좌']);
  assert.deepEqual([by.vendors.vendor_name, by.vendors.created_by], ['상호', '등록사번']);
  assert.deepEqual([by.vendor_changes.field, by.vendor_changes.old_value, by.vendor_changes.new_value], ['변경항목', '변경전', '변경후']);
  assert.deepEqual([by.payments.payee_account, by.payments.paid_at, by.payments.created_by], [undefined, '지급일자+지급시각', '기안자']);
  assert.equal(out.error, null);
  // 한쪽 표만 번호 앞에 0을 붙여 적어도 서로 이어진다
  assert.deepEqual({ ...f.mart.get<object>("SELECT v.vendor_name AS v, p.paid_at AS at, c.field AS f FROM payments p JOIN vendors v ON v.vendor_id = p.vendor_id JOIN vendor_changes c ON c.vendor_id = v.vendor_id") }, { v: '한빛정밀', at: '2026-12-09 14:30:00', f: '계좌번호' });
  // 머리와 줄로 나뉜 전표는 전표번호로 잇고, 여러 줄이면 계정의 짝마다 나눈다
  assert.deepEqual(f.mart.all<object>('SELECT je_no AS no, account_debit AS d, account_credit AS c, amount_krw AS n, description AS t FROM journal_entries ORDER BY 1').map((r) => ({ ...r })), [
    { no: 'J1[1]', d: '811', c: '111', n: 700, t: '가' }, { no: 'J1[2]', d: '135', c: '111', n: 300, t: '가' }]);
});

test('지표가 보는 열은 규칙의 SQL에서 뽑는다', () => {
  assert.deepEqual([...usedColumns("WITH used AS (SELECT t.* FROM card_transactions t WHERE t.approval_status = '승인') SELECT t.txn_id, t.memo FROM used t LEFT JOIN cards c ON c.card_id = t.card_id WHERE t.amount_krw > :min")].sort(), ['card_transactions.amount_krw', 'card_transactions.approval_status', 'card_transactions.card_id', 'cards.card_id']);
  const needs = columnNeeds();
  const of = (t: string, c: string) => (needs[t]?.[c] ?? []).map((x) => x.id);
  assert.ok(of('employees', 'resign_date').includes('CRD-11') && of('vendor_changes', 'new_value').includes('P2P-07') && of('card_transactions', 'attendees').includes('CRD-09'));
  // 규칙마다 적어도 한 열은 나와야 한다. 안 나오면 읽지 못하는 SQL이 생긴 것이다
  const seen = new Set(Object.values(needs).flatMap((t) => Object.values(t).flatMap((l) => l.map((x) => x.id))));
  assert.deepEqual(ALL_RULES.filter((r) => !seen.has(r.id)).map((r) => INDICATOR[r.id].name), []);
});

test('모르는 코드값은 건수와 함께 보여 주고, 잇지 않으면 점검에 남긴다', async () => {
  const rows = [{ 사번: '1', 성명: '가', 재직구분: '1' }, { 사번: '2', 성명: '나', 재직구분: '1' }, { 사번: '3', 성명: '다', 재직구분: '9' }];
  const src = source({ 사원정보: rows, 회의실: [{ 이름: '대회의실' }] });
  const drivers: ConnectorDrivers = { available: () => ['postgres'], open: async () => src };
  const a = testApp({ drivers });
  const PG = { host: 'db.example.com', port: 5432, database: 'erp', user: 'reader', tls: '끔' };
  // 저장하기 전에 성공한 접속 시험은 저장한 연결에 남는다
  assert.equal((await a.call('admin', 'POST', '/api/connectors/test', { entity_code: 'KR10', kind: 'postgres', config: PG, secret: 'x' })).json.ok, true);
  const other = (await a.call('admin', 'POST', '/api/connectors', { entity_code: 'KR10', name: '다른 설정', kind: 'postgres', config: PG, secret: 'y' })).json;
  assert.equal(other.last_test_at ?? null, null);
  const made = (await a.call('admin', 'POST', '/api/connectors', { entity_code: 'KR10', name: 'ERP', kind: 'postgres', config: PG, secret: 'x' })).json;
  assert.equal(made.last_test_at, a.ctx.now());
  assert.match(made.message, /접속했습니다/);

  const maps = (await a.call('admin', 'POST', `/api/connectors/${made.id}/automap`, {})).json as TableMapping[];
  const r = (await a.call('admin', 'POST', `/api/connectors/${made.id}/review`, { mappings: maps })).json;
  assert.deepEqual(r.values.employees.status, [{ value: '1', n: 2 }, { value: '9', n: 1 }]);
  assert.deepEqual(r.unused.map((x: { name: string; rows: number }) => [x.name, x.rows]), [['회의실', 1]]);
  assert.ok(maps[0].columns.status.confidence! < 80);
  await a.call('admin', 'PUT', `/api/connectors/${made.id}/mappings`, { mappings: maps });
  const check = (run: { checks: { name: string; detail: string }[] }) => run.checks.filter((c) => c.name === '모르는 값').map((c) => c.detail);
  assert.match(check(await collect(a, made.id))[0], /'1' 2건, '9' 1건/);
  maps[0].columns.status.codes = { 1: '재직', 9: '퇴직' };
  await a.call('admin', 'PUT', `/api/connectors/${made.id}/mappings`, { mappings: maps });
  assert.deepEqual(check(await collect(a, made.id)), []);
});

test('올린 파일의 열 이름이 이미 맞춘 표와 같으면 이어 붙일 수 있다', async () => {
  const a = testApp();
  const up = (files: { name: string; data: string }[], id?: string) => a.call('admin', 'POST', '/api/connectors/upload', { entity_code: 'KR10', name: '장부', ...(id ? { id } : {}), files });
  const id = await upload(a, '장부', vendorsFile(2));
  const { fresh } = (await up([{ name: '거래처_2월.csv', data: vendorsFile(3, 'F') }, { name: '메모.csv', data: Buffer.from('가,나\n1,2').toString('base64') }], id)).json;
  assert.deepEqual(fresh.map((x: { table: string; same: unknown }) => [x.table, x.same]).sort(), [['거래처_2월', [{ target: 'vendors', source: '거래처' }]], ['메모', []]]);
  const maps = (await a.call('admin', 'GET', `/api/connectors/${id}`)).json.mappings as TableMapping[];
  maps[0].more = ['거래처_2월'];
  assert.equal((await a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings: maps })).status, 200);
  assert.equal((await collect(a, id)).tables[0].written, 5);
  assert.equal(count(a), 5);
});

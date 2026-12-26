// 이미 받고 있는 연결을 고칠 때: 회사 코드, 넣을 표, 새 파일, 지울 파일, 읽지 않을 시트
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testApp } from './helpers/app.ts';
import { xlsx } from './helpers/files.ts';
import type { ConnectorDetail, ConnectorView, Dashboard, EntityRow, FreshSheet, LoadCheck, MapReview, SyncRun, TableMapping } from '../src/core/api/contract.ts';
import type { ConnectorDrivers, SourceConnection } from '../src/core/connect/types.ts';

type Files = Record<string, string | Uint8Array>;

/** 파일 연결 하나를 만들어 화면이 하는 일을 차례로 한다 */
function linked(name = '장부', drivers?: ConnectorDrivers) {
  const a = testApp({ drivers });
  let id = '';
  const at = (rest = ''): string => `/api/connectors/${id}${rest}`;
  const ok = async <T>(method: string, path: string, body?: unknown): Promise<T> => { const r = await a.call('admin', method, path, body); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
  return {
    a, at, ok,
    async up(files: Files): Promise<ConnectorView & { fresh: FreshSheet[]; hidden: string[] }> {
      const r = await ok<ConnectorView & { fresh: FreshSheet[]; hidden: string[] }>('POST', '/api/connectors/upload', { entity_code: 'KR10', name, files: Object.entries(files).map(([file, data]) => ({ name: file, data: Buffer.from(data as string).toString('base64') })) });
      id = r.id;
      return r;
    },
    maps: () => ok<TableMapping[]>('POST', at('/automap'), {}),
    save: (mappings: TableMapping[]) => ok<ConnectorDetail>('PUT', at('/mappings'), { mappings }),
    view: () => ok<ConnectorDetail>('GET', at()),
    review: (mappings: TableMapping[]) => ok<MapReview>('POST', at('/review'), { mappings }),
    drop: (file: string) => a.call('admin', 'DELETE', at(`/files?name=${encodeURIComponent(file)}`)),
    async sync(): Promise<SyncRun> { return (await a.lines('admin', 'POST', at('/sync'), {})).events.at(-1).run; },
    said: (run: SyncRun, check: string): [string, string][] => run.checks.filter((c: LoadCheck) => c.name === check).map((c) => [c.status, c.detail]),
    all: (sql: string) => a.mart.all(sql).map((r) => ({ ...r })),
  };
}
const pays = (rows: (string | number)[][], head = '지급번호,지급일자,예금주,지급금액'): string => [head, ...rows.map((r) => r.join(','))].join('\n');
const days = (tag: string, month: string, n: number, more: (string | number)[] = []): (string | number)[][] => Array.from({ length: n }, (_, i) => [`${tag}${i}`, `${month}-${String(i + 1).padStart(2, '0')}`, `거래처${i}`, 1000 * (i + 1), ...more]);
const PAID = 'SELECT count(*) AS n, sum(amount_krw) AS s FROM payments';

test('연결 설정의 회사 코드를 바꾸면 다음 수집부터 그 회사의 자료만 남는다', async () => {
  const c = linked();
  await c.up({ '지급내역.csv': pays([...days('A', '2026-11', 3, ['1000']), ...days('B', '2026-11', 2, ['2000'])], '지급번호,지급일자,예금주,지급금액,회사코드') });
  const company = (code: string | null) => c.a.call('admin', 'PUT', c.at(), { name: '장부', config: { company: code }, schedule: null });
  assert.equal((await company('1000')).status, 200);
  await c.save(await c.maps());
  assert.deepEqual([(await c.sync()).status, c.all(PAID)], ['완료', [{ n: 3, s: 6000 }]]);

  assert.equal((await company('2000')).json.config.company, '2000');
  assert.deepEqual((await c.view()).mappings[0].filter, [{ column: '회사코드', values: ['2000'] }]);
  const run = await c.sync();
  assert.deepEqual([run.status, c.all(PAID)], ['완료', [{ n: 2, s: 3000 }]], JSON.stringify(run.checks));
  // 연결의 이름만 바꾸면 맞춰 둔 표는 그대로다
  await c.ok('PUT', c.at(), { name: '장부', config: { company: '2000' }, schedule: '매일 05:00' });
  assert.deepEqual((await c.view()).mappings[0].filter, [{ column: '회사코드', values: ['2000'] }]);
});

test('저장하기 전에 읽지 않을 줄과 다른 회사의 시트를 보여 주고, 다른 회사의 시트는 수집할 때도 읽지 않았다고만 적는다', async () => {
  const c = linked();
  const head = '지급번호,지급일자,예금주,지급금액,회사명';
  const [us, them] = ['누리벨전자', '누리벨건설'];
  await c.up({ '지급내역.csv': pays([...days('A', '2026-11', 3, [us]), ...days('B', '2026-11', 2, ['']), ...days('C', '2026-11', 4, [them])], head) });
  // 회사 코드를 적지 않았으면 어느 이름이 이 법인인지 사람이 고른다
  const [found] = await c.maps();
  const asked = await c.review([found]);
  assert.deepEqual([found.filter, asked.companies.payments, !!asked.company.payments, asked.unread.payments], [undefined, [them, us], true, undefined]);
  const maps = [{ ...found, filter: [{ column: '회사명', values: [us] }] }];
  const seen = await c.review(maps);
  assert.deepEqual([seen.company.payments, seen.unread.payments.map((x) => [x.column, x.values, x.none])], [undefined, [['회사명', [{ value: them, n: 4 }, { value: '', n: 2 }], []]]]);
  await c.save(maps);
  const run = await c.sync();
  assert.deepEqual([run.status, c.all(PAID)[0].n, c.said(run, '회사가 빈 줄').length], ['주의', 3, 1]);
  // 빈 줄은 읽지 않기로 정하면 다시 묻지 않는다. 이 답만 바꾼 것은 자료를 달리 읽는 것이 아니다
  await c.save([{ ...maps[0], filter: [{ column: '회사명', values: [us], skip: [''] }] }]);
  assert.deepEqual([(await c.sync()).status, c.all(PAID)[0].n], ['완료', 3]);

  const { fresh } = await c.up({ [`지급내역_${them}.csv`]: pays(days('D', '2026-12', 2, [them]), head) });
  assert.deepEqual(fresh.map((x) => [x.table, x.same, x.like, x.away]), [[`지급내역_${them}`, [], undefined, true]]);
  assert.deepEqual((await c.review(maps)).unused.map((x) => [x.name, x.away, x.same]), [[`지급내역_${them}`, true, undefined]]);
  const after = await c.sync();
  assert.deepEqual([after.status, c.said(after, '다른 회사의 시트').map((x) => x[0]), c.all(PAID)[0].n], ['완료', ['통과'], 3]);
});

test('같은 자료로 보이는 시트를 쓰지 않기로 정하면 다시 알리지 않고, 다시 쓰면 그 답은 지워진다', async () => {
  const c = linked();
  await c.up({ '지급내역_11월.csv': pays(days('A', '2026-11', 3)) });
  await c.save(await c.maps());
  const { fresh } = await c.up({ '지급내역_11월 사본.csv': pays(days('A', '2026-11', 3)) });
  assert.deepEqual(fresh.map((x) => [x.table, x.same.map((s) => s.target)]), [['지급내역_11월 사본', ['payments']]]);
  assert.deepEqual([(await c.sync()).status], ['주의']);
  await c.ok('POST', c.at('/unused'), { sheets: ['지급내역_11월 사본'], off: true });
  assert.deepEqual([(await c.sync()).status, (await c.review((await c.view()).mappings)).unused.map((x) => [x.name, x.off])], ['완료', [['지급내역_11월 사본', true]]]);
  // 다시 올려도 묻지 않는다
  assert.deepEqual((await c.up({ '지급내역_11월 사본.csv': pays(days('A', '2026-11', 3)) })).fresh, []);
  const [m] = (await c.view()).mappings;
  await c.save([{ ...m, more: ['지급내역_11월 사본'] }]);
  await c.save([m]);
  assert.equal((await c.sync()).status, '주의');
  assert.equal((await c.a.call('kr10', 'POST', c.at('/unused'), { sheets: ['지급내역_11월 사본'], off: true })).status, 403);
});

test('넣을 표를 고치면 앞의 표에 넣었던 자료는 다음 수집 때 지운다', async () => {
  const c = linked();
  await c.up({ '거래내역.csv': pays(days('A', '2026-11', 4)), '거래처.csv': '거래처코드,거래처명,사업자번호\nV1,한빛정밀,104-81-27361\nV2,대성부품,104-81-27362' });
  const maps = await c.maps();
  await c.save(maps);
  await c.sync();
  assert.deepEqual([c.all(PAID)[0].n, c.all('SELECT count(*) AS n FROM vendors')[0].n], [4, 2]);
  // 지급이 아니라 은행 거래였다
  const bank: TableMapping = { target: 'bank_transactions', source: '거래내역', mode: 'replace', enabled: true, columns: { txn_id: { from: ['지급번호'] }, txn_at: { from: ['지급일자'] }, counterparty_name: { from: ['예금주'] }, amount_krw: { from: ['지급금액'], transform: 'number' }, direction: { value: '출금' } } };
  await c.save([bank, ...maps.filter((m) => m.target === 'vendors')]);
  assert.equal(c.all(PAID)[0].n, 4, '수집하기 전에는 그대로다');
  const run = await c.sync();
  assert.deepEqual([c.all(PAID)[0].n, c.all('SELECT count(*) AS n FROM bank_transactions')[0].n, c.all('SELECT count(*) AS n FROM vendors')[0].n], [0, 4, 2]);
  assert.deepEqual(c.said(run, '맞춘 표에서 뺀 자료'), [['통과', '받을 표에서 뺐으므로 이 연결로 받았던 4건을 지웠습니다.']]);
  // 한 번만 지운다. 받기만 끈 표의 자료는 남긴다
  await c.save([bank, ...maps.filter((m) => m.target === 'vendors').map((m) => ({ ...m, enabled: false }))]);
  const next = await c.sync();
  assert.deepEqual([c.said(next, '맞춘 표에서 뺀 자료'), c.all('SELECT count(*) AS n FROM vendors')[0].n], [[], 2]);
  // 받지 않는 표만 쓰는 파일은 지울 수 있다. 이미 받은 거래처는 그대로 둔다
  const gone = await c.drop('거래처.csv');
  assert.deepEqual([gone.status, gone.json.mappings.map((m: TableMapping) => m.target)], [200, ['bank_transactions']]);
  assert.deepEqual([(await c.sync()).status, c.all('SELECT count(*) AS n FROM vendors')[0].n], ['완료', 2]);
});

test('점검에서 걸려 되돌리면 뺀 표의 자료도 그대로 두고, 다음에 성공할 때 지운다', async () => {
  const c = linked();
  await c.up({ '지급내역.csv': pays(days('A', '2026-11', 4)), '거래처.csv': '거래처코드,거래처명\nV1,한빛정밀\nV2,대성부품' });
  const maps = await c.maps();
  await c.save(maps);
  await c.sync();
  const vendors = maps.filter((m) => m.target === 'vendors');
  // 꼭 있어야 할 값에 엉뚱한 열을 이으면 멈춘다
  await c.save([{ ...vendors[0], columns: { ...vendors[0].columns, vendor_id: { from: ['없는 열'] } } }]);
  assert.deepEqual([(await c.sync()).status, c.all(PAID)[0].n], ['실패', 4]);
  await c.save(vendors);
  assert.deepEqual([(await c.sync()).status, c.all(PAID)[0].n], ['완료', 0]);
});

test('확장자만 다른 파일은 서로를 가리지 않는다', async () => {
  const c = linked();
  const book = xlsx({ 시트1: { rows: [['지급번호', '지급일자', '예금주', '지급금액'], ...days('B', '2026-12', 2)] } });
  await c.up({ '지급내역.csv': pays(days('A', '2026-11', 3)), '지급내역.xlsx': book });
  assert.deepEqual((await c.view()).files!.map((f) => f.name), ['지급내역(xlsx).xlsx', '지급내역.csv']);
  const maps = await c.maps();
  assert.deepEqual([maps[0].source, ...(maps[0].more ?? [])].sort(), ['지급내역', '지급내역(xlsx)/시트1']);
  await c.save(maps);
  assert.deepEqual([(await c.sync()).status, c.all(PAID)], ['완료', [{ n: 5, s: 9000 }]]);
  // 다시 올리면 저마다 제 것을 바꾼다
  await c.up({ '지급내역.xlsx': book });
  await c.up({ '지급내역.csv': pays(days('A', '2026-11', 4)) });
  assert.deepEqual((await c.view()).files!.map((f) => f.name), ['지급내역(xlsx).xlsx', '지급내역.csv']);
  assert.deepEqual([(await c.sync()).status, c.all(PAID)], ['완료', [{ n: 6, s: 13000 }]]);
  // 하나를 지워도 다른 하나의 시트는 남는다. 맥에서 자모로 풀린 이름도 알아본다
  const left = await c.drop('지급내역.csv'.normalize('NFD'));
  assert.deepEqual([left.status, left.json.mappings[0].source, left.json.mappings[0].more], [200, '지급내역(xlsx)/시트1', undefined]);
});

test('같은 이름의 새 파일은 앞 파일의 거래가 거의 다 들어 있을 때만 바꾸고, 아니면 함께 둔 채 묻는다', async () => {
  const start = async (month: string, n: number) => { const c = linked(); await c.up({ '지급내역.csv': pays(days('A', month, n)) }); await c.save(await c.maps()); await c.sync(); return c; };
  // 11월 한 달치 뒤에 12월 파일을 올리면서 말일의 한 건이 함께 들어 있다
  const c = await start('2026-11', 20);
  const { fresh } = await c.up({ '지급내역.csv': pays([['A19', '2026-11-20', '거래처19', 20000], ...days('B', '2026-12', 6)]) });
  assert.deepEqual(fresh.map((x) => [x.table, x.apart]), [['지급내역 2026-11~2026-12', { file: '지급내역.csv', was: '2026-11', now: '2026-11~2026-12' }]]);
  assert.deepEqual([(await c.sync()).status, c.all(PAID)[0].n], ['주의', 20]);
  const [m] = (await c.view()).mappings;
  await c.save([{ ...m, more: [fresh[0].table] }]);
  assert.deepEqual([(await c.sync()).status, c.all(PAID)[0].n], ['완료', 26]);
  // 첫날 한 건을 빼고 다시 내려받은 파일은 고친 파일이다
  const again = await start('2026-11', 20);
  assert.deepEqual((await again.up({ '지급내역.csv': pays([...days('A', '2026-11', 20).slice(1), ['A20', '2026-11-25', '거래처20', 500]]) })).fresh, []);
  assert.deepEqual([(await again.view()).files!.map((f) => f.name), (await again.sync()).status, again.all(PAID)[0].n], [['지급내역.csv'], '완료', 20]);
});

test('숨긴 시트는 읽지 않고, 읽지 않았다고 알려 준다', async () => {
  const c = linked();
  const head = ['지급번호', '지급일자', '예금주', '지급금액'];
  const r = await c.up({ '장부.xlsx': xlsx({ 지급: { rows: [head, ...days('A', '2026-11', 2)] }, 옛자료: { rows: [head, ...days('B', '2025-11', 9)] } }, ['옛자료']) });
  assert.deepEqual([r.hidden, (await c.maps()).map((m) => m.source)], [["장부.xlsx의 '옛자료'"], ['장부/지급']]);
});

test('자료를 받는 동안에는 맞춘 표를 저장하지 않고, 읽는 법이 같으면 어디까지 받았는지를 잊지 않는다', async () => {
  const rows = Array.from({ length: 3 }, (_, i) => ({ 번호: `P${i}`, 일자: `2026-12-0${i + 1}`, 예금주: `거래처${i}`, 금액: 1000, 수수료: 1 }));
  let hold: Promise<void> | null = null;
  const source: SourceConnection = {
    ping: async () => ({ version: '가짜 1.0' }), tables: async () => [{ name: '지급', kind: 'table' }], count: async () => rows.length, close: async () => {},
    columns: async () => Object.keys(rows[0]).map((name) => ({ name, type: 'text' })), async* read() { await hold; yield rows; },
  };
  const c = linked('장부', { available: () => ['postgres'], open: async () => source });
  const { id } = await c.ok<{ id: string }>('POST', '/api/connectors', { entity_code: 'KR10', name: 'ERP', kind: 'postgres', config: { host: 'db.example.com', port: 5432, database: 'erp', user: 'reader', tls: '끔' } });
  const m: TableMapping = { target: 'payments', source: '지급', mode: 'append', watermarkColumn: '일자', enabled: true, columns: { payment_id: { from: ['번호'] }, paid_at: { from: ['일자'], transform: 'date' }, payee_name: { from: ['예금주'] }, amount_krw: { from: ['금액'], transform: 'number' } } };
  const put = (mapping: TableMapping) => c.a.call('admin', 'PUT', `/api/connectors/${id}/mappings`, { mappings: [mapping] });
  const mark = () => c.a.sys.get<{ watermark: string | null }>('SELECT watermark FROM connector_mappings WHERE connector_id = :id', { id })!.watermark;
  assert.equal((await put(m)).status, 200);
  let go = () => {};
  hold = new Promise<void>((done) => { go = done; });
  const run = c.a.lines('admin', 'POST', `/api/connectors/${id}/sync`, {});
  await new Promise((done) => setTimeout(done, 20));
  const busy = await put({ ...m, columns: { ...m.columns, amount_krw: { from: ['수수료'], transform: 'number' } } });
  assert.deepEqual([busy.status, busy.json.error.message], [409, '자료를 받고 있어 저장할 수 없습니다. 끝난 뒤 다시 저장해 주세요.']);
  go();
  assert.equal((await run).events.at(-1).run.status, '완료');
  assert.equal(mark(), '"2026-12-03"');
  // 확신과 받는지 여부, 읽지 않기로 한 값은 읽는 법을 바꾸지 않는다
  await put({ ...m, enabled: false, columns: { ...m.columns, payee_name: { from: ['예금주'], confidence: 60 } } });
  assert.equal(mark(), '"2026-12-03"');
  // 금액 열을 고치면 처음부터 다시 받는다
  await put({ ...m, columns: { ...m.columns, amount_krw: { from: ['수수료'], transform: 'number' } } });
  assert.equal(mark(), null);
});

test('받은 자료에서 빠진 거래의 알림은 닫고 까닭을 알리며, 다시 들어오면 그 알림을 다시 연다', async () => {
  const c = linked();
  const risks = (await c.ok<{ risk: { id: string } }[]>('GET', '/api/pool/KR10/recommend')).map((x) => x.risk.id);
  await c.ok('POST', '/api/pool/KR10/add', { riskIds: risks });
  const head = '지급번호,지급일자,예금주,지급금액,거래처코드,송장번호';
  const usual = Array.from({ length: 12 }, (_, i) => [`P${i}`, `2026-12-${10 + i}`, `거래처${i}`, 1_000_000 + i, `V${i}`, `IV${i}`]);
  const twice = [['P90', '2026-12-10', '한빛정밀', 33_000_000, 'V77', 'IV77'], ['P91', '2026-12-11', '한빛정밀', 33_000_000, 'V77', 'IV77']];
  const alerts = () => c.all("SELECT title, status, verdict FROM risk_alerts WHERE indicator_id = 'P2P-01'");
  const load = async (rows: (string | number)[][]) => { await c.up({ '지급내역.csv': pays(rows, head) }); return c.sync(); };
  await c.up({ '지급내역.csv': pays([...usual, ...twice], head) });
  await c.save(await c.maps());
  await c.sync();
  // 거래처 목록을 받지 않았으면 코드 대신 받는 사람의 이름으로 부른다
  const title = '한빛정밀에 다시 나간 3,300만 원';
  assert.deepEqual(alerts(), [{ title, status: '신규', verdict: null }]);

  const less = await load(usual);
  assert.deepEqual([alerts(), less.status], [[{ title, status: '종결', verdict: '조건해소' }], '주의']);
  assert.match(c.said(less, '자료가 없어진 알림')[0][1], /알림 1건을 닫았습니다.*다시 들어오면 알림도 다시 엽니다/);

  const back = await load([...usual, ...twice]);
  assert.deepEqual([alerts(), back.status], [[{ title, status: '신규', verdict: null }], '완료']);
});

test('아직 받지 않은 연결과 새로 올린 파일을 기다리는 연결은 어느 화면에서도 정상이라고 하지 않는다', async () => {
  const c = linked();
  /** 연결 목록, 상황판, 법인 관리에 보이는 상태 */
  const seen = async () => {
    const [view, board, rows] = [(await c.view()).connector, await c.ok<Dashboard>('GET', '/api/dashboard?scope=ALL'), await c.ok<EntityRow[]>('GET', '/api/entities?scope=ALL')];
    return { said: [...new Set([view.status, board.sources.find((s) => s.name === '장부')!.status, rows.find((e) => e.entity_code === 'KR10')!.connector_status])], waiting: view.waiting, message: view.message };
  };
  await c.up({ '지급내역_11월.csv': pays(days('A', '2026-11', 5)) });
  assert.deepEqual([(await seen()).said, (await seen()).waiting], [['미확인'], 0]);
  await c.save(await c.maps());
  assert.deepEqual((await seen()).said, ['미확인'], '맞추기만 해서는 자료가 들어오지 않는다');
  assert.equal((await c.sync()).status, '완료');
  assert.deepEqual([(await seen()).said, (await seen()).waiting], [['정상'], 0]);

  // 같은 표로 읽는 파일을 새로 올리면 수집할 때까지 옛 자료다. 어느 표에도 쓰지 않는 파일은 기다리는 것이 아니다
  c.a.sys.exec("UPDATE upload_files SET uploaded_at = '2026-12-01 09:00:00'; UPDATE sync_runs SET started_at = '2026-12-01 09:05:00', finished_at = '2026-12-01 09:05:05'");
  await c.up({ '회의실.csv': '이름,자리\n가,10\n' });
  assert.deepEqual([(await seen()).said, (await seen()).waiting], [['정상'], 0]);
  await c.up({ '지급내역_11월.csv': pays(days('A', '2026-11', 6)) });
  const now = await seen();
  assert.deepEqual([now.said, now.waiting], [['주의'], 1]);
  assert.match(String(now.message), /올린 파일 1개를 아직 수집하지 않았습니다.*지급내역_11월/);
  await c.sync();
  assert.deepEqual([(await seen()).waiting, c.all(PAID)], [0, [{ n: 6, s: 21000 }]]);
});

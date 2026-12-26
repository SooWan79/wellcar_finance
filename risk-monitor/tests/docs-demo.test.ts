// 데모 자료로 증빙 대사를 확인한다. 미리 올려 둔 문서, 올려 보는 문서, 응답 시간
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { DocDetail, DocItem, DocSample } from '../src/core/api/contract.ts';
import { demoApp } from './helpers/demo.ts';
import { stopwatch } from './helpers/clock.ts';

let a: Awaited<ReturnType<typeof demoApp>>;
before(async () => { a = await demoApp(); });
after(() => { a.mart.close(); a.sys.close(); });

const PNG = (seed: number): string => { const b = Buffer.alloc(80); b.set([0x89, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 3, 0, 0, 0, 4, 0]); b[70] = seed; return b.toString('base64'); };
const PII = /\d{3}-\d{6}-\d{5}|\d{13}/;

test('미리 올려 둔 문서가 상태마다 있다', async () => {
  const { rows, total } = (await a.call('risk', 'GET', '/api/docs')).json as { rows: DocItem[]; total: number };
  assert.equal(total, 8);
  const by = (s: string) => rows.filter((r) => r.status === s).length;
  assert.deepEqual([by('일치'), by('불일치'), by('확인 필요'), by('원장 없음'), by('확인 완료')], [3, 1, 1, 1, 2]);
  assert.deepEqual(rows.map((r) => r.uploaded_at), rows.map((r) => r.uploaded_at).sort().reverse());
  for (const r of rows) {
    const d: DocDetail = (await a.call('risk', 'GET', `/api/docs/${r.id}`)).json;
    assert.ok(d.sample && !d.has_file && d.engine === 'sample', r.name);
    assert.ok(d.uploaded_at < a.ctx.now());
    assert.doesNotMatch(JSON.stringify([d.findings, d.match?.summary ?? '', d.engine_label]), /undefined|NaN|null|→|·|—|!/);
    assert.equal((await a.call('risk', 'GET', `/api/docs/${r.id}/file`)).status, 404);
  }
  const raised = rows.filter((r) => r.alert_id);
  assert.equal(raised.length, 1);
  const alert = a.mart.get<{ entity_code: string; indicator_id: string }>('SELECT * FROM risk_alerts WHERE alert_id = :id', { id: raised[0].alert_id });
  assert.deepEqual([alert?.entity_code, alert?.indicator_id], [raised[0].entity_code, 'DOC-statement']);
  assert.equal((await a.call('risk', 'GET', `/api/alerts/${raised[0].alert_id}`)).status, 200);
});

// 제약에서 고를 영수증이 둘뿐이던 날이다. 원장에 없는 영수증 한 건이 빠져 일곱 건만 올라와 있었다
test('고를 영수증이 적은 날에 만들어도 미리 올려 둔 문서가 빠지지 않는다', async () => {
  const b = await demoApp({ today: '2026-12-29' });
  const { rows } = (await b.call('risk', 'GET', '/api/docs')).json as { rows: DocItem[] };
  assert.equal(rows.length, 8);
  assert.equal(rows.filter((r) => r.status === '원장 없음').length, 1);
  b.close();
});

test('감사 담당에게는 계좌번호를 가린다', async () => {
  for (const r of (await a.call('audit', 'GET', '/api/docs')).json.rows) assert.doesNotMatch(JSON.stringify((await a.call('audit', 'GET', `/api/docs/${r.id}`)).json), PII, r.name);
});

test('케미칼 담당은 전자의 문서를 볼 수 없다', async () => {
  const mine = (await a.call('kr20', 'GET', '/api/docs')).json.rows as DocItem[];
  const all = (await a.call('risk', 'GET', '/api/docs')).json.rows as DocItem[];
  const codes = a.mart.all<{ c: string }>("WITH RECURSIVE t(c) AS (SELECT 'KR20' UNION SELECT entity_code FROM entities JOIN t ON parent_code = t.c) SELECT c FROM t").map((x) => x.c);
  assert.deepEqual(mine.map((x) => x.id), all.filter((x) => codes.includes(x.entity_code!)).map((x) => x.id));
  const other = all.find((x) => x.entity_code === 'KR10')!;
  assert.equal((await a.call('kr20', 'GET', `/api/docs/${other.id}`)).status, 404);
  assert.equal((await a.call('kr20', 'GET', `/api/docs/${other.id}/file`)).status, 404);
  const samples = (await a.call('kr20', 'GET', '/api/docs/samples')).json as DocSample[];
  assert.ok(samples.length > 0 && samples.every((s) => codes.includes(s.entity_code)));
  assert.equal((await a.call('kr20', 'POST', '/api/docs', { name: 'a.png', data: PNG(99), sampleId: 'statement-short' })).status, 400);
});

test('데모 문서를 모두 올려 보면 적어 둔 이야기대로 나온다', async () => {
  const samples = (await a.call('risk', 'GET', '/api/docs/samples')).json as DocSample[];
  const want: Record<string, [string, RegExp | null]> = {
    'receipt-ok': ['일치', null], 'receipt-swap': ['불일치', /순서가 바뀐/], 'invoice-account': ['불일치', /바꾸기 전의 계좌/], 'statement-short': ['불일치', /모자란/], 'contract-price': ['확인 필요', /단가가 계약보다 비쌉니다/], 'bankbook-holder': ['불일치', /예금주가 거래처 이름과 다릅니다/],
    'receipt-twice': ['확인 필요', /이미 같은 거래를 증빙/], 'receipt-none': ['원장 없음', /찾지 못했습니다/], 'tax-ok': ['일치', null], 'invoice-ok': ['일치', null], 'receipt-vn': ['일치', null], 'statement-ok': ['일치', null],
  };
  assert.deepEqual(samples.map((s) => s.id).sort(), Object.keys(want).sort());
  for (const [i, s] of samples.entries()) {
    const t = stopwatch();
    const { events } = await a.lines('risk', 'POST', '/api/docs', { name: `${s.id}.png`, mime: 'image/png', data: PNG(i + 1), sampleId: s.id });
    const ms = t();
    const d: DocDetail = events.at(-1).doc;
    assert.deepEqual([d.status, d.entity_code, d.engine, d.engine_label], [want[s.id][0], s.entity_code, 'sample', '데모 문서라서 미리 읽어 둔 값을 썼습니다'], s.id);
    if (want[s.id][1]) assert.match(d.findings.map((f) => f.text).join(), want[s.id][1]!, s.id); else assert.deepEqual(d.findings, [], s.id);
    assert.equal(d.has_file, true);
    assert.ok(ms < 150, `${s.id} ${Math.round(ms)}ms`);
  }
});

test('조회는 150ms 안에 끝난다', async () => {
  const id = (await a.call('risk', 'GET', '/api/docs?size=1')).json.rows[0].id;
  for (const p of ['/api/docs', `/api/docs/${id}`, '/api/docs/samples', '/api/docs?q=PO&status=일치']) {
    const t = stopwatch();
    assert.equal((await a.call('risk', 'GET', p)).status, 200);
    assert.ok(t() < 150, `${p} ${Math.round(t())}ms`);
  }
});

test('원본 파일이 큰 문서가 쌓여도 목록이 느려지지 않는다', async () => {
  const big = Buffer.alloc(3_000_000, 1);
  const id = (await a.call('risk', 'GET', '/api/docs?size=1')).json.rows[0].id;
  a.sys.tx(() => { for (let i = 0; i < 2000; i += 1) {
    a.sys.run('INSERT INTO docs (id, name, mime, kind, entity_code, status, engine, payload, uploaded_by, uploaded_at, updated_at) SELECT :new, name, mime, kind, entity_code, status, engine, payload, uploaded_by, uploaded_at, updated_at FROM docs WHERE id = :id', { new: `big-${i}`, id });
    if (i < 20) a.sys.run('INSERT INTO doc_files (doc_id, hash, data) VALUES (:id, :id, :data)', { id: `big-${i}`, data: big });
  } });
  const t = stopwatch();
  assert.ok((await a.call('risk', 'GET', '/api/docs')).json.total > 2000);
  assert.ok(t() < 150, `${Math.round(t())}ms`);
});

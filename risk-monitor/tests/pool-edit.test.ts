// 회사별 리스크 Pool 바꾸기: 담기, 복사, 고치기, 빼기, 올리기와 그 뒤의 탐지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';
import { testApp } from './helpers/app.ts';
import type { TestApp } from './helpers/app.ts';
import { BASE_RISKS } from '../src/core/library/index.ts';
import type { PoolImportResult, PoolView } from '../src/core/api/contract.ts';

type App = Pick<DemoApp, 'call' | 'sys'>;
interface Row { risk_id: string; status: string; likelihood: number; impact: number; owner_id: string | null; note: string | null; source: string; added_at: string; updated_at: string }
const rows = (a: App, e: string): Row[] => a.sys.all<Row>('SELECT * FROM pool_items WHERE entity_code = :e ORDER BY risk_id', { e });
const row = (a: App, e: string, id: string): Row => { const r = rows(a, e).find((x) => x.risk_id === id); assert.ok(r, `${e} ${id}`); return r; };
const audits = (a: App): { action: string; target: string; detail: string }[] => a.sys.all("SELECT action, target, detail FROM audit_log WHERE action LIKE 'Pool%' ORDER BY id");
async function ok<T = PoolView>(a: App, user: string, method: string, path: string, body: unknown): Promise<T> {
  const r = await a.call(user, method, `/api/pool${path}`, body);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
}
async function fails(a: App, user: string, method: string, path: string, body: unknown, status: number, message?: RegExp): Promise<void> {
  const r = await a.call(user, method, `/api/pool${path}`, body);
  assert.equal(r.status, status, `${path} ${JSON.stringify(r.json)}`);
  if (message) assert.match(r.json.error.message, message);
}
const seeded = async (...ids: string[]): Promise<TestApp> => { const a = testApp(); if (ids.length) await ok(a, 'risk', 'POST', '/KR10/add', { riskIds: ids }); return a; };

test('담기: 새로 켜지는 지표를 알려 주고, 두 번 담아도 그대로이며, 제외한 항목은 다시 적용한다', async () => {
  const a = await seeded();
  const v = await ok(a, 'kr10', 'POST', '/KR10/add', { riskIds: ['R-R2R-01', 'R-R2R-01', 'R-R2R-02'], source: '추천' });
  assert.deepEqual([v.change!.added, v.change!.on.map((x) => x.id).sort(), v.change!.off], [2, ['R2R-01', 'R2R-02', 'R2R-04'], []]);
  const base = BASE_RISKS.find((r) => r.id === 'R-R2R-01')!;
  const r = row(a, 'KR10', 'R-R2R-01');
  assert.deepEqual([r.status, r.likelihood, r.impact, r.owner_id, r.source], ['적용', base.likelihood, base.impact, null, '추천']);
  assert.ok(v.items[0].reason);
  assert.equal(v.summary.updated_at, '2026-12-24 09:00:00');

  await ok(a, 'kr10', 'PUT', '/KR10/R-R2R-02', { likelihood: 2, status: '제외', note: '수기 전표를 쓰지 않습니다.' });
  const again = await ok(a, 'kr10', 'POST', '/KR10/add', { riskIds: ['R-R2R-01', 'R-R2R-02'] });
  assert.deepEqual([again.change!.added, again.change!.updated, again.change!.on.map((x) => x.id)], [0, 1, ['R2R-04']]);
  const back = row(a, 'KR10', 'R-R2R-02');
  assert.deepEqual([back.status, back.likelihood, back.note, back.source], ['적용', 2, null, '추천'], '점수는 지키고 제외한 까닭은 지운다');
  const n = audits(a).length;
  assert.deepEqual((await ok(a, 'kr10', 'POST', '/KR10/add', { riskIds: ['R-R2R-01'] })).change, { added: 0, updated: 0, removed: 0, on: [], off: [] });
  assert.equal(audits(a).length, n, '바뀐 것이 없으면 기록하지 않는다');

  await fails(a, 'kr10', 'POST', '/KR10/add', { riskIds: ['R-R2R-03', 'R-NO-1'] }, 400, /라이브러리에 없는 리스크입니다: R-NO-1/);
  assert.equal(rows(a, 'KR10').length, 2, '하나라도 틀리면 아무것도 담지 않는다');
  await fails(a, 'kr10', 'POST', '/KR10/add', { riskIds: [] }, 400, /하나 이상/);
  await fails(a, 'kr10', 'POST', '/KR10/add', { riskIds: Array(501).fill('R-R2R-03') }, 400, /500개/);
  await fails(a, 'kr10', 'POST', '/KR10/add', { riskIds: ['R-R2R-03'], source: '몰래' }, 400);
});

test('고치기: 점수는 1부터 5까지, 담당자는 이 법인을 맡은 사람만, 제외하려면 까닭이 필요하다', async () => {
  const a = await seeded('R-R2R-02');
  const path = '/KR10/R-R2R-02';
  for (const bad of [0, 6, 2.5, -1]) await fails(a, 'kr10', 'PUT', path, { likelihood: bad }, 400, /발생가능성은 1부터 5까지/);
  await fails(a, 'kr10', 'PUT', path, { impact: 9 }, 400, /영향은 1부터 5까지/);
  await fails(a, 'kr10', 'PUT', path, { impact: '3' }, 400, /1부터 5까지/);
  await fails(a, 'kr10', 'PUT', path, { status: '보류' }, 400);
  await fails(a, 'kr10', 'PUT', path, { note: '가'.repeat(501) }, 400, /500자/);
  // 다른 법인 담당자, 조회 전용, 없는 사용자는 모두 같은 말로 거절한다
  for (const who of ['audit', 'nobody', "x' OR 1=1 --"]) await fails(a, 'kr10', 'PUT', path, { owner_id: who }, 400, /이 법인을 맡은 사용자/);
  await fails(a, 'kr10', 'PUT', path, { owner_id: 'vn11' }, 400, /이 법인을 맡은 사용자/);
  const v = await ok(a, 'kr10', 'PUT', path, { likelihood: 5, impact: 2, owner_id: 'kr10', note: '  분기마다 봅니다.\r\n두 번째 줄 ' });
  const x = v.items[0];
  assert.deepEqual([x.likelihood, x.impact, x.inherent, x.owner_id, x.owner_name, x.note], [5, 2, 10, 'kr10', '전자 담당', '분기마다 봅니다.\n두 번째 줄']);
  assert.equal(v.change!.updated, 1);
  assert.equal((await ok(a, 'kr10', 'PUT', path, { likelihood: 5 })).change!.updated, 0);

  await fails(a, 'kr10', 'PUT', path, { status: '제외' }, 400, /까닭을 메모에/);
  await fails(a, 'kr10', 'PUT', path, { status: '제외', note: '   ' }, 400, /까닭을 메모에/);
  const out = await ok(a, 'kr10', 'PUT', path, { status: '제외', note: '해당 업무가 없습니다.' });
  assert.deepEqual([out.summary.total, out.items[0].status, out.items[0].current, out.change!.off.map((i) => i.id)], [0, '제외', 10, ['R2R-04']]);
  await fails(a, 'kr10', 'PUT', path, { note: null }, 400, /까닭을 메모에/);
  assert.equal((await ok(a, 'kr10', 'PUT', path, { status: '적용' })).items[0].note, null);
  assert.equal((await ok(a, 'kr10', 'PUT', path, { owner_id: null })).items[0].owner_id, null);
  await fails(a, 'kr10', 'PUT', '/KR10/R-P2P-01', { likelihood: 3 }, 404, /Pool에 없는 리스크/);
  const log = audits(a);
  assert.deepEqual([log.at(-1)!.action, log.at(-1)!.target], ['Pool 수정', '누리벨전자']);
  assert.ok(log.some((l) => l.detail.includes('해당 업무가 없습니다.')), '지운 까닭은 작업 기록에 남는다');
});

test('빼기: 여러 개를 한 번에 빼고, 두 번 빼도 괜찮고, 고친 때가 남는다', async () => {
  const a = await seeded('R-R2R-01', 'R-R2R-02', 'R-P2P-07');
  a.sys.run("UPDATE pool_items SET updated_at = '2026-01-01 00:00:00'");
  const v = await ok(a, 'kr10', 'DELETE', '/KR10', { riskIds: ['R-R2R-01', 'R-R2R-02', 'R-NO'] });
  assert.deepEqual([v.items.map((x) => x.risk.id), v.change!.removed, v.change!.off.map((x) => x.id).sort(), v.summary.updated_at], [['R-P2P-07'], 2, ['R2R-01', 'R2R-02', 'R2R-04'], '2026-12-24 09:00:00']);
  assert.equal((await ok(a, 'kr10', 'DELETE', '/KR10', { riskIds: ['R-R2R-01'] })).change!.removed, 0);
  await fails(a, 'kr10', 'DELETE', '/KR10', {}, 400);
});

test('복사: 없는 것만 더하거나 모두 바꾸고, 담당자와 제외한 항목은 가져오지 않는다', async () => {
  const a = await seeded('R-R2R-01', 'R-R2R-02', 'R-P2P-07');
  await ok(a, 'risk', 'PUT', '/KR10/R-R2R-01', { likelihood: 1, impact: 2, owner_id: 'kr10', note: '전자 기준' });
  await ok(a, 'risk', 'PUT', '/KR10/R-P2P-07', { status: '제외', note: '해당 없음' });
  await ok(a, 'risk', 'POST', '/KR30/add', { riskIds: ['R-R2R-02', 'R-TRY-01'] });
  await ok(a, 'risk', 'PUT', '/KR30/R-R2R-02', { likelihood: 5, owner_id: 'risk' });

  const merged = await ok(a, 'risk', 'POST', '/KR30/copy', { from: 'KR10', mode: 'merge' });
  assert.deepEqual([merged.change!.added, merged.change!.updated, merged.change!.removed], [1, 0, 0]);
  assert.deepEqual(rows(a, 'KR30').map((r) => r.risk_id), ['R-R2R-01', 'R-R2R-02', 'R-TRY-01']);
  const got = row(a, 'KR30', 'R-R2R-01');
  assert.deepEqual([got.likelihood, got.impact, got.note, got.owner_id, got.source], [1, 2, '전자 기준', null, '복사']);
  assert.equal(row(a, 'KR30', 'R-R2R-02').likelihood, 5, '있던 항목은 그대로 둔다');

  const replaced = await ok(a, 'risk', 'POST', '/KR30/copy', { from: 'KR10', mode: 'replace' });
  assert.deepEqual([replaced.change!.added, replaced.change!.updated, replaced.change!.removed], [0, 1, 1]);
  assert.deepEqual(rows(a, 'KR30').map((r) => [r.risk_id, r.likelihood, r.owner_id]), [['R-R2R-01', 1, null], ['R-R2R-02', 4, 'risk']], '이 법인이 정한 담당자는 남는다');
  assert.equal((await ok(a, 'risk', 'POST', '/KR30/copy', { from: 'KR10', mode: 'replace' })).change!.updated, 0);

  await fails(a, 'risk', 'POST', '/KR30/copy', { from: 'KR30', mode: 'merge' }, 400, /다른 법인/);
  await fails(a, 'risk', 'POST', '/KR30/copy', { from: 'HQ01', mode: 'replace' }, 400, /비어 있어/);
  assert.equal(rows(a, 'KR30').length, 2, '빈 Pool로 바꾸지 않는다');
  // 원본도 볼 수 있어야 한다
  await fails(a, 'kr10', 'POST', '/VN11/copy', { from: 'KR30', mode: 'merge' }, 403);
  await fails(a, 'vn11', 'POST', '/VN11/copy', { from: 'KR10', mode: 'merge' }, 403);
  await ok(a, 'kr10', 'POST', '/VN11/copy', { from: 'KR10', mode: 'merge' });
  assert.ok(!JSON.stringify((await a.call('vn11', 'GET', '/api/pool/VN11')).json.items).includes('KR10'));
});

test('권한 밖의 법인과 조회 전용 사용자는 아무것도 바꾸지 못한다', async () => {
  const a = await demoApp();
  const before = JSON.stringify([rows(a, 'KR10'), rows(a, 'KR20')]);
  const id = rows(a, 'KR10')[0].risk_id;
  const tries: [string, string, unknown][] = [['POST', '/add', { riskIds: ['R-P2P-01'] }], ['POST', '/copy', { from: 'KR20', mode: 'replace' }], ['PUT', `/${id}`, { likelihood: 1 }], ['DELETE', '', { riskIds: [id] }], ['POST', '/import', { rows: [{ risk_id: id, likelihood: 1 }] }]];
  for (const [m, p, b] of tries) {
    const [hidden, missing] = [await a.call('kr20', m, `/api/pool/KR10${p}`, b), await a.call('kr20', m, `/api/pool/ZZ99${p}`, b)];
    assert.deepEqual([hidden.status, hidden.json], [403, missing.json], `${m} ${p}`);
    await fails(a, 'audit', m, `/KR10${p}`, b, 403);
    assert.equal((await a.call(null, m, `/api/pool/KR10${p}`, b)).status, 401);
  }
  assert.equal(JSON.stringify([rows(a, 'KR10'), rows(a, 'KR20')]), before);
  assert.equal(audits(a).length, 0);
  a.close();
});

test('올리기: 모르는 번호와 틀린 행은 까닭과 함께 돌려주고 나머지는 반영한다', async () => {
  const a = await seeded('R-R2R-01', 'R-R2R-02', 'R-P2P-07');
  await ok(a, 'risk', 'PUT', '/KR10/R-R2R-01', { owner_id: 'kr10', note: '지울 수 없는 메모' });
  const r = await ok<PoolImportResult>(a, 'kr10', 'POST', '/KR10/import', { rows: [
    { risk_id: ' r-r2r-1 ', likelihood: '02', impact: 5 },
    { risk_id: 'R-R2R-02', likelihood: 4, impact: 4, note: null, status: '적용' },
    { risk_id: 'R-TRY-01', likelihood: null, note: '새로 넣은 항목' },
    { risk_id: 'R-XYZ-99', likelihood: 3 }, { risk_id: 'R-XYZ-99' },
    { risk_id: 'R-TRY-02', likelihood: 7 }, { risk_id: 'R-TRY-03', impact: '높음' }, { risk_id: '', likelihood: 3 },
    { risk_id: 'R-P2P-07', status: '제외' }, { risk_id: 'R-TRY-04', status: '모름' }, { risk_id: 'R-TRY-01', likelihood: 1 },
  ] });
  assert.deepEqual([r.added, r.updated, r.unchanged, r.unknown], [1, 1, 1, ['R-XYZ-99']]);
  assert.deepEqual(r.errors!.map((e) => [e.row, e.risk_id]), [[6, 'R-TRY-02'], [7, 'R-TRY-03'], [8, ''], [9, 'R-P2P-07'], [10, 'R-TRY-04'], [11, 'R-TRY-01']]);
  assert.match(r.errors![0].message, /발생가능성은 1부터 5까지/);
  assert.match(r.errors![5].message, /같은 번호/);
  const x = row(a, 'KR10', 'R-R2R-01');
  assert.deepEqual([x.likelihood, x.impact, x.note, x.owner_id], [2, 5, '지울 수 없는 메모', 'kr10'], '빈 칸은 바꾸지 않는다');
  assert.deepEqual([row(a, 'KR10', 'R-TRY-01').source, row(a, 'KR10', 'R-TRY-01').likelihood], ['엑셀', BASE_RISKS.find((b) => b.id === 'R-TRY-01')!.likelihood]);
  assert.equal(r.view.summary.total, 4);
  assert.equal(r.view.change!.on.length > 0, true);

  // 제외한 항목을 엑셀에서 '적용'으로만 바꾸면 제외한 까닭은 지운다
  await ok(a, 'kr10', 'POST', '/KR10/import', { rows: [{ risk_id: 'R-P2P-07', status: '제외', note: '해당 없음' }] });
  assert.equal(row(a, 'KR10', 'R-P2P-07').status, '제외');
  await ok(a, 'kr10', 'POST', '/KR10/import', { rows: [{ risk_id: 'R-P2P-07', status: '적용', note: '해당 없음' }] });
  assert.deepEqual([row(a, 'KR10', 'R-P2P-07').status, row(a, 'KR10', 'R-P2P-07').note], ['적용', null]);

  await fails(a, 'kr10', 'POST', '/KR10/import', { rows: Array(501).fill({ risk_id: 'R-P2P-01' }) }, 400, /500행까지.*501행/);
  await fails(a, 'kr10', 'POST', '/KR10/import', { rows: [] }, 400, /올릴 행이 없습니다/);
  await fails(a, 'kr10', 'POST', '/KR10/import', { rows: 'x' }, 400);
  const many = await ok<PoolImportResult>(a, 'kr10', 'POST', '/KR10/import', { rows: Array.from({ length: 500 }, (_, i) => (i < BASE_RISKS.length ? { risk_id: BASE_RISKS[i].id } : { risk_id: `R-NO-${i}` })) });
  assert.deepEqual([many.view.summary.total, many.added + many.unchanged!, many.unknown.length], [BASE_RISKS.length, BASE_RISKS.length, 500 - BASE_RISKS.length]);
});

test('Pool에서 빼고 탐지하면 새 알림이 닫히고, 다시 넣으면 살아난다', async () => {
  const a = await demoApp();
  const links = new Map(BASE_RISKS.map((r) => [r.id, [...r.indicators, ...r.detectors]]));
  const pick = a.mart.get<{ entity_code: string; indicator_id: string }>("SELECT entity_code, indicator_id FROM risk_alerts WHERE source = 'RULE' AND status = '신규' GROUP BY 1, 2 ORDER BY count(*) DESC, 1, 2")!;
  assert.ok(pick);
  const { entity_code: e, indicator_id: ind } = pick;
  const fresh = (): number => a.mart.get<{ n: number }>("SELECT count(*) AS n FROM risk_alerts WHERE entity_code = :e AND indicator_id = :ind AND status = '신규'", { e, ind })!.n;
  const working = (): number => a.mart.get<{ n: number }>("SELECT count(*) AS n FROM risk_alerts WHERE entity_code = :e AND indicator_id = :ind AND status NOT IN ('신규', '종결')", { e, ind })!.n;
  const [n, w] = [fresh(), working()];
  assert.ok(n > 0);
  const riskIds = rows(a, e).filter((r) => r.status === '적용' && links.get(r.risk_id)!.includes(ind)).map((r) => r.risk_id);
  const out = await ok(a, 'risk', 'DELETE', `/${e}`, { riskIds });
  assert.ok(out.change!.off.some((x) => x.id === ind));
  assert.equal(fresh(), n, 'Pool을 바꾸는 것만으로 알림을 건드리지 않는다');
  await a.ctx.detect({ trigger: '설정 변경', codes: [e], only: [ind] });
  assert.deepEqual([fresh(), working()], [0, w], '사람이 처리하던 건은 남는다');
  const back = await ok(a, 'risk', 'POST', `/${e}/add`, { riskIds });
  assert.ok(back.change!.on.some((x) => x.id === ind));
  await a.ctx.detect({ trigger: '설정 변경', codes: [e], only: [ind] });
  assert.equal(fresh(), n);
  a.close();
});

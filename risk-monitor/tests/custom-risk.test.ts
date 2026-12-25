// 직접 만든 리스크 항목: 만들기, 검사, 권한, 지우기, 탐지 연결
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testApp } from './helpers/app.ts';
import type { TestApp } from './helpers/app.ts';
import type { LibraryItem, Recommendation } from '../src/core/api/contract.ts';
import { BASE_RISKS } from '../src/core/library/index.ts';
import type { LibraryRisk } from '../src/core/types.ts';
import { toBody, toForm } from '../src/web/pages/library/draft.ts';
import { matches, readFilter } from '../src/web/pages/library/filter.ts';

const BODY = {
  name: '설 명절 선물 구매의 개인 유용', statement: '명절 선물을 대량으로 사면서 받는 사람 명단을 남기지 않으면, 일부를 개인이 가져가도 알기 어렵습니다.', type: '부정', industries: ['COMMON'], chains: ['PROC'], process: 'P2P', subprocess: '구매 요청',
  causes: ['수령 명단을 받지 않음'], impacts: ['비용 과다 지출'], likelihood: 3, impact: 2, controls: [{ name: '총무팀장이 수령 명단과 구매 수량을 맞춰 본다', type: '적발', method: '수동' }], indicators: ['P2P-06'], detectors: ['AI-PAY'], regulations: [],
};
const make = async (a: TestApp, over: object = {}, user = 'risk') => a.call<LibraryRisk & { error?: { message: string } }>(user, 'POST', '/api/library', { ...BODY, ...over });

test('번호를 이어 붙이고 목록에 나온다. 지운 번호는 다시 쓰지 않는다', async () => {
  const a = testApp();
  assert.equal((await a.call<LibraryRisk[]>('vn11', 'GET', '/api/library')).json.length, BASE_RISKS.length);
  const one = await make(a);
  assert.equal(one.status, 200, JSON.stringify(one.json));
  assert.deepEqual([one.json.id, one.json.custom], ['R-USR-001', true]);
  assert.equal((await make(a, { name: '둘째 항목' })).json.id, 'R-USR-002');
  assert.equal((await a.call('risk', 'DELETE', '/api/library/R-USR-002')).status, 200);
  assert.equal((await a.call('risk', 'DELETE', '/api/library/R-USR-002')).status, 404);
  assert.equal((await make(a, { name: '셋째 항목', id: 'R-P2P-01', custom: false })).json.id, 'R-USR-003', '보낸 번호는 쓰지 않는다');
  const list = (await a.call<LibraryRisk[]>('vn11', 'GET', '/api/library')).json;
  assert.deepEqual(list.filter((r) => r.custom).map((r) => r.id), ['R-USR-001', 'R-USR-003']);
  assert.equal(list.filter((r) => r.id === 'R-P2P-01').length, 1);
  assert.equal((await make(a)).status, 409, '같은 이름은 두 번 만들지 않는다');
  assert.equal((await make(a, { name: BASE_RISKS[0].name.replace(' ', '  ') })).status, 409);
  assert.deepEqual(a.sys.all<{ action: string }>("SELECT action FROM audit_log WHERE action LIKE '라이브러리%' ORDER BY id").map((x) => x.action), ['라이브러리 추가', '라이브러리 추가', '라이브러리 삭제', '라이브러리 추가']);
});

test('잘못된 값은 무엇이 틀렸는지 알려 주고 저장하지 않는다', async () => {
  const a = testApp();
  const bad: [object, RegExp][] = [
    [{ name: ' ' }, /이름을 적어/], [{ name: '가'.repeat(61) }, /60자 이하/], [{ statement: '짧다' }, /10자 이상/], [{ statement: '가'.repeat(301) }, /300자 이하/], [{ type: '기타' }, /리스크 유형/],
    [{ industries: ['SPACE'] }, /산업 목록에 없는 값입니다: SPACE/], [{ industries: [] }, /산업을 하나 이상/], [{ chains: ['XX'] }, /밸류체인/], [{ process: 'ZZZ' }, /업무 프로세스/],
    [{ indicators: ['P2P-99'] }, /없는 지표입니다: P2P-99/], [{ indicators: ['AI-PAY'] }, /없는 지표/], [{ indicators: ['constructor'] }, /없는 지표/], [{ detectors: ['P2P-01'] }, /없는 탐지기/],
    [{ likelihood: 0 }, /발생가능성은 1부터 5/], [{ impact: 5.5 }, /영향은 1부터 5/], [{ impact: '3' }, /1부터 5/], [{ causes: [] }, /원인을 하나 이상/], [{ causes: Array.from({ length: 11 }, (_, i) => `원인 ${i}`) }, /10개까지/],
    [{ controls: [{ name: 'x', type: '교정', method: '수동' }] }, /예방이나 적발/], [{ controls: [{ name: '', type: '예방', method: '수동' }] }, /통제 내용을/], [{ overseas: true, domestic: true }, /함께 고를 수 없습니다/],
    [{ countries: ['VN'] }, /해외법인에 특히 중요한 리스크에만/], [{ overseas: true, countries: ['VN', 'ZZ'] }, /나라 목록에 없는 값입니다: ZZ/], [{ overseas: true, countries: ['KR'] }, /나라 목록에 없는 값입니다: KR/], [{ name: undefined }, /글자로/],
  ];
  for (const [over, message] of bad) {
    const r = await make(a, over);
    assert.equal(r.status, 400, JSON.stringify([over, r.json]));
    assert.match(r.json.error!.message, message);
  }
  assert.equal(a.sys.get<{ n: number }>('SELECT count(*) AS n FROM custom_risks')!.n, 0);
  const ok = await make(a, { name: '  공백이   많은\n이름 ', causes: ['같은 원인', '같은 원인 ', ''], indicators: ['P2P-06', 'P2P-06'] });
  assert.deepEqual([ok.json.name, ok.json.causes, ok.json.indicators], ['공백이 많은 이름', ['같은 원인'], ['P2P-06']]);
});

test('기본 항목은 고칠 수 없고, 권한이 없는 역할은 만들 수 없다', async () => {
  const a = testApp();
  for (const m of ['PUT', 'DELETE']) {
    const r = await a.call('admin', m, '/api/library/R-P2P-01', BODY);
    assert.equal(r.status, 403);
    assert.match(r.json.error.message, /기본 라이브러리/);
    assert.equal((await a.call('admin', m, '/api/library/R-USR-404', BODY)).status, 404);
  }
  await make(a);
  for (const user of ['kr10', 'vn11', 'audit']) {
    assert.equal((await make(a, { name: '다른 이름' }, user)).status, 403);
    assert.equal((await a.call(user, 'PUT', '/api/library/R-USR-001', BODY)).status, 403);
    assert.equal((await a.call(user, 'DELETE', '/api/library/R-USR-001')).status, 403);
  }
  assert.equal((await a.call(null, 'GET', '/api/library')).status, 401);
});

test('Pool에 들어 있으면 지우지 못하고, 볼 수 없는 법인은 수로만 알려 준다', async () => {
  const a = testApp();
  await make(a);
  for (const e of ['KR10', 'KR30', 'VN11']) assert.equal((await a.call('risk', 'POST', `/api/pool/${e}/add`, { riskIds: ['R-USR-001'] })).status, 200);
  const all = await a.call('risk', 'DELETE', '/api/library/R-USR-001');
  assert.equal(all.status, 409);
  assert.match(all.json.error.message, /누리벨전자, 누리벨전자 베트남, 누리벨건설의 Pool에 들어 있어/);
  a.sys.run(`UPDATE users SET scope = '["KR10"]' WHERE id = 'risk'`);
  const some = await a.call('risk', 'DELETE', '/api/library/R-USR-001');
  assert.equal(some.status, 409);
  assert.match(some.json.error.message, /누리벨전자, 누리벨전자 베트남, 그리고 담당하지 않는 법인 1곳의 Pool/);
  assert.ok(!some.json.error.message.includes('건설'));
  // 글은 고칠 수 있지만, 보이지 않는 법인의 탐지를 켜고 끄게 되는 변경은 막는다
  const put = (over: object) => a.call('risk', 'PUT', '/api/library/R-USR-001', { ...BODY, ...over });
  assert.equal((await put({ impact: 4, name: '명절 선물 구매' })).json.name, '명절 선물 구매');
  const blocked = await put({ indicators: [] });
  assert.equal(blocked.status, 403);
  assert.match(blocked.json.error.message, /법인 1곳/);
  a.sys.run(`UPDATE users SET scope = '["*"]' WHERE id = 'risk'`);
  assert.deepEqual((await put({ indicators: [] })).json.indicators, []);
  for (const e of ['KR10', 'KR30', 'VN11']) await a.call('risk', 'DELETE', `/api/pool/${e}`, { riskIds: ['R-USR-001'] });
  assert.equal((await a.call('risk', 'DELETE', '/api/library/R-USR-001')).status, 200);
});

test('직접 만든 리스크를 담으면 이어 둔 지표가 그 법인에서만 돈다', async () => {
  const a = testApp();
  await make(a, { detectors: [] });
  for (const e of ['KR10', 'KR30']) a.add('payments', { entity_code: e, payment_id: `P-${e}`, vendor_id: 'V1', paid_at: '2026-12-10 10:00:00', amount_krw: 5_000_000, created_by: 'E1', approved_by: 'E1' });
  const v = await a.call('risk', 'POST', '/api/pool/KR10/add', { riskIds: ['R-USR-001'] });
  assert.deepEqual(v.json.change.on, [{ id: 'P2P-06', name: '작성자와 승인자가 같은 지급' }]);
  await a.ctx.detect({ trigger: '직접 실행' });
  assert.deepEqual(a.mart.all<{ ref_id: string }>("SELECT ref_id FROM risk_alerts WHERE indicator_id = 'P2P-06'").map((x) => x.ref_id), ['P-KR10']);
  const x = (await a.call('risk', 'GET', '/api/pool/KR10')).json.items[0];
  // 발생가능성 3, 영향 2에 경고 알림 하나
  assert.deepEqual([x.open, x.current, x.risk.custom], [1, 8, true]);
});

test('나라를 적어 만든 리스크는 그 나라의 법인에만 권한다', async () => {
  const a = testApp();
  const law = (await make(a, { name: '현지 노동허가가 끝난 직원의 근무', overseas: true, countries: ['VN', 'VN'], likelihood: 4, impact: 4 })).json;
  const any = (await make(a, { name: '해외 주재원의 이중 급여', overseas: true, likelihood: 4, impact: 4 })).json;
  assert.deepEqual([law.countries, any.countries], [['VN'], undefined]);
  assert.equal((await a.call('risk', 'POST', '/api/entities', { entity_code: 'US77', entity_name: '누리벨전자 미국', short_name: '전자 미국', entity_type: 'OVERSEAS', parent_code: 'KR10', country: 'US', currency: 'USD', industry: 'MFG', erp_system: '', ownership_pct: 100, timezone: 'America/New_York', approval_limit_krw: 50_000_000, materiality_krw: 100_000_000 })).status, 200);
  const rec = async (e: string) => new Map((await a.call<Recommendation[]>('risk', 'GET', `/api/pool/${e}/recommend`)).json.map((r) => [r.risk.id, r]));
  const [vn, us] = [await rec('VN11'), await rec('US77')];
  assert.deepEqual([vn.get(law.id)?.mandatory, vn.get(law.id)?.reasons.includes('베트남 법인에서 특히 살펴볼 유형')], [true, true]);
  assert.equal(us.get(law.id), undefined);
  for (const m of [vn, us]) assert.ok(m.get(any.id)?.reasons.includes('해외법인에서 함께 살펴볼 유형'));
  // 라이브러리의 '새로 담을 만한 것'도 같은 기준으로 거른다
  const list = (await a.call<LibraryItem[]>('risk', 'GET', '/api/library')).json;
  const fresh = (to: string, abroad: string | false) => new Set(list.filter((r) => matches(r, { ...readFilter(new URLSearchParams({ to, is: 'new' })), abroad })).map((r) => r.id));
  assert.deepEqual([fresh('VN11', 'VN').has(law.id), fresh('US77', 'US').has(law.id), fresh('KR10', false).has(law.id)], [true, false, false]);
  assert.deepEqual([fresh('VN11', 'VN').has('R-TRY-09'), fresh('US77', 'US').has('R-TRY-09')], [true, false]);
  // 기본 항목을 복사해 고칠 때도 나라가 따라오고, 모든 법인으로 바꾸면 빠진다
  const form = toForm(BASE_RISKS.find((r) => r.id === 'R-TRY-09'), true);
  assert.deepEqual([toBody(form, () => false).countries, toBody({ ...form, where: 'all' }, () => false).countries], [BASE_RISKS.find((r) => r.id === 'R-TRY-09')!.countries, undefined]);
});

test('직접 만든 지표도 리스크에 이을 수 있고, 필요한 표를 SQL에서 알아낸다', async () => {
  const a = testApp();
  a.sys.run("INSERT INTO custom_indicators (id, name, process, sql, severity, entities) VALUES ('C-001', '큰 지급', 'P2P', 'SELECT entity_code, payment_id, amount_krw FROM payments WHERE amount_krw > 1000000', 2, '[\"KR30\"]')");
  assert.equal((await make(a, { indicators: ['C-001'], detectors: [] })).status, 200);
  const v = (await a.call('risk', 'POST', '/api/pool/KR10/add', { riskIds: ['R-USR-001'] })).json;
  assert.deepEqual(v.change.on, [{ id: 'C-001', name: '큰 지급' }]);
  assert.deepEqual([v.items[0].indicators[0].ready, v.readiness.map((r: { table: string }) => r.table)], [false, ['payments']]);
});

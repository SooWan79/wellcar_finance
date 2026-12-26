// 관리 API: 사용자, 설정, 작업 기록, 알림함
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testApp } from './helpers/app.ts';
import type { TestApp } from './helpers/app.ts';
import { demoApp } from './helpers/demo.ts';
import type { AuditItem, Notice, Page, Session, Settings, UserRow } from '../src/core/api/contract.ts';
import { weakPassword } from '../src/core/auth/password.ts';
import { settingsOf } from '../src/core/services/admin.ts';
import { writeAudit } from '../src/core/api/kit.ts';

const PASS = '파란 우산 셋 77';
const HAN = { login: 'han.sora', name: '한소라', title: '건설 감사팀', role: 'entity', scope: ['KR30'], password: PASS };
const session = (a: TestApp, u: string) => a.sys.run("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (:t, :u, '0', '9')", { t: `t-${u}-${Math.random()}`, u });
const sessions = (a: TestApp, u: string) => Number(a.sys.get<{ n: number }>('SELECT count(*) AS n FROM sessions WHERE user_id = :u', { u })!.n);
const logs = (a: Pick<TestApp, 'sys'>) => a.sys.all<{ action: string; target: string | null; detail: string | null }>('SELECT action, target, detail FROM audit_log ORDER BY id');

test('사용자를 추가하면 그 범위로 쓸 수 있고, 비밀번호는 어디에도 남지 않는다', async () => {
  const a = testApp();
  const made = await a.call<UserRow>('admin', 'POST', '/api/users', HAN);
  assert.equal(made.status, 200, JSON.stringify(made.json));
  assert.deepEqual([made.json.login, made.json.scope, made.json.scope_label, made.json.active, made.json.has_password, made.json.last_login_at], ['han.sora', ['KR30'], '건설', true, true, null]);
  assert.deepEqual((await a.call<Session>(made.json.id, 'GET', '/api/session')).json.entities.map((e) => e.entity_code), ['KR30']);
  session(a, made.json.id);
  const reset = await a.call('admin', 'POST', `/api/users/${made.json.id}/password`, { password: '노란 장화 둘 88' });
  assert.deepEqual([reset.status, reset.json, sessions(a, made.json.id)], [200, { ok: true, self: false }, 0]);
  assert.equal(await a.ctx.verifyPassword('노란 장화 둘 88', a.sys.get<{ h: string }>('SELECT pass_hash AS h FROM users WHERE id = :id', { id: made.json.id })!.h), true);
  const seen = JSON.stringify([made.json, reset.json, (await a.call('admin', 'GET', '/api/users')).json, (await a.call('admin', 'GET', '/api/audit')).json, logs(a)]);
  for (const s of ['우산', '장화', 'pass_hash', 'h:']) assert.ok(!seen.includes(s), s);
  assert.deepEqual(logs(a).map((l) => l.action), ['사용자 추가', '비밀번호 다시 정함']);
});

test('사용자 입력이 잘못되면 받지 않는다', async () => {
  const a = testApp();
  const bad: [object, number, RegExp][] = [
    [{ login: 'ab' }, 400, /3자 이상/], [{ login: '한글이름' }, 400, /영문/], [{ login: 'a b c' }, 400, /영문/], [{ login: 'ADMIN' }, 409, /이미 쓰고 있는/],
    [{ name: ' ' }, 400, /이름을 적어/], [{ name: '가'.repeat(51) }, 400, /50자/], [{ title: '가\n나' }, 400, /줄바꿈/], [{ role: 'boss' }, 400, /역할을 목록에서/],
    [{ scope: [] }, 400, /한 곳 이상/], [{ scope: ['KR30', 'ZZ99'] }, 400, /ZZ99 법인을 찾을 수 없습니다/],
    [{ password: '짧은비밀' }, 400, /10자 이상/], [{ password: 'password123' }, 400, /알아맞히기 쉬운/], [{ password: 'my-han.sora-1' }, 400, /아이디를 넣지/],
  ];
  for (const [x, status, re] of bad) {
    const r = await a.call('admin', 'POST', '/api/users', { ...HAN, ...x });
    assert.equal(r.status, status, `${JSON.stringify(x)} ${JSON.stringify(r.json)}`);
    assert.match(r.json.error.message, re);
  }
  // 비밀번호를 섞는 동안 같은 아이디로 두 번 눌러도 한 명만 생긴다
  const twice = await Promise.all([a.call('admin', 'POST', '/api/users', HAN), a.call('admin', 'POST', '/api/users', { ...HAN, login: 'HAN.sora' })]);
  assert.deepEqual(twice.map((r) => r.status).sort(), [200, 409]);
  for (const p of ['1234567890', '1111111111', 'abcabcabcabc', 'qwertyuiop', 'abcdefghij', 'Welcome2026!', '2026-12-24', 'admin12345', '1q2w3e4r5t', 'kx7-moon']) assert.ok(weakPassword(p, 'kim'), p);
  for (const p of ['kx7-moon-42', '파란 우산 셋 77', 'correct horse battery']) assert.equal(weakPassword(p, 'kim'), null, p);
});

test('사용자 관리는 시스템 관리자만 한다', async () => {
  const a = testApp();
  for (const u of ['risk', 'kr10', 'audit']) {
    for (const [m, p, b] of [['GET', '/api/users'], ['POST', '/api/users', HAN], ['PUT', '/api/users/admin', { active: false }], ['POST', '/api/users/admin/password', { password: PASS }]] as const) assert.equal((await a.call(u, m, p, b)).status, 403, `${u} ${m}`);
  }
  assert.equal((await a.call(null, 'GET', '/api/users')).status, 401);
  assert.equal((await a.call('admin', 'PUT', '/api/users/nobody', { name: 'x' })).status, 404);
  assert.equal((await a.call('admin', 'POST', '/api/users/nobody/password', { password: PASS })).status, 404);
});

test('마지막 관리자와 자기 자신은 막지 못한다', async () => {
  const a = testApp();
  const put = (by: string, id: string, b: object) => a.call(by, 'PUT', `/api/users/${id}`, b);
  assert.match((await put('admin', 'admin', { active: false })).json.error.message, /자기 자신/);
  assert.match((await put('admin', 'admin', { role: 'risk' })).json.error.message, /마지막 관리자/);
  assert.deepEqual((await put('admin', 'kr10', { role: 'admin' })).json.scope, ['*']);
  assert.equal((await put('admin', 'kr10', { active: false })).status, 200);
  assert.match((await put('admin', 'admin', { role: 'risk' })).json.error.message, /마지막 관리자/, '멈춘 관리자는 세지 않는다');
  await put('admin', 'kr10', { active: true });
  // 두 관리자가 서로를 동시에 멈춰도 한 명은 남는다
  const both = await Promise.all([put('admin', 'kr10', { active: false }), put('kr10', 'admin', { active: false })]);
  assert.ok(both.some((r) => r.status === 200));
  assert.equal(a.sys.get<{ n: number }>("SELECT count(*) AS n FROM users WHERE role = 'admin' AND active = 1")!.n, 1);
});

test('멈추면 바로 끊기고, 범위를 줄이면 볼 수 없는 소식도 사라진다', async () => {
  const a = testApp();
  session(a, 'risk'); session(a, 'risk'); session(a, 'admin');
  a.mart.run("INSERT INTO risk_alerts (alert_id, entity_code, status, dedupe_key) VALUES ('A-1', 'KR30', '신규', 'a'), ('A-2', 'VN11', '신규', 'b')");
  for (const l of ['#alert-A-1', '#alert-A-2', '#alerts', null]) a.sys.run("INSERT INTO notifications (user_id, at, kind, title, link) VALUES ('risk', '2026-12-24 08:00:00', '알림', 'x', :l)", { l });
  const cut = await a.call<UserRow>('admin', 'PUT', '/api/users/risk', { role: 'entity', scope: ['KR10'], title: '전자 준법팀' });
  assert.deepEqual([cut.json.role, cut.json.scope_label, cut.json.title], ['entity', '전자', '전자 준법팀']);
  assert.equal(sessions(a, 'risk'), 2, '역할만 바꾸면 로그인은 이어진다');
  assert.deepEqual((await a.call<Notice[]>('risk', 'GET', '/api/notifications')).json.map((n) => n.link).sort(), ['#alert-A-2', '#alerts', null].sort());
  assert.equal((await a.call('risk', 'GET', '/api/audit')).status, 403);
  assert.equal((await a.call<UserRow>('admin', 'PUT', '/api/users/risk', { active: false })).json.active, false);
  assert.deepEqual([sessions(a, 'risk'), sessions(a, 'admin')], [0, 1]);
  assert.equal((await a.call('risk', 'GET', '/api/notifications')).status, 401);
  const n = logs(a).length;
  assert.equal((await a.call('admin', 'PUT', '/api/users/risk', { active: false, name: '리스크팀' })).status, 200);
  assert.equal(logs(a).length, n, '바뀐 것이 없으면 기록하지 않는다');
  assert.deepEqual(JSON.parse(logs(a)[0].detail!), { 직책: '없음에서 전자 준법팀으로', 역할: '리스크 관리자에서 법인 담당자로', '볼 수 있는 법인': '모든 법인에서 전자로', 아이디: 'risk' });
});

test('역할이나 범위를 바꾸고 멈추면, 이제 맡을 수 없는데 그 사람 앞으로 남은 알림과 리스크를 알려 준다', async () => {
  const give = (a: TestApp) => {
    a.mart.run(`INSERT INTO risk_alerts (alert_id, entity_code, status, assignee_id, dedupe_key) VALUES ('A-1', 'KR10', '신규', 'kr10', 'a'), ('A-2', 'VN11', '확인중', 'kr10', 'b'), ('A-3', 'KR10', '종결', 'kr10', 'c'), ('A-4', 'KR10', '신규', 'risk', 'd')`);
    for (const [e, r, s, who] of [['KR10', 'R-P2P-01', '적용', 'kr10'], ['KR10', 'R-P2P-02', '적용', 'kr10'], ['VN11', 'R-P2P-01', '적용', 'kr10'], ['KR10', 'R-P2P-03', '제외', 'kr10'], ['KR10', 'R-P2P-04', '적용', 'risk']]) a.sys.run('INSERT INTO pool_items (entity_code, risk_id, status, owner_id) VALUES (:e, :r, :s, :who)', { e, r, s, who });
  };
  // 전자에서 베트남으로 좁히면 전자의 것만, 조회만 하게 하거나 멈추면 모두 남는다
  for (const [body, left] of [[{ scope: ['VN11'] }, { alerts: 1, risks: 2 }], [{ scope: ['KR30'] }, { alerts: 2, risks: 3 }], [{ role: 'auditor' }, { alerts: 2, risks: 3 }], [{ active: false }, { alerts: 2, risks: 3 }], [{ scope: ['HQ01'] }, undefined], [{ name: '전자 새 담당' }, undefined]] as const) {
    const a = testApp();
    give(a);
    const r = await a.call<UserRow>('admin', 'PUT', '/api/users/kr10', body);
    assert.deepEqual([r.status, r.json.left], [200, left], JSON.stringify(body));
    // 저절로 다른 사람에게 넘기지 않는다
    assert.deepEqual(a.mart.all<{ w: string }>("SELECT assignee_id AS w FROM risk_alerts ORDER BY alert_id").map((x) => x.w), ['kr10', 'kr10', 'kr10', 'risk']);
  }
});

test('지운 법인 코드가 범위에 남아 있어도 화면과 수정이 된다', async () => {
  const a = testApp();
  a.sys.run(`UPDATE users SET scope = '["KR30","ZZ99"]' WHERE id = 'kr10'`);
  a.sys.run(`UPDATE users SET scope = '["ZZ99"]' WHERE id = 'vn11'`);
  assert.equal((await a.call('admin', 'GET', '/api/users')).status, 200);
  for (const u of ['kr10', 'vn11']) for (const p of ['/api/session', '/api/entities', '/api/notifications', '/api/settings']) assert.equal((await a.call(u, 'GET', p)).status, 200);
  assert.deepEqual((await a.call('admin', 'PUT', '/api/users/kr10', { name: '새 이름', scope: ['KR30', 'ZZ99', 'KR10'] })).json.scope, ['KR30', 'KR10']);
  assert.equal((await a.call('admin', 'PUT', '/api/users/vn11', { name: '새 이름', scope: ['ZZ99'], active: false })).status, 200, '범위를 건드리지 않은 수정은 막지 않는다');
});

test('가상 자료에서는 처음 들어가는 관리자를 막지 못한다', async () => {
  const a = await demoApp();
  assert.equal((await a.call('admin', 'PUT', '/api/users/risk', { role: 'admin' })).status, 200);
  for (const b of [{ role: 'risk' }, { active: false }]) assert.match((await a.call('risk', 'PUT', '/api/users/admin', b)).json.error.message, /가상 자료에서는/);
  assert.equal((await a.call('admin', 'PUT', '/api/users/kr20', { role: 'auditor', scope: ['KR20', 'KR30'] })).status, 200);
  assert.equal((await a.call<Session>('kr20', 'GET', '/api/session')).json.demoUsers.find((u) => u.id === 'kr20')!.scopeLabel, '케미칼, 건설');
  a.close();
});

test('설정: 일부만 바꾸고, 웹훅 주소는 맡은 사람에게만 보인다', async () => {
  const a = testApp();
  const first = (await a.call<Settings>('kr10', 'GET', '/api/settings')).json;
  // 정한 시각이 지났는데 아직 점검하지 않은 새 서버라 다음 점검은 지금이다
  assert.deepEqual(first, { groupName: '우리 그룹', alertWindowDays: 90, detectAt: '06:30', nextDetectAt: '2026-12-24 09:00:00', notifySeverity: 4, webhookUrl: null, llm: { enabled: true, sendRows: true }, maskPii: true });
  const hook = 'https://hooks.example.com/T0/secret-token';
  const r = await a.call<Settings>('admin', 'PUT', '/api/settings', { detectAt: '05:10', webhookUrl: ` ${hook} `, llm: { sendRows: false }, alertWindowDays: 120 });
  assert.deepEqual(r.json, { ...first, detectAt: '05:10', webhookUrl: hook, llm: { enabled: true, sendRows: false }, alertWindowDays: 120 });
  assert.equal((await a.call<Settings>('admin', 'GET', '/api/settings')).json.webhookUrl, hook);
  for (const u of ['risk', 'kr10', 'audit']) {
    assert.equal((await a.call<Settings>(u, 'GET', '/api/settings')).json.webhookUrl, null);
    assert.equal((await a.call(u, 'PUT', '/api/settings', { maskPii: false })).status, 403);
  }
  assert.ok(!JSON.stringify(logs(a)).includes('secret-token'));
  assert.deepEqual(JSON.parse(logs(a)[0].detail!), { '알림을 만드는 기간': '90일에서 120일로', '탐지 시각': '06:30에서 05:10으로', 웹훅: 'hooks.example.com 주소로 바꿈', '언어 모델에 자료 보내기': '켬에서 끔으로' });
  const { nextDetectAt, ...rest } = r.json;
  assert.equal(nextDetectAt, '2026-12-24 09:00:00');
  assert.deepEqual((await a.call<Settings>('admin', 'PUT', '/api/settings', { detectAt: '', webhookUrl: '' })).json, { ...rest, detectAt: null, webhookUrl: null });
  assert.equal((await a.call('admin', 'PUT', '/api/settings', {})).status, 200);
  assert.equal(logs(a).length, 2);
});

test('설정: 범위를 벗어난 값과 안쪽을 가리키는 웹훅은 받지 않는다', async () => {
  const a = testApp();
  const urls = ['http://hooks.example.com', 'javascript:alert(1)', '글자', 'https://user:pw@hooks.example.com', 'https://localhost/x', 'https://127.0.0.1/', 'https://0x7f.1/', 'https://2130706433/', 'https://10.0.0.8/', 'https://169.254.169.254/latest', 'https://8.8.8.8/', 'https://[::1]/', 'https://[::ffff:10.0.0.1]/', 'https://erp/', 'https://erp.internal/', 'https://db.corp./', 'https://x.LOCAL/'];
  for (const b of [{ alertWindowDays: 29 }, { alertWindowDays: 366 }, { alertWindowDays: 90.5 }, { alertWindowDays: '90' }, { detectAt: '24:00' }, { detectAt: '6:30' }, { notifySeverity: 0 }, { notifySeverity: 5 }, { groupName: ' ' }, { maskPii: 'no' }, { maskPii: null }, { llm: { enabled: 1 } }, { maskPii: false, detectAt: 'x' }, ...urls.map((webhookUrl) => ({ webhookUrl }))]) {
    const r = await a.call('admin', 'PUT', '/api/settings', b);
    assert.equal(r.status, 400, `${JSON.stringify(b)} ${JSON.stringify(r.json)}`);
  }
  assert.equal(a.sys.get<{ n: number }>('SELECT count(*) AS n FROM settings')!.n, 0);
  assert.deepEqual(settingsOf(a.ctx, true).maskPii, true);
});

test('작업 기록: 최근 것부터, 찾기와 쪽 나누기, 읽을 수 있는 문장', async () => {
  const a = await demoApp();
  await a.call('admin', 'PUT', '/api/entities/VN11', { ownership_pct: 99 });
  const get = (q = '') => a.call<Page<AuditItem>>('admin', 'GET', `/api/audit${q}`).then((r) => r.json);
  const all = await get();
  assert.equal(all.total, a.sys.get<{ n: number }>('SELECT count(*) AS n FROM audit_log')!.n);
  assert.equal(all.rows.length, 50);
  assert.ok(all.rows.every((r, i) => !i || all.rows[i - 1].at >= r.at));
  assert.deepEqual([all.rows[0].text, all.rows[0].detail_text], ['임하준 님이 누리벨전자 베트남의 법인 정보를 바꿨습니다.', '법인은 전자 베트남, 지분율은 100%에서 99%로']);
  const p2 = await get('?page=2&size=10');
  assert.deepEqual(p2.rows.map((r) => r.id), all.rows.slice(10, 20).map((r) => r.id));
  assert.deepEqual((await get('?page=9999')).rows, []);
  const like = (s: string) => a.sys.get<{ n: number }>('SELECT count(*) AS n FROM audit_log WHERE instr(user_name, :s) OR instr(action, :s) OR instr(target, :s) OR instr(detail, :s)', { s })!.n;
  for (const s of ['구자훈', '알림 처리', '종결', 'A-10']) assert.equal((await get(`?q=${encodeURIComponent(s)}`)).total, like(s), s);
  assert.equal((await get(`?q=${encodeURIComponent('%')}`)).total, like('%'));
  assert.equal((await get(`?q=${encodeURIComponent("' OR 1=1 --")}`)).total, 0);
  assert.equal((await get(`?q=${encodeURIComponent('전자 베트남')}`)).rows[0].id, all.rows[0].id, '법인 이름으로도 찾는다');
  assert.equal((await a.call('kr20', 'GET', '/api/audit')).status, 403);
  a.close();
});

test('작업 기록: 코드값과 빈 항목 대신 화면에서 부르는 말로 적는다', async () => {
  const a = await demoApp();
  const by = { id: 'risk', name: '서민영' };
  const said = async (action: string, target: string, detail: Record<string, unknown>) => {
    writeAudit(a.ctx, by, null, action, target, detail);
    const r = (await a.call<Page<AuditItem>>('admin', 'GET', '/api/audit?size=1')).json.rows[0];
    return [r.text, r.detail_text];
  };
  assert.deepEqual((await said('연결 고치기', 'x', { 종류: 'sample', 비밀번호: '그대로' }))[1], '종류는 견본 ERP');
  assert.equal((await said('연결 시험', 'x', { 결과: '성공', 주소: '' }))[1], '결과는 성공');
  assert.equal((await said('맞춘 표 저장', '본사 ERP', { 표: ['payments', 'ap_invoices'] }))[1], '표는 지급, 매입 송장', '표는 자료의 영어 이름으로 적지 않는다');
  assert.equal((await said('증빙 올리기', '영수증.png', { 이름: '영수증.png', 읽은방법: 'sample' }))[1], '읽은 방법은 미리 읽어 둔 견본');
  assert.equal((await said('심층 분석', 'RPT', { 목표: '지급을 살펴보고 알려 주세요.', 범위: '누리벨그룹 전체' }))[1], '목표는 "지급을 살펴보고 알려 주세요.", 범위는 누리벨그룹 전체');
  const id = a.ctx.mart.get<{ id: string }>('SELECT alert_id AS id FROM risk_alerts LIMIT 1')!.id;
  const [text, rest] = await said('알림 처리', id, { 상태: '조치중' });
  assert.match(text!, /의 상태를 조치중으로 바꿨습니다\.$/);
  assert.equal(rest, null, '문장에 적은 상태를 되풀이하지 않는다');
  a.close();
});

test('작업 기록: 코드가 남기는 모든 일에 읽을 수 있는 문장이 있다', async () => {
  const a = await demoApp();
  const actions = new Set<string>();
  const walk = (dir: string): void => { for (const f of readdirSync(dir, { withFileTypes: true })) { const p = `${dir}/${f.name}`; if (f.isDirectory()) walk(p); else if (p.endsWith('.ts')) for (const m of readFileSync(p, 'utf8').matchAll(/\baudit\(c, ([^,)]+|b\.kind === [^,)]+)/g)) for (const q of m[1].matchAll(/'([^']+)'/g)) if (q[1] !== '소명') actions.add(q[1]); } };
  walk(`${import.meta.dirname}/../src/core/api/routes`);
  for (const f of ['auth.ts', 'main.ts']) for (const m of readFileSync(`${import.meta.dirname}/../src/server/${f}`, 'utf8').matchAll(/writeAudit\([^\n]*?'([가-힣 ]+)'/g)) actions.add(m[1]);
  assert.ok(actions.size > 30, `${actions.size}`);
  for (const x of actions) writeAudit(a.ctx, { id: 'risk', name: '서민영' }, null, x, '대상');
  const { rows } = (await a.call<Page<AuditItem>>('admin', 'GET', `/api/audit?size=${actions.size}`)).json;
  assert.deepEqual(rows.filter((r) => r.text?.includes('작업을 했습니다')).map((r) => r.action), []);
  a.close();
});

test('작업 기록: 일부 법인만 맡은 사람은 자기 법인의 일과 자기가 한 일만 본다', async () => {
  const a = await demoApp();
  const by = (id: string, name: string) => ({ id, name });
  writeAudit(a.ctx, by('risk', '서민영'), null, '가', 'x', { 법인: 'VN11' });
  writeAudit(a.ctx, by('risk', '서민영'), null, '나', 'x', { 법인: ['VN11', 'KR10'] });
  writeAudit(a.ctx, by('risk', '서민영'), null, '다', 'KR10', { 법인: ['KR10', 'KR30'] });
  writeAudit(a.ctx, by('risk', '서민영'), null, '라', 'x', { 법인: 'KR30' });
  writeAudit(a.ctx, by('risk', '서민영'), null, '마', 'KR10');
  writeAudit(a.ctx, by('risk', '서민영'), null, '바', 'x', '글자로 적은 KR10 내용');
  writeAudit(a.ctx, by('kr10', '오태경'), null, '사');
  writeAudit(a.ctx, null, null, '로그인 실패', 'kr10');
  const seen = (await a.call<Page<AuditItem>>('kr10', 'GET', '/api/audit?size=200')).json;
  assert.deepEqual(seen.rows.slice(0, 4).map((r) => r.action), ['사', '마', '나', '가']);
  const mine = new Set(a.mart.all<{ id: string }>("SELECT alert_id AS id FROM risk_alerts WHERE entity_code IN ('KR10', 'VN11', 'CN12', 'US13', 'IN14')").map((r) => r.id));
  const ours = ['KR10', 'VN11', 'CN12', 'US13', 'IN14'];
  const entityOf = (d: string | null): string[] => { try { return [JSON.parse(d ?? '{}').법인 ?? []].flat(); } catch { return []; } };
  const expect = a.sys.all<{ id: number; user_id: string | null; target: string | null; detail: string | null }>('SELECT id, user_id, target, detail FROM audit_log').filter((r) => {
    const e = entityOf(r.detail);
    return r.user_id === 'kr10' || (e.length ? e.every((c) => ours.includes(c)) : !!r.target && (mine.has(r.target) || ours.includes(r.target)));
  });
  assert.ok(expect.length > 20);
  assert.equal(seen.total, expect.length);
  assert.deepEqual(new Set(seen.rows.map((r) => r.id)), new Set(expect.map((r) => r.id)));
  assert.equal((await a.call<Page<AuditItem>>('kr10', 'GET', `/api/audit?q=${encodeURIComponent('구자훈')}`)).json.total, 0);
  const audit = (await a.call<Page<AuditItem>>('audit', 'GET', '/api/audit')).json;
  assert.equal(audit.total, a.sys.get<{ n: number }>('SELECT count(*) AS n FROM audit_log')!.n);
  assert.deepEqual(audit.rows.slice(0, 2).map((r) => r.text), ["아이디 'kr10'으로 로그인하려다 실패했습니다.", "오태경 님이 '사' 작업을 했습니다."]);
  a.close();
});

test('알림함: 시간순 50건, 자기 것만 읽음으로 바꾼다', async () => {
  const a = testApp();
  assert.deepEqual((await a.call('kr10', 'GET', '/api/notifications')).json, []);
  a.sys.insertMany('notifications', ['user_id', 'at', 'kind', 'title', 'read_at'], Array.from({ length: 60 }, (_, i) => ['kr10', `2026-12-${String(1 + (i % 20)).padStart(2, '0')} 08:00:00`, '알림', `소식 ${i}`, i % 3 ? null : '2026-12-20 09:00:00']));
  a.sys.run("INSERT INTO notifications (user_id, at, kind, title) VALUES ('risk', '2026-12-24 08:00:00', '알림', '남의 소식')");
  const other = a.sys.get<{ id: number }>("SELECT id FROM notifications WHERE user_id = 'risk'")!.id;
  const list = (await a.call<Notice[]>('kr10', 'GET', '/api/notifications')).json;
  assert.equal(list.length, 50);
  assert.ok(list.every((n, i) => !i || list[i - 1].at > n.at || (list[i - 1].at === n.at && list[i - 1].id > n.id)));
  assert.ok(!JSON.stringify(list).includes('남의 소식'));
  const read = (b: unknown) => a.call('kr10', 'POST', '/api/notifications/read', b);
  const one = list.find((n) => !n.read)!;
  assert.deepEqual((await read({ ids: [one.id, other] })).json, { ok: true, unread: 39 });
  assert.deepEqual((await read({ ids: [] })).json.unread, 39, '빈 목록은 모두가 아니다');
  assert.equal((await read({ ids: ['x'] })).status, 400);
  assert.equal((await read({})).json.unread, 0);
  assert.equal((await read({})).json.unread, 0);
  const row = a.sys.get<{ read_at: string | null }>('SELECT read_at FROM notifications WHERE id = :id', { id: other });
  assert.equal(row!.read_at, null, '다른 사람의 소식은 그대로다');
  assert.equal(a.sys.get<{ n: number }>("SELECT count(*) AS n FROM notifications WHERE read_at = '2026-12-20 09:00:00'")!.n, 20, '이미 읽은 시각은 바꾸지 않는다');
});

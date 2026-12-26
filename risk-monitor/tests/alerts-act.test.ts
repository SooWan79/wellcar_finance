// 알림 처리: 상태 이동, 판단, 소명, 담당자, 일괄 처리, 직접 등록, 권한
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { AlertDetail } from '../src/core/api/contract.ts';
import type { AlertStatus, Severity } from '../src/core/types.ts';
import { refreshScores } from '../src/core/detect/engine.ts';
import { saidText } from '../src/web/pages/alerts/text.ts';
import { testApp } from './helpers/app.ts';
import type { TestApp } from './helpers/app.ts';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';
import { stopwatch } from './helpers/clock.ts';

const NOW = '2026-12-24 09:00:00';
const STATUSES: AlertStatus[] = ['신규', '확인중', '소명요청', '소명완료', '조치중', '종결'];
/** 설계 문서의 처리 순서를 옮겨 적은 것. 코드의 표를 불러오지 않고 대조한다 */
const ALLOWED = ['신규>확인중', '신규>소명요청', '신규>종결', '확인중>소명요청', '확인중>조치중', '확인중>종결', '소명요청>소명완료', '소명요청>확인중', '소명요청>종결', '소명완료>조치중', '소명완료>확인중', '소명완료>종결', '조치중>종결', '조치중>확인중', '종결>확인중'];

type Reply = AlertDetail & { error?: { code: string; message: string } };
interface Row { status: AlertStatus; verdict: string | null; closed_at: string | null; due_date: string | null; assignee_id: string | null; updated_at: string }

describe('작은 자료에서 알림 처리', () => {
  let a: TestApp;
  let seq = 0;
  beforeEach(() => { a = testApp(); seq = 0; });
  const put = (over: Record<string, unknown> = {}): string => {
    seq += 1;
    const alert_id = `A-${20_000 + seq}`;
    a.add('risk_alerts', { alert_id, entity_code: 'KR10', source: 'RULE', indicator_id: 'P2P-06', indicator_name: '작성자와 승인자가 같은 지급', process: 'P2P', severity: 3, score: 100, title: `알림 ${seq}`, summary: '확인이 필요합니다.', event_date: '2026-12-20', detected_at: '2026-12-21 09:00:00', amount_krw: 1000, party: null, ref_type: 'payments', ref_id: `P${seq}`, evidence: '{"facts":[]}', status: '신규', assignee_id: null, due_date: '2027-01-04', updated_at: '2026-12-21 09:00:00', dedupe_key: `k${seq}`, ...over });
    return alert_id;
  };
  const row = (id: string): Row => a.mart.get<Row & Record<string, string>>('SELECT * FROM risk_alerts WHERE alert_id = :id', { id }) as Row;
  const go = (id: string, body: object, user = 'risk') => a.call<Reply>(user, 'POST', `/api/alerts/${id}/status`, body);
  const say = (id: string, body: object, user = 'risk') => a.call<Reply>(user, 'POST', `/api/alerts/${id}/comment`, body);
  const events = (id: string) => a.mart.all<{ actor: string; kind: string; note: string; meta: string | null }>('SELECT actor, kind, note, meta FROM alert_events WHERE alert_id = :id ORDER BY event_id', { id });
  const notices = (user: string) => a.sys.all<{ kind: string; title: string; body: string; link: string }>('SELECT kind, title, body, link FROM notifications WHERE user_id = :user ORDER BY id', { user });
  const audits = () => a.sys.all<{ user: string; action: string; target: string; detail: string | null }>("SELECT user_id AS user, action, target, detail FROM audit_log WHERE action NOT LIKE '%로그인%' ORDER BY id");

  test('모든 상태에서 모든 상태로 옮겨 본다. 정한 길만 되고 나머지는 409로 지금 상태를 알려 준다', async () => {
    for (const from of STATUSES) for (const to of STATUSES) {
      const id = put({ status: from, ...(from === '종결' ? { verdict: '정탐', closed_at: '2026-12-22 09:00:00' } : {}) });
      const r = await go(id, { status: to, ...(to === '종결' ? { verdict: '정탐' } : {}) });
      if (ALLOWED.includes(`${from}>${to}`)) {
        assert.equal(r.status, 200, `${from}>${to} ${JSON.stringify(r.json)}`);
        assert.deepEqual([r.json.alert.status, row(id).status, row(id).updated_at], [to, to, NOW]);
        assert.deepEqual([row(id).verdict, row(id).closed_at], to === '종결' ? ['정탐', NOW] : [null, null]);
        const e = events(id);
        assert.deepEqual([e.length, e[0].kind, e[0].actor, JSON.parse(e[0].meta as string)], [1, '상태변경', '리스크팀', { from, to, ...(to === '종결' ? { verdict: '정탐' } : {}) }]);
        assert.deepEqual(r.json.transitions, ALLOWED.filter((x) => x.startsWith(`${to}>`)).map((x) => x.split('>')[1]));
      } else {
        assert.equal(r.status, 409, `${from}>${to}`);
        assert.ok(r.json.error!.message.includes(`'${from}'`), r.json.error!.message);
        assert.deepEqual([row(id).status, events(id).length], [from, 0]);
      }
    }
  });

  test('종결에는 판단이, 오탐과 예외승인에는 이유가 있어야 한다', async () => {
    const id = put();
    for (const [body, re] of [
      [{ status: '종결' }, /정탐, 오탐, 예외승인 가운데/], [{ status: '종결', verdict: '오탐' }, /이유를 적어/], [{ status: '종결', verdict: '예외승인', note: '   ' }, /이유를 적어/], [{ status: '종결', verdict: '조건해소' }, /하나를 골라/],
      [{ status: '확인중', verdict: '정탐' }, /종결할 때만/], [{ status: '보류' }, /처리 상태/], [{}, /처리 상태/], [{ status: '확인중', note: '가'.repeat(2001) }, /2,000자/], [{ status: '종결', verdict: '정탐', due_date: '2026-12-30' }, /종결할 때는 기한/],
      [{ status: '소명요청', due_date: '2026-12-23' }, /오늘보다 뒤/], [{ status: '소명요청', due_date: '2026-02-30' }, /2026-01-31처럼/], [{ status: '소명요청', due_date: '2029-01-01' }, /1년 안/],
    ] as [object, RegExp][]) {
      const r = await go(id, body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.match(r.json.error!.message, re);
    }
    assert.deepEqual([row(id).status, events(id).length, audits().length], ['신규', 0, 0]);
    const ok = await go(id, { status: '종결', verdict: '예외승인', note: '품의서를 확인했습니다.' });
    assert.deepEqual([ok.status, row(id).verdict, events(id)[0].note], [200, '예외승인', '품의서를 확인했습니다.']);
    assert.deepEqual(audits().map((x) => [x.user, x.action, x.target, JSON.parse(x.detail!)]), [['risk', '알림 처리', id, { 상태: '종결', 결과: '예외승인' }]]);
  });

  test('보고 있던 상태가 그사이 바뀌었으면 덮어쓰지 않는다', async () => {
    const id = put();
    assert.equal((await go(id, { status: '확인중', from: '신규' }, 'kr10')).status, 200);
    const late = await go(id, { status: '종결', verdict: '정탐', from: '신규' });
    assert.equal(late.status, 409);
    assert.match(late.json.error!.message, /지금은 '확인중' 상태/);
    assert.equal(row(id).status, '확인중');
    const twice = await go(id, { status: '확인중' });
    assert.deepEqual([twice.status, twice.json.error!.message], [409, "이미 '확인중' 상태입니다."]);
    assert.equal(events(id).length, 1);
  });

  test('다시 열면 판단과 종결일을 지우고 기한을 새로 준다', async () => {
    const id = put({ severity: 4, status: '종결', verdict: '정탐', closed_at: '2026-12-22 09:00:00', due_date: '2026-12-01' });
    await go(id, { status: '확인중', note: '새 자료가 나왔습니다.' });
    const r = row(id);
    assert.deepEqual([r.status, r.verdict, r.closed_at], ['확인중', null, null]);
    assert.ok(r.due_date! > '2026-12-24' && r.due_date! <= '2027-01-31', r.due_date!);
  });

  test('소명 요청에서 답변까지: 기한, 소식, 상태가 함께 움직인다', async () => {
    const id = put({ assignee_id: 'kr10' });
    await go(id, { status: '소명요청', note: '증빙을 올려 주세요.' });
    assert.equal(row(id).due_date, '2026-12-31');
    assert.deepEqual(notices('kr10').map((x) => [x.kind, x.title, x.link]), [['소명', '소명을 요청받았습니다', `#alert-${id}`]]);
    assert.match(notices('kr10')[0].body, /^알림 1 \(.*31일까지\)$/);
    // 의견은 상태를 옮기지 않는다
    await say(id, { note: '확인하고 있습니다.' }, 'kr10');
    assert.equal(row(id).status, '소명요청');
    const r = await say(id, { note: '팀장이 휴가라 대신 승인했습니다.', kind: '소명' }, 'kr10');
    assert.deepEqual([r.status, r.json.alert.status], [200, '소명완료']);
    assert.deepEqual(events(id).map((e) => [e.actor, e.kind]), [['리스크팀', '상태변경'], ['전자 담당', '의견'], ['전자 담당', '소명'], ['전자 담당', '상태변경']]);
    assert.deepEqual(notices('risk').map((x) => [x.title, x.link]), [['소명이 도착했습니다', `#alert-${id}`]]);
    assert.deepEqual([notices('kr10').length, notices('admin').length], [1, 0]);
    // 한 번 더 적은 소명은 남기기만 한다
    await say(id, { note: '승인 문서를 덧붙입니다.', kind: '소명' }, 'kr10');
    assert.deepEqual([row(id).status, events(id).length, notices('risk').length], ['소명완료', 5, 1]);
    assert.deepEqual(audits().map((x) => x.action), ['알림 처리', '의견 등록', '소명 등록', '소명 등록']);
  });

  test('전화나 메일로 받은 소명을 옮겨 적으면 적은 사람이 소명한 것으로 남지 않는다', async () => {
    const said = (r: { json: Reply }): string[] => r.json.timeline.filter((e) => e.kind === '소명' || e.kind === '의견').map(saidText);
    const id = put({ status: '소명요청', assignee_id: 'kr10' });
    const r = await say(id, { note: '전화로 들은 설명입니다.', kind: '소명', relay: { from: ' 구매팀 대리 ' } });
    assert.deepEqual([r.status, r.json.alert.status, said(r)], [200, '소명완료', ['리스크팀 님이 구매팀 대리에게 받은 소명을 적었습니다']]);
    // 답한 사람은 적지 않아도 된다. 담당자가 스스로 적은 소명은 그대로 그 사람의 소명이다
    await say(id, { note: '메일로 온 답입니다.', kind: '소명', relay: {} });
    await say(id, { note: '제가 승인했습니다.', kind: '소명' }, 'kr10');
    assert.deepEqual(said(await say(id, { note: '확인했습니다.', relay: { from: '구매팀 대리' } })).slice(1), ['리스크팀 님이 받은 소명을 적었습니다', '전자 담당 님이 소명했습니다', '리스크팀 님이 의견을 남겼습니다']);
    // 작업 기록에도 옮겨 적은 것으로 남는다
    assert.deepEqual(audits().map((x) => [x.action, x.detail && JSON.parse(x.detail)]), [['받은 소명 등록', { 상태: '소명완료', '답한 사람': '구매팀 대리' }], ['받은 소명 등록', { '답한 사람': null }], ['소명 등록', null], ['의견 등록', null]]);
    assert.equal((await say(id, { note: '글', kind: '소명', relay: { from: '가'.repeat(61) } })).status, 400);
  });

  test('담당자가 없으면 그 법인의 담당자들에게 소명을 청하고, 정한 기한은 그대로 쓴다', async () => {
    const id = put();
    await go(id, { status: '소명요청', due_date: '2026-12-28' });
    assert.equal(row(id).due_date, '2026-12-28');
    assert.deepEqual([notices('kr10').length, notices('admin').length, notices('risk').length, notices('vn11').length, notices('audit').length], [1, 0, 0, 0, 0]);
    const own = put({ assignee_id: 'risk', entity_code: 'KR30' });
    await go(own, { status: '소명요청' });
    assert.deepEqual([notices('admin').length, notices('risk').length], [1, 0], '담당자가 요청한 본인이면 볼 수 있는 다른 사람에게 간다');
  });

  test('담당자가 이제 그 법인을 볼 수 없으면 소명을 청하는 소식도, 도착했다는 소식도 볼 수 있는 사람에게 간다', async () => {
    // 베트남만 보는 담당자 앞으로 전자의 알림이 남아 있다
    const id = put({ status: '확인중', assignee_id: 'vn11' });
    assert.equal((await go(id, { status: '소명요청' })).status, 200);
    assert.deepEqual([notices('vn11'), notices('kr10').map((x) => x.title)], [[], ['소명을 요청받았습니다']]);
    // 요청한 사람을 이력에서 찾지 못하면 담당자에게 가던 소식도 마찬가지다
    a.mart.run("UPDATE alert_events SET actor = '떠난 사람'");
    assert.equal((await say(id, { kind: '소명', note: '계약서를 붙였습니다.' }, 'kr10')).status, 200);
    assert.deepEqual([notices('vn11'), notices('risk').map((x) => x.title)], [[], ['소명이 도착했습니다']]);
  });

  test('종결한 건에는 소명을 받지 않고, 빈 의견은 막는다', async () => {
    const id = put({ status: '종결', verdict: '정탐', closed_at: '2026-12-22 09:00:00' });
    assert.equal((await say(id, { note: '늦은 소명', kind: '소명' })).status, 409);
    assert.equal((await say(id, { note: '참고로 남깁니다.' })).status, 200);
    for (const b of [{ note: '  ' }, {}, { note: 3 }, { note: '가'.repeat(4001) }, { note: '글', kind: '첨부' }]) assert.equal((await say(id, b)).status, 400, JSON.stringify(b).slice(0, 40));
    assert.equal(events(id).length, 1);
  });

  test('담당자는 그 법인을 볼 수 있는 사람만 된다', async () => {
    const id = put();
    const assign = (userId: unknown, user = 'risk') => a.call<Reply>(user, 'POST', `/api/alerts/${id}/assign`, { userId });
    const ok = await assign('kr10');
    assert.deepEqual([ok.status, ok.json.alert.assignee_id, ok.json.alert.assignee_name], [200, 'kr10', '전자 담당']);
    assert.deepEqual(notices('kr10').map((x) => [x.kind, x.title]), [['배정', '알림을 맡게 되었습니다']]);
    await assign('kr10');
    assert.deepEqual([events(id).length, notices('kr10').length, audits().length], [1, 1, 1], '같은 사람을 다시 정하면 아무 일도 없다');
    for (const bad of ['vn11', 'audit', 'nobody', '', 5, undefined]) assert.equal((await assign(bad)).status, 400, String(bad));
    assert.equal(row(id).assignee_id, 'kr10');
    assert.equal((await assign(null)).json.alert.assignee_id, null);
    assert.deepEqual(events(id).map((e) => e.note), ["담당자를 전자 담당으로 정했습니다.", '담당자를 비웠습니다.']);
    await assign('risk');
    assert.equal(notices('risk').length, 0, '스스로 맡으면 알리지 않는다');
    a.sys.run("UPDATE users SET active = 0 WHERE id = 'kr10'");
    assert.equal((await assign('kr10')).status, 400);
    await go(id, { status: '종결', verdict: '정탐' });
    assert.equal((await assign('admin')).status, 409);
  });

  test('여러 건을 한꺼번에: 못 바꾸는 것은 건너뛰고 기록은 한 줄로 남긴다', async () => {
    const ids = Array.from({ length: 5 }, () => put());
    const done = put({ status: '종결', verdict: '정탐', closed_at: '2026-12-22 09:00:00' });
    const other = put({ entity_code: 'KR30' });
    const bulk = (body: object, user = 'kr10') => a.call<{ updated: number; skipped: number; error?: { message: string } }>(user, 'POST', '/api/alerts/bulk', body);
    // 볼 수 없는 법인의 건과 없는 번호는 똑같이 건너뛴 것으로 센다
    const r = await bulk({ ids: [...ids, ids[0], done, other, 'A-99999'], status: '확인중', note: '함께 확인합니다.' }, 'kr10');
    assert.deepEqual(r.json, { updated: 6, skipped: 2 });
    assert.deepEqual([row(done).status, row(done).verdict, row(other).status], ['확인중', null, '신규']);
    assert.ok(ids.every((id) => row(id).status === '확인중' && events(id).length === 1 && events(id)[0].note === '함께 확인합니다.'));
    assert.deepEqual(audits().map((x) => [x.action, x.target]), [['알림 일괄 처리', '6건']]);
    // 요청과 배정을 한 번에. 소식은 사람마다 하나로 묶는다
    const q = await bulk({ ids, status: '소명요청', assignee_id: 'kr10' }, 'risk');
    assert.deepEqual(q.json, { updated: 5, skipped: 0 });
    assert.deepEqual(notices('kr10').map((x) => [x.title, x.link]), [['알림 5건을 맡게 되었습니다', '#alerts?assignee=me'], ['소명을 5건 요청받았습니다', '#alerts?status=소명요청']]);
    assert.deepEqual((await bulk({ ids: ids.slice(0, 2), assignee_id: null }, 'risk')).json, { updated: 2, skipped: 0 });
    assert.deepEqual((await bulk({ ids: ids.slice(0, 2), assignee_id: null }, 'risk')).json, { updated: 0, skipped: 2 });
    assert.equal(audits().length, 3, '아무것도 바꾸지 않았으면 기록하지 않는다');
    // 베트남 담당은 전자 본사 건을 맡을 수 없다
    assert.deepEqual((await bulk({ ids, assignee_id: 'vn11' }, 'risk')).json, { updated: 0, skipped: 5 });
    for (const [b, re] of [[{ ids: [] , status: '확인중' }, /하나 이상/], [{ ids: Array.from({ length: 201 }, (_, i) => `A-${i}`), status: '확인중' }, /200건까지/], [{ ids }, /하나는 보내/], [{ ids, status: '종결' }, /골라 주세요/], [{ ids, status: '종결', verdict: '오탐' }, /이유를/], [{ ids, verdict: '정탐' }, /종결할 때만/], [{ ids, assignee_id: 'nobody' }, /찾지 못했습니다/]] as [object, RegExp][]) {
      const x = await bulk(b);
      assert.equal(x.status, 400);
      assert.match(x.json.error!.message, re);
    }
  });

  test('일괄 처리는 200건까지 한 번에 되고 빠르다', async () => {
    const ids = Array.from({ length: 200 }, () => put());
    const t = stopwatch();
    assert.deepEqual((await a.call('risk', 'POST', '/api/alerts/bulk', { ids, status: '종결', verdict: '오탐', note: '정기 자동이체입니다.' })).json, { updated: 200, skipped: 0 });
    assert.ok(t() < 2000);
    assert.equal(a.mart.get<{ n: number }>("SELECT count(*) AS n FROM risk_alerts WHERE status = '종결' AND verdict = '오탐'")!.n, 200);
  });

  test('직접 등록하면 정해진 모양의 알림이 되고, 원장을 이으면 날짜와 금액을 가져온다', async () => {
    a.add('payments', { entity_code: 'KR10', payment_id: 'P-1', vendor_id: 'V1', paid_at: '2026-12-10 10:00:00', amount_krw: 5_000_000 }, { entity_code: 'KR30', payment_id: 'P-9', vendor_id: 'V1', paid_at: '2026-12-10 10:00:00', amount_krw: 7_000_000 });
    const base = { entity_code: 'KR10', process: 'P2P', severity: 3, title: '거래처 제보', summary: '두 번 입금됐다는 전화를 받았습니다.' };
    const add = (over: object = {}, user = 'kr10') => a.call<Reply>(user, 'POST', '/api/alerts', { ...base, ...over });
    const free = await add({ amount_krw: 1_234_567, party: '가온상사' });
    assert.equal(free.status, 200, JSON.stringify(free.json));
    const x = free.json.alert;
    assert.deepEqual([x.source, x.indicator_id, x.indicator_name, x.status, x.event_date, x.amount_krw, x.party, x.ref_type], ['MANUAL', 'MANUAL', '직접 등록', '신규', '2026-12-24', 1_234_567, '가온상사', 'custom']);
    assert.ok(free.json.logic && free.json.why && free.json.checklist.length >= 3 && free.json.records.length === 1);
    assert.equal(free.json.records[0].ref_id, '', '시스템이 붙인 번호는 상세에 보이지 않는다');
    assert.deepEqual(events(x.alert_id).map((e) => [e.actor, e.kind]), [['전자 담당', '탐지']]);
    const tied = await add({ ref_type: 'payments', ref_id: 'P-1' });
    assert.deepEqual([tied.json.alert.event_date, tied.json.alert.amount_krw, tied.json.records[0].table], ['2026-12-10', 5_000_000, 'payments']);
    const again = await add({ ref_type: 'payments', ref_id: 'P-1' });
    assert.equal(again.status, 409);
    assert.ok(again.json.error!.message.includes(tied.json.alert.alert_id));
    // 다른 법인의 지급번호는 없는 번호와 같은 말로 답한다
    const [foreign, missing] = [await add({ ref_type: 'payments', ref_id: 'P-9' }), await add({ ref_type: 'payments', ref_id: 'P-8' })];
    assert.deepEqual([foreign.status, foreign.json.error!.message.replace('P-9', 'P-8')], [400, missing.json.error!.message]);
    for (const [over, status] of [[{ ref_type: 'payments' }, 400], [{ ref_id: 'P-1' }, 400], [{ ref_type: 'risk_alerts', ref_id: 'A-1' }, 400], [{ ref_type: 'users', ref_id: '1' }, 400], [{ ref_type: 'constructor', ref_id: '1' }, 400], [{ title: ' ' }, 400], [{ title: '가'.repeat(201) }, 400], [{ summary: '' }, 400], [{ severity: 5 }, 400], [{ severity: '3' }, 400], [{ process: 'ALL' }, 400], [{ amount_krw: -1 }, 400], [{ amount_krw: 1e16 }, 400]] as [object, number][]) assert.equal((await add(over)).status, status, JSON.stringify(over).slice(0, 60));
    const no = await add({ entity_code: 'KR30' });
    const none = await add({ entity_code: 'ZZ99' });
    assert.ok(no.status >= 400);
    assert.deepEqual([no.status, no.json], [none.status, none.json]);
    assert.equal(a.mart.get<{ n: number }>('SELECT count(*) AS n FROM risk_alerts')!.n, 2);
    assert.deepEqual(audits().map((r) => r.action), ['알림 직접 등록', '알림 직접 등록']);
    // 글자는 그대로 남는다. 화면이 태그로 읽지 않게 하는 것은 화면의 일이다
    assert.equal((await add({ title: "<b>'; DROP TABLE x --" })).json.alert.title, "<b>'; DROP TABLE x --");
  });

  test('직접 등록한 심각한 건은 그 법인을 보는 사람들에게 알린다', async () => {
    await a.call('kr10', 'POST', '/api/alerts', { entity_code: 'KR10', process: 'P2P', severity: 4 satisfies Severity, title: '급한 제보', summary: '확인이 필요합니다.' });
    assert.deepEqual(['admin', 'risk', 'kr10', 'vn11', 'audit'].map((u) => notices(u).length), [1, 1, 0, 0, 0]);
  });

  test('함께 볼 알림은 같은 거래의 것을 먼저 모두 보이고, 자리가 모자라 뺀 것까지 모두 몇 건인지 말한다', async () => {
    const id = put({ ref_id: 'PAY-1', party: '가람상사' });
    // 같은 상대에게서 나온 더 급한 알림 여덟 건. 급한 순서로만 자르면 이것들이 자리를 다 차지한다
    const others = Array.from({ length: 8 }, () => put({ party: '가람상사', severity: 4 }));
    await go(others[0], { status: '종결', verdict: '정탐' });
    // 같은 지급을 다른 지표가 잡은 것과, 그 지급이 나간 은행 출금에서 나온 것
    a.add('bank_transactions', { txn_id: 'B-1', payment_id: 'PAY-1', amount_krw: -1000 });
    const twins = [put({ ref_id: 'PAY-1', severity: 1 }), put({ ref_type: 'bank_transactions', ref_id: 'B-1', severity: 1 })];
    const see = async (x: string) => (await a.call<Reply>('risk', 'GET', `/api/alerts/${x}`)).json;
    const d = await see(id);
    assert.deepEqual([d.related.map((r) => r.same), d.relatedTotal], [[true, true, false, false, false, false], { all: 10, open: 9 }]);
    assert.deepEqual(d.related.slice(0, 2).map((r) => r.alert_id).sort(), twins);
    assert.deepEqual((await see(twins[1])).related.map((r) => r.alert_id).sort(), [id, twins[0]].sort(), '출금에서 보아도 그 지급의 알림이 나온다');
    const said = (await a.lines('risk', 'POST', `/api/alerts/${id}/explain`)).events.map((e) => e.delta ?? '').join('');
    assert.match(said, /아직 끝나지 않은 것이 9건 더 있습니다/);
    // 같은 거래의 알림이 여섯 건을 넘으면 그것을 모두 보이고 다른 거래는 수로만 말한다
    for (let i = 0; i < 5; i += 1) put({ ref_id: 'PAY-1' });
    const more = await see(id);
    assert.deepEqual([more.related.length, more.related.every((r) => r.same), more.relatedTotal], [7, true, { all: 15, open: 14 }]);
  });

  test('본문이 없거나 깨져 있으면 400, 없는 알림이면 본문과 상관없이 404', async () => {
    const id = put();
    for (const p of ['status', 'comment', 'assign']) {
      assert.equal((await a.call('risk', 'POST', `/api/alerts/${id}/${p}`, 'x')).status, 400, p);
      assert.equal((await a.call('risk', 'POST', `/api/alerts/A-404/${p}`, {})).status, 404, p);
    }
  });
});

describe('데모 자료에서 권한과 학습', () => {
  let a: DemoApp;
  before(async () => { a = await demoApp(); });
  after(() => a.close());
  const pick = (where: string) => a.mart.get<{ id: string; ent: string; ind: string; evidence: string }>(`SELECT alert_id AS id, entity_code AS ent, indicator_id AS ind, evidence FROM risk_alerts WHERE ${where} ORDER BY alert_id LIMIT 1`)!;
  const feedback = (id: string) => a.sys.all<Record<string, string | number>>('SELECT * FROM detector_feedback WHERE alert_id = :id', { id });

  test('케미칼 담당은 전자 알림을 바꿀 수 없고, 조회 전용은 아무것도 바꿀 수 없다', async () => {
    const { id } = pick("entity_code = 'KR10' AND status = '신규'");
    const before = JSON.stringify(a.mart.get('SELECT * FROM risk_alerts WHERE alert_id = :id', { id }));
    const tries: [string, object][] = [['status', { status: '확인중' }], ['comment', { note: '의견' }], ['assign', { userId: 'kr20' }]];
    for (const [p, body] of tries) {
      const [no, none] = [await a.call('kr20', 'POST', `/api/alerts/${id}/${p}`, body), await a.call('kr20', 'POST', `/api/alerts/A-99999/${p}`, body)];
      assert.deepEqual([no.status, no.json], [404, none.json], p);
      assert.equal((await a.call('audit', 'POST', `/api/alerts/${id}/${p}`, body)).status, 403, p);
      assert.equal((await a.call(null, 'POST', `/api/alerts/${id}/${p}`, body)).status, 401, p);
    }
    assert.equal((await a.call('kr20', 'POST', `/api/alerts/${id}/explain`)).status, 404);
    assert.deepEqual((await a.call('kr20', 'POST', '/api/alerts/bulk', { ids: [id], status: '확인중' })).json, { updated: 0, skipped: 1 });
    assert.equal((await a.call('audit', 'POST', '/api/alerts/bulk', { ids: [id], status: '확인중' })).status, 403);
    assert.equal((await a.call('audit', 'POST', '/api/alerts', { entity_code: 'KR10', process: 'P2P', severity: 1, title: '글', summary: '글' })).status, 403);
    assert.equal(JSON.stringify(a.mart.get('SELECT * FROM risk_alerts WHERE alert_id = :id', { id })), before);
  });

  test('AI 알림의 판단은 탐지기가 배우게 남고, 다시 열면 거둔다', async () => {
    const x = pick("source = 'AI' AND status IN ('신규', '확인중')");
    const old = a.sys.get<Record<string, unknown>>('SELECT * FROM detector_feedback LIMIT 1')!;
    const go = (body: object) => a.call('admin', 'POST', `/api/alerts/${x.id}/status`, body);
    assert.equal((await go({ status: '종결', verdict: '오탐', note: '정기 거래입니다.' })).status, 200);
    const [f, ...rest] = feedback(x.id);
    assert.equal(rest.length, 0);
    assert.deepEqual([f.detector_id, f.entity_code, f.pattern, f.verdict, f.at, f.user_id], [x.ind, x.ent, JSON.parse(x.evidence).pattern, '오탐', '2026-12-24 10:20:00', 'admin']);
    // 데모 이력이 남긴 것과 칸이 같다
    assert.deepEqual(Object.keys(f).filter((k) => f[k] == null), Object.keys(old).filter((k) => old[k] == null));
    await go({ status: '확인중' });
    assert.equal(feedback(x.id).length, 0);
    await go({ status: '종결', verdict: '정탐' });
    assert.deepEqual(feedback(x.id).map((r) => r.verdict), ['정탐']);
    await go({ status: '확인중' });
    await go({ status: '종결', verdict: '예외승인', note: '미리 승인했습니다.' });
    assert.equal(feedback(x.id).length, 0, '예외승인은 탐지가 틀렸다는 뜻이 아니라 배우지 않는다');
    const rule = pick("source = 'RULE' AND status = '신규'");
    await a.call('admin', 'POST', `/api/alerts/${rule.id}/status`, { status: '종결', verdict: '정탐' });
    assert.equal(feedback(rule.id).length, 0);
  });

  test('닫고 여는 대로 위험도가 다시 계산된다', async () => {
    const today = (ent: string) => a.mart.all<{ process: string; score: number; open: number }>("SELECT process, score, open_count AS open FROM risk_scores WHERE entity_code = :ent AND score_date = '2026-12-24' ORDER BY process", { ent });
    const x = pick("entity_code = 'VN11' AND status = '신규' AND severity = 4");
    const start = today('VN11');
    await a.call('vn11', 'POST', `/api/alerts/${x.id}/status`, { status: '종결', verdict: '정탐' });
    const closed = today('VN11');
    const all = (r: typeof start) => r.find((p) => p.process === 'ALL')!;
    assert.equal(all(closed).open, all(start).open - 1);
    assert.equal(all(closed).open, a.mart.get<{ n: number }>("SELECT count(*) AS n FROM risk_alerts WHERE entity_code = 'VN11' AND status <> '종결'")!.n);
    // 전체를 처음부터 다시 계산해도 같은 값이다
    refreshScores(a.mart, '2026-12-24', ['VN11']);
    assert.deepEqual(today('VN11'), closed);
    await a.call('vn11', 'POST', `/api/alerts/${x.id}/status`, { status: '확인중' });
    assert.deepEqual(today('VN11'), start);
  });
});

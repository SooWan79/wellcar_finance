// 보고서를 누가 보고 지울 수 있는지, 언어 모델이 조사할 때 무엇을 막고 어떻게 이어받는지 본다.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { AgentEvent, AgentReport, AgentReportItem, AgentStep } from '../src/core/api/contract.ts';
import type { LlmProvider, LlmTool } from '../src/core/llm/types.ts';
import { LlmError } from '../src/core/llm/types.ts';
import { BUILTIN } from '../src/core/llm/use.ts';
import { setSetting } from '../src/core/sys/schema.ts';
import { demoApp } from './helpers/demo.ts';

type Agent = Parameters<LlmProvider['agent']>[0];
type Call = (name: string, input: Record<string, unknown>) => Promise<string>;
/** 모델 대신 정해 둔 순서로 도구를 부른다. 도구가 던진 오류는 진짜 모델처럼 글로 받는다 */
let script: (call: Call, req: Agent) => Promise<void> = async () => {};
const never = async (): Promise<never> => { throw new LlmError('invalid', '쓰지 않는다'); };
const llm: LlmProvider = {
  kind: 'sample', label: '시험 모델', pdf: false, images: false, json: never, text: never,
  agent: async (req) => {
    await script(async (name, input) => {
      if (req.signal?.aborted) throw new LlmError('cancelled', '중단했습니다.');
      const t = req.tools.find((x: LlmTool) => x.name === name);
      assert.ok(t, `도구 ${name}이 없다`);
      try { return await t.run(input, req.signal); } catch (e) {
        if (e instanceof LlmError) throw e;
        return `오류: ${(e as Error).message}`;
      }
    }, req);
    return '';
  },
};
const plain = await demoApp();
const smart = await demoApp({ llm });
after(() => { plain.close(); smart.close(); });

async function run(a: typeof plain, user: string, goal: string, scope = 'ALL', playbook?: string): Promise<{ last: AgentEvent; steps: AgentStep[]; said: string[]; report: AgentReport }> {
  const events = (await a.lines(user, 'POST', '/api/agent', { goal, scope, playbook })).events as unknown as AgentEvent[];
  const last = events.at(-1)!;
  const steps = new Map(events.flatMap((e) => (e.t === 'step' ? [[e.step.id, e.step] as const] : [])));
  return { last, steps: [...steps.values()], said: events.flatMap((e) => (e.t === 'text' ? [e.delta] : [])), report: (last as { report: AgentReport }).report };
}
const items = async (a: typeof plain, user: string): Promise<AgentReportItem[]> => (await a.call(user, 'GET', '/api/agent/reports')).json as unknown as AgentReportItem[];

test('보고서는 만든 범위를 모두 볼 수 있는 사람에게만 보인다', async () => {
  const wide = (await run(plain, 'risk', '법인카드에서 확인할 사용이 있는지 봐 주세요')).report;
  const narrow = (await run(plain, 'kr40', '법인카드에서 확인할 사용이 있는지 봐 주세요')).report;
  for (const [user, ids] of [['admin', [wide.id, narrow.id]], ['risk', [wide.id, narrow.id]], ['audit', [wide.id, narrow.id]], ['kr40', [narrow.id]], ['kr20', []]] as const) {
    const seen = (await items(plain, user)).map((x) => x.id);
    for (const id of [wide.id, narrow.id]) {
      const may = (ids as readonly string[]).includes(id);
      assert.equal(seen.includes(id), may, `${user} ${id}`);
      const r = await plain.call(user, 'GET', `/api/agent/reports/${id}`);
      assert.equal(r.status, may ? 200 : 404);
      if (!may) assert.deepEqual(r.json, (await plain.call(user, 'GET', '/api/agent/reports/RPT-없음')).json);
    }
  }
  assert.equal((await plain.call(null, 'GET', '/api/agent/reports')).status, 401);
});

test('보고서는 만든 사람과 관리자만 지우고, 남긴 기록에 남는다', async () => {
  const { report } = await run(plain, 'kr40', '거래처 계좌가 바뀐 뒤 나간 돈을 봐 주세요');
  assert.equal((await plain.call('risk', 'DELETE', `/api/agent/reports/${report.id}`)).status, 403);
  assert.equal((await plain.call('kr20', 'DELETE', `/api/agent/reports/${report.id}`)).status, 404);
  assert.equal((await plain.call('kr40', 'DELETE', `/api/agent/reports/${report.id}`)).status, 200);
  assert.equal((await plain.call('kr40', 'GET', `/api/agent/reports/${report.id}`)).status, 404);
  assert.ok(plain.sys.get("SELECT 1 FROM audit_log WHERE action = '심층 분석 보고서 지우기'"));
  const other = (await run(plain, 'kr40', '거래처 계좌가 바뀐 뒤 나간 돈을 봐 주세요')).report;
  assert.equal((await plain.call('admin', 'DELETE', `/api/agent/reports/${other.id}`)).status, 200);
});

test('잘못 보낸 목표와 절차는 받지 않는다', async () => {
  for (const body of [{ goal: ' ', scope: 'ALL' }, { goal: '가'.repeat(1001), scope: 'ALL' }, { goal: '점검해 주세요', playbook: '없는절차', scope: 'ALL' }, { goal: '점검해 주세요', playbook: 'constructor', scope: 'ALL' }]) assert.equal((await plain.call('risk', 'POST', '/api/agent', body)).status, 400);
  assert.equal((await plain.call('vn11', 'POST', '/api/agent', { goal: '점검해 주세요', scope: 'KR20' })).status, 403);
});

test('처음 만든 보고서 예 세 건은 근거가 있고 만든 날이 최근이다', async () => {
  const list = (await items(plain, 'risk')).filter((x) => x.created_at < '2026-12-24 10:00:00');
  assert.equal(list.length, 3);
  assert.equal(new Set(list.map((x) => x.author)).size, 3);
  for (const x of list) assert.ok(x.created_at >= '2026-12-20' && x.engine === BUILTIN);
});

const act = { what: '영수증과 사용 목적을 받아 확인합니다.', entity_code: 'KR40', process: 'CRD', days: 3 };
const draft = (o: Record<string, unknown>): Record<string, unknown> => ({ title: '리테일 카드 점검', headline: '확인할 카드 알림이 있습니다.', summary: ['리테일의 카드 알림을 읽었습니다.', '사용한 분의 설명이 필요합니다.', '금액은 표에 있습니다.'], findings: [], actions: [act], limits: ['영수증 품목은 알 수 없습니다.'], ...o });
const found = (o: Record<string, unknown>): Record<string, unknown> => ({ title: '카드 사용을 확인해야 합니다', detail: '휴가 중에 쓴 건이 있어 업무용이었는지 확인이 필요합니다.', severity: 3, amount_krw: null, evidence: ['E1'], alert_ids: [], ...o });
const SQL = "SELECT count(*) AS 건수, sum(amount_krw) AS 금액 FROM card_transactions WHERE entity_code = 'KR40' AND merchant_category = '상품권'";

test('모델이 조사하면 조회마다 단계와 근거가 남고 보고서에 이어진다', async () => {
  script = async (call, req) => {
    assert.ok(req.maxSteps <= 24 && req.system.includes('SELECT') && req.prompt.includes('KR40'));
    req.onNote?.('리테일 카드부터 보겠습니다.');
    assert.match(await call('list_tables', {}), /card_transactions/);
    assert.match(await call('describe_table', { table: 'card_transactions' }), /merchant_category/);
    const alerts = JSON.parse(await call('get_alerts', { title: '카드 알림을 읽습니다', entity_code: 'KR40', process: 'CRD', indicator_id: null, min_severity: 3, open_only: true, from: null })) as { evidence: string; rows: unknown[][] };
    assert.equal(alerts.evidence, 'E1');
    assert.match(await call('compare_entities', { title: '법인끼리 견줍니다', items: [], from_month: '2026-09', to_month: '2026-11' }), /"evidence":"E2"/);
    assert.match(await call('get_kri', { title: '지표를 봅니다', indicator_ids: [], entity_code: null, months: 2, only_over: true }), /"evidence":"E3"/);
    const id = String(alerts.rows[0][0]);
    assert.match(await call('get_alert', { alert_id: id }), /"evidence":"E4"/);
    assert.match(await call('make_chart', { evidence: 'E2', title: '법인별 견줌', chart: { type: 'table', x: null, y: [], series: null } }), /바꿨/);
    await call('write_report', draft({ findings: [found({ alert_ids: [id] })] }));
  };
  const { report, steps, said } = await run(smart, 'risk', '리테일 카드 사용을 조사해 주세요');
  assert.equal(report.engine, '시험 모델');
  assert.deepEqual(said, ['리테일 카드부터 보겠습니다.']);
  assert.ok(steps.every((s) => s.state === 'done'));
  assert.deepEqual(report.evidence.map((e) => e.id), ['E1', 'E2', 'E3', 'E4']);
  assert.match(report.actions[0].who, /민소라/);
  assert.ok((await items(smart, 'kr40')).some((x) => x.id === report.id), '리테일만 본 보고서는 리테일 담당자도 본다');
});

test('없는 근거, 없는 알림, 근거에 없는 숫자, 범위 밖 법인은 돌려보낸다', async () => {
  const replies: string[] = [];
  script = async (call) => {
    await call('run_sql', { title: '상품권 사용을 셉니다', why: null, sql: SQL });
    replies.push(await call('write_report', draft({ findings: [found({ evidence: ['E9'], alert_ids: ['A-99999'] })], headline: '상품권을 7,777만 원어치 샀습니다.', actions: [{ ...act, entity_code: 'KR99' }] })));
    replies.push(await call('write_report', draft({ findings: [found({ amount_krw: 123456789 })] })));
    replies.push(await call('write_report', draft({ findings: [found({})] })));
  };
  const { report } = await run(smart, 'risk', '리테일 상품권 사용을 조사해 주세요');
  for (const part of [/E9/, /A-99999/, /7,777만 원/, /KR99/]) assert.match(replies[0], part);
  assert.match(replies[1], /찾지 못했습니다: 123,?456,?789원/);
  assert.match(replies[2], /저장/);
  assert.equal(report.headline, '확인할 카드 알림이 있습니다.');
});

test('모델이 부른 조회도 만든 사람의 범위와 개인정보 규칙을 지킨다', async () => {
  const got: string[] = [];
  script = async (call) => {
    got.push(await call('run_sql', { title: '법인을 봅니다', why: null, sql: 'SELECT entity_code FROM entities ORDER BY 1' }));
    got.push(await call('run_sql', { title: '계좌를 봅니다', why: null, sql: 'SELECT vendor_name, bank_account FROM vendors LIMIT 3' }));
    got.push(await call('run_sql', { title: '고칩니다', why: null, sql: 'DELETE FROM vendors' }));
    got.push(await call('get_alerts', { title: '다른 법인', entity_code: 'KR10', process: null, indicator_id: null, min_severity: 1, open_only: false, from: null }));
    const theirs = smart.mart.get<{ id: string }>("SELECT alert_id AS id FROM risk_alerts WHERE entity_code = 'KR10' LIMIT 1")!.id;
    got.push(await call('get_alert', { alert_id: theirs }));
    got.push(await call('run_sql', { title: '많이 봅니다', why: null, sql: 'SELECT * FROM ap_invoices' }));
    await call('write_report', draft({ findings: [found({})], actions: [{ ...act, entity_code: 'KR20' }] }));
  };
  const { report } = await run(smart, 'kr20', '자료를 조사해 주세요');
  assert.doesNotMatch(got[0], /KR10|KR40|HQ01|VN11/);
  const raw = smart.mart.all<{ v: string }>("SELECT bank_account AS v FROM vendors WHERE entity_code IN ('KR20', 'DE21') AND bank_account IS NOT NULL");
  for (const { v } of raw) assert.ok(!got[1].includes(v));
  for (const i of [2, 3, 4]) assert.match(got[i], /^오류/);
  assert.doesNotMatch(got[3] + got[4], /누리벨전자/);
  assert.ok(new TextEncoder().encode(got[5]).length <= 30_000);
  assert.ok(report);
});

test('모델이 도중에 끊기면 내장 절차가 이어받아 끝내고 그렇게 했다고 알린다', async () => {
  script = async (call) => {
    await call('run_sql', { title: '상품권 사용을 셉니다', why: null, sql: SQL });
    throw new LlmError('unavailable', '언어 모델에 연결하지 못했습니다.');
  };
  const { report, steps, said } = await run(smart, 'risk', '리테일 카드 사용을 조사해 주세요');
  assert.equal(report.engine, BUILTIN);
  assert.ok(said.some((s) => /연결하지 못했습니다.*내장 절차로 이어서/.test(s)));
  assert.ok(report.limits.some((s) => /내장 절차로 이어서/.test(s)));
  assert.equal(steps[0].title, '상품권 사용을 셉니다');
  assert.equal(new Set(report.evidence.map((e) => e.id)).size, report.evidence.length);
  // 끝까지 갔는데 보고서를 쓰지 않은 때도 같다
  script = async () => {};
  assert.equal((await run(smart, 'risk', '리테일 카드 사용을 조사해 주세요')).report.engine, BUILTIN);
});

test('모델이 거절하면 내장 절차로 돌리지 않고 거절을 알린다', async () => {
  const before = (await items(smart, 'risk')).length;
  script = async () => { throw new LlmError('refused', '이 요청에는 답할 수 없습니다.'); };
  const { last } = await run(smart, 'risk', '리테일 카드 사용을 조사해 주세요');
  assert.equal(last.t, 'error');
  assert.equal((await items(smart, 'risk')).length, before);
});

test('조회 결과를 보내지 않기로 했으면 모델을 부르지 않는다', async () => {
  let called = false;
  script = async () => { called = true; };
  setSetting(smart.sys, 'llm', { enabled: true, sendRows: false });
  const { report, said } = await run(smart, 'risk', '리테일 카드 사용을 조사해 주세요');
  setSetting(smart.sys, 'llm', { enabled: true, sendRows: true });
  assert.ok(!called && report.engine === BUILTIN && said.some((s) => /보내지 않도록/.test(s)));
});

test('멈추면 그 자리에서 끝나고 보고서를 남기지 않는다', async () => {
  const { investigate } = await import('../src/core/services/reports.ts');
  const { entityTree } = await import('../src/core/scope.ts');
  const stop = new AbortController();
  const req = { goal: '전체를 점검해 주세요', entities: entityTree(plain.mart), scope: 'ALL', label: '전체', author: '서민영', signal: stop.signal };
  let steps = 0;
  await assert.rejects(investigate(plain.ctx, { ...req, emit: (e) => { if (e.t === 'step' && e.step.state === 'done' && ++steps === 2) stop.abort(); } }), (e: Error) => e instanceof LlmError && e.code === 'cancelled');
  assert.equal(steps, 2);
  // 모델이 조사하던 중에 멈춰도 내장 절차가 새로 시작하지 않는다
  const halt = new AbortController();
  script = async (call) => { halt.abort(); await call('list_tables', {}); };
  const seen: AgentEvent[] = [];
  await assert.rejects(investigate(smart.ctx, { ...req, signal: halt.signal, emit: (e) => seen.push(e) }), (e: Error) => e instanceof LlmError && e.code === 'cancelled');
  assert.ok(!seen.some((e) => e.t === 'plan'));
});

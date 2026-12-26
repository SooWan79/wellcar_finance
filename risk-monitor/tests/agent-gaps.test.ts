// 분석 절차가 쓰는 표와 열을 하나씩 비운 채 돌린다. 보내 주지 않은 자료를 두고 '없습니다'라고 하지 않는지, 이름과 금액이 빈 자리로 남지 않는지 본다.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { AgentReport, AgentStep } from '../src/core/api/contract.ts';
import { BOOK } from '../src/core/agent/books/index.ts';
import { looseNumbers } from '../src/core/agent/check.ts';
import { describeTable, listTables } from '../src/core/agent/tools.ts';
import { TABLE, TABLES } from '../src/core/dict/tables.ts';
import { sourcesIn } from '../src/core/detect/ready.ts';
import { demoApp } from './helpers/demo.ts';

const a = await demoApp();
after(() => a.close());
const asked: string[] = [];
const query = a.ctx.query.bind(a.ctx);
a.ctx.query = ((...x: Parameters<typeof query>) => { asked.push(JSON.stringify(x[0])); return query(...x); }) as typeof a.ctx.query;

interface Told { report: AgentReport; steps: AgentStep[]; main: string[]; said: string[]; used: string[] }
async function told(id: string, scope: string): Promise<Told> {
  const from = asked.length;
  const { events } = await a.lines<{ t: string; report?: AgentReport; step?: AgentStep }>('risk', 'POST', '/api/agent', { goal: BOOK[id].goal, playbook: id, scope });
  const report = events.at(-1)?.report;
  assert.ok(report, `${id} ${scope}: ${JSON.stringify(events.at(-1))}`);
  const steps = [...new Map(events.flatMap((e) => (e.step ? [[e.step.id, e.step] as const] : []))).values()];
  const main = [report.headline, report.summary, ...report.findings.flatMap((f) => [`${f.title}.`, f.detail]), ...report.actions.map((x) => x.what)];
  const said = [...main, ...steps.map((s) => s.summary ?? '')].flatMap((t) => t.split(/(?<=다\.)\s+/)).map((t) => t.trim()).filter(Boolean);
  const sql = asked.slice(from).join('\n');
  // 탐지 결과는 받는 자료가 아니라 우리가 만든 것이다. 열쇠와 꼭 있어야 하는 열은 비울 수 없다
  const used = TABLES.filter((t) => t.group !== 'RESULT' && !['entities', 'holidays'].includes(t.name) && new RegExp(`\\b${t.name}\\b`).test(sql)).flatMap((t) => [t.name, ...t.columns.filter((c) => !t.key?.includes(c.name) && !c.required && new RegExp(`\\b${c.name}\\b`).test(sql)).map((c) => `${t.name}.${c.name}`)]);
  return { report, steps, main, said, used };
}
/** 표나 열 하나를 한 번도 받지 않은 것처럼 비우고 돌린 뒤 되돌린다. 맞춰 둔 표는 0건을 받은 것과 가리려고 맞춘 기록도 지운다 */
async function without<T>(input: string, run: () => Promise<T>, where = '1 = 1'): Promise<T> {
  const [table, column] = input.split('.');
  for (const d of [a.mart, a.sys]) d.exec('SAVEPOINT gap');
  try {
    a.mart.run(column ? `UPDATE ${table} SET ${column} = NULL WHERE ${where}` : `DELETE FROM ${table} WHERE ${where}`);
    if (!column && where === '1 = 1') a.sys.run('DELETE FROM connector_mappings WHERE target = :table', { table });
    return await run();
  } finally { for (const d of [a.mart, a.sys]) { d.exec('ROLLBACK TO gap'); d.exec('RELEASE gap'); } }
}
const labelOf = (input: string): string => { const [t, c] = input.split('.'); return c ? TABLE[t].columns.find((x) => x.name === c)!.label.replace(/\((원|일)\)$/, '') : TABLE[t].label; };
const shape = (t: string): string => t.replace(/[\d,.]+/g, '#');
/** 없다고 말하는 문장. '알 수 없습니다'와 '받지 않아'는 모른다고 밝힌 것이라 뺀다 */
const denies = (t: string): boolean => /없습니다|없었습니다|없지만|없고|모두 나뉘어/.test(t) && !/알 수 없|받지 않|자료가 없|자료를 바탕으로|들어온 자료/.test(t);
/** 그 자료가 없어도 맞는 말. 까닭을 함께 적는다 */
const TRUE_ANYWAY: { input: string; says: RegExp; why: string }[] = [
  { input: 'vendor_changes.old_value', says: /등록된 계좌와 다른 곳으로 나간 지급은 없/, why: '지금 등록된 계좌와 견준 것이라 예전 계좌를 몰라도 맞다' },
];

const PLACES: Record<string, string[]> = { bank: ['ALL', 'VN11', 'DE21'], purchase: ['ALL', 'KR10'], links: ['ALL', 'KR50'], card: ['ALL', 'KR60'], access: ['ALL', 'KR10'], revenue: ['ALL', 'US13'], stock: ['ALL', 'CN12'], overseas: ['ALL', 'VN11'] };
for (const [id, scopes] of Object.entries(PLACES)) test(`${BOOK[id].title}: 자료가 하나씩 빠져도 온전한 문장으로 말하고, 못 본 것을 없다고 하지 않는다`, async () => {
  for (const scope of scopes) {
    const base = await told(id, scope);
    const known = new Set(base.said.map(shape));
    const queue = [...base.used];
    const seen = new Set(queue);
    assert.ok(queue.length > 10, `${id} ${scope}: 살핀 표와 열 ${queue.length}개`);
    for (let input = queue.shift(); input; input = queue.shift()) {
      const at = `${id} ${scope}, ${input}를 받지 않았을 때`;
      const r = await without(input, () => told(id, scope));
      // 앞 단계가 빠지면 다른 표를 보기도 한다. 그 표도 비워 본다
      for (const u of r.used) if (!seen.has(u)) { seen.add(u); queue.push(u); }
      assert.deepEqual(r.steps.filter((s) => s.state === 'error').map((s) => s.title), [], `${at} 실패한 단계`);
      assert.ok(r.report.findings.length >= 1 && r.report.findings.every((f) => f.evidence.length), `${at} 근거가 없는 발견`);
      assert.deepEqual(looseNumbers(r.main, r.report.evidence, `${r.report.goal} 최근 ${BOOK[id].days}일`), [], `${at} 근거에 없는 숫자`);
      const odd = [...r.said, ...r.report.limits].join('\n').match(/.{0,40}(undefined|null|NaN| {2}|(?<![\d,.])0(건|곳|개|명|원)).{0,30}/);
      assert.equal(odd?.[0], undefined, `${at} 덜 채워진 문장`);
      for (const t of [r.report.headline, r.report.summary, ...r.report.findings.map((f) => f.detail), ...r.report.limits]) assert.match(t, /다\.$/, at);
      const label = labelOf(input);
      if (r.report.limits.some((t) => t.includes(label) && /받지|자료가 없/.test(t))) continue;
      const bold = r.said.filter((t) => denies(t) && !known.has(shape(t)) && !TRUE_ANYWAY.some((x) => x.input === input && x.says.test(t)));
      assert.deepEqual(bold, [], `${at} 받지 않은 '${label}'를 밝히지 않고 없다고 한 문장`);
    }
  }
});

test('일부 법인만 자료를 보냈으면 없다는 말을 받은 법인의 것으로 좁히고, 빠진 법인을 한계에 적는다', async () => {
  // 여신 한도를 넘은 고객을 모두 한도 안으로 돌려 놓고, 미국 법인의 한도만 받지 않은 것으로 둔다
  a.mart.exec('SAVEPOINT some');
  try {
    a.mart.run('UPDATE customers SET credit_limit_krw = 1e14');
    const all = await told('revenue', 'ALL');
    assert.ok(all.report.summary.includes(' 여신 한도를 넘은 고객은 없습니다.') && !all.report.summary.includes('자료를 받은 법인에서는 여신'), all.report.summary);
    const part = await without('customers.credit_limit_krw', () => told('revenue', 'ALL'), "entity_code = 'US13'");
    assert.match(part.report.summary, /자료를 받은 법인에서는 여신 한도를 넘은 고객은 없습니다\./);
    assert.ok(part.report.limits.some((t) => /전자 아메리카/.test(t) && /여신한도/.test(t.replaceAll(' ', '')) && /받지 않아/.test(t)), part.report.limits.join('\n'));
  } finally { a.mart.exec('ROLLBACK TO some'); a.mart.exec('RELEASE some'); }
});

test('지표를 한 번도 점검하지 않은 법인만 있으면 알림이 없다고 하지 않고 점검한 결과가 없다고 한다', async () => {
  for (const id of ['weekly', 'overall']) for (const scope of ['ALL', 'KR20']) {
    const r = await without('kri_values', () => told(id, scope));
    assert.match(r.report.headline, /지표로 점검한 결과가 없어 정리할 것이 없습니다\.$/);
    assert.doesNotMatch(r.said.join('\n'), /알림(은|이|도) 없습니다/, `${id} ${scope}`);
    assert.ok(r.report.findings.every((f) => f.evidence.length));
  }
  // 점검했는데 새로 나온 것이 없는 주에는 없다고 한다. 0건이라고 적지 않는다
  const quiet = await without('risk_alerts', () => told('weekly', 'KR20'), "detected_at >= '2026-12-10'");
  assert.match(quiet.report.summary, /새로 나온 알림은 없습니다\./);
  assert.equal(quiet.said.join('\n').match(/.{0,20}(?<![\d,.])0(건|점|곳).{0,20}/)?.[0], undefined);
});

test('모델에게 주는 표 목록과 표 설명은 받은 적이 없는 법인을 함께 알린다', async () => {
  const { ready } = sourcesIn({ mart: a.mart, sys: a.sys });
  const some = a.mart.all<{ entity_code: string; short_name: string }>("SELECT * FROM entities WHERE entity_code IN ('KR10', 'KR30')") as never;
  const held = { ready, entities: some };
  const tables = JSON.parse(String(await listTables(held).run({}))) as { name: string; not_received?: string }[];
  const lost = (name: string): string | undefined => tables.find((t) => t.name === name)?.not_received;
  assert.equal(lost('payments'), undefined);
  assert.equal(lost('production_orders'), '건설');
  assert.equal(lost('risk_alerts'), undefined);
  const seen = await without('payments.payee_account', async () => {
    const { ready: now } = sourcesIn({ mart: a.mart, sys: a.sys });
    return JSON.parse(String(await describeTable({ ready: now, entities: some }).run({ table: 'payments' }))) as { not_received?: string; columns: { name: string; not_received?: string }[] };
  }, "entity_code = 'KR10'");
  assert.equal(seen.not_received, undefined);
  assert.deepEqual(seen.columns.filter((c) => c.not_received).map((c) => [c.name, c.not_received]), [['payee_account', '전자']]);
});

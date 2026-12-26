// 내장 조사 절차를 처음부터 끝까지 돌려, 단계와 보고서의 숫자를 따로 쓴 SQL로 맞춰 본다.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { AgentEvent, AgentReport, AgentStep, Playbook } from '../src/core/api/contract.ts';
import { BOOK } from '../src/core/agent/books/index.ts';
import { looseNumbers } from '../src/core/agent/check.ts';
import { won } from '../src/core/format.ts';
import { entityTree } from '../src/core/scope.ts';
import { demoApp } from './helpers/demo.ts';
import { stopwatch } from './helpers/clock.ts';

const a = await demoApp();
after(() => a.close());
const TODAY = '2026-12-24';
const NODES = entityTree(a.mart);
const one = <T = number>(sql: string): T => Object.values(a.mart.get(sql) as object)[0] as T;
const textOf = (r: AgentReport): string => [r.headline, r.summary, ...r.findings.flatMap((f) => [f.title, f.detail]), ...r.actions.flatMap((x) => [x.what, x.who]), ...r.limits].join('\n');

async function run(user: string, body: { goal: string; playbook?: string; scope: string }): Promise<{ report: AgentReport; steps: AgentStep[]; plan: string[]; said: string[]; events: AgentEvent[] }> {
  const r = await a.lines(user, 'POST', '/api/agent', body);
  assert.equal(r.status, 200);
  const events = r.events as unknown as AgentEvent[];
  const last = events.at(-1)!;
  assert.equal(last.t, 'report', JSON.stringify(last));
  const steps = new Map<number, AgentStep>();
  for (const e of events) if (e.t === 'step') steps.set(e.step.id, e.step);
  return { report: (last as { report: AgentReport }).report, steps: [...steps.values()], plan: events.flatMap((e) => (e.t === 'plan' ? e.steps : [])), said: events.flatMap((e) => (e.t === 'text' ? [e.delta] : [])), events };
}
const book = (user: string, id: string, scope = 'ALL') => run(user, { goal: BOOK[id].goal, playbook: id, scope });

/** 어느 보고서든 지켜야 할 것 */
function sound(r: AgentReport, id: string): void {
  const ids = new Set(r.evidence.map((e) => e.id));
  assert.equal(ids.size, r.evidence.length);
  assert.ok(r.findings.length >= 1 && r.findings.length <= 5, `${id} 발견 ${r.findings.length}개`);
  for (const f of r.findings) {
    assert.ok(f.evidence.length, `${id}: 근거가 없는 발견 ${f.title}`);
    for (const e of f.evidence) assert.ok(ids.has(e), `${id}: 없는 근거 ${e}`);
    for (const x of f.alertIds ?? []) assert.ok(a.mart.get('SELECT 1 FROM risk_alerts WHERE alert_id = :x', { x }), `${id}: 없는 알림 ${x}`);
  }
  for (const e of r.evidence) assert.ok(e.data.result.rows.length <= 200);
  for (const x of r.actions) assert.ok(x.what && x.who && x.when);
  // 확인해 보지도 않고 정상일 수 있는 돈을 되돌려 달라고 하지 않는다
  for (const { what } of r.actions) if (/은행에 .*요청/.test(what)) assert.match(what, /확인하고, .+하면 .*은행에/, id);
  const sentences = r.summary.match(/다\.(?=\s|$)/g) ?? [];
  assert.ok(sentences.length >= 3 && sentences.length <= 5, `${id} 요약 ${sentences.length}문장`);
  const said = [r.headline, r.summary, ...r.findings.flatMap((f) => [f.title, f.detail]), ...r.actions.map((x) => x.what)];
  assert.deepEqual(looseNumbers(said, r.evidence, `${r.goal} 최근 ${BOOK[id.split(' ')[0]]?.days}일`), [], `${id}: 근거에 없는 숫자`);
  // 어색한 조사, 덜 채워진 자리, 쓰지 않기로 한 표기
  // 따온 알림 설명에 든 지표의 정식 이름은 그대로 둔다
  const odd = textOf(r).match(/.{0,30}(undefined|null|NaN|\[object|을\(를\)|이\(가\)|은\(는\)|[·→—–!]| {2}).{0,30}/);
  assert.equal(odd?.[0], undefined, id);
  assert.doesNotMatch(textOf(r), /횡령|부정행위|범인|혐의|빼돌/, `${id}: 사람을 단정하는 말`);
  // 문장을 끝까지 적고, 없는 것은 숫자 0이 아니라 없다고 적는다
  for (const t of [r.headline, r.summary, ...r.findings.map((f) => f.detail), ...r.actions.map((x) => x.what)]) assert.match(t, /다\.$/, id);
  assert.equal(textOf(r).match(/.{0,30}(?<![\d,.])0(건|곳|개|명|원).{0,20}/)?.[0], undefined, id);
}

test('절차 목록에는 아홉 가지가 있고 실행에 필요한 글이 모두 들어 있다', async () => {
  const r = await a.call('risk', 'GET', '/api/agent/playbooks?scope=ALL');
  const list = r.json as unknown as Playbook[];
  assert.equal(list.length, 9);
  for (const p of list) assert.ok(p.id && p.title && p.desc && p.goal && p.minutes > 0);
});

for (const id of [...Object.keys(BOOK)]) test(`${BOOK[id].title}: 계획한 단계를 밟고 근거 있는 보고서로 끝난다`, async () => {
  const t0 = stopwatch();
  const { report, steps, plan, events } = await book('risk', id);
  assert.ok(t0() < 1500);
  assert.ok(plan.length >= 5 && plan.length <= 9, `계획 ${plan.length}단계`);
  assert.ok(steps.length >= 5 && steps.length <= 9, `${steps.length}단계`);
  for (const s of steps) assert.ok(s.state === 'done' && s.summary?.endsWith('.') && s.ms !== null, JSON.stringify(s));
  assert.ok(events.some((e) => e.t === 'step' && e.step.state === 'running'));
  assert.ok(events.some((e) => e.t === 'step' && e.evidence));
  assert.ok(report.findings.length >= 2);
  assert.ok(report.actions.length >= 1);
  assert.match(report.headline, /\d/);
  sound(report, id);
});

test('자료가 적거나 한쪽 업무만 하는 법인으로 좁혀도 모든 절차가 끝나고, 다른 법인이 섞이지 않는다', async () => {
  // 특수관계 거래처처럼 그 법인의 거래 상대로 등록된 이름은 그 법인의 자료다
  const partners = new Set(a.mart.all<{ n: string }>('SELECT vendor_name AS n FROM vendors UNION SELECT customer_name FROM customers').map((x) => x.n));
  for (const code of ['IN14', 'HQ01', 'US13', 'KR50']) {
    const others = NODES.filter((e) => e.entity_code !== code);
    for (const id of Object.keys(BOOK)) {
      // 홀딩스는 고르면 그 아래 법인까지 모두 보므로, 목표에 이름을 적어 한 곳만 본다
      const { report } = code === 'HQ01' ? await run('risk', { goal: '홀딩스만 살펴봐 주세요', playbook: id, scope: 'ALL' }) : await book('risk', id, code);
      sound(report, `${id} ${code}`);
      assert.equal(report.scope, code);
      for (const e of report.evidence) for (const row of e.data.result.rows) for (const v of row) assert.ok(partners.has(String(v)) || !others.some((o) => v === o.entity_code || v === o.short_name || v === o.entity_name), `${id} ${code}: ${e.title}에 ${String(v)}`);
    }
  }
});

test('자료가 없는 법인에는 문제가 없다고 하지 않고 알 수 없다고 한다', async () => {
  const { report } = await book('risk', 'bank', 'IN14');
  assert.match(report.headline, /자료가 없어/);
  assert.match(report.summary, /알 수 없다는 뜻/);
});

test('바뀐 계좌로 나간 지급: 변경 기록과 지급을 직접 이어 본 값과 같다', async () => {
  const { report } = await book('risk', 'bank');
  const hit = a.mart.get<{ code: string; amt: number; vendor: string; days: number }>(`SELECT p.entity_code AS code, p.amount_krw AS amt, v.vendor_name AS vendor, CAST(julianday(date(p.paid_at)) - julianday(date(c.changed_at)) AS INTEGER) AS days
    FROM vendor_changes c JOIN payments p ON p.entity_code = c.entity_code AND p.vendor_id = c.vendor_id AND p.payee_account = c.new_value JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id
    WHERE c.field = '계좌번호' AND p.paid_at > c.changed_at AND julianday(date(p.paid_at)) - julianday(date(c.changed_at)) <= 14 ORDER BY p.amount_krw DESC LIMIT 1`)!;
  assert.equal(hit.code, 'VN11');
  for (const part of [won(hit.amt), hit.vendor, `${hit.days}일`]) assert.ok(report.headline.includes(part), `${report.headline} / ${part}`);
  assert.equal(report.findings[0].amount_krw, hit.amt);
  assert.ok(report.findings[0].alertIds?.length);
  assert.match(report.actions[0].who, /Nguyễn Thị Hạnh/);
  // 승인하고, 지급하고, 돈이 빠져나간 순서다. 같은 시각이면 지급이 출금보다 앞이다
  const path = report.evidence.find((e) => e.title === '이 지급의 앞뒤에 있었던 일')!.data.result;
  assert.deepEqual(path.rows.slice(-3).map((r) => r[path.columns.indexOf('일')]), ['지급 승인', '지급 실행', '은행 출금']);
});

test('법인카드: 가장 많이 겹친 분의 건수와 금액이 원장과 같다', async () => {
  const { report } = await book('risk', 'card', 'KR40');
  const top = a.mart.get<{ name: string; n: number; s: number }>(`SELECT p.emp_name AS name, count(*) AS n, sum(t.amount_krw) AS s FROM card_transactions t JOIN employees p ON p.entity_code = t.entity_code AND p.emp_id = t.emp_id
    WHERE t.entity_code = 'KR40' AND t.used_at >= date('${TODAY}', '-89 day') AND EXISTS (SELECT 1 FROM risk_alerts a WHERE a.entity_code = t.entity_code AND a.ref_type = 'card_transactions' AND a.ref_id = t.txn_id AND coalesce(a.verdict, '') NOT IN ('오탐', '예외승인'))
    GROUP BY t.emp_id ORDER BY n DESC LIMIT 1`)!;
  for (const part of [top.name, `${top.n}건`, won(top.s)]) assert.ok(report.headline.includes(part), `${report.headline} / ${part}`);
  const all = a.mart.get<{ n: number; s: number }>(`SELECT count(*) AS n, sum(amount_krw) AS s FROM card_transactions WHERE entity_code = 'KR40' AND used_at >= date('${TODAY}', '-89 day') AND approval_status IS NOT '취소'`)!;
  assert.ok(report.summary.includes(`${all.n}건`) && report.summary.includes(won(all.s)), report.summary);
});

test('퇴직자 계정: 퇴사 뒤에 내려받은 건수와 살아 있는 계정 수가 원장과 같다', async () => {
  const { report } = await book('risk', 'access');
  const got = a.mart.get<{ name: string; n: number }>("SELECT p.emp_name AS name, g.record_count AS n FROM access_logs g JOIN employees p ON p.entity_code = g.entity_code AND p.emp_id = g.emp_id WHERE g.action = '다운로드' AND date(g.accessed_at) > p.resign_date ORDER BY n DESC LIMIT 1")!;
  assert.ok(textOf(report).includes(got.name) && textOf(report).includes(`${got.n.toLocaleString('en-US')}건`), textOf(report));
  const alive = one(`SELECT count(*) FROM user_accounts u JOIN employees p ON p.entity_code = u.entity_code AND p.emp_id = u.emp_id WHERE u.status = '활성' AND p.resign_date < '${TODAY}'`);
  assert.ok(textOf(report).includes(`${alive}개`), textOf(report));
});

test('매출과 채권: 반품이 가장 많이 돌아온 고객의 금액이 원장과 같다', async () => {
  const { report } = await book('risk', 'revenue', 'US13');
  const top = a.mart.get<{ name: string; s: number }>(`SELECT c.customer_name AS name, sum(r.amount_krw) AS s FROM sales_returns r JOIN customers c ON c.entity_code = r.entity_code AND c.customer_id = r.customer_id WHERE r.entity_code = 'US13' AND r.return_date >= date('${TODAY}', '-180 day') GROUP BY r.customer_id ORDER BY s DESC LIMIT 1`)!;
  assert.ok(textOf(report).includes(top.name) && textOf(report).includes(won(top.s)), textOf(report));
});

test('재고와 폐기: 큰 조정의 합계가 원장과 같다', async () => {
  const { report } = await book('risk', 'stock', 'CN12');
  const biggest = one("SELECT min(value_krw) FROM inventory_adjustments WHERE entity_code = 'CN12'");
  const cited = report.evidence.some((e) => e.data.result.rows.some((r) => r.includes(biggest) || r.includes(-biggest)));
  assert.ok(cited, '가장 큰 조정이 근거에 없다');
  assert.match(report.headline, /쑤저우/);
});

test('재고와 폐기: 재고 크기에 견줘 가장 많이 줄였다고 한 곳이 정말로 비율이 가장 높고, 큰 조정이 가장 많은 곳을 먼저 말한다', async () => {
  const all = a.mart.all<{ code: string; name: string; big: number; rate: number }>(`SELECT a.entity_code AS code, e.short_name AS name, -sum(CASE WHEN a.value_krw <= -30000000 THEN a.value_krw ELSE 0 END) AS big,
      -100.0 * sum(a.value_krw) / (SELECT sum(b.value_krw) FROM inventory_balances b WHERE b.entity_code = a.entity_code AND b.month = substr(date('${TODAY}', 'start of month', '-1 day'), 1, 7)) AS rate
    FROM inventory_adjustments a JOIN entities e ON e.entity_code = a.entity_code WHERE a.value_krw < 0 AND a.adj_date >= date('${TODAY}', '-119 day') GROUP BY a.entity_code`);
  let said = 0;
  for (const scope of ['ALL', ...all.map((x) => x.code)]) {
    const { report } = await book('risk', 'stock', scope);
    const loss = report.evidence.find((e) => e.title === '조정으로 줄어든 재고')!.data.result;
    const mine = all.filter((x) => loss.rows.some((r) => r[loss.columns.indexOf('법인')] === x.name)).sort((x, y) => y.rate - x.rate);
    if (mine.some((x) => x.big)) assert.ok(report.headline.includes(`${[...mine].sort((x, y) => y.big - x.big)[0].name}에서 재고`), `${scope}: ${report.headline}`);
    const claim = report.findings.find((f) => /재고 크기에 견/.test(f.title));
    if (!claim) continue;
    said += 1;
    assert.ok(claim.title.includes(mine[0].name) && claim.detail.includes(`${mine[0].rate.toFixed(2).replace(/0$/, '')}%`), `${scope}: ${claim.title} ${claim.detail} / ${JSON.stringify(mine.slice(0, 3))}`);
  }
  assert.ok(said);
});

test('거래처와 임직원: 임직원과 이어진 거래처에 나간 돈만 말하고, 주소만 같은 거래처의 돈을 더하지 않는다', async () => {
  const key = (v: string | null): string => (v ?? '').replace(/\D/g, '');
  const staff = new Set(a.mart.all<{ e: string; b: string | null; p: string | null }>('SELECT entity_code AS e, bank_account AS b, phone AS p FROM employees').flatMap((x) => [`${x.e}|계좌|${key(x.b)}`, `${x.e}|전화|${key(x.p)}`]));
  const tied = a.mart.all<{ e: string; id: string; b: string | null; p: string | null }>('SELECT entity_code AS e, vendor_id AS id, bank_account AS b, phone AS p FROM vendors').filter((x) => (key(x.b).length > 6 && staff.has(`${x.e}|계좌|${key(x.b)}`)) || (key(x.p).length > 6 && staff.has(`${x.e}|전화|${key(x.p)}`)));
  const spent = (list: typeof tied, sql: string): number => list.reduce((s, x) => s + a.mart.get<{ v: number }>(`SELECT coalesce(sum(amount_krw), 0) AS v FROM ${sql} AND entity_code = :e AND vendor_id = :id`, { e: x.e, id: x.id })!.v, 0);
  const total = { ordered: 0, paid: 0 };
  for (const node of [{ entity_code: 'ALL' }, ...NODES.filter((n) => n.entity_code !== 'HQ01' && n.entity_code !== 'IN14')]) {
    const { report } = await book('risk', 'links', node.entity_code);
    const near = node.entity_code === 'ALL' ? tied : tied.filter((x) => x.e === node.entity_code || NODES.find((n) => n.entity_code === x.e)?.parent_code === node.entity_code);
    if (!near.length) { assert.match(report.summary, /^임직원과 계좌나 전화번호가 같은 거래처는 없습니다\./); continue; }
    const [ordered, paid] = [spent(near, `purchase_orders WHERE status IS NOT '취소' AND po_date >= date('${TODAY}', '-364 day')`), spent(near, `payments WHERE paid_at >= date('${TODAY}', '-364 day')`)];
    assert.ok(report.summary.includes(`${near.length}곳이고, 이곳에 최근 365일 동안 ${won(ordered)}을 발주하고 ${won(paid)}을 지급했습니다.`), `${node.entity_code}: ${report.summary}`);
    total.ordered += ordered;
    total.paid += paid;
  }
  assert.ok(total.ordered && total.paid);
});

test('주간 브리핑: 새 알림 수가 원장, 상황판의 7일 건수와 같다', async () => {
  const { report } = await book('risk', 'weekly');
  const n = one(`SELECT count(*) FROM risk_alerts WHERE detected_at >= date('${TODAY}', '-6 day')`);
  const board = (await a.call('risk', 'GET', '/api/dashboard?scope=ALL')).json as unknown as { severity: { fresh: number }[] };
  assert.equal(board.severity.reduce((s, x) => s + x.fresh, 0), n);
  assert.match(report.summary, new RegExp(`새 알림이 ${n}건`));
});

test('일부만 적을 때는 그렇다고 말한다: 새로 나온 알림의 유형, 기준을 벗어난 지표', async () => {
  let [risen, more] = [0, 0];
  for (const scope of ['ALL', 'KR10', 'KR20', 'KR60', 'KR50']) {
    const weekly = (await book('risk', 'weekly', scope)).report;
    const up = weekly.findings.find((f) => /위험도가 .*올랐습니다/.test(f.title));
    if (up) {
      const name = up.title.slice(0, up.title.indexOf('의 위험도'));
      const kinds = a.mart.all<{ k: string }>(`SELECT DISTINCT x.indicator_name AS k FROM risk_alerts x JOIN entities e ON e.entity_code = x.entity_code WHERE e.short_name = :name AND x.detected_at >= date('${TODAY}', '-6 day')`, { name }).map((x) => x.k);
      const told = /새로 나온 것은 (.+)입니다\./.exec(up.detail)?.[1] ?? '';
      assert.ok(kinds.length > 3 ? told.endsWith(` 등 ${kinds.length}가지`) : kinds.every((k) => told.includes(k)), `${scope} ${told} / ${kinds.join(', ')}`);
      risen += 1;
    }
    const overseas = (await book('risk', 'overseas', scope)).report;
    const kri = overseas.findings.find((f) => /지표 \d+개가 기준을 벗어났습니다/.test(f.title));
    const listed = overseas.evidence.find((e) => /기준을 벗어난/.test(e.title))?.data.result.rows.length ?? 0;
    if (kri) {
      assert.ok(kri.title.includes(`지표 ${listed}개`), `${scope} ${kri.title} / ${listed}`);
      assert.equal(kri.detail.startsWith('급한 것부터 적으면 '), listed > 3, `${scope} ${listed}개: ${kri.detail}`);
      more += Number(listed > 3);
    } else assert.equal(listed, 0);
  }
  assert.ok(risen && more);
});

test('할 일은 그 법인을 맡은 실제 사용자에게 간다', async () => {
  const people = a.sys.all<{ name: string }>('SELECT name FROM users WHERE active = 1').map((x) => x.name);
  for (const id of ['card', 'revenue', 'purchase', 'links']) for (const x of (await book('risk', id)).report.actions) assert.ok(people.some((n) => x.who.startsWith(n)), x.who);
});

test('계열사 담당자가 만든 보고서에는 다른 법인의 이름도 자료도 없다', async () => {
  const mine = NODES.find((e) => e.entity_code === 'KR20')!;
  const under = new Set(['KR20', 'DE21']);
  const seen = (await a.call('kr20', 'GET', '/api/me')).json as { entities?: { entity_code: string }[] };
  for (const e of seen.entities ?? []) under.add(e.entity_code);
  const others = NODES.filter((e) => !under.has(e.entity_code));
  for (const id of Object.keys(BOOK)) {
    const { report, events } = await book('kr20', id);
    const all = JSON.stringify(events);
    sound(report, `${id} kr20`);
    for (const o of others) {
      assert.ok(!all.includes(`"${o.entity_code}"`), `${id}: ${o.entity_code}`);
      assert.ok(!all.includes(o.entity_name), `${id}: ${o.entity_name}`);
      // '전자'처럼 다른 말에도 쓰이는 이름은 표의 칸으로만 본다
      assert.ok(!all.includes(`"${o.short_name}"`), `${id}: ${o.short_name}`);
    }
  }
  assert.ok(mine);
  const asked = await run('kr20', { goal: '전자 베트남의 바뀐 계좌로 나간 지급을 찾아 주세요', scope: 'ALL' });
  assert.doesNotMatch(textOf({ ...asked.report, goal: '' }), /베트남/);
  assert.equal((await a.call('kr20', 'POST', '/api/agent', { goal: '아무거나 살펴봐 주세요', scope: 'KR10' })).status, 403);
});

test('적은 목표에서 절차, 법인, 기간을 읽는다', async () => {
  const card = await run('risk', { goal: '리테일 법인카드 가운데 11월에 이상한 사용이 있었는지 봐 주세요', scope: 'ALL' });
  assert.equal(card.report.scope, 'KR40');
  assert.match(card.report.title, /카드/);
  assert.match(card.report.summary, /11월/);
  const bank = await run('risk', { goal: '거래처 계좌가 바뀐 뒤 돈이 나간 게 있나요', scope: 'ALL' });
  assert.match(bank.report.headline, /계좌/);
  const odd = await run('risk', { goal: '요즘 뭐가 제일 걱정인지 알려 주세요', scope: 'ALL' });
  assert.ok(odd.said.some((s) => /종합 점검/.test(s)) && odd.report.limits.some((s) => /종합 점검/.test(s)));
  sound(odd.report, 'overall');
  const outside = await run('risk', { goal: '전자 베트남 법인카드를 점검해 주세요', scope: 'KR40' });
  assert.ok(outside.report.limits.some((s) => /베트남/.test(s) && /범위 밖/.test(s)));
});

test('보고서에는 개인정보를 가린 값만 남는다', async () => {
  const accounts = new Set(a.mart.all<{ v: string }>('SELECT DISTINCT bank_account AS v FROM vendors WHERE bank_account IS NOT NULL UNION SELECT DISTINCT payee_account FROM payments WHERE payee_account IS NOT NULL').map((x) => x.v));
  for (const id of ['bank', 'links', 'purchase', 'access']) {
    const { report } = await book('admin', id);
    for (const e of report.evidence) for (const row of e.data.result.rows) for (const v of row) assert.ok(!accounts.has(String(v)), `${id}: ${e.title}`);
  }
});

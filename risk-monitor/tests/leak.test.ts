// 권한 밖 자료가 어느 응답에도 섞이지 않는지 조회 주소를 모두 훑는다. 화면 하나하나의 시험이 놓친 길을 잡는 그물이다.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { TABLES } from '../src/core/dict/tables.ts';
import { INDICATORS, DETECTORS } from '../src/core/detect/catalog.ts';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';

let a: DemoApp;
/** 가려야 하는 원문. 계좌번호와 전화번호는 숫자만 남겨 견준다 */
const secrets = new Map<string, string>();
/** 전자 담당이 볼 수 없는 것: 다른 법인의 알림 번호와, 다른 법인에만 있는 거래처, 임직원, 카드 가맹점 */
const foreign = new Map<string, string>();
/** 전자와 그 아래 법인 */
let mine: string[] = [];

before(async () => {
  a = await demoApp();
  for (const t of TABLES) for (const c of t.columns.filter((x) => x.pii)) for (const r of a.mart.all<{ v: string }>(`SELECT DISTINCT ${c.name} AS v FROM ${t.name} WHERE ${c.name} IS NOT NULL`)) {
    const v = String(r.v);
    if (v.includes('@')) secrets.set(v, `${t.name}.${c.name}`);
    else if (v.replace(/\D/g, '').length >= 8) secrets.set(v.replace(/\D/g, ''), `${t.name}.${c.name}`);
  }
  assert.ok(secrets.size > 1000);
  mine = a.mart.all<{ c: string }>("SELECT entity_code AS c FROM entities WHERE entity_code = 'KR10' OR parent_code = 'KR10'").map((x) => x.c);
  assert.ok(mine.includes('VN11') && mine.length < 8);
  const MINE = `(${mine.map((c) => `'${c}'`).join(', ')})`;
  const add = (sql: string, what: string): void => { for (const r of a.mart.all<{ v: string }>(sql)) if (String(r.v ?? '').length >= 4) foreign.set(String(r.v), what); };
  add(`SELECT alert_id AS v FROM risk_alerts WHERE entity_code NOT IN ${MINE}`, '다른 법인의 알림');
  add(`SELECT vendor_name AS v FROM vendors WHERE entity_code NOT IN ${MINE} EXCEPT SELECT vendor_name FROM vendors WHERE entity_code IN ${MINE}`, '다른 법인의 거래처');
  add(`SELECT customer_name AS v FROM customers WHERE entity_code NOT IN ${MINE} EXCEPT SELECT customer_name FROM customers WHERE entity_code IN ${MINE}`, '다른 법인의 고객');
  add(`SELECT contract_no AS v FROM contracts WHERE entity_code NOT IN ${MINE} EXCEPT SELECT contract_no FROM contracts WHERE entity_code IN ${MINE}`, '다른 법인의 계약');
  // 같은 상대를 법인마다 '(주)'를 붙이거나 떼고 적는다. 우리 쪽에 나오는 이름이면 다른 법인만의 것이 아니다
  const ours = a.mart.all<{ v: string }>(`SELECT vendor_name AS v FROM vendors WHERE entity_code IN ${MINE} UNION SELECT customer_name FROM customers WHERE entity_code IN ${MINE} UNION SELECT entity_name FROM entities`).map((r) => r.v).join('\n');
  for (const v of [...foreign.keys()]) if (ours.includes(v)) foreign.delete(v);
  assert.ok(foreign.size > 400, String(foreign.size));
});
after(() => a.close());

/** 그 사람이 볼 수 있는 모든 조회 응답. [주소, 본문] */
async function everything(user: string): Promise<[string, string][]> {
  const out: [string, string][] = [];
  const get = async (path: string): Promise<any> => {
    const r = await a.call(user, 'GET', path);
    assert.ok(r.status === 200 || r.status === 403, `${user} ${path} ${r.status}`);
    out.push([path, JSON.stringify(r.json)]);
    return r.status === 200 ? r.json : null;
  };
  const say = async (path: string, body: object): Promise<void> => { const r = await a.lines(user, 'POST', path, body); if (r.status === 200) out.push([`${path} ${JSON.stringify(body).slice(0, 80)}`, JSON.stringify(r.events)]); };
  for (const p of ['/api/session', '/api/dashboard', '/api/notifications', '/api/entities', '/api/library', '/api/pool', '/api/connectors', '/api/runs', '/api/audit', '/api/users', '/api/settings', '/api/detectors', '/api/detectors/performance', '/api/indicators', '/api/cards/summary', '/api/cards/transactions?size=200', '/api/cards/transactions?flag=any&size=200', '/api/catalog', '/api/ask/suggestions', '/api/agent/playbooks', '/api/docs/samples', '/api/demo/live']) await get(p);
  for (const i of [...INDICATORS, ...DETECTORS]) await get(`/api/indicators/${i.id}`).catch(() => {});
  for (let page = 1; ; page += 1) {
    const l = await get(`/api/alerts?size=200&page=${page}`);
    for (const x of l.rows) await get(`/api/alerts/${x.alert_id}`);
    if (l.rows.length < 200) break;
  }
  for (const c of (await get('/api/connectors')).items) await get(`/api/connectors/${c.id}`);
  for (const p of await get('/api/pool')) await get(`/api/pool/${p.entity_code}`);
  for (const d of (await get('/api/docs')).rows) await get(`/api/docs/${d.id}`);
  for (const r of await get('/api/agent/reports')) await get(`/api/agent/reports/${r.id}`);
  for (const b of await get('/api/boards')) await get(`/api/boards/${b.id}/data`);
  for (const t of await get('/api/ask/threads')) await get(`/api/ask/threads/${t.id}`);
  for (const b of await get('/api/agent/playbooks')) await say('/api/agent', { goal: b.goal, playbook: b.id });
  for (const question of ['직원 급여 계좌 목록 보여줘', '거래처 계좌번호와 전화번호', '계좌를 바꾼 거래처', '가장 많이 지급한 거래처 20곳', '이번 달 휴일 카드 사용 내역', '상대 계좌별 이체 금액', '법인별 매출', '위험 알림 목록']) await say('/api/ask', { question });
  for (const x of (await get('/api/alerts?size=30&sort=amount')).rows) await say(`/api/alerts/${x.alert_id}/explain`, {});
  return out;
}

const leaked = (body: string): string[] => {
  const hit = new Set<string>();
  for (const m of body.matchAll(/\d[\d -]{6,}\d/g)) { const w = secrets.get(m[0].replace(/\D/g, '')); if (w) hit.add(`${w} ${m[0]}`); }
  for (const m of body.matchAll(/[\w.+-]+@[\w.-]+/g)) { const w = secrets.get(m[0]); if (w) hit.add(`${w} ${m[0]}`); }
  return [...hit];
};

describe('권한 밖 자료', () => {
  test('조회 전용과 법인 담당자의 응답 어디에도 계좌번호, 전화번호, 이메일 원문이 없다', async () => {
    for (const user of ['audit', 'kr20', 'vn11']) {
      // 올려 볼 종이 문서에는 그 법인의 계좌가 적혀 있다. 올릴 수 없는 조회 전용에게는 이것도 가지 않는다
      const all = (await everything(user)).filter(([path]) => user === 'audit' || path !== '/api/docs/samples');
      assert.ok(all.length > 120, `${user} ${all.length}`);
      assert.deepEqual(all.flatMap(([path, body]) => leaked(body).map((x) => `${user} ${path}: ${x}`)).slice(0, 20), []);
    }
  });

  test('법인 담당자의 응답 어디에도 다른 법인의 알림, 거래처, 고객, 계약이 없다', async () => {
    const all = await everything('kr10');
    const words = [...foreign.keys()];
    const bad: string[] = [];
    for (const [path, body] of all) for (const w of words) if (body.includes(JSON.stringify(w).slice(1, -1)) && bad.length < 20) bad.push(`${path}: ${foreign.get(w)} ${w}`);
    assert.deepEqual(bad, []);
  });

  test('SQL을 돌려 써도 원문과 다른 법인의 자료는 나오지 않는다', async () => {
    for (const sql of ['SELECT emp_name, bank_account, phone, email FROM employees', "SELECT 'x' || bank_account AS a, substr(phone, 1, 20) AS b FROM vendors", 'SELECT group_concat(bank_account) AS a FROM vendors GROUP BY entity_code', 'WITH t AS (SELECT * FROM payments) SELECT payee_account FROM t', 'SELECT old_value, new_value FROM vendor_changes', 'SELECT p.bank_account FROM payroll p JOIN employees e ON e.emp_id = p.emp_id', 'SELECT hex(bank_account) AS h FROM employees', 'SELECT digits(counterparty_account) AS d FROM bank_transactions', 'SELECT (SELECT max(bank_account) FROM vendors) AS m', 'SELECT vendor_name FROM vendors UNION SELECT bank_account FROM vendors']) {
      const r = await a.call('audit', 'POST', '/api/sql', { sql });
      const rows = (r.json?.result?.rows ?? []) as unknown[][];
      assert.ok(r.status !== 200 || rows.length > 0, sql);
      assert.deepEqual(leaked(JSON.stringify(r.json) + (sql.includes('hex(') ? rows.map((x) => Buffer.from(String(x[0] ?? ''), 'hex').toString()).join(' | ') : '')), [], sql);
    }
    for (const t of TABLES.filter((x) => !x.name.startsWith('_') && x.columns.some((c) => c.name === 'entity_code'))) {
      const r = await a.call('kr10', 'POST', '/api/sql', { sql: `SELECT DISTINCT entity_code FROM ${t.name}` });
      assert.equal(r.status, 200, t.name);
      assert.deepEqual((r.json.result.rows as string[][]).map((x) => x[0]).filter((x) => !mine.includes(x)), [], t.name);
    }
  });
});

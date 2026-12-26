// 조사 절차의 보고서가 드문 자료에서도 맞는 말을 하는지, 필요한 줄만 넣은 작은 원장으로 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AgentEvent, AgentReport } from '../src/core/api/contract.ts';
import { BOOK } from '../src/core/agent/books/index.ts';
import { looseNumbers } from '../src/core/agent/check.ts';
import { won } from '../src/core/format.ts';
import { testApp } from './helpers/app.ts';
import type { TestApp } from './helpers/app.ts';

async function book(a: TestApp, id: string, scope = 'ALL'): Promise<AgentReport> {
  const events = (await a.lines<AgentEvent>('risk', 'POST', '/api/agent', { goal: BOOK[id].goal, playbook: id, scope })).events;
  const last = events.at(-1)!;
  assert.equal(last.t, 'report', JSON.stringify(last));
  const { report: r } = last as { report: AgentReport };
  const said = [r.headline, r.summary, ...r.findings.flatMap((f) => [f.title, f.detail]), ...r.actions.map((x) => x.what)];
  assert.deepEqual(looseNumbers(said, r.evidence, `${r.goal} 최근 ${BOOK[id].days}일`), [], '근거에 없는 숫자');
  for (const t of [r.headline, r.summary, ...r.findings.map((f) => f.detail), ...r.actions.map((x) => x.what)]) assert.match(t, /다\.$/);
  assert.doesNotMatch(said.join('\n'), /undefined|null|NaN| {2}|(?<![\d,.])0(건|곳|개|명|원)/);
  return r;
}
const titles = (r: AgentReport): string => r.findings.map((f) => f.title).join('\n');
const about = (r: AgentReport, word: RegExp): string => { const f = r.findings.find((x) => word.test(x.title)); assert.ok(f, titles(r)); return f.detail; };
const person = (emp_id: string, emp_name: string, more: Record<string, string | number | null> = {}) => ({ emp_id, emp_name, dept_code: 'D1', position: '과장', job: '구매', hire_date: '2020-03-02', status: '재직', ...more });

/** 임직원과 이어진 거래처 둘과, 주소만 같은 거래처 둘 */
function ties(): TestApp {
  const a = testApp();
  a.add('departments', { dept_code: 'D1', dept_name: '구매팀' });
  a.add('employees', person('E1', '차하늘', { bank_account: '110-222-333444' }), person('E2', '하온유', { phone: '010-1111-2222' }), person('E3', '류새벽', { phone: '010-1111-2222', dept_code: null }));
  a.add('vendors', { vendor_id: 'V1', vendor_name: '다온벌자재', bank_account: '110222333444', created_date: '2026-01-05' }, { vendor_id: 'V2', vendor_name: 'Norvelin Parts Co., Ltd.', phone: '01011112222', created_date: '2026-02-02' },
    { vendor_id: 'V3', vendor_name: '나래뜰유통', address: '경기도 가온시 솔길 1', created_date: '2024-01-05' }, { vendor_id: 'V4', vendor_name: '새늘참상사', address: '경기도 가온시 솔길 1', created_date: '2024-01-05' });
  const order = (po_no: string, vendor_id: string, requester_id: string | null, amount_krw: number, status = '완료') => ({ po_no, vendor_id, requester_id, amount_krw, status, po_date: '2026-10-05', contract_method: '일반경쟁' });
  a.add('purchase_orders', order('P1', 'V1', 'E1', 30_000_000), order('P2', 'V1', 'E3', 20_000_000), order('P3', 'V1', 'E1', 900_000_000, '취소'), order('P4', 'V2', 'E2', 7_000_000), order('P5', 'V2', 'E3', 5_000_000), order('P6', 'V3', 'E1', 80_000_000_000), order('P7', 'V4', 'E2', 40_000_000_000));
  return a;
}

test('거래처와 임직원: 임직원과 이어진 곳과 거래처끼리만 같은 곳을 따로 말한다', async () => {
  const r = await book(ties(), 'links');
  // 취소한 발주 9억 원과, 주소만 같은 두 곳의 1,200억 원은 들어가지 않는다
  assert.ok(r.summary.startsWith(`임직원과 계좌나 전화번호가 같은 거래처는 2곳이고, 이곳에 최근 365일 동안 ${won(62_000_000)}을 발주했습니다. 그 밖에 이름은 다른데 주소가 같은 거래처가 1묶음 있습니다.`), r.summary);
  assert.match(r.headline, /^전자 차하늘 과장의 계좌번호가 거래처 다온벌자재의 것과 같고, 이곳에 최근 365일 동안 5,000만 원을 발주했습니다\.$/);
  assert.match(about(r, /차하늘/), /발주 2건 가운데 1건은 차하늘이 직접 냈습니다\./);
  // 이름에 쉼표가 든 거래처도 한 곳이고, 번호를 함께 쓰는 두 직원을 모두 말한다
  assert.match(about(r, /하온유 과장의 전화번호가 거래처 1곳과/), /^Norvelin Parts Co\., Ltd\.에 .*1,200만 원을 발주했습니다\. 발주 2건은 모두 정보가 같은 직원들이 직접 냈습니다\./);
  assert.match(titles(r), /^전자 류새벽 과장의 전화번호가 거래처 1곳과 같습니다$/m);
  assert.match(about(r, /이름은 다른데 주소가 같은 거래처가 1묶음/), /^전자의 나래뜰유통, 새늘참상사는 주소가 같고, 이곳에 최근 365일 동안 1,200억 원을 발주했습니다\./);
});

test('거래처와 임직원: 이어진 곳이 없으면 없다고 하고 다른 발견을 온전한 문장으로 잇는다', async () => {
  const a = ties();
  a.mart.run("UPDATE employees SET bank_account = NULL, phone = CASE emp_id WHEN 'E1' THEN '010-9999-0000' END");
  const r = await book(a, 'links');
  assert.equal(r.headline, '임직원과 바로 이어지는 거래처는 없지만, 이름은 다른데 주소가 같은 거래처가 1묶음 있습니다.');
  // 직원의 계좌는 한 건도 받지 않았으므로 견준 것은 전화번호뿐이고, 계좌는 보지 못했다고 한계에 적는다
  assert.match(r.summary, /^임직원과 전화번호가 같은 거래처는 없습니다\. 이름은 다른데 주소가 같은/);
  assert.ok(r.limits.some((x: string) => /계좌번호/.test(x) && /받지 않아/.test(x)), r.limits.join('\n'));
  // 받지 않은 급여 자료를 두고 '없습니다'라고 하지 않는다
  assert.doesNotMatch(r.summary, /급여/);
  a.mart.run('UPDATE vendors SET address = NULL');
  assert.match((await book(a, 'links')).headline, /^거래처와 임직원을 잇는 정보를 찾지 못했습니다\.$/);
});

test('재고와 폐기: 금액이 큰 곳과 재고 크기에 견준 비율이 큰 곳을 가려 말한다', async () => {
  const a = testApp();
  const stock = (entity_code: string, value_krw: number) => ({ entity_code, month: '2026-11', item_code: 'I1', warehouse: '본창고', qty: 100, value_krw, last_movement_date: '2026-11-20' });
  a.add('inventory_balances', stock('KR10', 40_000_000_000), stock('KR30', 5_000_000_000), stock('VN11', 500_000_000));
  const cut = (entity_code: string, adj_id: string, value_krw: number) => ({ entity_code, adj_id, adj_date: '2026-11-12', item_code: 'I1', warehouse: '본창고', qty_diff: -5, value_krw, reason: '폐기', created_by: 'E1' });
  // 전자는 한 번에 크게 줄였고, 건설은 자잘한 조정의 합이 더 크고, 베트남은 재고에 견준 비율이 가장 높다
  a.add('inventory_adjustments', cut('KR10', 'A1', -90_000_000), ...Array.from({ length: 5 }, (_, i) => cut('KR30', `B${i}`, -20_000_000)), cut('VN11', 'C1', -25_000_000));
  const r = await book(a, 'stock');
  assert.match(r.headline, /전자에서 재고 9,000만 원이 큰 조정 1건으로 줄어/);
  assert.match(about(r, /^재고 크기에 견주면 전자 베트남이 가장 많이 줄였습니다$/), /^줄인 금액 2,500만 원이 11월 말 재고의 5%입니다\. 그다음으로 높은 건설은 2%입니다\./);
  // 비율이 서로 비슷하면 어느 곳이 많이 줄였다고 하지 않는다
  a.mart.run("UPDATE inventory_adjustments SET value_krw = -11000000 WHERE entity_code = 'VN11'");
  assert.doesNotMatch(titles(await book(a, 'stock')), /재고 크기에 견주면/);
});

test('퇴직자 계정: 들어오려다 실패한 기록을 퇴사한 뒤에 쓴 기록으로 세지 않는다', async () => {
  const a = testApp();
  a.add('departments', { dept_code: 'D1', dept_name: '영업팀' });
  a.add('employees', person('E1', '신새론', { status: '퇴직', resign_date: '2026-10-30' }), person('E2', '문가람'));
  const account = (account_id: string, emp_id: string, last_login_date: string) => ({ account_id, emp_id, last_login_date, system_name: 'CRM', privilege: '일반', created_date: '2022-01-03', status: '활성' });
  a.add('user_accounts', account('U1', 'E1', '2026-10-29'), account('U2', 'E2', '2026-12-23'));
  a.add('access_logs', ...Array.from({ length: 12 }, (_, i) => ({ log_id: `L${i}`, account_id: 'U1', emp_id: 'E1', accessed_at: `2026-12-20 02:10:${10 + i}`, system_name: 'CRM', action: '로그인실패', record_count: 0 })));
  const before = await book(a, 'access');
  assert.match(before.summary, /^퇴사했지만 아직 쓸 수 있는 계정은 1개이고, 퇴사한 뒤에 쓴 기록은 없습니다\./);
  assert.match(about(before, /퇴사한 분의 계정 1개가 살아/), /퇴사한 뒤에 쓴 기록은 없지만, 누군가 들어오려다 실패한 기록이 있습니다\.$/);
  // 실패가 몰린 계정의 주인이 퇴사했으면 그분에게 비밀번호를 바꾸라고 하지 않는다
  assert.match(about(before, /로그인을 12번 실패/), /10월 30일에 퇴사한 분의 계정입니다\./);
  const todo = before.actions.map((x) => x.what).join('\n');
  assert.match(todo, /신새론 계정으로 누가 들어오려 했는지/);
  assert.doesNotMatch(todo, /비밀번호를 바꾸/);
  // 정말로 들어온 기록이 하나라도 있으면 그렇게 말한다
  a.add('access_logs', { log_id: 'M1', account_id: 'U1', emp_id: 'E1', accessed_at: '2026-12-21 09:30:00', system_name: 'CRM', action: '로그인', record_count: 0 });
  assert.match((await book(a, 'access')).summary, /^퇴사했지만 아직 쓸 수 있는 계정은 1개이고, 퇴사한 뒤에 쓴 기록이 있습니다\./);
});

test('법인카드: 정산과 영수증 가운데 빠진 것만 말하고, 센 기준을 함께 적는다', async () => {
  const a = testApp();
  a.add('departments', { dept_code: 'D1', dept_name: '영업팀' });
  a.add('employees', person('E1', '신새론'));
  a.add('cards', { card_id: 'C1', emp_id: 'E1', card_type: '개인', status: '사용' });
  const use = (txn_id: string, used_at: string, amount_krw: number, receipt_attached: number) => ({ txn_id, card_id: 'C1', emp_id: 'E1', used_at: `${used_at} 12:10:00`, merchant_name: '다온벌식당', merchant_category: '음식점', country: 'KR', amount: amount_krw, currency: 'KRW', amount_krw, approval_status: '승인', receipt_attached, settlement_status: '정산완료' });
  // 5만 원이 안 되는 사용과 쓴 지 한 달이 되지 않은 사용은 세지 않는다
  a.add('card_transactions', use('T1', '2026-11-02', 80_000, 0), use('T2', '2026-11-03', 30_000, 0), use('T3', '2026-12-10', 90_000, 0));
  const bare = await book(a, 'card');
  assert.match(bare.summary, /쓴 지 한 달이 넘은 5만 원 이상 사용 가운데 영수증이 없는 건은 1건입니다\.$/);
  assert.match(about(bare, /정산이나 영수증이 빠진 건/), /^5만 원 이상 쓴 것만 셌습니다\. 영수증이 없는 건은 1건입니다\./);
  assert.ok(bare.actions.some((x) => x.what.startsWith('전자에서 영수증이 없는 1건의 영수증을 받고')), JSON.stringify(bare.actions));
  a.mart.run("UPDATE card_transactions SET settlement_status = '미정산' WHERE txn_id = 'T1'");
  assert.match((await book(a, 'card')).summary, /정산이 밀린 건은 1건, 8만 원이고 영수증이 없는 건은 1건입니다\.$/);
  a.mart.run("UPDATE card_transactions SET receipt_attached = 1, settlement_status = '정산완료'");
  assert.match((await book(a, 'card')).summary, /소액을 빼면 쓴 지 한 달이 넘도록 정산이나 영수증이 빠진 건은 없습니다\.$/);
});

test('바뀐 계좌: 승인만 빠졌으면 권한을 나누라고 하지 않고, 두 달 안의 지급만 봤다고 밝힌다', async () => {
  const a = testApp();
  a.add('employees', person('E1', '신새론'), person('E2', '문가람'));
  a.add('vendors', { vendor_id: 'V1', vendor_name: '다온벌자재', bank_account: '110222333444', created_date: '2024-01-05' });
  a.add('vendor_changes', { change_id: 'H1', vendor_id: 'V1', changed_at: '2026-08-02 10:00:00', field: '계좌번호', old_value: '110999888777', new_value: '110222333444', changed_by: 'E1', approved_by: 'E1' });
  const pay = (payment_id: string, paid_at: string, amount_krw: number) => ({ payment_id, vendor_id: 'V1', paid_at, amount: amount_krw, amount_krw, currency: 'KRW', payee_account: '110222333444', created_by: 'E2', approved_by: 'E1', method: '계좌이체' });
  a.add('payments', pay('Y1', '2026-12-10 11:00:00', 5_000_000));
  const none = await book(a, 'bank');
  assert.match(none.summary, /바꾼 뒤 두 달 안에 새 계좌로 나간 지급은 없습니다\./);
  assert.match(about(none, /^승인 없이 바꾼 계좌가 있습니다$/), /^자료가 있는 전체 기간에 승인자가 없거나 본인이 승인한 계좌 변경은 전자의 1건입니다\./);
  assert.deepEqual(none.actions.map((x) => x.what), ['전자에서 계좌를 바꾼 사람이 아닌 다른 사람이 승인해야 새 계좌를 쓸 수 있게 합니다.']);
  a.add('payments', pay('Y2', '2026-08-30 11:00:00', 6_000_000));
  assert.match((await book(a, 'bank')).summary, /바꾼 뒤 60일 안에 새 계좌로 나간 지급은 1건입니다\./);
});

test('분기 말 매출: 뛴 법인의 반품이 조금이라도 있으면 흔적이 없다고 하지 않는다', async () => {
  const a = testApp();
  a.add('customers', { customer_id: 'C1', customer_name: '가온솔유통', created_date: '2023-01-02', credit_limit_krw: 90_000_000_000 });
  const sale = (ar_id: string, revenue_date: string, amount_krw: number) => ({ ar_id, customer_id: 'C1', ship_date: revenue_date, revenue_date, due_date: '2027-03-31', amount: amount_krw, currency: 'KRW', amount_krw, collected_krw: amount_krw, collected_date: revenue_date, status: '완납' });
  a.add('ar_invoices', ...['2025-11', '2026-02', '2026-05'].map((m, i) => sale(`M${i}`, `${m}-15`, 950_000_000)), ...['2025-12-30', '2026-03-30', '2026-06-29'].map((d, i) => sale(`E${i}`, d, 50_000_000)), sale('M9', '2026-08-14', 700_000_000), sale('E9', '2026-09-29', 300_000_000));
  // 반품 자료를 받기 전에는 되돌아왔는지 모른다고 한다
  const blind = await book(a, 'revenue', 'KR10');
  assert.match(blind.summary, /30%로 뛰었고, 그 매출이 되돌아왔는지는 반품 자료를 받지 않아 알 수 없습니다\./);
  assert.ok(blind.limits.some((x) => x.includes('반품') && x.endsWith('문제가 없다는 뜻은 아닙니다.')), blind.limits.join('\n'));
  a.add('sales_returns', { return_id: 'R0', ar_id: 'M0', customer_id: 'C1', return_date: '2026-01-20', amount_krw: 1_000_000, reason: '변심' });
  const none = await book(a, 'revenue', 'KR10');
  assert.match(none.summary, /전자는 앞선 세 분기 평균 5%에서 30%로 뛰었지만, 그 매출이 곧바로 되돌아온 흔적은 없습니다\./);
  // 석 달 뒤의 반품은 '곧바로'가 아니고, 한 달 안의 작은 반품은 적어 준다
  a.add('sales_returns', { return_id: 'R1', ar_id: 'E9', customer_id: 'C1', return_date: '2026-12-20', amount_krw: 90_000_000, reason: '변심' });
  assert.match((await book(a, 'revenue', 'KR10')).summary, /흔적은 없습니다\./);
  a.add('sales_returns', { return_id: 'R2', ar_id: 'E9', customer_id: 'C1', return_date: '2026-10-20', amount_krw: 6_000_000, reason: '변심' });
  const some = await book(a, 'revenue', 'KR10');
  assert.match(some.summary, /30%로 뛰었고, 그 매출 가운데 60일 안에 되돌아온 것은 600만 원입니다\./);
  assert.match(about(some, /분기 말에 매출이 평소보다 몰렸습니다/), /60일 안에 되돌아온 것은 600만 원입니다\./);
});

test('구매와 지급: 발주 없는 송장은 센 기준을 밝히고, 작은 송장만 있으면 소액을 뺐다고 말한다', async () => {
  const a = testApp();
  a.add('vendors', { vendor_id: 'V1', vendor_name: '다온벌자재', created_date: '2024-01-05' });
  const invoice = (invoice_id: string, amount_krw: number, po_no: string | null) => ({ invoice_id, vendor_id: 'V1', po_no, invoice_date: '2026-12-01', posting_date: '2026-12-02', amount: amount_krw, currency: 'KRW', amount_krw });
  a.add('purchase_orders', { po_no: 'P1', vendor_id: 'V1', po_date: '2026-11-20', amount_krw: 20_000_000, status: '완료', contract_method: '일반경쟁' });
  a.add('ap_invoices', invoice('I1', 20_000_000, 'P1'), invoice('I2', 3_000_000, null));
  assert.match((await book(a, 'purchase')).summary, /^소액을 빼면 최근 90일 동안 받은 송장에는 모두 발주가 있었습니다\./);
  a.add('ap_invoices', invoice('I3', 8_000_000, null));
  const r = await book(a, 'purchase');
  assert.match(r.summary, /^최근 90일 동안 발주 없이 받은 500만 원 이상 송장은 1건, 800만 원입니다\./);
  assert.match(titles(r), /^발주 없이 받은 500만 원 이상 송장이 1건 있습니다$/m);
});

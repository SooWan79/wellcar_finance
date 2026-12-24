// '실시간 재생'에서 새 거래를 한 건씩 원장에 넣는다. 넣자마자 지표에 걸리는 거래들이다.
import type { Db, Row, SqlValue } from '../db/types.ts';
import { TABLE } from '../dict/tables.ts';
import { addDays } from '../time.ts';
import { LIVE_EVENTS } from './scenarios.ts';

export interface LiveResult { entity_code: string; indicator: string; ref_type: string; ref_id: string }

interface Now { today: string; now: string }
type Apply = (db: Db, at: Now, id: string) => void;

/** 넣는 거래의 표와 번호. 번호가 정해져 있어 이미 넣었는지 바로 안다 */
const TARGET: Record<string, { table: string; key: string; ref: string }> = {
  L1: { table: 'payments', key: 'payment_id', ref: 'PM-LIVE-L1' }, L2: { table: 'card_transactions', key: 'txn_id', ref: 'CT-LIVE-L2' }, L3: { table: 'payments', key: 'payment_id', ref: 'PM-LIVE-L3' },
  L4: { table: 'bank_transactions', key: 'txn_id', ref: 'BK-LIVE-L4' }, L5: { table: 'access_logs', key: 'log_id', ref: 'LG-LIVE-L5' }, L6: { table: 'inventory_adjustments', key: 'adj_id', ref: 'AD-LIVE-L6' },
};

export function applyLive(db: Db, id: string, at: Now): LiveResult {
  const event = LIVE_EVENTS.find((e) => e.id === id);
  if (!event) throw new Error(`준비되지 않은 거래입니다: ${id}`);
  const { table, key, ref } = TARGET[id];
  if (isApplied(db, id)) throw new Error(`이미 넣은 거래입니다: ${event.title}`);
  db.tx(() => APPLY[id](db, at, ref));
  if (!db.get(`SELECT 1 FROM ${table} WHERE ${key} = :ref`, { ref })) throw new Error(`거래를 넣지 못했습니다: ${event.title}`);
  return { entity_code: event.entity, indicator: event.indicator, ref_type: table, ref_id: ref };
}

/** 그 거래를 이미 넣었는지 */
export function isApplied(db: Db, id: string): boolean {
  const t = TARGET[id];
  return !!t && db.get(`SELECT 1 FROM ${t.table} WHERE ${t.key} = :ref`, { ref: t.ref }) != null;
}

const insert = (db: Db, table: string, row: Record<string, SqlValue>): void => {
  const columns = TABLE[table].columns.map((c) => c.name);
  db.insertMany(table, columns, [columns.map((c) => row[c] ?? null)]);
};
const find = (db: Db, what: string, sql: string, params: Record<string, SqlValue> = {}): Row => {
  const row = db.get(sql, params);
  if (!row) throw new Error(`${what} 자료가 없어 거래를 넣지 못했습니다. 데모 자료를 다시 만들어 주세요.`);
  return row;
};
const employee = (db: Db, entity: string, job: string): SqlValue => find(db, '담당 직원', "SELECT emp_id FROM employees WHERE entity_code = :entity AND job = :job AND status = '재직' ORDER BY emp_id", { entity, job }).emp_id;

/** 송장 한 건을 지금 지급한다. 은행 출금도 함께 넣는다 */
function payInvoice(db: Db, at: Now, ref: string, inv: Row, vendor: Row, account: SqlValue): void {
  const entity_code = inv.entity_code;
  const entity = String(entity_code);
  const memo = `${vendor.vendor_name} 대금`;
  insert(db, 'payments', {
    entity_code, payment_id: ref, invoice_id: inv.invoice_id, vendor_id: inv.vendor_id, paid_at: at.now, amount: inv.amount, currency: inv.currency, amount_krw: inv.amount_krw, payee_name: vendor.account_holder, payee_bank: vendor.bank_name, payee_account: account,
    method: '계좌이체', created_by: employee(db, entity, '지급 담당'), approved_by: employee(db, entity, '재무회계팀장'), approved_at: at.now, memo,
  });
  const ours = find(db, '회사 계좌', "SELECT bank_name, account_no FROM bank_transactions WHERE entity_code = :entity AND payment_id IS NOT NULL ORDER BY txn_id", { entity });
  insert(db, 'bank_transactions', {
    entity_code, txn_id: ref.replace('PM', 'BK'), txn_at: at.now, bank_name: ours.bank_name, account_no: ours.account_no, direction: '출금', amount_krw: inv.amount_krw, counterparty_name: vendor.account_holder, counterparty_account: account,
    initiated_by: employee(db, entity, '자금 담당'), approved_by: employee(db, entity, '자금파트장'), memo, payment_id: ref,
  });
}
const vendorOf = (db: Db, inv: Row): Row => find(db, '거래처', 'SELECT * FROM vendors WHERE entity_code = :e AND vendor_id = :v', { e: inv.entity_code, v: inv.vendor_id });

const APPLY: Record<string, Apply> = {
  // 어제 계좌를 바꾼 부품 거래처에 지급한다
  L1(db, at, ref) {
    const inv = find(db, '아직 지급하지 않은 송장', `
      SELECT i.* FROM ap_invoices i JOIN vendors v ON v.entity_code = i.entity_code AND v.vendor_id = i.vendor_id
      WHERE i.entity_code = 'KR10' AND i.status = '미지급' AND i.amount_krw >= 20000000 AND v.status = '정상' AND v.related_party = 0 AND i.posting_date >= :from
      ORDER BY v.category = '부품' DESC, i.amount_krw DESC, i.invoice_id`, { from: addDays(at.today, -60) });
    const vendor = vendorOf(db, inv);
    const account = '731-480265-19274';
    insert(db, 'vendor_changes', {
      entity_code: 'KR10', change_id: 'VC-LIVE-L1', vendor_id: inv.vendor_id, changed_at: `${addDays(at.today, -1)} 16:42:11`, field: '계좌번호', old_value: vendor.bank_account, new_value: account,
      changed_by: employee(db, 'KR10', '구매 담당'), approved_by: null,
    });
    db.run("UPDATE vendors SET bank_account = :account WHERE entity_code = 'KR10' AND vendor_id = :v", { account, v: inv.vendor_id });
    payInvoice(db, at, ref, inv, vendor, account);
    db.run("UPDATE ap_invoices SET status = '지급완료' WHERE entity_code = 'KR10' AND invoice_id = :id", { id: inv.invoice_id });
  },
  // 새벽 1시가 아직 안 됐으면 어제 새벽에 쓴 것으로 넣는다
  L2(db, at, ref) {
    const today = `${at.today} 01:12:36`;
    const when = today <= at.now ? today : `${addDays(at.today, -1)} 01:12:36`;
    const card = find(db, '쓰고 있는 법인카드', `
      SELECT c.card_id, c.emp_id FROM cards c JOIN employees e ON e.entity_code = c.entity_code AND e.emp_id = c.emp_id
      WHERE c.entity_code = 'KR40' AND c.status = '사용' AND e.status = '재직' AND e.job = '영업 담당'
        AND NOT EXISTS (SELECT 1 FROM leaves l WHERE l.entity_code = c.entity_code AND l.emp_id = c.emp_id AND :day BETWEEN l.start_date AND l.end_date)
        AND NOT EXISTS (SELECT 1 FROM business_trips t WHERE t.entity_code = c.entity_code AND t.emp_id = c.emp_id AND :day BETWEEN t.start_date AND t.end_date)
      ORDER BY c.emp_id DESC`, { day: when.slice(0, 10) });
    insert(db, 'card_transactions', {
      entity_code: 'KR40', txn_id: ref, card_id: card.card_id, emp_id: card.emp_id, used_at: when, merchant_name: '블루문라운지', merchant_biz_no: '418-22-70913', merchant_category: '유흥주점', country: 'KR', city: '서울',
      amount: 468000, currency: 'KRW', amount_krw: 468000, approval_status: '승인', purpose: '미정산', receipt_attached: 0, settlement_status: '미정산',
    });
  },
  // 지난주에 지급한 송장을 한 번 더 지급한다
  L3(db, at, ref) {
    const inv = find(db, '최근에 지급한 송장', `
      SELECT i.* FROM payments p JOIN ap_invoices i ON i.entity_code = p.entity_code AND i.invoice_id = p.invoice_id JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id
      WHERE p.entity_code = 'KR20' AND substr(p.paid_at, 1, 10) BETWEEN :from AND :to AND p.amount_krw >= 5000000 AND v.status = '정상' AND v.bank_account = p.payee_account
        AND (SELECT count(*) FROM payments q WHERE q.entity_code = p.entity_code AND q.invoice_id = p.invoice_id) = 1
      ORDER BY substr(p.paid_at, 1, 10) BETWEEN :week AND :to DESC, p.amount_krw DESC, p.payment_id`, { from: addDays(at.today, -25), week: addDays(at.today, -10), to: addDays(at.today, -4) });
    const vendor = vendorOf(db, inv);
    payInvoice(db, at, ref, inv, vendor, vendor.bank_account);
  },
  L4(db, at, ref) {
    const ours = find(db, '회사 계좌', "SELECT bank_name, account_no FROM bank_transactions WHERE entity_code = 'KR60' AND direction = '출금' ORDER BY txn_id");
    insert(db, 'bank_transactions', {
      entity_code: 'KR60', txn_id: ref, txn_at: at.now, bank_name: ours.bank_name, account_no: ours.account_no, direction: '출금', amount_krw: 27_450_000, counterparty_name: '가온길물류대행', counterparty_account: '604-118273-55190',
      initiated_by: employee(db, 'KR60', '자금 담당'), approved_by: employee(db, 'KR60', '자금파트장'), memo: '긴급 운송비',
    });
  },
  // 두 주 뒤 퇴사하기로 한 연구원이 내려받는다
  L5(db, at, ref) {
    const a = find(db, '설계도면 계정', `
      SELECT a.account_id, a.emp_id FROM user_accounts a JOIN employees e ON e.entity_code = a.entity_code AND e.emp_id = a.emp_id
      WHERE a.entity_code = 'KR50' AND a.system_name = '설계도면' AND a.status = '활성' AND e.status = '재직' ORDER BY e.job = '연구원' DESC, a.account_id`);
    db.run("UPDATE employees SET resign_date = :d WHERE entity_code = 'KR50' AND emp_id = :id", { d: addDays(at.today, 14), id: a.emp_id });
    db.run("UPDATE user_accounts SET last_login_date = :d WHERE entity_code = 'KR50' AND account_id = :id", { d: at.today, id: a.account_id });
    insert(db, 'access_logs', { entity_code: 'KR50', log_id: ref, account_id: a.account_id, emp_id: a.emp_id, accessed_at: at.now, system_name: '설계도면', action: '다운로드', record_count: 12_040, ip_address: '10.25.4.118' });
  },
  L6(db, at, ref) {
    const item = find(db, '부품', "SELECT item_code, std_cost_krw FROM items WHERE entity_code = 'CN12' AND item_group = '부품' AND item_name NOT LIKE '단종%' ORDER BY item_code");
    const place = find(db, '창고', "SELECT warehouse FROM inventory_balances WHERE entity_code = 'CN12' AND item_code = :i ORDER BY month DESC, warehouse", { i: item.item_code });
    const qty = Math.round(60_000_000 / Number(item.std_cost_krw));
    insert(db, 'inventory_adjustments', {
      entity_code: 'CN12', adj_id: ref, adj_date: at.today, item_code: item.item_code, warehouse: place.warehouse, qty_diff: -qty, value_krw: -qty * Number(item.std_cost_krw), reason: '폐기', created_by: employee(db, 'CN12', '창고 담당'), approved_by: employee(db, 'CN12', '경영관리 총괄'),
    });
  },
};

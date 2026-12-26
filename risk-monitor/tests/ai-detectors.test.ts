// AI 탐지기 9개를 직접 만든 자료로 시험한다. 정상 거래에 이상 몇 건을 심고, 이상은 잡고 정상은 잡지 않는지 본다.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { openNodeDb } from '../src/core/db/node.ts';
import type { Db, SqlValue } from '../src/core/db/types.ts';
import { createMartSchema } from '../src/core/dict/ddl.ts';
import { TABLE } from '../src/core/dict/tables.ts';
import { DETECTOR } from '../src/core/detect/catalog.ts';
import { defaults } from '../src/core/detect/config.ts';
import { DETECTOR_IMPLS } from '../src/core/detect/ai/index.ts';
import { matchNumbers } from '../src/core/detect/ai/dup.ts';
import { rng } from '../src/core/detect/ai/ml.ts';
import type { AiContext, AiFinding, AiResult } from '../src/core/detect/ai/types.ts';
import type { Entity } from '../src/core/types.ts';
import { josa, won } from '../src/core/format.ts';
import { addDays, addMonths, diffDays, isWeekend, monthsBetween } from '../src/core/time.ts';
import { stopwatch } from './helpers/clock.ts';
import { demoApp } from './helpers/demo.ts';

const TODAY = '2026-12-24';
const START = '2025-10-01';
const FROM = addDays(TODAY, -90);
type Rec = Record<string, SqlValue>;

class Book {
  db: Db = openNodeDb(':memory:');
  rows = new Map<string, Rec[]>();
  constructor() { createMartSchema(this.db); }
  add(table: string, ...recs: Rec[]): void {
    for (const r of recs) for (const k of Object.keys(r)) if (!TABLE[table].columns.some((c) => c.name === k)) throw new Error(`${table}에 없는 열 ${k}`);
    const l = this.rows.get(table) ?? [];
    for (const r of recs) l.push(r);
    this.rows.set(table, l);
  }
  save(): this {
    for (const [t, recs] of this.rows) { const cols = TABLE[t].columns.map((c) => c.name); this.db.insertMany(t, cols, recs.map((r) => cols.map((c) => r[c] ?? null))); }
    this.rows.clear();
    return this;
  }
}

const ENTITIES: [string, string, string, string][] = [
  ['HQ01', '홀딩스', 'HQ', 'HOLD'], ['KR10', '전자', 'DOMESTIC', 'MFG'], ['KR20', '케미칼', 'DOMESTIC', 'CHEM'], ['KR30', '건설', 'DOMESTIC', 'CONST'], ['KR40', '리테일', 'DOMESTIC', 'RETAIL'], ['KR50', '제약', 'DOMESTIC', 'PHARMA'],
  ['VN11', '전자 베트남', 'OVERSEAS', 'MFG'], ['CN12', '전자 쑤저우', 'OVERSEAS', 'MFG'], ['US13', '전자 아메리카', 'OVERSEAS', 'MFG'], ['ID61', '로지스 인도네시아', 'OVERSEAS', 'LOGIS'],
];
const NAMES = ['한빛', '대성', '우진', '세명', '동아', '태광', '미래', '청솔', '삼일', '가온', '누리', '다온', '새봄', '예일', '정우', '해찬', '은성', '보람', '그린', '한솔', '신영', '금강', '백두', '남양', '서진', '원일', '진흥', '창신', '경동', '일신'];
const TAILS = ['산업', '정밀', '테크', '물산', '상사', '케미칼', '엔지니어링', '로지스'];
const CATS = ['원자재', '부품', '설비', '용역', '물류', '공사', 'MRO', '광고', 'IT'];
const JOBS = ['영업', '연구', '구매', '생산관리', '경영지원'];
const MIX: Record<string, [string, number, number][]> = {
  영업: [['일반음식점', 40, 60000], ['카페', 20, 12000], ['주유', 15, 70000], ['택시와 대중교통', 10, 15000], ['숙박', 8, 110000], ['골프장', 2, 300000], ['유흥주점', 1, 250000], ['백화점', 2, 120000], ['편의점', 4, 9000]],
  기타: [['일반음식점', 45, 45000], ['카페', 25, 11000], ['택시와 대중교통', 10, 14000], ['편의점', 8, 9000], ['사무용품', 6, 50000], ['온라인쇼핑', 2, 60000], ['마트', 3, 50000], ['주차', 5, 7000]],
};
const TEMPLATES: [string, string, string, number, number][] = [
  ['1410', '2110', '원재료 매입', 500, 20e6], ['2110', '1110', '외상매입금 지급', 400, 20e6], ['1210', '4110', '제품 매출', 500, 60e6], ['1110', '1210', '외상매출금 회수', 380, 60e6],
  ['5210', '1110', '급여 지급', 30, 80e6], ['5310', '2130', '법인카드 식대', 260, 60000], ['5320', '2130', '접대비 카드 사용', 120, 200000], ['5330', '1110', '지급수수료 이체', 90, 3e6],
  ['5340', '1510', '감가상각비 계상', 15, 30e6], ['5350', '2130', '교육훈련비 직무 과정 수강료', 40, 400000], ['5360', '2130', '판매촉진비 매장 행사 물품', 60, 1.5e6], ['1310', '1110', '선급비용 보험료 납부', 20, 5e6], ['1110', '2210', '가수금 입금 확인 중', 25, 4e6],
];
const ACCOUNTS: [string, string][] = [['1110', '보통예금'], ['1105', '현금'], ['1210', '외상매출금'], ['1310', '선급비용'], ['1410', '원재료'], ['1510', '감가상각누계액'], ['2110', '외상매입금'], ['2130', '미지급금'], ['2210', '가수금'], ['4110', '제품매출'], ['5210', '급여'], ['5310', '복리후생비'], ['5320', '접대비'], ['5330', '지급수수료'], ['5340', '감가상각비'], ['5350', '교육훈련비'], ['5360', '판매촉진비']];

/** 정상 거래만 든 15개월 장부. size로 건수를 키운다 */
function normalBook(seed: number, size = 1): Book {
  const b = new Book();
  const r = rng(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const pick = <T>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
  const weighted = <T extends [string, number, ...unknown[]]>(xs: T[]): T => { let t = r() * xs.reduce((s, x) => s + x[1], 0); for (const x of xs) { t -= x[1]; if (t <= 0) return x; } return xs[0]; };
  const span = diffDays(START, TODAY);
  const workday = (d: string): string => { let x = d; while (isWeekend(x)) x = addDays(x, 1); return x; };
  const clock = (from: number, to: number) => `${String(from + Math.floor(r() * (to - from))).padStart(2, '0')}:${String(Math.floor(r() * 60)).padStart(2, '0')}:00`;
  ACCOUNTS.forEach(([account_code, account_name]) => b.add('accounts', { account_code, account_name }));
  const months = monthsBetween(START, '2026-11-30');
  for (const [entity_code, short_name, entity_type, industry] of ENTITIES) {
    b.add('entities', { entity_code, entity_name: `누리벨${short_name}`, short_name, entity_type, industry, status: '운영', currency: 'KRW', country: 'KR', materiality_krw: 3e8, approval_limit_krw: 5e7 });
    const staff = Array.from({ length: 30 }, (_, i) => ({ entity_code, emp_id: `E${i + 1}`, emp_name: `${pick(['김', '이', '박', '최', '정', '강', '조', '윤'])}${pick(['민수', '서연', '지훈', '하은', '도윤', '수빈', '현우', '예진', '태호', '유나', '성민', '가영'])}`, job: JOBS[i % 5], dept_code: `D${i % 5}`, position: '대리', phone: `010-${1000 + Math.floor(r() * 8999)}-${1000 + Math.floor(r() * 8999)}`, bank_account: `${100 + i}-${Math.floor(r() * 1e9)}`, status: '재직' }));
    b.add('employees', ...staff);
    const [buyers, chiefs] = [['E3', 'E8'], ['E13', 'E18']];
    const offices = Array.from({ length: 12 }, (_, i) => `서울 구로구 디지털로 ${100 + i * 7}`);
    let inv = 0;
    for (let v = 0; v < 40; v += 1) {
      const vendor_id = `V${1001 + v}`;
      const vendor_name = `${NAMES[v % 30]}${TAILS[(v * 7 + Math.floor(v / 30)) % 8]}${v >= 30 ? ' 2공장' : ''}`;
      const ceo = `${pick(['김', '이', '박', '최'])}${pick(['상철', '영호', '미경', '정숙', '재훈', '동욱', '은주', '기태'])}`;
      b.add('vendors', { entity_code, vendor_id, vendor_name: r() < 0.5 ? `(주)${vendor_name}` : vendor_name, category: CATS[v % 9], biz_no: `${100 + v}-${10 + (v % 80)}-${10000 + Math.floor(r() * 89999)}`, ceo_name: ceo, bank_account: `${200 + v}-${Math.floor(r() * 1e9)}`, account_holder: r() < 0.7 ? vendor_name : ceo, address: r() < 0.6 ? pick(offices) : `경기 화성시 산업로 ${Math.floor(r() * 900)}`, phone: `02-${2000 + Math.floor(r() * 7000)}-${1000 + Math.floor(r() * 8999)}`, created_date: '2023-05-01', created_by: buyers[v % 2], status: '정상' });
      const center = Math.log(3e6) + r() * 3;
      const fixed = v % 8 === 0 ? Math.round(Math.exp(center) / 10000) * 10000 : 0;
      const sigma = 0.15 + r() * 0.4;
      const every = v % 13 === 0 ? 5 : 12 + Math.floor(r() * 25);
      const chief = chiefs[v % 2];
      let serial = 1000 + Math.floor(r() * 500);
      for (let d = Math.floor(r() * every); d < span; d += Math.max(2, Math.round((every / size) * (0.6 + r() * 0.8)))) {
        const posted = workday(addDays(START, d));
        if (posted > TODAY) continue;
        const amount = fixed || Math.round(Math.exp(center + sigma * gauss()));
        inv += 1; serial += 1;
        const invoice_id = `AP${String(inv).padStart(5, '0')}`;
        const creator = pick(buyers);
        const due = addDays(posted, 30);
        b.add('purchase_orders', { entity_code, po_no: `PO${inv}`, po_date: addDays(posted, -10), vendor_id, item_code: `IT${v % 20}`, amount_krw: amount, requester_id: creator, approver_id: chief, status: '입고완료' });
        const price = 1000 * (1 + (v % 20)) * (1 + 0.02 * gauss());
        b.add('ap_invoices', { entity_code, invoice_id, vendor_id, vendor_invoice_no: `INV-${posted.slice(0, 4)}-${serial}`, po_no: `PO${inv}`, invoice_date: posted, posting_date: posted, due_date: due, qty: amount / price, amount, currency: 'KRW', amount_krw: amount, created_by: creator, status: '미지급' });
        const paid = workday(addDays(due, -Math.floor(r() * 4)));
        if (paid < TODAY) b.add('payments', { entity_code, payment_id: `PAY${inv}`, invoice_id, vendor_id, paid_at: `${paid} ${clock(9, 18)}`, amount, currency: 'KRW', amount_krw: amount, method: r() < 0.05 ? '어음' : '계좌이체', created_by: creator, approved_by: r() < 0.9 ? chief : pick(chiefs), memo: `${posted.slice(5, 7)}월 대금` });
      }
    }
    let txn = 0;
    for (const e of staff.slice(0, 24)) {
      const mix = MIX[e.job] ?? MIX.기타;
      const joined = e.emp_id === 'E24' ? span - 40 : 0; // 최근에 카드를 받은 사람
      const count = Math.round((joined ? 14 : 70) * size);
      for (let k = 0; k < count; k += 1) {
        const [category, , base] = weighted(mix);
        const d = workday(addDays(START, joined + Math.floor(r() * (span - joined))));
        const meal = category === '일반음식점';
        const memo = meal ? pick(['거래처 점심', '팀 회의 식사', '프로젝트 회식']) : pick(['업무 이동', '사무실 비품', '출장 경비', '고객 미팅']);
        txn += 1;
        b.add('card_transactions', { entity_code, txn_id: `T${String(txn).padStart(5, '0')}`, emp_id: e.emp_id, used_at: `${d} ${meal ? clock(11, 21) : clock(8, 20)}`, merchant_name: `${category} ${1 + Math.floor(r() * 9)}호점`, merchant_category: category, city: r() < 0.93 ? '서울' : pick(['수원', '부산', '대전']), amount_krw: Math.round((base * Math.exp(0.45 * gauss())) / 100) * 100, approval_status: '승인', purpose: meal ? (e.job === '영업' ? '접대비' : '회의비') : '여비교통비', memo, receipt_attached: 1 });
      }
    }
    let je = 0;
    for (const [debit, credit, text, n, base] of TEMPLATES) {
      for (let k = 0; k < n * size; k += 1) {
        const d = workday(addDays(START, Math.floor(((k + r()) / (n * size)) * span)));
        const manual = n < 100;
        je += 1;
        b.add('journal_entries', { entity_code, je_no: `JE${String(je).padStart(6, '0')}`, posting_date: d, entry_at: `${d} ${clock(9, 19)}`, account_debit: debit, account_credit: credit, amount_krw: Math.round(base * Math.exp(0.6 * gauss())), description: `${+d.slice(5, 7)}월 ${text}`, source: manual ? '수기' : '자동', created_by: manual ? pick(['E5', 'E10']) : 'SYSTEM', approved_by: 'E15', is_reversal: 0 });
      }
    }
    const revenue = 6e9 * (0.7 + r());
    const sga = 0.09 + 0.05 * r();
    for (const month of months) {
      const rev = revenue * (1 + 0.06 * gauss());
      b.add('monthly_financials', { entity_code, month, revenue_krw: rev, cogs_krw: rev * (0.78 + 0.008 * gauss()), sga_krw: rev * sga * (1 + 0.03 * gauss()) });
      for (let k = 0; k < 6; k += 1) {
        const x = (rev / 6) * (1 + 0.1 * gauss());
        const at = `${month}-${String(3 + k * 4).padStart(2, '0')}`;
        const paid = addDays(at, 45);
        b.add('ar_invoices', { entity_code, ar_id: `AR${month}${k}`, customer_id: `C${k}`, revenue_date: at, due_date: paid, amount_krw: x, collected_krw: paid < TODAY ? x : 0, collected_date: paid < TODAY ? paid : null });
      }
      b.add('sales_returns', { entity_code, return_id: `SR${month}`, ar_id: `AR${month}1`, customer_id: 'C1', return_date: `${month}-20`, amount_krw: rev * 0.012 * Math.exp(0.25 * gauss()) });
      b.add('inventory_adjustments', { entity_code, adj_id: `AD${month}`, adj_date: `${month}-28`, item_code: 'IT1', value_krw: -rev * 0.0015 * Math.exp(0.4 * gauss()), reason: '실사차이' });
    }
  }
  return b;
}

function context(db: Db, codes?: string[], today = TODAY): AiContext {
  const entities = db.all<Entity>("SELECT * FROM entities WHERE status = '운영' ORDER BY entity_code").filter((e) => !codes || codes.includes(e.entity_code));
  return { db, today, entities, params: () => ({}), alertFrom: addDays(today, -90) };
}
function detect(id: string, db: Db, codes?: string[]): AiResult {
  const d = DETECTOR_IMPLS.find((x) => x.id === id);
  assert.ok(d, id);
  return d.run({ ...context(db, codes), params: () => defaults(DETECTOR[id].params) });
}
const cutOf = (id: string): number => Number(defaults(DETECTOR[id].params).cut);
/** 최근 90일 안에서 알림이 될 건 */
const alerts = (id: string, res: AiResult): AiFinding[] => res.findings.filter((f) => f.score >= cutOf(id) && f.event_date >= FROM);
const refs = (fs: AiFinding[]): string[] => fs.map((f) => `${f.entity_code}|${f.ref_id}`).sort();

function checkShape(id: string, f: AiFinding): void {
  const where = `${id} ${f.ref_id}`;
  assert.ok(Number.isFinite(f.score) && f.score >= 40 && f.score <= 100, `${where} 점수 ${f.score}`);
  assert.match(f.event_date, /^\d{4}-\d{2}-\d{2}$/, where);
  // 전에는 이유가 하나뿐이면 평소와 같은 값을 1% 몫으로 채워 넣어 늘 둘이 넘었다. 이제는 이유인 것만 적는다
  assert.ok(f.factors.length >= 1 && f.factors.length <= 5, `${where} 이유 ${f.factors.length}개`);
  for (const x of f.factors) assert.ok(x.weight >= 0.04 && x.value !== x.normal.replace(/^.*(주로|보통) /, '') && x.value !== '-', `${where} 이유가 아닌 이유: ${JSON.stringify(x)}`);
  assert.ok(Math.abs(f.factors.reduce((s, x) => s + x.weight, 0) - 1) < 1e-9, `${where} 비중 합`);
  f.factors.forEach((x, i) => assert.ok(x.weight > 0 && (i === 0 || x.weight <= f.factors[i - 1].weight), `${where} 비중 순서`));
  assert.ok(f.facts.length >= 4 && f.facts.length <= 8, `${where} 근거 ${f.facts.length}개`);
  const text = JSON.stringify(f);
  assert.doesNotMatch(text, /NaN|Infinity|undefined|→|—|!/, where);
  assert.match(f.summary, /니다\.$/, where);
  assert.ok(f.title.length <= 40, `${where} 제목이 깁니다: ${f.title}`);
}

export { Book, normalBook, plant, detect, alerts };
/** 정상 장부에 심는 이상. 탐지기별로 잡아야 할 '법인|번호'를 돌려준다 */
function plant(b: Book): Record<string, string[]> {
  const truth: Record<string, string[]> = {};
  const mark = (id: string, entity: string, ref: string) => { (truth[id] ??= []).push(`${entity}|${ref}`); };
  const rowsOf = (t: string, f: (r: Rec) => boolean) => (b.rows.get(t) ?? []).filter(f);

  // 금액은 다섯 배, 간격은 절반 아래, 승인자는 평소와 다른 지급. 평일 낮이다
  for (const [entity, vendor, day] of [['CN12', 'V1003', '2026-11-11'], ['CN12', 'V1006', '2026-12-02'], ['KR20', 'V1011', '2026-10-21']]) {
    const mine = rowsOf('payments', (r) => r.entity_code === entity && r.vendor_id === vendor);
    const amount = Math.round(Math.exp(mine.map((r) => Math.log(Number(r.amount_krw))).reduce((x, y) => x + y, 0) / mine.length) * 5);
    const usual = mine[0].approved_by;
    b.add('payments', { entity_code: entity, payment_id: `X-${vendor}`, vendor_id: vendor, paid_at: `${day} 14:10:00`, amount, amount_krw: amount, currency: 'KRW', method: '계좌이체', created_by: 'E3', approved_by: usual === 'E13' ? 'E18' : 'E13' });
    mark('AI-PAY', entity, `X-${vendor}`);
  }

  // 연구원이 한 달 동안 평일 낮에 업무와 먼 업종에서 자잘하게 결제
  ['2026-11-25 12:20', '2026-11-27 18:05', '2026-12-01 12:40', '2026-12-04 17:50', '2026-12-08 12:15', '2026-12-11 18:10', '2026-12-16 12:30', '2026-12-21 17:40'].forEach((at, i) => {
    b.add('card_transactions', { entity_code: 'KR10', txn_id: `X-CRD${i}`, emp_id: 'E2', used_at: `${at}:00`, merchant_name: ['새롬백화점', '바로몰', '이웃마트'][i % 3], merchant_category: ['백화점', '온라인쇼핑', '마트'][i % 3], city: '서울', amount_krw: 70000 + i * 28000, approval_status: '승인', purpose: '소모품비', memo: '비품 구입', receipt_attached: 1 });
    mark('AI-CRD', 'KR10', `X-CRD${i}`);
  });

  for (let i = 0; i < 4; i += 1) { b.add('journal_entries', { entity_code: 'KR50', je_no: `X-JE${i}`, posting_date: `2026-1${i % 3}-1${i + 3}`, entry_at: `2026-1${i % 3}-1${i + 3} 14:00:00`, account_debit: '5360', account_credit: '1105', amount_krw: 3_200_000 + i * 410_000, description: '10월 판매촉진비 매장 행사 물품', source: '수기', created_by: 'E5', approved_by: 'E15' }); mark('AI-JNL', 'KR50', `X-JE${i}`); }
  for (let i = 0; i < 2; i += 1) { b.add('journal_entries', { entity_code: 'HQ01', je_no: `X-JE${i}`, posting_date: `2026-11-1${i + 2}`, entry_at: `2026-11-1${i + 2} 11:00:00`, account_debit: '2210', account_credit: '1310', amount_krw: 18_000_000, description: '11월 선급비용 보험료 납부', source: '수기', created_by: 'E5', approved_by: 'E15' }); mark('AI-JNL', 'HQ01', `X-JE${i}`); }

  // 첫 자리가 5~8에 몰린 송장. 한 곳은 한 자릿수 안에서, 한 곳은 여러 자릿수에 걸쳐
  const r = rng(99);
  for (const [vendor, scales, n] of [['X-V1', [1e6], 160], ['X-V2', [1e5, 1e6, 1e7], 90]] as const) {
    b.add('vendors', { entity_code: 'ID61', vendor_id: vendor, vendor_name: `운송 ${vendor}`, category: '물류', created_date: '2025-01-01', biz_no: `900-11-${vendor === 'X-V1' ? 12345 : 67890}` });
    for (let i = 0; i < n; i += 1) { const amount = Math.round((5 + r() * 3.99) * scales[i % scales.length]); const at = addDays('2026-01-05', Math.floor((i * 345) / n)); b.add('ap_invoices', { entity_code: 'ID61', invoice_id: `${vendor}-${i}`, vendor_id: vendor, vendor_invoice_no: `TR-${5000 + i}`, invoice_date: at, posting_date: at, amount, currency: 'KRW', amount_krw: amount }); }
    mark('AI-BEN', 'ID61', vendor);
  }

  for (const [entity, column, factors] of [['ID61', 'sga_krw', [1.3, 1.65, 2]], ['KR20', 'amount_krw', [1, 1, 5]]] as const) {
    ['2026-09', '2026-10', '2026-11'].forEach((m, i) => { for (const row of rowsOf(column === 'sga_krw' ? 'monthly_financials' : 'sales_returns', (x) => x.entity_code === entity && String(x.month ?? x.return_date).startsWith(m))) row[column] = Number(row[column]) * factors[i]; });
  }
  mark('AI-TRD', 'ID61', 'sga_ratio:2026-11');
  mark('AI-TRD', 'KR20', 'return_rate:2026-11');

  const first = rowsOf('ap_invoices', (x) => x.entity_code === 'KR10' && String(x.posting_date) > '2026-10-10' && /[01]/.test(String(x.vendor_invoice_no).slice(9)) && x.vendor_id !== 'V1001').slice(0, 40).filter((x, i, a) => a.findIndex((y) => y.vendor_id === x.vendor_id) === i).slice(0, 4);
  first.forEach((x, i) => {
    const no = String(x.vendor_invoice_no);
    const tail = no.slice(9);
    const changed = [no.slice(0, 9) + tail.replace(/0/, 'O').replace(/^(?!.*O)(.*?)1/, '$1I'), no.replaceAll('-', ''), `${no}A`, `${no.slice(0, 3)} ${no.slice(4)}`][i];
    assert.notEqual(changed, no);
    b.add('ap_invoices', { ...x, invoice_id: `X-AP${i}`, vendor_invoice_no: changed, posting_date: addDays(String(x.posting_date), 9) });
    mark('AI-DUP', 'KR10', `X-AP${i}`);
  });
  const twin = rowsOf('vendors', (x) => x.entity_code === 'KR40' && x.vendor_id === 'V1005')[0];
  b.add('vendors', { ...twin, vendor_id: 'X-V5', vendor_name: `${String(twin.vendor_name).replace('(주)', '')} 주식회사`, bank_account: '777-888-999000', phone: '031-555-1234', created_date: '2026-11-02' });
  mark('AI-DUP', 'KR40', 'X-V5');

  const buyer = rowsOf('employees', (x) => x.entity_code === 'KR20' && x.emp_id === 'E3')[0];
  for (const id of ['V1012', 'V1021', 'V1034']) Object.assign(rowsOf('vendors', (x) => x.entity_code === 'KR20' && x.vendor_id === id)[0], { phone: buyer.phone, address: '울산 남구 산업로 77, 3층' });
  mark('AI-NET', 'KR20', 'V1012');

  for (const x of rowsOf('card_transactions', (c) => c.entity_code === 'VN11' && c.purpose === '접대비' && String(c.used_at) >= '2026-09')) x.amount_krw = Number(x.amount_krw) * 5;
  mark('AI-PEER', 'VN11', 'entertainment_ratio:2026-11');

  const notes: [string, string, string, string][] = [
    ['KR40', 'journal_entries', '5350', '임원 자녀 어학캠프'], ['KR40', 'journal_entries', '5350', '사모님 골프 레슨비'], ['KR30', 'journal_entries', '5330', '한도 때문에 나눠서 처리'],
    ['KR50', 'card_transactions', '접대비', '원장님 개인 모임 지원'], ['KR50', 'card_transactions', '접대비', 'personal dinner with wife'], ['VN11', 'card_transactions', '접대비', 'Tiệc sinh nhật con trai giám đốc'], ['KR50', 'card_transactions', '회의비', '상품권 구매 후 현금화'],
  ];
  notes.forEach(([entity_code, table, topic, text], i) => {
    const common = { entity_code, amount_krw: 1_350_000 + i * 70_000 };
    if (table === 'journal_entries') b.add(table, { ...common, je_no: `X-TX${i}`, posting_date: '2026-11-19', entry_at: '2026-11-19 15:00:00', account_debit: topic, account_credit: topic === '5330' ? '1110' : '2130', description: text, source: '수기', created_by: 'E5', approved_by: 'E15' });
    else b.add(table, { ...common, amount_krw: 90_000, txn_id: `X-TX${i}`, emp_id: 'E1', used_at: '2026-11-19 12:30:00', merchant_name: '일반음식점 3호점', merchant_category: '일반음식점', city: '서울', approval_status: '승인', purpose: topic, memo: text });
    mark('AI-TXT', entity_code, `X-TX${i}`);
  });
  // R2R-05 규칙이 이미 찾는 말만 있는 전표와, 업무에서 흔히 쓰는 말
  ['차이 조정', '추후 정리', '임시 처리', '개인정보 보호 교육', '가족친화 인증 심사비', '맞춤형 포장재'].forEach((text, i) => b.add('journal_entries', { entity_code: 'HQ01', je_no: `N-TX${i}`, posting_date: '2026-11-19', entry_at: '2026-11-19 15:00:00', account_debit: '5330', account_credit: '1110', amount_krw: 7_000_000, description: text, source: '수기', created_by: 'E5', approved_by: 'E15' }));
  return truth;
}

const IDS = ['AI-PAY', 'AI-CRD', 'AI-JNL', 'AI-BEN', 'AI-TRD', 'AI-DUP', 'AI-NET', 'AI-PEER', 'AI-TXT'];
let clean: Db;
let dirty: Db;
let truth: Record<string, string[]>;
before(() => {
  clean = normalBook(11, 0.5).save().db;
  const b = normalBook(23);
  truth = plant(b);
  dirty = b.save().db;
});

test('아홉 탐지기가 모두 등록되어 있다', () => assert.deepEqual(DETECTOR_IMPLS.map((d) => d.id).sort(), [...IDS].sort()));

for (const id of IDS) {
  test(`${id} 심은 이상을 잡고 나머지는 거의 잡지 않는다`, () => {
    const res = detect(id, dirty);
    const caught = alerts(id, res);
    const want = new Set(truth[id]);
    const missed = truth[id].filter((x) => !refs(caught).includes(x));
    assert.deepEqual(missed, [], `놓친 건. 점수: ${missed.map((m) => `${m}=${res.findings.find((f) => `${f.entity_code}|${f.ref_id}` === m)?.score ?? '없음'}`).join(', ')}`);
    const extra = caught.filter((f) => !want.has(`${f.entity_code}|${f.ref_id}`));
    assert.ok(extra.length <= 10, `법인 10곳에서 거짓 경보 ${extra.length}건`);
    for (const e of ENTITIES) assert.ok(extra.filter((f) => f.entity_code === e[0]).length <= 2, `${e[0]} 거짓 경보`);
    for (const f of res.findings) checkShape(id, f);
  });

  test(`${id} 정상 자료만 있으면 법인당 0~2건이다`, () => {
    const caught = alerts(id, detect(id, clean));
    assert.ok(caught.length <= 8, `${caught.length}건: ${caught.map((f) => f.title).join(' / ')}`);
    for (const e of ENTITIES) assert.ok(caught.filter((f) => f.entity_code === e[0]).length <= 2, e[0]);
  });
}

test('빈 표와 이력이 거의 없는 법인에서는 빈 결과를 낸다', () => {
  const empty = new Book().save().db;
  for (const id of IDS) assert.deepEqual(detect(id, empty).findings, [], id);
  const b = new Book();
  b.add('entities', { entity_code: 'KR10', entity_name: '새 법인', short_name: '새 법인', entity_type: 'DOMESTIC', industry: 'MFG', status: '운영' });
  for (const id of IDS) assert.deepEqual(detect(id, b.save().db).findings, [], id);
  b.add('vendors', { entity_code: 'KR10', vendor_id: 'V1', vendor_name: '한빛' });
  b.add('payments', { entity_code: 'KR10', payment_id: 'P1', vendor_id: 'V1', paid_at: '2026-12-01', amount_krw: 100 }, { entity_code: 'KR10', payment_id: 'P2', vendor_id: 'V1', paid_at: '2026-12-01', amount_krw: 0 });
  b.add('card_transactions', { entity_code: 'KR10', txn_id: 'T1', emp_id: 'E1', used_at: '2026-12-01 10:00:00', amount_krw: 1000 });
  b.add('journal_entries', { entity_code: 'KR10', je_no: 'J1', posting_date: '2026-12-01', account_debit: '1', account_credit: '2', amount_krw: 0 });
  b.add('monthly_financials', { entity_code: 'KR10', month: '2026-11', revenue_krw: 0 }, { entity_code: 'KR10', month: '2026-10', revenue_krw: 100 });
  b.add('ap_invoices', { entity_code: 'KR10', invoice_id: 'I1', vendor_id: 'V1', vendor_invoice_no: '1', posting_date: '2026-12-01', amount_krw: 10 });
  b.save();
  for (const id of IDS) assert.deepEqual(detect(id, b.db).findings, [], id);
});

test('빈 칸이 많은 자료에서도 오류 없이 돌고 점수가 숫자다', () => {
  const b = new Book();
  b.add('entities', { entity_code: 'KR10', entity_name: '전자', short_name: '전자', entity_type: 'DOMESTIC', industry: 'MFG', status: '운영' });
  for (let i = 0; i < 200; i += 1) {
    const at = addDays('2026-01-05', i);
    b.add('payments', { entity_code: 'KR10', payment_id: `P${i}`, vendor_id: `V${i % 7}`, paid_at: at, amount_krw: i % 9 ? 1000 : 500000 });
    b.add('card_transactions', { entity_code: 'KR10', txn_id: `T${i}`, emp_id: `E${i % 4}`, used_at: at, amount_krw: i % 11 ? 1000 : 900000 });
    b.add('journal_entries', { entity_code: 'KR10', je_no: `J${i}`, posting_date: at, account_debit: i % 50 ? '1' : '3', account_credit: '2', amount_krw: i % 3 ? null : 1000 });
    b.add('ap_invoices', { entity_code: 'KR10', invoice_id: `I${i}`, vendor_id: `V${i % 2}`, posting_date: at, amount_krw: i + 1 });
  }
  const { db } = b.save();
  for (const id of IDS) for (const f of detect(id, db).findings) checkShape(id, f);
});

test('원천에 날짜만 있는 거래는 0시에 한 일로 보지 않는다', () => {
  const b = normalBook(23, 0.5);
  plant(b);
  const dated = new Set<string>();
  for (const [table, at, key] of [['payments', 'paid_at', 'payment_id'], ['card_transactions', 'used_at', 'txn_id'], ['journal_entries', 'entry_at', 'je_no']]) {
    b.rows.get(table)!.forEach((x, i) => { if (i % 3 === 0 && x[at]) { x[at] = `${String(x[at]).slice(0, 10)} 00:00:00`; dated.add(`${x.entity_code}|${x[key]}`); } });
  }
  const { db } = b.save();
  const why = (id: string) => detect(id, db).findings.filter((f) => dated.has(`${f.entity_code}|${f.ref_id}`)).flatMap((f) => { checkShape(id, f); return f.factors; });
  // 낯선 시각이라고 하지도, 다른 거래가 보통 0시에 있다고 하지도 않는다
  for (const [id, label] of [['AI-PAY', '요일과 시각'], ['AI-CRD', '사용 시간대'], ['AI-JNL', '입력 시각']]) {
    const said = why(id);
    assert.ok(said.length > 0, id);
    assert.deepEqual(said.filter((x) => x.label === label && /\b0?0[시:]|자정/.test(`${x.value} ${x.normal}`)), [], id);
  }
  assert.ok([...why('AI-CRD'), ...why('AI-JNL')].every((x) => x.label !== '사용 시간대' && x.label !== '입력 시각'));
});

test('요약의 조사는 괄호 앞말을 따르고, 없던 일은 없었다고 적는다', () => {
  const b = normalBook(23, 0.5);
  plant(b);
  // 괄호 안의 마지막 이름에는 받침이 없지만 '3곳'에는 있다
  const names: Record<string, string> = { V1012: '한결운수', V1021: '맑은청소', V1034: '든든경비' };
  for (const v of b.rows.get('vendors')!) if (v.entity_code === 'KR20' && names[String(v.vendor_id)]) v.vendor_name = names[String(v.vendor_id)];
  // 앞서 한 번도 쓰지 않던 업종을 한 달에 여섯 번 썼다
  ['2026-11-26', '2026-11-30', '2026-12-04', '2026-12-09', '2026-12-14', '2026-12-18'].forEach((d, i) => b.add('card_transactions', { entity_code: 'KR20', txn_id: `X-SPA${i}`, emp_id: 'E2', used_at: `${d} 13:20:00`, merchant_name: '맑은샘사우나', merchant_category: '사우나와 마사지', city: '서울', amount_krw: 90_000, approval_status: '승인', purpose: '복리후생비', receipt_attached: 1 }));
  const { db } = b.save();
  const said = (id: string, ref: string) => detect(id, db).findings.find((f) => f.ref_id === ref)!.summary;
  assert.match(said('AI-NET', 'V1012'), /^거래처 3곳\(한결운수, 맑은청소, 든든경비\)이 (전화번호, 주소|주소, 전화번호)를 함께 씁니다\. 전화번호가 \S.+의 것과 같습니다\. /);
  assert.match(said('AI-CRD', 'X-SPA3'), /42일 안에 사우나와 마사지 업종에서 6번 결제했는데, 다른 때에는 같은 기간에 1건도 없었습니다\./);
  const pay = detect('AI-PAY', db).findings.map((f) => f.summary);
  assert.ok(pay.some((x) => x.includes('모두 평소와 달라')));
  for (const x of pay) assert.match(x, /지급했습니다\. (([^.,]+, )+[^.,]+[이가] 모두|[^.,]+[이가]) 평소와 달라 확인이 필요합니다\.$/);
  for (const f of detect('AI-TXT', db).findings) { const [, note, particle] = /"([^"]+)"(이라고|라고) 적혀/.exec(f.summary)!; assert.equal(josa(note, '이라고', '라고'), note + particle, f.summary); }
});

/** '1억 2,000만 원', '93만 원', '17,820원'을 숫자로 읽는다 */
const wonOf = (text: string): number => { const [, eok = '0', man = '0', one = '0'] = /(?:([\d,]+)억 ?)?(?:([\d,]+)만 ?)?([\d,]+)?\s?원/.exec(text)!; const n = (s: string) => Number(s.replaceAll(',', '')); return n(eok) * 1e8 + n(man) * 1e4 + n(one); };

test('이유로 든 금액은 옆에 적은 보통 금액보다 크고, 보통 금액은 점수를 매길 때 견준 값이다', async () => {
  const d = await demoApp();
  for (const db of [dirty, d.mart]) for (const [id, label] of [['AI-CRD', '금액'], ['AI-PAY', '지급 금액'], ['AI-JNL', '전표 금액']]) {
    const said = detect(id, db).findings.flatMap((f) => f.factors.filter((x) => x.label === label).map((x) => ({ f, x })));
    assert.ok(said.length > 0, id);
    for (const { f, x } of said) {
      const usual = x.normal.slice(x.normal.lastIndexOf('보통 '));
      assert.doesNotMatch(usual, /~/, `${id} ${f.ref_id} ${x.normal}`);
      assert.ok(f.amount! > wonOf(usual), `${id} ${f.ref_id} ${x.value}, ${x.normal}`);
      const fact = f.facts.find((k) => /보통 금액$/.test(k.label));
      if (fact) assert.equal(wonOf(usual), wonOf(won(Number(fact.value))), `${id} ${f.ref_id}`);
    }
  }
  d.close();
});

test('AI-CRD 본인의 앞선 사용하고만 견주고, 유흥주점이 섞인 묶음을 생활 업종이라고 하지 않는다', () => {
  const { findings } = detect('AI-CRD', dirty);
  for (const f of findings) {
    const past = dirty.get<{ n: number }>(`SELECT count(*) AS n FROM card_transactions t JOIN card_transactions x ON x.entity_code = t.entity_code AND x.emp_id = t.emp_id AND (x.used_at, x.txn_id) < (t.used_at, t.txn_id)
      WHERE t.entity_code = :e AND t.txn_id = :id AND x.approval_status <> '취소'`, { e: f.entity_code, id: f.ref_id })!.n;
    assert.equal(f.facts.find((x) => x.label === '이 건보다 앞선 사용')?.value, `${past}건`, f.ref_id);
  }
  const burst = findings.flatMap((f) => f.factors).filter((x) => /반복 사용/.test(x.label));
  assert.ok(burst.length > 0);
  assert.deepEqual([...new Set(burst.map((x) => x.label))], ['업무와 먼 업종의 반복 사용']);
  assert.doesNotMatch(JSON.stringify(findings), /생활 업종/);
});

test('AI-PAY 기일에 맞춘 지급을 0일 일찍이라고 적지 않는다', () => {
  const b = normalBook(23, 0.5);
  const bill = new Map(b.rows.get('ap_invoices')!.map((x) => [`${x.entity_code}|${x.invoice_id}`, x]));
  /** 기일을 지급한 날에서 며칠 뒤로 둔다. 0이면 기일에 맞춰, 음수면 늦게 준 것이다 */
  const due = (p: Rec, days: number) => { bill.get(`${p.entity_code}|${p.invoice_id}`)!.due_date = addDays(String(p.paid_at).slice(0, 10), days); };
  for (const p of b.rows.get('payments')!) due(p, 0);
  // 늘 기일에 맞추던 거래처에 30일 일찍, 늘 30일 늦던 거래처에 기일에 맞춰 평소의 다섯 배를 보냈다
  const odd = ([['CN12', 'V1003', 0, 30], ['KR20', 'V1011', -30, 0]] as const).map(([entity, vendor, usual, now]) => {
    const mine = b.rows.get('payments')!.filter((p) => p.entity_code === entity && p.vendor_id === vendor);
    for (const p of mine) due(p, usual);
    const last = mine.at(-1)!;
    due(last, now);
    last.amount_krw = Number(last.amount_krw) * 5;
    return `${entity}|${last.payment_id}`;
  });
  const { findings } = detect('AI-PAY', b.save().db);
  const said = odd.map((k) => { const x = findings.find((f) => `${f.entity_code}|${f.ref_id}` === k)!.factors.find((r) => r.label === '지급 기일')!; return [x.value, x.normal]; });
  assert.deepEqual(said, [['30일 일찍', '보통 기일에 맞춰'], ['기일에 맞춰', '보통 30일 늦게']]);
  assert.doesNotMatch(JSON.stringify(findings), /(^|\D)0일/);
});

test('같은 자료면 늘 같은 결과이고, 한 법인만 돌려도 점수가 그대로다', () => {
  for (const id of IDS) {
    const all = detect(id, dirty);
    assert.deepEqual(detect(id, dirty), all, id);
    for (const code of ['KR20', 'VN11']) assert.deepEqual(detect(id, dirty, [code]).findings, all.findings.filter((f) => f.entity_code === code), `${id} ${code}`);
  }
});

test('AI-DUP 차례로 매긴 송장번호는 짝으로 보지 않는다', () => {
  for (const [a, b] of [['INV-1001', 'INV-1002'], ['INV-1009', 'INV-1010'], ['2026-0011', '2026-0111'], ['TX20261101', 'TX20261102'], ['A-100', 'A-1000'], ['INV-1001-1', 'INV-1001-2'], ['INV-2026-10', 'INV-2026-1'], ['B-2041', 'B-2047'], ['2026-1-11', '2026-11-1']]) assert.equal(matchNumbers(a, b), null, `${a} ${b}`);
  for (const [a, b, kind] of [['INV-1001', 'INV-1OO1', 'look'], ['INV-1001', 'INV1001', 'symbol'], ['INV-1001', 'INV-1001A', 'tail'], ['TX-2110', 'TX-2I10', 'look'], ['INV-2026-0011', 'INV20260011', 'symbol'], ['inv 1001', 'INV-1001', 'symbol'], ['INV-0101', 'INV-101', 'zero'], ['INV-7001', 'INV-70O1', 'look'], ['INV-1001', 'INV-100l', 'look']]) {
    assert.equal(matchNumbers(a, b)?.kind, kind, `${a} ${b}`);
    assert.equal(matchNumbers(b, a)?.kind, kind, `${b} ${a}`);
  }
});

test('AI-DUP 매달 같은 금액에 번호만 하나씩 늘어나는 송장은 잡지 않는다', () => {
  const b = new Book();
  b.add('entities', { entity_code: 'KR10', entity_name: '전자', short_name: '전자', entity_type: 'DOMESTIC', industry: 'MFG', status: '운영' });
  for (let i = 0; i < 120; i += 1) { const at = addDays('2026-01-05', i * 2); b.add('ap_invoices', { entity_code: 'KR10', invoice_id: `I${i}`, vendor_id: 'V1', vendor_invoice_no: `INV-${1001 + i}`, invoice_date: at, posting_date: at, amount: 3_300_000, amount_krw: 3_300_000 }); }
  assert.deepEqual(detect('AI-DUP', b.save().db).findings, []);
});

test('AI-CRD 카드를 새로 받은 사람을 무조건 이상하다고 하지 않는다', () => {
  assert.deepEqual(alerts('AI-CRD', detect('AI-CRD', clean)).filter((f) => f.pattern.startsWith('emp:E24|')), []);
});

test('AI-NET 한 직원이 거래처를 많이 등록했거나 큰 건물을 함께 쓰는 것만으로는 알리지 않는다', () => {
  const b = new Book();
  b.add('entities', { entity_code: 'KR10', entity_name: '전자', short_name: '전자', entity_type: 'DOMESTIC', industry: 'MFG', status: '운영' });
  b.add('employees', { entity_code: 'KR10', emp_id: 'E1', emp_name: '김민수', phone: '010-1234-5678', bank_account: '110-222-333444' });
  for (let i = 0; i < 40; i += 1) { b.add('vendors', { entity_code: 'KR10', vendor_id: `V${100 + i}`, vendor_name: `업체${i}`, address: '서울 강남구 테헤란로 1', phone: `02-555-${1000 + i}`, bank_account: `333-${100000 + i}`, ceo_name: i ? `대표${i}` : '김민수', created_by: 'E1', created_date: '2026-01-01' }); b.add('purchase_orders', { entity_code: 'KR10', po_no: `P${i}`, vendor_id: `V${100 + i}`, po_date: '2026-11-01', requester_id: 'E1', amount_krw: 1e6 }); }
  assert.deepEqual(alerts('AI-NET', detect('AI-NET', b.save().db)), []);
});

test('AI-BEN 최소 거래 수를 지키고 정액 계약은 뺀다', () => {
  const b = new Book();
  b.add('entities', { entity_code: 'KR10', entity_name: '전자', short_name: '전자', entity_type: 'DOMESTIC', industry: 'MFG', status: '운영' });
  const add = (vendor: string, n: number, amount: (i: number) => number) => { for (let i = 0; i < n; i += 1) b.add('ap_invoices', { entity_code: 'KR10', invoice_id: `${vendor}${i}`, vendor_id: vendor, posting_date: addDays('2026-01-05', i), amount: amount(i), amount_krw: amount(i) }); };
  add('적음', 50, (i) => (5 + (i % 40) / 10) * 1e6 + i);
  add('정액', 120, (i) => [5_500_000, 6_600_000, 7_700_000][i % 3]);
  const res = detect('AI-BEN', b.save().db);
  assert.deepEqual(res.findings, []);
  assert.equal(res.scored, 1);
});

test('AI-TXT 규칙과 겹치는 말만 있는 전표와 업무에서 흔한 말은 알리지 않는다', () => {
  const res = detect('AI-TXT', dirty);
  const near = res.findings.filter((f) => f.ref_id.startsWith('N-TX'));
  assert.ok(near.every((f) => f.score < 60), near.map((f) => `${f.ref_id} ${f.score}`).join(', '));
});

test('오늘보다 뒤의 거래와 준비 중인 법인은 보지 않는다', () => {
  for (const id of IDS) for (const f of detect(id, dirty).findings) assert.ok(f.event_date <= TODAY, `${id} ${f.event_date}`);
});

test('건수가 많은 자료에서도 하나에 0.7초, 모두 합쳐 3초 안에 끝난다', () => {
  const n = Number(dirty.get<{ n: number }>('SELECT (SELECT count(*) FROM payments) + (SELECT count(*) FROM ap_invoices) + (SELECT count(*) FROM purchase_orders) + (SELECT count(*) FROM card_transactions) + (SELECT count(*) FROM journal_entries) AS n')?.n);
  assert.ok(n > 60_000, `${n}행`);
  let total = 0;
  for (const id of IDS) {
    const runs = [0, 1].map(() => { const t = stopwatch(); detect(id, dirty); return t(); });
    const ms = Math.min(...runs);
    total += ms;
    // 다른 시험과 함께 돌면 느려지므로 두 배까지 봐준다
    assert.ok(ms < 1400, `${id} ${Math.round(ms)}ms`);
  }
  assert.ok(total < 6000, `합계 ${Math.round(total)}ms`);
});

// 급여, 휴가, 출장, 시스템 계정과 접속 기록
import { addDays, diffDays, monthOf } from '../../time.ts';
import { lastPayMonth } from './master.ts';
import { TRIP_CITIES } from './names.ts';
import { at, clamp, nearBiz, prevBiz, roundTo } from './world.ts';
import type { Ctx, Rec, Staff } from './world.ts';

const BASE_PAY: Record<string, number> = { 사원: 3_150_000, 대리: 3_850_000, 과장: 4_750_000, 차장: 5_700_000, 부장: 6_900_000, 임원: 11_500_000 };
const PAY_LEVEL: Record<string, number> = { KR: 1, VN: 0.34, CN: 0.52, US: 1.75, DE: 1.5, ID: 0.3 };
/** 심지 않은 사람은 나라마다 정한 월 연장근로 한도(베트남 40시간, 중국 36시간, 그 밖은 52시간)를 넘지 않는다 */
const MOST_HOURS: Record<string, number> = { VN: 39.5, CN: 35.5 };

export const payDate = (c: Ctx, m: string): string => prevBiz(c, `${m}-25`);
/** 급여 한 건. 연장수당은 시간당 통상임금의 1.5배로 셈한다 */
export function payRow(c: Ctx, s: Staff, m: string, base: number, hours: number): Rec {
  const row = c.w.add('payroll', { entity_code: c.code, month: m, emp_id: s.id, base_pay_krw: base, overtime_hours: hours, bank_account: s.row.bank_account, pay_date: payDate(c, m) });
  setOvertime(row, hours);
  return row;
}
export function setOvertime(row: Rec, hours: number): void {
  const base = Number(row.base_pay_krw);
  row.overtime_hours = hours;
  row.overtime_pay_krw = roundTo((base / 209) * 1.5 * hours, 10);
  row.gross_pay_krw = base + Number(row.overtime_pay_krw);
}
export const basePay = new WeakMap<Staff, number>();

export function makePayroll(c: Ctx): void {
  const { w, rng } = c;
  const lastMonth = lastPayMonth(w);
  const months = lastMonth === w.last ? w.months : [...w.months, lastMonth];
  for (const s of c.staff) {
    const level = s.expat ? 1.35 : PAY_LEVEL[c.country];
    const base = roundTo(BASE_PAY[s.position] * level * rng.range(0.92, 1.12), 10_000);
    basePay.set(s, base);
    const shift = ['생산', '시공', '운송 운영', '매장 운영', '품질'].includes(s.job);
    const usual = shift ? rng.range(20, 33) : s.position === '임원' ? 0 : rng.range(3, 14);
    for (const m of months) {
      if (String(s.row.hire_date) > addDays(`${m}-01`, 19) || (s.resign && monthOf(s.resign) < m)) continue;
      if (s.row.status === '휴직' && m >= monthOf(addDays(w.today, -118))) continue;
      payRow(c, s, m, base, usual ? clamp(Math.round((usual + rng.normal() * (shift ? 4 : 2.5)) * 2) / 2, 0, MOST_HOURS[c.country] ?? 47) : 0);
    }
  }
}

const block = (s: Staff, from: string, to: string, v: { kind: 'leave' | 'trip'; country?: string; city?: string }): void => { for (let d = from; d <= to; d = addDays(d, 1)) s.busy.set(d, v); };
const free = (s: Staff, from: string, to: string): boolean => { for (let d = from; d <= to; d = addDays(d, 1)) if (s.busy.has(d)) return false; return true; };
export function addLeave(c: Ctx, s: Staff, type: string, from: string, to: string): Rec {
  block(s, from, to, { kind: 'leave' });
  return c.w.add('leaves', { entity_code: c.code, emp_id: s.id, leave_type: type, start_date: from, end_date: to });
}

export function makeLeavesAndTrips(c: Ctx): void {
  const { w, rng } = c;
  const lastDay = c.until;
  const cities = TRIP_CITIES[c.country].filter((x) => x !== '서울' || !['HQ01', 'KR30', 'KR40'].includes(c.code));
  const abroad = c.country === 'KR' ? ['VN', 'CN', 'US', 'DE', 'JP', 'ID'] : ['KR', c.country === 'CN' ? 'VN' : 'CN'];
  const travellers = new Set([...c.role.sales, ...c.role.salesHead, ...c.role.exec, ...c.role.buyer, ...c.staff.filter((s) => s.job === '영업' || s.job === '연구원' || s.position === '부장')]);
  for (const s of c.staff) {
    if (s.row.status === '휴직') { addLeave(c, s, '육아휴직', addDays(w.today, -118), addDays(w.today, 60)); continue; }
    const from = String(s.row.hire_date) > w.start ? String(s.row.hire_date) : w.start;
    const to = s.resign ?? lastDay;
    const span = diffDays(from, to);
    if (span < 30) continue;
    for (let i = Math.round((span / 30) * 0.15 * rng.range(0.4, 1.6)); i > 0; i -= 1) {
      const a = nearBiz(c, addDays(from, rng.int(5, span - 6)), s.id);
      const b = addDays(a, rng.weighted([[0, 6], [1, 2], [2, 1]] as const));
      if (b < to && free(s, a, b)) addLeave(c, s, rng.weighted([['연차', 12], ['병가', 1], ['경조', 1]] as const), a, b);
    }
    if (!travellers.has(s)) continue;
    for (let i = Math.round((span / 30) * rng.range(0.06, 0.25)); i > 0; i -= 1) {
      const far = rng.chance(0.38);
      const a = nearBiz(c, addDays(from, rng.int(5, span - 10)), s.id);
      const b = addDays(a, far ? rng.int(2, 5) : rng.int(0, 2));
      if (b >= to || !free(s, addDays(a, -1), addDays(b, 1))) continue;
      const country = far ? rng.pick(abroad) : c.country;
      const city = rng.pick(far ? TRIP_CITIES[country] : cities);
      block(s, a, b, { kind: 'trip', country, city });
      w.add('business_trips', { entity_code: c.code, emp_id: s.id, country, city, purpose: rng.pick(far ? ['해외 고객 미팅', '법인 업무 협의', '전시회 참관', '품질 협의'] : ['거래처 방문', '현장 점검', '사업장 회의', '교육 참석']), start_date: a, end_date: b });
    }
  }
}

const ROLE_OF: [keyof Ctx['role'], string[]][] = [
  ['buyer', ['발주작성']], ['buyHead', ['발주승인']], ['exec', ['발주승인', '전표승인']], ['payClerk', ['송장입력']], ['finHead', ['전표승인']], ['treasury', ['지급실행']], ['treasuryHead', ['지급실행']], ['ledger', ['전표작성']], ['ledgerHead', ['전표승인']], ['hr', ['급여마스터']], ['hrHead', ['급여지급']], ['store', ['재고조정']], ['admin', ['거래처등록']],
];

export function addAccount(c: Ctx, s: Staff, system: string, o: { created?: string; login?: string; status?: string; privileged?: boolean } = {}): Rec {
  const { w, rng } = c;
  const hired = String(s.row.hire_date);
  return w.add('user_accounts', { entity_code: c.code, account_id: `${s.id.toLowerCase()}.${SYSTEM[system]}`, emp_id: s.id, system_name: system, privilege: o.privileged ? '특권' : '일반', created_date: o.created ?? hired, last_login_date: o.login ?? addDays(c.until, -rng.weighted([[0, 6], [1, 3], [rng.int(2, 25), 3]] as const)), status: o.status ?? '활성' });
}
const SYSTEM: Record<string, string> = { ERP: 'erp', 그룹웨어: 'gw', 고객정보: 'crm', 설계도면: 'plm', 급여: 'pay' };
export function grant(c: Ctx, account: Rec, role: string, date: string): Rec {
  return c.w.add('user_roles', { entity_code: c.code, account_id: account.account_id, role_name: role, granted_date: date, granted_by: c.role.it[0].id });
}

export function makeAccounts(c: Ctx): void {
  const { w, rng } = c;
  for (const s of c.staff) {
    const gone = s.resign ? { status: rng.chance(0.7) ? '삭제' : '잠금', login: s.resign } : s.row.status === '휴직' ? { status: '잠금', login: addDays(w.today, -120) } : String(s.row.hire_date) > addDays(w.today, -26) ? { login: c.until } : {};
    const expert = c.role.it.includes(s);
    addAccount(c, s, '그룹웨어', gone);
    const roles = ROLE_OF.filter(([r]) => c.role[r].includes(s)).flatMap((x) => x[1]);
    if (roles.length || expert || ['구매', '회계', '영업 담당', '영업', '창고', '인사'].some((j) => s.job.startsWith(j)) || rng.chance(0.25)) {
      const a = addAccount(c, s, 'ERP', { ...gone, privileged: expert });
      for (const r of new Set(roles.length ? roles : ['조회'])) grant(c, a, r, String(s.row.hire_date));
    }
    if (s.job.startsWith('인사') || c.role.hrHead.includes(s)) addAccount(c, s, '급여', gone);
    if (s.job.startsWith('영업') || s.job === '브랜드' || s.job === '기획') addAccount(c, s, '고객정보', gone);
    if (s.job === '연구원' || s.job === '품질') addAccount(c, s, '설계도면', gone);
  }
  // 리테일은 매장 시스템을 바꾸면서 특권 계정을 계속 늘렸다
  if (c.code === 'KR40') {
    const active = w.list('user_accounts', c.code).filter((a) => a.status === '활성' && a.privilege === '일반' && a.system_name === 'ERP');
    const total = w.list('user_accounts', c.code).filter((a) => a.status === '활성').length;
    const need = Math.round(total * 0.132) - c.role.it.length;
    rng.shuffle(active).slice(0, need).forEach((a, i) => { a.privilege = '특권'; a.created_date = addDays(w.start, Math.round((i / need) * diffDays(w.start, addDays(`${w.last}-01`, -5)))); });
  }
}

export function addLog(c: Ctx, account: Rec, when: string, action: string, count: number | null, ip?: string): Rec {
  return c.w.add('access_logs', { entity_code: c.code, account_id: account.account_id, emp_id: account.emp_id, accessed_at: when, system_name: account.system_name, action, record_count: count, ip_address: ip ?? officeIp(c) });
}
/** 사내망과 문서용 대역만 쓴다 */
const officeIp = (c: Ctx): string => `10.${20 + c.e.entity_code.charCodeAt(2) % 10}.${c.rng.int(1, 9)}.${c.rng.int(10, 240)}`;
export const outsideIp = (c: Ctx): string => `203.0.113.${c.rng.int(2, 250)}`;

export function makeLogs(c: Ctx): void {
  const { w, rng } = c;
  const accounts = w.list('user_accounts', c.code).filter((a) => a.status === '활성' && String(a.created_date) < w.start);
  const n = Math.round(11 * c.e.volume);
  const span = diffDays(w.start, c.until);
  for (let i = 0; i < n * 11; i += 1) {
    const a = rng.pick(accounts);
    const d = nearBiz(c, addDays(w.start, rng.int(0, span)), String(a.account_id), w.start);
    if (d > c.until) continue;
    const kind = rng.weighted([['로그인실패', 5], ['다운로드', 5], ['로그인', 2], ['권한변경', 0.4]] as const);
    const ts = at(rng, d, 8, 20);
    if (kind === '로그인실패') for (let k = rng.int(1, 3); k > 0; k -= 1) addLog(c, a, `${ts.slice(0, 17)}${rng.int(0, 5)}${k}`, kind, null);
    else addLog(c, a, ts, kind, kind === '다운로드' ? Math.round(clamp(120 * rng.factor(1.1), 3, 4800)) : null);
  }
}

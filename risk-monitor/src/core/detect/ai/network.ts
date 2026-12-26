// AI-NET 임직원과 거래처 연결망. 전화, 주소, 계좌, 예금주, 대표자를 꼭짓점으로 삼아 겉으로는 남남인 상대가 이어진 묶음을 찾는다.
import type { AiContext, AiFinding, AiResult, DetectorImpl } from './types.ts';
import type { Fact } from '../../types.ts';
import { int, josa, maskAccount, won } from '../../format.ts';
import { normalizeName } from '../../db/functions.ts';
import { codesOf, groupBy, mainReasons, toFactors } from './util.ts';
import type { Reason } from './util.ts';

interface Vendor { entity_code: string; id: string; name: string; category: string | null; phone: string | null; account: string | null; holder: string | null; ceo: string | null; address: string | null; created_date: string | null; created_by: string | null; last_at: string | null; total: number | null; people: string | null }
interface Employee { entity_code: string; id: string; name: string; dept: string | null; position: string | null; phone: string | null; account: string | null }

type Kind = 'phone' | 'account' | 'holder' | 'address' | 'ceo';
const LABEL: Record<Kind, string> = { phone: '전화번호', account: '계좌번호', holder: '예금주', address: '주소', ceo: '대표자' };
/** 두 상대가 이 값을 함께 쓸 때 우연이 아닐 믿음. 이름은 동명이인이 흔해 낮다 */
const TRUST: Record<Kind, number> = { account: 0.8, phone: 0.72, holder: 0.6, address: 0.4, ceo: 0.35 };

export const detectors: DetectorImpl[] = [{ id: 'AI-NET', run }];

function run(ctx: AiContext): AiResult {
  const codes = codesOf(ctx);
  const vendors = ctx.db.all<Vendor>(`
    WITH po AS (
      SELECT entity_code, vendor_id, max(po_date) AS last_at, sum(amount_krw) AS total, group_concat(DISTINCT requester_id) || ',' || coalesce(group_concat(DISTINCT approver_id), '') AS people
      FROM purchase_orders WHERE entity_code IN (SELECT value FROM json_each(:codes)) AND po_date <= :today AND coalesce(status, '') <> '취소' GROUP BY 1, 2)
    SELECT v.entity_code, v.vendor_id AS id, v.vendor_name AS name, v.category, digits(v.phone) AS phone, digits(v.bank_account) AS account, v.account_holder AS holder, v.ceo_name AS ceo, v.address, v.created_date, v.created_by, po.last_at, po.total, po.people
    FROM vendors v LEFT JOIN po ON po.entity_code = v.entity_code AND po.vendor_id = v.vendor_id
    WHERE v.entity_code IN (SELECT value FROM json_each(:codes)) AND v.vendor_name IS NOT NULL
    ORDER BY v.entity_code, v.vendor_id`, { codes, today: ctx.today });
  const employees = groupBy(ctx.db.all<Employee>(`
    SELECT e.entity_code, e.emp_id AS id, e.emp_name AS name, d.dept_name AS dept, e.position, digits(e.phone) AS phone, digits(e.bank_account) AS account
    FROM employees e LEFT JOIN departments d ON d.entity_code = e.entity_code AND d.dept_code = e.dept_code
    WHERE e.entity_code IN (SELECT value FROM json_each(:codes)) AND e.emp_name IS NOT NULL ORDER BY e.entity_code, e.emp_id`, { codes }), (e) => e.entity_code);
  const findings: AiFinding[] = [];
  for (const [code, list] of groupBy(vendors, (v) => v.entity_code)) findings.push(...scoreEntity(list, employees.get(code) ?? []));
  return { findings, scored: vendors.length };
}

/** 같은 값을 함께 쓰는 거래처와 임직원의 묶음 */
interface Tie { kind: Kind; value: string; vendors: number[]; staff: Employee[]; strength: number }

/** 국가번호와 0을 떼고 견준다. 자릿수가 모자라거나 같은 숫자만 이어진 값은 견주지 않는다 */
const tail = (v: string | null, min: number): string | null => { const s = (v ?? '').replace(/^(82|84|86|62|49|1)?0*/, ''); return s.length >= min && !/^(\d)\1*$/.test(s) ? s : null; };
const person = (v: string | null): string | null => { const s = (v ?? '').replace(/\s/g, '').toLowerCase(); return s.length >= 2 ? s : null; };

function scoreEntity(vendors: Vendor[], staff: Employee[]): AiFinding[] {
  const nodes = new Map<string, Tie>();
  const node = (kind: Kind, value: string | null): Tie | null => {
    if (!value) return null;
    const k = `${kind}|${value}`;
    let t = nodes.get(k);
    if (!t) { t = { kind, value, vendors: [], staff: [], strength: 0 }; nodes.set(k, t); }
    return t;
  };
  vendors.forEach((v, i) => {
    node('phone', tail(v.phone, 7))?.vendors.push(i);
    node('account', tail(v.account, 7))?.vendors.push(i);
    node('address', v.address ? v.address.replace(/\s+/g, ' ').trim() : null)?.vendors.push(i);
    node('ceo', person(v.ceo))?.vendors.push(i);
    // 예금주가 상호나 대표자와 같으면 당연한 값이므로 연결로 보지 않는다
    const holder = person(v.holder);
    if (holder && holder !== person(v.ceo) && normalizeName(v.holder) !== normalizeName(v.name)) node('holder', holder)?.vendors.push(i);
  });
  for (const e of staff) {
    nodes.get(`phone|${tail(e.phone, 7)}`)?.staff.push(e);
    nodes.get(`account|${tail(e.account, 7)}`)?.staff.push(e);
    nodes.get(`holder|${person(e.name)}`)?.staff.push(e);
    nodes.get(`ceo|${person(e.name)}`)?.staff.push(e);
  }
  const ties: Tie[] = [];
  for (const t of nodes.values()) {
    const members = t.vendors.length + (t.staff.length ? 1 : 0);
    if (members < 2) continue;
    // 여러 곳이 함께 쓰는 값(큰 건물 주소, 대표 번호)일수록 뜻이 작다
    const crowd = t.kind === 'phone' || t.kind === 'account' ? 6 : 3;
    t.strength = TRUST[t.kind] * Math.min(1, crowd / members) ** 1.5;
    // 같은 이름의 직원이 여럿이면 누구인지 알 수 없다
    if ((t.kind === 'holder' || t.kind === 'ceo') && t.staff.length > 1) t.strength /= t.staff.length;
    if (t.strength >= 0.08) ties.push(t);
  }

  // 이어진 거래처끼리 한 묶음으로 만든다. 이름이나 주소 하나만으로는 묶지 않는다
  const parent = vendors.map((_, i) => i);
  const root = (i: number): number => { let r = i; while (parent[r] !== r) r = parent[r]; parent[i] = r; return r; };
  const pairStrength = new Map<string, { miss: number; a: number; b: number }>();
  for (const t of ties) if (t.vendors.length <= 12) for (let x = 0; x < t.vendors.length; x += 1) for (let y = x + 1; y < t.vendors.length; y += 1) {
    const [a, b] = [t.vendors[x], t.vendors[y]];
    const p = pairStrength.get(`${a}|${b}`) ?? { miss: 1, a, b };
    p.miss *= 1 - t.strength;
    pairStrength.set(`${a}|${b}`, p);
  }
  for (const { miss, a, b } of pairStrength.values()) if (1 - miss >= 0.55) { const [ra, rb] = [root(a), root(b)]; if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb); }

  const out: AiFinding[] = [];
  for (const keys of groupBy(vendors.map((_, i) => String(i)), (i) => String(root(+i))).values()) {
    const members = keys.map(Number);
    const inside = new Set(members);
    const mine = ties.filter((t) => t.vendors.some((i) => inside.has(i)) && (t.staff.length > 0 || t.vendors.filter((i) => inside.has(i)).length >= 2));
    if (!mine.length) continue;
    const f = finding(members.map((i) => vendors[i]), mine, (t) => t.vendors.filter((i) => inside.has(i)).length);
    if (f) out.push(f);
  }
  return out;
}

function finding(vendors: Vendor[], ties: Tie[], countInside: (t: Tie) => number): AiFinding | null {
  const staff = new Map<string, Employee>();
  for (const t of ties) for (const e of t.staff) staff.set(e.id, e);
  let miss = 1;
  const reasons: Reason[] = ties.map((t) => {
    // 임직원과 이어진 값은 거래처끼리 이어진 값보다 무겁다
    const s = Math.min(0.92, t.strength * (t.staff.length ? 1.12 : 1));
    miss *= 1 - s;
    const n = countInside(t);
    const people = t.staff.map((e) => e.name).join(', ');
    const shown = t.kind === 'phone' || t.kind === 'account' ? maskAccount(t.value) : t.value;
    return { key: t.kind, label: t.staff.length ? `임직원과 같은 ${LABEL[t.kind]}` : `함께 쓰는 ${LABEL[t.kind]}`, value: t.staff.length ? `${shown}, ${people} 님${n > 1 ? `과 거래처 ${n}곳` : ''}` : `${shown}, 거래처 ${n}곳`, normal: '거래처마다 다름', size: s };
  });
  // 이어진 사람이 등록이나 발주에도 관여했으면 우연일 가능성이 줄어든다
  const involved = [...staff.values()].map((e) => ({ e, made: vendors.filter((v) => v.created_by === e.id).length, bought: vendors.filter((v) => (v.people ?? '').split(',').includes(e.id)).length })).filter((x) => x.made + x.bought > 0);
  if (involved.length) {
    const x = involved[0];
    miss *= 0.65;
    reasons.push({ key: 'role', label: '이어진 사람의 업무', value: `${x.e.name} 님이 ${[x.made ? `거래처 ${x.made}곳을 등록` : '', x.bought ? `${x.bought}곳의 발주를 요청하거나 승인` : ''].filter(Boolean).join(', ')}`, normal: '이해관계가 없는 사람이 맡음', size: 0.35 });
  }
  const score = Math.min(99, 100 * (1 - miss));
  if (score < 40) return null;
  if (reasons.length === 1) reasons.push({ key: 'size', label: '이어진 거래처 수', value: `${vendors.length}곳`, normal: '이어진 곳 없음', size: 0.1 });

  const first = vendors[0];
  const total = vendors.reduce((s, v) => s + (v.total ?? 0), 0);
  const last = vendors.map((v) => v.last_at ?? v.created_date ?? '').reduce((a, b) => (b > a ? b : a));
  const kinds = [...new Set(ties.map((t) => t.kind))];
  const shared = kinds.map((k) => LABEL[k]).join(', ');
  const who = [...staff.values()].map((e) => [e.dept, e.name, e.position].filter(Boolean).join(' '));
  const names = vendors.map((v) => v.name);
  const facts: Fact[] = [
    { label: '이어진 거래처', value: names.slice(0, 5).join(', ') + (names.length > 5 ? ` 외 ${names.length - 5}곳` : ''), flag: vendors.length > 1 },
    { label: '이어진 임직원', value: who.length ? who.join(', ') : '없음', flag: who.length > 0 },
    ...ties.slice().sort((a, b) => b.strength - a.strength).slice(0, 3).map((t): Fact => ({ label: `같은 ${LABEL[t.kind]}`, value: t.kind === 'phone' || t.kind === 'account' ? maskAccount(t.value) : t.value, flag: true })),
    { label: '묶음의 누적 발주금액', value: total, format: 'krw' },
    { label: '가장 최근 발주일', value: last || null, format: 'date' },
    { label: '거래처 유형', value: [...new Set(vendors.map((v) => v.category).filter(Boolean))].join(', ') || '-' },
  ];
  const staffTies = [...new Set(ties.filter((t) => t.staff.length).map((t) => LABEL[t.kind]))];
  return {
    entity_code: first.entity_code, ref_type: 'vendors', ref_id: first.id, event_date: last, score,
    title: who.length ? `임직원과 이어진 거래처 ${vendors.length > 1 ? `${vendors.length}곳` : first.name}` : `서로 이어진 거래처 ${vendors.length}곳`,
    summary: `${vendors.length > 1 ? `거래처 ${int(vendors.length)}곳(${names.slice(0, 3).join(', ')}${names.length > 3 ? ' 등' : ''})이 ${josa(shared, '을', '를')} 함께 씁니다.` : `${first.name}의 등록 정보를 살폈습니다.`} ${who.length ? `${josa(staffTies.join(', '), '이', '가')} ${who[0]}${who.length > 1 ? ` 등 임직원 ${who.length}명` : ''}의 것과 같습니다. ` : ''}${total ? `지금까지 발주한 금액은 ${won(total)}입니다. ` : ''}서로 아는 사이인지, 신고된 관계인지 확인이 필요합니다.`,
    party: names[0], amount: total || null, facts, factors: toFactors(reasons), pattern: `vendor:${first.id}|${mainReasons(reasons)[0].key}`,
    severity: staff.size ? 3 : undefined, also: { vendors: vendors.slice(1).map((v) => v.id), employees: [...staff.keys()] },
  };
}

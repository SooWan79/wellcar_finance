// 질문 속 이름(거래처, 고객, 직원, 가맹점, 품목 등)을 자료에서 찾는다. 볼 수 있는 법인의 이름만 읽는다.
import type { Db } from '../db/types.ts';
import type { EntityNode } from '../api/contract.ts';
import type { NameUse } from './plan.ts';
import { EATEN, endsWell, formed, nameKey, stems, withForm } from './text.ts';
import type { Reading } from './text.ts';

type Kind = NameUse['dim'];
interface Known { name: string; key: string; entity: string }

/** 이름을 읽는 SQL. sig는 자료가 바뀌었는지 보는 값이다. 가맹점은 사용 내역에만 있어 색인을 건너뛰며 읽는다 */
const SOURCES: { dim: Kind; sql: string; sig: string }[] = [
  { dim: 'vendor', sql: 'SELECT DISTINCT entity_code AS e, vendor_name AS n FROM vendors', sig: 'SELECT count(*) || max(rowid) AS s FROM vendors' },
  { dim: 'customer', sql: 'SELECT DISTINCT entity_code AS e, customer_name AS n FROM customers', sig: 'SELECT count(*) || max(rowid) AS s FROM customers' },
  { dim: 'emp', sql: 'SELECT DISTINCT entity_code AS e, emp_name AS n FROM employees', sig: 'SELECT count(*) || max(rowid) AS s FROM employees' },
  { dim: 'merchant', sql: `WITH RECURSIVE m(e, n) AS (
      SELECT entity_code, (SELECT min(merchant_name) FROM card_transactions t WHERE t.entity_code = entities.entity_code) FROM entities
      UNION ALL SELECT m.e, (SELECT min(merchant_name) FROM card_transactions t WHERE t.entity_code = m.e AND t.merchant_name > m.n) FROM m WHERE m.n IS NOT NULL
    ) SELECT e, n FROM m WHERE n IS NOT NULL LIMIT 50000`, sig: 'SELECT max(rowid) AS s FROM card_transactions' },
  { dim: 'item', sql: 'SELECT DISTINCT entity_code AS e, item_name AS n FROM items', sig: 'SELECT count(*) || max(rowid) AS s FROM items' },
  { dim: 'dept', sql: 'SELECT DISTINCT entity_code AS e, dept_name AS n FROM departments', sig: 'SELECT count(*) || max(rowid) AS s FROM departments' },
  { dim: 'project', sql: 'SELECT DISTINCT entity_code AS e, project_name AS n FROM project_monthly', sig: 'SELECT count(*) || max(rowid) AS s FROM project_monthly' },
  { dim: 'site', sql: 'SELECT DISTINCT entity_code AS e, site AS n FROM safety_inspections UNION SELECT DISTINCT entity_code, site FROM safety_incidents', sig: 'SELECT count(*) || max(rowid) AS s FROM safety_inspections' },
  { dim: 'warehouse', sql: 'SELECT DISTINCT entity_code AS e, warehouse AS n FROM inventory_balances WHERE month = (SELECT max(month) FROM inventory_balances)', sig: 'SELECT max(rowid) AS s FROM inventory_balances' },
  { dim: 'city', sql: "SELECT DISTINCT entity_code AS e, city AS n FROM business_trips UNION SELECT DISTINCT entity_code, city FROM card_transactions WHERE city <> '온라인'", sig: 'SELECT (SELECT max(rowid) FROM business_trips) || (SELECT max(rowid) FROM card_transactions) AS s' },
  { dim: 'indicator', sql: "SELECT DISTINCT entity_code AS e, indicator_name AS n FROM risk_alerts", sig: 'SELECT count(*) || max(rowid) AS s FROM risk_alerts' },
];
/** 이름의 첫머리로 보지 않을 흔한 말. '하루 카드 사용액'을 가맹점 '하루끝다방'으로 읽지 않는다 */
const COMMON = /^(?:하루|이틀|사흘|나흘|보름|일주일|주간|월간|연간|일간|주중|시간|오전|오후|아침|점심|저녁|새벽|봄철?|여름|가을|겨울|처음|마지막|당일|전날|평소|보통|최소|최대|대부분|일부|절반|나머지|바로|큰|작은|이웃|문서|바다|하늘|구름|노을)$/;
/** 때나 시각으로 시작하는 이름. '24시반짝편의점, 오늘식품'의 24시와 오늘을 때로 읽기 전에 이름부터 찾는다 */
export const TIMED = /^(?:\d|오늘|어제|내일|모레|하루|매일|매주|매달|매월|이번|지난|저번|최근|올해|작년|내년|새해|주말|휴일|심야|야간|새벽|아침|저녁|오전|오후|분기|상반기|하반기|연말|연초|월말|월초|[일이삼사오육칠팔구십]+(?:월|시|일))/;
const MIN: Partial<Record<Kind, number>> = { merchant: 3, emp: 3, indicator: 4 };

/** 표마다 한 번만 읽고 자료가 바뀌면 다시 읽는다 */
const cache = new WeakMap<Db, Map<Kind, { sig: string; list: Known[] }>>();
function known(db: Db, dim: Kind): Known[] {
  const src = SOURCES.find((s) => s.dim === dim) as (typeof SOURCES)[number];
  const all = cache.get(db) ?? new Map();
  cache.set(db, all);
  const sig = String(db.get<{ s: string }>(src.sig)?.s ?? '');
  const hit = all.get(dim);
  if (hit && hit.sig === sig) return hit.list;
  const list = db.all<{ e: string; n: string }>(src.sql).filter((r) => r.n).map((r) => ({ name: r.n, entity: r.e, key: nameKey(r.n) }));
  all.set(dim, { sig, list });
  return list;
}

export class Names {
  private db: Db;
  private codes: Set<string>;
  private entityNames: Set<string>;
  constructor(db: Db, codes: string[], entities: EntityNode[]) {
    this.db = db; this.codes = new Set(codes);
    this.entityNames = new Set(entities.flatMap((e) => [nameKey(e.entity_name), nameKey(e.short_name)]));
  }
  /** 법인 이름과 같은 거래처(내부거래 상대)는 이름만으로는 법인을 말하는 것으로 본다 */
  private list(dim: Kind): Known[] { return known(this.db, dim).filter((k) => this.codes.has(k.entity) && !this.entityNames.has(k.key)); }

  /** 질문에 온전한 이름이 들어 있으면 찾아 지운다. 긴 이름부터. only가 있으면 그 모양의 이름만 */
  take(t: Reading, alerts: boolean, cards: boolean, only?: RegExp): { say: string; at: number; dims: { dim: Kind; names: string[] }[] }[] {
    const out: { say: string; at: number; dims: { dim: Kind; names: string[] }[] }[] = [];
    for (let round = 0; round < 6; round += 1) {
      const at: number[] = [];
      let flat = '';
      for (let i = 0; i < t.s.length; i += 1) if (/[0-9a-z가-힣]/.test(t.s[i])) { flat += t.s[i]; at.push(i); } else if (t.s[i] === EATEN) { flat += EATEN; at.push(i); }
      let best: { from: number; to: number; key: string } | null = null;
      const found = new Map<string, { dim: Kind; names: Set<string> }[]>();
      for (const { dim } of SOURCES) {
        // 지표 이름은 업무 용어와 겹쳐('수의계약 비중') 알림을 물을 때만 이름으로 본다
        if (dim === 'indicator' && !alerts) continue;
        // 도시는 카드와 출장에만 적혀 있다. '울산 사고 건수'의 울산은 사업장 이름의 일부다
        if (dim === 'city' && !cards) continue;
        for (const k of this.list(dim)) {
          if (k.key.length < (MIN[dim] ?? 2) || (/^[a-z0-9]+$/.test(k.key) && k.key.length < 4) || (only && !only.test(k.key))) continue;
          const i = flat.indexOf(k.key);
          if (i < 0) continue;
          const [from, to] = withForm(t.s, at[i], at[i + k.key.length - 1] + 1);
          if (from > 0 && /[0-9a-z가-힣]/.test(t.s[from - 1])) continue;
          if (!endsWell(t.s, to)) continue;
          const list = found.get(k.key) ?? [];
          const same = list.find((x) => x.dim === dim);
          if (same) same.names.add(k.name); else list.push({ dim, names: new Set([k.name]) });
          found.set(k.key, list);
          if (!best || k.key.length > best.key.length) best = { from, to, key: k.key };
        }
      }
      if (!best) break;
      const say = t.s.slice(best.from, best.to);
      // '(주)물오름'이라고 적으면 이름이 '물오름'인 다른 회사를 더하지 않는다
      const those = (names: string[]): string[] => (formed(say) && names.some(formed) ? names.filter(formed) : names);
      out.push({ say, at: best.from, dims: (found.get(best.key) ?? []).map((x) => ({ dim: x.dim, names: those([...x.names]) })) });
      t.eat(best.from, best.to);
    }
    return out;
  }

  /** 그 이름이 있는 법인의 수. 둘 이상이면 이름만으로 하나를 가리키지 못한다 */
  homes(dim: Kind, name: string): number { return new Set(this.list(dim).filter((k) => k.name === name).map((k) => k.entity)).size; }

  /** cards는 카드나 출장을 묻는지. 아니면 '광고 클릭 수'의 클릭을 가맹점 '클릭장터'로 읽지 않는다. 이름의 일부만 말했을 때. 너무 흔한 말이면 이름으로 보지 않는다. 두 글자는 이름의 일부로 보지 않는다. '평균급여'의 급여가 '급여이체 지정계좌'에 걸린다 */
  partial(word: string, cards: boolean): { say: string; dims: { dim: Kind; names: string[] }[] } | null {
    for (const w of stems(word)) {
      const key = nameKey(w);
      if (key.length < 2 || COMMON.test(key) || (/^[a-z0-9]+$/.test(key) && key.length < 3)) continue;
      const dims: { dim: Kind; names: string[] }[] = [];
      for (const { dim } of SOURCES) {
        if (dim === 'indicator' || dim === 'city' || (dim === 'merchant' && !cards && key.length < 3)) continue;
        const names = [...new Set(this.list(dim).filter((k) => (dim === 'emp' && !/[a-z]/.test(key) ? k.key === key : key.length < 3 ? k.key === key : k.key.includes(key))).map((k) => k.name))];
        if (names.length && names.length <= 30) dims.push({ dim, names });
      }
      if (dims.length) return { say: w, dims };
    }
    return null;
  }
}

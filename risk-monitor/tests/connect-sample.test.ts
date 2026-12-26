// 데모 원천을 ERP 모양으로 만들어 다시 수집하면 원래 자료와 같아야 한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, TODAY } from './helpers/fixture.ts';
import type { Fixture } from './helpers/fixture.ts';
import { SOURCE_TABLES, hasEntity } from '../src/core/dict/tables.ts';
import type { ColumnDef, TableDef } from '../src/core/dict/tables.ts';
import type { SqlValue } from '../src/core/db/types.ts';
import { openSample } from '../src/core/connect/sample.ts';
import { automap } from '../src/core/connect/automap.ts';
import { syncAll } from '../src/core/connect/sync.ts';
import { checkMapping } from '../src/core/services/connectors.ts';
import type { SyncOutput } from '../src/core/connect/sync.ts';
import { addDays } from '../src/core/time.ts';

const ERP: Record<string, string> = { HQ01: 'SAP S/4HANA', KR10: 'SAP ECC 6.0', KR30: '더존 iU', VN11: 'SAP Business One' };
const CUR: Record<string, string> = { HQ01: 'KRW', KR10: 'KRW', KR30: 'KRW', VN11: 'VND' };

/** 모든 표를 빈 값, 음수, 소수, 외화가 섞이게 채운다 */
export function fill(f: Fixture, entity: string, n = 40): void {
  let seed = 7;
  const rnd = (max: number) => { seed = (seed * 48271) % 2147483647; return seed % max; };
  const value = (t: TableDef, c: ColumnDef, i: number): SqlValue => {
    if (c.name === 'entity_code') return entity;
    if (c.name === 'counterparty_code') return ['HQ01', 'KR10', 'KR30', 'VN11'][i % 4];
    if (c.name === 'side') return c.enum![Math.floor(i / 4) % 2];
    if (c.name === 'currency') return t.key.includes('currency') ? ['USD', 'EUR', 'JPY', 'VND'][i % 4] : ['KRW', 'USD', 'VND', 'EUR'][i % 4];
    if (c.name === 'rate_krw') return [1380, 1560, 9.2, 0.056][i % 4];
    if (c.name === 'month') return `2026-${String(1 + (i % 12)).padStart(2, '0')}`;
    if (t.key.includes(c.name) && !c.ref) return c.type === 'date' ? addDays('2026-01-01', i) : c.enum ? c.enum[i % c.enum.length] : `${c.name.slice(0, 2).toUpperCase()}-${entity}-${String(i).padStart(4, '0')}`;
    if (c.ref) { const [to, col] = c.ref.split('.'); const target = SOURCE_TABLES.find((x) => x.name === to); return target && hasEntity(target) ? `${col.slice(0, 2).toUpperCase()}-${entity}-${String(t.key.includes(c.name) ? i : rnd(n)).padStart(4, '0')}` : `11${100 + rnd(9)}`; }
    if (!c.required && !t.key.includes(c.name) && rnd(8) === 0) return null;
    switch (c.type) {
      case 'date': return addDays(TODAY, -rnd(400));
      case 'datetime': return `${addDays(TODAY, -rnd(400))} ${String(rnd(24)).padStart(2, '0')}:${String(rnd(60)).padStart(2, '0')}:07`;
      case 'flag': return rnd(2);
      case 'int': return rnd(500);
      case 'krw': return (rnd(10) === 0 ? -1 : 1) * rnd(900_000_000);
      case 'num': return rnd(3) === 0 ? rnd(100_000) / 100 : rnd(100_000);
      case 'pct': return rnd(1000) / 10;
      default: return c.enum ? c.enum[rnd(c.enum.length)] : `${c.label} 'x;${rnd(100)}`;
    }
  };
  for (const t of SOURCE_TABLES) {
    if (t.name === 'holidays' || (!hasEntity(t) && entity !== 'HQ01')) continue;
    const seen = new Set<string>();
    const rows = Array.from({ length: n }, (_, i) => Object.fromEntries(t.columns.map((c) => [c.name, value(t, c, i)])) as Record<string, SqlValue>)
      .filter((r) => { const k = t.key.map((x) => r[x]).join('|'); return seen.has(k) ? false : (seen.add(k), true); });
    // 원화 거래의 거래 금액은 원화 금액과 같다. 현지 금액 칸이 비어 있으면 원화 금액에서 읽는다
    if (t.name === 'card_transactions') for (const r of rows) if (r.currency === 'KRW') r.amount ??= r.amount_krw;
    f.add(t.name, ...rows);
  }
}

export const dump = (f: Fixture, entity: string): Record<string, unknown[]> => Object.fromEntries(SOURCE_TABLES.map((t) => [t.name, f.mart.all(`SELECT * FROM ${t.name} ${hasEntity(t) ? 'WHERE entity_code = :e' : ''} ORDER BY ${t.key.join(', ')}`, { e: entity }).map((r) => ({ ...r }))]));

function setup(): Fixture {
  const f = fixture();
  for (const [code, erp] of Object.entries(ERP)) { f.mart.run('UPDATE entities SET erp_system = :erp WHERE entity_code = :code', { erp, code }); fill(f, code); }
  return f;
}
async function collect(f: Fixture, entity: string): Promise<{ out: SyncOutput; missing: string[]; origins: Record<string, string> }> {
  const e = f.mart.get<{ entity_code: string; currency: string; timezone: string; country: string; erp_system: string; parent_code: string | null }>('SELECT * FROM entities WHERE entity_code = :entity', { entity })!;
  const source = openSample(f.mart, e);
  const mappings = await automap(source, { entity: e });
  // 저절로 맞춘 것은 고치지 않고도 저장할 수 있어야 한다
  mappings.forEach(checkMapping);
  const out = await syncAll({ mart: f.mart, runId: 'R1', entity: e, source, mappings, watermarks: new Map(), today: TODAY, send: () => {} });
  const want = SOURCE_TABLES.filter((t) => t.name !== 'holidays' && (hasEntity(t) || entity === 'HQ01')).map((t) => t.name);
  return { out, missing: want.filter((t) => !mappings.some((m) => m.target === t)), origins: Object.fromEntries(mappings.map((m) => [m.target, m.origin!])) };
}

for (const code of Object.keys(ERP)) {
  test(`${ERP[code]} 모양(${code})으로 내보낸 자료를 다시 수집하면 원래와 같다`, async () => {
    const f = setup();
    const before = Object.fromEntries(Object.keys(ERP).map((c) => [c, dump(f, c)]));
    const { out, missing, origins } = await collect(f, code);
    assert.deepEqual(missing, [], '자동 매핑이 놓친 표');
    assert.equal(out.error, null, JSON.stringify(out.checks.filter((c) => c.status === '실패')));
    for (const c of Object.keys(ERP)) {
      const now = dump(f, c);
      for (const t of SOURCE_TABLES) assert.deepEqual(now[t.name], before[c][t.name], `${c}의 ${t.label}`);
    }
    assert.equal(origins.vendors, code === 'VN11' ? '이름 비교' : code === 'KR30' ? '더존 표준' : 'SAP 표준');
    assert.equal(CUR[code] === 'KRW', code !== 'VN11');
  });
}

test('SAP 견본은 실제 SAP 표와 열 이름을 쓰고, 원화 금액은 100분의 1로 저장한 모양이다', async () => {
  const f = setup();
  f.mart.run("UPDATE purchase_orders SET amount = 1234567, currency = 'KRW' WHERE entity_code = 'KR10' AND po_no = 'PO-KR10-0000'");
  const s = openSample(f.mart, { entity_code: 'KR10', erp_system: 'SAP S/4HANA', parent_code: 'HQ01' });
  const names = (await s.tables()).map((t) => t.name);
  for (const n of ['LFA1', 'LFBK', 'EKKO', 'EKPO', 'EKBE', 'RBKP', 'RSEG', 'BKPF', 'BSEG', 'REGUH', 'REGUP', 'KNA1', 'VBAK', 'VBAP', 'BSID', 'USR02', 'AGR_USERS']) assert.ok(names.includes(n), n);
  assert.ok(!names.some((n) => /FX_RATES|WATCHLIST/.test(n)), '그룹이 함께 쓰는 표는 최상위 법인에만 있다');
  for await (const rows of s.read('EKPO', { columns: ['EBELN', 'NETWR'], where: [{ column: 'EBELN', op: 'in', value: ['PO-KR10-0000'] }], batch: 10 })) assert.equal(rows[0].NETWR, '12345.67');
  assert.equal(await s.count('EKKO', [{ column: 'BSTYP', op: 'in', value: ['K'] }]), 40);
});

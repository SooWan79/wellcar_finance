// 데모용 원천. mart에 있는 그 법인의 자료를 ERP에서 쓰는 표 모양으로 되돌려 보여 준다.
// 자동 매핑 사전(presets.ts)을 거꾸로 쓰므로, 여기서 다시 수집하면 원래 자료와 같아진다.
import type { Db, Row, SqlValue } from '../db/types.ts';
import { OWNER_COLUMN } from '../dict/ddl.ts';
import { SOURCE_TABLES, TABLE, hasEntity } from '../dict/tables.ts';
import type { TableDef } from '../dict/tables.ts';
import type { Candidate, Preset, PresetFamily } from './presets.ts';
import { DOUZONE, SAP, listOf } from './presets.ts';
import { shiftDecimal, toText } from './parse.ts';
import { sapScale } from './transform.ts';
import { memorySource } from './memory.ts';
import { CREDIT, DEBIT, PAIR_AMOUNT, PAIR_NO } from './lines.ts';
import type { MemoryTable } from './memory.ts';
import type { SourceConnection, SourceRow, SourceValue } from './types.ts';

/** ERP 이름으로 표 모양을 고른다. Business One은 이름만 SAP이고 표가 다르다 */
export function familyOf(erp: string | null): PresetFamily | null {
  if (!erp) return null;
  if (/더존|douzone/i.test(erp)) return DOUZONE;
  return /SAP|S\/4/i.test(erp) && !/Business\s*One|B1/i.test(erp) ? SAP : null;
}

const compact = (v: SqlValue): string => (v == null ? '' : String(v).replace(/\D/g, ''));
const signed = (s: string): string => (s.startsWith('-') ? `${s.slice(1)}-` : s);

/** 표준 값을 원천에 저장된 모양으로 되돌린다. 돌려주는 순서는 후보의 from 순서 */
function invert(c: Candidate, v: SqlValue, currency: string | null): SourceValue[] {
  switch (c.transform) {
    case 'strip_zero': return [typeof v === 'string' && /^[1-9]\d{0,8}$/.test(v) ? v.padStart(10, '0') : v];
    case 'number': case 'int': return [v == null ? null : signed(String(v))];
    case 'date': return [v == null ? '00000000' : compact(v)];
    case 'datetime': return v == null ? ['00000000', '000000'] : [compact(v).slice(0, 8), compact(v).slice(8)];
    case 'month': return [compact(v).slice(0, 4), compact(v).slice(4)];
    case 'flag': return [v == null ? null : v ? 'X' : ''];
    case 'code': {
      if (v == null) return (c.from ?? []).map(() => null);
      const key = Object.keys(c.codes ?? {}).find((x) => c.codes?.[x] === String(v));
      return key === undefined ? [v] : (c.from?.length ?? 1) > 1 ? key.split('|') : [key];
    }
    case 'sap_amount': return [v == null ? null : signed(shiftDecimal(String(v), -sapScale(c.value == null ? currency : String(c.value))))];
    default: return [v];
  }
}

/** 매핑에는 없지만 표를 이으려면 채워야 하는 칸 */
function linkValue(field: string, day: string): string | undefined {
  if (field === 'GJAHR') return day.slice(0, 4);
  if (field === 'LAUFD') return day;
  if (field === 'LAUFI') return '0001A';
  return undefined;
}

/** 사전 하나로 표준 표의 자료를 원천 표 여러 개로 나눠 적는다 */
function explode(p: Preset, rows: Row[], out: Map<string, MemoryTable>, seen: Set<string>, mains: Set<string>, title: (s: string) => string | undefined): void {
  const def = TABLE[p.target];
  const picks = def.columns.map((c) => ({ c, m: listOf(p.columns[c.name] ?? []).find((x) => !x.when && x.from?.length) })).filter((x) => x.m) as { c: TableDef['columns'][number]; m: Candidate }[];
  // 다른 표준 표가 만드는 원천 표는 여기서 또 만들지 않는다
  const lookups = (p.lookups ?? []).filter((l) => p.pair || l.source === p.source || !mains.has(l.source));
  const label = new Map(picks.flatMap(({ c, m }) => m.from!.map((f) => [f, c.label] as const)));
  const described = new Set<string>();
  const add = (name: string, prefix: string, row: SourceRow): void => {
    let t = out.get(name);
    if (!t) { t = { name, label: title(name), kind: 'table', columns: [], rows: [] }; out.set(name, t); }
    if (!described.has(prefix)) {
      described.add(prefix);
      for (const k of Object.keys(row)) if (!t.columns.some((c) => c.name === k)) t.columns.push({ name: k, type: 'text', label: label.get(prefix + k) });
    }
    t.rows.push(row);
  };

  for (const r of rows) {
    const v = new Map<string, SourceValue>();
    for (const { c, m } of picks) invert(m, r[c.name], (r.currency as string | null) ?? null).forEach((x, i) => { if (!v.has(m.from![i])) v.set(m.from![i], x); });
    for (const f of p.filter ?? []) v.set(f.column, f.values[0]);
    const day = compact(def.dateColumn ? r[def.dateColumn] : null).slice(0, 8);
    if (p.pair) for (const [i, f] of listOf(p.pair.entry)[0].from!.entries()) v.set(f, i ? linkValue(f, day) ?? null : v.get(PAIR_NO) ?? null);
    const part = (prefix: string): SourceRow => Object.fromEntries([...v].filter(([f]) => (prefix ? f.startsWith(prefix) : !f.includes('.'))).map(([f, x]) => [f.slice(prefix.length), x]));
    for (const l of lookups) {
      const prefix = `${l.as ?? l.source}.`;
      const content = Object.values(part(prefix)).map((x) => toText(x) ?? '').join('');
      for (const [col, ref] of Object.entries(l.on)) {
        if (!v.has(ref)) v.set(ref, v.get(prefix + col) ?? linkValue(col, day) ?? content);
        v.set(prefix + col, v.get(ref) ?? null);
      }
      for (const f of l.filter ?? []) v.set(prefix + f.column, f.values[0]);
    }
    if (p.pair) {
      const { debit, credit, side } = p.pair;
      for (const own of [DEBIT, CREDIT]) {
        const other = part(own === DEBIT ? CREDIT : DEBIT);
        const amount = { [own === DEBIT ? credit : debit]: null, [own === DEBIT ? debit : credit]: v.get(PAIR_AMOUNT) ?? null };
        add(p.source, '', { ...part(''), ...Object.fromEntries(Object.keys(other).map((f) => [f, null])), ...part(own), ...amount, ...(side ? { [side.column]: own === DEBIT ? side.debit : side.credit } : {}) });
      }
    } else add(p.source, '', part(''));
    for (const l of lookups) {
      const prefix = `${l.as ?? l.source}.`;
      const row = part(prefix);
      const id = JSON.stringify([l.source, Object.keys(l.on).map((k) => row[k]), l.filter?.map((f) => f.values[0])]);
      if (!seen.has(id)) { seen.add(id); add(l.source, prefix, row); }
    }
  }
}

/** 사전에 없는 표는 표준 이름을 대문자로 바꿔 보여 준다 */
function plainPreset(t: TableDef, prefix: string): Preset {
  const transform = { text: 'trim', date: 'date', datetime: 'none', month: 'none', flag: 'flag', int: 'int', num: 'number', pct: 'number', krw: 'number' } as const;
  return { target: t.name, source: `${prefix}${t.name.toUpperCase()}`, columns: Object.fromEntries(t.columns.map((c) => [c.name, { from: [c.name.toUpperCase()], transform: transform[c.type] }])) };
}

export interface SampleEntity { entity_code: string; erp_system: string | null; parent_code: string | null }

export function openSample(mart: Db, entity: SampleEntity): SourceConnection {
  const family = familyOf(entity.erp_system);
  let built: MemoryTable[] | null = null;
  const build = (): MemoryTable[] => {
    if (built) return built;
    // 전표 머리는 전표가 만든다. 다른 표가 머리를 붙여 읽는다고 거기서 또 만들지 않는다
    const mains = new Set(family?.presets.flatMap((p) => [p.source, ...(p.pair ? (p.lookups ?? []).map((l) => l.source) : [])]));
    const seen = new Set<string>();
    const out = new Map<string, MemoryTable>();
    for (const t of SOURCE_TABLES) {
      // 다른 연결로 받은 자료는 견본이 아니므로 주인 없는 행만 본다
      // 그룹이 함께 쓰는 표는 최상위 법인의 원천에만 있다
      if (!hasEntity(t) && entity.parent_code) continue;
      const rows = mart.all(`SELECT * FROM ${t.name} WHERE ${OWNER_COLUMN} IS NULL${hasEntity(t) ? ' AND entity_code = :e' : ''} ORDER BY ${t.key.join(', ')}`, { e: entity.entity_code });
      if (!rows.length) continue;
      const p = family?.presets.find((x) => x.target === t.name) ?? plainPreset(t, family?.id === 'sap' ? 'ZT_' : 'TB_');
      explode(p, rows, out, seen, mains, (name) => family?.tables[name] ?? t.label);
    }
    built = [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
    return built;
  };
  return memorySource({ version: `${entity.erp_system ?? '일반 회계 프로그램'} 견본`, tables: async () => build() });
}

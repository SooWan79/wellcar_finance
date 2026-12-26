// 법인마다 이미 이어 둔 데이터 연결과 최근 수집 기록. 원천은 견본 ERP라 데모에서도 시험, 매핑, 수집이 실제로 돈다.
import type { LoadCheck, SyncTable } from '../../api/contract.ts';
import { automap } from '../../connect/automap.ts';
import { checkLoad, checkRefs } from '../../connect/checks.ts';
import type { LoadStats } from '../../connect/checks.ts';
import { familyOf, openSample } from '../../connect/sample.ts';
import type { SampleEntity } from '../../connect/sample.ts';
import type { TableMapping } from '../../connect/types.ts';
import type { Db } from '../../db/types.ts';
import { SOURCE_TABLES, TABLE, hasEntity } from '../../dict/tables.ts';
import { setSetting } from '../../sys/schema.ts';
import { addDays } from '../../time.ts';
import { Rng } from '../gen/rng.ts';
import { SYNC_FAILED, SYNC_TIME } from '../gen/world.ts';
import { workdays } from './env.ts';
import type { SeedEnv } from './env.ts';

const CARD = ['cards', 'card_transactions'];
const HR = ['departments', 'employees', 'payroll', 'leaves', 'business_trips'];
const IT = ['user_accounts', 'user_roles', 'access_logs'];
const EHS = ['safety_incidents', 'safety_inspections'];

interface Plan { entity: string; name: string; /** 비우면 다른 연결이 맡지 않은 표 전부 */ only?: string[]; schedule?: string }
const PLANS: Plan[] = [
  { entity: 'HQ01', name: 'SAP S/4HANA 회계와 구매' }, { entity: 'HQ01', name: '법인카드 승인 내역', only: CARD, schedule: '매일 05:20' }, { entity: 'HQ01', name: '그룹 인사시스템', only: HR }, { entity: 'HQ01', name: '통합 계정관리', only: IT },
  { entity: 'KR10', name: 'SAP S/4HANA 회계와 구매' }, { entity: 'KR10', name: '법인카드 승인 내역', only: CARD, schedule: '매일 05:20' }, { entity: 'KR10', name: '통합 계정관리', only: IT },
  { entity: 'KR20', name: 'SAP ECC 6.0' }, { entity: 'KR20', name: '안전보건 관리시스템', only: EHS },
  { entity: 'KR30', name: '더존 iU' }, { entity: 'KR30', name: '현장 안전관리', only: EHS },
  { entity: 'KR40', name: 'Oracle E-Business Suite' }, { entity: 'KR40', name: '법인카드 승인 내역', only: CARD, schedule: '매일 05:20' },
  { entity: 'KR50', name: 'SAP ECC 6.0' }, { entity: 'KR60', name: '더존 iU' }, { entity: 'VN11', name: 'SAP Business One' }, { entity: 'CN12', name: 'Yonyou U8' },
  { entity: 'US13', name: 'NetSuite' }, { entity: 'DE21', name: 'SAP Business One' }, { entity: 'ID61', name: '현지 회계 프로그램' },
];
/** 지난 새벽 수집에 실패한 곳. 화면에서 다시 수집하면 정상으로 돌아온다 */
const FAILED = { entity: SYNC_FAILED, message: '원천 서버가 답하지 않아 접속하지 못했습니다. 기존 자료는 그대로 두었습니다.' };
const DAYS = 3;

export async function seedConnectors(o: SeedEnv): Promise<void> {
  const { mart, sys, today } = o;
  /** 연결을 이은 날 */
  const linked = workdays(mart).before(addDays(today, -96));
  // 매핑은 표와 열의 모양만 보면 되므로 원천을 조금만 만들어 본다
  const thin: Db = Object.assign(Object.create(mart) as Db, { all: <T,>(sql: string, p?: Parameters<Db['all']>[1]): T[] => mart.all<T>(`${sql} LIMIT 60`, p) });
  const counts = countByDay(mart, today);
  const mapped = await mapAll(thin);

  sys.tx(() => {
    for (const [i, p] of PLANS.entries()) {
      const rng = new Rng(311, `${p.entity}${p.name}`);
      const taken = p.only ? [] : PLANS.filter((x) => x.entity === p.entity && x.only).flatMap((x) => x.only!);
      const mine = (mapped.get(p.entity) ?? []).filter((m) => (p.only ? p.only.includes(m.target) : !taken.includes(m.target)));
      const id = `CN-${String(i + 1).padStart(2, '0')}${p.entity.toLowerCase()}`;
      const schedule = p.schedule ?? `매일 ${SYNC_TIME}`;
      const at = (d: string, s: number): string => `${d} ${schedule.slice(-5)}:${String(s).padStart(2, '0')}`;
      const fail = p.entity === FAILED.entity;
      const last = at(fail ? addDays(today, -1) : today, 41);
      let checks: LoadCheck[] = [];
      for (const m of mine) sys.run('INSERT INTO connector_mappings (connector_id, target, mapping, updated_at) VALUES (:id, :target, :mapping, :at)', { id, target: m.target, mapping: JSON.stringify(m), at: `${linked} 14:20:00` });
      for (let d = DAYS - 1; d >= 0; d -= 1) {
        const day = addDays(today, -d);
        const base = { id: `SY-${id.slice(3)}-${d}`, c: id, from: at(day, 2), to: at(day, 41) };
        if (fail && d === 0) {
          sys.run("INSERT INTO sync_runs (id, connector_id, started_at, finished_at, status, tables, checks, error) VALUES (:id, :c, :from, :to, '실패', '[]', '[]', :error)", { ...base, error: FAILED.message });
          continue;
        }
        const tables = mine.map((m): SyncTable => { const n = counts.get(m.target)?.get(hasEntity(TABLE[m.target]) ? p.entity : '*')?.[d] ?? 0; return { target: m.target, label: TABLE[m.target].label, read: n, written: n, skipped: 0, ms: Math.round(40 + n * 0.35 + rng.int(0, 60)), error: null }; });
        if (d <= (fail ? 1 : 0)) checks = realChecks(mart, p.entity, mine.map((m) => m.target), counts, today);
        const status = d <= (fail ? 1 : 0) && checks.some((x) => x.status === '주의') ? '주의' : '완료';
        sys.run('INSERT INTO sync_runs (id, connector_id, started_at, finished_at, status, tables, checks) VALUES (:id, :c, :from, :to, :status, :tables, :checks)', { ...base, status, tables: JSON.stringify(tables), checks: JSON.stringify(d <= (fail ? 1 : 0) ? checks : []) });
      }
      const warn = checks.filter((x) => x.status === '주의').length;
      sys.run("INSERT INTO connectors (id, entity_code, name, kind, config, schedule, status, message, last_test_at, last_sync_at, created_by, created_at) VALUES (:id, :entity, :name, 'sample', '{}', :schedule, :status, :message, :test, :sync, 'admin', :at)", {
        id, entity: p.entity, name: p.name, schedule, status: fail ? '오류' : warn ? '주의' : '정상', message: fail ? FAILED.message : warn ? `수집했습니다. 확인할 점검 결과가 ${warn}건 있습니다.` : '수집했습니다. 점검을 모두 통과했습니다.',
        test: `${linked} 14:10:00`, sync: last, at: `${linked} 14:02:00`,
      });
      if (fail) for (const u of ['admin', 'risk', 'kr10']) sys.run("INSERT INTO notifications (user_id, at, kind, title, body, link) VALUES (:u, :at, '데이터', :title, :body, :link)", { u, at: at(today, 41), title: `전자 쑤저우의 '${p.name}' 자료 수집에 실패했습니다`, body: FAILED.message, link: `#connect-${id}` });
    }
  });
  setSetting(sys, 'asOf', sys.get<{ at: string }>('SELECT max(last_sync_at) AS at FROM connectors')?.at ?? null);
}

/** ERP 모양이 같은 법인끼리는 매핑도 같다. 앞 법인에서 본 것과 열까지 같은 표는 그대로 쓰고 나머지만 새로 잇는다 */
async function mapAll(mart: Db): Promise<Map<string, TableMapping[]>> {
  const out = new Map<string, TableMapping[]>();
  const known: { m: TableMapping; shape: string }[] = [];
  const order = SOURCE_TABLES.map((t) => t.name);
  for (const e of mart.all<SampleEntity & { currency: string; country: string }>('SELECT entity_code, erp_system, parent_code, currency, country FROM entities')) {
    if (!PLANS.some((p) => p.entity === e.entity_code)) continue;
    const source = openSample(mart, e);
    const columns = new Map<string, string>();
    for (const t of await source.tables()) columns.set(t.name, (await source.columns(t.name)).map((c) => c.name).join());
    const tablesOf = (m: TableMapping): string[] => [m.source, ...(m.lookups ?? []).map((l) => l.source)];
    const shapeOf = (m: TableMapping): string => `${e.currency === 'KRW'}${tablesOf(m).map((n) => `${n}:${columns.get(n)}`).join('|')}`;
    const reused = known.filter((k) => shapeOf(k.m) === k.shape).map((k) => k.m);
    const covered = new Set(reused.flatMap(tablesOf));
    const fresh = [...columns.keys()].every((n) => covered.has(n)) ? [] : (await automap(source, { entity: { currency: e.currency, country: e.country } })).filter((m) => !reused.some((r) => r.target === m.target));
    for (const m of fresh) known.push({ m, shape: shapeOf(m) });
    out.set(e.entity_code, [...reused, ...fresh].sort((x, y) => order.indexOf(x.target) - order.indexOf(y.target)));
  }
  return out;
}

/** 표마다 법인별 건수를 오늘부터 거꾸로 센다. 법인 구분이 없는 표는 '*' */
function countByDay(mart: Db, today: string): Map<string, Map<string, number[]>> {
  const out = new Map<string, Map<string, number[]>>();
  for (const t of SOURCE_TABLES) {
    const dc = t.columns.find((c) => c.name === t.dateColumn && c.type !== 'month');
    const days = Array.from({ length: DAYS }, (_, d) => (dc && d ? `count(*) - sum(substr(coalesce(${dc.name}, ''), 1, 10) > '${addDays(today, -d)}')` : 'count(*)') + ` AS d${d}`).join(', ');
    const rows = mart.all<Record<string, number | string>>(`SELECT ${hasEntity(t) ? 'entity_code' : "'*'"} AS e, ${days} FROM ${t.name}${hasEntity(t) ? ' GROUP BY entity_code' : ''}`);
    out.set(t.name, new Map(rows.map((r) => [String(r.e), Array.from({ length: DAYS }, (_, d) => Number(r[`d${d}`]))])));
  }
  return out;
}

/** 지금 있는 자료를 방금 수집한 것으로 보고 적재 점검을 그대로 돌린다 */
function realChecks(mart: Db, entity: string, tables: string[], counts: Map<string, Map<string, number[]>>, today: string): LoadCheck[] {
  const out: LoadCheck[] = [];
  for (const name of tables) {
    const t = TABLE[name];
    const [n = 0, before = 0] = counts.get(name)?.get(hasEntity(t) ? entity : '*') ?? [];
    const amount = t.columns.some((c) => c.name === 'amount_krw') ? Number(mart.get<{ s: number }>(`SELECT coalesce(sum(amount_krw), 0) AS s FROM ${name} WHERE entity_code = :e`, { e: entity })?.s ?? 0) : 0;
    const stats: LoadStats = { table: t, mode: 'replace', expected: n, read: n, dropped: 0, skipped: new Map(), issues: new Map(), duplicates: 0, amountRead: amount, staged: n, companies: new Set(), before: { n: before }, amountLoaded: amount };
    out.push(...checkLoad(mart, entity, stats, today));
    if (hasEntity(t) && n) out.push(...checkRefs(mart, entity, t));
  }
  return out;
}

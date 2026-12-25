// 가드를 거친 SQL을 실행한다. 서버 작업 스레드와 브라우저 데모가 함께 쓴다.
import type { Db } from '../db/types.ts';
import type { ResultSet } from '../types.ts';
import { TABLE } from '../dict/tables.ts';
import { GuardError, guardSql } from './sqlguard.ts';

export interface ExecuteOptions { codes: string[]; pii?: boolean; maxRows?: number; /** 훑어야 할 행의 곱이 이보다 크면 실행하지 않는다 */ maxCost?: number }

/**
 * 조인 조건이 빠진 문장을 미리 막는다. 실행 계획에서 겹쳐 도는 표의 행 수를 곱해 어림한다.
 * 법인 조건만으로 찾는 SEARCH는 그 법인의 행을 모두 훑는 것과 같다.
 */
function assertCheap(db: Db, sql: string, maxCost: number): void {
  const plan = db.raw(`EXPLAIN QUERY PLAN ${sql}`, {}, 500).rows as [number, number, number, string][];
  const loops = new Map<number, number>();
  const counts = new Map<string, number>();
  const rowsOf = (t: string): number => {
    if (!TABLE[t]) return 100;
    if (!counts.has(t)) counts.set(t, Math.max(1, Number(db.get<{ n: number }>(`SELECT count(*) AS n FROM main.${t}`)?.n ?? 1)));
    return counts.get(t) as number;
  };
  let worst = 1;
  for (const [id, parent, , detail] of plan) {
    const outer = loops.get(parent) ?? 1;
    const m = /^(SCAN|SEARCH) (?:main\.)?(\w+)(.*)$/.exec(detail);
    // 바깥 행마다 도는 하위 질의와 OR로 나뉜 찾기는 바깥의 횟수를 물려받는다
    if (!m) { loops.set(id, /^(CORRELATED|MULTI-INDEX OR|INDEX \d)/.test(detail) ? outer : 1); continue; }
    // 찾는 열쇠는 '(entity_code=? AND emp_id=?)' 꼴이고, 뒤에 LEFT-JOIN 같은 말이 붙기도 한다
    const keys = /\(([^()]*\?[^()]*)\)/.exec(m[3])?.[1] ?? '';
    const full = m[1] === 'SCAN' || keys === '' || keys.split(' AND ').every((k) => k.startsWith('entity_code='));
    const cost = outer * (full ? rowsOf(m[2]) : 1);
    loops.set(parent, cost);
    worst = Math.max(worst, cost);
  }
  if (worst > maxCost) throw new GuardError('표를 잇는 조건이 빠져 결과가 너무 커집니다. JOIN … ON 조건을 확인해 주세요.');
}

/** SQLite 오류를 사람이 고칠 수 있는 말로 바꾼다 */
export function explainSqlError(e: unknown): string {
  if (e instanceof GuardError) return e.message;
  const m = e instanceof Error ? e.message : String(e);
  let r = /no such column: (\S+)/.exec(m);
  if (r) return `${r[1]} 열이 없습니다. 데이터 사전에서 열 이름을 확인해 주세요.`;
  r = /no such table: (\S+)/.exec(m);
  if (r) return `${r[1].replace(/^main\./, '')} 표가 없습니다. 데이터 사전에서 표 이름을 확인해 주세요.`;
  r = /ambiguous column name: (\S+)/.exec(m);
  if (r) return `${r[1]} 열이 여러 표에 있습니다. 표 이름을 앞에 붙여 주세요.`;
  r = /near "([^"]*)": syntax error/.exec(m);
  if (r) return `"${r[1]}" 근처의 문법이 맞지 않습니다.`;
  r = /no such function: (\S+)/.exec(m);
  if (r) return `${r[1]} 함수는 쓸 수 없습니다.`;
  if (/incomplete input/.test(m)) return 'SQL이 중간에 끊겼습니다.';
  if (/misuse of aggregate/.test(m)) return '집계 함수(SUM, COUNT 등)를 쓸 수 없는 자리에 썼습니다.';
  if (/interrupted|시간 초과/.test(m)) return '시간이 너무 오래 걸려 멈췄습니다. 기간이나 법인을 좁혀 주세요.';
  return `SQL을 실행하지 못했습니다. (${m})`;
}

export function runUserSql(db: Db, sql: string, opts: ExecuteOptions): ResultSet {
  const g = guardSql(sql, { codes: opts.codes, pii: opts.pii ?? false });
  assertCheap(db, g.sql, opts.maxCost ?? 1e8);
  return db.raw(g.sql, {}, opts.maxRows ?? 1000);
}

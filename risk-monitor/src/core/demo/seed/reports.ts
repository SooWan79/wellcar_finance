// 심층 분석 보고서 예. 화면에서 돌리는 것과 같은 절차를 실제로 돌려 만들므로 숫자가 모두 자료와 맞는다.
import { runUserSql } from '../../ask/execute.ts';
import { BOOK } from '../../agent/books/index.ts';
import { prepare, runBook } from '../../agent/run.ts';
import { allowedCodes, entityTree, scopeLabel } from '../../scope.ts';
import { saveReport } from '../../services/reports.ts';
import { getSetting } from '../../sys/schema.ts';
import { workdays } from './env.ts';
import type { SeedEnv } from './env.ts';
import { DEMO_USERS } from './users.ts';

/** ago는 몇 근무일 앞인지 */
const MADE = [
  { book: 'card', by: 'kr40', scope: 'KR40', ago: 2, at: '16:35:00' },
  { book: 'bank', by: 'admin', scope: 'ALL', ago: 1, at: '09:20:00' },
  { book: 'weekly', by: 'risk', scope: 'ALL', ago: 0, at: '08:40:00' },
];

export async function seedReports(o: SeedEnv): Promise<void> {
  const tree = entityTree(o.mart);
  const { before } = workdays(o.mart);
  const group = getSetting(o.sys, 'groupName', '우리 그룹');
  for (const m of MADE) {
    const u = DEMO_USERS.find((x) => x.id === m.by)!;
    const user = { ...u, scope: [...u.scope] } as Parameters<typeof allowedCodes>[1];
    const day = before(o.today, m.ago);
    const codes = allowedCodes(tree, user);
    const job = prepare({
      env: { mart: o.mart, sys: o.sys, newId: o.newId, now: () => `${day} ${m.at}`, today: () => day, query: async (sql, q) => runUserSql(o.mart, sql, q) },
      goal: BOOK[m.book].goal, book: m.book, entities: tree.filter((e) => codes.includes(e.entity_code)), scope: m.scope, label: scopeLabel(tree, user, m.scope, group), author: u.name,
    });
    saveReport(o.sys, u.id, { report: await runBook(job), codes: job.q.codes });
  }
}

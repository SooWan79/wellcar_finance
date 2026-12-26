// 질문 기록의 예. 화면에서 물을 때와 같은 해석기와 가드를 거쳐 만들므로 답의 숫자가 모두 자료와 맞는다.
import { runUserSql } from '../../ask/execute.ts';
import { answer } from '../../ask/engine.ts';
import type { Plan } from '../../ask/plan.ts';
import { BUILTIN } from '../../llm/use.ts';
import { allowedCodes, entityTree } from '../../scope.ts';
import { engineEnv, saveTurn } from '../../services/ask.ts';
import { workdays } from './env.ts';
import type { SeedEnv } from './env.ts';
import { DEMO_USERS } from './users.ts';

/** ago는 몇 근무일 앞인지 */
const TALKS = [
  { by: 'kr10', ago: 2, at: '14:10', ask: ['전자와 전자 베트남의 분기별 매입액 비교', '지난달 거래처별 매입 상위 10곳', '그중 베트남만'] },
  { by: 'admin', ago: 1, at: '09:05', ask: ['법인별 영업이익률', '인도네시아 월별 판매관리비'] },
  { by: 'risk', ago: 1, at: '15:30', ask: ['계좌를 바꾼 지 30일 안에 지급한 건', '거래처별로', '올해 월별 지급액 추이'] },
  { by: 'risk', ago: 0, at: '08:20', ask: ['업종별 카드 사용액 비중', '심야에 쓴 법인카드 내역'] },
];

export async function seedAsk(o: SeedEnv): Promise<void> {
  const tree = entityTree(o.mart);
  const { before } = workdays(o.mart);
  for (const t of TALKS) {
    const u = DEMO_USERS.find((x) => x.id === t.by)!;
    const user = { ...u, scope: [...u.scope] } as Parameters<typeof allowedCodes>[1];
    const day = before(o.today, t.ago);
    const codes = allowedCodes(tree, user);
    const env = engineEnv({ mart: o.mart, sys: o.sys, today: day }, tree, user, codes, null, async (sql, maxRows) => runUserSql(o.mart, sql, { codes, maxRows }));
    let thread: string | null = null;
    let prev: Plan | null = null;
    for (const [i, question] of t.ask.entries()) {
      const at = `${day} ${t.at.slice(0, 3)}${String(Number(t.at.slice(3)) + i * 3).padStart(2, '0')}:00`;
      const a = await answer(question, prev, env, { status: () => {}, sql: () => {}, data: () => {} });
      thread = saveTurn(o, user, thread, { id: o.newId('turn'), question, at, engine: BUILTIN, sql: a.sql, data: a.data, answer: a.text, followups: a.followups, error: null }, a.plan, codes, false);
      prev = a.plan;
    }
  }
}

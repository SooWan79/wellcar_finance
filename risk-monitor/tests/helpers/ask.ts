// 질문하기 시험이 함께 쓰는 도구: 묻고, 이어서 묻고, 표에서 열을 꺼내고, 다시 쓴 질문이 같은 SQL이 되는지 본다
import assert from 'node:assert/strict';
import { engineEnv } from '../../src/core/services/ask.ts';
import { allowedCodes, entityTree } from '../../src/core/scope.ts';
import { parse } from '../../src/core/ask/parse.ts';
import { compile } from '../../src/core/ask/compile.ts';
import { renderQuestion } from '../../src/core/ask/answer.ts';
import type { AskTurn } from '../../src/core/api/contract.ts';
import type { User } from '../../src/core/types.ts';
import type { demoApp } from './demo.ts';

export function asking(app: Awaited<ReturnType<typeof demoApp>>, today = '2026-12-24') {
  async function ask(question: string, threadId: string | null = null, user = 'admin', scope?: string): Promise<{ turn: AskTurn; id: string }> {
    const r = await app.lines(user, 'POST', '/api/ask', { question, threadId, scope });
    assert.equal(r.status, 200, question);
    const e = r.events.at(-1);
    assert.equal(e.t, 'done', `${question}: ${JSON.stringify(e)}`);
    return { turn: e.turn, id: e.threadId };
  }
  /** 이어서 묻고 답을 모두 준다 */
  async function chain(...questions: string[]): Promise<AskTurn[]> {
    const out = [await ask(questions[0])];
    for (const q of questions.slice(1)) out.push(await ask(q, out[out.length - 1].id));
    return out.map((x) => x.turn);
  }
  const sql = (text: string): unknown[][] => app.mart.raw(text, {}, 5000).rows;
  const one = (text: string): number => Number(sql(text)[0]?.[0] ?? 0);
  /** 열 이름으로 꺼낸 표 */
  const rowsOf = (t: AskTurn, ...names: string[]): unknown[][] => {
    assert.ok(t.data, `${t.question}: ${t.answer}`);
    const at = names.map((n) => { const i = t.data!.result.columns.indexOf(n); assert.ok(i >= 0, `${t.question}: ${n} 열이 없습니다(${t.data!.result.columns.join(', ')})`); return i; });
    return t.data.result.rows.map((r) => at.map((i) => r[i]));
  };
  const refused = (t: AskTurn): void => assert.equal(t.data ?? null, null, `${t.question}: 답하면 안 되는데 '${t.answer}'라고 했습니다`);
  /** 답에 권하는 질문처럼 다시 쓴 말을 다시 물어도 같은 SQL이 되는지 */
  function again(questions: string[]): void {
    const tree = entityTree(app.mart);
    const user = app.sys.get<User & Record<string, never>>("SELECT * FROM users WHERE role = 'admin' LIMIT 1", {}) as User;
    const env = engineEnv({ mart: app.mart, sys: app.sys, today }, tree, user, allowedCodes(tree, user), 'ALL', () => Promise.reject(new Error('쓰지 않음')));
    const names = new Map(tree.map((e) => [e.entity_code, e.short_name]));
    const plan = (q: string) => { const r = parse(q, env); assert.equal(r.type, 'plan', `${q}: ${JSON.stringify(r)}`); return (r as Extract<typeof r, { type: 'plan' }>).plan; };
    for (const q of questions) {
      const p = plan(q);
      const said = renderQuestion(p, { names });
      assert.equal(compile(plan(said), env).sql, compile(p, env).sql, `${q} → ${said}`);
    }
  }
  return { ask, chain, sql, one, rowsOf, refused, again };
}

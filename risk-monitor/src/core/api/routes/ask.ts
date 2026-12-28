// 질문하기: 우리말 질문, 직접 쓴 SQL, 대화 기록, 데이터 사전
import { z } from 'zod';
import type { AskEvent } from '../contract.ts';
import { CHART_TYPES } from '../../agent/chart.ts';
import { hintsOf, runSql } from '../../ask/present.ts';
import { explainSqlError } from '../../ask/execute.ts';
import { GuardError } from '../../ask/sqlguard.ts';
import { ApiError } from '../../context.ts';
import { ask as answerQuestion, askSuggestions, catalog, deleteThread, listThreads, readThread } from '../../services/ask.ts';
import { seesPii } from '../../services/pii.ts';
import type { ChartType } from '../../types.ts';
import { audit, myCodes, ndjson, readBody, router, scopeCodes } from '../kit.ts';

export const ask = router();

const scope = z.string().max(20, '범위가 올바르지 않습니다.').nullish();
const QUESTION = z.object({
  question: z.string('질문을 적어 주세요.').trim().min(1, '질문을 적어 주세요.').max(500, '질문은 500자까지 쓸 수 있습니다. 나누어 물어봐 주세요.'),
  threadId: z.string().max(64).nullish(), scope,
});
/** 별명을 붙이지 않은 열은 식이 그대로 이름이 되어 길다 */
const col = z.string().max(1000);
const format = z.enum(['text', 'krw', 'num', 'int', 'pct', 'date', 'datetime', 'month', 'days', 'hours', 'flag']);
/** 결과를 그릴 차트와, 이미 아는 열의 이름과 단위. 대시보드의 위젯도 이 모양이다 */
export const CHART = z.object({ type: z.enum(CHART_TYPES as [ChartType, ...ChartType[]]), title: z.string().max(100).optional(), x: col.optional(), y: z.array(col).max(8).optional(), series: col.optional(), format: format.optional() });
export const COLUMNS = z.array(z.object({ name: col, label: col, format })).max(200);
const SQL = z.object({ sql: z.string('SQL을 적어 주세요.').trim().min(1, 'SQL을 적어 주세요.').max(20_000, 'SQL이 너무 깁니다.'), scope, columns: COLUMNS.optional(), chart: CHART.optional() });

ask.post('/ask', async (c) => {
  const input = await readBody(c, QUESTION);
  const codes = scopeCodes(c, input.scope);
  // 흘려보내기 시작한 뒤에는 상태 코드를 바꿀 수 없어 남의 대화인지는 먼저 본다
  if (input.threadId) readThread(c.get('ctx'), c.get('user'), myCodes(c), input.threadId);
  return ndjson<AskEvent>(c, (send, signal) => answerQuestion(c.get('ctx'), c.get('tree'), c.get('user'), codes, input, send, signal));
});

ask.post('/sql', async (c) => {
  const input = await readBody(c, SQL);
  const ctx = c.get('ctx');
  try { return c.json(await runSql(ctx, input.sql, { codes: scopeCodes(c, input.scope), pii: seesPii(ctx, c.get('user')) }, input.chart, hintsOf(input.columns))); } catch (e) {
    throw e instanceof ApiError ? e : new GuardError(explainSqlError(e));
  }
});

ask.get('/ask/suggestions', (c) => c.json(askSuggestions(c.get('ctx'), c.get('tree'), c.get('user'), scopeCodes(c))));
ask.get('/ask/threads', (c) => c.json(listThreads(c.get('ctx'), c.get('user'))));
ask.get('/ask/threads/:id', (c) => c.json(readThread(c.get('ctx'), c.get('user'), myCodes(c), c.req.param('id'))));
ask.delete('/ask/threads/:id', (c) => {
  const t = deleteThread(c.get('ctx'), c.get('user'), c.req.param('id'));
  audit(c, '질문 대화 지우기', t.id, t.title);
  return c.json({ ok: true });
});
ask.get('/catalog', (c) => c.json(catalog(c.get('ctx'), myCodes(c))));

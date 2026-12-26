// 답에서 본 이름과 단위: 대시보드에 담거나 SQL을 다시 실행해도 그대로인지, 알려 주지 않은 단위를 지어내지 않는지 본다.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { Board, ResultColumn, SqlResult, Widget } from '../src/core/api/contract.ts';
import { runSql } from '../src/core/ask/present.ts';
import { unitOf } from '../src/core/format.ts';
import { entityTree } from '../src/core/scope.ts';
import { MAX_WIDGETS } from '../src/core/services/boards.ts';
import type { ChartSpec } from '../src/core/types.ts';
import { moving, sameColumns } from '../src/web/pages/ask/reuse.ts';
import { asking } from './helpers/ask.ts';
import { demoApp } from './helpers/demo.ts';

const a = await demoApp();
after(() => a.close());
const { ask } = asking(a);
const CODES = entityTree(a.mart).map((e) => e.entity_code);
const says = (d: SqlResult): string[] => d.columns.map((c) => `${c.name}, ${c.label}, ${c.format}`);
const formats = async (sql: string, chart?: ChartSpec): Promise<Record<string, string>> => Object.fromEntries((await runSql(a.ctx, sql, { codes: CODES, pii: false }, chart)).columns.map((c) => [c.name, c.format]));

test('답을 대시보드에 담거나 SQL을 그대로 다시 실행해도 이름과 단위와 숫자가 답에서 본 것과 같다', async () => {
  const groups = (await a.call<{ items: string[] }[]>('admin', 'GET', '/api/ask/suggestions')).json;
  const kept: { q: string; d: SqlResult; w: Omit<Widget, 'id'> }[] = [];
  for (const q of new Set(['지난달 반품률', '법인별 반품률', '회수율은 얼마야?', '영수증 첨부율', '카드 사용액과 건수', '법인당 평균 카드 사용액', ...groups.flatMap((g) => g.items)])) {
    const { turn } = await ask(q);
    const d = turn.data;
    if (!d?.result.rows.length) continue;
    const again = (await a.call<SqlResult>('admin', 'POST', '/api/sql', { sql: d.sql, scope: 'ALL', columns: sameColumns(d.columns, d.sql, d.sql), chart: d.chart })).json;
    assert.deepEqual([says(again), again.chart, again.result.rows], [says(d), d.chart, d.result.rows], q);
    kept.push({ q, d, w: { title: q, sql: moving(d.sql, turn.answer, a.ctx.today(), 'board').sql, chart: d.chart ?? { type: 'table' }, size: 'm', columns: d.columns } });
  }
  assert.ok(kept.length > 20, String(kept.length));
  assert.ok(kept.filter((k) => k.d.columns.some((c) => c.format === 'pct')).length >= 4);
  for (let i = 0; i < kept.length; i += MAX_WIDGETS) {
    const part = kept.slice(i, i + MAX_WIDGETS);
    const b = await a.call<Board>('admin', 'POST', '/api/boards', { name: '담은 답', widgets: part.map((k) => k.w) });
    assert.equal(b.status, 200, JSON.stringify(b.json));
    const shown = (await a.call<Record<string, SqlResult>>('admin', 'GET', `/api/boards/${b.json.id}/data`)).json;
    b.json.widgets.forEach((w, n) => assert.deepEqual([says(shown[w.id]), shown[w.id].result.rows], [says(part[n].d), part[n].d.result.rows.slice(0, 500)], part[n].q));
  }
});

test('단위를 알려 주지 않으면 나눈 값을 원으로 읽지 않고, 센 값에 차트의 단위를 씌우지 않는다', async () => {
  const ratio = `SELECT 100.0 * sum(amount_krw) / (SELECT sum(amount_krw) FROM ar_invoices) AS 반품률, sum(amount_krw) AS 돌려준돈, count(*) AS 반품건수 FROM sales_returns`;
  assert.deepEqual(await formats(ratio), { 반품률: 'pct', 돌려준돈: 'krw', 반품건수: 'int' });
  // 앞선 판에서 담은 위젯에는 차트의 단위 하나만 있고, 그 단위가 틀리게 저장되어 있기도 하다
  assert.equal((await formats(ratio, { type: 'number', y: ['반품률'], format: 'krw' })).반품률, 'pct');
  assert.deepEqual(await formats('SELECT sum(amount_krw) AS 쓴돈, count(*) AS 쓴건수 FROM card_transactions', { type: 'number', y: ['쓴돈', '쓴건수'], format: 'krw' }), { 쓴돈: 'krw', 쓴건수: 'int' });
  // 이름만으로는 알 수 없는 열만 차트에 적힌 단위를 따른다
  assert.deepEqual([unitOf('num', 'days'), unitOf('int', 'krw'), unitOf('pct', 'krw'), unitOf('krw', 'pct'), unitOf('int')], ['days', 'krw', 'pct', 'krw', 'int']);
});

test('SQL을 고치면 식이 바뀐 열에는 답에서 쓰던 단위를 잇지 않는다', async () => {
  const columns: ResultColumn[] = [{ name: '법인코드', label: '법인', format: 'text' }, { name: '값', label: '반품률', format: 'pct' }, { name: '건', label: '반품 건수', format: 'int' }];
  const sql = 'SELECT r.entity_code AS 법인코드, 100.0 * sum(r.amount_krw) / 3 AS 값, count(*) AS 건 FROM sales_returns r GROUP BY 1';
  const names = (to: string): string[] => sameColumns(columns, sql, to).map((c) => c.name);
  // 조건과 띄어쓰기만 바꿨으면 모두 잇는다
  assert.deepEqual(names(sql.replace('GROUP', "WHERE r.return_date  >= '2026-01-01'\nGROUP")), ['법인코드', '값', '건']);
  const money = sql.replace('100.0 * sum(r.amount_krw) / 3', 'sum(r.amount_krw)');
  assert.deepEqual(names(money), ['법인코드', '건']);
  const r = (await a.call<SqlResult>('admin', 'POST', '/api/sql', { sql: money, scope: 'ALL', columns: sameColumns(columns, sql, money) })).json;
  assert.deepEqual(r.columns.map((c) => [c.label, c.format]), [['법인', 'text'], ['값', 'krw'], ['반품 건수', 'int']]);
  assert.equal((await a.call('admin', 'POST', '/api/sql', { sql, scope: 'ALL', columns: [{ name: '값', label: '값', format: '원' }] })).status, 400);
});

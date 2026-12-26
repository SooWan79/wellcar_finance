// 준비된 위젯이 쓰는 표와 열을 하나씩 비워 본다. 보내 주지 않은 자료를 0으로 그리거나, 안 한 일로 세어 숫자를 부풀리지 않는지 본다.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { TOPICS } from '../src/core/agent/widgets.ts';
import { TABLES } from '../src/core/dict/tables.ts';
import { descendants, entityTree } from '../src/core/scope.ts';
import { tryWidget } from '../src/core/services/boards.ts';
import { demoApp } from './helpers/demo.ts';

const a = await demoApp();
after(() => a.close());
const tree = entityTree(a.mart);
const ALL = TOPICS.flatMap((t) => t.widgets);
type Row = unknown[];
const read = async (sql: string, codes: string[]): Promise<Row[]> => (await tryWidget(a.ctx, sql, codes, false)).result.rows as Row[];
const numbers = (r: Row): number[] => r.filter((v) => typeof v === 'number');
/** 비워도 숫자가 달라지는 것이 맞는 자료와 까닭 */
const FINE = /\.approval_status$|^bank_transactions/; // 취소 여부를 모르면 뺄 것이 없다. 출금과 지급이 같은 거래인지 모르면 두 건으로 센다
async function blank(set: string, run: () => Promise<void>): Promise<void> {
  a.mart.exec('SAVEPOINT gap');
  try { a.mart.exec(set); await run(); } finally { a.mart.exec('ROLLBACK TO gap'); a.mart.exec('RELEASE gap'); }
}

test('준비된 위젯은 받지 않은 자료를 0으로 보이거나 부풀리지 않고 비워 둔다', async () => {
  let tried = 0;
  for (const scope of ['ALL', 'KR40']) {
    const codes = scope === 'ALL' ? tree.map((e) => e.entity_code) : descendants(tree, scope);
    for (const w of ALL) {
      const base = (await read(w.sql, codes)).map(numbers);
      const used = TABLES.filter((t) => t.group !== 'RESULT' && !['entities', 'holidays'].includes(t.name) && new RegExp(`\\b${t.name}\\b`).test(w.sql))
        .flatMap((t) => [t.name, ...t.columns.filter((c) => !t.key?.includes(c.name) && !c.required && new RegExp(`\\b${c.name}\\b`).test(w.sql)).map((c) => `${t.name}.${c.name}`)]);
      for (const input of used) {
        if (FINE.test(input)) continue;
        const [table, column] = input.split('.');
        await blank(column ? `UPDATE ${table} SET ${column} = NULL` : `DELETE FROM ${table}`, async () => {
          tried += 1;
          // 남은 숫자는 모두 앞에서도 한 줄에 있던 숫자여야 한다. 새 숫자는 거짓 0이거나 부풀린 값이다
          const made = (await read(w.sql, codes)).filter((r) => { const n = numbers(r); return n.length && !base.some((b) => n.every((v) => b.includes(v))); });
          assert.deepEqual(made.slice(0, 2), [], `${scope} '${w.title}'에서 ${input}를 받지 않았을 때`);
        });
      }
    }
  }
  assert.ok(tried > 150, `${tried}번`);
});

test('수금했는지 모르는 매출은 받지 못한 돈으로 세지 않고, 목록에 없는 상대의 거래는 번호로 보인다', async () => {
  const codes = tree.map((e) => e.entity_code);
  const of = (title: string): string => ALL.find((w) => w.title === title)!.sql;
  await blank("UPDATE ar_invoices SET status = NULL, collected_krw = NULL", async () => {
    assert.deepEqual(await read(of('90일 넘게 받지 못한 돈'), codes), [[null]]);
    for (const t of ['받지 못한 돈의 밀린 기간', '여신 한도에 가까운 고객']) assert.deepEqual(await read(of(t), codes), [], t);
  });
  const top = await read(of('지급이 많은 거래처'), codes);
  const first = a.mart.get<{ id: string }>('SELECT vendor_id AS id FROM vendors WHERE vendor_name = :n', { n: String(top[0][0]) })!.id;
  await blank(`DELETE FROM vendors WHERE vendor_id = '${first}'`, async () => {
    const now = await read(of('지급이 많은 거래처'), codes);
    assert.deepEqual([now.length, now[0][1]], [top.length, top[0][1]]);
    assert.equal(now[0][0], first);
  });
});

// '한 사람당 3만원 넘는 접대비', '미지급금 계정 전표', '취소된 전표', '광고비를 가장 많이 쓴 법인'처럼 장부의 쪽과 쓴 돈의 자료를 가려야 하는 질문. 숫자는 직접 쓴 SQL과 견준다
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { asking } from './helpers/ask.ts';

const app = await demoApp();
after(() => app.close());
const { ask, chain, sql, one, rowsOf, refused, again } = asking(app);

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const CARD = `card_transactions WHERE approval_status <> '취소' AND amount_krw > 0 AND date(used_at) ${Y}`;
const code = (name: string): string => `(SELECT account_code FROM accounts WHERE account_name = '${name}')`;
const books = (what: string, where: string): number => one(`SELECT ${what} FROM journal_entries j WHERE j.posting_date ${Y} AND ${where}`);
const first = async (question: string, column = '법인'): Promise<unknown> => rowsOf((await ask(question)).turn, column)[0][0];

test("'한 사람당, 한 명당, 1인당'은 참석한 사람 수로 나눈 금액에 기준을 건다", async () => {
  const each = (where: string, over: number): number => one(`SELECT count(*) FROM ${CARD} AND ${where} AND attendees > 0 AND 1.0 * amount_krw / attendees > ${over}`);
  for (const [q, where, over] of [
    ['한 사람당 3만원 넘는 접대비 건수', "purpose = '접대비'", 30000], ['한 명당 3만원 넘는 접대비 건수', "purpose = '접대비'", 30000], ['1인당 5만원 넘는 접대비 건수', "purpose = '접대비'", 50000],
    ['한 명당 5만원 넘는 식사 건수', "merchant_category = '일반음식점'", 50000], ['1인당 5만원 넘는 식대 건수', "merchant_category = '일반음식점'", 50000],
  ] as const) assert.equal(rowsOf((await ask(q)).turn, '건수')[0][0], each(where, over), q);
  assert.notEqual(each("purpose = '접대비'", 30000), one(`SELECT count(*) FROM ${CARD} AND purpose = '접대비' AND amount_krw > 30000`), '한 건의 금액으로 세어도 같은 수면 시험이 되지 않습니다');
});

test('비용이 아닌 계정은 차변과 대변을 모두 보고 나누어 보인다', async () => {
  for (const [name, what, column] of [['미지급금', 'count(*)', '전표 건수'], ['외상매입금', 'count(*)', '전표 건수'], ['보통예금', 'sum(j.amount_krw)', '전표 금액'], ['매출', 'count(*)', '전표 건수']]) {
    const { turn } = await ask(`${name} 계정 ${column}`);
    const debit = books(what, `j.account_debit = ${code(name)}`);
    const credit = books(what, `j.account_credit = ${code(name)}`);
    assert.ok(credit > 0);
    assert.deepEqual(rowsOf(turn, column, `차변 ${column}`, `대변 ${column}`)[0], [books(what, `${code(name)} IN (j.account_debit, j.account_credit)`), debit, credit], name);
    assert.match(turn.answer, /차변에 적은 전표와 대변에 적은 전표를 모두 보았습니다/, name);
  }
  const by = rowsOf((await ask('법인별 매출 계정 전표 건수')).turn, '전표 건수').reduce((n, [v]) => n + Number(v), 0);
  assert.equal(by, books('count(*)', `j.account_credit = ${code('매출')}`));
});

test('쪽을 말하면 그쪽만 보고, 비용 계정은 차변만 본다고 밝힌다', async () => {
  assert.equal(rowsOf((await ask('보통예금 대변 전표 금액')).turn, '전표 금액')[0][0], books('sum(j.amount_krw)', `j.account_credit = ${code('보통예금')}`));
  assert.equal(rowsOf((await ask('외상매입금 차변 전표 건수')).turn, '전표 건수')[0][0], books('count(*)', `j.account_debit = ${code('외상매입금')}`));
  const { turn } = await ask('소모품비 계정 전표 금액');
  assert.equal(rowsOf(turn, '전표 금액')[0][0], books('sum(j.amount_krw)', `j.account_debit = ${code('소모품비')}`));
  assert.match(turn.answer, /소모품비 계정은 차변에 적은 것만 보았습니다/);
});

test("'취소된 전표'처럼 취소를 적지 않는 자료는 전체를 답하지 않고 되묻는다", async () => {
  for (const q of ['취소된 전표 건수', '취소된 송장 건수', '취소된 매출', '취소된 지급 건수', '취소한 전표 보여줘']) refused((await ask(q)).turn);
  // 이어 물어도 카드의 취소로 옮겨 가지 않는다
  for (const [q, next] of [['전표 건수', '취소된 것만'], ['법인별 송장 건수', '취소된 것은?'], ['매출', '취소 금액은?']]) { const turn = (await chain(q, next))[1]; refused(turn); assert.match(turn.answer, /취소했는지가 적혀 있지 않아/, q); }
  for (const [q, next] of [['발주 없이 들어온 송장', '취소된 것만'], ['가장 위험한 법인은?', '취소된 것만'], ['알림 건수', '취소된 건은?']]) refused((await chain(q, next))[1]);
  const NOV = "FROM card_transactions WHERE (approval_status = '취소' OR amount_krw < 0) AND used_at LIKE '2026-11%'";
  assert.equal(rowsOf((await chain('지난달 카드 사용액', '취소된 것만'))[1], '카드 취소액')[0][0], one(`SELECT sum(abs(amount_krw)) ${NOV}`));
  assert.equal(rowsOf((await chain('지난달 카드 사용 건수', '취소 건수는?'))[1], '건수')[0][0], one(`SELECT count(*) ${NOV}`));
  assert.equal(rowsOf((await chain('올해 발주 건수', '취소된 것만'))[1], '취소된 발주 건수')[0][0], one(`SELECT count(*) FROM purchase_orders WHERE status = '취소' AND po_date ${Y}`));
  assert.equal(rowsOf((await ask('취소된 카드 사용 건수')).turn, '건수')[0][0], one(`SELECT count(*) FROM card_transactions WHERE (approval_status = '취소' OR amount_krw < 0) AND date(used_at) ${Y}`));
});

test("'광고비를 많이 쓴 법인'은 카드가 아니라 그 비용 계정의 전표에서 찾는다", async () => {
  for (const [q, account] of [['광고비를 가장 많이 쓴 법인', '광고선전비'], ['수선비를 가장 많이 쓴 법인', '수선비'], ['운반비를 가장 많이 쓴 법인', '운반비'], ['지급수수료를 많이 쓴 법인', '지급수수료']]) {
    const best = sql(`SELECT e.short_name, sum(j.amount_krw) FROM journal_entries j JOIN entities e USING (entity_code) WHERE j.posting_date ${Y} AND j.account_debit = ${code(account)} GROUP BY 1 ORDER BY 2 DESC LIMIT 1`)[0];
    assert.deepEqual(rowsOf((await ask(q)).turn, '법인', '전표 금액')[0], best, q);
  }
  const over = (n: number): string => `SELECT count(*) FROM (SELECT 1 FROM journal_entries j WHERE j.posting_date ${Y} AND j.account_debit = ${code('광고선전비')} GROUP BY j.entity_code HAVING sum(j.amount_krw) >= ${n})`;
  const { turn } = await ask('광고비를 10억 이상 쓴 법인');
  assert.equal(turn.data!.result.rows.length, one(over(1e9)));
  assert.match(turn.answer, /쓴 돈을 모두 더해 견주었습니다/);
  assert.equal(rowsOf((await ask('광고비를 쓴 법인은 몇 곳')).turn, '전표가 있는 법인 수')[0][0], one(over(0)));
  again(['광고비를 10억 이상 쓴 법인']);
});

test("'연차, 병가, 현금을 많이 쓴'은 휴가와 지급에서, 카드와 카드로 쓴 비용은 카드에서 찾는다", async () => {
  for (const kind of ['연차', '병가']) {
    const n = one(`SELECT count(*) FROM leaves l JOIN employees u USING (entity_code, emp_id) WHERE l.leave_type = '${kind}' AND l.start_date ${Y} GROUP BY u.entity_code, u.dept_code ORDER BY 1 DESC LIMIT 1`);
    assert.equal(rowsOf((await ask(`${kind}를 가장 많이 쓴 부서`)).turn, '휴가 건수')[0][0], n, kind);
  }
  assert.deepEqual(rowsOf((await ask('현금을 가장 많이 쓴 법인')).turn, '법인', '지급액')[0], sql(`SELECT e.short_name, sum(p.amount_krw) FROM payments p JOIN entities e USING (entity_code) WHERE p.method = '현금' AND date(p.paid_at) ${Y} GROUP BY 1 ORDER BY 2 DESC LIMIT 1`)[0]);
  assert.equal(await first('카드를 가장 많이 쓴 법인'), sql(`SELECT e.short_name, sum(t.amount_krw) FROM card_transactions t JOIN entities e USING (entity_code) WHERE (t.approval_status <> '취소' OR t.amount_krw < 0) AND date(t.used_at) ${Y} GROUP BY 1 ORDER BY 2 DESC LIMIT 1`)[0][0]);
  assert.ok(rowsOf((await ask('통신비를 가장 많이 쓴 부서')).turn, '카드 사용액').length > 0);
});

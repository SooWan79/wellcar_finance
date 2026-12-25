// 원천에서 받지 않은 열. 질문하기가 그것을 '비어 있다'거나 '없다'로 세지 않고, 지표와 다른 화면이 하듯 빼고 까닭을 말하는지 본다
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { asking } from './helpers/ask.ts';
import { won } from '../src/core/format.ts';

const app = await demoApp();
after(() => app.close());
const { ask, chain, sql, one, refused } = asking(app);
const run = (text: string): void => { app.mart.run(text, {}); };

const Y = "BETWEEN '2026-01-01' AND '2026-12-24'";
const USED = "coalesce(approval_status, '') <> '취소' AND amount_krw > 0";
const said = (n: number): string => n.toLocaleString('ko-KR');

test('취소 여부를 받지 않은 법인의 카드 사용도 빠뜨리지 않는다', async () => {
  run("UPDATE card_transactions SET approval_status = NULL WHERE entity_code = 'KR50'");
  const all = one(`SELECT sum(amount_krw) FROM card_transactions WHERE entity_code = 'KR50' AND date(used_at) ${Y}`);
  assert.ok(all > 0);
  assert.ok((await ask('제약 카드 사용액')).turn.answer.includes(won(all)));
  assert.deepEqual((await ask('카드 사용 건수')).turn.data!.result.rows, sql(`SELECT count(*) FROM card_transactions WHERE ${USED} AND date(used_at) ${Y}`));
});
test('영수증 칸을 받지 않은 법인은 영수증이 없다고 세지 않고 뺐다고 적는다', async () => {
  run("UPDATE card_transactions SET receipt_attached = NULL WHERE entity_code = 'KR60'");
  const n = one(`SELECT count(*) FROM card_transactions WHERE ${USED} AND receipt_attached = 0 AND entity_code <> 'KR60' AND date(used_at) ${Y}`);
  const [first, by, next] = await chain('영수증 없는 카드 사용 건수', '법인별로', '카드 사용액은?');
  assert.deepEqual(first.data!.result.rows, [[n]], first.answer);
  assert.match(first.answer, /로지스는 법인카드 사용의 영수증 첨부를 한 건도 받지 않아 뺐습니다\. 원천에 있는 값이면 데이터 연결에서 그 열을 이어 주세요\./);
  assert.ok(!by.data!.result.rows.some((r) => r.includes('로지스')), by.answer);
  // 영수증을 묻지 않으면 다시 넣는다
  const more = (await ask('법인별 카드 사용액')).turn;
  assert.ok(more.data!.result.rows.some((r) => r.includes('로지스')), more.answer);
  assert.ok(next.data, next.answer);
  const only = (await ask('로지스 영수증 없는 카드 사용 건수')).turn;
  refused(only);
  assert.match(only.answer, /^로지스에서는 법인카드 사용의 영수증 첨부를 한 건도 받지 않아 답할 수 없습니다\./);
  // 첨부율도 0%라고 하지 않는다
  refused((await ask('로지스 영수증 첨부율')).turn);
});
test('시각 없이 날짜만 받은 법인은 심야로도 심야가 아닌 것으로도 세지 않는다', async () => {
  run("UPDATE card_transactions SET used_at = substr(used_at, 1, 10) || ' 00:00:00' WHERE entity_code = 'KR40'");
  const { turn } = await ask('심야 카드 사용 건수');
  assert.deepEqual(turn.data!.result.rows, sql(`SELECT count(*) FROM card_transactions WHERE ${USED} AND entity_code <> 'KR40' AND (substr(used_at, 12, 2) >= '23' OR substr(used_at, 12, 2) < '05') AND date(used_at) ${Y}`));
  assert.match(turn.answer, /리테일은 .*사용 시각을 한 건도 받지 않아 뺐습니다/);
  refused((await ask('리테일 심야 카드 사용 내역')).turn);
  const hours = (await ask('리테일 시간대별 카드 사용 건수')).turn;
  assert.deepEqual(hours.data!.result.rows.map((r) => r[0]), ['시각 없음'], hours.answer);
});
test('수금 상태를 받지 않아도 받은 금액이 있으면 미수금을 셈한다', async () => {
  run("UPDATE ar_invoices SET status = NULL WHERE entity_code = 'KR30'");
  const left = one("SELECT sum(amount_krw - coalesce(collected_krw, 0)) FROM ar_invoices WHERE entity_code = 'KR30'");
  assert.ok((await ask('건설 미수금')).turn.answer.includes(won(left)));
  run("UPDATE ar_invoices SET collected_krw = NULL WHERE entity_code = 'KR30'");
  const { turn } = await ask('건설 미수금');
  refused(turn);
  assert.match(turn.answer, /매출채권의 수금 상태나 .*을 한 건도 받지 않아|한 건도 받지 않아 답할 수 없습니다/);
});
test('지표로 찾는 질문도 그 지표를 점검할 수 없는 법인을 뺀다', async () => {
  run("UPDATE ap_invoices SET po_no = NULL WHERE entity_code = 'KR20'");
  const { turn } = await ask('발주번호 없는 송장 건수');
  assert.deepEqual(turn.data!.result.rows, [[one("SELECT count(*) FROM ap_invoices WHERE coalesce(trim(po_no), '') = '' AND entity_code <> 'KR20'")]], turn.answer);
  assert.match(turn.answer, new RegExp(`${said(Number(turn.data!.result.rows[0][0]))}건`));
  assert.match(turn.answer, /케미칼은 매입 송장의 발주번호를 한 건도 받지 않아 뺐습니다/);
});

// 원장의 번호가 문서와 다른 모양일 때의 증빙 대사. 끝자리를 가린 카드번호, 사내 카드번호, 이름을 한 글자 잘못 읽은 가맹점
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DocDetail } from '../src/core/api/contract.ts';
import { cardTail } from '../src/core/docs/values.ts';
import { maskCard } from '../src/core/services/cards.ts';
import type { Row } from '../src/core/db/types.ts';
import { testApp } from './helpers/app.ts';
import type { TestApp } from './helpers/app.ts';

const RECEIPT = (o: Record<string, string> = {}): string => Object.entries({ 가맹점명: '솔내식당', 거래일시: '2026-12-10 19:20:15', 카드번호: '5585-20**-****-4821', 합계: '48,000원', ...o }).reduce((t, [k, v]) => `${t}\n${k}: ${v}`, '신용카드 영수증');
const USE: Row = { txn_id: 'T-1', card_id: '5585-20**-****-4821', emp_id: 'E1', used_at: '2026-12-10 19:20:15', merchant_name: '솔내식당', merchant_category: '일반음식점', amount: 48000, amount_krw: 48000, currency: 'KRW', approval_status: '승인' };

function ledger(...rows: Row[]): TestApp {
  const a = testApp();
  a.add('card_transactions', ...rows.map((r) => ({ ...USE, ...r })));
  return a;
}
async function read(a: TestApp, text: string): Promise<DocDetail> {
  const r = await a.lines('kr10', 'POST', '/api/docs', { name: 'a.txt', mime: '', data: Buffer.from(text).toString('base64') });
  assert.equal(r.events.at(-1)?.t, 'done', JSON.stringify(r));
  return r.events.at(-1).doc;
}
const tail = (d: DocDetail) => d.match?.rows.find((r) => r.key === 'card_last4');

test('카드번호의 끝 네 자리는 다 보일 때만 안다', () => {
  for (const [id, want] of [['5585-20**-****-4821', '4821'], ['5585201234564821', '4821'], ['****4821', '4821'], ['xxxx-xxxx-xxxx-4821', '4821'], ['5585-2012-3456-****', null], ['9410-61**-****-482*', null], ['CARD-0017', null], ['C17', null], ['0017', null], ['', null], [null, null]] as const) assert.equal(cardTail(id), want, String(id));
  assert.equal(maskCard('5585-2012-3456-4821'), '5585-20**-****-4821');
  assert.equal(maskCard('5585-2012-3456-****'), '5585-20**-****-****', '가운데 자리를 끝자리처럼 보이지 않는다');
  assert.equal(maskCard('CARD-0017'), 'CARD-0017');
});

test('원장이 카드 끝자리를 가렸거나 사내 번호를 쓰면 모르는 것으로 보고 잇는다', async () => {
  for (const card_id of ['5585-2012-3456-****', '9410-61**-****-482*', 'CARD-0017']) {
    // 시각까지 같은 원장, 날짜만 있는 원장
    for (const used_at of ['2026-12-10 19:20:15', '2026-12-10 00:00:00']) {
      const d = await read(ledger({ card_id, used_at }), RECEIPT());
      assert.deepEqual([d.status, d.match?.ref_id, tail(d)?.verdict, tail(d)?.erp], ['일치', 'T-1', '원장에 없음', null], `${card_id} ${used_at}`);
      assert.match(tail(d)!.note!, /알 수 없어/);
      assert.doesNotMatch(JSON.stringify(d.candidates), /끝자리가 다릅니다/);
    }
  }
  const none = await read(ledger({ card_id: null }), RECEIPT());
  assert.deepEqual([none.match?.ref_id, tail(none)?.verdict, tail(none)?.note], ['T-1', '원장에 없음', undefined]);
});

test('끝자리를 아는 원장에서는 다른 카드의 거래와 잇지 않는다', async () => {
  // 같은 날 같은 가게에서 같은 금액을 다른 카드로 썼다
  const a = ledger({ txn_id: 'T-1', card_id: '5585-20**-****-0017' }, { txn_id: 'T-2' });
  assert.equal((await read(a, RECEIPT())).match?.ref_id, 'T-2');
  const other = await read(ledger({ card_id: '5585-20**-****-0017', used_at: '2026-12-10 00:00:00' }), RECEIPT());
  assert.equal(other.match, null);
  assert.match(JSON.stringify(other.candidates), /카드 끝자리가 다릅니다/);
});

test('원장에 있는 사업자번호는 가맹점 이름을 잘못 읽었어도 없는 번호라고 하지 않는다', async () => {
  const warn = (d: DocDetail): boolean => d.findings.some((f) => /검증 숫자/.test(f.text));
  // 검증 숫자가 맞지 않는 번호. 해외 가맹점이나 가상 자료의 번호가 이렇다
  const no = '123-45-67890';
  const slip = RECEIPT({ 가맹점명: '참나무숲불', 사업자번호: no, 거래일시: '2026-12-15 12:10', 합계: '31,000원' });
  assert.ok(warn(await read(ledger(), slip)), '원장에도 없으면 알려 준다');
  for (const merchant_biz_no of [no, no.replace(/-/g, '')]) {
    const d = await read(ledger({ txn_id: 'T-9', merchant_name: '참나무숯불', merchant_biz_no, used_at: '2026-11-02 12:30:00', amount: 52000, amount_krw: 52000 }), slip);
    assert.deepEqual([d.status, warn(d)], ['원장 없음', false], merchant_biz_no);
  }
  // 볼 수 없는 법인의 번호는 드러나지 않는다
  assert.ok(warn(await read(ledger({ entity_code: 'KR30', txn_id: 'T-9', merchant_name: '참나무숯불', merchant_biz_no: no }), slip)));
  // 거래처도 번호로 찾는다. 원장에는 줄표 없이 적기도 한다
  const a = ledger();
  a.add('vendors', { vendor_id: 'V1', vendor_name: '다솜부품', biz_no: '1234567890', status: '정상' });
  a.add('ap_invoices', { invoice_id: 'AP1', vendor_id: 'V1', vendor_invoice_no: 'TI-1', invoice_date: '2026-12-05', posting_date: '2026-12-06', supply_amount: 1000000, vat_amount: 100000, amount: 1100000, amount_krw: 1100000, currency: 'KRW' });
  const tax = await read(a, `전자세금계산서\n공급자 상호: 다슴브품\n사업자번호: ${no}\n작성일자: 2026-12-05\n공급가액: 1,000,000\n세액: 100,000\n합계금액: 1,100,000`);
  assert.deepEqual([tax.candidates[0]?.ref_id, warn(tax)], ['AP1', false]);
  assert.match(tax.candidates[0].reasons.join(), /사업자번호가 같습니다/);
});

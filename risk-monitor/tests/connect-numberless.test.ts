// 번호가 없거나 금액이 두 열로 나뉜 자료(은행 입출금, 지급대장, 카드 이용내역)와 연, 월, 일의 순서가 적히지 않은 날짜
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.ts';
import { feed } from './helpers/files.ts';
import { dateOrder } from '../src/core/connect/parse.ts';
import { checkMapping } from '../src/core/services/connectors.ts';

const BANK = `거래일시,적요,의뢰인/수취인,출금액,입금액,거래후잔액,거래점
2026-12-01 09:10:11,이체,한빛정밀,"1,000",,"99,000",본점
2026-12-01 09:10:11,이체,한빛정밀,"1,000",,"98,000",본점
2026-12-02 14:00:00,입금,가람상사,0,"5,000","103,000",본점
2026-12-03 23:40:00,이체,대성부품,"2,000",0,"101,000",인터넷`;

test('은행 입출금은 카드로 읽지 않고, 출금액과 입금액 두 열에서 금액과 방향을 읽는다', async () => {
  for (const name of ['국민은행_202612', '입출금내역', '거래내역']) {
    const r = await feed(fixture(), { [name]: BANK });
    assert.deepEqual(r.mappings.map((m) => m.target), ['bank_transactions'], name);
    assert.deepEqual(r.all('SELECT direction AS d, count(*) AS n, sum(amount_krw) AS s FROM bank_transactions GROUP BY 1 ORDER BY 1'), [{ d: '입금', n: 1, s: 5000 }, { d: '출금', n: 3, s: 4000 }]);
  }
});

test('지어 붙인 번호는 다시 올려도 같고, 똑같은 두 건은 둘 다 남는다', async () => {
  const f = fixture();
  const ids = 'SELECT txn_id AS id, amount_krw AS n FROM bank_transactions ORDER BY txn_at, txn_id';
  const first = await feed(f, { 입출금내역: BANK });
  const kept = first.all<{ id: string; n: number }>(ids);
  assert.equal(kept.length, 4);
  assert.match(kept[0].id, /^20261201-[2-9A-HJ-NP-Z]{7}$/);
  assert.equal(kept[1].id, `${kept[0].id}-2`);
  assert.deepEqual(first.said('번호').map((x) => x[0]), ['통과']);
  // 금액을 적는 모양이 달라지거나 뒤에 새 거래가 붙어도 앞의 번호는 그대로다
  const again = await feed(f, { 입출금내역: `${BANK.replaceAll('"1,000"', '1000').replace('"5,000"', '5000.0')}\n2026-12-04 10:00:00,이체,누리포장,300,,,본점` });
  assert.deepEqual(again.all<{ id: string }>(ids).map((r) => r.id).slice(0, 4), kept.map((r) => r.id));
  assert.equal(again.all(ids).length, 5);
});

test('번호가 없는 지급대장과 카드 이용내역도 받고, 다른 표가 가리키는 번호는 짓지 않는다', async () => {
  const pay = await feed(fixture(), { 지급대장: '지급일자,거래처명,예금주,입금은행,입금계좌,지급금액,적요\n2026-12-01,한빛정밀,한빛정밀,한빛은행,110-1,1000,자재\n2026-12-02,대성부품,대성부품,가람은행,220-2,2000,용역\n합계,,,,,3000,' });
  assert.deepEqual([pay.out.status, pay.all('SELECT count(*) AS n, sum(amount_krw) AS s FROM payments')], ['완료', [{ n: 2, s: 3000 }]]);
  assert.deepEqual(pay.said('건수'), [['통과', '원천 3건 가운데 2건을 넣었습니다. 합계 줄 1건(적힌 금액 3,000원)은 뺐습니다.']]);
  const card = await feed(fixture(), { 카드이용내역: '카드번호,이용일자,이용시간,가맹점명,이용금액\n5310-1,20261201,121530,한밭식당,10000\n5310-1,20261201,121530,한밭식당,10000\n5310-2,20261202,233000,달빛주점,470000' });
  assert.deepEqual(card.all('SELECT used_at AS t, count(DISTINCT txn_id) AS n FROM card_transactions GROUP BY 1 ORDER BY 1'), [{ t: '2026-12-01 12:15:30', n: 2 }, { t: '2026-12-02 23:30:00', n: 1 }]);
  const po = await feed(fixture(), { 발주내역: '발주일자,거래처코드,품목코드,수량,단가,발주금액\n2026-12-01,V1,M1,1,1000,1000\n2026-12-02,V1,M2,1,2000,2000' });
  assert.deepEqual(po.mappings.map((m) => m.target), []);

  // 새것만 더할 때는 번호를 짓는 데 쓴 열로만 가려낼 수 있다
  const m = { ...pay.of('payments')!, mode: 'append' as const };
  assert.throws(() => checkMapping({ ...m, watermarkColumn: '적요' }), /번호를 짓는 데 쓴 열\(지급일자, /);
  checkMapping({ ...m, watermarkColumn: '지급일자' });
});

test('전표번호와 송장번호가 함께 있으면 우리 번호와 거래처 번호로 나눠 잇는다', async () => {
  for (const [ours, theirs, who] of [['전표번호', '송장번호', '거래처코드'], ['송장전표번호', '공급자송장번호', '공급처코드'], ['전표번호', '세금계산서번호', '매입처코드'], ['매입전표번호', '송장번호', '구매처코드']]) {
    const r = await feed(fixture(), { 매입송장: `${ours},${who},${theirs},작성일자,금액\nAP1,V1,INV-7,2026-12-01,1000\nAP2,V1,INV-7,2026-12-02,1000` });
    const c = r.cols('ap_invoices');
    assert.deepEqual([c.invoice_id, c.vendor_id, c.vendor_invoice_no, r.out.status], [ours, who, theirs, '완료'], ours);
  }
  // 송장번호 하나뿐이면 그것이 우리 번호다
  assert.equal((await feed(fixture(), { 매입송장: '송장번호,거래처코드,작성일자,금액\nI1,V1,2026-12-01,1000' })).cols('ap_invoices').invoice_id, '송장번호');
});

test('연, 월, 일의 순서는 줄마다가 아니라 열마다 하나로 정한다', async () => {
  // 13을 넘는 값이 하나라도 있으면 분명하다
  assert.deepEqual(dateOrder(['12/01/2026', '12/24/2026'], 'KR'), { order: 'mdy', sure: true });
  assert.deepEqual(dateOrder(['01/12/2026', '24/12/2026'], 'US'), { order: 'dmy', sure: true });
  // 분명하지 않으면 나라의 쓰임을 따르고 확인받는다
  assert.deepEqual([dateOrder(['12/01/2026', '12/02/2026'], 'US'), dateOrder(['12/01/2026', '12/02/2026'], 'DE')], [{ order: 'mdy', sure: false }, { order: 'dmy', sure: false }]);

  const days = (f: string[]): string => `지급번호,지급일자,예금주,지급금액\n${f.map((d, i) => `P${i},${d},한빛정밀,1000`).join('\n')}`;
  const month = 'SELECT substr(paid_at, 1, 7) AS m, count(*) AS n FROM payments GROUP BY 1';
  const sure = await feed(fixture(), { 지급내역: days(['12/01/2026', '12/02/2026', '12/11/2026', '12/23/2026']) });
  assert.deepEqual([sure.out.status, sure.all(month)], ['완료', [{ m: '2026-12', n: 4 }]]);
  const guess = await feed(fixture(), { 지급내역: days(['12/01/2026', '12/02/2026', '12/03/2026']) }, { country: 'US' });
  assert.deepEqual([guess.out.status, guess.all(month), (guess.of('payments')!.columns.paid_at.confidence ?? 100) < 80], ['주의', [{ m: '2026-12', n: 3 }], true]);
  assert.match(guess.said('날짜 순서')[0][1], /월, 일, 연도/);
  // 짐작해 둔 순서는 다음 자료에서 분명해지면 고쳐 읽고, 사람이 고른 순서는 바꾸지 않는다
  const m = guess.of('payments')!;
  const clear = await feed(fixture(), { 지급내역: days(['01/12/2026', '24/12/2026']) }, { country: 'US', mappings: [m] });
  assert.deepEqual([clear.out.status, clear.all(month)], ['완료', [{ m: '2026-12', n: 2 }]]);
  const fixed = await feed(fixture(), { 지급내역: days(['12/01/2026', '12/02/2026', '12/03/2026']) }, { country: 'US', mappings: [{ ...m, columns: { ...m.columns, paid_at: { from: ['지급일자'], transform: 'datetime', order: 'dmy' } } }] });
  assert.deepEqual([fixed.out.status, fixed.all(month)], ['완료', [{ m: '2026-01', n: 1 }, { m: '2026-02', n: 1 }, { m: '2026-03', n: 1 }]]);
});

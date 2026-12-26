// 칸에 적힌 값을 회사마다 다르게 적어도 바르게 읽는지: 시각, 요일, 통화 이름, 외화와 원화, 금액 단위, 합친 칸, 합계 줄, 따옴표, 머리글
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currencyOf } from '../src/core/connect/fx.ts';
import { parseCsv, readFiles } from '../src/core/connect/files.ts';
import { dotsOf, endsTotal, markOf, onlyTotal, parseClock, parseDate, parseDateTime, parseNumber } from '../src/core/connect/parse.ts';
import { fixture } from './helpers/fixture.ts';
import { feed, xlsx } from './helpers/files.ts';

const rates = () => { const f = fixture(); f.add('fx_rates', { month: '2026-12', currency: 'USD', rate_krw: 1400 }); return f; };
const TIMES = 'SELECT substr(used_at, 12) AS t FROM card_transactions ORDER BY txn_id';

test('시각을 숫자로 적으면 앞의 0이 지워져도 바르게 읽고, 시분인지 시분초인지는 열 전체를 보고 정한다', async () => {
  assert.deepEqual([parseClock(22005, 'hms'), parseClock('930', 'hm'), parseClock(7, 'hm'), parseClock('오후 2:05'), parseClock('14시 5분'), parseClock('9:05:07'), parseClock(0.5), parseClock('99:10'), parseClock('')], ['02:20:05', '09:30:00', '00:07:00', '14:05:00', '14:05:00', '09:05:07', '12:00:00', undefined, null]);
  const card = async (times: (string | number)[]) => {
    const r = await feed(fixture(), { 카드이용내역: `승인번호,카드번호,이용일자,이용시간,가맹점명,이용금액\n${times.map((t, i) => `T${i},5310-1,2026-12-0${i + 1},${t},한밭식당,10000`).join('\n')}` });
    assert.equal(r.cols('card_transactions').used_at, '이용일자+이용시간');
    return { t: r.all<{ t: string }>(TIMES).map((x) => x.t), r };
  };
  // 엑셀이 '002005'를 2005로 바꿔 둔 파일. 같은 열에 여섯 자리가 있으니 20시 5분이 아니라 0시 20분 5초다
  assert.deepEqual((await card([2005, 133045, 91500])).t, ['00:20:05', '13:30:45', '09:15:00']);
  assert.deepEqual((await card([5, 930, 2350])).t, ['00:05:00', '09:30:00', '23:50:00']);
  assert.deepEqual((await card(['14시 5분', '오전 1:10', '23:50'])).t, ['14:05:00', '01:10:00', '23:50:00']);
  // 시각 하나를 못 읽어도 그 거래는 넣고 알린다
  const { t, r } = await card(['093000', '101500', '236190']);
  assert.deepEqual([t, r.out.status, r.wrong], [['09:30:00', '10:15:00', '00:00:00'], '주의', ["주의 값 읽기: 사용 일시의 시각을 읽지 못해 날짜만 넣었습니다. 1건이며 예를 들면 '236190'입니다."]]);
});

test('요일을 붙인 날짜, 역슬래시로 보이는 원화 기호, 시차를 줄여 적은 값을 읽는다', () => {
  assert.deepEqual(['2026-11-02(월)', '2026.11.02 (월)', '2026년 11월 2일 월요일', 'Mon 2026-11-02'].map((v) => parseDate(v)), ['2026-11-02', '2026-11-02', '2026-11-02', undefined]);
  assert.equal(parseDateTime('2026-11-01(일) 오후 3:20'), '2026-11-01 15:20:00');
  assert.equal(parseDate('2026-11-02 월급'), undefined);
  assert.deepEqual([parseNumber('\\1,000'), parseNumber('₩1,000')], [1000, 1000]);
  // 시차를 '+00'으로 줄여 적은 일시를 날짜만 남기면 그날의 거래가 다음 수집에서 모두 빠진다
  assert.deepEqual([markOf('2026-12-10 09:30:00+00'), markOf('2026-12-10')], ['2026-12-10 09:30:00+00', '2026-12-10']);
});

test('날짜가 적힌 일계, 월계, 소계 줄은 번호가 없는 자료에서도 거래로 세지 않는다', async () => {
  for (const v of ['일계', '월 계', '11월 01일 계', '3건 합계', '2026-11-01 소계', '[일 계]']) assert.ok(endsTotal(v), v);
  for (const v of ['통계', '회계', '설계', '3건 계약', '총계정원장 입력', '체계']) assert.ok(!endsTotal(v), v);
  assert.deepEqual(['일계', '11월 01일 계', 'Total', '12월 합계'].map(onlyTotal), [true, true, false, false]);

  const head = '지급일자,거래처명,예금주,입금계좌,지급금액,적요';
  const rows = ['2026-12-01,한빛정밀,한빛정밀,110-1,1000,자재', '2026-12-01,대성부품,대성부품,110-2,2000,설계 용역'];
  for (const total of ['2026-12-01,,,,3000,일계', '2026-12-01,일계,,,3000,', '2026-12-01,,,,3000,12월 1일 계', '2026-12-01,,,,3000,일일 지급 합계', '2026-12-01 소계,,,,3000,']) {
    const r = await feed(fixture(), { 지급대장: [head, ...rows, total].join('\n') });
    assert.deepEqual([r.out.status, r.all('SELECT count(*) AS n, sum(amount_krw) AS s FROM payments')], ['완료', [{ n: 2, s: 3000 }]], total);
  }
  // 상대가 적힌 줄의 적요가 '12월 합계'나 'Total'로 끝나면 거래다
  const kept = await feed(fixture(), { 지급대장: [head, ...rows, '2026-12-02,한빛정밀,한빛정밀,110-1,500,12월 합계', '2026-12-03,Total,Total,110-9,700,주유'].join('\n') });
  assert.deepEqual(kept.all('SELECT count(*) AS n, sum(amount_krw) AS s FROM payments'), [{ n: 4, s: 4200 }]);
  // 번호가 적힌 줄은 적요에 무엇이 적혀 있어도 거래다
  const numbered = await feed(fixture(), { 지급내역: `지급번호,${head}\nP1,${rows[0]}\nP2,2026-12-05,한빛정밀,한빛정밀,110-1,900,소계\n,2026-12-05,,,,1900,일계` });
  assert.deepEqual([numbered.out.status, numbered.all('SELECT payment_id AS id, amount_krw AS a FROM payments ORDER BY 1')], ['완료', [{ id: 'P1', a: 1000 }, { id: 'P2', a: 900 }]]);
});

test('통화를 우리말이나 기호로 적어도 코드로 읽고, 비어 있으면 이 법인의 통화로 본다', async () => {
  assert.deepEqual(['원', '원화', '미국달러', '달러', 'US$', 'RMB', '일본 JPY (100엔)', 'USD 미국 달러', '유로', '포인트'].map((v) => currencyOf(v)?.code), ['KRW', 'KRW', 'USD', 'USD', 'USD', 'CNY', 'JPY', 'USD', 'EUR', '포인트']);
  assert.equal(currencyOf('JPY(100)')?.unit, 100);
  const r = await feed(rates(), { 카드이용내역: '승인번호,카드번호,이용일자,가맹점명,승인금액,통화\nT1,5310-1,2026-12-01,한밭식당,10000,원\nT2,5310-1,2026-12-02,SKY HOTEL,100,미국달러\nT3,5310-1,2026-12-03,한밭식당,7000,' });
  assert.deepEqual(r.all('SELECT currency AS c, amount_krw AS k FROM card_transactions ORDER BY txn_id'), [{ c: 'KRW', k: 10000 }, { c: 'USD', k: 140000 }, { c: 'KRW', k: 7000 }]);
});

test('현지 금액을 따로 적은 자료에서는 나머지 금액을 원화로 읽고 환율을 곱하지 않는다', async () => {
  const line = (won: string, abroad: string) => `T1,5310-1,2026-12-01,한밭식당,${won},KRW,${abroad === 'x' ? '' : '0'}\nT2,5310-1,2026-12-02,SKY HOTEL,139000,USD,100`;
  for (const [own, code, there] of [['승인금액(원)', '통화코드', '현지금액'], ['이용금액', '현지통화', '현지금액'], ['이용금액', '통화', '외화금액'], ['이용금액(원화)', '통화', '이용금액(외화)']]) {
    const r = await feed(rates(), { 카드이용내역: `승인번호,카드번호,이용일자,가맹점명,${own},${code},${there}\n${line('10000', 'x')}` });
    assert.deepEqual([r.out.status, r.all('SELECT currency AS c, amount AS a, amount_krw AS k FROM card_transactions ORDER BY txn_id')], ['완료', [{ c: 'KRW', a: 10000, k: 10000 }, { c: 'USD', a: 100, k: 139000 }]], own + there);
  }
  const ap = await feed(rates(), { 매입내역: '매입일자,전표번호,거래처코드,거래처명,통화,외화금액,합계금액\n2026-12-01,A1,V1,한빛정밀,KRW,,110000\n2026-12-02,A2,V2,SKY PARTS,USD,100,139000' });
  assert.deepEqual(ap.all('SELECT currency AS c, amount AS a, amount_krw AS k FROM ap_invoices ORDER BY invoice_id'), [{ c: 'KRW', a: 110000, k: 110000 }, { c: 'USD', a: 100, k: 139000 }]);
  // 통화만 적고 금액에는 원이라고 적었으면 현지 금액은 모르는 것이다
  const only = await feed(rates(), { 카드이용내역: `승인번호,카드번호,이용일자,가맹점명,승인금액(원),통화\nT2,5310-1,2026-12-02,SKY HOTEL,139000,USD` });
  assert.deepEqual(only.all('SELECT currency AS c, amount AS a, amount_krw AS k FROM card_transactions'), [{ c: 'USD', a: null, k: 139000 }]);
  // 현지 금액이 없으면 통화의 금액이다
  const plain = await feed(rates(), { 카드이용내역: '승인번호,카드번호,이용일자,가맹점명,승인금액,통화\nT2,5310-1,2026-12-02,SKY HOTEL,100,USD' });
  assert.deepEqual(plain.all('SELECT amount AS a, amount_krw AS k FROM card_transactions'), [{ a: 100, k: 140000 }]);
});

test("표 위에 '(단위: 천원)'이라고 적혀 있으면 금액에 곱하고, 파일마다 단위가 다르면 멈춘다", async () => {
  const body = (unit: string, no: string, amount: number) => `지급 내역\n${unit}\n지급일자,지급번호,거래처코드,지급금액,비고\n2026-12-01,${no}1,V1,${amount},자재\n2026-12-02,${no}2,V2,${amount},자재`;
  for (const unit of ['(단위: 천원)', '단위 : 천원', '[단위 천 원]', '"(Unit: KRW 1,000)"', '(in thousands)']) {
    const r = await feed(fixture(), { 지급내역: body(unit, 'P', 500) });
    assert.deepEqual([r.out.status, r.all('SELECT sum(amount_krw) AS s FROM payments'), r.said('금액 단위')[0]?.[0]], ['완료', [{ s: 1_000_000 }], '통과'], unit);
  }
  const won = await feed(fixture(), { 지급내역: body('(단위: 원)', 'P', 500) });
  assert.deepEqual([won.all('SELECT sum(amount_krw) AS s FROM payments'), won.said('금액 단위')], [[{ s: 1000 }], []]);
  // 열 이름에 원이라고 적었으면 열 이름을 따른다
  const own = await feed(fixture(), { 지급내역: body('(단위: 천원)', 'P', 500).replace('지급금액', '지급금액(원)') });
  assert.deepEqual(own.all('SELECT sum(amount_krw) AS s FROM payments'), [{ s: 1000 }]);
  const mixed = await feed(fixture(), { 지급내역_11월: body('(단위: 천원)', 'P', 500), 지급내역_12월: body('', 'Q', 500000) });
  assert.equal(mixed.out.status, '실패');
  assert.match(mixed.out.error!, /파일마다 금액 단위가 다릅니다\. '지급내역_11월'은 1,000 단위인데 '지급내역_12월'은 단위가 적혀 있지 않습니다/);
  // 사람이 단위를 지우면 넣되 알린다
  const m = won.of('payments')!;
  const bare = await feed(fixture(), { 지급내역: body('(단위: 천원)', 'P', 500) }, { mappings: [m] });
  assert.deepEqual([bare.out.status, bare.said('금액 단위')[0]?.[0]], ['주의', '주의']);
});

test('위아래로 합친 칸은 아랫줄에도 넣되, 합친 금액은 되풀이하지 않는다', async () => {
  const data = xlsx({ 지급대장: { rows: [['지급일', '거래처', '적요', '지급금액', '이체금액'], ['2026-12-01', '한빛정밀', '자재', 1000, 1500], [null, null, '운임', 500, null], ['2026-12-02', '대성부품', '용역', 700, 700], [null, null, null, 2200, null]], merge: ['A2:A3', 'B2:B3', 'E2:E3', 'A1:A1'] } });
  const [t] = await readFiles([{ name: '지급대장.xlsx', data }]);
  assert.deepEqual(t.rows.map((r) => [r.지급일, r.거래처, r.이체금액]), [['2026-12-01', '한빛정밀', 1500], ['2026-12-01', '한빛정밀', null], ['2026-12-02', '대성부품', 700], [null, null, null]]);
  const r = await feed(fixture(), { 지급대장: data });
  assert.deepEqual(r.all('SELECT substr(paid_at, 1, 10) AS d, payee_name AS p, count(*) AS n FROM payments GROUP BY 1, 2 ORDER BY 1'), [{ d: '2026-12-01', p: '한빛정밀', n: 2 }, { d: '2026-12-02', p: '대성부품', n: 1 }]);
});

test('닫지 않은 따옴표는 글자로 읽어 그 뒤의 행을 잃지 않는다', () => {
  assert.deepEqual(parseCsv('a,b\n"5인치 배관,1\nx,2\ny,3'), [['a', 'b'], ['"5인치 배관', '1'], ['x', '2'], ['y', '3']]);
  assert.deepEqual(parseCsv('a,b\n"5인치 배관,1\n3" 밸브,2\ny,3'), [['a', 'b'], ['"5인치 배관', '1'], ['3" 밸브', '2'], ['y', '3']]);
  assert.deepEqual(parseCsv('a,b\n"두 줄\n짜리","1,000"\ny,3'), [['a', 'b'], ['두 줄\n짜리', '1,000'], ['y', '3']]);
});

test('표만큼 넓은 안내 줄이 위에 있어도 열 이름이 적힌 줄을 머리글로 본다', async () => {
  const bank = await feed(fixture(), { 거래내역: '예금주,(주)누리상사,예금종류,보통예금,통화,KRW,\n계좌번호,110-222-333444,조회기간,2026-12-01 ~ 2026-12-31,,,\n거래일시,적요,출금액,입금액,잔액,내용,거래점\n2026-12-01 08:00:07,이체,1000,0,9000,한빛정밀,본점\n2026-12-02 08:00:07,이체,0,500,9500,대성부품,본점' });
  assert.deepEqual(bank.all('SELECT direction AS d, amount_krw AS a, counterparty_name AS c FROM bank_transactions ORDER BY txn_at'), [{ d: '출금', a: 1000, c: '한빛정밀' }, { d: '입금', a: 500, c: '대성부품' }]);
  // 글자뿐인 첫 자료를 머리글로 바꿔 보지 않는다
  const [t] = await readFiles([{ name: '명부.csv', data: Buffer.from('이름,직급,부서\n김지후,과장,재경팀\n박서연,대리,구매팀') }]);
  assert.deepEqual([t.columns.map((c) => c.name), t.rows.length], [['이름', '직급', '부서'], 2]);
});

test("'거래처' 칸에 이름을 적은 작은 회사의 지급대장도 저절로 맞춘다", async () => {
  const r = await feed(fixture(), { 지급대장: '지급일,거래처,지급금액,지급방법\n2026-12-01(화),한빛정밀,1000,계좌이체\n2026-12-02(수),대성부품,2000,계좌이체' });
  assert.deepEqual([r.out.status, r.all('SELECT payee_name AS p, amount_krw AS a FROM payments ORDER BY paid_at')], ['완료', [{ p: '한빛정밀', a: 1000 }, { p: '대성부품', a: 2000 }]]);
});

// ───── 점으로 나눈 천 단위 ─────

const dong = (rows: string[]): string => ['지급번호,지급일자,거래처코드,거래처명,지급금액,통화', ...rows].join('\n');
const paid = (r: Awaited<ReturnType<typeof feed>>) => r.all<{ payment_id: string; amount: number }>('SELECT payment_id, amount FROM payments ORDER BY payment_id').map((x) => [x.payment_id, x.amount]);

test('천 단위를 점으로 나눈 자료는 열마다 하나로 읽어, 백만이 안 되는 거래만 천분의 일로 줄지 않는다', async () => {
  assert.equal(dotsOf(['203.237.000', '461.000', '85.000']), 'sure');
  assert.equal(dotsOf(['1.234,56', '234,50', '1.000']), 'sure');
  assert.equal(dotsOf(['461.000', '-85.000', '₫ 120.000']), 'maybe');
  assert.equal(dotsOf(['461.000', '1234.5']), undefined);
  // 쉼표가 천 단위면 점은 소수점이다
  assert.equal(dotsOf(['1,234,000', '12.500']), undefined);
  assert.equal(dotsOf(['0.500', '1.250']), undefined);

  const f = fixture();
  f.add('fx_rates', { month: '2026-11', currency: 'VND', rate_krw: 0.054 });
  const r = await feed(f, { 지급내역: dong(['PV-01,2026-11-03,V001,Tan Phu,203.237.000,VND', 'PV-02,2026-11-04,V002,Hoa Binh,461.000,VND', 'PV-03,2026-11-05,V003,An Khang,-85.500,VND']) }, { country: 'VN' });
  assert.deepEqual(paid(r), [['PV-01', 203237000], ['PV-02', 461000], ['PV-03', -85500]]);
  assert.match(String(r.said('숫자의 점')), /^통과,.*천 단위를 나눈 것으로 읽었습니다/);
});

test('백만이 안 되는 거래만 있는 달의 파일은 다른 달의 파일을 보고 점의 뜻을 안다', async () => {
  const f = fixture();
  f.add('fx_rates', { month: '2026-10', currency: 'VND', rate_krw: 0.054 }, { month: '2026-11', currency: 'VND', rate_krw: 0.054 });
  const r = await feed(f, {
    '지급내역 10월': dong(['PV-01,2026-10-03,V001,Tan Phu,461.000,VND', 'PV-02,2026-10-14,V002,Hoa Binh,85.500,VND']),
    '지급내역 11월': dong(['PV-03,2026-11-03,V001,Tan Phu,12.461.000,VND', 'PV-04,2026-11-14,V002,Hoa Binh,85.500,VND']),
  });
  assert.deepEqual(paid(r), [['PV-01', 461000], ['PV-02', 85500], ['PV-03', 12461000], ['PV-04', 85500]]);
  assert.deepEqual(r.said('숫자의 점').map(([s]) => s), ['통과']);
});

test("값이 모두 '500.000'처럼 적혀 어느 쪽인지 모르면 금액은 천 단위로 읽고 알리며, 사람이 고르면 그대로 읽는다", async () => {
  const f = fixture();
  const text = { 지급내역: dong(['PV-01,2026-11-03,V001,Tan Phu,461.000,KRW', 'PV-02,2026-11-04,V002,Hoa Binh,85.500,KRW']) };
  const r = await feed(f, text);
  assert.deepEqual(paid(r), [['PV-01', 461000], ['PV-02', 85500]]);
  assert.match(String(r.said('숫자의 점')), /^주의,.*천 단위인지 소수점인지 값만 봐서는 알 수 없습니다\. 천 단위를 나눈 점으로 읽었습니다/);
  const said = (dots: 'group' | 'decimal') => r.mappings.map((m) => ({ ...m, columns: Object.fromEntries(Object.entries(m.columns).map(([k, x]) => [k, /amount/.test(k) ? { ...x, dots } : x])) }));
  const g = fixture();
  const dec = await feed(g, text, { mappings: said('decimal') });
  assert.deepEqual(paid(dec), [['PV-01', 461], ['PV-02', 85.5]]);
  assert.deepEqual(dec.said('숫자의 점'), []);
  const h = fixture();
  const group = await feed(h, text, { mappings: said('group') });
  assert.deepEqual(paid(group), [['PV-01', 461000], ['PV-02', 85500]]);
  assert.deepEqual(group.said('숫자의 점').map(([s]) => s), ['통과']);
});

test('수량의 점은 국내 자료에서 소수점으로 읽고, 차변과 대변이 줄로 나뉜 분개장의 금액도 점을 뺀다', async () => {
  const f = fixture();
  const r = await feed(f, { 입고내역: '입고번호,입고일자,발주번호,품목코드,입고수량\nGR-1,2026-11-03,PO-1,IT-1,12.500\nGR-2,2026-11-04,PO-2,IT-2,3.250' });
  assert.deepEqual(r.all<{ qty: number }>('SELECT qty FROM goods_receipts ORDER BY gr_no').map((x) => x.qty), [12.5, 3.25]);
  assert.match(String(r.said('숫자의 점')), /^주의,.*소수점으로 읽었습니다/);

  const g = fixture();
  const j = await feed(g, { 분개장: `전표번호,전표일자,계정코드,계정명,차변금액,대변금액,적요
    1,2026-11-03,8110,복리후생비,850.000,,간식
    1,2026-11-03,1030,보통예금,,850.000,간식
    2,2026-11-04,1460,상품,12.850.000,,매입
    2,2026-11-04,2510,외상매입금,,12.850.000,매입` }, { country: 'VN' });
  assert.deepEqual(j.all<{ n: string; a: number }>('SELECT je_no AS n, amount_krw AS a FROM journal_entries ORDER BY je_no').map((x) => x.a), [850000, 12850000]);
});

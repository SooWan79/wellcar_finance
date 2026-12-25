import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateTimeKo, dec, int, josa, pct, show, whenKo, won, wonShort } from '../src/core/format.ts';

test('조사는 우리말, 숫자, 약자, 외국 이름의 받침을 따른다', () => {
  const is = (w: string, want: string, a = '이', b = '가') => assert.equal(josa(w, a, b), w + want);
  is('법인', '이'); is('거래처', '가'); is('(주)타래온토건', '이'); is('새별상사(주)', '가');
  is('Lý Minh Trang', '이'); is('Đặng Hữu Vân', '이'); is('Jonas Tiedemann', '이'); is('Copper Basin Wholesale Inc.', '가'); is('Mosella Technik GmbH', '가'); is('Suzhou Haosheng Machinery Co., Ltd.', '가');
  is('IT', '가'); is('HR', '이'); is('ERP', '가'); is('Pool', '이'); is('100', '이'); is('24', '가');
  is('울산', '으로', '으로', '로'); is('서울', '로', '으로', '로'); is('Công ty TNHH Linh kiện Xuân Mai Phát', '으로', '으로', '로'); is('Pool', '로', '으로', '로');
});

test('원장의 0시 정각은 시각을 모르는 것이라 날짜만 적고, 예약한 때는 자정이라도 시각까지 적는다', () => {
  assert.equal(dateTimeKo('2026-12-03 00:00:00', '2026-12-24'), '12월 3일');
  assert.equal(show('2026-12-03 00:00:00', 'datetime'), '2026-12-03');
  assert.equal(dateTimeKo('2026-12-03 00:30:00', '2026-12-24'), '12월 3일 00:30');
  assert.equal(show('2026-12-03 23:41:05', 'datetime'), '2026-12-03 23:41');
  assert.equal(whenKo('2026-12-25 00:00:00', '2026-12-24'), '12월 25일 00:00');
});

test('금액은 억과 만 단위로 읽힌다', () => {
  assert.equal(won(382_000_000), '3억 8,200만 원');
  assert.equal(won(63_000), '63,000원');
  assert.equal(won(0), '0원');
  assert.match(wonShort(45_400_000_000), /^454억/);
});

test('반올림으로 다음 단위가 되면 단위를 올리고, 0에 가까운 음수에 빼기 표시를 하지 않는다', () => {
  assert.equal(won(1_999_996_000_000), '2조 원');
  assert.equal(won(999_999_999_999), '1조 원');
  assert.equal(won(999_999_990_000), '9,999억 9,999만 원');
  assert.equal(won(1_234_500_000_000), '1조 2,345억 원');
  assert.equal(won(199_999_999), '2억 원');
  assert.equal(won(99_996_000), '1억 원');
  assert.equal(won(-99_996_000), '-1억 원');
  assert.equal(won(94_000), '94,000원');
  assert.equal(won(90_000), '9만 원');
  assert.equal(won(-0.2), '0원');
  assert.equal(wonShort(99_995_000), '1억');
  assert.equal(wonShort(-99_999_999), '-1억');
  assert.equal(wonShort(999_996_000_000), '1조');
  assert.equal(wonShort(380_000_000), '3.8억');
  assert.equal(wonShort(2_140_000), '214만');
  assert.equal(wonShort(12_345_600_000_000), '12.3조');
  assert.equal(wonShort(-0.2), '0');
  assert.equal(pct(-0.04), '0%'); assert.equal(dec(-0.04), '0'); assert.equal(int(-0.4), '0');
});

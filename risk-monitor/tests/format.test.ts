import { test } from 'node:test';
import assert from 'node:assert/strict';
import { josa, won, wonShort } from '../src/core/format.ts';

test('조사는 우리말, 숫자, 약자, 외국 이름의 받침을 따른다', () => {
  const is = (w: string, want: string, a = '이', b = '가') => assert.equal(josa(w, a, b), w + want);
  is('법인', '이'); is('거래처', '가'); is('(주)타래온토건', '이'); is('새별상사(주)', '가');
  is('Lý Minh Trang', '이'); is('Đặng Hữu Vân', '이'); is('Jonas Tiedemann', '이'); is('Copper Basin Wholesale Inc.', '가'); is('Mosella Technik GmbH', '가'); is('Suzhou Haosheng Machinery Co., Ltd.', '가');
  is('IT', '가'); is('HR', '이'); is('ERP', '가'); is('Pool', '이'); is('100', '이'); is('24', '가');
  is('울산', '으로', '으로', '로'); is('서울', '로', '으로', '로'); is('Công ty TNHH Linh kiện Xuân Mai Phát', '으로', '으로', '로'); is('Pool', '로', '으로', '로');
});

test('금액은 억과 만 단위로 읽힌다', () => {
  assert.equal(won(382_000_000), '3억 8,200만 원');
  assert.equal(won(63_000), '63,000원');
  assert.equal(won(0), '0원');
  assert.match(wonShort(45_400_000_000), /^454억/);
});

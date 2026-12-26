// 탐지기들이 함께 쓰는 통계 계산이 알려진 값과 맞는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chi2Tail, curve, editDistance, isolationForest, mad, median, normalCdf, poissonTail, quantile, rareMass, rng, tailFit } from '../src/core/detect/ai/ml.ts';
import { toFactors } from '../src/core/detect/ai/util.ts';

const near = (a: number, b: number, tol: number) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);

test('확률 함수가 통계표의 값과 맞는다', () => {
  near(chi2Tail(15.507, 8), 0.05, 1e-4);
  near(chi2Tail(26.124, 8), 0.001, 1e-5);
  near(normalCdf(1.96), 0.975, 1e-4);
  near(normalCdf(-1), 0.158655, 1e-5);
  near(poissonTail(3, 1), 0.0803014, 1e-6);
  near(poissonTail(8, 1), 1.0249e-5, 1e-8);
  assert.equal(poissonTail(0, 1), 1);
  assert.ok(poissonTail(300, 200) < 1e-9 && poissonTail(300, 200) > 0);
});

test('중앙값, 분위수, 중앙값 편차', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), 0);
  assert.equal(quantile([0, 10], 0.25), 2.5);
  near(mad([1, 2, 3, 4, 100]), 1.4826, 1e-9);
});

test('점수 곡선은 커지기만 하고 0과 99 사이에 있다', () => {
  assert.equal(curve(2, 2, 4), 40);
  assert.equal(curve(4, 2, 4), 80);
  let prev = -1;
  for (let x = -1; x < 60; x += 0.25) { const y = curve(x, 2, 4); assert.ok(y >= prev && y >= 0 && y <= 99); prev = y; }
  assert.equal(curve(Infinity, 2, 4), 99);
  assert.equal(curve(NaN, 2, 4), 0);
});

test('꼬리 확률은 심은 이상값 몇 건에 끌려가지 않는다', () => {
  const r = rng(1);
  const xs = Array.from({ length: 500 }, () => -Math.log(1 - r()));
  const [plain, dirty] = [tailFit(xs, 1, 1), tailFit([...xs, 40, 45, 50], 1, 1)];
  near(Math.log10(plain(7)), Math.log10(Math.exp(-7)), 0.5);
  near(Math.log10(dirty(7)), Math.log10(plain(7)), 0.3);
  for (const n of [0, 1, 5]) { const p = tailFit(xs.slice(0, n), 1, 1)(3); assert.ok(p > 0 && p <= 0.1); }
});

test('Isolation Forest는 외딴 점에 가장 높은 점수를 주고 늘 같은 값을 낸다', () => {
  const r = rng(7);
  const rows = Array.from({ length: 400 }, () => [r(), r(), r()]);
  rows.push([6, 5, 0.5]);
  const s = isolationForest(rows, 42);
  assert.equal(s.indexOf(Math.max(...s)), 400);
  assert.ok(s[400] > 0.65 && median(s) < 0.5);
  assert.deepEqual(isolationForest(rows, 42), s);
  assert.deepEqual(isolationForest([], 1), []);
  assert.ok(isolationForest(Array.from({ length: 50 }, () => [1, 1]), 1).every(Number.isFinite));
});

test('드문 값의 비중과 편집거리', () => {
  const m = new Map([['가', 90], ['나', 9], ['다', 1]]);
  assert.equal(rareMass(m, '가'), 1);
  assert.equal(rareMass(m, '나'), 0.1);
  assert.equal(rareMass(m, '다'), 0.01);
  assert.ok(rareMass(m, '라') > 0);
  assert.equal(rareMass(new Map(), '가'), 1);
  assert.equal(editDistance('한빛물산', '한빛상사', 3), 2);
  assert.equal(editDistance('abc', 'abcdef', 2), 3);
  assert.equal(editDistance('kitten', 'sitting', 5), 3);
});

test('이유는 큰 것부터 다섯 개까지이고 비중의 합이 1이다. 평소와 같은 값을 채워 넣지 않는다', () => {
  // 전에는 이유가 하나뿐이면 크기가 0인 것까지 넣어 늘 둘을 채웠다. 그래서 '평소보다 큰 금액' 옆에 평소와 같은 값이 이유로 붙었다
  for (const [sizes, n] of [[[1, 1, 1, 1, 1, 1, 1], 5], [[5, 0], 1], [[0, 0], 1], [[3, 3, 3], 3], [[10, 0.001, 0.001], 1], [[10, 1], 2]] as [number[], number][]) {
    const f = toFactors(sizes.map((size, i) => ({ key: `${i}`, label: '', value: '', normal: '', size })));
    assert.equal(f.length, n, String(sizes));
    near(f.reduce((s, x) => s + x.weight, 0), 1, 1e-9);
    f.forEach((x, i) => assert.ok(x.weight > 0 && (i === 0 || x.weight <= f[i - 1].weight)));
  }
});

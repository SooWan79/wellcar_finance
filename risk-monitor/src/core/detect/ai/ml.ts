// 탐지기들이 함께 쓰는 통계와 기계학습 계산. 바깥 패키지 없이, 같은 입력이면 늘 같은 결과를 낸다.

/** 시드가 고정된 난수(mulberry32) */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const ascending = (xs: number[]): number[] => [...xs].sort((a, b) => a - b);

/** 오름차순으로 정렬된 값에서 분위수를 구한다. 비어 있으면 0 */
export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
export const median = (xs: number[]): number => quantile(ascending(xs), 0.5);
/** 중앙값에서 떨어진 거리의 중앙값. 정규분포의 표준편차와 같은 눈금으로 맞춘다 */
export const mad = (xs: number[], center = median(xs)): number => 1.4826 * median(xs.map((x) => Math.abs(x - center)));

/** 이상 정도를 0~99점으로 바꾼다. lo에서 40점, cut에서 80점이고 그 위는 99점에 가까워진다 */
export function curve(x: number, lo: number, cut: number): number {
  if (!Number.isFinite(x)) return x > 0 ? 99 : 0;
  if (x <= 0) return 0;
  if (x < lo) return (40 * x) / lo;
  if (x < cut) return 40 + (40 * (x - lo)) / (cut - lo);
  return 80 + 19 * (1 - Math.exp(-(x - cut) / (cut - lo)));
}

/**
 * 값이 클수록 드문 특징의 꼬리 확률 P(X ≥ x).
 * 위쪽 10%부터는 지수 꼬리로 잇는다. 꼬리 두께를 중앙값으로 재므로 이상값 몇 건이 섞여도 흔들리지 않는다.
 * 자료가 적을 때는 u0에서 10%, 그 위는 beta0 두께라고 본다.
 */
export function tailFit(values: number[], u0: number, beta0: number): (x: number) => number {
  const s = ascending(values);
  const n = s.length;
  const enough = n >= 40;
  const u = enough ? Math.max(quantile(s, 0.9), 0) : u0;
  const over = enough ? s.filter((v) => v > u).map((v) => v - u) : [];
  const beta = Math.max(over.length ? median(over) / Math.LN2 : beta0, beta0 / 2);
  return (x) => {
    if (x > u) return 0.1 * Math.exp(-(x - u) / beta);
    if (!enough) return Math.max(0.1, 1 - 0.9 * Math.max(0, x / (u0 || 1)));
    let lo = 0;
    let hi = n;
    while (lo < hi) { const m = (lo + hi) >> 1; if (s[m] < x) lo = m + 1; else hi = m; }
    return Math.max(0.1, (n - lo) / n);
  };
}

/** 이 값만큼 드물거나 더 드문 값이 차지하는 비중. 가장 흔한 값이면 1이다 */
export function rareMass(weights: ReadonlyMap<string, number>, key: string): number {
  const mine = weights.get(key) ?? 0;
  let total = 0;
  let rare = 0;
  for (const w of weights.values()) { total += w; if (w <= mine + 1e-12) rare += w; }
  return total > 0 ? Math.max(rare / total, 1e-6) : 1;
}

/** 자유도가 짝수인 카이제곱의 P(X ≥ x) */
export function chi2Tail(x: number, df: number): number {
  const h = Math.max(0, x) / 2;
  let term = 1;
  let sum = 1;
  for (let i = 1; i < df / 2; i += 1) { term *= h / i; sum += term; }
  return Math.min(1, Math.exp(-h) * sum);
}

/** 평균 lambda인 포아송 분포에서 k건 이상 나올 확률 */
export function poissonTail(k: number, lambda: number): number {
  if (k <= 0) return 1;
  let term = Math.exp(-lambda);
  for (let i = 1; i <= k; i += 1) term *= lambda / i;
  // k 앞쪽을 1에서 빼면 아주 작은 확률이 사라지므로 k부터 더한다
  let sum = 0;
  for (let i = k; i < k + 200 && term > 0; i += 1) { sum += term; term *= lambda / (i + 1); }
  return Math.min(1, sum);
}

/** 표준정규분포의 P(X ≤ z) */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

/** 두 글자열을 같게 만드는 데 필요한 글자 수정 횟수. max를 넘으면 max + 1 */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return Math.min(prev[b.length], max + 1);
}

/** 이진 탐색 나무에서 n건을 하나씩 떼어 내는 데 드는 평균 깊이 */
const avgDepth = (n: number): number => (n <= 1 ? 0 : n === 2 ? 1 : 2 * (Math.log(n - 1) + 0.5772156649) - (2 * (n - 1)) / n);

interface Tree { feature: number; at: number; left: Tree | null; right: Tree | null; size: number }

/**
 * Isolation Forest. 무작위로 나눴을 때 빨리 혼자 남는 행일수록 1에 가깝다.
 * 한 행은 특징 값의 배열이고 길이가 모두 같다.
 */
export function isolationForest(rows: number[][], seed: number, trees = 80, sampleSize = 256): number[] {
  const n = rows.length;
  if (n < 2) return rows.map(() => 0);
  const rand = rng(seed);
  const m = Math.min(sampleSize, n);
  const limit = Math.ceil(Math.log2(m));
  const dims = rows[0].length;
  const grow = (idx: number[], depth: number): Tree => {
    const leaf: Tree = { feature: -1, at: 0, left: null, right: null, size: idx.length };
    if (depth >= limit || idx.length <= 1) return leaf;
    // 값이 모두 같은 특징으로는 나눌 수 없으므로 나눌 수 있는 특징만 고른다
    const open: [number, number, number][] = [];
    for (let f = 0; f < dims; f += 1) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const i of idx) { const v = rows[i][f]; if (v < lo) lo = v; if (v > hi) hi = v; }
      if (hi > lo) open.push([f, lo, hi]);
    }
    if (!open.length) return leaf;
    const [feature, lo, hi] = open[Math.floor(rand() * open.length)];
    const at = lo + rand() * (hi - lo);
    const left: number[] = [];
    const right: number[] = [];
    for (const i of idx) (rows[i][feature] < at ? left : right).push(i);
    return { feature, at, left: grow(left, depth + 1), right: grow(right, depth + 1), size: idx.length };
  };
  const total = new Array<number>(n).fill(0);
  const order = Array.from({ length: n }, (_, i) => i);
  for (let t = 0; t < trees; t += 1) {
    for (let i = 0; i < m; i += 1) { const j = i + Math.floor(rand() * (n - i)); [order[i], order[j]] = [order[j], order[i]]; }
    const root = grow(order.slice(0, m), 0);
    for (let i = 0; i < n; i += 1) {
      let node = root;
      let depth = 0;
      while (node.left && node.right) { node = rows[i][node.feature] < node.at ? node.left : node.right; depth += 1; }
      total[i] += depth + avgDepth(node.size);
    }
  }
  const c = avgDepth(m) || 1;
  return total.map((d) => 2 ** (-d / trees / c));
}

// 시드로 정해지는 난수. 같은 시드와 이름이면 어디서나 같은 값이 나온다.
// 엔진마다 끝자리가 다를 수 있는 삼각함수와 로그는 쓰지 않는다.

const hash = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

export class Rng {
  #s: number;
  constructor(seed: number, label: string) { this.#s = hash(`${seed}|${label}`); }

  /** 0 이상 1 미만 */
  next(): number {
    this.#s = (this.#s + 0x6d2b79f5) >>> 0;
    let t = this.#s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** a 이상 b 이하 정수 */
  int(a: number, b: number): number { return a + Math.floor(this.next() * (b - a + 1)); }
  range(a: number, b: number): number { return a + this.next() * (b - a); }
  chance(p: number): boolean { return this.next() < p; }
  pick<T>(xs: readonly T[]): T { return xs[Math.floor(this.next() * xs.length)]; }
  /** 표준정규분포에 가까운 값(균등 난수 12개의 합) */
  normal(): number {
    let s = -6;
    for (let i = 0; i < 12; i += 1) s += this.next();
    return s;
  }
  /** 가운데가 1이고 위아래로 비슷한 비율만큼 벌어지는 배수. spread 0.3이면 대개 0.74~1.35배 */
  factor(spread: number): number { return Math.exp(this.normal() * spread); }
  weighted<T>(xs: readonly (readonly [T, number])[]): T {
    let r = this.next() * xs.reduce((s, x) => s + x[1], 0);
    for (const [v, w] of xs) { r -= w; if (r < 0) return v; }
    return xs[xs.length - 1][0];
  }
  shuffle<T>(xs: readonly T[]): T[] {
    const out = [...xs];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
}

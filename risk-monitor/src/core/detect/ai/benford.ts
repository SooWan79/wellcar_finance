// AI-BEN 첫 자리 숫자 분포. 거래처별 송장 금액과 직원별 카드 금액의 첫 자리를 벤포드 분포와 견준다.
// 금액이 좁은 범위에 모인 거래처는 정상이어도 벤포드에서 벗어난다. 그래서 같은 중심과 폭을 가진
// 매끄러운 분포, 다른 직원의 분포와도 견주어 그 어느 것으로도 설명되지 않을 때만 높은 점수를 준다.
import type { AiContext, AiFinding, AiResult, DetectorImpl } from './types.ts';
import type { Fact } from '../../types.ts';
import { int, josa, pct } from '../../format.ts';
import { chi2Tail, curve, normalCdf, poissonTail } from './ml.ts';
import { codesOf, groupBy, toFactors, wonRange } from './util.ts';

interface Amount { entity_code: string; id: string; name: string | null; amount: number; krw: number; at: string }

export const detectors: DetectorImpl[] = [{ id: 'AI-BEN', run }];

const BENFORD = Array.from({ length: 9 }, (_, i) => Math.log10(1 + 1 / (i + 1)));
const firstDigit = (x: number): number => +x.toExponential()[0];
const digitCounts = (rows: Amount[]): number[] => { const c = new Array<number>(9).fill(0); for (const r of rows) c[firstDigit(r.amount) - 1] += 1; return c; };

function run(ctx: AiContext): AiResult {
  const codes = codesOf(ctx);
  // 사람이 지어내는 것은 거래 통화로 적은 숫자이므로 환산하기 전 금액을 본다
  const invoices = ctx.db.all<Amount>(`
    SELECT i.entity_code, i.vendor_id AS id, v.vendor_name AS name, abs(coalesce(i.amount, i.amount_krw)) AS amount, abs(i.amount_krw) AS krw, i.posting_date AS at
    FROM ap_invoices i LEFT JOIN vendors v ON v.entity_code = i.entity_code AND v.vendor_id = i.vendor_id
    WHERE i.entity_code IN (SELECT value FROM json_each(:codes)) AND coalesce(i.amount, i.amount_krw) <> 0 AND i.vendor_id IS NOT NULL AND i.posting_date <= :today
    ORDER BY i.entity_code, i.vendor_id, i.posting_date, i.invoice_id`, { codes, today: ctx.today });
  const cards = ctx.db.all<Amount>(`
    SELECT t.entity_code, t.emp_id AS id, e.emp_name AS name, abs(coalesce(t.amount, t.amount_krw)) AS amount, abs(t.amount_krw) AS krw, substr(t.used_at, 1, 10) AS at
    FROM card_transactions t LEFT JOIN employees e ON e.entity_code = t.entity_code AND e.emp_id = t.emp_id
    WHERE t.entity_code IN (SELECT value FROM json_each(:codes)) AND coalesce(t.amount, t.amount_krw) <> 0 AND coalesce(t.approval_status, '승인') <> '취소' AND t.emp_id IS NOT NULL AND substr(t.used_at, 1, 10) <= :today
    ORDER BY t.entity_code, t.emp_id, t.used_at, t.txn_id`, { codes, today: ctx.today });
  const findings: AiFinding[] = [];
  let scored = 0;
  for (const [rows, kind] of [[invoices, 'vendors'], [cards, 'employees']] as const) {
    for (const [entity, list] of groupBy(rows, (r) => r.entity_code)) {
      const minN = Number(ctx.params(entity).min_n ?? 60);
      const whole = digitCounts(list);
      for (const mine of groupBy(list, (r) => r.id).values()) {
        if (mine.length < minN) continue;
        scored += 1;
        const f = check(mine, kind, whole);
        if (f) findings.push(f);
      }
    }
  }
  return { findings, scored };
}

/** 관측 건수가 기대 비율에서 벗어난 정도(카이제곱의 -log10 확률) */
function distance(counts: number[], expected: number[], n: number): number {
  let x = 0;
  for (let d = 0; d < 9; d += 1) {
    // 기대 건수가 0에 가까운 자리 때문에 값이 튀지 않게 한다
    const e = Math.max(n * expected[d], 1);
    x += (counts[d] - n * expected[d]) ** 2 / e;
  }
  return Math.min(60, -Math.log10(Math.max(chi2Tail(x, 8), 1e-60)));
}

/** 로그 금액의 평균과 폭이 같은 정규분포에서 나올 첫 자리 비율 */
function smoothDigits(logs: number[]): number[] {
  const mean = logs.reduce((s, x) => s + x, 0) / logs.length;
  const sd = Math.max(Math.sqrt(logs.reduce((s, x) => s + (x - mean) ** 2, 0) / logs.length), 0.05);
  const cdf = (x: number) => normalCdf((x - mean) / sd);
  const out = new Array<number>(9).fill(0);
  for (let e = Math.floor(mean - 5 * sd); e <= Math.ceil(mean + 5 * sd); e += 1) for (let d = 1; d <= 9; d += 1) out[d - 1] += cdf(e + Math.log10(d + 1)) - cdf(e + Math.log10(d));
  return out;
}

/**
 * 금액이 어떤 자리 범위 안에서 칼로 자른 듯 끊기는 정도. 매끄러운 분포라면 범위 밖으로 조금은 새어 나와야 한다.
 * 한 자릿수 안에 모인 금액은 smoothDigits와 견주는 것만으로는 드러나지 않아 따로 본다.
 */
function edge(counts: number[], smooth: number[], n: number): number {
  let best = 0;
  for (let a = 0; a < 8; a += 1) for (let b = a + 1; b < Math.min(9, a + 5); b += 1) {
    const inside = counts.slice(a, b + 1).reduce((s, x) => s + x, 0);
    if (inside < 0.95 * n) continue;
    const expected = n * (1 - smooth.slice(a, b + 1).reduce((s, x) => s + x, 0));
    best = Math.max(best, -Math.log10(Math.max(1 - poissonTail(n - inside + 1, expected), 1e-60)));
  }
  return best;
}

function check(rows: Amount[], kind: 'vendors' | 'employees', whole: number[]): AiFinding | null {
  const n = rows.length;
  // 정액 계약처럼 금액 종류가 몇 가지뿐이면 첫 자리 분포를 따질 수 없다
  const kinds = new Map<number, number>();
  for (const r of rows) kinds.set(r.amount, (kinds.get(r.amount) ?? 0) + 1);
  const top3 = [...kinds.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  if (kinds.size < 0.4 * n || top3 > 0.4 * n) return null;

  const counts = digitCounts(rows);
  const gap = counts.reduce((s, c, d) => s + Math.abs(c / n - BENFORD[d]), 0) / 9;
  const fromBenford = distance(counts, BENFORD, n);
  const smooth = smoothDigits(rows.map((r) => Math.log10(r.amount)));
  let unexplained = Math.min(fromBenford, Math.max(distance(counts, smooth, n), edge(counts, smooth, n)));
  if (kind === 'employees') {
    // 카드 금액은 밥값, 커피값처럼 몰리는 곳이 있어 같은 법인 다른 직원의 분포와도 견준다
    const rest = whole.map((c, d) => c - counts[d] + 9 * BENFORD[d]);
    const total = rest.reduce((s, x) => s + x, 0);
    unexplained = Math.min(unexplained, distance(counts, rest.map((x) => x / total), n));
  }
  const score = curve(unexplained, 2.5, 4) * Math.min(1, gap / 0.03);
  if (score < 40) return null;

  const last = rows[n - 1];
  const name = last.name ?? last.id;
  const excess = counts.map((c, d) => ({ d: d + 1, c, share: c / n, over: c / n - BENFORD[d] })).sort((a, b) => b.over - a.over);
  const many = excess.filter((x) => x.over > 0.04).slice(0, 4).sort((a, b) => a.d - b.d);
  const heavy = many.length ? many : [excess[0]];
  const share = heavy.reduce((s, x) => s + x.share, 0);
  const normal = heavy.reduce((s, x) => s + BENFORD[x.d - 1], 0);
  const least = excess[8];
  const digits = heavy.map((x) => x.d).join(', ');
  const what = kind === 'vendors' ? '송장' : '카드 사용';
  const facts: Fact[] = [
    { label: kind === 'vendors' ? '거래처' : '사용자', value: name },
    { label: `${what} 수`, value: n, format: 'int' },
    { label: `첫 자리가 ${digits}인 비율`, value: 100 * share, format: 'pct', flag: true },
    { label: '자연스러운 비율', value: 100 * normal, format: 'pct' },
    { label: '평균절대편차', value: gap.toFixed(3), flag: true },
    { label: '금액의 가운데 80%', value: wonRange(rows.map((r) => r.krw)) },
    { label: '마지막 거래일', value: last.at, format: 'date' },
  ];
  return {
    entity_code: last.entity_code, ref_type: kind, ref_id: last.id, event_date: last.at, score,
    title: `${name} ${what} 금액의 첫 자리 쏠림`,
    summary: `${name}${kind === 'employees' ? ' 님' : ''}의 ${what} ${int(n)}건 가운데 ${josa(pct(100 * share, 0), '이', '가')} ${heavy.length > 1 ? `첫 자리가 ${digits} 가운데 하나입니다` : `첫 자리가 ${digits}입니다`}. 자연스럽게 생긴 금액이면 ${pct(100 * normal, 0)} 안팎이어서, 금액이 어떻게 정해졌는지 확인할 필요가 있습니다.`,
    party: name, amount: rows.reduce((s, r) => s + r.krw, 0), facts,
    factors: toFactors([
      { key: 'heavy', label: `첫 자리 ${digits}`, value: pct(100 * share), normal: `보통 ${pct(100 * normal)}`, size: share - normal },
      { key: 'light', label: `첫 자리 ${least.d}`, value: pct(100 * least.share), normal: `보통 ${pct(100 * BENFORD[least.d - 1])}`, size: -least.over },
      { key: 'gap', label: '분포에서 벗어난 정도', value: `평균절대편차 ${gap.toFixed(3)}`, normal: '0.015 아래', size: gap },
    ]),
    pattern: `${kind === 'vendors' ? 'vendor' : 'emp'}:${last.id}|digit`,
  };
}

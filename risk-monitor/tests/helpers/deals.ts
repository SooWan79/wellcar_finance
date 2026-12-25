// 알림에 걸린 금액을 앱의 SQL과 따로 센다. 여러 지표가 잡은 같은 거래는 한 번만 더하고, 은행 출금은 그 출금이 갚은 지급과 같은 거래로 본다.
import type { Db } from '../../src/core/db/types.ts';

export function dealAmount(mart: Db, where = '1'): number {
  const paid = new Map(mart.all<{ k: string; p: string }>("SELECT entity_code || '/' || txn_id AS k, payment_id AS p FROM bank_transactions WHERE payment_id IS NOT NULL").map((r) => [r.k, r.p]));
  const most = new Map<string, number>();
  for (const a of mart.all<{ entity_code: string; ref_type: string; ref_id: string; amount_krw: number | null }>(`SELECT entity_code, ref_type, ref_id, amount_krw FROM risk_alerts WHERE ${where}`)) {
    if (a.ref_type === 'kri') continue; // 매출이나 부채 총액이라 거래 금액이 아니다
    const p = a.ref_type === 'bank_transactions' ? paid.get(`${a.entity_code}/${a.ref_id}`) : undefined;
    const key = p ? `${a.entity_code}/payments/${p}` : `${a.entity_code}/${a.ref_type}/${a.ref_id}`;
    most.set(key, Math.max(most.get(key) ?? 0, Math.abs(a.amount_krw ?? 0)));
  }
  return [...most.values()].reduce((x, y) => x + y, 0);
}

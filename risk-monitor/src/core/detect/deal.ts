// 알림이 가리키는 돈. 관련 금액을 더하는 곳은 모두 이 기준을 쓴다.
import { voucherSql } from '../dict/voucher.ts';

/**
 * 같은 돈이면 같은 값이 나오는 SQL. 은행 출금은 그 출금이 갚은 ERP 지급과 같은 돈이라 지급으로 묶고, 전표는 계정의 짝이 달라도 전표번호로 묶는다.
 * 번호는 법인마다 따로 매기므로 묶을 때는 entity_code를 함께 쓴다.
 */
export const dealSql = (a: string): string => `coalesce((SELECT 'payments|' || nullif(b.payment_id, '') FROM bank_transactions b
    WHERE ${a}.ref_type = 'bank_transactions' AND b.entity_code = ${a}.entity_code AND b.txn_id = ${a}.ref_id), ${a}.ref_type || '|' || ${voucherSql(`${a}.ref_id`)})`;

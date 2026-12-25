// 전표번호. 차변과 대변이 여러 줄인 전표는 계정의 짝마다 한 행이 되고 번호 뒤에 [1], [2]가 붙는다(connect/lines.ts).
// 지표는 전표 하나를 알림 하나로 다루고, 기준 금액은 짝이 아니라 전표의 합계와 견준다.

/** 짝의 번호. 원천의 번호에 있던 대괄호는 뒤에 붙는 순서와 헷갈리지 않게 괄호로 바꾼다 */
export const pairNo = (no: string, nth?: number): string => `${no.replaceAll('[', '(').replaceAll(']', ')')}${nth ? `[${nth}]` : ''}`;
/** 짝의 번호에서 전표번호만 */
export const voucherNo = (no: string): string => no.replace(/\[\d+\]$/, '');
/** 같은 건인지 견줄 때 쓰는 번호. 전표가 고쳐져 짝의 순서가 바뀌어도 같은 전표로 본다 */
export const sameRef = (table: string, id: string): string => (table === 'journal_entries' ? voucherNo(id) : id);
/** 전표번호로 짝을 모두 찾는 범위. 색인을 타게 앞부분으로 찾는다 */
export const pairRange = (no: string): { from: string; to: string } => ({ from: `${no}[`, to: `${no}[~` });

const head = (x: string): string => `substr(${x}, 1, instr(${x}, '['))`;
/** 전표번호를 구하는 SQL */
export const voucherSql = (x: string): string => `CASE WHEN ${x} LIKE '%]' THEN substr(${x}, 1, instr(${x}, '[') - 1) ELSE ${x} END`;
/** 규칙 SQL의 {voucher:j}에 그 행이 속한 전표의 합계 금액을 끼운다 */
export const bindVoucher = (sql: string): string => sql.replace(/\{voucher:(\w+)\}/g, (_, a: string) => voucherSum(a));
/** 그 행이 속한 전표의 합계. account를 주면 그 전표에서 같은 차변 계정에 적힌 금액만 더한다 */
export const voucherSum = (a: string, account = false): string => `coalesce((SELECT sum(s.amount_krw) FROM journal_entries s WHERE ${a}.je_no LIKE '%]' AND s.entity_code = ${a}.entity_code AND s.je_no BETWEEN ${head(`${a}.je_no`)} AND ${head(`${a}.je_no`)} || '~'${account ? ` AND s.account_debit = ${a}.account_debit` : ''}), ${a}.amount_krw)`;

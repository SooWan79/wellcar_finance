/** 'ask-1b9d6bcd-…'처럼 앞말을 붙인 새 번호. 잘라 쓰면 자료가 쌓일수록 같은 번호가 나와 저장에 실패하므로 자르지 않는다 */
export const newId = (prefix: string): string => `${prefix}-${crypto.randomUUID()}`;

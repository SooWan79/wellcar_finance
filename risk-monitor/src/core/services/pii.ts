// 계좌번호, 연락처처럼 가려야 하는 값. 어떤 열이 그런지는 데이터 사전(pii)이 정한다.
import type { AppContext } from '../context.ts';
import type { User } from '../types.ts';
import type { SqlValue } from '../db/types.ts';
import { can } from '../auth/permissions.ts';
import { column } from '../dict/tables.ts';
import { getSetting } from '../sys/schema.ts';
import { maskPii } from '../db/functions.ts';

/** 원문을 볼 수 있는지. 관리 화면에서 '개인정보 가리기'를 끄면 모두에게 보인다 */
export const seesPii = (ctx: AppContext, user: User): boolean => can(user.role, 'pii') || !getSetting(ctx.sys, 'maskPii', true);

/** 표의 값 하나를 그 사람에게 보여 줄 모양으로 */
export const shownValue = (table: string, name: string, value: SqlValue, pii: boolean): SqlValue => (!pii && column(table, name)?.pii ? maskPii(value) : value);

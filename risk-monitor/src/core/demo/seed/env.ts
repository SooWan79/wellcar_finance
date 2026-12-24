// 가상 자료를 다 만든 뒤 시스템 DB를 채울 때 함께 쓰는 것
import type { Db } from '../../db/types.ts';

export interface SeedEnv {
  mart: Db;
  sys: Db;
  /** 자료를 만든 날 */
  today: string;
  now(): string;
  newId(prefix: string): string;
  seal(plain: string): string;
}

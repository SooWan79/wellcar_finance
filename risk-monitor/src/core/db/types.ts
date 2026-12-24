// 서버(node:sqlite)와 브라우저(sql.js)가 같은 코드로 DB를 쓰게 하는 얇은 약속

export type SqlValue = string | number | null;
export type Row = Record<string, SqlValue>;
/** 이름 있는 매개변수. SQL에는 :이름으로 쓰고 여기는 콜론 없이 넣는다. 파일 내용은 Uint8Array로 넣는다 */
export type Params = Record<string, SqlValue | Uint8Array | undefined>;

export interface Db {
  all<T = Row>(sql: string, params?: Params): T[];
  get<T = Row>(sql: string, params?: Params): T | undefined;
  run(sql: string, params?: Params): { changes: number };
  /** 여러 문장을 한 번에 실행한다(매개변수 없음) */
  exec(sql: string): void;
  /** 열 순서를 지켜 여러 행을 넣는다. mode 'replace'는 같은 키를 덮어쓴다 */
  insertMany(table: string, columns: string[], rows: SqlValue[][], mode?: 'insert' | 'replace' | 'ignore'): number;
  /** 도중에 오류가 나면 되돌린다. 겹쳐 불러도 된다 */
  tx<T>(fn: () => T): T;
  columns(table: string): string[];
  /** 결과를 열 이름과 배열로 받는다. maxRows를 넘으면 잘라서 truncated로 알린다 */
  raw(sql: string, params?: Params, maxRows?: number): { columns: string[]; rows: SqlValue[][]; truncated: boolean };
  /** DB 전체를 파일 바이트로 내보낸다 */
  bytes(): Uint8Array;
  close(): void;
}

/** 쓰지 않은 매개변수를 넘기면 드라이버가 오류를 내므로 SQL에 있는 이름만 남긴다 */
export function pickParams(sql: string, params: Params | undefined, prefix: string): Record<string, SqlValue | Uint8Array> {
  const out: Record<string, SqlValue | Uint8Array> = {};
  if (!params) return out;
  const used = new Set(Array.from(sql.matchAll(/:([A-Za-z_][A-Za-z0-9_]*)/g), (m) => m[1]));
  for (const k of Object.keys(params)) if (used.has(k)) out[prefix + k] = params[k] ?? null;
  return out;
}

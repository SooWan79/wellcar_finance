// 환경 변수로 정하는 실행 설정
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const flag = (v: string | undefined): boolean => v === '1' || v === 'true';

export interface ServerConfig {
  host: string;
  port: number;
  /** DB, 비밀 열쇠, 백업이 놓이는 폴더 */
  dataDir: string;
  webDir: string;
  /** 가상 그룹 자료로 시작한다. 실제 자료와 섞이지 않게 폴더를 따로 쓴다 */
  demo: boolean;
  demoPassword: string | null;
  /** 앞단 프록시가 넣어 주는 접속 주소와 https 여부를 믿는다 */
  trustProxy: boolean;
  queryTimeoutMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, argv: string[] = process.argv.slice(2)): ServerConfig {
  const demo = flag(env.RM_DEMO) || argv.includes('--demo');
  const base = resolve(env.RM_DATA_DIR ?? join(root, 'data'));
  const dataDir = demo ? join(base, 'demo') : base;
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const port = Number(env.PORT ?? 8080);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT는 0~65535 사이의 숫자여야 합니다.');
  return {
    host: env.HOST ?? '127.0.0.1', port, dataDir, webDir: join(root, 'dist/web'), demo, demoPassword: env.RM_DEMO_PASSWORD ?? null,
    trustProxy: flag(env.RM_TRUST_PROXY), queryTimeoutMs: Number(env.RM_QUERY_TIMEOUT_MS) || 10_000,
  };
}

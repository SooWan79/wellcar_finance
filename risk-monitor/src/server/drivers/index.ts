// 서버에서 쓰는 데이터 연결 드라이버 묶음
import { join } from 'node:path';
import type { ConnectorDrivers } from '../../core/connect/types.ts';
import { loadPackage, sourceError } from './errors.ts';
import type { Loader } from './errors.ts';
import { openMssql } from './mssql.ts';
import { openMysql } from './mysql.ts';
import { openOracle } from './oracle.ts';
import { openPostgres } from './postgres.ts';
import { isPrivate, openRest } from './rest.ts';
import { openSqlite } from './sqlite.ts';

export interface DriverDeps {
  dataDir: string;
  /** RM_SQLITE_DIR: SQLite 파일을 둘 폴더. RM_ALLOW_PRIVATE_REST=1: 내부망 REST API 허용 */
  env?: NodeJS.ProcessEnv;
  /** 시험에서 가짜 패키지를 넣을 때만 쓴다 */
  load?: Loader;
}

export function nodeDrivers({ dataDir, env = process.env, load = loadPackage }: DriverDeps): ConnectorDrivers {
  return {
    available: () => ['postgres', 'mysql', 'mssql', 'oracle', 'sqlite', 'rest'],
    async open(kind, config, secret) {
      switch (kind) {
        case 'postgres': return openPostgres(config, secret, load);
        case 'mysql': return openMysql(config, secret, load);
        case 'mssql': return openMssql(config, secret, load);
        case 'oracle': return openOracle(config, secret, load);
        case 'sqlite': return openSqlite(config, env.RM_SQLITE_DIR || join(dataDir, 'import'));
        case 'rest': return openRest(config, secret, { blocked: env.RM_ALLOW_PRIVATE_REST === '1' ? () => false : isPrivate });
        default: throw sourceError('이 서버에서 접속할 수 없는 종류입니다.');
      }
    },
  };
}

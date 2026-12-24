// 드라이버 오류를 사람이 고칠 수 있는 말로 바꾼다.
import { ApiError } from '../../core/context.ts';

export const sourceError = (message: string): ApiError => new ApiError(400, message, 'source');

/** 접속 주소와 비밀번호. 오류 글에 비밀번호가 섞여 나오지 않게 지운다 */
export interface Target { label: string; host?: string; port?: number | string; database?: string; user?: string; secret?: string | null }

type Reason = 'dns' | 'refused' | 'timeout' | 'closed' | 'auth' | 'database' | 'denied' | 'cert' | 'tls' | 'missing' | 'readonly' | 'type';

/** 드라이버마다 다른 오류 번호. 숫자는 글자로 바꿔 찾는다 */
const CODES: Record<string, Reason> = {
  ENOTFOUND: 'dns', EAI_AGAIN: 'dns', ECONNREFUSED: 'refused', ETIMEDOUT: 'timeout', ETIMEOUT: 'timeout', ESOCKETTIMEDOUT: 'timeout', EHOSTUNREACH: 'refused', ENETUNREACH: 'refused', ECONNRESET: 'closed', EPIPE: 'closed',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'cert', SELF_SIGNED_CERT_IN_CHAIN: 'cert', UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'cert', UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'cert', UNABLE_TO_GET_ISSUER_CERT: 'cert', ERR_TLS_CERT_ALTNAME_INVALID: 'cert', CERT_HAS_EXPIRED: 'cert', HANDSHAKE_SSL_ERROR: 'cert',
  // PostgreSQL
  '28P01': 'auth', 28000: 'auth', '3D000': 'database', 42501: 'denied', '42P01': 'missing', 42703: 'missing', 25006: 'readonly', '57P01': 'closed', '57P03': 'refused', '22P02': 'type', 22007: 'type', 22008: 'type', 42883: 'type',
  // MySQL, MariaDB
  ER_ACCESS_DENIED_ERROR: 'auth', ER_ACCESS_DENIED_NO_PASSWORD_ERROR: 'auth', ER_NOT_SUPPORTED_AUTH_MODE: 'auth', ER_DBACCESS_DENIED_ERROR: 'database', ER_BAD_DB_ERROR: 'database', ER_TABLEACCESS_DENIED_ERROR: 'denied', ER_COLUMNACCESS_DENIED_ERROR: 'denied', ER_NO_SUCH_TABLE: 'missing', ER_BAD_FIELD_ERROR: 'missing',
  ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION: 'readonly', PROTOCOL_CONNECTION_LOST: 'closed', HANDSHAKE_NO_SSL_SUPPORT: 'tls',
  // SQL Server
  ELOGIN: 'auth', 18456: 'auth', 18452: 'auth', 4060: 'database', 229: 'denied', 230: 'denied', 916: 'denied', 208: 'missing', 207: 'missing', EINSTLOOKUP: 'dns', ECONNCLOSED: 'closed', 241: 'type', 245: 'type',
  // Oracle
  'ORA-01017': 'auth', 'ORA-28000': 'auth', 'ORA-28001': 'auth', 'ORA-01005': 'auth', 'ORA-01045': 'denied', 'ORA-00942': 'missing', 'ORA-00904': 'missing', 'ORA-01031': 'denied', 'ORA-12514': 'database', 'ORA-12505': 'database', 'ORA-01456': 'readonly', 'ORA-12541': 'refused', 'ORA-12545': 'dns', 'ORA-12170': 'timeout',
  'NJS-518': 'database', 'NJS-519': 'database', 'NJS-511': 'refused', 'NJS-510': 'timeout', 'NJS-507': 'cert', 'NJS-508': 'cert', 'NJS-506': 'tls', 'NJS-505': 'tls', 'NJS-500': 'closed', 'NJS-501': 'closed', 'NJS-521': 'closed', 'ORA-01722': 'type', 'ORA-01858': 'type', 'ORA-01861': 'type',
};

const at = (t: Target): string => (t.host ? `${t.host}${t.port ? `:${t.port}` : ''}` : t.label);
const SENTENCE: Record<Reason, (t: Target) => string> = {
  dns: (t) => `'${t.host}' 서버를 찾지 못했습니다. 주소를 확인하고, 회사 안에서만 쓰는 이름이면 이 서버에서도 찾을 수 있는지 확인해 주세요.`,
  refused: (t) => `${at(t)}에서 접속을 받지 않습니다. 주소와 포트가 맞는지, DB가 켜져 있는지, 방화벽이 이 서버를 허용하는지 확인해 주세요.`,
  timeout: (t) => `${at(t)}에서 정한 시간 안에 답하지 않았습니다. 주소와 방화벽을 확인해 주세요.`,
  closed: (t) => `${at(t)}와의 접속이 도중에 끊겼습니다. 잠시 뒤 다시 해 보시고, 되풀이되면 DB 관리자에게 접속 제한 시간을 확인해 주세요.`,
  auth: (t) => `사용자 '${t.user ?? ''}' 계정으로 로그인하지 못했습니다. 사용자 이름과 비밀번호를 확인해 주세요.`,
  database: (t) => `'${t.database ?? ''}'에 접속하지 못했습니다. DB(서비스) 이름이 맞는지, 이 사용자에게 접속 권한이 있는지 확인해 주세요.`,
  denied: (t) => `사용자 '${t.user ?? ''}'에게 읽기 권한이 없습니다. DB 관리자에게 필요한 표의 조회(SELECT) 권한을 요청해 주세요.`,
  cert: () => '서버 인증서를 확인하지 못했습니다. 회사에서 만든 인증서라면 연결 설정에 붙여 넣어 주세요.',
  tls: () => '서버가 암호화 접속(TLS)을 받지 않습니다. 서버에서 TLS를 켜거나 연결 설정에서 암호화 접속을 꺼 주세요.',
  missing: () => '원천에 있던 표나 열이 없어졌거나 읽을 수 없습니다. 표 목록을 다시 불러와 매핑을 확인해 주세요.',
  readonly: () => '이 표를 읽으려면 원천에 쓰기가 필요해 멈췄습니다. 이 시스템은 원천을 읽기만 합니다. 다른 표나 뷰를 골라 주세요.',
  type: () => '조건으로 건 값의 형식이 원천 열과 맞지 않습니다. 회사 코드나 증분 기준 열을 확인해 주세요.',
};

interface Raw { code?: unknown; number?: unknown; message?: unknown; originalError?: { info?: { number?: unknown }; code?: unknown }; cause?: unknown; errors?: unknown[] }

function reasonOf(e: Raw, depth = 0): Reason | null {
  const message = String(e.message ?? '');
  // SQL Server는 로그인 실패와 DB 없음을 같은 코드로 알리므로 더 자세한 번호를 먼저 본다
  if (/Cannot open database/i.test(message)) return 'database';
  if (/does not support SSL|server does not support secure|Server does not support secure connection/i.test(message)) return 'tls';
  if (/self.signed certificate|certificate has expired|unable to verify the first certificate|unable to get (local )?issuer|altnames|IP: .* is not in the cert/i.test(message)) return 'cert';
  if (/getaddrinfo|ENOTFOUND/.test(message)) return 'dns';
  if (/ECONNREFUSED/.test(message)) return 'refused';
  if (/timeout expired|Connection terminated due to connection timeout|connect ETIMEDOUT|Failed to connect to .* in \d+ms/i.test(message)) return 'timeout';
  if (/password must be a string|no password supplied/i.test(message)) return 'auth';
  for (const c of [e.originalError?.info?.number, e.number, /\b(ORA-\d{5}|NJS-\d{3})\b/.exec(message)?.[1], e.code]) { const r = c == null ? undefined : CODES[String(c)]; if (r) return r; }
  if (/Connection terminated|connection is closed|Connection lost/i.test(message)) return 'closed';
  if (depth < 3) for (const inner of [e.originalError, e.cause, ...(e.errors ?? [])]) { const r = inner && typeof inner === 'object' ? reasonOf(inner as Raw, depth + 1) : null; if (r) return r; }
  return null;
}

/** 비밀번호와 주소 속 로그인 정보를 지운다 */
export function scrub(text: string, secret: string | null | undefined): string {
  let s = text.replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, '//***@');
  for (const x of secret ? [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)] : []) s = s.split(x).join('***');
  return s;
}

export function friendly(e: unknown, t: Target): ApiError {
  if (e instanceof ApiError) return e;
  const raw = (e ?? {}) as Raw;
  const reason = reasonOf(raw);
  if (reason) return sourceError(SENTENCE[reason](t));
  const text = scrub(String(raw.message ?? e), t.secret).replace(/\s+/g, ' ').slice(0, 200);
  return sourceError(`${t.label}에서 오류를 알려 왔습니다: ${text}`);
}

/** 드라이버 패키지는 처음 쓸 때 불러온다. 쓰지 않는 종류의 패키지가 없어도 서버는 뜬다 */
export type Loader = (name: string) => Promise<any>;
export const loadPackage: Loader = async (name) => {
  try { const m = await import(name) as { default?: unknown }; return m.default ?? m; } catch (e) {
    if ((e as { code?: string }).code === 'ERR_MODULE_NOT_FOUND') throw sourceError(`이 종류를 쓰려면 서버에 ${name} 패키지가 필요합니다. 설치 폴더에서 'npm install ${name}'을 실행한 뒤 다시 시작해 주세요.`);
    throw e;
  }
};

// 연결 종류마다 화면에 보일 이름, 설명, 입력 칸. key가 'secret'인 칸은 암호화해 따로 저장한다.
import type { ConnectorConfig, ConnectorKind, ConnectorKindMeta } from './types.ts';

type Field = ConnectorKindMeta['fields'][number];

export const TLS_OPTIONS = ['끔', '켬', '켬(인증서 확인 안 함)'];
export const REST_AUTH = ['없음', 'Bearer 토큰', '아이디와 비밀번호', '헤더 열쇠'];
export const REST_PAGING = ['없음', '쪽 번호', '다음 주소'];

const host: Field = { key: 'host', label: '서버 주소', type: 'text', required: true, placeholder: 'erp-db.회사.co.kr 또는 10.0.0.15' };
const port = (n: number): Field => ({ key: 'port', label: '포트', type: 'number', required: true, default: n });
const user: Field = { key: 'user', label: '사용자', type: 'text', required: true, help: '읽기 권한만 있는 계정을 따로 만들어 쓰시기를 권합니다.' };
const secret: Field = { key: 'secret', label: '비밀번호', type: 'password' };
const company: Field = { key: 'company', label: '회사 코드', type: 'text', placeholder: '예: 1000', help: '한 DB에 여러 회사의 자료가 함께 있으면 이 법인의 코드를 적습니다. 그 회사의 자료만 읽습니다.' };
const tls = (def: string): Field => ({ key: 'tls', label: '암호화 접속(TLS)', type: 'select', options: TLS_OPTIONS, default: def });
const ca: Field = { key: 'ca', label: '인증서', type: 'textarea', placeholder: '-----BEGIN CERTIFICATE-----', help: '회사에서 직접 만든 인증서를 쓰면 붙여 넣습니다.' };

export const CONNECTOR_KINDS: ConnectorKindMeta[] = [
  { kind: 'sample', label: '견본 ERP', desc: '이 법인의 자료를 실제 ERP의 표 모양으로 보여 줍니다. 연결 과정을 연습할 때 씁니다.', demo: true, fields: [] },
  { kind: 'file', label: '파일(CSV, 엑셀)', desc: 'ERP에서 내려받은 CSV나 엑셀 파일을 올립니다. 시트 하나가 표 하나가 됩니다.', demo: true, fields: [company] },
  { kind: 'postgres', label: 'PostgreSQL', desc: 'PostgreSQL 10 이상에 읽기 전용으로 접속합니다.', demo: false, fields: [host, port(5432), { key: 'database', label: 'DB 이름', type: 'text', required: true }, { key: 'schema', label: '스키마', type: 'text', placeholder: 'public', help: '비워 두면 볼 수 있는 모든 스키마를 보여 줍니다.' }, user, secret, tls('끔'), ca, company] },
  { kind: 'mysql', label: 'MySQL, MariaDB', desc: 'MySQL 5.7 이상 또는 MariaDB 10 이상에 읽기 전용으로 접속합니다.', demo: false, fields: [host, port(3306), { key: 'database', label: 'DB 이름', type: 'text', required: true }, user, secret, tls('끔'), ca, company] },
  { kind: 'mssql', label: 'SQL Server', desc: 'SQL Server 2012 이상에 접속합니다. 더존 iU처럼 국내 ERP에서 많이 씁니다.', demo: false, fields: [{ ...host, placeholder: '10.0.0.15 또는 10.0.0.15\\ERP', help: '이름 있는 인스턴스는 주소 뒤에 \\와 이름을 붙입니다. 그때 포트는 쓰지 않습니다.' }, port(1433), { key: 'database', label: 'DB 이름', type: 'text', required: true }, { key: 'schema', label: '스키마', type: 'text', placeholder: 'dbo', help: '비워 두면 볼 수 있는 모든 스키마를 보여 줍니다.' }, user, secret, tls('켬'), ca, company] },
  { kind: 'oracle', label: 'Oracle', desc: 'Oracle 12.1 이상에 접속합니다. 별도 프로그램을 설치하지 않아도 됩니다.', demo: false, fields: [host, port(1521), { key: 'service', label: '서비스 이름', type: 'text', required: true, placeholder: 'ORCLPDB1' }, { key: 'schema', label: '스키마', type: 'text', placeholder: 'SAPSR3', help: '표의 주인입니다. 비워 두면 접속한 사용자의 표를 보여 줍니다.' }, user, secret, { ...tls('끔'), options: TLS_OPTIONS.slice(0, 2) }, ca, company] },
  { kind: 'sqlite', label: 'SQLite 파일', desc: '서버의 자료 폴더 안 import 폴더에 넣어 둔 SQLite 파일을 읽습니다.', demo: false, fields: [{ key: 'file', label: '파일 이름', type: 'text', required: true, placeholder: 'erp.db' }, company] },
  { kind: 'rest', label: 'REST API', desc: 'JSON으로 답하는 주소에서 자료를 받아 옵니다.', demo: false, fields: [
    { key: 'url', label: '기본 주소', type: 'text', required: true, placeholder: 'https://api.회사.co.kr/v1/' },
    { key: 'paths', label: '표와 경로', type: 'textarea', required: true, placeholder: 'vendors = vendors?active=1\npayments = payments', help: '한 줄에 하나씩 "표 이름 = 경로"로 적습니다.' },
    { key: 'rows', label: '자료 위치', type: 'text', placeholder: 'data.items', help: '응답 안에서 목록이 들어 있는 곳입니다. 응답이 바로 목록이면 비워 둡니다.' },
    { key: 'auth', label: '인증 방법', type: 'select', options: REST_AUTH, default: '없음' },
    { key: 'user', label: '아이디', type: 'text', help: '인증 방법이 아이디와 비밀번호일 때 적습니다.' },
    { key: 'header', label: '헤더 이름', type: 'text', placeholder: 'X-Api-Key', help: '인증 방법이 헤더 열쇠일 때 적습니다.' },
    { ...secret, label: '토큰 또는 비밀번호' },
    { key: 'paging', label: '쪽 나눔', type: 'select', options: REST_PAGING, default: '없음' },
    { key: 'pageParam', label: '쪽 번호 이름', type: 'text', placeholder: 'page' },
    { key: 'nextPath', label: '다음 주소 위치', type: 'text', placeholder: 'links.next' }, company,
  ] },
];

export const KIND: Record<ConnectorKind, ConnectorKindMeta> = Object.fromEntries(CONNECTOR_KINDS.map((k) => [k.kind, k])) as Record<ConnectorKind, ConnectorKindMeta>;

/** 비밀번호가 어디로 가는지 정하는 칸. 바뀌면 저장된 비밀번호를 쓰지 않는다 */
export const SECRET_BOUND = ['host', 'port', 'user', 'service', 'tls', 'ca', 'url', 'auth', 'header'];

/** 목록에 보일 접속 주소 */
export function endpointOf(kind: ConnectorKind, c: ConnectorConfig): string {
  switch (kind) {
    case 'sample': return '데모 자료';
    case 'file': return String(c.files ?? '올린 파일');
    case 'sqlite': return String(c.file ?? '');
    case 'rest': return String(c.url ?? '');
    case 'oracle': return `${c.host}:${c.port}/${c.service}`;
    default: return `${c.host}:${c.port}/${c.database}`;
  }
}

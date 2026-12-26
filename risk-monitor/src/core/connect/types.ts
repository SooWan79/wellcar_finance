// 데이터 커넥터의 약속. 드라이버는 원천에서 읽기만 한다.

export type ConnectorKind = 'postgres' | 'mysql' | 'mssql' | 'oracle' | 'sqlite' | 'file' | 'rest' | 'sample';

export interface ConnectorKindMeta {
  kind: ConnectorKind;
  label: string;
  desc: string;
  /** 데모(브라우저)에서도 실제로 동작하는지 */
  demo: boolean;
  fields: { key: string; label: string; type: 'text' | 'number' | 'password' | 'select' | 'textarea'; required?: boolean; placeholder?: string; options?: string[]; default?: string | number; help?: string }[];
}

export type SourceValue = string | number | boolean | Date | null | Uint8Array | bigint;
export type SourceRow = Record<string, SourceValue>;

export interface SourceTable { name: string; label?: string; rows?: number | null; kind: 'table' | 'view' | 'sheet'; /** 엑셀의 머리글 위에 적힌 제목 */ title?: string }
export interface SourceColumn {
  name: string;
  type: string;
  label?: string;
  nullable?: boolean;
  sample?: string[];
  /** 표 위에 '(단위: 천원)'이라고 적혀 있으면 1000. 금액 열에만 뜻이 있다 */
  unit?: number;
  /** 점으로 천 단위를 나눈 숫자가 적힌 열. 점 뒤가 모두 세 자리라 소수점일 수도 있으면 maybe */
  dots?: 'sure' | 'maybe';
}

export interface ConnectorConfig { [key: string]: string | number | boolean | undefined }

/** 연결 하나. 다 쓰면 close */
export interface SourceConnection {
  /** 연결 확인. 서버 종류와 버전을 돌려준다 */
  ping(): Promise<{ version: string }>;
  tables(): Promise<SourceTable[]>;
  columns(table: string): Promise<SourceColumn[]>;
  /** 원천이 건수를 알려 주지 않으면(REST) null */
  count(table: string, where?: SourceFilter[] | null): Promise<number | null>;
  /** 묶음 단위로 읽는다. columns가 비면 모든 열. 접속이 하나라 한 번에 한 표만 읽을 수 있다 */
  read(table: string, opts: ReadOptions): AsyncIterable<SourceRow[]>;
  close(): Promise<void>;
  /** 글자로 된 번호를 한 글자씩 견주는 원천(DB). 여기서는 P10이 P9보다 앞이다 */
  textOrder?: boolean;
  /** 이미 모두 읽어 둔 원천(올린 파일, 견본). 여러 번 끝까지 읽어도 원천에 짐이 되지 않는다 */
  local?: boolean;
}

/** where의 조건은 모두 만족해야 한다 */
export interface ReadOptions { columns?: string[]; where?: SourceFilter[] | null; batch: number; limit?: number }

/** 읽을 행을 고르는 조건. 값은 드라이버가 매개변수로 묶는다 */
export type SourceFilter =
  | { column: string; op: '>' | '>='; value: string | number }
  | { column: string; op: 'in'; value: (string | number)[] };

export interface ConnectorDrivers {
  /** 이 환경에서 쓸 수 있는 종류 */
  available(): ConnectorKind[];
  open(kind: ConnectorKind, config: ConnectorConfig, secret: string | null): Promise<SourceConnection>;
}

export type TransformName =
  | 'none' | 'trim' | 'number' | 'int' | 'date' | 'datetime' | 'month' | 'upper'
  | 'flag' | 'code' | 'concat' | 'fx_krw' | 'minus_sign' | 'strip_zero' | 'sap_amount' | 'fx_rate' | 'either' | 'fx_either' | 'side' | 'made';

/** 12/01/2026이나 26/12/01처럼 숫자만 봐서는 어느 것이 월인지 알 수 없는 날짜의 순서 */
export type DateOrder = 'ymd' | 'mdy' | 'dmy';

export interface ColumnMapping {
  /**
   * 원천 열. 붙인 표의 열은 '표이름.열'로 적는다. 여러 개를 쓰는 변환:
   * concat 이어 붙이기 · datetime [날짜, 시각] · month [연도, 월] · fx_krw [금액, 통화, 날짜]
   * · sap_amount [금액, 통화, 가격단위] · code 값들을 '|'로 이어 변환표에서 찾기
   * · fx_rate [환율, 환율단위]. 환율단위 열이 없으면 100 단위로 고시하는 통화만 100으로 나눈다
   * · either, fx_either [금액, 다른 금액] 0이 아닌 쪽. fx_either는 환율까지 곱한다 · side [출금액, 입금액] 어느 쪽에 금액이 있는지로 출금과 입금을 가른다
   * · made [날짜, 금액, 상대…] 번호가 없는 자료에 내용으로 번호를 지어 붙인다. 같은 자료를 다시 올려도 같은 번호가 된다
   */
  from?: string[];
  /** 모든 행에 같은 값을 넣을 때 */
  value?: string | number | null;
  transform?: TransformName;
  /** code 변환표. 예: {"S": "정상", "X": "거래중지"}. "*"는 나머지 모두 */
  codes?: Record<string, string>;
  /** 읽은 숫자에 곱하는 수. 천원 단위로 적힌 금액이면 1000 */
  factor?: number;
  /** 번호 앞에 붙이는 글자. 두 원천의 번호가 겹칠 때 쓴다 */
  prefix?: string;
  /** 날짜의 연, 월, 일 순서. 열 전체를 보고 하나로 정한다. 적지 않으면 읽을 때 값을 훑어 정한다 */
  order?: DateOrder;
  /** 숫자로 적은 시각이 시분초(hms)인지 시분(hm)인지. 날짜의 순서처럼 열 전체를 보고 정한다 */
  clock?: 'hms' | 'hm';
  /** 숫자의 점이 천 단위(group)인지 소수점(decimal)인지 사람이 고른 것. 적지 않으면 열 전체를 보고 정한다 */
  dots?: 'group' | 'decimal';
  /** 연결 가능성 0~100. 자동 매핑이 채운다 */
  confidence?: number;
}

/** 원천이 여러 표로 나뉘어 있을 때(전표 머리와 줄처럼) 열쇠로 찾아 붙이는 표 */
export interface Lookup {
  source: string;
  /** 열 이름이 같아 함께 찾는 표. 달마다 나뉜 전표 머리가 그렇다 */
  more?: string[];
  /** 열 이름 앞에 쓸 별명. 같은 표를 두 번 붙일 때만 필요하다 */
  as?: string;
  /** {붙일 표의 열: 주 표의 열}. 앞에서 붙인 표의 열은 '표이름.열' */
  on: Record<string, string>;
  /** 맞는 행이 여러 개일 때 더할 열. 나머지 열은 첫 행의 값을 쓴다 */
  sum?: string[];
  filter?: RowFilter[];
  /** 맞는 행이 없으면 주 표의 행도 버린다 */
  required?: boolean;
}
/** 전표 한 건이 차변 줄과 대변 줄로 나뉜 분개장을 전표마다 묶어 차변과 대변의 짝으로 읽는 방법(lines.ts) */
export interface LinePair {
  /** 한 전표를 알아보는 열. 번호가 날마다 새로 시작하면 [날짜, 번호] */
  entry: string[];
  /** 차변금액과 대변금액의 열. 금액이 한 열이면 둘이 같고 side로 가른다. side도 없으면 양수가 차변, 음수가 대변이다 */
  debit: string;
  credit: string;
  /** 차변 줄인지 대변 줄인지 적힌 열과 그 값. 값이 여럿이면 쉼표로 잇는다('차변, 결차') */
  side?: { column: string; debit: string; credit: string };
  /** 번호와 날짜가 전표의 첫 줄에만 있는 엑셀이면, 빈 칸을 윗줄과 같은 값으로 읽는다 */
  down?: boolean;
}
/** 이 값인 행만 읽는다. 예: 회사 코드, 전표 유형. 빈 글자는 그 칸이 빈 행이다. skip은 읽지 않기로 사람이 확인한 값이라 수집할 때 다시 묻지 않는다 */
export interface RowFilter { column: string; values: string[]; skip?: string[] }

export interface TableMapping {
  /** 표준 표 이름 */
  target: string;
  /** 원천 표 이름 */
  source: string;
  /** 열 이름이 같아 이어서 읽는 원천 표. 달마다 나뉜 파일이 그렇다 */
  more?: string[];
  lookups?: Lookup[];
  /** 차변과 대변이 줄로 나뉜 전표를 묶는 방법 */
  pair?: LinePair;
  /** 줄마다 되풀이되는 값에서 한 번씩만 뽑아 아직 없는 것만 더한다. 분개장에 적힌 계정과목이 그렇다 */
  once?: boolean;
  filter?: RowFilter[];
  /** 회사가 적힌 열이 없지만 모두 이 법인의 자료라고 사람이 확인했다 */
  whole?: boolean;
  /** entity_code에 회사 코드 열을 이으면 값은 쓰지 않고, 여러 회사가 섞였는지만 확인한다 */
  columns: Record<string, ColumnMapping>;
  /** replace 전체 교체, append 새 자료만 */
  mode: 'replace' | 'append';
  /** append일 때 기준이 되는 원천 열(날짜나 일련번호) */
  watermarkColumn?: string;
  enabled: boolean;
  /** 어디서 온 매핑인지: 'SAP 표준', '이름 비교', '직접 지정' */
  origin?: string;
}

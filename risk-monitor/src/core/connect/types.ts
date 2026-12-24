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

export interface SourceTable { name: string; label?: string; rows?: number | null; kind: 'table' | 'view' | 'sheet' }
export interface SourceColumn { name: string; type: string; label?: string; nullable?: boolean; sample?: string[] }

export interface ConnectorConfig { [key: string]: string | number | boolean | undefined }

/** 연결 하나. 다 쓰면 close */
export interface SourceConnection {
  /** 연결 확인. 서버 종류와 버전을 돌려준다 */
  ping(): Promise<{ version: string }>;
  tables(): Promise<SourceTable[]>;
  columns(table: string): Promise<SourceColumn[]>;
  count(table: string, where?: SourceFilter | null): Promise<number>;
  /** 묶음 단위로 읽는다. columns가 비면 모든 열 */
  read(table: string, opts: { columns?: string[]; where?: SourceFilter | null; batch: number; limit?: number }): AsyncIterable<SourceRow[]>;
  close(): Promise<void>;
}

/** 증분 수집 조건. 값은 드라이버가 매개변수로 묶는다 */
export interface SourceFilter { column: string; op: '>' | '>='; value: string | number }

export interface ConnectorDrivers {
  /** 이 환경에서 쓸 수 있는 종류 */
  available(): ConnectorKind[];
  open(kind: ConnectorKind, config: ConnectorConfig, secret: string | null): Promise<SourceConnection>;
}

export type TransformName =
  | 'none' | 'trim' | 'number' | 'int' | 'date' | 'datetime' | 'month' | 'upper'
  | 'flag' | 'code' | 'concat' | 'fx_krw' | 'minus_sign' | 'strip_zero';

export interface ColumnMapping {
  /** 원천 열. 여러 개면 이어 붙인다(concat) */
  from?: string[];
  /** 모든 행에 같은 값을 넣을 때 */
  value?: string | number | null;
  transform?: TransformName;
  /** code 변환표. 예: {"S": "정상", "X": "거래중지"} */
  codes?: Record<string, string>;
  /** 연결 가능성 0~100. 자동 매핑이 채운다 */
  confidence?: number;
}

export interface TableMapping {
  /** 표준 표 이름 */
  target: string;
  /** 원천 표 이름 */
  source: string;
  columns: Record<string, ColumnMapping>;
  /** replace 전체 교체, append 새 자료만 */
  mode: 'replace' | 'append';
  /** append일 때 기준이 되는 원천 열(날짜나 일련번호) */
  watermarkColumn?: string;
  enabled: boolean;
  /** 어디서 온 매핑인지: 'SAP 표준', '이름 비교', '직접 지정' */
  origin?: string;
}

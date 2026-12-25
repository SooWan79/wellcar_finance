// 화면에 보이는 표를 엑셀 파일로 저장한다
import type { SqlResult } from '../../core/api/contract.ts';
import { writeXlsx } from '../../core/connect/xlsx-write.ts';
import type { SheetData } from '../../core/connect/xlsx-write.ts';
import { saveFile } from './host.ts';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** 파일 이름에 쓸 수 없는 글자를 뺀다 */
const fileName = (s: string): string => `${s.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || '자료'}.xlsx`;
export const saveSheets = (name: string, sheets: SheetData[]): Promise<void> => saveFile(fileName(name), writeXlsx(sheets), XLSX);
/** 조회 결과 하나를 시트로. 숫자는 숫자로, 머리글은 화면에 보이는 우리말로 적는다 */
export const resultSheet = (name: string, d: Pick<SqlResult, 'columns' | 'result'>): SheetData => ({ name, columns: d.columns.map((c) => ({ header: c.label, format: c.format })), rows: d.result.rows });

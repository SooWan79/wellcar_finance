// 지어낸 CSV를 실제 회사의 파일처럼 올려 맞추고 받아 보는 시험 도구
import { deflateRawSync } from 'node:zlib';
import { automap } from '../../src/core/connect/automap.ts';
import { readFiles } from '../../src/core/connect/files.ts';
import { memorySource } from '../../src/core/connect/memory.ts';
import { syncAll } from '../../src/core/connect/sync.ts';
import type { Watermark } from '../../src/core/connect/sync.ts';
import type { TableMapping } from '../../src/core/connect/types.ts';
import { TODAY } from './fixture.ts';
import type { Fixture } from './fixture.ts';

export const KR = { entity_code: 'KR10', currency: 'KRW', timezone: 'Asia/Seoul', country: 'KR' };

export interface FeedOptions { company?: string; names?: string[]; /** 등록해 둔 다른 법인의 이름들 */ rivals?: string[]; country?: string; currency?: string; mappings?: TableMapping[]; watermarks?: Map<string, Watermark>; today?: string }

/** 파일 이름마다 CSV 글이나 엑셀 파일을 주면 저절로 맞추고 수집까지 한다. CSV는 줄 앞뒤의 빈칸을 뺀다 */
export async function feed(f: Fixture, files: Record<string, string | Uint8Array>, o: FeedOptions = {}) {
  const tables = await readFiles(Object.entries(files).map(([name, x]) => (typeof x === 'string' ? { name: `${name}.csv`, data: Buffer.from(x.trim().split('\n').map((l) => l.trim()).join('\n')) } : { name: `${name}.xlsx`, data: x })));
  const source = memorySource({ version: '시험', tables: async () => tables });
  const entity = { ...KR, country: o.country ?? 'KR', currency: o.currency ?? 'KRW', names: o.names, rivals: o.rivals };
  const mappings = o.mappings ?? await automap(source, { entity, company: o.company });
  const out = await syncAll({ mart: f.mart, runId: 'R1', entity, source, mappings, watermarks: o.watermarks ?? new Map(), today: o.today ?? TODAY, send: () => {}, company: o.company });
  const of = (target: string) => mappings.find((m) => m.target === target);
  return {
    source, mappings, out, of,
    /** 표준 열 → 원천 열 */
    cols: (target: string): Record<string, string> => Object.fromEntries(Object.entries(of(target)?.columns ?? {}).filter(([, x]) => x.from?.length).map(([k, x]) => [k, x.from!.join('+')])),
    /** 이름이 같은 적재 점검의 [상태, 글] */
    said: (name: string) => out.checks.filter((c) => c.name === name).map((c) => [c.status, c.detail]),
    /** 통과하지 않은 점검 */
    wrong: out.checks.filter((c) => c.status !== '통과').map((c) => `${c.status} ${c.name}: ${c.detail}`),
    all: <T = Record<string, unknown>>(sql: string): T[] => f.mart.all<T & object>(sql).map((r) => ({ ...r }) as T),
  };
}

/** 압축을 쓰는 작은 ZIP을 만든다 */
export function zip(files: Record<string, string | Buffer>): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text);
    const body = deflateRawSync(raw);
    const n = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, body); central.push(c, n); at += 30 + n.length + body.length;
  }
  const dir = Buffer.concat(central);
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, dir, e]));
}

/** 시트마다 칸과 합친 칸('A2:A4')을 적어 엑셀 파일을 만든다. hide에 적은 시트는 숨긴다 */
export function xlsx(sheets: Record<string, { rows: (string | number | null)[][]; merge?: string[] }>, hide: string[] = []): Uint8Array {
  const esc = (v: string) => v.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  const names = Object.keys(sheets);
  const cell = (v: string | number | null, r: number, c: number) => (v == null ? '' : `<c r="${String.fromCharCode(65 + c)}${r + 1}"${typeof v === 'number' ? `><v>${v}</v>` : ` t="inlineStr"><is><t>${esc(v)}</t></is>`}</c>`);
  return zip({
    'xl/workbook.xml': `<workbook xmlns:r="r"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}"${hide.includes(n) ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships>${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="t" Target="/xl/worksheets/s${i + 1}.xml"/>`).join('')}</Relationships>`,
    ...Object.fromEntries(names.map((n, i) => [`xl/worksheets/s${i + 1}.xml`, `<worksheet><sheetData>${sheets[n].rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => cell(v, y, x)).join('')}</row>`).join('')}</sheetData>${sheets[n].merge?.length ? `<mergeCells count="${sheets[n].merge!.length}">${sheets[n].merge!.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}</worksheet>`])),
  });
}

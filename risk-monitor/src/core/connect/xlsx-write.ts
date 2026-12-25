// 엑셀(xlsx) 파일을 만든다. 압축은 하지 않는다. 그대로 인쇄해도 읽히게 가로 용지에 맞추고 머리글을 쪽마다 되풀이한다.
import type { ValueFormat } from '../types.ts';

export interface SheetData {
  name: string;
  columns: { header: string; width?: number; format?: ValueFormat }[];
  rows: (string | number | null)[][];
  /** 열이 많은 표를 가로 몇 쪽에 나눠 인쇄할지와 쪽마다 되풀이할 왼쪽 열의 수. 적지 않으면 한 쪽 폭에 맞춘다 */
  print?: { wide: number; repeat: number };
}

const enc = new TextEncoder();
/** XML에 넣을 수 없는 제어 문자를 지우고 특수 문자를 바꾼다 */
// eslint-disable-next-line no-control-regex
const esc = (s: string): string => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// cellXfs의 순서. 줄을 바꾼 칸이 있으면 줄이 높아지므로 모두 위에 맞춘다. 0번은 빈 칸이 쓰는 기본 모양이다
const [HEAD, DATE, TIME, TEXT, WRAP, TEXT_WRAP, COMMA, PERCENT, PLAIN] = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const xf = (format: number, o: { head?: boolean; wrap?: boolean; quote?: boolean } = {}): string => {
  const look = o.head ? 'fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"' : 'fontId="0" fillId="0" borderId="0" xfId="0"';
  return `<xf numFmtId="${format}" ${look}${o.quote ? ' quotePrefix="1"' : ''}${format ? ' applyNumberFormat="1"' : ''} applyAlignment="1"><alignment vertical="${o.head ? 'center' : 'top'}"${o.head || o.wrap ? ' wrapText="1"' : ''}/></xf>`;
};
const XFS = [xf(0), xf(0, { head: true }), xf(164), xf(165), xf(49, { quote: true }), xf(0, { wrap: true }), xf(49, { quote: true, wrap: true }), xf(3), xf(166), xf(0)];
const FONT = '<sz val="11"/><name val="맑은 고딕"/>';
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd\\ hh:mm:ss"/><numFmt numFmtId="166" formatCode="0.0&quot;%&quot;"/></numFmts><fonts count="2"><font>${FONT}</font><font><b/>${FONT}</font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDEFF2"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF8A919C"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${XFS.length}">${XFS.join('')}</cellXfs></styleSheet>`;

function columnName(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** 엑셀이 받아들이는 시트 이름: 31자 이하, []:*?/\ 없이, 서로 다르게 */
function sheetNames(sheets: SheetData[]): string[] {
  const used = new Set<string>();
  return sheets.map((s, i) => {
    const base = s.name.replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || `시트${i + 1}`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base.slice(0, 27)} (${n})`;
    used.add(name.toLowerCase());
    return name;
  });
}

/** 화면에서 차지하는 폭. 한글은 두 칸이다 */
const wide = (v: string | number | null): number => String(v ?? '').split('\n').reduce((m, l) => Math.max(m, l.replace(/[^\x00-\xff]/g, '00').length), 0);

function cell(ref: string, v: string | number | null, width: number, number: number): string {
  if (v == null || v === '') return '';
  if (typeof v === 'number') return Number.isFinite(v) ? `<c r="${ref}" s="${number}"><v>${v}</v></c>` : '';
  const d = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}):(\d{2}))?$/.exec(v);
  if (d && +d[1] >= 1901) {
    const serial = (Date.UTC(+d[1], +d[2] - 1, +d[3], +(d[4] ?? 0), +(d[5] ?? 0), +(d[6] ?? 0)) - Date.UTC(1899, 11, 30)) / 86_400_000;
    return `<c r="${ref}" s="${d[4] ? TIME : DATE}"><v>${serial}</v></c>`;
  }
  // 수식처럼 보이는 글은 글자로 적고, 줄이 여럿이거나 칸보다 길면 칸 안에서 줄을 바꾼다
  const formula = /^[=+\-@\t\r]/.test(v), wrap = v.includes('\n') || wide(v) > width;
  const style = formula ? (wrap ? TEXT_WRAP : TEXT) : wrap ? WRAP : PLAIN;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(v.slice(0, 32_767))}</t></is></c>`;
}

/** 숫자 열의 모양. 만이 넘는 정수가 있으면 금액이나 건수로 보고 쉼표를 찍는다 */
function numberStyle(s: SheetData, i: number): number {
  if (s.columns[i].format === 'pct') return PERCENT;
  let big = false;
  for (const r of s.rows) {
    const v = r[i];
    if (typeof v !== 'number') continue;
    if (!Number.isInteger(v)) return PLAIN;
    if (Math.abs(v) >= 10_000) big = true;
  }
  return big ? COMMA : PLAIN;
}

function sheetXml(s: SheetData): string {
  // 폭은 앞쪽 200줄에서 가장 긴 값에 맞춘다
  const widths = s.columns.map((c, i) => c.width ?? Math.min(48, Math.max(10, wide(c.header) + 2, ...s.rows.slice(0, 200).map((r) => wide(r[i]) + 2))));
  const numbers = s.columns.map((_, i) => numberStyle(s, i));
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  const head = s.columns.map((c, i) => `<c r="${columnName(i)}1" s="${HEAD}" t="inlineStr"><is><t xml:space="preserve">${esc(c.header)}</t></is></c>`).join('');
  const body = s.rows.map((r, y) => `<row r="${y + 2}">${r.map((v, x) => cell(`${columnName(x)}${y + 2}`, v, widths[x] ?? 10, numbers[x] ?? PLAIN)).join('')}</row>`).join('');
  const filter = s.columns.length && s.rows.length > 1 ? `<autoFilter ref="A1:${columnName(s.columns.length - 1)}${s.rows.length + 1}"/>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols ? `<cols>${cols}</cols>` : ''}<sheetData><row r="1">${head}</row>${body}</sheetData>${filter}<printOptions gridLines="1"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" fitToWidth="${s.print?.wide ?? 1}" fitToHeight="0" orientation="landscape"/><headerFooter><oddFooter>&amp;L&amp;A&amp;R&amp;P / &amp;N</oddFooter></headerFooter></worksheet>`;
}

/** 쪽마다 되풀이할 머리글 줄과 왼쪽 열 */
function printTitles(s: SheetData, name: string): string {
  const sheet = `'${name.replace(/'/g, "''")}'!`;
  return `${s.print?.repeat ? `${sheet}$A:$${columnName(s.print.repeat - 1)},` : ''}${sheet}$1:$1`;
}

export function writeXlsx(sheets: SheetData[]): Uint8Array {
  const names = sheetNames(sheets);
  const each = (f: (i: number) => string) => sheets.map((_, i) => f(i + 1)).join('');
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  return zipStore([
    ['[Content_Types].xml', `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${each((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)}</Types>`],
    ['_rels/.rels', `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${xml}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets>${each((i) => `<sheet name="${esc(names[i - 1])}" sheetId="${i}" r:id="rId${i}"/>`)}</sheets><definedNames>${each((i) => `<definedName name="_xlnm.Print_Titles" localSheetId="${i - 1}">${esc(printTitles(sheets[i - 1], names[i - 1]))}</definedName>`)}</definedNames></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${each((i) => `<Relationship Id="rId${i}" Type="${REL}/worksheet" Target="worksheets/sheet${i}.xml"/>`)}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES],
    ...sheets.map((s, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]),
  ]);
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i += 1) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zipStore(files: [string, string][]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let at = 0;
  const bytes = (...fields: [size: 2 | 4, value: number][]): Uint8Array => {
    const b = new DataView(new ArrayBuffer(fields.reduce((n, f) => n + f[0], 0)));
    let o = 0;
    for (const [size, v] of fields) { if (size === 2) b.setUint16(o, v, true); else b.setUint32(o, v, true); o += size; }
    return new Uint8Array(b.buffer);
  };
  for (const [name, text] of files) {
    const n = enc.encode(name);
    const data = enc.encode(text);
    // 2048은 파일 이름이 UTF-8이라는 표시, 33은 1980-01-01
    const common: [2 | 4, number][] = [[2, 20], [2, 2048], [2, 0], [2, 0], [2, 33], [4, crc32(data)], [4, data.length], [4, data.length], [2, n.length], [2, 0]];
    parts.push(bytes([4, 0x04034b50], ...common), n, data);
    central.push(bytes([4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]), n);
    at += 30 + n.length + data.length;
  }
  const size = central.reduce((s, b) => s + b.length, 0);
  const all = [...parts, ...central, bytes([4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0])];
  const out = new Uint8Array(at + size + 22);
  let o = 0;
  for (const b of all) { out.set(b, o); o += b.length; }
  return out;
}

// 올린 CSV와 엑셀을 표로 읽는다. 시트 하나가 표 하나다.
import { badRequest } from '../context.ts';
import { inKorean } from './abroad.ts';
import { memorySource } from './memory.ts';
import type { MemoryTable } from './memory.ts';
import { scaleOf } from './fx.ts';
import { dotsOf, parseDateTime, parseNumber, serialToDateTime } from './parse.ts';
import type { SourceConnection, SourceRow, SourceValue } from './types.ts';
import { openZip } from './zip.ts';

export interface UploadedFile { name: string; data: Uint8Array }

export const FILE_LIMIT = 20 * 1024 * 1024;
export const FILE_TYPES = ['csv', 'tsv', 'txt', 'xlsx'];
const UNPACKED_LIMIT = 200 * 1024 * 1024;
const MAX_ROWS = 1_000_000;
const MAX_COLUMNS = 500;

type Cell = SourceValue;
/** down은 위아래로 합친 칸. 엑셀은 맨 윗칸에만 값을 적어 둔다 */
interface Grid { name: string; label: string; rows: Cell[][]; down?: { col: number; from: number; to: number }[] }

export const extension = (name: string): string => (/\.([^.]+)$/.exec(name)?.[1] ?? '').toLowerCase();

export function openFiles(files: UploadedFile[]): SourceConnection {
  let parsed: Promise<MemoryTable[]> | null = null;
  const tables = () => { parsed ??= readFiles(files); return parsed; };
  return memorySource({ version: `파일 ${files.length}개`, tables });
}

/** hidden을 주면 읽지 않은 숨긴 시트의 이름을 담는다 */
export async function readFiles(files: UploadedFile[], hidden?: string[]): Promise<MemoryTable[]> {
  const out: MemoryTable[] = [];
  for (const f of files) {
    const base = f.name.replace(/\.[^.]+$/, '');
    let grids: Grid[];
    try {
      if (extension(f.name) === 'xlsx') { const x = await readXlsx(f.data, base); grids = x.grids; hidden?.push(...x.hidden.map((n) => `${f.name}의 '${n}'`)); } else grids = [{ name: base, label: base, rows: parseCsv(decodeText(f.data)) }];
    } catch (e) {
      throw e instanceof Error && e.name === 'ApiError' ? badRequest(`${f.name}: ${e.message}`) : e;
    }
    for (const g of grids) { const t = toTable(g); if (t) out.push(t); }
  }
  return out;
}

// ───────────── 표 만들기 ─────────────

const filled = (c: Cell | undefined): boolean => c != null && c !== '';
/** 숫자와 줄표뿐인 '110-222-333444'나 '2026-11-01 ~ 2026-11-30'은 열의 이름이 아니다 */
const looksLikeName = (c: Cell): boolean => typeof c === 'string' && parseNumber(c) === undefined && !parseDateTime(c) && !/^[\d\s*./~()-]{7,}$/.test(c);
/** 열 이름에 흔히 쓰는 말 */
const HEADING = /(일자|일시|날짜|시간|시각|번호|금액|명|코드|구분|적요|잔액|수량|단가|계정|과목|부서|상태|비고|내용|유형|종류|여부|통화|은행|계좌|거래처|담당자?|합계|세액|가액|입금|출금|차변|대변|거래점)(\s*\(.*\))?$|date|time|\bno\b|amount|name|code|type|memo|desc|balance|currency|status/i;

/** 제목이나 합계가 위에 있는 표가 많다. 칸이 충분히 차 있고 값이 모두 이름처럼 보이는 첫 행을 머리글로 본다 */
export function headerRow(rows: Cell[][]): number {
  const top = rows.slice(0, 30);
  const widest = Math.max(0, ...top.map((r) => r.filter(filled).length));
  const named = (r: Cell[], n: number): boolean => {
    const cells = r.filter(filled) as Cell[];
    if (cells.length < Math.max(widest > 1 ? 2 : 1, widest * 0.6) || !cells.every(looksLikeName)) return false;
    // '코드'가 두 번 나와도 윗줄의 '공급처'와 '품목' 밑에 하나씩 있으면 다른 이름이다
    const groups = twoLines(rows[n - 1], r) ? groupNames(rows[n - 1], r) : [];
    return new Set(r.flatMap((c, i) => (filled(c) ? [`${groups[i] ?? ''}|${c}`] : []))).size >= cells.length * 0.8;
  };
  let hit = top.findIndex(named);
  if (hit < 0) return 0;
  // '예금주 | 누리상사 | 예금종류 | 보통예금'처럼 표만큼 넓은 안내 줄이 머리글 위에 있기도 하다. 아래에 훨씬 더 열 이름다운 줄이 있으면 그 줄이 머리글이다
  const share = (r: Cell[]): number => { const cells = r.filter(filled); return cells.filter((c) => HEADING.test(String(c).trim())).length / Math.max(1, cells.length); };
  for (let [n, far] = [hit + 1, false]; n < top.length; n += 1) {
    if (!top[n].some(filled)) continue;
    if (!named(top[n], n)) { far = true; continue; }
    if (!twoLines(top[hit], top[n]) && share(top[n]) >= share(top[hit]) + (far ? 0.5 : 0.25)) { hit = n; far = false; } else far = true;
  }
  return hit;
}

/** '사용자' 밑에 '사번'과 '성명'이 있는 것처럼 칸을 합쳐 두 줄로 나눈 머리글인지. 아랫줄은 윗줄의 합친 칸 밑에만 이름이 있거나, 모든 칸에 이름이 있다 */
function twoLines(up: Cell[] | undefined, low: Cell[] | undefined): boolean {
  if (!up || !low || ![...up, ...low].every((c) => !filled(c) || looksLikeName(c)) || up.filter(filled).length < 2) return false;
  const under = low.filter(filled);
  // 아랫줄이 꽉 찼으면 윗줄은 두 칸 넘게 거느린 묶음의 이름이다. 제목 줄과 헷갈리지 않게, 묶음 이름이 있어야 갈리는 이름('코드', '코드')이 있거나 짧은 낱말일 때만 본다
  if (up.every((c, i) => !filled(c) || filled(low[i])) && up.filter(filled).length <= under.length * 0.6 && up.some((c, i) => filled(c) && !filled(up[i + 1]) && filled(low[i + 1]))) {
    return new Set(under).size < under.length || up.every((c, i) => !filled(c) || (!filled(up[i + 1]) && /^[가-힣A-Za-z ]{1,10}$/.test(String(c))));
  }
  return low.some((c, i) => filled(c) && !filled(up[i])) && up.some((c, i) => filled(c) && !filled(low[i]))
    && low.every((c, i) => !filled(c) || !filled(up[i]) || (!filled(up[i + 1]) && filled(low[i + 1])));
}

/** 칸마다 위에 있는 묶음의 이름. 마지막 묶음은 어디서 끝나는지 적혀 있지 않아 앞의 묶음만큼만 이어진다고 본다 */
function groupNames(up: Cell[], low: Cell[]): string[] {
  const starts = up.flatMap((c, i) => (filled(c) ? [i] : []));
  const span = Math.max(1, ...starts.slice(1).map((s, k) => s - starts[k]));
  let group = '';
  return low.map((c, i) => {
    if (filled(up[i])) group = filled(c) ? cellText(up[i]) : '';
    else if (i >= starts.at(-1)! + span) group = '';
    return filled(c) ? group : '';
  });
}

const cellText = (c: Cell | undefined): string => (filled(c) ? String(c).replace(/\s+/g, ' ').trim() : '');

/** 머리글 위에 '(단위: 천원)'이라고 적은 줄이 있으면 1000. 열 이름에는 적히지 않아 놓치면 금액이 천분의 일이 된다 */
function unitAbove(rows: Cell[][]): number | undefined {
  for (const r of rows) {
    const line = r.filter(filled).map(cellText).join(' ');
    const said = /단\s*위\s*[:：)\]]?\s*[([]?\s*([^)\]]*)/.exec(line)?.[1] ?? /(?:单\s*位|đơn vị(?: tính)?|đvt|satuan|einheit)\s*[:：]\s*([^)）\]]*)/i.exec(line.normalize('NFC'))?.[1] ?? /\bunits?\s*[:：]\s*([^)\]]*)/i.exec(line)?.[1] ?? /\bin\s+((?:thousands?|millions?|billions?)\b)/i.exec(line)?.[1];
    if (said == null) continue;
    const k = scaleOf(said) ?? (/^(krw|usd|원|￦|₩)?\s*1[,.]?000\b/i.test(said) || /^천\b|^천$/.test(said.trim()) ? 1000 : /^백만$/.test(said.trim()) ? 1e6 : null);
    if (k) return k;
  }
  return undefined;
}
/** 합친 칸을 풀어 아랫줄에도 넣지 않을 열. 한 번 지급한 금액이 줄마다 되풀이되면 합계가 몇 배가 된다 */
const COUNTED = /금액|액$|액\(|잔액|수량|단가|합계|세액|공급가|amount|amt|qty|quantity|price|balance|total/i;
const counted = (name: string): boolean => COUNTED.test(name) || COUNTED.test(inKorean(name) ?? '');

function toTable(g: Grid): MemoryTable | null {
  if (!g.rows.length) return null;
  const at = headerRow(g.rows);
  // 합친 칸이 많으면 아랫줄이 더 차 있어 그 줄이 머리글로 뽑히기도 한다
  const top = twoLines(g.rows[at], g.rows[at + 1]) ? at : twoLines(g.rows[at - 1], g.rows[at]) ? at - 1 : -1;
  const [up, low] = top < 0 ? [[], g.rows[at]] : [g.rows[top], g.rows[top + 1]];
  const body = g.rows.slice((top < 0 ? at : top + 1) + 1).filter((r) => r.some(filled));
  const first = (top < 0 ? at : top + 1) + 1;
  for (const d of g.down ?? []) {
    const v = g.rows[d.from]?.[d.col];
    if (d.from < first || !filled(v) || counted(cellText(low[d.col]) || cellText(up[d.col]))) continue;
    for (let i = d.from + 1; i <= d.to && i < g.rows.length; i += 1) { const r = g.rows[i]; while (r.length < d.col) r.push(null); if (!filled(r[d.col])) r[d.col] = v; }
  }
  const above = g.rows.slice(0, top < 0 ? at : top);
  const unit = unitAbove(above);
  const title = above.flatMap((r) => r.filter(filled).slice(0, 1)).find(looksLikeName);
  const names = new Map<string, number>();
  const groups = up.length ? groupNames(up, low) : [];
  const head = Array.from({ length: Math.min(MAX_COLUMNS, Math.max(up.length, low.length)) }, (_, i) => i).flatMap((i) => {
    let name = cellText(low[i]) || cellText(up[i]);
    if (!name) { if (!body.some((r) => filled(r[i]))) return []; name = `열 ${i + 1}`; }
    const n = (names.get(name) ?? 0) + 1;
    names.set(name, n);
    // 아랫줄이 '코드'뿐이어도 무엇의 코드인지 알 수 있게 윗줄 이름을 함께 적어 둔다. 다른 나라 말로 적은 이름은 우리말을 함께 적는다
    const label = groups[i] ? `${groups[i]} ${name}` : inKorean(name);
    return [{ i, name: n > 1 ? `${name} (${n})` : name, ...(label ? { label } : {}) }];
  });
  if (!head.length) return null;
  const rows = body.map((r) => { const o: SourceRow = {}; for (const h of head) o[h.name] = r[h.i] ?? null; return o; });
  return { name: g.name, label: g.label, kind: 'sheet', ...(title ? { title: cellText(title).slice(0, 80) } : {}), rows, columns: head.map(({ i: _, ...h }) => { const dots = dotsOf(rows.map((r) => r[h.name])); return { ...h, type: typeOf(rows, h.name), ...(unit ? { unit } : {}), ...(dots ? { dots } : {}) }; }) };
}

function typeOf(rows: SourceRow[], name: string): string {
  const v = rows.slice(0, 100).map((r) => r[name]).filter((x) => filled(x));
  if (v.length && v.every((x) => typeof x === 'number')) return '숫자';
  return v.length && v.every((x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}/.test(x)) ? '날짜' : '글자';
}

// ───────────── CSV ─────────────

/** 우리나라 프로그램이 내보내는 CSV는 CP949가 많다. UTF-8로 읽히지 않으면 CP949로 본다 */
export function decodeText(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  if (b.subarray(0, 4000).includes(0)) throw badRequest('글자 파일이 아닙니다. CSV나 xlsx로 저장한 뒤 올려 주세요.');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('euc-kr').decode(b); }
}

function guessDelimiter(s: string): string {
  const counts = new Map([[',', [0]], ['\t', [0]], [';', [0]], ['|', [0]]]);
  let quoted = false;
  let lines = 0;
  for (let i = 0; i < s.length && lines < 20; i += 1) {
    const ch = s[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === '\n') { lines += 1; for (const c of counts.values()) c.push(0); }
    else if (!quoted) { const c = counts.get(ch); if (c) c[c.length - 1] += 1; }
  }
  // 줄마다 개수가 고른 것이 구분자다
  const score = (c: number[]) => { const seen = c.filter((n) => n > 0); const top = Math.max(0, ...seen); return seen.length ? c.filter((n) => n === top).length * 100 + top : 0; };
  return [...counts].sort((a, b) => score(b[1]) - score(a[1]))[0][0];
}

export function parseCsv(text: string): Cell[][] {
  let s = text;
  const hint = /^sep=(.)\r?\n/i.exec(s);
  if (hint) s = s.slice(hint[0].length);
  const sep = hint?.[1] ?? guessDelimiter(s);
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  const push = (v: string) => { row.push(v.trim() || null); };
  const endRow = () => {
    if (row.some(filled)) rows.push(row);
    row = [];
    if (rows.length > MAX_ROWS) throw badRequest('행이 100만 개를 넘습니다. 기간을 나눠 올려 주세요.');
  };
  let i = 0;
  while (i < s.length) {
    if (s[i] === '"') {
      let v = '';
      const from = i;
      let open = true;
      i += 1;
      while (open) {
        const q = s.indexOf('"', i);
        if (q < 0) break;
        v += s.slice(i, q);
        i = q + 1;
        if (s[i] === '"') { v += '"'; i += 1; } else open = false;
      }
      // 닫지 않은 따옴표('"5인치 배관')는 글자다. 다음 따옴표까지 한 칸으로 읽으면 그 사이의 행이 모두 사라진다
      const next = /^ */.exec(s.slice(i, i + 20))![0].length + i;
      if (open || (/[\r\n]/.test(v) && next < s.length && s[next] !== sep && !/[\r\n\t]/.test(s[next]))) { i = from; v = ''; }
      // 닫는 따옴표 뒤에 남은 글자도 버리지 않는다
      while (i < s.length && s[i] !== sep && s[i] !== '\n' && s[i] !== '\r') { v += s[i]; i += 1; }
      push(v);
    } else {
      const from = i;
      while (i < s.length && s[i] !== sep && s[i] !== '\n' && s[i] !== '\r') i += 1;
      push(s.slice(from, i));
    }
    if (s[i] === sep) { i += 1; if (i >= s.length || s[i] === '\n' || s[i] === '\r') row.push(null); }
    if (s[i] === '\r' || s[i] === '\n') { endRow(); i += s[i] === '\r' && s[i + 1] === '\n' ? 2 : 1; }
  }
  endRow();
  return rows;
}

// ───────────── 엑셀 ─────────────

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s: string): string => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e: string) => {
  if (e[0] !== '#') return ENTITIES[e] ?? all;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
}).replace(/_x([0-9A-F]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
const attrRe = new Map<string, RegExp>();
function attr(tag: string, name: string): string | null {
  let re = attrRe.get(name);
  if (!re) { re = new RegExp(`(?:^|\\s)(?:\\w+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`); attrRe.set(name, re); }
  const m = re.exec(tag);
  return m ? unescape(m[1] ?? m[2]) : null;
}
/** <t> 안의 글자만 모은다. 일본어 읽기 표시(rPh)는 뺀다 */
const textIn = (xml: string): string => Array.from(xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g), (m) => unescape(m[1])).join('');

/** 열 번호. 'AB12'는 27 */
function columnIndex(ref: string): number {
  let n = 0;
  for (let i = 0; i < ref.length; i += 1) { const c = ref.charCodeAt(i) - 64; if (c < 1 || c > 26) break; n = n * 26 + c; }
  return n - 1;
}

/** 기본 제공 서식 가운데 날짜와 시각. 27~36, 50~58은 한·중·일 날짜 */
const builtinDate = (id: number): boolean => (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58);
const isDateFormat = (code: string): boolean => /[ymdhs]/i.test(code.replace(/"[^"]*"|\\.|\[(?!h|m|s)[^\]]*\]|_.|\*./gi, '').split(';')[0].replace(/general/i, ''));

function dateStyles(xml: string): boolean[] {
  const custom = new Map(Array.from(xml.matchAll(/<(?:\w+:)?numFmt\s([^>]*)>/g), (m) => [Number(attr(m[1], 'numFmtId')), isDateFormat(attr(m[1], 'formatCode') ?? '')]));
  const xfs = /<(?:\w+:)?cellXfs\b[\s\S]*?<\/(?:\w+:)?cellXfs>/.exec(xml)?.[0] ?? '';
  return Array.from(xfs.matchAll(/<(?:\w+:)?xf\s([^>]*)>/g), (m) => { const id = Number(attr(m[1], 'numFmtId') ?? 0); return custom.get(id) ?? builtinDate(id); });
}

function serialText(n: number, date1904: boolean): string {
  const s = serialToDateTime(n, date1904);
  if (n < 1) return s.slice(11);
  return s.endsWith('00:00:00') ? s.slice(0, 10) : s;
}

async function readXlsx(data: Uint8Array, base: string): Promise<{ grids: Grid[]; hidden: string[] }> {
  const zip = openZip(data, UNPACKED_LIMIT);
  const bookPath = zip.names.find((n) => /(^|\/)workbook\.xml$/.test(n));
  if (!bookPath) throw badRequest('엑셀(xlsx) 파일이 아닙니다.');
  const dir = bookPath.slice(0, bookPath.lastIndexOf('/') + 1);
  const book = (await zip.text(bookPath))!;
  const rels = new Map(Array.from(((await zip.text(`${dir}_rels/workbook.xml.rels`)) ?? '').matchAll(/<(?:\w+:)?Relationship\s([^>]*)>/g), (m) => [attr(m[1], 'Id'), attr(m[1], 'Target') ?? '']));
  const date1904 = /<(?:\w+:)?workbookPr\s[^>]*date1904\s*=\s*["'](1|true)["']/.test(book);
  const styles = dateStyles((await zip.text(`${dir}styles.xml`)) ?? '');
  const strings = Array.from(((await zip.text(`${dir}sharedStrings.xml`)) ?? '').matchAll(/<(?:\w+:)?si\s*(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g), (m) => textIn(m[1] ?? ''));

  const out: Grid[] = [];
  const hidden: string[] = [];
  for (const m of book.matchAll(/<(?:\w+:)?sheet\s([^>]*)>/g)) {
    // 숨긴 시트는 계산용일 때가 많다
    const name = attr(m[1], 'name') ?? '';
    if (/hidden/i.test(attr(m[1], 'state') ?? '')) { hidden.push(name); continue; }
    const target = rels.get(attr(m[1], 'id')) ?? '';
    const xml = await zip.text(target.startsWith('/') ? target.slice(1) : `${dir}${target}`);
    if (xml) out.push({ name: `${base}/${name}`, label: name, ...readSheet(xml, strings, styles, date1904) });
  }
  return { grids: out, hidden };
}

function readSheet(xml: string, strings: string[], styles: boolean[], date1904: boolean): Pick<Grid, 'rows' | 'down'> {
  const rows: Cell[][] = [];
  /** 빈 줄은 담지 않으므로 담은 줄마다 시트의 몇 번째 줄인지 적어 둔다 */
  const lines: number[] = [];
  let line = 0;
  const cellRe = /<(?:\w+:)?c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
  for (const r of xml.matchAll(/<(?:\w+:)?row(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const row: Cell[] = [];
    line = Number(attr(r[1] ?? '', 'r')) || line + 1;
    for (const c of (r[2] ?? '').matchAll(cellRe)) {
      const tag = c[1] ?? '';
      const ref = attr(tag, 'r');
      const at = ref ? columnIndex(ref) : row.length;
      if (at < 0 || at >= MAX_COLUMNS) continue;
      while (row.length < at) row.push(null);
      row[at] = cellValue(tag, c[2] ?? '', strings, styles, date1904);
    }
    if (row.some(filled)) { rows.push(row); lines.push(line); }
    if (rows.length > MAX_ROWS) throw badRequest('행이 100만 개를 넘습니다. 기간을 나눠 올려 주세요.');
  }
  const down: Grid['down'] = [];
  const at = new Map(lines.map((n, i) => [n, i]));
  const tail = xml.indexOf('<', xml.lastIndexOf('sheetData>'));
  for (const m of (tail < 0 ? '' : xml.slice(tail)).matchAll(/<(?:\w+:)?mergeCell\s([^>]*?)\/?>/g)) {
    const x = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(attr(m[1], 'ref') ?? '');
    if (!x || x[1] !== x[3] || +x[4] <= +x[2]) continue;
    const from = at.get(+x[2]);
    if (from == null) continue;
    let to = from;
    while (lines[to + 1] <= +x[4]) to += 1;
    if (to > from) down.push({ col: columnIndex(x[1]), from, to });
  }
  return { rows, down };
}

function cellValue(tag: string, body: string, strings: string[], styles: boolean[], date1904: boolean): Cell {
  const type = attr(tag, 't');
  if (type === 'inlineStr') return textIn(body).trim() || null;
  const raw = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1];
  if (raw === undefined) return null;
  switch (type) {
    case 's': return strings[Number(raw)]?.trim() || null;
    case 'str': case 'd': return unescape(raw).trim() || null;
    case 'b': return raw === '1' ? 'Y' : 'N';
    // #N/A 같은 오류 값은 빈 칸으로 본다
    case 'e': return null;
    default: {
      const n = Number(raw);
      if (!Number.isFinite(n)) return null;
      return styles[Number(attr(tag, 's') ?? 0)] && n >= 0 ? serialText(n, date1904) : n;
    }
  }
}

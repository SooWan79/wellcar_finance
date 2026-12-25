// 엑셀, CSV, HTML, 메일을 줄 단위 글로 바꾼다. 표의 칸은 넓은 빈칸으로 띄워 해석기가 열을 알아볼 수 있게 한다.
import { badRequest } from '../context.ts';
import { decodeText, parseCsv } from '../connect/files.ts';
import { serialToDateTime } from '../connect/parse.ts';
import { openZip } from '../connect/zip.ts';

const GAP = '    ';
const MAX_TEXT = 200_000;
type Cell = string | number | null | undefined;

/** 0.1 + 0.2처럼 생긴 소수점 아래 끝자리는 버린다 */
const cellText = (c: Cell): string => (typeof c === 'number' ? (Number.isInteger(c) ? String(c) : String(Math.round(c * 1e6) / 1e6)) : String(c ?? '').replace(/\s+/g, ' ').trim());
const rowText = (cells: Cell[]): string => cells.map(cellText).filter(Boolean).join(GAP);

export const csvText = (b: Uint8Array): string => parseCsv(decodeText(b)).slice(0, 2000).map((r) => rowText(r as Cell[])).join('\n');

// ───────────── HTML ─────────────

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…', ndash: '-', mdash: '-', copy: '(c)', reg: '', trade: '', euro: '€', yen: '¥', won: '₩' };
export const unescapeXml = (s: string): string => s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, e: string) => {
  if (e[0] !== '#') return ENTITY[e.toLowerCase()] ?? all;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : '';
});

/** open부터 close까지를 모두 뺀다. 닫히지 않은 것이 아무리 많아도 앞에서 뒤로 한 번만 훑는다 */
function without(s: string, open: string, close: string): string {
  const low = s.toLowerCase();
  let out = '';
  let at = 0;
  for (;;) {
    const from = low.indexOf(open, at);
    if (from < 0) return out + s.slice(at);
    out += s.slice(at, from);
    const to = low.indexOf(close, from + open.length);
    if (to < 0) return out;
    at = to + close.length;
  }
}

/** 꼬리표를 떼고 글만 남긴다. 화면에 그리지 않으므로 해석하는 데 필요한 만큼만 다룬다 */
export function htmlText(html: string): string {
  let s = without(html.slice(0, 3_000_000), '<!--', '-->');
  for (const tag of ['script', 'style']) s = without(s, `<${tag}`, `</${tag}>`);
  s = s.replace(/[\r\n\t]+/g, ' ')
    .replace(/<\/t[dh]\s?>/gi, GAP).replace(/<(?:br|hr)\b[^<>]{0,200}>|<\/(?:p|div|tr|li|h[1-6]|table|section|title)\s?>/gi, '\n').replace(/<[^<>]*>/g, ' ');
  return unescapeXml(s).split('\n').map((l) => l.replace(/ {4,}/g, GAP).trim()).filter(Boolean).join('\n').slice(0, MAX_TEXT);
}

// ───────────── 엑셀 ─────────────

const XLSX_LIMIT = 50 * 1024 * 1024;
const attr = (tag: string, name: string): string | null => { const m = new RegExp(`(?:^|\\s)(?:\\w+:)?${name}\\s*=\\s*"([^"]*)"`).exec(tag); return m ? unescapeXml(m[1]) : null; };
/** 같은 이름의 꼬리표를 [속성, 안쪽]으로 나눈다 */
export function tagsOf(xml: string, name: string): [string, string][] {
  const close = new RegExp(`</(?:\\w+:)?${name}\\s*>`);
  return xml.split(new RegExp(`<(?:\\w+:)?${name}(?=[\\s/>])`)).slice(1).flatMap((part): [string, string][] => {
    const gt = part.indexOf('>');
    if (gt < 0) return [];
    const tag = part.slice(0, gt);
    if (tag.endsWith('/')) return [[tag, '']];
    const end = part.search(close);
    return [[tag, part.slice(gt + 1, end < 0 ? undefined : end)]];
  });
}
const texts = (xml: string): string => tagsOf(xml, 't').map(([, v]) => unescapeXml(v)).join('');

/** 보이는 시트를 앞에서 셋까지. 자료 연결과 달리 머리글 위의 제목과 공급자도 그대로 남긴다 */
export async function xlsxText(b: Uint8Array): Promise<string> {
  const zip = openZip(b, XLSX_LIMIT);
  const path = zip.names.find((n) => /(^|\/)workbook\.xml$/.test(n));
  if (!path) throw badRequest('엑셀(xlsx) 파일이 아닙니다.');
  const dir = path.slice(0, path.lastIndexOf('/') + 1);
  const read = async (n: string): Promise<string> => (await zip.text(n)) ?? '';
  const book = await read(path);
  const rels = new Map(tagsOf(await read(`${dir}_rels/workbook.xml.rels`), 'Relationship').map(([t]) => [attr(t, 'Id'), attr(t, 'Target') ?? '']));
  const strings = tagsOf(await read(`${dir}sharedStrings.xml`), 'si').map(([, v]) => texts(v));
  const styles = await read(`${dir}styles.xml`);
  const dated = new Set(tagsOf(styles, 'numFmt').filter(([t]) => /[yd]/i.test((attr(t, 'formatCode') ?? '').replace(/"[^"]*"|\[[^\]]*\]/g, ''))).map(([t]) => Number(attr(t, 'numFmtId'))));
  const isDate = tagsOf(tagsOf(styles, 'cellXfs')[0]?.[1] ?? '', 'xf').map(([t]) => { const id = Number(attr(t, 'numFmtId')); return dated.has(id) || (id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58); });
  const date1904 = /date1904\s*=\s*"(1|true)"/.test(book);

  const out: string[] = [];
  const sheets = tagsOf(book, 'sheet').map(([t]) => t).filter((t) => !/hidden/i.test(attr(t, 'state') ?? '')).slice(0, 3);
  for (const t of sheets) {
    const target = rels.get(attr(t, 'id')) ?? '';
    const xml = await read(target.startsWith('/') ? target.slice(1) : `${dir}${target}`);
    let n = 0;
    for (const [, row] of tagsOf(xml, 'row')) {
      const cells: Cell[] = tagsOf(row, 'c').map(([tag, body]) => {
        const type = attr(tag, 't');
        if (type === 'inlineStr') return texts(body);
        const v = tagsOf(body, 'v')[0]?.[1];
        if (v == null || type === 'e') return null;
        if (type === 's') return strings[Number(v)];
        if (type === 'str' || type === 'd') return unescapeXml(v);
        const x = Number(v);
        return isDate[Number(attr(tag, 's') ?? 0)] && x > 20_000 && x < 80_000 ? serialToDateTime(x, date1904).replace(' 00:00:00', '') : x;
      });
      const line = rowText(cells);
      if (line) { out.push(line); n += 1; }
      if (n >= 1000) break;
    }
  }
  if (!out.length) throw badRequest('엑셀에 적힌 내용이 없습니다. 내용이 있는 시트가 숨겨져 있지 않은지 확인해 주세요.');
  return out.join('\n').slice(0, MAX_TEXT);
}

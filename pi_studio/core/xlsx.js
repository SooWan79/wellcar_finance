// 엑셀(.xlsx) 파일 만들기. 외부 라이브러리 없이 시트·서식·그림·링크를 적습니다.
//   workbook({ title, author, sheets: [{ name, cols: [너비…], rows: [줄…], freeze: 'D5', filter: 'A4:V90', merges: ['A1:F1'], titles: '4:4', pictures, tab, onePage(한 쪽에 맞춰 인쇄) }] })
// 줄은 칸의 배열이거나 { cells, level(접기 단계), h(높이) }, 칸은 글·숫자 또는 { v, s(서식), to: { sheet, cell } }입니다.
// 글은 모두 글자 그대로 넣으므로 ‘=’로 시작해도 수식으로 실행되지 않습니다.
import { zip, xml, rels, types, coreProps, CORE_REL, HEAD, stamp } from './zip.js';

const MAX = 32000; // 엑셀 한 칸의 한도(32,767자)보다 조금 적게
export const colName = (i) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const quote = (name) => `'${name.replace(/'/g, "''")}'`;
const place = (ref) => { const [, c, r] = /^([A-Z]+)(\d+)$/.exec(ref); return { col: [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1, row: Number(r) - 1 }; };

// 시트 이름: 31자까지, 쓸 수 없는 글자를 빼고 겹치지 않게
export function sheetNames(list) {
  const used = new Set();
  return list.map((raw) => {
    const base = String(raw).replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').replace(/\s+/g, ' ').trim() || '시트';
    let name = [...base].slice(0, 31).join('').slice(0, 31).trim();
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base.slice(0, 28 - String(i).length)} (${i})`;
    used.add(name.toLowerCase());
    return name;
  });
}

// 서식: { bold, italic, size, color, fill, align, valign, wrap, indent, line, num, link }
class Styles {
  constructor() { this.fonts = []; this.fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>']; this.borders = []; this.xfs = []; this.seen = new Map(); this.of({}); }
  put(list, text) { const at = list.indexOf(text); return at >= 0 ? at : list.push(text) - 1; }
  of(s = {}) {
    const key = JSON.stringify(s);
    if (this.seen.has(key)) return this.seen.get(key);
    const font = this.put(this.fonts, `<font>${s.bold ? '<b/>' : ''}${s.italic ? '<i/>' : ''}${s.link ? '<u/>' : ''}<sz val="${s.size || 10}"/><color rgb="FF${(s.color || '#101418').slice(1).toUpperCase()}"/><name val="맑은 고딕"/><family val="2"/><charset val="129"/></font>`);
    const fill = s.fill ? this.put(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fill.slice(1).toUpperCase()}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const side = (k) => { const c = s.line?.[k]; return c ? `<${k} style="${c[0]}"><color rgb="FF${c[1].slice(1).toUpperCase()}"/></${k}>` : `<${k}/>`; };
    const border = this.put(this.borders, `<border>${['left', 'right', 'top', 'bottom', 'diagonal'].map(side).join('')}</border>`);
    const align = `<alignment${s.align ? ` horizontal="${s.align}"` : s.indent ? ' horizontal="left"' : ''} vertical="${s.valign || 'top'}"${s.wrap === false ? '' : ' wrapText="1"'}${s.indent ? ` indent="${s.indent}"` : ''}/>`;
    const at = this.xfs.push(`<xf numFmtId="${s.num || 0}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${s.num ? ' applyNumberFormat="1"' : ''} applyFont="1"${fill ? ' applyFill="1"' : ''} applyBorder="1" applyAlignment="1">${align}</xf>`) - 1;
    this.seen.set(key, at);
    return at;
  }
  text() {
    const list = (tag, items) => `<${tag} count="${items.length}">${items.join('')}</${tag}>`;
    return `${HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${list('fonts', this.fonts)}${list('fills', this.fills)}${list('borders', this.borders)}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${list('cellXfs', this.xfs)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  }
}

function sheetText(sh, styles, names) {
  const links = [], deep = Math.max(0, ...sh.rows.map((r) => r.level || 0));
  const rows = sh.rows.map((row, y) => {
    const cells = Array.isArray(row) ? row : row.cells;
    const text = cells.map((cell, x) => {
      if (cell === null || cell === undefined) return '';
      const c = typeof cell === 'object' ? cell : { v: cell }, ref = `${colName(x)}${y + 1}`, s = styles.of(c.s);
      if (c.to && names.has(c.to.sheet)) links.push(`<hyperlink ref="${ref}" location="${xml(`${quote(names.get(c.to.sheet))}!${c.to.cell || 'A1'}`)}" display="${xml(String(c.v).slice(0, 200))}"/>`);
      if (c.v === '' || c.v === null || c.v === undefined) return `<c r="${ref}" s="${s}"/>`;
      if (typeof c.v === 'number') return `<c r="${ref}" s="${s}"><v>${c.v}</v></c>`;
      const v = String(c.v);
      return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xml(v.length > MAX ? `${v.slice(0, MAX)}\n…(너무 길어 줄였습니다)` : v)}</t></is></c>`;
    }).join('');
    return `<row r="${y + 1}"${row.h ? ` ht="${row.h}" customHeight="1"` : ''}${row.level ? ` outlineLevel="${row.level}"` : ''}>${text}</row>`;
  }).join('');
  const f = sh.freeze ? place(sh.freeze) : null, side = f && (f.col && f.row ? 'bottomRight' : f.row ? 'bottomLeft' : 'topRight');
  return `${HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
    + `<sheetPr>${sh.tab ? `<tabColor rgb="FF${sh.tab.slice(1).toUpperCase()}"/>` : ''}<outlinePr summaryBelow="0"/><pageSetUpPr fitToPage="1"/></sheetPr>`
    + `<sheetViews><sheetView showGridLines="0"${sh.first ? ' tabSelected="1"' : ''} workbookViewId="0">${f ? `<pane${f.col ? ` xSplit="${f.col}"` : ''}${f.row ? ` ySplit="${f.row}"` : ''} topLeftCell="${sh.freeze}" activePane="${side}" state="frozen"/><selection pane="${side}" activeCell="${sh.freeze}" sqref="${sh.freeze}"/>` : ''}</sheetView></sheetViews>`
    + `<sheetFormatPr defaultRowHeight="16.5"${deep ? ` outlineLevelRow="${deep}"` : ''}/>`
    + (sh.cols?.length ? `<cols>${sh.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '')
    + `<sheetData>${rows}</sheetData>${sh.filter ? `<autoFilter ref="${sh.filter}"/>` : ''}${sh.merges?.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}${links.length ? `<hyperlinks>${links.join('')}</hyperlinks>` : ''}`
    + `<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.25" footer="0.25"/><pageSetup paperSize="${sh.paper || 9}" orientation="${sh.tall ? 'portrait' : 'landscape'}" fitToWidth="1" fitToHeight="${sh.onePage ? 1 : 0}"/><headerFooter><oddFooter>&amp;L&amp;A&amp;R&amp;P / &amp;N</oddFooter></headerFooter>${sh.pictures?.length ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
}

// 그림: { png, w, h(점 크기), col, row, name }
const drawing = (list) => `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${list.map((p, i) => `<xdr:oneCellAnchor><xdr:from><xdr:col>${p.col || 0}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${p.row || 0}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="${Math.round(p.w * 9525)}" cy="${Math.round(p.h * 9525)}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${i + 2}" name="${xml(p.name)}" descr="${xml(p.name)}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${i + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${Math.round(p.w * 9525)}" cy="${Math.round(p.h * 9525)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`).join('')}</xdr:wsDr>`;

export async function workbook({ title = '', author = '', sheets }) {
  const styles = new Styles(), fixed = sheetNames(sheets.map((s) => s.name)), names = new Map(sheets.map((s, i) => [s.name, fixed[i]])), files = [], parts = [], made = stamp(); // names: 부른 이름 → 실제 시트 이름
  let images = 0, drawings = 0;
  const body = [];
  sheets.forEach((sh, i) => {
    body.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetText({ ...sh, first: i === 0 }, styles, names) });
    parts.push([`/xl/worksheets/sheet${i + 1}.xml`, 'officedocument.spreadsheetml.worksheet']);
    if (!sh.pictures?.length) return;
    const d = ++drawings, links = [];
    for (const p of sh.pictures) { images++; body.push({ name: `xl/media/image${images}.png`, data: p.png, packed: true }); links.push({ id: `rId${links.length + 1}`, type: 'image', to: `../media/image${images}.png` }); }
    body.push({ name: `xl/worksheets/_rels/sheet${i + 1}.xml.rels`, data: rels([{ id: 'rId1', type: 'drawing', to: `../drawings/drawing${d}.xml` }]) }, { name: `xl/drawings/drawing${d}.xml`, data: drawing(sh.pictures) }, { name: `xl/drawings/_rels/drawing${d}.xml.rels`, data: rels(links) });
    parts.push([`/xl/drawings/drawing${d}.xml`, 'officedocument.drawing']);
  });
  const fix = (ref) => ref.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2'), defined = sheets.flatMap((sh, i) => [
    sh.filter && `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${xml(quote(fixed[i]))}!${fix(sh.filter)}</definedName>`,
    sh.titles && `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${xml(quote(fixed[i]))}!${sh.titles.replace(/(\d+)/g, '$$$1')}</definedName>`]).filter(Boolean);
  files.push(
    { name: '[Content_Types].xml', data: types([['/xl/workbook.xml', 'officedocument.spreadsheetml.sheet.main'], ['/xl/styles.xml', 'officedocument.spreadsheetml.styles'], ['/docProps/core.xml', 'package.core-properties'], ...parts]) },
    { name: '_rels/.rels', data: rels([{ id: 'rId1', type: 'officeDocument', to: 'xl/workbook.xml' }, { id: 'rId2', type: CORE_REL, to: 'docProps/core.xml' }]) },
    { name: 'docProps/core.xml', data: coreProps({ title, author, made }) },
    { name: 'xl/workbook.xml', data: `${HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="15000" tabRatio="850"/></bookViews><sheets>${fixed.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${defined.length ? `<definedNames>${defined.join('')}</definedNames>` : ''}</workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: rels([...sheets.map((_, i) => ({ id: `rId${i + 1}`, type: 'worksheet', to: `worksheets/sheet${i + 1}.xml` })), { id: `rId${sheets.length + 1}`, type: 'styles', to: 'styles.xml' }]) },
    { name: 'xl/styles.xml', data: styles.text() }, ...body);
  return zip(files);
}

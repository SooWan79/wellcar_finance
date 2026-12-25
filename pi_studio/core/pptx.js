// 파워포인트(.pptx) 파일 만들기. 외부 라이브러리 없이 도형·글·연결선을 적습니다. 자리와 크기는 모두 점(px, 1/96인치)입니다.
import { zip, xml, rels, types, coreProps, CORE_REL, HEAD, stamp } from './zip.js';

export const SLIDE = { w: 1280, h: 720 }; // 16:9
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const e = (px) => Math.round(px * 9525), solid = (c) => `<a:solidFill><a:srgbClr val="${c.slice(1).toUpperCase()}"/></a:solidFill>`;
const line = (s) => (s.stroke ? `<a:ln w="${Math.max(3175, e(s.sw || 1))}">${solid(s.stroke)}${s.dash ? '<a:prstDash val="dash"/>' : ''}${s.arrow ? '<a:round/><a:tailEnd type="triangle" w="med" len="med"/>' : ''}</a:ln>` : '<a:ln><a:noFill/></a:ln>');
const xfrm = (x, y, w, h, more = '') => `<a:xfrm${more}><a:off x="${e(x)}" y="${e(y)}"/><a:ext cx="${e(w)}" cy="${e(h)}"/></a:xfrm>`;

// 글: [{ runs: [{ t, size, bold, color, mark(형광펜), wave(빨간 물결 밑줄) }], align }]
const run = (r) => `<a:r><a:rPr lang="ko-KR" altLang="en-US" sz="${Math.max(100, Math.round(r.size * 75))}"${r.bold ? ' b="1"' : ''}${r.wave ? ' u="wavy"' : ''} dirty="0">${solid(r.color || '#101418')}${r.mark ? `<a:highlight><a:srgbClr val="${r.mark.slice(1).toUpperCase()}"/></a:highlight>` : ''}${r.wave ? `<a:uFill>${solid(r.wave)}</a:uFill>` : ''}</a:rPr><a:t>${xml(r.t)}</a:t></a:r>`;
const body = (s, tag = 'p:txBody') => `<${tag}><a:bodyPr wrap="${s.nowrap ? 'none' : 'square'}" lIns="${e(s.pad?.[0] ?? 0)}" tIns="${e(s.pad?.[1] ?? 0)}" rIns="${e(s.pad?.[0] ?? 0)}" bIns="${e(s.pad?.[1] ?? 0)}" rtlCol="0" anchor="${s.anchor || 'ctr'}"><a:noAutofit/></a:bodyPr><a:lstStyle/>${(s.text || [{ runs: [] }]).map((p) => `<a:p><a:pPr algn="${p.align || 'ctr'}"/>${p.runs.map(run).join('') || '<a:endParaRPr lang="ko-KR" sz="800"/>'}</a:p>`).join('')}</${tag}>`;

// 마름모는 글을 도형 폭 전체에 쓰도록 직접 그립니다. 붙는 자리는 네모와 같이 위·왼쪽·아래·오른쪽입니다.
const DIAMOND = '<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst><a:cxn ang="16200000"><a:pos x="hc" y="t"/></a:cxn><a:cxn ang="10800000"><a:pos x="l" y="vc"/></a:cxn><a:cxn ang="5400000"><a:pos x="hc" y="b"/></a:cxn><a:cxn ang="0"><a:pos x="r" y="vc"/></a:cxn></a:cxnLst><a:rect l="l" t="t" r="r" b="b"/><a:pathLst><a:path w="100" h="100"><a:moveTo><a:pt x="50" y="0"/></a:moveTo><a:lnTo><a:pt x="100" y="50"/></a:lnTo><a:lnTo><a:pt x="50" y="100"/></a:lnTo><a:lnTo><a:pt x="0" y="50"/></a:lnTo><a:close/></a:path></a:pathLst></a:custGeom>';
const preset = (name, adj = '') => `<a:prstGeom prst="${name}"><a:avLst>${adj}</a:avLst></a:prstGeom>`;

// 한 장을 그리는 붓. shape()는 도형 번호를 돌려주고, link()가 그 번호로 연결선을 붙입니다.
export class Slide {
  constructor(title, note = '') { this.title = title; this.note = note; this.parts = []; this.last = 9; }
  id() { return ++this.last; }
  // s: { geom: rect|ellipse|diamond|homePlate, adj, fill, stroke, sw, dash, text, anchor, pad, name }
  shape(x, y, w, h, s = {}, to = this.parts) {
    const id = this.id();
    to.push(`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xml(s.name || '도형')}"/><p:cNvSpPr${!s.fill && !s.stroke ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(x, y, w, h)}${s.geom === 'diamond' ? DIAMOND : preset(s.geom || 'rect', s.adj ? `<a:gd name="adj" fmla="val ${s.adj}"/>` : '')}${s.fill ? solid(s.fill) : '<a:noFill/>'}${line(s)}</p:spPr>${body(s)}</p:sp>`);
    return id;
  }
  // 함께 움직이는 묶음. draw(담을 곳)이 그 안을 그립니다.
  group(name, x, y, w, h, draw) {
    const id = this.id(), inner = [], out = draw(inner);
    this.parts.push(`<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${id}" name="${xml(name)}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="${e(x)}" y="${e(y)}"/><a:ext cx="${e(w)}" cy="${e(h)}"/><a:chOff x="${e(x)}" y="${e(y)}"/><a:chExt cx="${e(w)}" cy="${e(h)}"/></a:xfrm></p:grpSpPr>${inner.join('')}</p:grpSp>`);
    return out;
  }
  // 꺾은 선. from·to: { id, at(붙는 자리 번호) }. 파워포인트의 꺾인 연결선으로 옮길 수 있으면 그렇게, 아니면 자유 도형으로 그립니다.
  link(points, s, from, to) {
    const id = this.id(), [[x1, y1], ...rest] = points, [x2, y2] = rest.at(-1), flat = (a, b) => Math.abs(a[1] - b[1]) < 0.5, x = Math.min(x1, x2), y = Math.min(y1, y2), w = Math.abs(x2 - x1), h = Math.abs(y2 - y1), flip = `${x2 < x1 ? ' flipH="1"' : ''}${y2 < y1 ? ' flipV="1"' : ''}`;
    let geom = '';
    if (points.length === 2) geom = preset('straightConnector1');
    else if (points.length === 3 && flat(points[0], points[1])) geom = preset('bentConnector2');
    else if (points.length === 4 && flat(points[0], points[1]) && flat(points[2], points[3]) && w > 1) geom = preset('bentConnector3', `<a:gd name="adj1" fmla="val ${Math.round((points[1][0] - x1) / (x2 - x1) * 100000)}"/>`);
    const ends = `${from ? `<a:stCxn id="${from.id}" idx="${from.at}"/>` : ''}${to ? `<a:endCxn id="${to.id}" idx="${to.at}"/>` : ''}`;
    if (geom) { this.parts.push(`<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="연결선"/><p:cNvCxnSpPr>${ends}</p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrm(x, y, w, h, flip)}${geom}${line(s)}</p:spPr></p:cxnSp>`); return; }
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]), l = Math.min(...xs), t = Math.min(...ys), W = Math.max(...xs) - l, H = Math.max(...ys) - t, pt = ([a, b]) => `<a:pt x="${e(a - l)}" y="${e(b - t)}"/>`;
    this.parts.push(`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="연결선"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(l, t, W, H)}<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="${e(W)}" h="${e(H)}" fill="none"><a:moveTo>${pt(points[0])}</a:moveTo>${rest.map((p) => `<a:lnTo>${pt(p)}</a:lnTo>`).join('')}</a:path></a:pathLst></a:custGeom><a:noFill/>${line(s)}</p:spPr>${body({})}</p:sp>`);
  }
  text() {
    const place = (type, id, name, text) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${type}"${type === 'title' ? '' : ' idx="13" sz="quarter"'}/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="ko-KR" altLang="en-US" dirty="0"/><a:t>${xml(text)}</a:t></a:r></a:p></p:txBody></p:sp>`;
    return `${HEAD}<p:sld ${NS}><p:cSld><p:spTree>${ROOT}${place('title', 2, '제목', this.title)}${this.note ? place('body', 3, '설명', this.note) : ''}${this.parts.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  }
}

// ── 바탕(테마·마스터·레이아웃) ──
const ROOT = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const clr = (tag, hex) => `<a:${tag}><a:srgbClr val="${hex}"/></a:${tag}>`, fonts = '<a:latin typeface="맑은 고딕"/><a:ea typeface="맑은 고딕"/><a:cs typeface=""/>', fill3 = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3);
const theme = `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="PI 프로세스 스튜디오"><a:themeElements><a:clrScheme name="PI">${clr('dk1', '101418')}${clr('lt1', 'FFFFFF')}${clr('dk2', '4A5460')}${clr('lt2', 'F4F6F8')}${clr('accent1', '1747C9')}${clr('accent2', 'FFE36B')}${clr('accent3', 'D12C1F')}${clr('accent4', '74808C')}${clr('accent5', 'D3DAE0')}${clr('accent6', '101418')}${clr('hlink', '1747C9')}${clr('folHlink', '4A5460')}</a:clrScheme><a:fontScheme name="맑은 고딕"><a:majorFont>${fonts}</a:majorFont><a:minorFont>${fonts}</a:minorFont></a:fontScheme><a:fmtScheme name="PI"><a:fillStyleLst>${fill3}</a:fillStyleLst><a:lnStyleLst>${'<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>'.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill3}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
const holder = (type, id, name, x, y, w, h, prompt, anchor) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${type}"${type === 'title' ? '' : ' idx="13" sz="quarter"'}/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(x, y, w, h)}${preset('rect')}</p:spPr><p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle>${type === 'title' ? '' : '<a:lvl1pPr marL="0" indent="0"><a:buNone/><a:defRPr sz="1200"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill></a:defRPr></a:lvl1pPr>'}</a:lstStyle><a:p><a:r><a:rPr lang="ko-KR"/><a:t>${prompt}</a:t></a:r></a:p></p:txBody></p:sp>`;
const TITLE = holder('title', 2, '제목', 40, 24, 1200, 34, '제목', 'b'), NOTE = holder('body', 3, '설명', 40, 62, 1200, 22, '설명', 't');
const level = (n) => Array.from({ length: 9 }, (_, i) => `<a:lvl${i + 1}pPr marL="0" algn="l"><a:defRPr sz="${n}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/></a:defRPr></a:lvl${i + 1}pPr>`).join('');
const master = `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${ROOT}${TITLE}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:spcBef><a:spcPct val="0"/></a:spcBef><a:buNone/><a:defRPr sz="2000" b="1"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>${level(1200)}</p:bodyStyle><p:otherStyle>${level(1200)}</p:otherStyle></p:txStyles></p:sldMaster>`;
const layout = `${HEAD}<p:sldLayout ${NS} preserve="1"><p:cSld name="흐름도"><p:spTree>${ROOT}${TITLE}${NOTE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

export function presentation({ title = '', author = '', slides }) {
  const made = stamp(), P = 'officedocument.presentationml';
  return zip([
    { name: '[Content_Types].xml', data: types([['/ppt/presentation.xml', `${P}.presentation.main`], ['/ppt/slideMasters/slideMaster1.xml', `${P}.slideMaster`], ['/ppt/slideLayouts/slideLayout1.xml', `${P}.slideLayout`], ['/ppt/theme/theme1.xml', 'officedocument.theme'], ['/docProps/core.xml', 'package.core-properties'], ...slides.map((_, i) => [`/ppt/slides/slide${i + 1}.xml`, `${P}.slide`])]) },
    { name: '_rels/.rels', data: rels([{ id: 'rId1', type: 'officeDocument', to: 'ppt/presentation.xml' }, { id: 'rId2', type: CORE_REL, to: 'docProps/core.xml' }]) },
    { name: 'docProps/core.xml', data: coreProps({ title, author, made }) },
    { name: 'ppt/presentation.xml', data: `${HEAD}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${e(SLIDE.w)}" cy="${e(SLIDE.h)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>` },
    { name: 'ppt/_rels/presentation.xml.rels', data: rels([{ id: 'rId1', type: 'slideMaster', to: 'slideMasters/slideMaster1.xml' }, { id: 'rId2', type: 'theme', to: 'theme/theme1.xml' }, ...slides.map((_, i) => ({ id: `rId${i + 3}`, type: 'slide', to: `slides/slide${i + 1}.xml` }))]) },
    { name: 'ppt/theme/theme1.xml', data: theme },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: master }, { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: rels([{ id: 'rId1', type: 'slideLayout', to: '../slideLayouts/slideLayout1.xml' }, { id: 'rId2', type: 'theme', to: '../theme/theme1.xml' }]) },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: layout }, { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: rels([{ id: 'rId1', type: 'slideMaster', to: '../slideMasters/slideMaster1.xml' }]) },
    ...slides.flatMap((s, i) => [{ name: `ppt/slides/slide${i + 1}.xml`, data: s.text() }, { name: `ppt/slides/_rels/slide${i + 1}.xml.rels`, data: rels([{ id: 'rId1', type: 'slideLayout', to: '../slideLayouts/slideLayout1.xml' }]) }]),
  ]);
}

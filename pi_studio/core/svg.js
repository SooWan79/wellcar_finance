// 흐름도를 SVG 파일로. 제목과 표시 설명을 붙여 그 자체로 읽을 수 있는 그림을 만듭니다.
import { INK, boxShapes, lineShapes, labelShapes, markShapes, dirShapes, plate } from './map.js';
import { wrap, textWidth } from './text.js';

export const FONT = "'IBM Plex Sans KR', 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif";
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const n = (v) => Math.round(v * 10) / 10;

export function shapeText(s, ink = INK) {
  const paint = `fill="${s.fill && s.fill !== 'none' ? ink[s.fill] : 'none'}"${s.stroke ? ` stroke="${ink[s.stroke]}" stroke-width="${s.sw}"` : ''}${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}`;
  if (s.k === 'rect') return `<rect x="${n(s.x)}" y="${n(s.y)}" width="${n(s.w)}" height="${n(s.h)}"${s.r ? ` rx="${s.r}"` : ''} ${paint}/>`;
  if (s.k === 'circle') return `<circle cx="${n(s.x)}" cy="${n(s.y)}" r="${n(s.r)}" ${paint}/>`;
  if (s.k === 'poly') return `<polygon points="${s.points.map((p) => p.map(n).join(',')).join(' ')}" ${paint}/>`;
  if (s.k === 'path') return `<path d="${s.d}" ${paint}${s.round ? ' stroke-linecap="round" stroke-linejoin="round"' : ''}${s.arrow ? ` marker-end="url(#a-${s.stroke})"` : ''}/>`;
  return `<text x="${n(s.x)}" y="${n(s.y)}" font-size="${s.size}"${s.weight ? ` font-weight="${s.weight}"` : ''}${s.anchor && s.anchor !== 'start' ? ` text-anchor="${s.anchor}"` : ''} fill="${ink[s.fill]}">${esc(s.text)}</text>`;
}

const arrow = (name, ink) => `<marker id="a-${name}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1.4L9 5L1 8.6z" fill="${ink[name]}"/></marker>`;
const move = (x, y, shapes) => `<g transform="translate(${n(x)} ${n(y)})">${shapes}</g>`;

// title 위에는 프로젝트 이름, 아래에는 단계와 만든 날
export function svgOf(map, { project = '', levelName = '', date = '', ink = INK } = {}) {
  const head = 74, foot = 46, band = map.phases.length ? 30 : 0, pad = 24;
  const width = Math.max(map.width, 640) + pad * 2, height = head + band + map.height + foot + pad;
  const t = (x, y, s, size, fill = 'ink', weight = 0, anchor = '') => shapeText({ k: 'text', x, y, text: s, size, fill, weight, anchor }, ink);
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}" font-family="${esc(FONT)}">`,
    `<title>${esc(map.title)} 흐름도</title><defs>${['ink', 'ink2', 'ink3'].map((k) => arrow(k, ink)).join('')}</defs>`,
    `<rect width="100%" height="100%" fill="${ink.paper}"/>`,
    t(pad, 34, map.title, 20, 'ink', 600), t(pad, 54, [project, `As-Is 흐름도 (L${map.level} ${levelName})`].filter(Boolean).join(', '), 12, 'ink2'), t(width - pad, 54, date, 12, 'ink2', 0, 'end')];
  const body = [];
  if (band) for (const p of map.phases) body.push(shapeText({ k: 'rect', x: p.x + 1.5, y: 0, w: p.w - 3, h: band - 8, fill: 'ink' }, ink), t(p.x + 9, 15.5, wrap(`${p.code} ${p.name}`, p.w - 20, 12, 1)[0] || '', 12, 'paper', 600));
  const lanes = map.lanes.map((l, i) => [
    shapeText({ k: 'rect', x: 0, y: l.y, w: map.width, h: l.h, fill: i % 2 ? 'lane' : 'paper' }, ink),
    shapeText({ k: 'rect', x: 0, y: l.y, w: map.laneWidth - 12, h: l.h, fill: 'lane' }, ink),
    wrap(l.name, map.laneWidth - 22, 12.5, 4).map((s, j, all) => t((map.laneWidth - 12) / 2, l.y + l.h / 2 + 4 + (j - (all.length - 1) / 2) * 16, s, 12.5, 'ink', 600, 'middle')).join(''),
    `<path d="M0 ${n(l.y)}H${n(map.width)}" stroke="${ink.rule}" stroke-width="1"/>`,
  ].join('')).join('');
  body.push(move(0, band, `${lanes}<path d="M0 ${n(map.height)}H${n(map.width)}" stroke="${ink.rule}"/>${[...map.lines.flatMap(lineShapes), ...map.lines.flatMap(labelShapes)].map((s) => shapeText(s, ink)).join('')}${map.boxes.map((b) => `<g>${boxShapes(b).map((s) => shapeText(s, ink)).join('')}</g>`).join('')}`));
  out.push(move(pad, head, body.join('')));
  let x = pad;
  const y = height - 22, key = [];
  const item = (shapes, w, label) => { key.push(shapes.map((s) => shapeText(s, ink)).join(''), t(x + w + 6, y, label, 11, 'ink2')); x += w + 6 + textWidth(label, 11) + 22; };
  item([{ k: 'rect', x, y: y - 9, w: 24, h: 11, fill: 'hl' }], 24, '초안');
  item(markShapes('checked', x + 13, y - 11), 14, '현업 확인');
  item(markShapes('approved', x + 28, y - 11), 28, '승인');
  item([{ k: 'path', d: `M${x} ${y - 3}q1.5 -3 3 0t3 0t3 0t3 0t3 0t3 0`, stroke: 'red', sw: 1.4 }], 18, '수정 요청');
  item([{ k: 'rect', x, y: y - 10, w: 22, h: 12, stroke: 'ink', sw: 1.2, dash: '4 3' }], 22, 'AI 추정');
  if (map.lines.some((l) => l.back)) item([{ k: 'path', d: `M${x} ${y - 4}h24`, stroke: 'ink', sw: 1.3, dash: '5 4' }], 24, '되돌아감');
  if (map.boxes.some((b) => b.kind === 'away')) item([plate(x, y - 10, 24, 12)], 24, '이어지는 업무');
  if (map.boxes.some((b) => b.chips?.length)) for (const [d, label] of [['in', 'Input'], ['share', '공유 데이터'], ['out', 'Output']]) item(dirShapes(d, x, y - 4), 12, label);
  out.push(key.join(''), '</svg>');
  return out.join('');
}

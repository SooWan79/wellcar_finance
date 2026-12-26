// 흐름도를 파워포인트로: 전체 흐름(L4) 한 장과, L4마다 자세한 흐름 한 장. 상자와 연결선이 모두 고칠 수 있는 도형입니다.
import { Slide, SLIDE, presentation } from './pptx.js';
import { mapOf, INK, CHIP_AT } from './map.js';
import { kidIds, codeOf, levelNames, shortCode } from './views.js';
import { clip, textWidth } from './text.js';

const DIR = { in: '받음', share: '함께', out: '만듦', more: '' };
const AREA = { x: 40, y: 98, w: SLIDE.w - 80, h: 570 };

function draw(slide, map) {
  const band = map.phases.length ? 30 : 0, k = Math.min(AREA.w / map.width, AREA.h / (map.height + band), 1.15), X = (v) => AREA.x + v * k, Y = (v) => AREA.y + (v + band) * k, at = new Map();
  const say = (t, size, more = {}) => ({ runs: [{ t, size: size * k, ...more }], align: more.align });
  for (const p of map.phases) slide.shape(X(p.x + 1.5), AREA.y, (p.w - 3) * k, (band - 8) * k, { name: p.name, fill: INK.ink, pad: [8 * k, 0], text: [say(`${p.code} ${p.name}`, 12, { bold: true, color: INK.paper, align: 'l' })] });
  map.lanes.forEach((l, i) => {
    slide.shape(X(0), Y(l.y), map.width * k, l.h * k, { name: `${l.name} 줄`, fill: i % 2 ? INK.lane : INK.paper, stroke: INK.rule, sw: 0.75 });
    slide.shape(X(0), Y(l.y), (map.laneWidth - 12) * k, l.h * k, { name: l.name, fill: INK.lane, stroke: INK.rule, sw: 0.75, pad: [5 * k, 0], text: [say(l.name, 12.5, { bold: true })] });
  });
  // 선을 상자 아래에 깔려면 상자 번호를 먼저 알아야 하므로, 상자를 그려 따로 두었다가 선 다음에 놓습니다.
  const below = slide.parts;
  slide.parts = [];
  for (const b of map.boxes) at.set(b.id, box(slide, b, k, X, Y, say));
  const boxes = slide.parts;
  slide.parts = below;
  const site = (id, [x, y]) => { const { b, shape } = at.get(id), s = Math.abs(y - b.y) < 1 ? 0 : Math.abs(x - b.x) < 1 ? 1 : Math.abs(y - b.y - b.h) < 1 ? 2 : 3; return { id: shape, at: b.kind === 'start' || b.kind === 'end' ? s * 2 : s }; }; // 동그라미는 붙는 자리가 여덟 곳
  for (const l of map.lines) slide.link(l.points.map(([x, y]) => [X(x), Y(y)]), { stroke: l.implied ? INK.ink3 : l.back ? INK.ink : INK.ink2, sw: Math.max(0.9, 1.3 * k), dash: l.back, arrow: true }, site(l.from, l.points[0]), site(l.to, l.points.at(-1)));
  for (const l of map.lines) if (l.label && l.labelAt) slide.shape(X(l.labelAt.x - 2), Y(l.labelAt.y - 11), (textWidth(l.label, 11.5) + 4) * k, 14 * k, { name: '조건', fill: l.labelAt.over ? INK.paper : '', nowrap: true, pad: [2 * k, 0], text: [say(l.label, 11.5, { align: 'l' })] });
  slide.parts.push(...boxes);
}

function box(slide, b, k, X, Y, say) {
  const x = X(b.x), y = Y(b.y), w = b.w * k, h = b.h * k;
  if (b.kind === 'start' || b.kind === 'end') {
    const shape = slide.shape(x, y, w, h, { name: b.kind === 'start' ? '시작' : '끝', geom: 'ellipse', fill: INK.paper, stroke: INK.ink, sw: (b.kind === 'end' ? 3 : 1.3) * k });
    slide.shape(X(b.cx - 30), y + h + 3 * k, 60 * k, 18 * k, { name: `${b.name} 이름`, anchor: 't', text: [say(b.name, 10.5, { color: INK.ink2 })] });
    return { b, shape };
  }
  if (b.kind === 'away') return { b, shape: slide.shape(x, y, w, h, { name: `이어지는 업무: ${b.name}`, geom: 'homePlate', adj: 30000, fill: INK.paper, stroke: INK.ink3, sw: 1.2 * k, pad: [8 * k, 2 * k], text: [{ ...say(b.name, 10.5, { color: INK.ink2 }), align: 'l' }] }) };
  const fix = b.status === 'fix', tail = b.chips.length ? b.below * k : 0;
  return slide.group(`${b.code} ${b.name}`, x, y, w, h + tail, (to) => {
    const name = { t: b.name, size: (b.kind === 'decision' ? 12 : 13) * k, bold: true, mark: b.status === 'draft' ? INK.hl : '', wave: fix ? INK.red : '' }, foot = b.kind === 'decision' ? '' : [b.systems.join(', '), b.effort].filter(Boolean).join(' / ');
    const align = b.kind === 'decision' ? 'ctr' : 'l', text = [{ ...say(b.code, 10.5, { color: INK.ink3 }), align }, { runs: [name], align }, ...(foot ? [{ ...say(foot.length > 30 ? `${foot.slice(0, 29)}…` : foot, 9.5, { color: INK.ink3 }), align }] : [])];
    const shape = slide.shape(x, y, w, h, { name: b.name, geom: b.kind === 'decision' ? 'diamond' : 'rect', fill: INK.paper, stroke: fix ? INK.red : INK.ink, sw: 1.3 * k, dash: b.inferred, pad: [(b.kind === 'decision' ? 34 : 9) * k, 4 * k], text }, to);
    const top = y + (b.kind === 'decision' ? 2 : 5) * k;
    if (b.status === 'checked') slide.shape(x + w - 26 * k, top, 20 * k, 16 * k, { name: '현업 확인', text: [say('✓', 14, { bold: true, color: INK.blue })] }, to);
    if (b.status === 'approved') slide.shape(x + w - 38 * k, top, 31 * k, 15 * k, { name: '승인', fill: INK.ink, text: [say('승인', 9.5, { bold: true, color: INK.paper })] }, to);
    if (fix) slide.shape(x + w - 66 * k, top, 60 * k, 15 * k, { name: '수정 요청', text: [say('수정 요청', 10, { bold: true, color: INK.red })] }, to);
    if (b.issues) slide.shape(x + 9 * k, y - 10 * k, 58 * k, 15 * k, { name: '문제점', fill: INK.paper, stroke: INK.ink, sw: 1, text: [say(`문제점 ${b.issues}`, 9.5)] }, to);
    if (tail) slide.shape(x + CHIP_AT[b.kind] * k, y + h + 2 * k, w - CHIP_AT[b.kind] * k, tail, { name: '데이터', anchor: 't', text: b.chips.map((c) => ({ align: 'l', runs: [...(DIR[c.dir] ? [{ t: `${DIR[c.dir]} `, size: 9.5 * k, color: INK.ink3 }] : []), { t: c.name, size: 11 * k, color: INK.ink2 }] })) }, to);
    return { b, shape };
  });
}

function foot(slide, left, page) {
  slide.shape(40, 684, 700, 18, { name: '표시 설명', text: [{ align: 'l', runs: [{ t: '초안', size: 11, mark: INK.hl }, { t: '      ✓ ', size: 11, bold: true, color: INK.blue }, { t: '현업 확인      ', size: 11, color: INK.ink2 }, { t: '승인', size: 11, bold: true }, { t: '      ', size: 11 }, { t: '수정 요청', size: 11, wave: INK.red }, { t: '      점선 테두리: AI 추정, 점선 화살표: 되돌아감, 뾰족한 이름표: 이어지는 업무', size: 11, color: INK.ink2 }] }] });
  slide.shape(740, 684, 500, 18, { name: '쪽 정보', text: [{ align: 'r', runs: [{ t: `${left}, ${page}쪽`, size: 11, color: INK.ink3 }] }] });
}

// 첫 장의 설명: 언제 시작해 무엇이 되면 끝나는지. 적힌 것이 없으면 무슨 그림인지만 적습니다.
const spanOf = (u, level) => [u.trigger && `시작: ${u.trigger}`, u.finish && `끝: ${u.finish}`].filter(Boolean).map((t) => clip(t.trim().replace(/\.$/, ''), 560, 14)).map((t) => `${t}.`).join(' ') || `As-Is 전체 흐름 (L4 ${level})`;

// unit: L3 업무, level: 자세한 장에 펼칠 단계(5~7), data: 데이터 표시
export function deckOf(g, unit, { level = 5, data = true, date = '' } = {}) {
  const names = levelNames(g), project = g.node('project')?.name || '', top = g.node(unit), slides = [];
  const add = (map, title, note) => { if (!map) return; const s = new Slide(title, note); draw(s, map); foot(s, [project, date].filter(Boolean).join(', '), slides.push(s)); };
  add(mapOf(g, unit, 4, { data }), `${codeOf(g, unit)} ${top.name}`, spanOf(top, names[3]));
  if (level > 4) for (const id of kidIds(g, unit)) { const u = g.node(id); add(mapOf(g, id, level, { data }), `${shortCode(g, id)} ${u.name}`, u.detail || `As-Is 흐름 (L${level} ${names[level - 1]})`); }
  return { title: `${top.name} As-Is 흐름도`, slides };
}
export const deckFile = (g, unit, options) => presentation({ author: 'PI 프로세스 스튜디오', ...deckOf(g, unit, options) });

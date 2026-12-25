// 데모 문서를 실제 종이처럼 그린다. 적는 말과 값은 core/docs/paper.ts가 정하고, 여기서는 서식과 자리만 맡는다.
import type { DocSample } from '../../../core/api/contract.ts';
import { paperOf, paperText } from '../../../core/docs/paper.ts';
import type { Paper, PaperRow } from '../../../core/docs/paper.ts';
import { INK, Pen, loadFonts } from './pen.ts';

export type Drawable = Pick<DocSample, 'layout' | 'data'>;
type Layout = DocSample['layout'];
const NOTE = '화면 시연에 쓰려고 만든 가상 문서입니다';
const FAINT = '#7b817d';

/** 종이 한 장의 크기와 그리는 법. 영수증만 내용에 따라 길이가 달라진다 */
interface Form { w: number; h: (p: Paper) => number; /** 손으로 찍은 사진처럼 책상 위에 살짝 기울여 놓는다 */ photo?: boolean; paper: string; draw: (pen: Pen, p: Paper, h: number, s: Drawable) => void }

/** 짧은 것끼리는 한 줄에 둘씩 놓는다 */
function pairUp(rows: PaperRow[], limit = 24): PaperRow[][] {
  const out: PaperRow[][] = [];
  for (const r of rows) {
    const last = out.at(-1);
    if (last?.length === 1 && last[0].value.length <= limit && r.value.length <= limit) last.push(r); else out.push([r]);
  }
  return out;
}
const text = (s: Drawable, key: string): string => String(s.data[key] ?? '');

const receipt: Form = {
  w: 640, photo: true, paper: '#fdfdfb',
  h: (p) => 320 + p.head.length * 32 + (p.rows.length + p.totals.length) * 39 + (p.table ? (p.table.rows.length + 1) * 38 + 24 : 0) + p.foot.length * 34,
  draw(pen, p, h) {
    const [l, r, mid] = [46, 594, 320];
    let y = 92;
    const rule = (heavy = false) => { pen.line(l, y - 20, r, y - 20, heavy ? 2.6 : 1.8, heavy ? [] : [7, 6]); y += 20; };
    const row = (x: PaperRow, mono = true) => {
      if (x.strong) y += 8;
      pen.text(x.label, l, y, { size: x.strong ? 31 : 23, bold: x.strong });
      pen.text(x.value, r, y, { size: x.strong ? 33 : 23, bold: x.strong, align: 'right', mono, max: 380, gap: mono ? 0 : 1.2 });
      y += x.strong ? 50 : 39;
    };
    pen.text(p.title, mid, y, { size: 38, bold: true, align: 'center', max: 500 });
    y += 46;
    for (const t of p.head) { pen.text(t, mid, y, { size: 20, align: 'center', max: r - l }); y += 32; }
    y += 16; rule();
    p.rows.forEach((x) => row(x));
    if (p.table) {
      const at = [l, 336, 452, r];
      rule();
      p.table.head.forEach((t, i) => pen.text(t, at[i], y, { size: 20, bold: true, align: i ? 'right' : 'left', max: i ? 108 : 230 }));
      y += 38;
      for (const line of p.table.rows) { line.forEach((t, i) => pen.text(t, at[i], y, { size: 21, align: i ? 'right' : 'left', max: i ? 112 : 230 })); y += 38; }
    }
    rule();
    // 금액은 쉼표가 뚜렷한 글꼴로 적는다. 고정폭 글꼴의 쉼표는 글자 인식이 마침표로 읽는다
    p.totals.forEach((x) => row(x, false));
    y += 4; rule(true); y += 8;
    for (const t of p.foot) { pen.text(t, mid, y, { size: 21, align: 'center' }); y += 34; }
    pen.text(NOTE, mid, h - 34, { size: 15, align: 'center', color: FAINT });
  },
};

const taxInvoice: Form = {
  w: 1000, h: () => 700, paper: '#fffffd',
  draw(pen, p, h, s) {
    pen.rule = '#3a5bb0'; pen.hair = '#b7c5ec';
    const [x, w, tint] = [44, 912, '#e9eefb'];
    pen.text(p.title, 500, 88, { size: 40, bold: true, align: 'center', color: '#27468f' });
    let y = 126;
    for (const line of pairUp(p.rows)) { pen.cells(x, y, w, 48, line, 130, tint); y += 48; }
    if (p.table) y = pen.table(x, y + 14, w, p.table, { tint, blank: 1, grid: true });
    pen.cells(x, y + 14, w, 54, p.totals, 104, tint, 20);
    y += 68;
    pen.box(x, 126, w, y - 126, 3);
    pen.text(p.foot[0] ?? '', x + w - 12, y + 40, { size: 20, align: 'right' });
    pen.seal(text(s, 'supplier'), 836, 74, 72);
    pen.text(NOTE, x, h - 28, { size: 15, color: FAINT });
  },
};

const invoice: Form = {
  w: 1000, h: () => 1240, paper: '#ffffff',
  draw(pen, p, h, s) {
    const [l, r] = [70, 930];
    pen.fill(0, 0, 1000, 14, '#24405f');
    pen.text(p.title, l, 104, { size: 42, bold: true, color: '#24405f' });
    let y = 144;
    for (const t of p.head) { pen.text(t, l, y, { size: 19, color: '#4c5651', max: 700 }); y += 28; }
    y += 14; pen.line(l, y, r, y, 2, [], '#24405f'); y += 46;
    for (const x of p.rows) { pen.text(x.label, l, y, { size: 21, color: '#4c5651' }); pen.text(x.value, 280, y, { size: 22, bold: x.label === 'Supplier', max: 640 }); y += 42; }
    y += 14;
    if (p.table) y = pen.table(l, y, r - l, p.table, { h: 52, tint: '#e8edf3', blank: 2 });
    y += 52;
    for (const x of p.totals) {
      if (x.strong) { pen.line(470, y - 26, r, y - 26, 2); y += 16; }
      pen.text(x.label, 470, y, { size: x.strong ? 26 : 21, bold: x.strong });
      pen.text(x.value, r - 14, y, { size: x.strong ? 27 : 21, bold: x.strong, align: 'right', max: x.strong ? 268 : 290 });
      y += 42;
    }
    y = Math.max(y + 26, 900);
    pen.box(l, y, 540, 40 + p.foot.length * 40, 1.2);
    p.foot.forEach((t, i) => pen.text(t, l + 24, y + 48 + i * 40, { size: 22, max: 500 }));
    pen.sign(690, y + 74, 1.05);
    pen.line(660, y + 104, r, y + 104, 1.4);
    pen.text(text(s, 'supplier'), 795, y + 132, { size: 16, align: 'center', max: 270, color: '#4c5651' });
    pen.text(NOTE, l, h - 40, { size: 15, color: FAINT });
  },
};

const statement: Form = {
  w: 1000, h: () => 760, paper: '#fefefb',
  draw(pen, p, h, s) {
    pen.rule = '#3d6b58'; pen.hair = '#b4d0c3';
    const [x, w, tint] = [44, 912, '#e8f1ec'];
    pen.text(p.title, 500, 88, { size: 42, bold: true, align: 'center', color: '#234a3b' });
    pen.line(380, 104, 620, 104, 2); pen.line(380, 109, 620, 109, 1);
    let y = 138;
    for (const line of pairUp(p.rows)) { pen.cells(x, y, w, 48, line, 130, tint); y += 48; }
    if (p.table) y = pen.table(x, y + 14, w, p.table, { tint, blank: 2, grid: true });
    pen.cells(x, y + 14, w, 56, p.totals, 140, tint, 23);
    y += 70;
    pen.text(p.foot[0] ?? '', x + 4, y + 44, { size: 21 });
    pen.seal(text(s, 'supplier'), 896, y + 52, 76);
    pen.text(NOTE, x, h - 28, { size: 15, color: FAINT });
  },
};

const contract: Form = {
  w: 1000, h: () => 1240, paper: '#fffefa',
  draw(pen, p, h, s) {
    pen.box(38, 38, 924, h - 76, 1); pen.box(46, 46, 908, h - 92, 2.4);
    pen.text(p.title, 500, 150, { size: 48, bold: true, align: 'center' });
    let y = 204;
    for (const t of p.head) { pen.text(t, 500, y, { size: 24, align: 'center', max: 760 }); y += 34; }
    y += 34;
    for (const x of p.rows) { pen.cells(110, y, 780, 60, [x], 200, '#f1f0ea', 23); y += 60; }
    y += 62;
    const half = Math.ceil((p.foot[0] ?? '').length / 2);
    const cut = (p.foot[0] ?? '').indexOf(' ', half);
    for (const t of cut > 0 ? [p.foot[0].slice(0, cut), p.foot[0].slice(cut + 1)] : p.foot) { pen.text(t, 500, y, { size: 22, align: 'center', max: 780 }); y += 38; }
    y += 86;
    for (const [name, x] of [[text(s, 'buyer'), 120], [text(s, 'party'), 530]] as const) {
      pen.text(name, x, y, { size: 24, bold: true, max: 250 });
      pen.line(x, y + 18, x + 350, y + 18, 1.2);
      pen.seal(name, x + 306, y - 12, 74);
    }
    pen.text(NOTE, 500, h - 70, { size: 15, align: 'center', color: FAINT });
  },
};

const bankbook: Form = {
  w: 1000, h: () => 640, photo: true, paper: '#fbfcf8',
  draw(pen, p, h, s) {
    const teal = '#1f6b66';
    pen.rule = teal;
    pen.fill(0, 0, 1000, 26, teal);
    pen.text(p.title, 70, 108, { size: 42, bold: true, color: '#17504c' });
    pen.text(p.head[0] ?? '', 930, 104, { size: 24, align: 'right', color: '#17504c' });
    pen.line(70, 136, 930, 136, 2);
    let y = 196;
    for (const x of p.rows) { pen.text(x.label, 70, y, { size: 25, color: '#4c5651' }); pen.text(x.value, 290, y, { size: x.strong ? 38 : 28, bold: true, max: 620 }); y += 66; }
    for (let i = 0; i < 3; i += 1) pen.line(70, y - 6 + i * 8, 930, y - 6 + i * 8, 0.8);
    pen.text(p.foot[0] ?? '', 70, y + 66, { size: 22 });
    pen.seal(text(s, 'bank'), 862, y + 62, 92, true);
    pen.text(NOTE, 70, h - 30, { size: 15, color: FAINT });
  },
};

const FORMS: Record<Layout, Form> = { receipt, tax_invoice: taxInvoice, invoice, statement, contract, bankbook };

/** 원화에는 소수점이 없다. 원장에 소수로 든 금액을 그대로 적으면 종이로 보이지 않는다 */
function tidy(s: Drawable): Drawable {
  if ((s.data.currency ?? 'KRW') !== 'KRW') return s;
  const won = (v: unknown) => (typeof v === 'number' ? Math.round(v) : v);
  return { layout: s.layout, data: Object.fromEntries(Object.entries(s.data).map(([k, v]) => [k, Array.isArray(v) ? v.map((l) => ({ ...l, unit_price: won(l.unit_price) as number | null, amount: won(l.amount) as number | null })) : won(v)])) as Drawable['data'] };
}

export interface DrawOptions { /** 그림의 가로 픽셀 */ width: number; /** 책상까지 그려 찍은 사진처럼 만든다. 끄면 종이만 그린다 */ desk?: boolean }
const EDGE = 34;

/** 종이의 가로와 세로 비율. 작은 그림의 자리를 미리 잡을 때 쓴다 */
export function paperSize(s: Drawable): { w: number; h: number } { const f = FORMS[s.layout]; return { w: f.w, h: f.h(paperOf(s)) }; }

export async function drawPaper(canvas: HTMLCanvasElement, raw: Drawable, o: DrawOptions): Promise<void> {
  const s = tidy(raw);
  const p = paperOf(s);
  const f = FORMS[s.layout];
  await loadFonts(paperText(p) + NOTE);
  const h = f.h(p);
  const photo = !!f.photo && !!o.desk;
  const pad = photo ? EDGE : 0;
  const k = o.width / (f.w + pad * 2);
  canvas.width = Math.round(o.width);
  canvas.height = Math.round((h + pad * 2) * k);
  const g = canvas.getContext('2d')!;
  g.scale(k, k);
  if (photo) {
    g.fillStyle = '#b9b2a6'; g.fillRect(0, 0, f.w + pad * 2, h + pad * 2);
    g.translate(pad + f.w / 2, pad + h / 2); g.rotate(f === receipt ? -0.009 : 0.006); g.translate(-f.w / 2, -h / 2);
    g.shadowColor = 'rgb(40 34 24 / .45)'; g.shadowBlur = 16 * k; g.shadowOffsetY = 5 * k;
  }
  outline(g, f, h);
  g.fillStyle = f.paper; g.fill();
  g.shadowColor = 'transparent';
  g.save(); g.clip();
  f.draw(new Pen(g), p, h, s);
  if (photo) { const shade = g.createLinearGradient(0, 0, f.w, h); shade.addColorStop(0, 'rgb(60 50 30 / 0)'); shade.addColorStop(1, 'rgb(60 50 30 / .10)'); g.fillStyle = shade; g.fillRect(0, 0, f.w, h); }
  g.restore();
}

/** 종이의 가장자리. 영수증은 아래를 톱니로 뜯은 모양 */
function outline(g: CanvasRenderingContext2D, f: Form, h: number): void {
  g.beginPath();
  g.moveTo(0, 0); g.lineTo(f.w, 0);
  if (f !== receipt) { g.lineTo(f.w, h); g.lineTo(0, h); } else {
    const n = 32;
    for (let i = 0; i <= n; i += 1) g.lineTo(f.w - (f.w / n) * i, h - (i % 2 ? 0 : 9));
  }
  g.closePath();
}

/** 올릴 그림 파일. 휴대폰으로 찍은 것과 비슷한 크기로 만든다 */
export async function paperBlob(s: Drawable): Promise<Blob> {
  const canvas = document.createElement('canvas');
  await drawPaper(canvas, s, { width: s.layout === 'receipt' ? 960 : 1200, desk: true });
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('문서 그림을 만들지 못했습니다. 다시 눌러 주세요.'))), 'image/jpeg', 0.92));
}

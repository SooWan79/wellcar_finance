// 캔버스에 종이 서식을 그리는 데 쓰는 붓. 좌표는 종이 위의 단위이고, 얼마나 크게 그릴지는 paper.ts가 정한다.
import type { PaperRow } from '../../../core/docs/paper.ts';

const SANS = "'IBM Plex Sans KR', 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', system-ui, sans-serif";
const MONO = "'IBM Plex Mono', 'IBM Plex Sans KR', ui-monospace, 'Apple SD Gothic Neo', monospace";
/** 종이에 쓰는 글꼴. 다 받기 전에 그리면 자리가 어긋나고 글자 인식도 틀린다 */
export async function loadFonts(text: string): Promise<void> {
  if (!document.fonts?.load) return;
  const wanted = [`400 20px ${SANS}`, `600 20px ${SANS}`, `400 20px ${MONO}`];
  await Promise.race([Promise.all(wanted.map((f) => document.fonts.load(f, text))), new Promise((r) => setTimeout(r, 3000))]).catch(() => { /* 기본 글꼴로 그린다 */ });
}

export interface TextStyle { size?: number; bold?: boolean; align?: CanvasTextAlign; color?: string; max?: number; mono?: boolean; /** 글자 사이 */ gap?: number }
export const INK = '#1d211f';

export class Pen {
  g: CanvasRenderingContext2D;
  /** 굵은 테두리 색 */
  rule: string;
  /** 칸을 나누는 가는 줄. 진하면 글자 인식이 표를 그림으로 보고 건너뛰어 옅게 쓴다 */
  hair: string;
  constructor(g: CanvasRenderingContext2D, rule = INK, hair = '#c9ccc8') { this.g = g; this.rule = rule; this.hair = hair; }

  text(s: string, x: number, y: number, o: TextStyle = {}): void {
    const { g } = this;
    let size = o.size ?? 22;
    const font = (n: number) => `${o.bold ? 600 : 400} ${n}px ${o.mono && !o.bold ? MONO : SANS}`;
    g.font = font(size);
    g.letterSpacing = `${o.gap ?? 0}px`;
    // 긴 이름은 칸을 넘지 않게 글자를 줄인다
    const w = g.measureText(s).width;
    if (o.max && w > o.max) { size = Math.max(size * 0.55, size * (o.max / w)); g.font = font(size); }
    g.fillStyle = o.color ?? INK;
    g.textAlign = o.align ?? 'left';
    g.fillText(s, x, y);
  }
  line(x1: number, y1: number, x2: number, y2: number, w = 1.5, dash: number[] = [], color = this.rule): void {
    const { g } = this;
    g.strokeStyle = color; g.lineWidth = w; g.setLineDash(dash);
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    g.setLineDash([]);
  }
  box(x: number, y: number, w: number, h: number, line = 1.5, color = this.rule): void { const { g } = this; g.strokeStyle = color; g.lineWidth = line; g.strokeRect(x, y, w, h); }
  fill(x: number, y: number, w: number, h: number, color: string): void { this.g.fillStyle = color; this.g.fillRect(x, y, w, h); }

  /** 이름표 칸과 값 칸을 한 줄에 놓는다. 한 줄에 두 쌍까지 */
  cells(x: number, y: number, w: number, h: number, pairs: PaperRow[], label: number, tint: string, size = 21): void {
    const each = w / pairs.length;
    pairs.forEach((p, i) => {
      const left = x + each * i;
      this.fill(left, y, label, h, tint);
      this.box(left, y, label, h, 1.4, this.hair);
      this.box(left, y, each, h, 1.4, this.hair);
      this.text(p.label, left + label / 2, y + h / 2 + size * 0.36, { size: size - 2, align: 'center', max: label - 14 });
      this.text(p.value, left + label + 16, y + h / 2 + size * 0.36, { size: p.strong ? size + 2 : size, bold: p.strong, max: each - label - 30 });
    });
  }
  /** 품목 표. 첫 칸만 왼쪽에 맞춘다. blank는 비워 두는 줄 수 */
  table(x: number, y: number, w: number, t: { head: string[]; rows: string[][] }, o: { h?: number; tint: string; blank?: number; grid?: boolean; size?: number }): number {
    const h = o.h ?? 46;
    const size = o.size ?? 21;
    const widths = [0.4, 0.17, 0.2, 0.23].map((k) => k * w);
    const at = widths.map((_, i) => x + widths.slice(0, i).reduce((a, b) => a + b, 0));
    const row = (cells: string[], top: number, bold: boolean) => cells.forEach((s, i) => this.text(s, i ? at[i] + widths[i] - 14 : at[i] + 14, top + h / 2 + size * 0.36, { size, bold, align: i ? 'right' : 'left', max: widths[i] - 24 }));
    this.fill(x, y, w, h, o.tint);
    row(t.head, y, true);
    t.rows.forEach((r, i) => row(r, y + h * (i + 1), false));
    const lines = t.rows.length + 1 + (o.blank ?? 0);
    for (let i = 0; i <= lines; i += 1) this.line(x, y + h * i, x + w, y + h * i, 1.4, [], this.hair);
    if (o.grid) for (const c of [...at, x + w]) this.line(c, y, c, y + h * lines, 1.4, [], this.hair);
    return y + h * lines;
  }

  /** 도장. 회사는 네모난 직인, 은행은 둥근 확인 도장 */
  seal(name: string, x: number, y: number, size: number, round = false): void {
    const { g } = this;
    const red = '#c23a2c';
    const letters = [...name.replace(/\(주\)|주식회사|Công ty|TNHH|\s|[.,]/g, '')].slice(0, 4).join('') || '인';
    g.save();
    g.translate(x, y); g.rotate(-0.09); g.globalAlpha = 0.78;
    g.strokeStyle = red; g.lineWidth = size * 0.055;
    if (round) { g.beginPath(); g.arc(0, 0, size / 2, 0, Math.PI * 2); g.stroke(); } else g.strokeRect(-size / 2, -size / 2, size, size);
    const s = size * 0.33;
    const two = letters.length > 2 ? [letters.slice(0, 2), letters.slice(2)] : [letters];
    two.forEach((t, i) => this.text(t, 0, (two.length === 1 ? 0 : (i - 0.5) * s * 1.12) + s * 0.36, { size: s, bold: true, align: 'center', color: red, max: size * 0.76 }));
    g.restore();
  }
  /** 손으로 쓴 서명 */
  sign(x: number, y: number, k = 1): void {
    const { g } = this;
    g.save(); g.translate(x, y); g.scale(k, k);
    g.strokeStyle = '#24408e'; g.lineWidth = 3; g.lineCap = 'round';
    g.beginPath(); g.moveTo(0, 8); g.bezierCurveTo(18, -46, 40, -40, 26, 2); g.bezierCurveTo(20, 26, 44, -24, 62, -14); g.bezierCurveTo(78, -4, 58, 16, 84, 2); g.bezierCurveTo(104, -10, 112, -22, 124, -6); g.bezierCurveTo(132, 6, 150, 0, 178, -14); g.stroke();
    g.restore();
  }
}

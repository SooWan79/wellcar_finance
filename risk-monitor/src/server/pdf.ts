// PDF 읽기(서버). 파일 안의 스크립트나 글꼴 프로그램은 실행하지 않는다.
import { createRequire } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { badRequest } from '../core/context.ts';
import type { PdfProvider } from '../core/context.ts';
import { linesOf, pdfProblem } from '../core/docs/pdftext.ts';

/** 그림으로 바꿀 때 긴 쪽의 점 수. 글자 인식은 이보다 작으면 틀리고, 크면 느려지기만 한다 */
const LONG_SIDE = 2000;

export function nodePdf(): PdfProvider {
  const open = async (data: Uint8Array) => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
    // 원본 배열은 pdf.js가 가져가 버리므로 복사본을 준다
    const task = pdfjs.getDocument({ data: data.slice(), disableFontFace: true, cMapUrl: join(root, 'cmaps') + sep, cMapPacked: true, standardFontDataUrl: join(root, 'standard_fonts') + sep, verbosity: 0 });
    try { return { task, doc: await task.promise }; } catch (e) { await task.destroy(); throw badRequest(pdfProblem(e)); }
  };
  return {
    async text(data, maxPages) {
      const { task, doc } = await open(data);
      try {
        const out: string[] = [];
        for (let n = 1; n <= Math.min(maxPages, doc.numPages); n += 1) {
          const page = await doc.getPage(n);
          out.push(linesOf((await page.getTextContent()).items));
          page.cleanup();
        }
        return out;
      } finally { await task.destroy(); }
    },
    async images(data, maxPages) {
      const { createCanvas } = await import('@napi-rs/canvas');
      const { task, doc } = await open(data);
      try {
        const out: { mime: string; data: Uint8Array }[] = [];
        for (let n = 1; n <= Math.min(maxPages, doc.numPages); n += 1) {
          const page = await doc.getPage(n);
          const one = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: LONG_SIDE / Math.max(one.width, one.height) });
          const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
          const g = canvas.getContext('2d');
          g.fillStyle = '#fff';
          g.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: g as unknown as CanvasRenderingContext2D, canvas: null, viewport }).promise;
          out.push({ mime: 'image/png', data: new Uint8Array(await canvas.encode('png')) });
          page.cleanup();
        }
        return out;
      } finally { await task.destroy(); }
    },
  };
}

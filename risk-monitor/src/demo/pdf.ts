// PDF 읽기(데모 링크). pdf.js는 PDF를 올릴 때만 공개 CDN에서 받아 온다.
import { badRequest } from '../core/context.ts';
import type { PdfProvider } from '../core/context.ts';
import { READ_SIDE } from '../core/docs/files.ts';
import { linesOf, pdfProblem } from '../core/docs/pdftext.ts';

const BASE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438';
type PdfJs = typeof import('pdfjs-dist');

let loading: Promise<PdfJs> | null = null;
function load(): Promise<PdfJs> {
  loading ??= (import(/* @vite-ignore */ `${BASE}/legacy/build/pdf.min.mjs`) as Promise<PdfJs>).then((m) => {
    // 다른 출처의 작업기는 바로 띄울 수 없어, 그 파일을 불러오는 짧은 작업기를 만든다
    m.GlobalWorkerOptions.workerPort = new Worker(URL.createObjectURL(new Blob([`import '${BASE}/legacy/build/pdf.worker.min.mjs';`], { type: 'text/javascript' })), { type: 'module' });
    return m;
  }).catch((e: unknown) => { loading = null; console.error(e); throw badRequest('PDF를 읽는 도구를 받지 못했습니다. 인터넷 연결을 확인하거나, 쪽을 사진으로 찍어 올려 주세요.'); });
  return loading;
}

export function browserPdf(): PdfProvider {
  const open = async (data: Uint8Array) => {
    const pdfjs = await load();
    const task = pdfjs.getDocument({ data: data.slice(), disableFontFace: true, cMapUrl: `${BASE}/cmaps/`, cMapPacked: true, verbosity: 0 });
    try { return { task, doc: await task.promise }; } catch (e) { await task.destroy(); throw badRequest(pdfProblem(e)); }
  };
  return {
    async text(data, maxPages) {
      const { task, doc } = await open(data);
      try {
        const out: string[] = [];
        for (let n = 1; n <= Math.min(maxPages, doc.numPages); n += 1) out.push(linesOf((await (await doc.getPage(n)).getTextContent()).items));
        return out;
      } finally { await task.destroy(); }
    },
    async images(data, maxPages) {
      const { task, doc } = await open(data);
      try {
        const out: { mime: string; data: Uint8Array }[] = [];
        for (let n = 1; n <= Math.min(maxPages, doc.numPages); n += 1) {
          const page = await doc.getPage(n);
          const one = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: READ_SIDE / Math.max(one.width, one.height) });
          const canvas = document.createElement('canvas');
          canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
          const g = canvas.getContext('2d') as CanvasRenderingContext2D;
          g.fillStyle = '#fff';
          g.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: g, canvas: null, viewport }).promise;
          const blob = await new Promise<Blob | null>((ok) => { canvas.toBlob(ok, 'image/png'); });
          if (blob) out.push({ mime: 'image/png', data: new Uint8Array(await blob.arrayBuffer()) });
        }
        return out;
      } finally { await task.destroy(); }
    },
  };
}

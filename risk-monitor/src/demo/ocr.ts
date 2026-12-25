// 사진 글자 읽기(데모 링크). 서버와 같은 도구를 브라우저 안에서 돌린다. 8MB쯤 되어 사진을 처음 읽을 때만 받는다.
import { badRequest } from '../core/context.ts';
import type { AppContext, OcrProvider } from '../core/context.ts';
import { fromBase64, READ_SIDE } from '../core/docs/files.ts';

/** 페이지 곁에 함께 올린 파일(scripts/pack-demo.ts)과, 페이지 파일 하나만 받아 열었을 때 쓸 공개 CDN 주소. 언어 자료는 링크 화면이 압축 파일을 내주지 않아 글자(base64)로 바꿔 둔다 */
const CDN = 'https://cdn.jsdelivr.net/npm/';
const PARTS = {
  'core.js': 'tesseract.js-core@7.0.0/tesseract-core-simd-lstm.wasm.js',
  'worker.js': 'tesseract.js@7.0.0/dist/worker.min.js',
  'kor.txt': '@tesseract.js-data/kor@1.0.0/4.0.0_best_int/kor.traineddata.gz',
  'eng.txt': '@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz',
};

/** 파일로 직접 연 페이지는 곁의 파일을 fetch로 읽지 못한다. 같은 자료를 글자(base64)로 감싼 스크립트를 불러온다. 폴더가 없으면 null */
const beside = (name: string): Promise<string | null> => new Promise((ok) => {
  const box = window as { rmOcrPart?: Record<string, string> };
  const s = document.createElement('script');
  const end = () => { s.remove(); const text = box.rmOcrPart?.[name] ?? null; delete box.rmOcrPart?.[name]; ok(text); };
  s.onload = end; s.onerror = end;
  s.src = new URL(`ocr/file/${name.split('.')[0]}.js`, document.baseURI).href;
  document.head.append(s);
});

async function part(name: keyof typeof PARTS): Promise<Uint8Array<ArrayBuffer>> {
  const urls = [CDN + PARTS[name]];
  if (location.protocol === 'file:') { const text = await beside(name); if (text) return fromBase64(text); } else urls.unshift(new URL(`ocr/${name}`, document.baseURI).href);
  for (const url of urls) {
    const r = await fetch(url).catch(() => null);
    if (r?.ok && !r.headers.get('content-type')?.includes('text/html')) return url.endsWith('.txt') ? fromBase64(await r.text()) : new Uint8Array(await r.arrayBuffer());
  }
  console.error(`글자를 읽는 도구(${name})를 받지 못했습니다.`);
  throw badRequest('사진에서 글자를 읽는 도구를 받지 못했습니다. 인터넷 연결을 확인하고 다시 올려 주세요. 인터넷이 막힌 곳이라면 증빙 대사의 데모 문서로 해 보거나 아래에서 직접 적어 주세요.');
}

type Ask = (action: string, payload: object) => Promise<unknown>;

/** 작업기를 띄우고 말을 거는 함수를 돌려준다. tesseract.js 7.0.0의 createWorker는 받아 둔 언어 자료를 넘기면 멈춰서(언어 이름 자리에 자료를 넣는다) 직접 다룬다 */
async function start(onDead: () => void): Promise<Ask> {
  const [core, script, kor, eng] = await Promise.all([part('core.js'), part('worker.js'), part('kor.txt'), part('eng.txt')]);
  // 작업기가 다른 파일을 부르지 않게 엔진과 작업기를 한 파일로 잇는다
  const url = URL.createObjectURL(new Blob([core, '\n', script], { type: 'text/javascript' }));
  const worker = new Worker(url);
  const waiting = new Map<string, { ok: (v: unknown) => void; no: (e: Error) => void }>();
  let seq = 0;
  worker.onmessage = ({ data: m }: MessageEvent<{ jobId: string; status: string; data: unknown }>) => {
    const w = waiting.get(m.jobId);
    if (!w || m.status === 'progress') return;
    waiting.delete(m.jobId);
    if (m.status === 'resolve') w.ok(m.data); else w.no(new Error(String(m.data)));
  };
  worker.onerror = (e) => {
    worker.terminate();
    onDead();
    for (const w of waiting.values()) w.no(new Error(e.message || '글자를 읽는 도구가 멈췄습니다.'));
    waiting.clear();
  };
  const ask: Ask = (action, payload) => new Promise((ok, no) => {
    const jobId = `j${seq += 1}`;
    waiting.set(jobId, { ok, no });
    worker.postMessage({ workerId: 'ocr', jobId, action, payload });
  });
  try {
    await ask('load', { options: { lstmOnly: true } });
    await ask('loadLanguage', { langs: [{ code: 'kor', data: kor }, { code: 'eng', data: eng }], options: { cacheMethod: 'none', lstmOnly: true } });
    await ask('initialize', { langs: 'kor+eng', oem: 1, config: {} });
    return ask;
  } catch (e) { worker.terminate(); throw e; } finally { URL.revokeObjectURL(url); }
}

export function browserOcr(): OcrProvider {
  let tool: Promise<Ask> | null = null;
  let ready = false;
  let chain: Promise<unknown> = Promise.resolve();
  const drop = (): void => { tool = null; ready = false; };
  return {
    label: '내장 글자 인식',
    cold: () => !ready,
    read(image) {
      const job = chain.then(async () => {
        tool ??= start(drop).catch((e: unknown) => { drop(); throw e; });
        const ask = await tool;
        ready = true;
        const r = await ask('recognize', { image, options: {}, output: { text: true } }) as { text: string; confidence: number };
        return { text: r.text, confidence: r.confidence };
      });
      chain = job.catch(() => {});
      return job;
    },
  };
}

export const fitImage: NonNullable<AppContext['fitImage']> = async (data, mime) => {
  // 세워 찍은 방향 표시(EXIF)는 그릴 때 화소에 반영된다
  const img = await createImageBitmap(new Blob([data as BlobPart], { type: mime }));
  try {
    const k = READ_SIDE / Math.max(img.width, img.height);
    if (k > 0.9) return { mime, data };
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => { c.toBlob(ok, 'image/jpeg', 0.92); });
    return blob ? { mime: 'image/jpeg', data: new Uint8Array(await blob.arrayBuffer()) } : { mime, data };
  } finally { img.close(); }
};

// 글자 인식(Tesseract). 인터넷 없이 이 서버 안에서 돌고, 처음 쓸 때 켜서 계속 둔다.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Worker } from 'tesseract.js';
import type { OcrProvider } from '../core/context.ts';

const LANGS = ['kor', 'eng'];

export function tesseractOcr(dataDir: string): OcrProvider {
  let worker: Promise<Worker> | null = null;
  const start = async (): Promise<Worker> => {
    // 언어별로 다른 패키지에 들어 있는 학습 자료를 한 폴더에 모은다
    const dir = join(dataDir, 'tessdata');
    mkdirSync(dir, { recursive: true });
    const req = createRequire(import.meta.url);
    for (const l of LANGS) {
      const to = join(dir, `${l}.traineddata.gz`);
      if (!existsSync(to)) copyFileSync(join(dirname(req.resolve(`@tesseract.js-data/${l}/package.json`)), '4.0.0_best_int', `${l}.traineddata.gz`), to);
    }
    const { createWorker } = await import('tesseract.js');
    return createWorker(LANGS, 1, { langPath: dir, cachePath: dir, gzip: true });
  };
  // 작업기 하나를 차례로 쓴다
  let chain: Promise<unknown> = Promise.resolve();
  return {
    label: '내장 글자 인식',
    read(image) {
      const job = chain.then(async () => {
        worker ??= start().catch((e) => { worker = null; throw e; });
        const { data } = await (await worker).recognize(Buffer.from(image));
        return { text: data.text, confidence: data.confidence };
      });
      chain = job.catch(() => {});
      return job;
    },
  };
}

// 데모 빌드 결과를 index.html 하나로 묶는다. 받아서 두 번 눌러 열어도 된다.
// 링크로 게시할 때는 ocr 폴더도 함께 올린다. 사진에서 글자를 읽는 도구이고, 없으면 공개 CDN에서 받는다.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const root = join(import.meta.dirname, '..');
const from = join(root, 'dist/demo-build');
const read = (p: string): string => readFileSync(join(from, p.replace(/^\//, '')), 'utf8');

let html = read('demo.html');
let script = '';
// 게시하는 곳은 글자가 깨진 자리로 보이는 U+FFFD를 받지 않는다. 묶는 도구가 풀어 쓴 것을 다시 이스케이프로 적는다
html = html.replace(/<link rel="stylesheet"[^>]*href="(\/assets\/[^"]+\.css)"[^>]*>/g, (_, p: string) => `<style>${read(p).replace(/<\/style/gi, '<\\/style')}</style>`);
html = html.replace(/<script type="module"[^>]*src="(\/assets\/[^"]+\.js)"[^>]*><\/script>/g, (_, p: string) => { script = read(p).replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--').replaceAll('\uFFFD', '\\uFFFD'); return ''; });
if (!script || /(?:src|href)="\/assets\//.test(html)) throw new Error('묶지 못한 파일이 남았습니다. dist/demo-build/demo.html을 확인하세요.');
// 첫 화면이 먼저 그려지도록 스크립트는 맨 끝에 둔다
html = html.replace('</body>', () => `<script type="module">${script}</script>\n</body>`);

mkdirSync(join(root, 'dist/demo/ocr'), { recursive: true });
writeFileSync(join(root, 'dist/demo/index.html'), html);
const mb = Buffer.byteLength(html) / 1024 / 1024;
console.log(`dist/demo/index.html ${mb.toFixed(2)}MB`);
if (mb > 15.5) throw new Error('게시할 수 있는 크기(16MB)를 넘을 수 있습니다.');

// 이름은 src/demo/ocr.ts와 같아야 한다
const inPackage = (pkg: string, file: string): string => join(dirname(createRequire(import.meta.url).resolve(`${pkg}/package.json`)), file);
copyFileSync(inPackage('tesseract.js-core', 'tesseract-core-simd-lstm.wasm.js'), join(root, 'dist/demo/ocr/core.js'));
copyFileSync(inPackage('tesseract.js', 'dist/worker.min.js'), join(root, 'dist/demo/ocr/worker.js'));
mkdirSync(join(root, 'dist/demo/ocr/file'), { recursive: true });
for (const l of ['kor', 'eng']) writeFileSync(join(root, `dist/demo/ocr/${l}.txt`), readFileSync(inPackage(`@tesseract.js-data/${l}`, `4.0.0_best_int/${l}.traineddata.gz`)).toString('base64'));
// 페이지를 파일로 직접 열면 곁의 파일은 스크립트로만 읽을 수 있다. 같은 자료를 글자로 감싸 함께 둔다. 링크에는 올리지 않아도 된다
for (const n of ['core.js', 'worker.js', 'kor.txt', 'eng.txt']) {
  const text = n.endsWith('.txt') ? readFileSync(join(root, 'dist/demo/ocr', n), 'utf8') : readFileSync(join(root, 'dist/demo/ocr', n)).toString('base64');
  writeFileSync(join(root, `dist/demo/ocr/file/${n.split('.')[0]}.js`), `(window.rmOcrPart ??= {})['${n}'] = '${text}';\n`);
}

// 데모 빌드 결과를 파일 하나로 묶는다. 링크로 게시할 수도 있고, 받아서 두 번 눌러 열어도 된다.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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

mkdirSync(join(root, 'dist/demo'), { recursive: true });
writeFileSync(join(root, 'dist/demo/index.html'), html);
const mb = Buffer.byteLength(html) / 1024 / 1024;
console.log(`dist/demo/index.html ${mb.toFixed(2)}MB`);
if (mb > 15.5) throw new Error('게시할 수 있는 크기(16MB)를 넘을 수 있습니다.');

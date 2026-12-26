// 데모를 한 폴더(demo/dist)로 모읍니다. 파일을 합치거나 줄이지 않고 그대로 옮기므로, 게시한 뒤에도 고치기 쉽습니다.
//   node demo/build.js            그래프DB 엔진까지 담음(약 28MB)
//   node demo/build.js --light    엔진을 빼고 가볍게(직접 질의 화면이 사라짐)
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { demoLog } from './seed/index.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), VERSION = '0.24.1', PACK = '@ladybugdb/wasm-core';

// 엔진 꾸러미(120MB)는 데모를 만들 때만 필요해서 앱의 설치 목록에 넣지 않았습니다.
const findEngine = (given) => [given, path.join(ROOT, 'node_modules', PACK)].filter(Boolean).find((d) => fs.existsSync(path.join(d, 'lbug_wasm_worker.js')));

export function build({ out = path.join(ROOT, 'demo', 'dist'), light = false, engine: given = process.env.PI_WASM } = {}) {
  const engine = light ? null : findEngine(given);
  if (!light && !engine) throw new Error(`그래프DB 엔진(${PACK})이 없습니다. 먼저 npm install --no-save ${PACK}@${VERSION} 을 실행하거나, --light로 엔진 없이 만드세요.`);
  fs.rmSync(out, { recursive: true, force: true });
  const put = (from, to) => fs.cpSync(path.join(ROOT, from), path.join(out, to), { recursive: true });
  for (const d of ['css', 'fonts', 'js']) put(`web/${d}`, d);
  fs.rmSync(path.join(out, 'js', 'main.js')); // 서버 앱의 시작점은 쓰지 않습니다
  put('core', 'core');
  put('demo/seed', 'demo/seed');
  for (const f of ['main.js', 'host.js', 'shelf.js', 'claude.js', 'engine.js', 'demo.css']) put(`demo/${f}`, `demo/${f}`);
  put('demo/index.html', 'index.html');
  let bytes = 0;
  if (engine) {
    for (const f of ['index.js', 'lbug_wasm_worker.js', 'LICENSE']) fs.cpSync(path.join(engine, f), path.join(out, 'lbug', f === 'LICENSE' ? 'LICENSE.txt' : f), { recursive: true });
    bytes = fs.statSync(path.join(out, 'lbug', 'lbug_wasm_worker.js')).size;
  }
  const seed = createHash('sha256').update(JSON.stringify(demoLog())).digest('hex').slice(0, 12);
  fs.writeFileSync(path.join(out, 'demo', 'parts.js'), `// demo/build.js가 적습니다. 함께 담은 그래프DB 엔진과, 예시가 바뀌었는지 알아보는 표시\nexport const ENGINE = ${engine ? JSON.stringify({ name: PACK, version: VERSION, bytes }) : 'null'};\nexport const SEED = '${seed}';\n`);
  return { out, files: filesOf(out) };
}

export const filesOf = (dir, at = '') => fs.readdirSync(path.join(dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesOf(dir, path.posix.join(at, e.name)) : [path.posix.join(at, e.name)])).sort();

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { out, files } = build({ light: process.argv.includes('--light') });
    const size = files.reduce((n, f) => n + fs.statSync(path.join(out, f)).size, 0);
    console.log(`${out}에 파일 ${files.length}개, ${(size / 1024 / 1024).toFixed(1)}MB를 모았습니다.`);
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}

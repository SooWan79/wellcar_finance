// 서버 켜기: npm start
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, exposed } from './app.js';
import { lock } from './lock.js';

const env = process.env;
const dataDir = path.resolve(env.PI_DATA || fileURLToPath(new URL('../data', import.meta.url)));
const port = Number(env.PORT || env.PI_PORT) || 4300, host = env.PI_HOST || '127.0.0.1';
const say = (...m) => console.log(...m);
const stamp = (m) => console.error(`[${new Date().toLocaleString('ko-KR')}] ${m}`);

fs.mkdirSync(dataDir, { recursive: true });
const unlock = lock(dataDir);
if (!unlock) { stamp(`이미 켜져 있는 서버가 이 자료 폴더를 쓰고 있습니다: ${dataDir}`); process.exit(1); }

let app;
try {
  app = await createApp({ dataDir, env, log: stamp });
  if (app.sys.empty && env.PI_ADMIN_PASSWORD) { await app.sys.addUser({ login: env.PI_ADMIN_LOGIN || 'admin', name: '관리자', password: env.PI_ADMIN_PASSWORD, role: 'admin' }); say(`관리자 계정을 만들었습니다: ${env.PI_ADMIN_LOGIN || 'admin'}`); }
} catch (e) { stamp(`켜지 못했습니다. ${e.message}`); unlock(); process.exit(1); }

app.server.on('error', (e) => { stamp(e.code === 'EADDRINUSE' ? `${port}번 포트를 다른 프로그램이 쓰고 있습니다. PORT=4301처럼 다른 번호로 켜 주세요.` : e.message); unlock(); process.exit(1); });
app.server.listen(port, host, () => {
  say(`\nPI 프로세스 스튜디오가 켜졌습니다.\n  이 컴퓨터에서: http://localhost:${port}`);
  if (host === '0.0.0.0') for (const list of Object.values(os.networkInterfaces())) for (const n of list || []) if (n.family === 'IPv4' && !n.internal) say(`  같은 네트워크에서: http://${n.address}:${port}`);
  say(`  자료 폴더: ${dataDir}\n  저장소: ${app.store.label}\n  AI: ${app.aiState().text}`);
  if (exposed(env)) say(`\n${exposed(env)}`);
  if (app.sys.empty) say(`\n처음 사용 설정 코드: ${app.setupCode}\n브라우저에서 위 주소를 열고 이 코드로 관리자 계정을 만드세요.`);
  say('');
});

let leaving = false;
const leave = async () => {
  if (leaving) return;
  leaving = true;
  say('저장하고 끄는 중입니다.');
  try { await Promise.race([app.close(), new Promise((r) => { setTimeout(r, 8000).unref(); })]); } finally { unlock(); process.exit(0); }
};
process.on('SIGINT', leave);
process.on('SIGTERM', leave);

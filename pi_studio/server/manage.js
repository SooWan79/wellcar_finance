// 서버를 끈 채로 쓰는 관리 명령
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { lock } from './lock.js';

const USAGE = `쓰는 법 (서버를 끄고 실행하세요)
  node server/manage.js seed                                  예시 프로젝트를 만듭니다
  node server/manage.js list                                  계정과 프로젝트를 보여 줍니다
  node server/manage.js user <아이디> <이름> [consultant|admin|sme]  계정을 만들고 임시 비밀번호를 알려 줍니다
  node server/manage.js password <아이디>                      비밀번호를 새로 만듭니다`;

const dataDir = path.resolve(process.env.PI_DATA || fileURLToPath(new URL('../data', import.meta.url)));
const [cmd, ...args] = process.argv.slice(2);
if (!['seed', 'list', 'user', 'password'].includes(cmd)) { console.log(USAGE); process.exit(cmd ? 1 : 0); }

fs.mkdirSync(dataDir, { recursive: true });
const unlock = lock(dataDir);
if (!unlock) { console.error('서버가 켜져 있습니다. 서버를 끄고 다시 실행하세요.'); process.exit(1); }
const temporary = () => randomBytes(9).toString('base64url');
let code = 0;
try {
  const app = await createApp({ dataDir, env: process.env, ai: null, log: console.error });
  if (cmd === 'seed') { const p = await app.demoProject({ id: '', name: '관리자', role: 'admin' }); console.log(`예시 프로젝트를 만들었습니다: ${p.name}`); }
  if (cmd === 'list') {
    for (const u of app.sys.d.users) console.log(`계정 ${u.login || '(초대 링크)'}\t${u.name}\t${u.role}${u.off ? '\t사용 중지' : ''}`);
    for (const p of app.sys.d.projects) console.log(`프로젝트 ${p.id}\t${p.name}${p.archived ? '\t보관' : ''}`);
  }
  if (cmd === 'user') { const password = temporary(); const u = await app.sys.addUser({ login: args[0], name: args[1], role: args[2] || 'consultant', password }); console.log(`만들었습니다. 아이디 ${u.login}, 임시 비밀번호 ${password}`); }
  if (cmd === 'password') { const u = app.sys.byLogin(args[0]); if (!u) throw new Error('없는 아이디입니다.'); const password = temporary(); await app.sys.setPassword(u.id, password); console.log(`바꿨습니다. 임시 비밀번호 ${password}`); }
  await app.close();
} catch (e) { console.error(e.message); code = 1; } finally { unlock(); }
process.exit(code);

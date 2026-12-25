// 서버 컴퓨터에서 쓰는 관리 명령. 비밀번호를 잊어 아무도 들어올 수 없을 때 쓴다.
//   npm run manage -- users                  사용자 목록
//   npm run manage -- reset-password 아이디   임시 비밀번호를 새로 정한다
//   npm run manage -- backup                 지금 백업한다(서버가 도는 중에도 된다)
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { openNodeDb } from '../core/db/node.ts';
import { listUsers } from '../core/services/users.ts';
import { ROLE_LABEL } from '../core/types.ts';
import { nowKst } from '../core/time.ts';
import { backupFiles } from './backup.ts';
import { loadConfig } from './config.ts';
import { hashPassword, readableCode } from './crypto.ts';

const [cmd, login] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const { dataDir } = loadConfig();
const files = { mart: join(dataDir, 'mart.db'), sys: join(dataDir, 'system.db') };
const fail = (text: string): never => { console.error(text); process.exit(1); };
if (!existsSync(files.sys)) fail(`자료가 없습니다. 서버를 한 번 켠 뒤에 써 주세요. (찾은 곳: ${dataDir})`);

const sys = openNodeDb(files.sys);
if (cmd === 'users') {
  for (const u of listUsers(sys)) console.log(`${u.login}\t${u.name}\t${ROLE_LABEL[u.role]}${u.active === false ? '\t사용 중지' : ''}`);
} else if (cmd === 'reset-password' && login) {
  const u = sys.get<{ id: string; name: string }>('SELECT id, name FROM users WHERE lower(login) = lower(:login)', { login });
  if (!u) fail(`'${login}' 아이디가 없습니다. npm run manage -- users 로 목록을 확인해 주세요.`);
  const temp = readableCode(14);
  const hash = await hashPassword(temp);
  const { id, name } = u as { id: string; name: string };
  sys.tx(() => {
    sys.run('UPDATE users SET pass_hash = :hash, active = 1 WHERE id = :id', { id, hash });
    sys.run('DELETE FROM sessions WHERE user_id = :id', { id });
    sys.run("INSERT INTO audit_log (at, user_name, action, target, detail) VALUES (:at, '서버 관리 명령', '비밀번호 다시 정함', :target, NULL)", { at: nowKst(), target: login });
  });
  console.log(`${name}(${login})의 임시 비밀번호: ${temp}\n로그인한 뒤 오른쪽 위 이름을 눌러 비밀번호를 바꿔 주세요.`);
} else if (cmd === 'backup') {
  console.log(`백업했습니다: ${await backupFiles([files.mart, files.sys], join(dataDir, 'backups'), nowKst().slice(0, 10))}`);
} else {
  fail('쓸 수 있는 명령: users, reset-password 아이디, backup');
}
sys.close();

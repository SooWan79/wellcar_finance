// 서버 관리 명령: 비밀번호를 잊었을 때와 손으로 백업할 때
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { openNodeDb } from '../src/core/db/node.ts';
import { createMartSchema } from '../src/core/dict/ddl.ts';
import { createSystemSchema } from '../src/core/sys/schema.ts';
import { todayKst } from '../src/core/time.ts';
import { hashPassword, verifyPassword } from '../src/server/crypto.ts';

const dir = mkdtempSync(join(tmpdir(), 'rm-manage-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const env = { ...process.env, RM_DATA_DIR: dir, RM_DEMO: '' };
const args = (a: string[]): string[] => ['--disable-warning=ExperimentalWarning', join(import.meta.dirname, '../src/server/manage.ts'), ...a];
const run = (...a: string[]): string => execFileSync(process.execPath, args(a), { env, encoding: 'utf8' });
const wrong = (...a: string[]): string => { const r = spawnSync(process.execPath, args(a), { env, encoding: 'utf8' }); assert.equal(r.status, 1); return r.stderr; };

test('관리 명령', async () => {
  assert.match(wrong('users'), /서버를 한 번 켠 뒤에/);
  const mart = openNodeDb(join(dir, 'mart.db'));
  createMartSchema(mart); mart.close();
  const sys = openNodeDb(join(dir, 'system.db'));
  createSystemSchema(sys);
  sys.run("INSERT INTO users (id, login, name, role, scope, pass_hash, active, created_at) VALUES ('U1', 'boss', '한가람', 'admin', '[\"*\"]', :h, 0, '2026-12-24')", { h: await hashPassword('예전 비밀번호입니다') });
  sys.run("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES ('x', 'U1', '0', '9999999999999')");

  assert.match(run('users'), /^boss\t한가람\t.+\t사용 중지\n$/);
  assert.match(wrong('reset-password', 'nobody'), /'nobody' 아이디가 없습니다/);
  assert.match(wrong('무엇'), /쓸 수 있는 명령/);

  const temp = /임시 비밀번호: (\S+)/.exec(run('reset-password', 'BOSS'))?.[1] ?? '';
  assert.equal(temp.length, 14);
  const row = sys.get<{ pass_hash: string; active: number }>("SELECT pass_hash, active FROM users WHERE id = 'U1'");
  assert.equal(await verifyPassword(temp, row?.pass_hash ?? ''), true);
  assert.equal(row?.active, 1, '멈춰 둔 사용자도 다시 쓸 수 있다');
  assert.equal(sys.get<{ n: number }>('SELECT count(*) AS n FROM sessions')?.n, 0, '예전 로그인은 끊는다');
  assert.equal(sys.get<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE action = '비밀번호 다시 정하기' AND target = 'BOSS'")?.n, 1);

  assert.match(run('backup'), /백업했습니다/);
  for (const f of ['mart.db', 'system.db']) assert.ok(existsSync(join(dir, 'backups', todayKst(), f)));
  sys.close();
});

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// 실제 실행 파일을 내장 그래프DB로 켜 봅니다.
const ROOT = fileURLToPath(new URL('..', import.meta.url)), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-boot-')), port = 20000 + (process.pid % 20000), alive = new Set();
after(() => { for (const p of alive) p.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });

function run(file, args = [], env = {}) {
  const p = spawn(process.execPath, [path.join(ROOT, 'server', file), ...args], { cwd: os.tmpdir(), env: { ...process.env, PI_DATA: dir, PORT: String(port), PI_AI: 'off', ...env } });
  alive.add(p);
  p.out = '';
  p.stdout.on('data', (b) => { p.out += b; });
  p.stderr.on('data', (b) => { p.out += b; });
  p.done = new Promise((r) => { p.on('exit', (code) => { alive.delete(p); r(code); }); });
  return p;
}
const until = async (check) => { for (let i = 0; i < 200; i++) { if (check()) return; await new Promise((r) => { setTimeout(r, 50); }); } throw new Error('기다리다 멈춤'); };
const post = (at, body, cookie = '') => fetch(`http://127.0.0.1:${port}${at}`, { method: 'POST', headers: { 'x-pi': '1', 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });

test('켜고, 저장하고, 끄고, 다시 켜도 그대로다', async () => {
  const one = run('index.js', [], { PI_ADMIN_PASSWORD: 'boot-pass-123' });
  await until(() => /켜졌습니다/.test(one.out));
  const res = await post('/api/login', { login: 'admin', password: 'boot-pass-123' }), cookie = res.headers.get('set-cookie').split(';')[0];
  const { id } = await (await post('/api/projects', { name: '이름에 ‘따옴표’와 "큰따옴표"', goal: 'system' }, cookie)).json();
  assert.ok(fs.existsSync(path.join(dir, 'projects', `${id}.lbug`)), '프로젝트마다 파일이 하나');

  const two = run('index.js', [], { PORT: String(port + 1) });
  assert.equal(await two.done, 1);
  assert.match(two.out, /이미 켜져 있는/);
  assert.equal(await run('manage.js', ['list']).done, 1, '켜져 있을 때는 관리 명령을 막는다');

  const cy = await (await post(`/api/p/${id}/cypher`, { query: 'MATCH (m:Meta) RETURN m.name AS name, m.goal AS goal' }, cookie)).json();
  assert.deepEqual(cy.rows, [['이름에 ‘따옴표’와 "큰따옴표"', 'system']]);
  const no = await (await post(`/api/p/${id}/cypher`, { query: 'MATCH (m:Meta) DELETE m' }, cookie)).json();
  assert.equal(no.error.code, 'bad');
  one.kill('SIGTERM');
  assert.equal(await one.done, 0);
  assert.ok(!fs.existsSync(path.join(dir, '.lock')));

  const again = run('index.js');
  await until(() => /켜졌습니다/.test(again.out));
  const list = await (await fetch(`http://127.0.0.1:${port}/api/projects`, { headers: { cookie } })).json();
  assert.deepEqual(list.projects.map((p) => p.name), ['이름에 ‘따옴표’와 "큰따옴표"'], '로그인도 이어진다');
  again.kill('SIGKILL'); // 갑자기 꺼짐
  await again.done;

  const list2 = run('manage.js', ['list']);
  assert.equal(await list2.done, 0, '남은 잠금은 스스로 푼다');
  assert.match(list2.out, /admin/);
  const made = run('manage.js', ['user', 'kim', '김컨설턴트']);
  assert.equal(await made.done, 0);
  assert.match(made.out, /임시 비밀번호 \S{12}/);
});

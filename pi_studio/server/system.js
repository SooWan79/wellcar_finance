// 계정, 프로젝트 목록, 초대 링크. 업무 내용(그래프DB)과 따로 data/system.json 한 파일에 둡니다.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { GraphError } from '../core/graph.js';
import { ROLES } from '../core/schema.js';
import { hashPassword } from './auth.js';

const DAY = 86400000;
const fail = (message, code) => { throw new GraphError(message, code); };
const id = (prefix) => `${prefix}${randomBytes(6).toString('hex')}`;
const digest = (token) => createHash('sha256').update(String(token)).digest('hex');
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const LOGIN = /^[a-z0-9][a-z0-9._-]{2,39}$/;
export const INVITE_DAYS = 14;

export class System {
  constructor(dir) {
    this.file = path.join(dir, 'system.json');
    fs.mkdirSync(dir, { recursive: true });
    const old = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : {};
    this.d = { secret: '', users: [], projects: [], invites: [], ...old };
    if (!this.d.secret) { this.d.secret = randomBytes(32).toString('hex'); this.save(); }
  }

  // 쓰다가 꺼져도 파일이 반쪽이 되지 않게, 새 파일에 다 쓴 다음 바꿔 놓습니다.
  save() {
    const tmp = `${this.file}.new`;
    const fd = fs.openSync(tmp, 'w', 0o600);
    try { fs.writeSync(fd, JSON.stringify(this.d, null, 1)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, this.file);
  }

  // ── 계정 ──
  user(uid) { return this.d.users.find((u) => u.id === uid) || null; }
  byLogin(login) { const l = text(login, 60).toLowerCase(); return l ? this.d.users.find((u) => u.login === l) || null : null; }
  get empty() { return !this.d.users.some((u) => u.role === 'admin' && !u.off); }

  async addUser({ login, password, name, dept = '', role = 'consultant' }) {
    const l = text(login, 60).toLowerCase();
    if (!LOGIN.test(l)) fail('아이디는 영문 소문자나 숫자로 시작해 3~40자로 적어 주세요.');
    if (this.byLogin(l)) fail('이미 쓰고 있는 아이디입니다.', 'exists');
    if (!Object.hasOwn(ROLES, role)) fail('권한을 고르세요.');
    if (!text(name, 40)) fail('이름을 적어 주세요.');
    const secret = await hashPassword(password, l);
    if (this.byLogin(l)) fail('이미 쓰고 있는 아이디입니다.', 'exists'); // 암호를 만드는 사이에 같은 아이디가 생겼을 때
    const u = { id: id('u'), login: l, name: text(name, 40), dept: text(dept, 60), role, ...secret, sv: 1, off: false, createdAt: new Date().toISOString() };
    this.d.users.push(u);
    this.save();
    return u;
  }

  async setPassword(uid, password) {
    const u = this.user(uid);
    if (!u?.login) fail('비밀번호를 쓰지 않는 계정입니다.');
    Object.assign(u, await hashPassword(password, u.login));
    u.sv++; // 다른 기기의 로그인을 모두 끊습니다
    this.save();
    return u;
  }

  setUser(uid, { name, dept, role, off }) {
    const u = this.user(uid);
    if (!u) fail('계정을 찾을 수 없습니다.', 'gone');
    const next = { ...u };
    if (name !== undefined) { next.name = text(name, 40); if (!next.name) fail('이름을 적어 주세요.'); }
    if (dept !== undefined) next.dept = text(dept, 60);
    if (role !== undefined && u.login) { if (!Object.hasOwn(ROLES, role)) fail('권한을 고르세요.'); next.role = role; }
    if (off !== undefined) next.off = !!off;
    const lost = u.role === 'admin' && !u.off && (next.role !== 'admin' || next.off);
    if (lost && !this.d.users.some((x) => x.id !== uid && x.role === 'admin' && !x.off)) fail('관리자가 한 명도 남지 않게 됩니다.');
    if (next.off !== u.off || next.role !== u.role) next.sv++;
    Object.assign(u, next);
    this.save();
    return u;
  }

  // ── 프로젝트 ──
  project(pid) { return this.d.projects.find((p) => p.id === pid) || null; }

  addProject({ name, client = '', by }) {
    const p = { id: id('p'), name: text(name, 80), client: text(client, 80), createdAt: new Date().toISOString(), createdBy: by?.id || '', members: by && by.role !== 'admin' ? [by.id] : [], archived: false, summary: null, usage: { calls: 0, input: 0, output: 0 } };
    this.d.projects.push(p);
    this.save();
    return p;
  }

  dropProject(pid) {
    const gone = new Set(this.d.invites.filter((v) => v.project === pid).map((v) => v.user));
    this.d.projects = this.d.projects.filter((p) => p.id !== pid);
    this.d.invites = this.d.invites.filter((v) => v.project !== pid);
    this.d.users = this.d.users.filter((u) => u.login || !gone.has(u.id));
    this.save();
  }

  canSee(user, project) { return user.role === 'admin' || project.members.includes(user.id); }
  projectsOf(user) { return this.d.projects.filter((p) => this.canSee(user, p) && (user.role !== 'sme' || !p.archived)); }
  membersOf(project) { return this.d.users.filter((u) => project.members.includes(u.id)); }

  setMember(project, uid, on) {
    const u = this.user(uid);
    if (!u?.login) fail('계정을 찾을 수 없습니다.', 'gone');
    project.members = project.members.filter((m) => m !== uid);
    if (on) project.members.push(uid);
    this.save();
  }

  // ── 초대 링크: 한 사람에게 하나. 링크를 가진 사람은 비밀번호 없이 그 프로젝트에만 들어옵니다. ──
  invite(project, { name, dept = '', days = INVITE_DAYS }, by) {
    if (!text(name, 40)) fail('초대할 분의 이름을 적어 주세요.');
    const token = randomBytes(24).toString('base64url'), now = Date.now();
    const u = { id: id('u'), login: '', name: text(name, 40), dept: text(dept, 60), role: 'sme', sv: 1, off: false, createdAt: new Date(now).toISOString() };
    const v = { id: id('v'), hash: digest(token), project: project.id, user: u.id, createdBy: by.name, createdAt: u.createdAt, expiresAt: now + Math.min(180, Math.max(1, Math.round(Number(days)) || INVITE_DAYS)) * DAY };
    this.d.users.push(u);
    this.d.invites.push(v);
    project.members.push(u.id);
    this.save();
    return { invite: v, user: u, token };
  }

  invitesOf(project) {
    return this.d.invites.filter((v) => v.project === project.id).map((v) => {
      const u = this.user(v.user);
      return { id: v.id, user: v.user, name: u?.name || '', dept: u?.dept || '', createdBy: v.createdBy, createdAt: v.createdAt, expiresAt: v.expiresAt, usedAt: v.usedAt || '', off: !!u?.off };
    });
  }

  // 끊거나, 새 링크로 바꿉니다. 어느 쪽이든 예전 링크와 이미 열린 화면은 더 쓸 수 없습니다.
  setInvite(project, vid, { off, days }) {
    const v = this.d.invites.find((x) => x.id === vid && x.project === project.id), u = v && this.user(v.user);
    if (!u) fail('초대를 찾을 수 없습니다.', 'gone');
    const token = off ? '' : randomBytes(24).toString('base64url');
    v.hash = off ? '' : digest(token);
    if (!off) v.expiresAt = Date.now() + Math.min(180, Math.max(1, Math.round(Number(days)) || INVITE_DAYS)) * DAY;
    u.off = !!off;
    u.sv++;
    this.save();
    return { invite: v, token };
  }

  join(token) {
    const h = digest(token), v = token ? this.d.invites.find((x) => x.hash === h) : null, u = v && this.user(v.user), p = v && this.project(v.project);
    if (!u || u.off || !p || p.archived) fail('쓸 수 없는 초대 링크입니다. 컨설턴트에게 새 링크를 받으세요.', 'gone');
    if (v.expiresAt < Date.now()) fail('기간이 지난 초대 링크입니다. 컨설턴트에게 새 링크를 받으세요.', 'gone');
    v.usedAt = new Date().toISOString();
    this.save();
    return { user: u, project: p, expiresAt: v.expiresAt };
  }

  // 초대받은 사람은 링크 기간까지만 들어올 수 있습니다.
  untilOf(user) { return user.login ? Infinity : this.d.invites.find((v) => v.user === user.id)?.expiresAt || 0; }
}

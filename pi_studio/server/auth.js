// 비밀번호와 로그인 표(쿠키), 되풀이해 틀릴 때의 제한
import { scrypt, randomBytes, timingSafeEqual, createHmac } from 'node:crypto';
import { promisify } from 'node:util';
import { GraphError } from '../core/graph.js';

const derive = promisify(scrypt);
const COST = { N: 32768, r: 8, p: 1, maxmem: 80 * 1024 * 1024 };

export async function hashPassword(password, login = '') {
  const p = String(password ?? '');
  if (p.length < 8 || p.length > 200) throw new GraphError('비밀번호는 8자 이상으로 정해 주세요.');
  if (login && p.toLowerCase() === login) throw new GraphError('비밀번호를 아이디와 다르게 정해 주세요.');
  const salt = randomBytes(16).toString('hex');
  return { salt, hash: (await derive(p, salt, 32, COST)).toString('hex') };
}

// 없는 아이디여도 같은 시간을 들여, 아이디가 있는지 짐작하지 못하게 합니다.
export async function checkPassword(user, password) {
  const real = !!user?.hash;
  const got = await derive(String(password ?? '').slice(0, 200), real ? user.salt : 'none', 32, COST);
  const want = Buffer.from(real ? user.hash : '00'.repeat(32), 'hex');
  return timingSafeEqual(got, want) && real;
}

const mac = (secret, body) => createHmac('sha256', secret).update(body).digest('base64url');
export const seal = (secret, payload) => { const body = Buffer.from(JSON.stringify(payload)).toString('base64url'); return `${body}.${mac(secret, body)}`; };
export function unseal(secret, value) {
  const [body, sign, more] = String(value || '').split('.');
  if (!body || !sign || more !== undefined) return null;
  const a = Buffer.from(sign), b = Buffer.from(mac(secret, body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try { return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
}

export const cookieOf = (header, name) => { for (const part of String(header || '').split(';')) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim(); } return ''; };

// 정해진 시간 안에 틀린 횟수를 셉니다.
export class Limiter {
  constructor(max, windowMs = 600000) { this.max = max; this.window = windowMs; this.hits = new Map(); }
  recent(key) { const now = Date.now(), list = (this.hits.get(key) || []).filter((t) => now - t < this.window); if (list.length) this.hits.set(key, list); else this.hits.delete(key); return list; }
  blocked(key) { return this.recent(key).length >= this.max; }
  miss(key) { if (this.hits.size > 5000) for (const k of [...this.hits.keys()]) this.recent(k); this.hits.set(key, [...this.recent(key), Date.now()]); }
  clear(key) { this.hits.delete(key); }
}

// 저장하는 비밀값의 암호화, 비밀번호 해시, 세션 토큰
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** RM_SECRET이 있으면 그것으로, 없으면 자료 폴더에 만들어 둔 열쇠로 암호화한다 */
export function loadKey(dataDir: string, secret = process.env.RM_SECRET): Buffer {
  if (secret) {
    if (secret.length < 16) throw new Error('RM_SECRET은 16자 이상이어야 합니다.');
    return Buffer.from(hkdfSync('sha256', secret, 'risk-monitor', 'seal', 32));
  }
  const file = join(dataDir, 'secret.key');
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  const key = Buffer.from(readFileSync(file, 'utf8').trim(), 'hex');
  if (key.length !== 32) throw new Error(`${file} 파일이 손상됐습니다. 백업한 열쇠로 되돌려 주세요.`);
  return key;
}

export function sealer(key: Buffer): { seal(plain: string): string; unseal(sealed: string): string } {
  return {
    seal(plain) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return `v1.${Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url')}`;
    },
    unseal(sealed) {
      const b = Buffer.from(sealed.replace(/^v1\./, ''), 'base64url');
      const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
      d.setAuthTag(b.subarray(12, 28));
      try { return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); } catch { throw new Error('저장된 비밀값을 풀 수 없습니다. 암호화 열쇠가 바뀌었을 수 있습니다.'); }
    },
  };
}

const N = 2 ** 15;
const derive = (plain: string, salt: Buffer, n: number): Promise<Buffer> => new Promise((ok, no) => {
  scrypt(plain.normalize('NFC'), salt, 32, { N: n, r: 8, p: 1, maxmem: 128 * n * 8 * 2 }, (e, k) => (e ? no(e) : ok(k)));
});
export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${N}$${salt.toString('base64url')}$${(await derive(plain, salt, N)).toString('base64url')}`;
}
export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  const [kind, n, salt, want] = hash.split('$');
  if (kind !== 'scrypt' || !want) return false;
  const got = await derive(plain, Buffer.from(salt, 'base64url'), Number(n));
  const exp = Buffer.from(want, 'base64url');
  return got.length === exp.length && timingSafeEqual(got, exp);
}

export const newToken = (): string => randomBytes(32).toString('base64url');
export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');
/** 사람이 옮겨 적는 코드. 헷갈리는 글자(0 O 1 I)는 뺀다 */
export const readableCode = (len = 8): string => Array.from(randomBytes(len), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');

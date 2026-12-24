// 하루 한 번 두 DB를 통째로 복사해 둔다. 되돌리려면 서버를 끄고 파일을 바꿔 넣는다.
import { DatabaseSync, backup } from 'node:sqlite';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';

export async function backupFiles(files: string[], dir: string, day: string, keep = 7): Promise<string> {
  const to = join(dir, day);
  mkdirSync(to, { recursive: true, mode: 0o700 });
  for (const f of files) {
    const src = new DatabaseSync(f, { readOnly: true });
    try { await backup(src, join(to, basename(f))); } finally { src.close(); }
  }
  const old = readdirSync(dir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().slice(0, -keep);
  for (const d of old) rmSync(join(dir, d), { recursive: true, force: true });
  return to;
}

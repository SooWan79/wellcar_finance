// 하루 한 번 두 DB를 통째로 복사해 둔다. 되돌리려면 서버를 끄고 파일을 바꿔 넣는다.
import { DatabaseSync, backup } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';

export async function backupFiles(files: string[], dir: string, day: string, keep = 7): Promise<string> {
  const to = join(dir, day);
  const [work, before] = [`${to}.tmp`, `${to}.old`];
  const drop = (d: string): void => rmSync(d, { recursive: true, force: true });
  // 다 쓴 뒤에 이름을 바꾼다. 쓰다 만 것이 온전한 백업처럼 남지 않게 하기 위해서다
  drop(work);
  try {
    mkdirSync(work, { recursive: true, mode: 0o700 });
    for (const f of files) {
      const src = new DatabaseSync(f, { readOnly: true });
      try { await backup(src, join(work, basename(f))); } finally { src.close(); }
    }
    drop(before);
    if (existsSync(to)) renameSync(to, before);
    renameSync(work, to);
    drop(before);
  } catch (e) { drop(work); throw e; }
  // 두 파일이 모두 있는 것만 센다. 온전한 것 가운데 가장 오래된 것보다 앞선 날은 지운다
  const days = readdirSync(dir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const oldest = days.filter((d) => files.every((f) => existsSync(join(dir, d, basename(f))) && !existsSync(join(dir, d, `${basename(f)}-journal`)))).at(-keep);
  for (const d of days) if (oldest && d < oldest) drop(join(dir, d));
  return to;
}

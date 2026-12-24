// 자료 폴더 하나를 두 프로그램이 함께 열지 않게 합니다(내장 그래프DB 파일은 한 번에 하나만 쓸 수 있습니다).
import fs from 'node:fs';
import path from 'node:path';

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// 잠갔으면 푸는 함수를, 이미 다른 프로그램이 쓰고 있으면 null을 돌려줍니다.
export function lock(dir) {
  const file = path.join(dir, '.lock');
  for (let i = 0; i < 2; i++) {
    try { fs.writeFileSync(file, String(process.pid), { flag: 'wx' }); return () => { try { if (fs.readFileSync(file, 'utf8') === String(process.pid)) fs.rmSync(file); } catch { /* 이미 없음 */ } }; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const pid = Number(fs.readFileSync(file, 'utf8'));
      if (pid && pid !== process.pid && alive(pid)) return null;
      fs.rmSync(file, { force: true }); // 갑자기 꺼지면서 남은 것
    }
  }
  return null;
}

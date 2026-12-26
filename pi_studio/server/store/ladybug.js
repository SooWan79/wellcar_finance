// 내장 그래프DB(Ladybug). 프로젝트마다 파일이 하나라서 고객 자료가 서로 섞이지 않고, 파일만 옮기면 이사할 수 있습니다.
import fs from 'node:fs';
import path from 'node:path';
import { LadybugProject } from '../../core/lbug.js';

const MB = 1024 * 1024;
const FILE = /^[A-Za-z0-9_-]{1,64}$/;

export async function ladybugBackend(dir, load = () => import('@ladybugdb/core')) {
  const mod = await load().catch((e) => { throw new Error(`내장 그래프DB를 불러오지 못했습니다. node_modules 폴더를 지우고 npm install을 다시 실행해 보세요. 이 컴퓨터에서 쓸 수 없는 것이라면 Neo4j로 켤 수 있습니다(README 참고). (${String(e.message).split('\n')[0]})`); });
  const lb = mod.default ?? mod;
  fs.mkdirSync(dir, { recursive: true });
  const fileOf = (pid) => {
    if (!FILE.test(pid)) throw new Error('프로젝트 번호가 올바르지 않습니다.');
    return path.join(dir, `${pid}.lbug`);
  };
  return {
    name: 'ladybug',
    label: '내장 그래프DB (Ladybug)',
    sharedDb: false,
    exists: (pid) => fs.existsSync(fileOf(pid)),
    async open(pid) { const s = new LadybugProject(lb, new lb.Database(fileOf(pid), 128 * MB, true, false, 8192 * MB)); await s.init(); return s; },
    async remove(pid) {
      for (const f of fs.readdirSync(dir)) if (f === `${pid}.lbug` || f.startsWith(`${pid}.lbug.`)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
    },
    async close() {},
  };
}

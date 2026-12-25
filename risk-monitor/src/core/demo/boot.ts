// 가상 그룹으로 시스템을 처음부터 채운다. 서버와 데모 링크가 같은 순서로 부른다.
// 자료 만들기 → 사용자·Pool·연결 → 탐지 → 석 달치 처리 이력 → 문서·대시보드 순이다.
import type { Db } from '../db/types.ts';
import { runDetection, refreshScores } from '../detect/engine.ts';
import { createSystemSchema, setSetting } from '../sys/schema.ts';
import { generateDemo } from './generate.ts';
import { seedPools } from './pools.ts';
import { seedAsk } from './seed/ask.ts';
import { seedBoards } from './seed/boards.ts';
import { seedConfig } from './seed/config.ts';
import { seedConnectors } from './seed/connectors.ts';
import { seedDocs } from './seed/docs.ts';
import type { SeedEnv } from './seed/env.ts';
import { followLate, seedHistory, seedLogins, seedNotices, seedRuns } from './seed/history.ts';
import type { Bundle } from './seed/history.ts';
import { seedReports } from './seed/reports.ts';
import { OWNERS, seedSettings, seedUsers } from './seed/users.ts';

export interface BootOptions extends SeedEnv {
  /** 데모 사용자들이 함께 쓰는 비밀번호. null이면 비밀번호로는 들어올 수 없다 */
  password: string | null;
  hash(plain: string): Promise<string>;
  onProgress?: (p: { done: number; total: number; label: string }) => void;
  /** 브라우저 화면이 멈추지 않게 사이사이 양보한다 */
  pause?: () => Promise<void>;
}

export async function bootDemo(o: BootOptions): Promise<void> {
  const { mart, sys, today, now, newId, pause } = o;
  const report = (from: number, to: number) => (p: { done: number; total: number; label: string }): void =>
    o.onProgress?.({ done: Math.round(from + ((to - from) * p.done) / Math.max(1, p.total)), total: 100, label: p.label });

  dropAll(mart);
  createSystemSchema(sys);
  clearAll(sys);
  // 오늘 아침 점검까지 마친 자료를 만든다. 만드는 동안에도, 다 만든 뒤에도 예약 점검이 끼어들지 않게 먼저 적어 둔다
  setSetting(sys, 'job:detect', `${today} 06:10:04`);
  await generateDemo(mart, { today, onProgress: report(0, 50), pause });

  const hash = o.password ? await o.hash(o.password) : null;
  sys.tx(() => {
    seedUsers(o, hash);
    seedSettings(o);
    seedPools(sys, mart, { now: now(), owners: OWNERS });
    seedConfig(o);
  });
  const scan = report(50, 92);
  const engine = { mart, sys, now, today: () => today, newId, pause };
  await runDetection(engine, { trigger: '데모', backdate: true, onEvent: (e) => { if (e.t === 'progress') scan(e); } });

  let together = new Map<string, Bundle>();
  const rest: [string, () => void | Promise<void>][] = [
    ['처리 이력', () => { together = seedHistory(o); }],
    // 탐지기는 지난 판정을 배워 점수를 고친다. 그 점수로 오늘 아침 점검까지 해 두어야, 화면에서 바로 점검을 눌러도 지난 거래가 새로 나오지 않는다
    ['오늘 아침 점검', async () => {
      const learned = sys.all<{ id: string }>('SELECT DISTINCT detector_id AS id FROM detector_feedback').map((r) => r.id);
      if (!learned.length) return;
      const at = [`${today} 06:10:04`, now()].sort()[0];
      do {
        const run = await runDetection({ ...engine, now: () => at }, { trigger: '데모', only: learned });
        sys.run('DELETE FROM detect_runs WHERE id = :id', { id: run.id });
      } while (followLate(o, together));
      sys.run('DELETE FROM notifications');
    }],
    ['소식', () => seedNotices(o)],
    ['위험도', () => mart.tx(() => refreshScores(mart, today, mart.all<{ c: string }>('SELECT entity_code AS c FROM entities').map((r) => r.c)))],
    ['데이터 연결', () => seedConnectors(o)],
    ['증빙과 대시보드', async () => { await seedDocs(o); await seedAsk(o); await seedReports(o); await seedBoards(o); seedRuns(o); seedLogins(o); }],
  ];
  for (const [i, [label, run]] of rest.entries()) {
    report(92, 100)({ done: i, total: rest.length, label });
    await pause?.();
    await run();
  }
  // 끝까지 마쳤을 때만 적는다. 도중에 멈췄으면 다음에 켤 때 처음부터 다시 만든다
  mart.run("INSERT INTO mart_meta (key, value) VALUES ('today', :today) ON CONFLICT (key) DO UPDATE SET value = excluded.value", { today });
  o.onProgress?.({ done: 100, total: 100, label: '준비를 마쳤습니다' });
}

function dropAll(db: Db): void {
  for (const { name } of db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")) db.exec(`DROP TABLE IF EXISTS "${name}"`);
}
/** 로그인 기록은 남긴다. 처음 상태로 되돌린 사람이 곧바로 로그아웃되지 않게 하기 위해서다 */
function clearAll(db: Db): void {
  for (const { name } of db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'sessions'")) db.exec(`DELETE FROM "${name}"`);
}

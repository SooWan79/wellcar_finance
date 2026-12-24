// 예약 실행: 자료 수집, 매일 탐지, 백업. 30초마다 때가 됐는지 본다.
import type { AppContext } from '../core/context.ts';
import { getSetting, setSetting } from '../core/sys/schema.ts';

/** 정한 시각이 지났고 오늘 아직 하지 않았으면 true. 서버가 꺼져 있다 켜져도 그날 몫은 한다 */
export const isDue = (now: string, at: string | null, lastDay: string | null): boolean => !!at && now.slice(11, 16) >= at && lastDay !== now.slice(0, 10);

export function startScheduler(ctx: AppContext, jobs: { sync: () => Promise<unknown>; backup?: (day: string) => Promise<unknown> }): () => void {
  let busy = false;
  const once = async (key: string, at: string | null, run: () => Promise<unknown>): Promise<void> => {
    const now = ctx.now();
    if (!isDue(now, at, getSetting<string | null>(ctx.sys, key, null))) return;
    // 먼저 적어 둔다. 실패했다고 30초마다 되풀이하지 않게
    setSetting(ctx.sys, key, now.slice(0, 10));
    try { await run(); } catch (e) { console.error(`예약 작업 실패(${key})`, e); }
  };
  const tick = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      if (jobs.backup) await once('job:backup', '03:30', () => jobs.backup?.(ctx.today()) ?? Promise.resolve());
      try { await jobs.sync(); } catch (e) { console.error('예약 수집 실패', e); }
      await once('job:detect', getSetting<string | null>(ctx.sys, 'detectAt', '06:30'), () => ctx.detect({ trigger: '예약' }));
    } finally { busy = false; }
  };
  const timer = setInterval(() => { void tick(); }, 30_000);
  void tick();
  return () => clearInterval(timer);
}

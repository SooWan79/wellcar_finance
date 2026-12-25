// 예약 실행: 자료 수집, 매일 탐지, 백업. 30초마다 때가 됐는지 본다.
import type { AppContext } from '../core/context.ts';
import { ApiError } from '../core/context.ts';
import { diskFull } from '../core/db/full.ts';
import { nothingToRun } from '../core/services/detectors.ts';
import { tellAdmins } from '../core/services/notify.ts';
import { getSetting, setSetting } from '../core/sys/schema.ts';

const slot = (now: string, at: string): string => `${now.slice(0, 10)} ${at}`;
/** 정한 시각이 지났고 그 뒤로 아직 하지 않았으면 true. 서버가 꺼져 있다 켜져도 그날 몫은 하고, 오늘 한 뒤에 시각을 뒤로 옮기면 옮긴 시각에 다시 한다 */
export const isDue = (now: string, at: string | null, last: string | null): boolean => !!at && now >= slot(now, at) && (last ?? '') < slot(now, at);

/** 마지막으로 해 본 기록. failed가 false인 채로 남아 있으면 도중에 서버가 꺼진 것이다 */
export interface Tries { n: number; at: string; failed: boolean }
/** 이번 몫으로 해 본 횟수. 정한 시각보다 앞의 기록은 지난 몫이다 */
const triesOf = (now: string, at: string | null, t: Tries | null): number => (at && t && t.at >= slot(now, at) ? t.n : 0);
/** 실패하면 한 시간 뒤에 다시, 서버가 꺼져 끊겼으면 켜자마자 다시 한다. 한 몫에 max번까지만 한다 */
export function nextTry(now: string, at: string | null, last: string | null, t: Tries | null, max: number): 'run' | 'wait' | 'stop' {
  if (!isDue(now, at, last)) return 'wait';
  const n = triesOf(now, at, t);
  if (!n) return 'run';
  if (n >= max) return 'stop';
  const ms = (s: string): number => Date.parse(`${s.replace(' ', 'T')}Z`);
  return t?.failed && ms(now) - ms(t.at) < 3_600_000 ? 'wait' : 'run';
}

/** 마지막으로 한 때는 설정의 key에, 해 본 기록은 key:try에 적는다. at이 null이면 하지 않는다 */
interface Job { key: string; at: string | null; max: number; run: () => Promise<unknown>; /** 실패했을 때 관리자에게 보일 말. last면 오늘은 더 하지 않는다 */ notice: (e: unknown, last: boolean) => { title: string; body: string; link?: string } }

export function startScheduler(ctx: AppContext, jobs: { sync: () => Promise<unknown>; backup?: (day: string) => Promise<unknown> }): () => void {
  let busy = false;
  let stopped = false;
  const once = async (j: Job): Promise<void> => {
    const now = ctx.now();
    const tried = getSetting<Tries | null>(ctx.sys, `${j.key}:try`, null);
    const todo = nextTry(now, j.at, getSetting<string | null>(ctx.sys, j.key, null), tried, j.max);
    if (todo === 'wait') return;
    if (todo === 'stop') { setSetting(ctx.sys, j.key, now); tellAdmins(ctx, j.notice(null, true)); return; }
    const n = triesOf(now, j.at, tried) + 1;
    // 먼저 적어 둔다. 하는 도중에 서버가 꺼지면 다음에 켤 때 이 기록으로 안다
    setSetting(ctx.sys, `${j.key}:try`, { n, at: now, failed: false } satisfies Tries);
    try { await j.run(); } catch (e) {
      if (stopped) return; // 서버를 끄면서 끊긴 것이다. 다음에 켤 때 다시 한다
      console.error(`예약 작업 실패(${j.key})`, e);
      setSetting(ctx.sys, `${j.key}:try`, { n, at: ctx.now(), failed: true } satisfies Tries);
      if (n >= j.max) setSetting(ctx.sys, j.key, now);
      if (n === 1 || n >= j.max) tellAdmins(ctx, j.notice(e, n >= j.max));
      return;
    }
    setSetting(ctx.sys, j.key, now);
  };
  // 하나가 잘못돼도 나머지는 한다. 저장 공간이 차면 기록을 남기는 일도 실패할 수 있다
  const safe = async (name: string, run: () => Promise<unknown>): Promise<void> => { try { await run(); } catch (e) { if (!stopped) console.error(`예약 작업 실패(${name})`, e); } };

  const tick = async (): Promise<void> => {
    if (busy || stopped) return;
    busy = true;
    try {
      const { backup } = jobs;
      if (backup) {
        await safe('백업', () => once({ key: 'job:backup', at: '03:30', max: 12, run: () => backup(ctx.today()), notice: (e, last) => ({
          title: '자동 백업에 실패했습니다',
          body: `${diskFull(e) ? '서버의 저장 공간이 찼습니다. ' : ''}${last ? '오늘은 더 하지 않습니다. 원인을 고친 뒤 서버에서 npm run manage -- backup 명령으로 백업해 주세요.' : diskFull(e) ? '공간을 비워 주시면 한 시간 안에 저절로 다시 합니다.' : '한 시간마다 다시 해 봅니다. 자세한 까닭은 서버 기록에 있습니다.'}`,
        }) }));
      }
      await safe('수집', jobs.sync);
      // 운영 중인 법인이 없으면 하지 않고 한 것으로 적지도 않는다. 적어 두면 처음 운영을 시작한 날에 점검이 빠진다
      await safe('점검', () => once({ key: 'job:detect', at: nothingToRun(ctx, { trigger: '예약' }) ? null : getSetting<string | null>(ctx.sys, 'detectAt', '06:30'), max: 2, run: () => ctx.detect({ trigger: '예약' }), notice: (e, last) => ({
        title: '예약 점검을 마치지 못했습니다', link: '#engine',
        body: `${e instanceof ApiError ? `${e.message} ` : ''}${last ? "오늘은 저절로 다시 하지 않습니다. 탐지 엔진 화면에서 '지금 점검'을 눌러 주세요." : '한 시간 뒤에 한 번 더 합니다.'}`,
      }) }));
    } finally { busy = false; }
  };
  const timer = setInterval(() => { void tick(); }, 30_000);
  void tick();
  return () => { stopped = true; clearInterval(timer); };
}

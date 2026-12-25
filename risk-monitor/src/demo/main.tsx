// 데모 링크의 시작점. 서버 없이 이 페이지 안에서 모두 돌아간다.
import { createRoot } from 'react-dom/client';
import '../web/styles.ts';
import { setTransport } from '../web/lib/api.ts';
import { setSaver } from '../web/lib/host.ts';
import { App } from '../web/shell/app.tsx';
import { connectSample } from './claude.ts';
import type { ClaudeHost } from './claude.ts';
import { startDemo } from './context.ts';
import { resume } from './hot.ts';

interface Downloads { save(o: { filename: string; data: Blob }): Promise<unknown> }
const host = (window as { claude?: Partial<ClaudeHost> }).claude;
const claude = typeof host?.use === 'function' ? host as ClaudeHost : undefined;

const bar = document.getElementById('boot-bar');
const label = document.getElementById('boot-label');
const report = ({ done, total, label: text }: { done: number; total: number; label: string }): void => {
  if (bar) bar.style.transform = `scaleX(${Math.min(1, done / Math.max(1, total)).toFixed(3)})`;
  if (label) label.textContent = text;
};

/** claude.ai 안에서는 페이지가 직접 내려받을 수 없어 저장 창을 띄워 달라고 부탁한다 */
async function useDownloads(): Promise<void> {
  const d = await claude?.use('downloads').catch(() => null) as Downloads | null | undefined;
  if (!d) return;
  setSaver(async (filename, data) => {
    try { await d.save({ filename, data }); } catch (e) {
      const code = (e as { code?: string } | null)?.code;
      if (code === 'declined') return;
      throw new Error(code === 'rate_limited' ? '저장 창이 이미 열려 있습니다. 잠시 뒤 다시 해 주세요.' : '이 화면에서는 파일을 저장할 수 없습니다. 컴퓨터의 브라우저에서 열어 주세요.');
    }
  });
}

try {
  let ask: Awaited<ReturnType<typeof connectSample>> = null;
  // 연결 여부는 늦게 알 수도 있어 기다리지 않는다. 그 전에는 내장 엔진이 답한다
  void connectSample(claude).then((f) => { ask = f; });
  void useDownloads();
  const api = await startDemo(() => ask?.() ?? null, report);
  setTransport(api);
  // 서버가 없는 페이지라, 화면 점검(tests/ui)과 개발자 콘솔은 이 이름으로 API를 부른다
  Object.assign(window, { riskMonitorApi: api });
  const refill = await resume();
  createRoot(document.getElementById('root')!).render(<App />);
  refill();
} catch (e) {
  console.error(e);
  if (label) label.textContent = '가상 자료를 준비하지 못했습니다. 페이지를 새로 고쳐 주세요. 계속되면 다른 브라우저에서 열어 주세요.';
}

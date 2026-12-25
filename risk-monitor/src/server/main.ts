// 서버 시작점
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { createApp } from '../core/api/app.ts';
import type { AppContext } from '../core/context.ts';
import { openNodeDb } from '../core/db/node.ts';
import { createMartSchema } from '../core/dict/ddl.ts';
import { runDueSyncs } from '../core/services/connectors.ts';
import { nothingToRun } from '../core/services/detectors.ts';
import { seedBasics } from '../core/services/setup.ts';
import { createSystemSchema, getSetting } from '../core/sys/schema.ts';
import { demoToday } from '../core/time.ts';
import { won } from '../core/format.ts';
import { SEVERITY_LABEL } from '../core/types.ts';
import type { AlertRow } from '../core/types.ts';
import { serverAuth } from './auth.ts';
import { backupFiles } from './backup.ts';
import { QueryRunner, detectRunner, previewRunner, runDetect } from './children.ts';
import { connectClaude } from './claude.ts';
import { makeClock } from './clock.ts';
import { loadConfig } from './config.ts';
import { hashPassword, loadKey, readableCode, sealer, verifyPassword } from './crypto.ts';
import { nodeDrivers } from './drivers/index.ts';
import { fitImage } from './image.ts';
import { tesseractOcr } from './ocr.ts';
import { nodePdf } from './pdf.ts';
import { startScheduler } from './scheduler.ts';

const cfg = loadConfig();
const files = { mart: join(cfg.dataDir, 'mart.db'), sys: join(cfg.dataDir, 'system.db') };
const mart = openNodeDb(files.mart);
createMartSchema(mart);
const sys = openNodeDb(files.sys);
createSystemSchema(sys);
sys.run("UPDATE detect_runs SET status = '실패', error = '서버가 꺼져 중단됐습니다.' WHERE status = '실행중'");

const box = sealer(loadKey(cfg.dataDir));
const newId = (p: string): string => `${p}-${randomUUID().slice(0, 8)}`;
const claude = await connectClaude();
const queries = new QueryRunner({ mart: files.mart, timeoutMs: cfg.queryTimeoutMs });
const detects = detectRunner(files);
const previews = previewRunner(files);

/** 가상 자료로 돌 때 자료를 만든 날. 시계를 그날에 맞춘다 */
let demoDay: string | null = null;
const clock = { now: () => makeClock(demoDay).now(), today: () => makeClock(demoDay).today() };

const ctx: AppContext = {
  mode: 'server', demoData: cfg.demo, mart, sys, now: clock.now, today: clock.today, newId,
  llm: () => (claude && getSetting(sys, 'llm', { enabled: true }).enabled ? claude : null),
  ocr: tesseractOcr(cfg.dataDir), pdf: nodePdf(), fitImage,
  query: (sql, o) => queries.run(sql, o),
  async detect({ onEvent, ...opts }) {
    const idle = nothingToRun(ctx, opts);
    if (idle) return idle;
    const summary = await runDetect(ctx, detects, { opts, frozenDay: demoDay }, onEvent);
    if (summary.created || summary.reopened) void announce(summary.started_at);
    return summary;
  },
  preview: (job) => previews.run({ job, frozenDay: demoDay }),
  ...box, hashPassword, verifyPassword,
  drivers: nodeDrivers({ dataDir: cfg.dataDir }),
  async webhook(payload) {
    const url = getSetting<string | null>(sys, 'webhookUrl', null);
    if (!url) return;
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(5000), redirect: 'error' });
    if (!r.ok) throw new Error(`웹훅 응답 ${r.status}`);
  },
};

/** 새로 생긴 심각한 알림을 사내 메신저 같은 곳으로 보낸다 */
async function announce(since: string): Promise<void> {
  const rows = mart.all<AlertRow & { short_name: string }>("SELECT a.*, e.short_name FROM risk_alerts a JOIN entities e ON e.entity_code = a.entity_code WHERE a.updated_at >= :since AND a.status = '신규' AND a.severity >= :min ORDER BY a.severity DESC, a.amount_krw DESC", { since, min: getSetting(sys, 'notifySeverity', 4) });
  if (!rows.length) return;
  const lines = rows.slice(0, 10).map((a) => `[${SEVERITY_LABEL[a.severity]}] ${a.short_name}: ${a.title}${a.amount_krw ? ` (${won(a.amount_krw)})` : ''}`);
  const more = rows.length > 10 ? [`그 밖에 ${rows.length - 10}건이 더 있습니다.`] : [];
  try { await ctx.webhook({ text: [`확인이 필요한 알림 ${rows.length}건이 새로 생겼습니다.`, ...lines, ...more].join('\n'), alerts: rows.slice(0, 10).map((a) => ({ id: a.alert_id, entity: a.entity_code, severity: a.severity, title: a.title, amount_krw: a.amount_krw })) }); } catch (e) { console.error('웹훅을 보내지 못했습니다.', e instanceof Error ? e.message : e); }
}

if (cfg.demo) {
  const { bootDemo } = await import('../core/demo/boot.ts');
  ctx.resetDemo = async (onProgress) => {
    const day = demoToday();
    demoDay = day;
    await bootDemo({ mart, sys, today: day, now: clock.now, newId, seal: box.seal, hash: hashPassword, password: cfg.demoPassword, onProgress, pause: () => new Promise((ok) => { setImmediate(ok); }) });
  };
  demoDay = mart.get<{ value: string }>("SELECT value FROM mart_meta WHERE key = 'today'")?.value ?? null;
  if (demoDay !== demoToday()) {
    console.log('가상 그룹의 자료를 만드는 중입니다.');
    await ctx.resetDemo();
  }
} else {
  seedBasics(ctx);
}

/** 첫 관리자를 만들 때 쓰는 코드. 서버를 켠 사람만 볼 수 있다 */
const setupCode = !cfg.demo && !sys.get('SELECT 1 FROM users') ? readableCode() : null;
const api = createApp(ctx, serverAuth(ctx, { trustProxy: cfg.trustProxy, setupCode: () => setupCode }));

const web = new Hono();
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
web.use(async (c, next) => {
  await next();
  const h = c.res.headers;
  if (!h.has('Content-Security-Policy')) h.set('Content-Security-Policy', CSP);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('X-Frame-Options', 'DENY');
  h.set('Referrer-Policy', 'same-origin');
  h.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  if (cfg.trustProxy && c.req.header('x-forwarded-proto') === 'https') h.set('Strict-Transport-Security', 'max-age=31536000');
});
web.use(compress());
const tooLarge = (mb: number) => bodyLimit({ maxSize: mb * 1024 * 1024, onError: (c) => c.json({ error: { code: 'too_large', message: `한 번에 보낼 수 있는 크기(${mb}MB)를 넘었습니다.` } }, 413) });
const small = tooLarge(2);
const large = tooLarge(30);
const uploads = tooLarge(60);
web.use('/api/*', (c, next) => (c.req.path === '/api/connectors/upload' ? uploads : c.req.path === '/api/docs' ? large : small)(c, next));
web.route('/', api);
// 붙인 앱의 '없는 주소' 답은 쓰이지 않는다. 그대로 두면 아래의 첫 화면이 대신 나간다
web.all('/api/*', (c) => c.json({ error: { code: 'not_found', message: '없는 주소입니다.' } }, 404));
const root = relative(process.cwd(), cfg.webDir) || '.';
web.use('/assets/*', serveStatic({ root, onFound: (_p, c) => { c.header('Cache-Control', 'public, max-age=31536000, immutable'); } }));
// 새 버전을 올리면 예전 조각 파일이 사라진다. 첫 화면을 대신 주면 브라우저가 까닭을 알 수 없다
web.get('/assets/*', (c) => c.text('없는 파일입니다.', 404));
web.use(serveStatic({ root, onFound: (_p, c) => { c.header('Cache-Control', 'no-cache'); } }));
web.get('*', (c) => {
  const index = join(cfg.webDir, 'index.html');
  return existsSync(index) ? c.html(readFileSync(index, 'utf8'), 200, { 'Cache-Control': 'no-cache' }) : c.text('화면 파일이 없습니다. npm run build를 먼저 실행해 주세요.', 503);
});

const stopScheduler = startScheduler(ctx, { sync: () => runDueSyncs(ctx), ...(cfg.demo ? {} : { backup: (day: string) => backupFiles([files.mart, files.sys], join(cfg.dataDir, 'backups'), day) }) });
const server = serve({ fetch: web.fetch, hostname: cfg.host, port: cfg.port }, (info) => {
  console.log(`리스크 상시모니터링이 http://${cfg.host === '0.0.0.0' ? 'localhost' : cfg.host}:${info.port} 에서 돌고 있습니다.`);
  console.log(`자료 폴더: ${cfg.dataDir}`);
  console.log(claude ? 'Claude가 연결돼 자유 질문과 사진 인식을 맡습니다.' : 'Claude가 연결되지 않아 내장 엔진으로 답합니다. (README의 "Claude 연결"을 봐 주세요)');
  if (setupCode) console.log(`\n처음 사용 설정 코드: ${setupCode}\n화면에서 이 코드를 넣고 관리자 계정을 만들어 주세요.\n`);
});

const stop = (): void => {
  stopScheduler();
  queries.close();
  detects.close();
  previews.close();
  server.close(() => { mart.close(); sys.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('unhandledRejection', (e) => console.error('처리하지 못한 오류', e));

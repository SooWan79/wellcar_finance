// 화면 점검: node tests/ui/run.mjs [화면 이름 …] [--base 주소] [--view wide,phone,dark] [--shots 폴더]
// 가상 자료 서버(npm run dev:web + RM_DEMO=1 npm start)나 데모 파일(file:///…/dist/demo/index.html)에 대고 돌린다.
import { readdirSync } from 'node:fs';
import { Ui, VIEWS, launch } from './kit.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args.splice(i, 2)[1]; };
const base = opt('base', 'http://127.0.0.1:5173/');
const views = opt('view', 'wide,phone,dark').split(',');
const shots = opt('shots', null);
const names = args.length ? args : readdirSync(import.meta.dirname).filter((f) => f.endsWith('.mjs') && !['kit.mjs', 'run.mjs'].includes(f)).map((f) => f.slice(0, -4)).sort();

const browser = await launch();
let bad = 0;
let good = 0;
await Promise.all(views.map(async (view) => {
  for (const name of names) {
    const { default: check } = await import(`./${name}.mjs`);
    const context = await browser.newContext({ ...VIEWS[view], locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
    context.setDefaultTimeout(15_000);
    const page = await context.newPage();
    const ui = new Ui(page, { base, view, shots });
    const log = [];
    try {
      await ui.start(check.user);
      for (const [title, run, only] of check.steps) {
        if (only && !only.split(',').includes(view)) continue;
        try {
          await run(ui);
          await ui.sane();
          const e = ui.take();
          if (e.length) throw new Error(e.join('\n'));
          good += 1;
        } catch (e) {
          bad += 1;
          log.push(`  ✗ ${title}\n    ${String(e instanceof Error ? e.message : e).split('\n').slice(0, 6).join('\n    ')}`);
          await page.screenshot({ path: `${shots ?? '/tmp'}/fail-${name}-${view}.png` }).catch(() => {});
          ui.take();
        }
      }
    } catch (e) { bad += 1; log.push(`  ✗ 시작하지 못함: ${e instanceof Error ? e.message.slice(0, 400) : e}`); }
    await context.close();
    console.log(`${log.length ? '✗' : '✓'} ${check.name} (${view})${log.length ? `\n${log.join('\n')}` : ''}`);
  }
}));
await browser.close();
console.log(`\n확인 ${good + bad}가지 가운데 ${bad}가지 실패`);
process.exit(bad ? 1 : 0);

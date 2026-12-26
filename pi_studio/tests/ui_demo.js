// 데모 점검: 게시할 폴더를 그대로 띄우고, claude.ai가 페이지에 주는 기능(Claude에게 묻기, 파일 저장)을 흉내 내어 눌러 봅니다.
//   LANG=C.UTF-8 NODE_PATH=$(npm root -g) node tests/ui_demo.js     (SHOT_DIR을 주면 화면을 저장합니다)
// 그래프DB 엔진이 있으면(PI_WASM이나 node_modules) 직접 질의까지, 없거나 --light를 붙이면 엔진을 뺀 판을 확인합니다.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from '../demo/build.js';
import { demoGraph } from '../demo/seed/index.js';
import { findByName } from '../core/views.js';
import { fakeAi } from './fake_ai.js';
import { open, must, same, unzip, PC, PHONE } from './ui_kit.js';

// 예시 안의 주소. 번호는 예시를 고치면 달라지므로 이름으로 찾습니다.
const SEEN = demoGraph(), unit = (name) => findByName(SEEN, 'Unit', name).id;
const ESG_TALK = `#/p/demo/talk/${SEEN.all('Interview').find((x) => x.person === 'ESG 데이터 담당').id}`;

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-demo-'));
let heavy = !process.argv.includes('--light');
try { build({ out, light: !heavy }); } catch { heavy = false; build({ out, light: true }); }
console.log(`  그래프DB 엔진을 ${heavy ? '넣은' : '뺀'} 판을 확인합니다.`);

const TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain' };
const server = http.createServer((req, res) => {
  const at = path.join(out, path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/\/$/, '/index.html'));
  if (!at.startsWith(out) || !fs.existsSync(at)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPE[path.extname(at)] || 'application/octet-stream' });
  fs.createReadStream(at).pipe(res);
});
await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
const base = `http://localhost:${server.address().port}/`;
const { person, step, finish } = await open();

// 페이지 안에서 도는 가짜 claude. 글은 실제처럼 '지금까지의 전부'가 거듭 옵니다.
const fake = ({ mode, was }) => {
  window.__saved = []; window.__asked = 0; window.__mode = mode;
  const sample = async (input, { onText, signal } = {}) => {
    window.__asked++;
    if (window.__mode === 'deny') throw { code: 'not_granted', message: 'no' };
    if (window.__mode === 'limit') throw { code: 'rate_limited', reason: 'usage_limit', message: 'no' };
    const text = await window.__reply(input);
    for (let i = 0; i < text.length; i += 120) {
      if (signal?.aborted) throw { code: 'cancelled', message: 'stop' };
      onText?.({ text: text.slice(0, i + 120), delta: text.slice(i, i + 120) });
      await new Promise((r) => { setTimeout(r, 6); });
    }
    return { text, truncated: false };
  };
  const has = { sample: mode === 'none' ? null : sample, downloads: mode === 'none' ? null : { save: async ({ filename, data }) => { const buf = new Uint8Array(await data.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 8192) s += String.fromCharCode(...buf.subarray(i, i + 8192)); window.__saved.push({ filename, data: btoa(s) }); } } };
  window.claude = { use: async (name) => has[name] ?? null, hot: { ready: (f) => f(was || {}), snapshot: (f) => { window.__snapshot = f; } } };
};
const visitor = async (name, options, { mode = 'ok', was = null } = {}) => {
  const me = await person(name, options), ai = fakeAi({ pause: 0 });
  await me.page.exposeFunction('__reply', async (input) => { let text = ''; await ai.run({ system: input, prompt: input, onText: (t) => { text += t; } }); return text; });
  await me.page.addInitScript(fake, { mode, was });
  return me;
};
const saved = async (p, n) => { await p.waitForFunction((k) => window.__saved.length >= k, n, { timeout: 20000 }); return p.evaluate((k) => window.__saved[k - 1], n).then((f) => ({ name: f.filename, bytes: Buffer.from(f.data, 'base64') })); };
const as = (me, text) => me.page.locator('.who .menu-open', { hasText: text }).waitFor(); // 누구의 화면인지
const who = async (me, text) => { await me.page.locator('.who .menu-open').click(); await me.page.locator('.who-one', { hasText: text }).click(); };
let ok = false;

try {
  const v = await visitor('손님', PC), p = v.page;

  await step('열자마자 예시 업무 3건이 보인다', async () => {
    await p.goto(base);
    await v.sees('A사 업무 재설계 (예시)');
    same(await p.locator('.work').count(), 3, '업무 3건');
    await v.sees('내 업무로 AI 인터뷰 해 보기');
    must(await p.locator('#wait').isHidden(), '안내 문구를 걷는다');
    await v.fits('개요');
    await v.shot('d1-home');
  });

  await step('둘러보기 1: 흐름도로 간다', async () => {
    await v.click('As-Is 흐름도 보기');
    await p.locator('svg.map, .map svg').first().waitFor();
    await v.sees('연간 사업계획 수립');
    await v.shot('d2-map');
  });

  await step('둘러보기 2: 현업의 화면으로 바뀌고, 확인과 수정 요청이 그 이름으로 남는다', async () => {
    await p.goBack();
    await v.click('현업이 되어 확인하기');
    await as(v, '현업');
    await v.click(/남은 \d+건 모두 맞습니다/);
    await v.toast('확인');
    await v.go('#/p/demo/review?tab=history', '.log, .history, main');
    await v.sees('리스크 센싱 담당(리스크관리팀)');
    must(!(await p.getByRole('navigation').getByRole('link', { name: '산출물' }).count()), '현업에게는 산출물이 없다');
    await v.shot('d3-sme');
  });

  await step('ESG 담당이 되어 보완 질문에 답하고, 컨설턴트가 반영한다', async () => {
    await who(v, 'ESG 데이터 담당');
    await v.go(ESG_TALK, '.next textarea');
    const before = await p.locator('.heard').count();
    await p.locator('.next textarea').fill('협력사 설문은 매년 2월에 메일로 보내고 3월 말까지 받습니다.');
    await v.click('답하기');
    await p.waitForFunction((n) => document.querySelectorAll('.heard').length > n, before);
    must(/ESG 데이터 담당\(지속가능경영팀\)/.test(await p.locator('.heard').last().innerText()), '답한 사람의 이름이 남는다');
    await who(v, '이컨설턴트');
  });

  await step('내 업무로 AI 인터뷰: 보는 분의 Claude가 다음 질문을 고른다', async () => {
    await v.go('#/p/demo/home', '.tour');
    await v.click('내 업무로 AI 인터뷰 해 보기');
    await v.click('업무와 인터뷰 추가');
    for (const [i, t] of ['경영지원', '구매 관리', '구매 요청 처리'].entries()) await p.locator('dialog input').nth(i).fill(t);
    await v.fill({ '답할 분': '박담당', 부서: '총무팀' });
    await v.click('인터뷰 시작');
    await v.sees('구매 요청 처리’는 왜 하는 일이고');
    await p.locator('.next textarea').fill('요청 부서가 물건을 신청하면 사서 검수까지 하는 일입니다.');
    await v.click('답하기');
    await v.sees('요청서가 들어온 뒤 물건을 받을 때까지');
    await p.locator('.next textarea').fill('총무팀이 접수하고 구매팀이 업체를 골라 발주합니다. 예산을 넘으면 돌려보냅니다.');
    await v.click('답하기');
    await v.sees('업체를 고를 때 어떤 자료를');
    await p.locator('.next textarea').fill('업체 견적서를 메일로 받아 비교표를 만듭니다.');
    await v.click('답하기');
    await v.sees('필요한 내용을 모두 여쭸습니다');
    await v.shot('d4-talk');
  });

  await step('AI로 L7까지 나누고 흐름도를 본다', async () => {
    await v.click('AI로 L7까지 나누기');
    await v.toast('흐름도 보기');
    await v.click('흐름도 보기');
    await v.sees('업체 선정');
    await v.shot('d5-mine');
  });

  await step('답한 분도 화면을 바꿔 확인할 수 있다', async () => {
    await who(v, '박담당');
    await as(v, '현업');
    await v.go('#/p/mine/review', 'main');
    await v.click(/남은 \d+건 모두 맞습니다/);
    await v.toast('확인');
    await who(v, '이컨설턴트');
  });

  await step('새로 고쳐도 남아 있다', async () => {
    await p.reload();
    await p.locator('.review-page').waitFor();
    await v.go('#/', '.projects');
    same(await p.locator('.project').count(), 2, '프로젝트 두 개');
    await v.shot('d6-projects');
  });

  await step('산출물: 엑셀, PPT, 그림, Cypher를 저장 창으로 받는다', async () => {
    await v.go('#/p/demo/files', '.files');
    await v.click('엑셀 받기');
    const book = await saved(p, 1);
    must(/정의서.*\.xlsx$/.test(book.name) && unzip(book.bytes).has('xl/workbook.xml'), '엑셀');
    await v.toast('파일을 저장했습니다');
    await v.click('PPT 받기');
    const deck = await saved(p, 2);
    must(/\.pptx$/.test(deck.name) && unzip(deck.bytes).has('ppt/presentation.xml'), 'PPT');
    await v.click('PNG 받기');
    must((await saved(p, 3)).bytes.subarray(1, 4).toString() === 'PNG', 'PNG');
    await v.click('Cypher 받기');
    must(/\.cypher\.txt$/.test((await saved(p, 4)).name), 'Cypher는 받을 수 있는 글 파일로');
    await v.click('JSON 받기');
    must(JSON.parse((await saved(p, 5)).bytes.toString()).format === 'pi-studio', '프로젝트 파일');
  });

  await step(heavy ? '직접 질의: 그래프DB 엔진을 켜고 Cypher를 실행한다' : '엔진이 없으면 직접 질의가 보이지 않는다', async () => {
    await v.go('#/p/demo/graph?kind=cypher', 'main');
    if (!heavy) {
      must(!(await p.locator('.console').count()) && !(await p.getByRole('link', { name: '직접 질의' }).count()), '감춘다');
      await p.locator('.same summary').click();
      await v.sees('MATCH ');
      await v.sees('그래프DB 엔진을 넣지 않았습니다');
      must(!(await p.getByRole('button', { name: '질의 창에서 실행하기' }).count()), '실행 단추도 감춘다');
      await v.shot('d7-same');
      return;
    }
    await p.locator('.console textarea').fill('MATCH (u:Unit) WHERE u.level = 6 RETURN count(u) AS 태스크');
    await v.click('실행', { exact: true });
    await p.locator('.console .table td').first().waitFor({ timeout: 60000 });
    same(Number(await p.locator('.console .table td').first().innerText()), SEEN.all('Unit').filter((u) => u.level === 6).length, '태스크 수');
    await v.shot('d7-cypher');
    // 화면에서 바꾼 것이 그래프DB에도 따라온다
    const last = async () => { await p.locator('.console textarea').fill('MATCH (c:Change) RETURN max(c.seq) AS 마지막'); await v.click('실행', { exact: true }); await p.locator('.console th', { hasText: '마지막' }).waitFor(); return Number(await p.locator('.console .table td').first().innerText()); };
    const before = await last();
    await v.go('#/p/demo/home', '.works');
    await v.click('프로젝트 정보');
    await v.fill({ 고객사: 'A사' });
    await v.click('저장');
    await v.gone('dialog');
    await v.go('#/p/demo/graph?kind=cypher', '.console');
    await p.locator('.console textarea').fill('MATCH (m:Meta) RETURN m.client AS 고객사');
    await v.click('실행', { exact: true });
    await p.locator('.console th', { hasText: '고객사' }).waitFor();
    same(await p.locator('.console .table td').first().innerText(), 'A사', '바꾼 고객사');
    same(await last(), before + 1, '이력도 함께');
    await p.locator('.console textarea').fill('MATCH (u:Unit) WHERE u.nope = 1 RETURN u');
    await v.click('실행', { exact: true });
    await v.sees('nope');
    await p.locator('.console textarea').fill('MATCH (u:Unit) DELETE u');
    await v.click('실행', { exact: true });
    await v.sees('읽기만 할 수 있습니다');
  });

  await step('프로젝트 보관과 지우기, 처음 상태로 되돌리기', async () => {
    await v.go('#/', '.projects');
    await p.locator('.project', { hasText: '내 업무 연습' }).locator('.menu-open').click();
    await v.click('지우기');
    await v.fill({ '프로젝트 이름': '틀린 이름' });
    await v.click('지우기', { exact: true });
    await v.sees('이름이 맞지 않아');
    await v.fill({ '프로젝트 이름': '내 업무 연습' });
    await v.click('지우기', { exact: true });
    await v.gone('dialog');
    await p.waitForFunction(() => document.querySelectorAll('.project').length === 1);
    await p.locator('.who .menu-open').click();
    await v.click('처음 상태로 되돌리기');
    await v.click('되돌리기', { exact: true });
    await v.toast('처음 상태로 되돌렸습니다');
    await v.go(ESG_TALK, '.next textarea');
    must(!/2월에 메일로/.test(await p.locator('.qa').innerText()), '남긴 답이 사라진다');
  });

  await step('Claude를 쓸 수 없으면 까닭을 알리고 준비된 질문으로 이어 간다', async () => {
    await p.evaluate(() => { window.__mode = 'limit'; });
    await v.go('#/p/demo/home', '.works');
    await v.click('내 업무로 AI 인터뷰 해 보기').catch(() => v.go('#/', '.projects'));
    await v.click('업무와 인터뷰 추가');
    for (const [i, t] of ['경영지원', '구매 관리', '구매 요청 처리'].entries()) await p.locator('dialog input').nth(i).fill(t);
    await v.click('인터뷰 시작');
    await v.sees('왜 하는 일이고');
    await p.locator('.next textarea').fill('요청 부서가 물건을 신청하면 사서 검수까지 하는 일입니다.');
    await v.click('답하기');
    await v.toast('Claude 사용 한도를 다 썼습니다');
    await p.locator('.next textarea').waitFor();
    await p.evaluate(() => { window.__mode = 'deny'; });
    await p.locator('.next textarea').fill('신청이 올 때마다 합니다. 한 달에 40건쯤입니다.');
    await v.click('답하기');
    await v.toast('허락하지 않으셨습니다');
    await v.sees('AI가 연결되어 있지 않습니다');
  });

  await step('새 버전으로 바뀌어도 보던 곳과 적던 답이 이어진다', async () => {
    await p.locator('.next textarea').fill('적다 만 답');
    const was = await p.evaluate(() => JSON.parse(JSON.stringify(window.__snapshot())));
    must(/talk/.test(was.hash) && Object.values(was.says).includes('적다 만 답'), JSON.stringify(was));
    const w = await visitor('이어서', PC, { was: { ...was, hash: ESG_TALK, user: { id: 'x', login: '', name: 'ESG 데이터 담당', dept: '지속가능경영팀', role: 'sme' } } });
    await w.page.goto(base);
    await w.page.locator('.next textarea').waitFor();
    await as(w, '현업');
  });

  await step('이름으로 바로 여는 주소, 로그인하지 않은 손님', async () => {
    const g = await visitor('밖의 손님', PC, { mode: 'none' });
    await g.page.goto(`${base}#esg`);
    await g.sees('ESG 데이터 수집·검증·공시');
    must(g.page.url().endsWith(`#/p/demo/map/${unit('ESG 데이터 수집·검증·공시')}`), g.page.url());
    await g.page.evaluate(() => { location.hash = '#risk'; });
    await g.sees('리스크 센싱·조기경보');
    must(g.page.url().endsWith(`#/p/demo/map/${unit('리스크 센싱·조기경보')}`), g.page.url());
    await g.go('#/p/demo/files', '.files');
    await g.click('SVG 받기');
    await g.toast('파일을 받을 수 없습니다');
    await g.go('#/', '.projects');
    await g.sees('이 화면에서는 Claude를 부를 수 없습니다');
    await g.shot('d8-guest');
  });

  await step('휴대폰: 개요, 흐름도, 인터뷰, 사람 바꾸기', async () => {
    const m = await visitor('휴대폰', PHONE);
    await m.page.goto(base);
    await m.sees('내 업무로 AI 인터뷰 해 보기');
    await m.fits('휴대폰 개요'); await m.shot('d9-phone-home');
    await m.page.locator('.who .menu-open').click();
    await m.shot('d10-phone-who');
    await m.page.locator('.who-one', { hasText: 'ESG 데이터 담당' }).click();
    await m.go(ESG_TALK, '.next textarea'); await m.fits('휴대폰 인터뷰'); await m.shot('d11-phone-talk');
    await m.go(`#/p/demo/map/${unit('연간 사업계획 수립')}`, 'main'); await m.fits('휴대폰 흐름도'); await m.shot('d12-phone-map');
  });
  ok = true;
} catch (e) { console.error(e.message); } finally {
  const clean = await finish();
  server.close();
  fs.rmSync(out, { recursive: true, force: true });
  process.exit(ok && clean ? 0 : 1);
}

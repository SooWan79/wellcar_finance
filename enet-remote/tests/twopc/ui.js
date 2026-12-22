// 모의 PC 안에서 프로그램 화면 조작·캡처: node ui.js <A|B> '<JSON 단계 목록>'
// 단계: ["wait", 선택자, 정규식, ms] ["click", 선택자] ["fill", 선택자, 값] ["text", 선택자] ["shot", 파일, (전체:true)]
//       ["shotel", 선택자, 파일] ["sleep", ms] ["eval", "js"] ["viewport", w, h]
const { chromium } = require('playwright');
const role = process.argv[2];
const steps = JSON.parse(process.argv[3] || '[]');
const url = `http://127.0.0.1:${role === 'A' ? 18601 : 18602}/`;
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 860 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(url);
  await p.waitForSelector('#stLink');
  await p.waitForTimeout(1500);
  for (const s of steps) {
    const [op, a, b, c] = s;
    if (op === 'wait') {
      try {
        await p.waitForFunction(([sel, src]) => { const e = document.querySelector(sel); return e && new RegExp(src).test(e.textContent); }, [a, b], { timeout: c || 20000 });
      } catch (e) {
        const t = await p.$eval(a, (e) => e.textContent).catch(() => '(없음)');
        console.log(`실패: ${a} 가 /${b}/ 가 되지 않음 (지금: ${t.trim().slice(0, 200)})`); await browser.close(); process.exit(1);
      }
    } else if (op === 'click') await p.click(a);
    else if (op === 'fill') await p.fill(a, b);
    else if (op === 'text') console.log(`${a}: ${(await p.textContent(a)).trim()}`);
    else if (op === 'shot') { await p.screenshot({ path: a, fullPage: !!b }); console.log('캡처', a); }
    else if (op === 'shotel') { await p.locator(a).first().screenshot({ path: b }); console.log('캡처', b); }
    else if (op === 'sleep') await p.waitForTimeout(a);
    else if (op === 'eval') console.log(await p.evaluate(a));
    else if (op === 'viewport') await p.setViewportSize({ width: a, height: b });
    else if (op === 'boxes') {
      // ["boxes", {이름: 선택자}, 파일] 페이지 기준 위치(CSS px)를 JSON으로
      const out = {};
      for (const [k, sel] of Object.entries(a)) {
        out[k] = await p.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; }).catch(() => null);
      }
      require('fs').writeFileSync(b, JSON.stringify(out));
      console.log('위치', b);
    }
    else if (op === 'clip') {
      // ["clip", 위 선택자, 파일, 아래 선택자(그 위까지, 생략하면 위 요소 끝까지), 위쪽 시작을 페이지 맨 위로(true)]
      const box = async (sel) => { const h = p.locator(sel).first(); await h.scrollIntoViewIfNeeded(); return await h.boundingBox(); };
      await p.evaluate(() => window.scrollTo(0, 0));
      const top = await p.locator(a).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; });
      let bottom = top.y + top.h;
      if (c) bottom = await p.locator(c).first().evaluate((e) => e.getBoundingClientRect().top + scrollY) - 6;
      const y0 = s[4] ? 0 : top.y - 10;
      const x0 = s[4] ? 0 : top.x - 10;
      const w = s[4] ? (await p.evaluate(() => document.documentElement.clientWidth)) : top.w + 20;
      await p.screenshot({ path: b, clip: { x: Math.max(0, x0), y: Math.max(0, y0), width: w, height: bottom - y0 + 10 }, fullPage: true });
      console.log('캡처', b);
    }
  }
  if (errs.length) console.log('JS 오류:', errs.join(' | '));
  await browser.close();
})().catch((e) => { console.log('오류', e.message); process.exit(1); });

// 매뉴얼 PDF 만들기: node tools/manual/make_pdf.js <출력.pdf>
// docs/guide.html 을 인쇄용 화면(@page·@media print)으로 두 번 찍습니다. 첫 번째 PDF에서 장마다 쪽 번호를 읽어
// 목차(.toc-print .pg)에 채운 뒤 다시 찍습니다. 필요: Playwright(전역 node 모듈), Python pypdf, 한글 글꼴.
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const out = path.resolve(process.argv[2] || 'ENETRemote-Manual.pdf');
const src = 'file://' + path.resolve(__dirname, '../../docs/guide.html');
const opts = { format: 'A4', printBackground: true, preferCSSPageSize: true, outline: true, tagged: true };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(src);
  await page.emulateMedia({ media: 'print', colorScheme: 'light' });
  await page.pdf({ path: out, ...opts });
  const info = JSON.parse(execFileSync('python3', [path.join(__dirname, 'pdf_pages.py'), out]).toString());
  const ids = await page.$$eval('.toc-print .pg', (els) => els.map((e) => e.dataset.for));
  const missing = ids.filter((id) => !info.dest[id]);
  if (missing.length) throw new Error('쪽 번호를 찾지 못한 장: ' + missing.join(', '));
  await page.evaluate((dest) => document.querySelectorAll('.toc-print .pg').forEach((e) => { e.textContent = dest[e.dataset.for]; }), info.dest);
  await page.pdf({ path: out, ...opts });
  const again = JSON.parse(execFileSync('python3', [path.join(__dirname, 'pdf_pages.py'), out]).toString());
  const moved = ids.filter((id) => again.dest[id] !== info.dest[id]);
  if (moved.length) throw new Error('두 번째 PDF에서 쪽이 바뀐 장: ' + moved.join(', '));
  console.log(`${out} — ${again.pages}쪽, 목차 ${ids.map((id) => id + ' ' + again.dest[id]).join(' · ')}`);
  await browser.close();
})().catch((e) => { console.error('오류:', e.message); process.exit(1); });

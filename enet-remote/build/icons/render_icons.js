// 화면용 SVG 아이콘(internal/ui/web/icon-a.svg, icon-b.svg)을 여러 크기의 PNG로 그립니다.
// 실행: NODE_PATH=$(npm root -g) node build/icons/render_icons.js
// 결과 PNG는 tools/mkico가 .ico로 묶습니다(build.sh가 자동으로 실행).
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

(async () => {
  const browser = await chromium.launch();
  for (const role of ['a', 'b']) {
    const svg = fs.readFileSync(path.join(ROOT, 'internal/ui/web', `icon-${role}.svg`), 'utf8');
    for (const size of SIZES) {
      const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
      const sized = svg.replace('<svg ', `<svg width="${size}" height="${size}" `);
      await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${sized}</body></html>`);
      const out = path.join(__dirname, `${role}-${size}.png`);
      await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
      await page.close();
    }
    console.log(`${role}: ${SIZES.join(', ')}px`);
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });

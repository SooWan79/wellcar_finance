// 설치 프로그램 첫 화면·끝 화면 왼쪽 그림(164x314)을 그립니다.
// 실행: NODE_PATH=$(npm root -g) node build/installer/render_art.js
//       그다음 PNG를 24비트 BMP로 바꿉니다(NSIS는 BMP만 읽음):
//       python3 -c "from PIL import Image; [Image.open(f'build/installer/welcome-{r}.png').convert('RGB').save(f'build/installer/welcome-{r}.bmp') for r in 'ab']"
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');
const ROLES = {
  a: { from: '#2a78d6', to: '#174f94', line1: '차량측', line2: 'A', sub: '차량 옆 PC' },
  b: { from: '#138a5b', to: '#0b5a3b', line1: 'E-SYS측', line2: 'B', sub: 'E-SYS가 있는 PC' },
};

(async () => {
  const browser = await chromium.launch();
  for (const [r, c] of Object.entries(ROLES)) {
    const icon = fs.readFileSync(path.join(ROOT, 'internal/ui/web', `icon-${r}.svg`), 'utf8')
      .replace('<svg ', '<svg width="84" height="84" ');
    const html = `<!doctype html><html><head><style>
      html,body{margin:0;width:164px;height:314px;overflow:hidden}
      body{background:linear-gradient(170deg, ${c.from} 0%, ${c.to} 100%);color:#fff;
        font-family:"Noto Sans CJK KR","Malgun Gothic","WenQuanYi Zen Hei",sans-serif;position:relative}
      .ic{position:absolute;left:40px;top:58px;border-radius:20px;box-shadow:0 0 0 3px rgba(255,255,255,.85)}
      .ic svg{display:block}
      .t{position:absolute;left:0;right:0;top:168px;text-align:center;font-size:17px;font-weight:700;letter-spacing:-.3px}
      .r{position:absolute;left:0;right:0;top:196px;text-align:center;font-size:14px;opacity:.92}
      .r b{display:inline-block;margin-left:4px;padding:0 7px;border-radius:9px;background:rgba(255,255,255,.22);font-weight:700}
      .s{position:absolute;left:0;right:0;top:222px;text-align:center;font-size:12px;opacity:.78}
      .f{position:absolute;left:14px;right:14px;bottom:14px;font-size:10.5px;line-height:1.45;opacity:.7;text-align:center}
    </style></head><body>
      <div class="ic">${icon}</div>
      <div class="t">ENET 원격 브리지</div>
      <div class="r">${c.line1}<b>${c.line2}</b></div>
      <div class="s">${c.sub}</div>
      <div class="f">E-SYS 원격 코딩용<br>ENET 연결 중계</div>
    </body></html>`;
    const page = await browser.newPage({ viewport: { width: 164, height: 314 }, deviceScaleFactor: 1 });
    await page.setContent(html);
    await page.screenshot({ path: path.join(__dirname, `welcome-${r}.png`) });
    await page.close();
  }
  await browser.close();
  console.log('welcome-a.png, welcome-b.png');
})().catch((e) => { console.error(e); process.exit(1); });

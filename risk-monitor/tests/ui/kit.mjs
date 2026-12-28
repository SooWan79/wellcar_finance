// 화면 점검 도구. Playwright가 깔려 있어야 한다(전역으로 깔았으면 NODE_PATH=$(npm root -g)를 붙인다).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');

/** 보는 폭과 밝기. 모든 점검을 이 셋에서 돌린다 */
export const VIEWS = {
  wide: { viewport: { width: 1440, height: 900 }, colorScheme: 'light' },
  phone: { viewport: { width: 390, height: 844 }, colorScheme: 'light', isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  dark: { viewport: { width: 1180, height: 820 }, colorScheme: 'dark' },
};
export const launch = () => chromium.launch();

export class Ui {
  constructor(page, { base, view, shots }) {
    this.page = page; this.base = base; /** 서버가 있는지. 데모 파일(.html)이면 없다 */ this.live = /^https?:/.test(base) && !/\.html$/.test(base); this.view = view; this.phone = view === 'phone'; this.shots = shots; this.errors = [];
    page.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) this.errors.push(`콘솔 오류: ${m.text().slice(0, 300)}`); });
    page.on('pageerror', (e) => this.errors.push(`스크립트 오류: ${e.message}`.slice(0, 300)));
    page.on('response', (r) => { if (r.status() >= 500) this.errors.push(`서버 오류 ${r.status()}: ${r.url()}`); });
  }

  /** 고른 사용자로 들어간다. 데모 파일에는 서버가 없어 페이지 안의 API를 부르고, 자료가 저장될 때까지 기다렸다가 새로 고친다 */
  async start(user = 'risk') {
    if (!this.live) {
      await this.page.addInitScript((u) => {
        if (!sessionStorage.getItem('rm-demo-user')) sessionStorage.setItem('rm-demo-user', u);
        const real = window.fetch.bind(window);
        window.fetch = (path, init) => (typeof path === 'string' && path.startsWith('/api/') ? window.riskMonitorApi(path, init) : real(path, init));
      }, user);
      const reload = this.page.reload.bind(this.page);
      this.page.reload = async (o) => { await this.page.waitForTimeout(3600); return reload(o); };
    }
    await this.page.goto(this.base);
    if (this.live) {
      const ok = await this.page.evaluate(async (u) => (await fetch('/api/demo/user', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'risk-monitor' }, body: JSON.stringify({ userId: u }) }).catch(() => ({ ok: false }))).ok, user);
      if (ok) await this.page.reload();
    }
    await this.page.waitForSelector('.topbar', { timeout: 60_000 });
    await this.settle();
  }
  /** 자료를 다 읽고 그릴 때까지 기다린다 */
  async settle() {
    await this.page.waitForTimeout(60);
    await this.page.waitForFunction(() => !document.querySelector('.skel, .load-again'), undefined, { timeout: 20_000 });
    await this.page.waitForTimeout(60);
  }
  /** '#alerts?status=open' 같은 주소로 간다. 방금 닫은 창이 쓰던 기록의 빈 칸을 거둔 뒤에 옮긴다. 사람이 누른 링크는 화면이 스스로 기다리지만 주소를 바로 바꾸면 엇갈린다 */
  async goto(hash) {
    await this.page.waitForFunction(() => document.querySelector('dialog[open]') || !history.state?.rmSpare, undefined, { timeout: 3000 }).catch(() => {});
    await this.page.evaluate((h) => { location.hash = h; }, hash);
    await this.settle();
  }
  get hash() { return this.page.evaluate(() => location.hash); }
  /** 화면의 '역할 바꾸기'로 사람을 바꾼다. 이름의 일부면 된다 */
  async as(name) {
    await this.page.click('.avatar');
    await this.page.click('.usermenu >> text=역할 바꿔 보기');
    await this.page.click(`dialog[open] .roles button:has-text("${name}")`);
    await this.page.waitForFunction(() => !document.querySelector('dialog[open]'), undefined, { timeout: 10_000 });
    await this.settle();
  }
  /** 상단에서 법인을 고른다 */
  async scope(name) {
    await this.page.evaluate((n) => { localStorage.setItem('rm:scope', n); }, name);
    await this.page.reload();
    await this.page.waitForSelector('.topbar', { timeout: 60_000 });
    await this.settle();
  }
  $(sel) { return this.page.locator(sel); }
  async text(sel) { return (await this.page.locator(sel).first().innerText()).trim(); }
  async count(sel) { return this.page.locator(sel).count(); }
  async click(sel) { await this.page.locator(sel).first().click(); await this.settle(); }
  async fill(sel, v) { await this.page.locator(sel).first().fill(v); }
  ok(cond, why) { if (!cond) throw new Error(why); }
  /** 채우지 않은 채 저장을 누른다. 첫 오류 칸(at)으로 데려가 보이고, 고칠 곳이 몇 곳(n)인지 적어야 한다 */
  async blocked(save, at, n) {
    await this.page.locator(save).last().click();
    await this.page.waitForFunction(() => document.activeElement?.matches('[aria-invalid=true], .field-bad *'), undefined, { timeout: 5000 }).catch(() => {});
    const r = await this.page.evaluate(() => {
      const e = document.activeElement;
      const { top, bottom } = e.getBoundingClientRect();
      const box = e.closest('.dlg-body')?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
      return { name: e.labels?.[0]?.innerText ?? e.getAttribute('aria-label') ?? e.innerText.slice(0, 40), bad: e.matches('[aria-invalid=true], .field-bad *'), seen: top >= box.top && bottom <= Math.min(box.bottom, innerHeight), say: document.querySelector('.tofix')?.innerText ?? '' };
    });
    this.ok(r.bad && r.name.includes(at), `첫 오류 칸(${at})이 아니라 '${r.name}'에 초점이 있습니다`);
    this.ok(r.seen, `초점이 간 ${at} 칸이 화면 밖에 있습니다`);
    this.ok(r.say.startsWith(`${n}곳을 고쳐야`), `고칠 곳이 ${n}곳이라고 적지 않습니다: ${r.say}`);
  }
  async shot(name) {
    if (!this.shots) return;
    mkdirSync(this.shots, { recursive: true });
    await this.page.screenshot({ path: join(this.shots, `${name}-${this.view}.png`), fullPage: true });
  }
  /** 가로로 넘치는지, 이름 없는 버튼이나 영어로 남은 말이 있는지 */
  async sane() {
    const bad = await this.page.evaluate(() => {
      const out = [];
      const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      if (over > 1) out.push(`가로로 ${over}px 넘칩니다`);
      // 접어 둔 내용은 자리를 차지해도 보이지 않는다
      const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && e.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true }); };
      for (const b of document.querySelectorAll('button, a[href], input, select, textarea')) {
        if (!seen(b)) continue;
        const name = b.getAttribute('aria-label') || b.getAttribute('title') || b.innerText?.trim() || b.labels?.[0]?.innerText?.trim() || b.getAttribute('placeholder') || b.getAttribute('aria-labelledby');
        if (!name) out.push(`이름 없는 ${b.tagName.toLowerCase()}: ${b.outerHTML.slice(0, 120)}`);
      }
      const text = document.querySelector('main')?.innerText ?? '';
      for (const w of [/\bundefined\b/, /\bNaN\b/, /\[object Object\]/, /\bnull\b/, /Infinity/]) if (w.test(text)) out.push(`화면에 ${w.source}가 보입니다: ${text.match(new RegExp(`.{0,40}${w.source}.{0,20}`))?.[0]}`);
      return out;
    });
    if (bad.length) throw new Error(bad.join('\n'));
  }
  /** 지금까지 쌓인 오류를 꺼내고 비운다 */
  take() { const e = this.errors; this.errors = []; return e; }
}

// 브라우저 점검에 쓰는 도구. Playwright는 전역에 설치된 것을 씁니다(NODE_PATH=$(npm root -g)).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import path from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');

export const PC = { viewport: { width: 1440, height: 900 } };
export const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

export async function open({ shots = process.env.SHOT_DIR } = {}) {
  const browser = await chromium.launch(), errors = [], done = [], people = [];
  if (shots) fs.mkdirSync(shots, { recursive: true });
  // 사람 한 명(브라우저 하나)
  const person = async (name, options = PC) => {
    const ctx = await browser.newContext({ locale: 'ko-KR', acceptDownloads: true, permissions: [], ...options }), page = await ctx.newPage();
    page.setDefaultTimeout(5000);
    // 막아야 할 것을 막았을 때(4xx) 브라우저가 스스로 남기는 줄은 오류로 치지 않습니다. 5xx와 코드 오류만 셉니다.
    page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/Failed to load resource: .* status of 4\d\d/.test(m.text())) errors.push(`[${name}] ${m.text()} @ ${page.url()}`); });
    page.on('pageerror', (e) => errors.push(`[${name}] ${e.stack || e} @ ${page.url()}`));
    // 대화상자가 열려 있으면 그 안에서 찾습니다.
    const where = async () => ((await page.locator('dialog[open]').count()) ? page.locator('dialog[open]') : page);
    const me = {
      name, ctx, page,
      click: async (text, o) => (await where()).getByRole('button', { name: text, ...o }).first().click(),
      follow: (text, o) => page.getByRole('link', { name: text, ...o }).first().click(),
      menu: (text) => page.getByRole('navigation').getByRole('link', { name: text }).first().click(),
      fill: async (values) => { const at = await where(); for (const [label, v] of Object.entries(values)) { const box = at.getByLabel(label, { exact: true }).first(); if (await box.evaluate((el) => el.tagName === 'SELECT')) await box.selectOption(v); else await box.fill(v); } },
      sees: (text, o = {}) => page.getByText(text, { exact: false }).first().waitFor({ state: 'visible', ...o }),
      gone: (sel) => page.locator(sel).first().waitFor({ state: 'detached' }),
      toast: async (text) => page.locator('.toast', { hasText: text }).first().waitFor({ state: 'visible' }),
      go: async (hash, sel) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(120); if (sel) await page.locator(sel).first().waitFor({ state: 'visible' }); },
      save: async (work) => { const [d] = await Promise.all([page.waitForEvent('download'), work()]), at = await d.path(); return { name: d.suggestedFilename(), text: () => fs.readFileSync(at, 'utf8'), bytes: () => fs.readFileSync(at), path: at }; },
      // 가로로 넘치거나 글자가 잘린 화면을 찾습니다.
      fits: async (what) => { const w = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (w > 0) errors.push(`[${name}] ${what}: 가로로 ${w}px 넘침`); },
      shot: async (file, o = {}) => { if (shots) await page.screenshot({ path: path.join(shots, `${file}.png`), ...o }); },
    };
    people.push(me);
    return me;
  };
  let broke = '';
  const step = async (title, work) => {
    const at = Date.now();
    try { await work(); done.push(title); console.log(`  ✓ ${title} (${Date.now() - at}ms)`); } catch (e) { console.log(`  ✗ ${title}\n    ${String(e.message || e).split('\n').slice(0, 12).join('\n    ')}`); for (const x of people) await x.shot(`멈춤-${x.name}`).catch(() => {}); broke = title; throw new Error(`‘${title}’에서 멈춤`); }
  };
  const finish = async () => { await browser.close(); if (errors.length) console.log(`\n화면 오류 ${errors.length}건\n${[...new Set(errors)].map((e) => `  ${e}`).join('\n')}`); const good = !broke && !errors.length; console.log(good ? `\n모두 통과: ${done.length}단계, 화면 오류 0건` : `\n실패: ${broke ? `‘${broke}’에서 멈춤, ` : ''}통과 ${done.length}단계, 화면 오류 ${errors.length}건`); return good; };
  return { person, step, finish, errors };
}

// 엑셀·PPT 파일(ZIP)을 목차부터 읽습니다: 이름 → 내용
export function unzip(buf) {
  const out = new Map();
  for (let i = 0, at = buf.readUInt32LE(buf.length - 6); i < buf.readUInt16LE(buf.length - 12); i++) {
    const n = buf.readUInt16LE(at + 28), from = buf.readUInt32LE(at + 42), body = from + 30 + buf.readUInt16LE(from + 26) + buf.readUInt16LE(from + 28), raw = buf.subarray(body, body + buf.readUInt32LE(at + 20));
    out.set(buf.toString('utf8', at + 46, at + 46 + n), buf.readUInt16LE(at + 10) ? inflateRawSync(raw) : raw);
    at += 46 + n + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return out;
}
export function must(ok, what) { if (!ok) throw new Error(what); }
export function same(a, b, what) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); }

// 창과 펼침 판의 초점 점검. 실제 화면에서 열고, 자판으로 움직이고, 닫으면 눌렀던 자리로 돌아오는지 본다.
const inside = (ui, sel) => ui.page.evaluate((s) => !!document.activeElement?.closest(s), sel);
const now = (ui) => ui.page.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName} ${e.getAttribute('aria-label') ?? e.textContent?.trim().slice(0, 40) ?? ''}` : '없음'; });

export default {
  name: '창과 펼침 판', user: 'admin',
  steps: [
    ['창을 열면 초점이 안에 있고 Tab이 밖으로 나가지 않는다', async (ui) => {
      await ui.goto('#pool-KR10');
      await ui.click('main button:has-text("리스크 담기"), main a:has-text("리스크 담기")').catch(() => {});
      if (!(await ui.count('dialog[open]'))) { await ui.goto('#admin'); await ui.click('main button:has-text("사용자 추가")'); }
      ui.ok(await ui.count('dialog[open]') === 1, '창이 열리지 않았습니다');
      ui.ok(await inside(ui, 'dialog[open]'), `초점이 창 밖에 있습니다: ${await now(ui)}`);
      for (let i = 0; i < 30; i += 1) { await ui.page.keyboard.press('Tab'); ui.ok(await inside(ui, 'dialog[open], body:not(:has(*:focus))') || (await now(ui)).startsWith('BODY'), `Tab ${i + 1}번에 창 밖으로 나갔습니다: ${await now(ui)}`); }
      await ui.page.keyboard.press('Escape');
      await ui.page.waitForFunction(() => !document.querySelector('dialog[open]'), undefined, { timeout: 5000 });
    }],
    ['펼침 판은 Esc로 닫히고 눌렀던 버튼으로 돌아온다', async (ui) => {
      await ui.goto('#alerts');
      const b = ui.$('.al-drop').first();
      await b.focus();
      await ui.page.keyboard.press('Enter');
      await ui.page.waitForSelector('.pop-box', { timeout: 5000 });
      ui.ok(await b.getAttribute('aria-expanded') === 'true', '열렸다고 알리지 않습니다');
      await ui.page.keyboard.press('Tab');
      ui.ok(await inside(ui, '.pop-box'), `판 안으로 들어가지 않습니다: ${await now(ui)}`);
      await ui.page.keyboard.press('Escape');
      await ui.page.waitForFunction(() => !document.querySelector('.pop-box'), undefined, { timeout: 5000 });
      ui.ok(await b.evaluate((e) => e === document.activeElement), `버튼으로 돌아오지 않습니다: ${await now(ui)}`);
    }, 'wide,dark'],
    ['창에서 자판만으로 저장 단추까지 갈 수 있다', async (ui) => {
      await ui.goto('#admin');
      await ui.click('main button:has-text("사용자 추가")');
      for (let i = 0; i < 60; i += 1) {
        await ui.page.keyboard.press('Tab');
        if (await ui.page.evaluate(() => document.activeElement?.matches('dialog[open] .btn-primary'))) break;
        ui.ok(i < 59, '저장 단추에 닿지 않습니다');
      }
      const ring = await ui.page.evaluate(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2; });
      ui.ok(ring, '초점 테두리가 보이지 않습니다');
      await ui.page.keyboard.press('Escape');
      await ui.page.waitForFunction(() => !document.querySelector('dialog[open]'), undefined, { timeout: 5000 });
      ui.ok((await now(ui)).includes('사용자 추가'), `창을 연 버튼으로 돌아오지 않습니다: ${await now(ui)}`);
    }],
    ['창 안의 파일 고르기를 그만둬도 창은 열려 있다', async (ui) => {
      await ui.goto('#admin');
      await ui.click('main button:has-text("사용자 추가")');
      // 파일을 고르는 칸은 고르기를 그만둘 때 위로 번지는 cancel 이벤트를 낸다
      await ui.$('dialog[open] input').first().evaluate((e) => e.dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true })));
      await ui.page.waitForTimeout(200);
      ui.ok(await ui.count('dialog[open]') === 1, '창이 닫혔습니다');
      await ui.page.keyboard.press('Escape');
      await ui.page.waitForFunction(() => !document.querySelector('dialog[open]'), undefined, { timeout: 5000 });
    }],
    ['법인 고르기는 손자 법인까지 세고, 낮은 화면에서도 메뉴가 다 보인다', async (ui) => {
      await ui.goto('#board'); await ui.click('.scope-btn');
      const [top] = await ui.$('.scope-tree small').allInnerTexts();
      const n = await ui.count('.scope-tree li');
      const texts = await ui.$('.scope-tree small').allInnerTexts();
      ui.ok(/^법인 \d+곳$/.test(top) && texts.includes(`하위 ${n - 2}곳 포함`), `세는 말이나 수가 다릅니다(${n}): ${texts.join(', ')}`);
      await ui.page.keyboard.press('Escape');
      const size = ui.page.viewportSize();
      await ui.page.setViewportSize({ width: 1200, height: 760 });
      const [seen, all] = await ui.$('.side').evaluate((e) => [e.clientHeight, e.scrollHeight]);
      await ui.page.setViewportSize(size);
      ui.ok(all <= seen, `왼쪽 메뉴가 ${all - seen}px 잘립니다`);
    }, 'wide'],
    ['본문 바로가기로 메뉴를 건너뛴다', async (ui) => {
      await ui.goto('#board');
      await ui.page.reload();
      await ui.page.waitForSelector('.topbar', { timeout: 60_000 });
      await ui.settle();
      await ui.page.keyboard.press('Tab');
      ui.ok(/본문/.test(await now(ui)), `첫 Tab이 본문 바로가기가 아닙니다: ${await now(ui)}`);
      await ui.page.keyboard.press('Enter');
      ui.ok(await ui.page.evaluate(() => document.activeElement?.id === 'main' || !!document.activeElement?.closest('main')), `본문으로 가지 않습니다: ${await now(ui)}`);
      ui.ok((await ui.hash).startsWith('#board') || (await ui.hash) === '', `주소가 바뀌었습니다: ${await ui.hash}`);
    }, 'wide,dark'],
  ],
};

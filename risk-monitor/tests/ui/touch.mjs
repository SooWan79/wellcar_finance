// 손가락과 태블릿 폭 점검. 차트를 톡 누르면 값이 남는지, 세로로 든 태블릿에서 표가 잘리지 않는지 본다.
const tips = (ui) => ui.count('.tip');
const tap = async (ui, loc, x = 0.6, y = 0.5) => {
  // 붙어 있는 위아래 줄에 가리지 않게 가운데로 데려온다
  await loc.evaluate((e) => e.scrollIntoView({ block: 'center' })); await ui.page.waitForTimeout(150);
  const b = await loc.boundingBox();
  await ui.page.touchscreen.tap(b.x + b.width * x, b.y + b.height * y);
  await ui.page.waitForTimeout(150);
};
const away = async (ui) => { await ui.page.touchscreen.tap(250, 30); await ui.page.waitForTimeout(150); };
const roll = async (ui) => { await ui.page.evaluate(() => window.scrollBy(0, 60)); await ui.page.waitForTimeout(150); };
/** 톡 누르면 남고, 밖을 누르거나 넘기면 사라진다 */
const stays = async (ui, name, loc, x, y) => {
  for (const [how, close] of [['다른 곳을 눌러도', away], ['화면을 넘겨도', roll]]) {
    await tap(ui, loc, x, y);
    ui.ok(await tips(ui) === 1, `${name}: 톡 누른 값이 ${await tips(ui)}개입니다`);
    await close(ui);
    ui.ok(await tips(ui) === 0, `${name}: ${how} 값이 남아 있습니다`);
  }
  ui.ok(await ui.page.evaluate(() => { const e = document.activeElement; return !e?.matches('.chart svg') || getComputedStyle(e).outlineStyle === 'none'; }), `${name}: 누른 차트에 테두리가 남습니다`);
};

export default {
  name: '손가락과 태블릿', user: 'risk',
  steps: [
    ['차트를 톡 누르면 값이 남고 밖을 누르거나 넘기면 사라진다', async (ui) => {
      await ui.goto('#kri-P2P-15');
      await stays(ui, '선 차트', ui.$('main svg rect[fill="transparent"]').first());
      // 줄에 붙은 설명도 톡 눌러 읽는다. 바탕이 비치면 아래 줄과 겹쳐 읽을 수 없다
      await ui.goto('#cards?person=KR40|E1010');
      const row = ui.$('dialog[open] .hbars li[title] > div').first();
      await tap(ui, row, 0.2);
      const tip = ui.$('.hbars .tip');
      ui.ok(await tip.count() === 1 && /동료 평균/.test(await tip.innerText()), '줄의 설명이 보이지 않습니다');
      ui.ok(await tip.evaluate((e) => getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)' && e.clientWidth < 260), '설명의 바탕이 비치거나 줄 전체를 덮습니다');
      await tap(ui, row, 0.2);
      ui.ok(await tip.count() === 0, '다시 눌러도 설명이 남습니다');
      await ui.click('dialog[open] [aria-label="닫기"]');
      if (!ui.live) return;
      await ui.goto('#kit');
      if (!await ui.count('.sheet:has(h2:has-text("묶음 막대"))')) return; // 부품 모음은 개발 서버에만 있다
      await stays(ui, '묶음 막대', ui.$('.sheet:has(h2:has-text("묶음 막대")) svg rect[fill="transparent"]').first());
      await stays(ui, '점 그림', ui.$('.sheet:has(h2:has-text("점 그림")) svg circle').first(), 0.5, 0.5);
      await stays(ui, '요일과 시간', ui.$('.sheet:has(h2:has-text("요일과 시간")) .heatgrid button:not(:disabled)').first(), 0.5, 0.5);
    }, 'phone'],
    ['마우스는 지금처럼 올리면 보이고 벗어나면 사라진다', async (ui) => {
      await ui.goto('#kri-P2P-15');
      await ui.$('main svg rect[fill="transparent"]').first().hover();
      ui.ok(await tips(ui) === 1, '올려도 값이 없습니다');
      await ui.page.mouse.move(700, 20); await ui.page.waitForTimeout(100);
      ui.ok(await tips(ui) === 0, '벗어나도 값이 남습니다');
    }, 'wide,dark'],
    ['기준선이 없는 차트는 점선이 있다고 하지 않는다', async (ui) => {
      await ui.goto('#kri-P2P-15');
      for (let i = 0; i < 6; i += 1) {
        await ui.$(ui.phone ? '.kr-ents .cards > li' : '.kr-ents tbody tr').nth(i).click(); await ui.settle();
        const lines = await ui.count('main .refline');
        const t = await ui.text('.kr-one:has(svg) .sheet-head');
        ui.ok(lines > 0 === t.includes('점선이 단계 기준입니다'), `기준선 ${lines}개인데 안내가 다릅니다: ${t.slice(0, 120)}`);
      }
    }],
    ['세로로 든 태블릿과 좁은 창에서 표가 잘리거나 이름이 꺾이지 않는다', async (ui) => {
      const size = ui.page.viewportSize();
      const bad = [];
      for (const width of [768, 834, 1024, 1090]) {
        await ui.page.setViewportSize({ width, height: 1100 });
        for (const h of ['#alerts', '#kri', '#cards', '#library', '#pool', '#entities', '#connect', '#engine?tab=runs', '#docs']) {
          await ui.goto(h); await ui.page.waitForTimeout(100);
          const [over, thin] = await ui.page.evaluate(() => [
            [...document.querySelectorAll('main .table-wrap')].filter((e) => e.scrollWidth > e.clientWidth + 2).map((e) => `${e.querySelector('table')?.getAttribute('aria-label')} ${e.scrollWidth - e.clientWidth}px`),
            [...document.querySelectorAll('.kr-list td:first-child strong')].filter((e) => { const r = document.createRange(); r.selectNodeContents(e); return new Set([...r.getClientRects()].map((c) => Math.round(c.top))).size > 2; }).length,
          ]);
          if (over.length || thin) bad.push(`${width} ${h}: ${over.join(', ')}${thin ? ` 세 줄 넘게 꺾인 이름 ${thin}개` : ''}`);
        }
      }
      await ui.page.setViewportSize(size);
      ui.ok(!bad.length, bad.join('\n'));
    }, 'wide'],
    ['알림 띠는 휴대폰에서 아래 단추를 가리지 않는다', async (ui) => {
      const top = await ui.page.evaluate(() => { const e = document.createElement('div'); e.className = 'toasts'; e.innerHTML = '<div class="toast">시험</div>'; document.body.append(e); const r = e.getBoundingClientRect(); e.remove(); return r.bottom; });
      ui.ok(top < 200, `알림 띠가 ${top}px까지 내려옵니다`);
    }, 'phone'],
  ],
};

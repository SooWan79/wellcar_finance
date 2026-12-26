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
    ['점 그림과 누를 일 없는 격자도 자판으로 값을 본다', async (ui) => {
      await ui.goto('#kit');
      if (!await ui.count('.sheet:has(h2:has-text("점 그림"))')) return; // 부품 모음은 개발 서버에만 있다
      const press = async (k) => { await ui.page.keyboard.press(k); await ui.page.waitForTimeout(60); };
      const tip = async () => ((await tips(ui)) ? (await ui.text('.tip')).replace(/\s+/g, ' ') : '');
      const svg = ui.$('.sheet:has(h2:has-text("점 그림")) svg').first();
      ui.ok(await svg.getAttribute('tabindex') === '0', '점 그림에 탭으로 들어갈 수 없습니다');
      await svg.focus(); await press('ArrowRight'); const a = await tip(); await press('ArrowRight'); const b = await tip(); await press('ArrowLeft');
      ui.ok(a && b && a !== b && await tip() === a, `화살표로 옮겨지지 않습니다: ${a} / ${b} / ${await tip()}`);
      await press('Escape');
      ui.ok(await tip() === '', 'Esc를 눌러도 값이 남습니다');
      // 격자마다 탭 자리는 하나이고, 화살표로 옮긴 칸의 값이 보인다
      const grids = ui.$('.heatgrid-box');
      for (let i = 0; i < await grids.count(); i += 1) {
        const g = grids.nth(i);
        ui.ok(await g.locator('td button[tabindex="0"]').count() === 1, `${i + 1}번째 격자의 탭 자리가 하나가 아닙니다`);
        await g.locator('td button[tabindex="0"]').focus(); const one = await tip(); await press('ArrowRight'); const two = await tip();
        ui.ok(one && two && one !== two, `${i + 1}번째 격자를 화살표로 읽을 수 없습니다: ${one} / ${two}`);
        ui.ok(await g.evaluate((e) => !!e.querySelector('.hg-key') || [...e.querySelectorAll('td button:not(.hg-none)')].every((x) => x.innerText.trim())), `${i + 1}번째 격자에 숫자도 범례도 없습니다`);
        await press('Escape');
      }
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
    ['글자를 1.5배로 키워도 화면이 옆으로 넘치지 않고 단추와 칸의 글이 잘리지 않는다', async (ui) => {
      const big = (v) => ui.page.evaluate((x) => { document.documentElement.style.fontSize = x; }, v);
      const size = () => ui.page.evaluate(() => [...document.querySelectorAll('main h1, main p, main .btn, main .tag, main td, main dd, main input')].map((e) => parseFloat(getComputedStyle(e).fontSize)));
      const bad = [];
      await ui.goto('#alerts');
      const was = await size();
      await big('24px');
      const now = await size();
      ui.ok(was.length > 10 && was.every((n, i) => Math.abs(now[i] - n * 1.5) < 0.1), `글자가 1.5배로 커지지 않습니다: ${was.map((n, i) => [n, now[i]]).filter(([a, b]) => Math.abs(b - a * 1.5) >= 0.1).slice(0, 4).join(' / ')}`);
      const one = await ui.page.evaluate(async () => {
        const get = async (p) => (await fetch(p)).json();
        const [a, d, r, b] = await Promise.all(['/api/alerts?scope=ALL&status=open', '/api/docs?scope=ALL', '/api/agent/reports?scope=ALL', '/api/boards'].map(get));
        return [`#alert-${a.rows[0].alert_id}`, `#doc-${d.rows[0].id}`, `#report-${r[0].id}`, ...b.map((x) => `#boards-${x.id}`)];
      });
      for (const h of ['#board', '#alerts', '#kri', '#cards', '#docs', '#ask', '#agent', '#boards', '#library', '#pool', '#entities', '#connect', '#engine', '#kri-CRD-02', '#pool-KR20', `#ask?q=${encodeURIComponent('지금 열려 있는 알림 목록')}`, ...one]) {
        await ui.goto(h);
        if (h.startsWith('#ask?q')) await ui.page.waitForSelector('.ak-by');
        await ui.page.waitForTimeout(100);
        bad.push(...(await ui.page.evaluate(() => {
          const out = [];
          const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
          if (over > 1) out.push(`가로로 ${over}px 넘칩니다`);
          for (const e of document.querySelectorAll('button, .btn, .tag, .chip, .input, select, .bell b, .stamp, .hb-label')) {
            const b = e.getBoundingClientRect();
            if (!b.width || !e.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true })) continue;
            const s = getComputedStyle(e);
            const cut = e.matches('.hb-label') ? e.scrollWidth > e.clientWidth + 1 : e.matches('input, select') ? e.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom) < parseFloat(s.fontSize) * 1.15 : (() => {
              const r = document.createRange(); r.selectNodeContents(e); const t = r.getBoundingClientRect();
              return e.innerText?.trim() && s.display !== 'contents' && !/ellipsis/.test(s.textOverflow) && (t.bottom > b.bottom + 2 || t.top < b.top - 2 || t.right > b.right + 2);
            })();
            if (cut) out.push(`글이 잘리거나 삐져나옵니다: ${e.className || e.tagName} ${(e.innerText || e.value || '').slice(0, 20)}`);
          }
          return [...new Set(out)].slice(0, 3);
        })).map((t) => `${h} ${t}`));
      }
      await big('');
      ui.ok(!bad.length, bad.join('\n'));
    }],
    ['글자를 두 배로 키워도 아래 메뉴가 그 위에 붙은 단추를 덮지 않는다', async (ui) => {
      const bad = [];
      const look = async (what, sel) => {
        await ui.page.waitForTimeout(150);
        bad.push(...(await ui.$(sel).evaluateAll((l) => l.filter((e) => e.checkVisibility()).map((e) => { const r = e.getBoundingClientRect(); return [e.innerText.trim(), e.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 3)) && r.top >= 0 && r.left >= 0 && r.right <= innerWidth]; }).concat(l.length ? [] : [['없음', false]]).filter(([, ok]) => !ok).map(([t]) => t))).map((t) => `${what}: ${t}`));
      };
      await ui.goto('#alerts?status=open');
      await ui.page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
      ui.ok(await ui.$('.bottom').evaluate((e) => e.offsetHeight) > 70, '아래 메뉴가 높아지지 않아 볼 것이 없습니다');
      await look('종 안의 수', '.bell b');
      await ui.click('.al-tools .btn'); await look('여러 건 고르기', '.al-tools .btn');
      await ui.click('.al-list .cards .check'); await look('한꺼번에 처리', '.al-bulk .btn');
      await ui.shot('big-bulk');
      await ui.click('.al-tools .btn >> nth=-1'); await ui.click('.al-title'); await look('알림 처리', '.al-dock .btn');
      await ui.shot('big-dock');
      await ui.goto(`#ask?q=${encodeURIComponent('지금 열려 있는 알림 목록')}`); await ui.page.waitForSelector('.ak-by'); await look('질문 칸', '.ak-foot .btn-primary');
      await ui.page.evaluate(() => { document.documentElement.style.fontSize = ''; });
      ui.ok(!bad.length, `가려지거나 화면 밖에 있습니다: ${bad.join(' / ')}`);
    }, 'phone'],
    ['표와 카드 속의 짧은 링크도 손가락으로 누를 만큼 넓다', async (ui) => {
      const bad = [];
      for (const h of ['#entities', '#kri-P2P-15', '#kri-CRD-02', '#cards', '#connect', '#pool']) {
        await ui.goto(h);
        bad.push(...(await ui.page.evaluate(() => [...document.querySelectorAll('main :is(.cards, .table) a')].filter((e) => e.checkVisibility()).map((e) => [e.innerText.trim().slice(0, 20), e.getBoundingClientRect()]).filter(([, r]) => r.width && (r.width < 24 || r.height < 24)).map(([t, r]) => `${t} ${Math.round(r.width)}x${Math.round(r.height)}px`))).map((t) => `${h} ${t}`));
      }
      ui.ok(!bad.length, bad.slice(0, 6).join('\n'));
    }, 'phone'],
    ['알림 띠는 휴대폰에서 아래 단추를 가리지 않는다', async (ui) => {
      const top = await ui.page.evaluate(() => { const e = document.createElement('div'); e.className = 'toasts'; e.innerHTML = '<div class="toast">시험</div>'; document.body.append(e); const r = e.getBoundingClientRect(); e.remove(); return r.bottom; });
      ui.ok(top < 200, `알림 띠가 ${top}px까지 내려옵니다`);
    }, 'phone'],
  ],
};

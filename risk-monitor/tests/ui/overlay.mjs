// 창과 펼침 판의 초점 점검. 실제 화면에서 열고, 자판으로 움직이고, 닫으면 눌렀던 자리로 돌아오는지 본다.
const inside = (ui, sel) => ui.page.evaluate((s) => !!document.activeElement?.closest(s), sel);
const now = (ui) => ui.page.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName} ${e.getAttribute('aria-label') ?? e.textContent?.trim().slice(0, 40) ?? ''}` : '없음'; });

const open = (ui) => ui.count('dialog[open]');
const gone = (ui) => ui.page.waitForFunction(() => !document.querySelector('dialog[open]'), undefined, { timeout: 5000 });
/** 뒤로 가기. page.goBack은 새로 고침을 기다려 같은 주소에서 멈추므로 브라우저처럼 기록만 옮긴다 */
const back = async (ui, n = -1) => { await ui.page.evaluate((k) => history.go(k), n); await ui.page.waitForTimeout(350); };
const at = async (ui, want) => { const h = await ui.hash; ui.ok(h === want, `주소가 ${want}이 아니라 ${h}입니다`); };
/** 앞 기록을 알고 있는 데서 시작한다 */
const begin = async (ui, ...to) => { for (const h of to) await ui.goto(h); await ui.page.waitForTimeout(100); };

/** 저장이 막히는 양식: 주소, 여는 단추, 저장 단추, 첫 오류 칸, 고칠 곳의 수 */
const FORMS = [
  ['#admin', 'main button:has-text("사용자 추가")', 'dialog[open] .dlg-foot .btn-primary', '아이디', 4],
  ['#entities', 'main button:has-text("법인 추가")', 'dialog[open] .dlg-foot .btn-primary', '법인 이름', 2],
  ['#alerts', 'main button:has-text("직접 등록")', 'dialog[open] .dlg-foot .btn-primary', '법인', 4],
  ['#library', 'main button:has-text("직접 만들기")', 'dialog[open] .dlg-foot .btn-primary', '이름', 6],
  ['#connect?new=1&kind=postgres', null, 'main button:has-text("접속 시험")', '연결 이름', 4],
];

export default {
  name: '창과 펼침 판', user: 'admin',
  steps: [
    ['빠진 칸이 있는 채 저장하면 첫 칸으로 데려가고, 몇 곳을 고쳐야 하는지 적는다', async (ui) => {
      for (const [hash, open, save, at, n] of FORMS) {
        if (/^#connect/.test(hash) && !ui.live) continue; // 데모 파일은 DB에 붙지 못한다
        await ui.goto(hash);
        if (open) await ui.click(open);
        // 끝까지 내려 둔 채 눌러야 데려가는지 알 수 있다
        await ui.page.evaluate(() => { const b = document.querySelector('dialog[open] .dlg-body'); if (b) b.scrollTop = b.scrollHeight; else window.scrollTo(0, document.body.scrollHeight); });
        await ui.blocked(save, at, n);
        await ui.shot(`form-${hash.slice(1, 8)}`);
        if (open) { await ui.click('dialog[open] [aria-label="닫기"]'); await gone(ui); }
      }
      await ui.goto('#board');
    }],
    ['창을 열면 초점이 안에 있고 Tab이 밖으로 나가지 않는다', async (ui) => {
      await ui.goto('#pool-KR10');
      await ui.click('main button:has-text("리스크 담기"), main a:has-text("리스크 담기")').catch(() => {});
      if (!(await ui.count('dialog[open]'))) { await ui.goto('#admin'); await ui.click('main button:has-text("사용자 추가")'); }
      ui.ok(await ui.count('dialog[open]') === 1, '창이 열리지 않았습니다');
      ui.ok(await inside(ui, 'dialog[open]'), `초점이 창 밖에 있습니다: ${await now(ui)}`);
      for (let i = 0; i < 30; i += 1) { await ui.page.keyboard.press('Tab'); ui.ok(await inside(ui, 'dialog[open], body:not(:has(*:focus))') || (await now(ui)).startsWith('BODY'), `Tab ${i + 1}번에 창 밖으로 나갔습니다: ${await now(ui)}`); }
      await ui.page.keyboard.press('Escape'); await gone(ui); await ui.settle();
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
    ['펼침 판은 초점이 밖으로 나가면 닫히고, 초점은 간 자리에 남는다', async (ui) => {
      await ui.goto(ui.phone ? '#board' : '#alerts');
      const b = ui.$(ui.phone ? '.bell' : '.al-drop').first();
      const shown = () => ui.count('.pop-box');
      await b.focus();
      await ui.page.keyboard.press('Enter');
      await ui.page.waitForSelector('.pop-box');
      for (let i = 0; await shown(); i += 1) {
        ui.ok(i < 60, '지나가도 판이 닫히지 않습니다');
        await ui.page.keyboard.press('Tab'); await ui.page.waitForTimeout(40);
        ui.ok(!(await shown()) || await inside(ui, '.pop'), `초점이 나갔는데 판이 남아 있습니다: ${await now(ui)}`);
      }
      const at = await now(ui);
      ui.ok(!at.startsWith('BODY') && !await b.evaluate((e) => e === document.activeElement), `초점이 간 자리에 남지 않았습니다: ${at}`);
      await ui.page.keyboard.press('Escape'); await ui.page.waitForTimeout(80);
      ui.ok(await now(ui) === at, `판이 없는데 Esc가 초점을 옮겼습니다: ${await now(ui)}`);
      // 판의 빈 자리를 눌러도 닫히지 않고, 밖을 누르면 닫힌다
      await b.click(); await ui.page.waitForSelector('.pop-box');
      const box = await ui.$('.pop-box').first().boundingBox();
      await ui.page.mouse.click(box.x + 3, box.y + 3); await ui.page.waitForTimeout(80);
      ui.ok(await shown() === 1, '판의 빈 자리를 눌렀더니 닫혔습니다');
      await ui.page.mouse.click(5, box.y + box.height + 12 < ui.page.viewportSize().height ? box.y + box.height + 12 : 5); await ui.page.waitForTimeout(80);
      ui.ok(await shown() === 0, '밖을 눌러도 판이 남아 있습니다');
    }],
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
    ['뒤로 가면 창만 닫히고, 적은 것이 있으면 묻는다', async (ui) => {
      await begin(ui, '#board', '#library');
      await ui.click('main button:has-text("직접 만들기")');
      await ui.$('dialog[open] input').first().fill('현장 안전모 미착용');
      await back(ui);
      ui.ok(await open(ui) === 2, `버릴지 묻지 않았습니다. 열린 창 ${await open(ui)}개`);
      await ui.click('dialog[open] button:has-text("계속 고치기")');
      await ui.page.waitForTimeout(150);
      ui.ok(await open(ui) === 1 && await ui.$('dialog[open] input').first().inputValue() === '현장 안전모 미착용', '적던 것이 남아 있지 않습니다');
      // 묻는 창에서 뒤로 가면 그 창만 닫힌다
      await back(ui); await back(ui);
      ui.ok(await open(ui) === 1, `묻는 창에서 뒤로 갔더니 열린 창이 ${await open(ui)}개입니다`);
      await back(ui);
      await ui.click('dialog[open] button:has-text("버리기")');
      await gone(ui); await ui.page.waitForTimeout(300);
      await at(ui, '#library');
      await back(ui); await at(ui, '#board');
    }],
    ['적은 것이 있는 창은 어떻게 닫아도 버릴지 묻고, 계속 고치면 그대로 있다', async (ui) => {
      const ways = [['Esc', () => ui.page.keyboard.press('Escape')], ['닫기', () => ui.click('dialog[open] [aria-label="닫기"]')], ['그만두기', () => ui.click('dialog[open] .dlg-foot button:has-text("그만두기")')]];
      for (const [hash, button] of FORMS.slice(0, 4)) {
        await ui.goto(hash); await ui.click(button);
        const box = ui.$('dialog[open] :is(input:not([type]), input[type=text])').first();
        await box.fill('적던 글');
        for (const [way, shut] of ways) {
          await shut(); await ui.page.waitForTimeout(200);
          ui.ok(await open(ui) === 2, `${hash}: ${way}를 눌렀더니 묻지 않습니다. 열린 창 ${await open(ui)}개`);
          await ui.click('dialog[open] button:has-text("계속 고치기")'); await ui.page.waitForTimeout(100);
          ui.ok(await open(ui) === 1 && await box.inputValue() === '적던 글', `${hash}: ${way} 뒤에 적던 것이 없습니다`);
        }
        await ui.page.keyboard.press('Escape'); await ui.click('dialog[open] button:has-text("버리기")'); await gone(ui);
      }
    }],
    ['주소로 여는 창도 뒤로 가면 닫히고 보던 화면에 남는다', async (ui) => {
      await begin(ui, '#board', '#admin');
      await ui.click('main .tap');
      await ui.page.waitForSelector('dialog[open]');
      ui.ok(/user=/.test(await ui.hash), `주소에 창이 없습니다: ${await ui.hash}`);
      await ui.page.waitForTimeout(100);
      await back(ui); await gone(ui); await at(ui, '#admin');
      await back(ui); await at(ui, '#board');
      await begin(ui, '#entities');
      await ui.click('main .tap strong');
      await ui.page.waitForSelector('dialog[open]'); await ui.page.waitForTimeout(100);
      await back(ui); await gone(ui); await at(ui, '#entities');
      await back(ui); await at(ui, '#board');
    }],
    ['단추로 닫으면 헛기록이 남지 않고, 앞으로 가도 새로 고쳐도 마찬가지다', async (ui) => {
      await begin(ui, '#board', '#admin');
      for (let i = 0; i < 2; i += 1) { await ui.click('main button:has-text("사용자 추가")'); await ui.page.waitForTimeout(100); await ui.click('dialog[open] [aria-label="닫기"]'); await gone(ui); await ui.page.waitForTimeout(250); }
      await at(ui, '#admin');
      await back(ui, 1); await at(ui, '#admin'); ui.ok(!await open(ui), '앞으로 갔더니 창이 있습니다');
      await back(ui); await at(ui, '#board');
      await begin(ui, '#admin');
      await ui.click('main button:has-text("사용자 추가")'); await ui.page.waitForTimeout(100);
      await ui.page.reload(); await ui.page.waitForSelector('.topbar', { timeout: 60_000 }); await ui.settle(); await ui.page.waitForTimeout(300);
      await ui.click('dialog[open] [aria-label="닫기"]').catch(() => {});
      await ui.page.waitForTimeout(300);
      await back(ui); await at(ui, '#board');
    }],
    ['창에서 바꾼 조건은 닫아도 남고, 창의 링크로 다녀와도 기록이 어긋나지 않는다', async (ui) => {
      await begin(ui, '#board', '#alerts');
      if (ui.view === 'phone') {
        await ui.click('.al-bar button:has-text("거르기")');
        await ui.click('dialog[open] .check >> nth=0'); await ui.page.waitForTimeout(150);
        const h = await ui.hash; ui.ok(h !== '#alerts', '조건이 주소에 없습니다');
        await back(ui); await gone(ui); await at(ui, h);
        await ui.click('.bottom button:has-text("전체")'); await ui.page.waitForTimeout(100);
        await ui.click('dialog[open] a:has-text("리스크 지표")'); await gone(ui); await ui.page.waitForTimeout(300);
        await at(ui, '#kri'); await back(ui); await at(ui, h); ui.ok(!await open(ui), '돌아왔더니 창이 있습니다');
        await back(ui); await at(ui, '#board');
        return;
      }
      await begin(ui, '#entities');
      await ui.click('main .tap strong'); await ui.page.waitForSelector('dialog[open]'); await ui.page.waitForTimeout(100);
      const h = await ui.hash;
      await ui.click('dialog[open] a[href^="#pool-"]'); await gone(ui); await ui.page.waitForTimeout(300);
      ui.ok((await ui.hash).startsWith('#pool-'), `링크로 가지 않았습니다: ${await ui.hash}`);
      await back(ui); await at(ui, h); await ui.page.waitForSelector('dialog[open]');
      await back(ui); await gone(ui); await back(ui); await at(ui, '#alerts');
    }],
    ['Esc를 잇달아 눌러도 창이 먹통이 되지 않는다', async (ui) => {
      await begin(ui, '#library');
      await ui.click('main button:has-text("직접 만들기")');
      await ui.$('dialog[open] input').first().fill('시험');
      for (let i = 0; i < 4; i += 1) { await ui.page.keyboard.press('Escape'); await ui.page.waitForTimeout(120); }
      if (await open(ui) < 2) await ui.click('dialog[open] [aria-label="닫기"]');
      ui.ok(await open(ui) === 2, `묻는 창이 뜨지 않습니다. 열린 창 ${await open(ui)}개`);
      await ui.click('dialog[open] button:has-text("버리기")'); await gone(ui);
    }],
  ],
};

// 법인카드 점검
const num = (s) => Number((/([\d,]+)건/.exec(s) ?? [])[1]?.replace(/,/g, '') ?? NaN);
const api = (ui, path) => ui.page.evaluate(async (p) => (await fetch(p)).json().catch(() => null), path);
/** 데모 파일에는 서버가 없어 숫자 대조를 건너뛴다 */
const served = (ui) => ui.live;

export default {
  name: '법인카드', user: 'risk',
  steps: [
    ['첫 문장의 건수가 자료와 같고 동그라미는 하나다', async (ui) => {
      await ui.goto('#cards');
      const h1 = await ui.text('.page-head h1');
      ui.ok(/카드 사용/.test(h1), `첫 문장이 이상합니다: ${h1}`);
      ui.ok(await ui.count('.circle') === 1, '동그라미는 한 화면에 하나여야 합니다');
      if (served(ui)) {
        const d = await api(ui, '/api/cards/summary?scope=ALL');
        ui.ok(num(await ui.text('.circle')) === d.flagged.count, '알림이 있는 건수가 서버와 다릅니다');
      }
      ui.ok(num(await ui.text('.cd-list h2')) === num(await ui.text('.circle')), '목록의 건수가 첫 문장과 다릅니다');
      await ui.shot('cards');
    }],
    ['걸린 까닭을 누르면 그 건만 남고, 다시 누르면 풀린다', async (ui) => {
      const bar = ui.$('.cd-why-list .hbars button').nth(1);
      const n = Number((await bar.locator('.hb-value').innerText()).replace(/,/g, ''));
      await bar.click(); await ui.settle();
      ui.ok(num(await ui.text('.cd-list h2')) === n, `막대는 ${n}건인데 목록은 ${await ui.text('.cd-list h2')}`);
      ui.ok(await bar.getAttribute('aria-pressed') === 'true', '고른 줄이 표시되지 않습니다');
      ui.ok(await ui.count('.cd-picked .chip') === 1, '고른 조건이 위에 적히지 않았습니다');
      await ui.click('.cd-picked .chip');
      ui.ok(await ui.count('.cd-picked .chip') === 0, '조건이 풀리지 않았습니다');
    }],
    ['모든 사용으로 바꾸고 업종으로 좁히면 건수가 막대와 같다', async (ui) => {
      await ui.click('.cd-bar .seg button:has-text("모든 사용")');
      const bar = ui.$('.cd-cats .hbars button').first();
      const n = num(await bar.locator('small').innerText());
      await bar.click(); await ui.settle();
      ui.ok(num(await ui.text('.cd-list h2')) === n, '업종 건수가 다릅니다');
      const page = await ui.text('.cd-list .pager b');
      await ui.click('.cd-list .pager button[aria-label="뒤쪽"]');
      ui.ok(page !== await ui.text('.cd-list .pager b'), '쪽이 넘어가지 않았습니다');
      ui.ok((await ui.hash).includes('page=2'), '쪽이 주소에 없습니다');
    }],
    ['찾기, 없는 결과, 조건 모두 풀기', async (ui) => {
      await ui.goto('#cards');
      await ui.fill('.cd-bar input', '없는가게이름');
      await ui.page.waitForTimeout(450); await ui.settle();
      ui.ok(await ui.count('.cd-list .empty') === 1, '빈 결과 안내가 없습니다');
      await ui.click('.cd-list .empty button:has-text("조건 모두 풀기")');
      ui.ok(await ui.$('.cd-bar input').first().inputValue() === '', '찾기 칸이 비지 않았습니다');
      ui.ok(await ui.count('.cd-list .empty') === 0, '목록이 돌아오지 않았습니다');
    }],
    ['한 건을 열면 까닭과 내용이 나오고, 알림으로 이어진다', async (ui) => {
      await ui.goto('#cards');
      await ui.click(ui.phone ? '.cd-list .cards > li .card-title' : '.cd-list tbody tr td:nth-child(3)');
      ui.ok(await ui.count('dialog[open] .cd-why a') >= 1, '걸린 까닭이 없습니다');
      await ui.shot('cards-txn');
      const to = await ui.$('dialog[open] .cd-why a').first().getAttribute('href');
      ui.ok(/^#alert-A-\d+$/.test(to), `알림 주소가 이상합니다: ${to}`);
      await ui.click('dialog[open] button:has-text("이 사람의 사용 보기")');
      ui.ok((await ui.text('dialog[open] .cd-lead')).includes('썼습니다'), '사람 요약이 없습니다');
      await ui.shot('cards-person');
      await ui.click('dialog[open] button:has-text("목록에서 이 사람만 보기")');
      ui.ok(await ui.count('dialog[open]') === 0, '창이 닫히지 않았습니다');
      ui.ok(await ui.count('.cd-picked .chip') === 1, '사람 조건이 걸리지 않았습니다');
    }],
    ['알림이 없던 건을 알림으로 올린다', async (ui) => {
      await ui.goto('#cards?flag=all&sort=recent');
      const row = ui.phone ? '.cd-list .cards > li:has-text("없음") .card-title' : '.cd-list tbody tr:has(td:nth-child(4) .muted) td:nth-child(3)';
      await ui.click(row);
      await ui.click('dialog[open] .fold summary');
      ui.ok(await ui.$('dialog[open] .fold .btn-primary').isDisabled(), '까닭을 적지 않아도 눌립니다');
      await ui.fill('dialog[open] .fold textarea', '휴일 새벽에 결제한 까닭을 확인해 주세요.');
      if (served(ui) && ui.view === 'wide') {
        await ui.click('dialog[open] .fold .btn-primary');
        await ui.page.waitForSelector('.toast-ok');
        ui.ok(await ui.count('dialog[open]') === 0, '올린 뒤에도 창이 열려 있습니다');
      } else await ui.page.keyboard.press('Escape');
    }],
    ['칸을 누르면 그때 쓴 건을 본다', async (ui) => {
      await ui.goto('#cards');
      const cell = ui.$('.heatgrid button:has(i)').first();
      const n = num(await cell.getAttribute('aria-label'));
      await cell.click(); await ui.settle();
      ui.ok((await ui.hash).includes('weekday='), '요일이 주소에 없습니다');
      await ui.click('.cd-bar .seg button:has-text("모든 사용")');
      ui.ok(num(await ui.text('.cd-list h2')) === n, '칸의 건수와 목록이 다릅니다');
    }, 'wide,dark'],
    ['요일과 시간 칸은 탭 한 번에 들어와 화살표로 옮긴다', async (ui) => {
      await ui.goto('#cards');
      ui.ok(await ui.count('.heatgrid button[tabindex="0"]') === 1, `칸마다 탭이 멈춥니다: ${await ui.count('.heatgrid button[tabindex="0"]')}`);
      await ui.$('.heatgrid button[tabindex="0"]').focus();
      const at = () => ui.page.evaluate(() => document.activeElement.dataset.at);
      const was = await at();
      await ui.page.keyboard.press('ArrowRight');
      ui.ok(await at() !== was && !!(await at()), '화살표로 옮겨지지 않습니다');
    }, 'wide,dark'],
    ['컴퓨터 폭을 줄여도 금액과 정산이 잘리지 않는다', async (ui) => {
      const size = ui.page.viewportSize();
      for (const width of [1100, 1180, 1200, 1280, 1330]) {
        await ui.page.setViewportSize({ width, height: 800 }); await ui.goto('#cards');
        const [box, table] = await ui.$('.cd-list .table-wrap').evaluate((e) => [e.clientWidth, e.scrollWidth]);
        ui.ok(table <= box + 1, `${width} 폭에서 표가 ${table - box}px 잘립니다`);
      }
      await ui.page.setViewportSize(size); await ui.settle();
    }, 'wide'],
    ['닫은 알림은 흐리게 하지 않고 종결이라고 적는다', async (ui) => {
      // 닫은 건이 몇 째 쪽에 있는지는 오늘 날짜에 따라 다르다
      for (const page of [1, 2, 3]) { await ui.goto(`#cards?page=${page}`); if (await ui.count('.cd-flags .tag:has-text("종결")')) break; }
      ui.ok(await ui.count('.cd-flags .tag:has-text("종결")') > 0, '종결 표시가 없습니다');
      ui.ok(await ui.$('.cd-flags *').evaluateAll((l) => l.every((e) => getComputedStyle(e).opacity === '1')), '흐린 글자가 있습니다');
    }],
    ['지난 달을 고르면 그 달만 보이고, 알림을 만들기 전 달은 까닭을 밝힌다', async (ui) => {
      await ui.goto('#cards');
      const months = await ui.$('.page-head select option').evaluateAll((l) => l.map((o) => o.value));
      await ui.$('.page-head select').selectOption(months[1]); await ui.settle();
      ui.ok((await ui.hash).includes(`month=${months[1]}`), '달이 주소에 없습니다');
      await ui.$('.page-head select').selectOption(months[8]); await ui.settle();
      ui.ok(await ui.count('.cd .notice') === 1, '월 건수로 보인다는 안내가 없습니다');
      ui.ok(await ui.$('.cd-bar .seg button[aria-checked="true"]').innerText() === '모든 사용', '알림이 없는 달은 모든 사용부터 보여야 합니다');
      await ui.shot('cards-old');
    }],
    ['알림이 없는 달에서 있는 달로 옮기면 사람 표도 알림부터 세우고, 이번 달을 골라도 고른 대로 보인다', async (ui) => {
      const who = 'section:has(button[role="radio"]:has-text("금액")) h2';
      await ui.goto('#cards');
      const months = await ui.$('.page-head select option').evaluateAll((l) => l.map((o) => o.value));
      // 표가 알림이 없는 달에서 처음 그려지게 다른 화면에 들렀다 온다
      await ui.goto('#board'); await ui.goto(`#cards?month=${months[8]}`);
      await ui.$('.page-head select').selectOption(months[1]); await ui.settle();
      ui.ok((await ui.text(who)).includes('알림이 많은 사람'), `지난달의 사람 표가 ${await ui.text(who)}입니다`);
      await ui.$('.page-head select').selectOption(months[0]); await ui.settle();
      ui.ok((await ui.hash).includes(`month=${months[0]}`), '고른 이번 달이 주소에 없습니다');
      ui.ok(await ui.$('.page-head select').inputValue() === months[0], '고른 이번 달이 아니라 다른 달을 보여 줍니다');
      ui.ok(await ui.count('.cd > .notice') === 0, '고른 달인데 다른 달을 먼저 보였다고 적습니다');
    }],
    ['자료가 없는 법인과 한 법인만 볼 때', async (ui) => {
      await ui.scope('IN14'); await ui.goto('#cards');
      ui.ok((await ui.text('.page-head h1')).includes('기록이 없습니다'), '빈 상태 문장이 없습니다');
      await ui.scope('KR40'); await ui.goto('#cards');
      ui.ok(await ui.count('.cd-list') === 1, '목록이 없습니다');
      ui.ok(!(await ui.text('main')).includes('법인별 사용'), '한 법인만 볼 때는 법인별 표를 뺍니다');
      await ui.shot('cards-one');
      await ui.scope('ALL');
    }],
    ['조회만 하는 감사 담당자에게는 올리기가 보이지 않는다', async (ui) => {
      await ui.as('황보람'); await ui.goto('#cards?flag=all&sort=recent');
      await ui.click(ui.phone ? '.cd-list .cards > li .card-title' : '.cd-list tbody tr td:nth-child(3)');
      ui.ok(await ui.count('dialog[open] .fold') === 0, '올리기가 보입니다');
      await ui.page.keyboard.press('Escape');
    }],
  ],
};

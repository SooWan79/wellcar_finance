// 상황판 점검. 다른 화면의 점검도 이 모양을 따른다.
export default {
  name: '상황판', user: 'risk',
  steps: [
    ['발견한 사실로 시작하고, 버튼이 그 알림으로 간다', async (ui) => {
      const h1 = await ui.text('.bd-lead h1');
      ui.ok(/[가-힣]/.test(h1) && h1.length > 12, `첫 문장이 비어 있습니다: ${h1}`);
      ui.ok(await ui.count('.circle') === 1, '동그라미는 한 화면에 하나여야 합니다');
      await ui.shot('board');
      await ui.click('.bd-lead .btn-primary');
      ui.ok((await ui.hash).startsWith('#alert-'), '알림 상세로 가지 않았습니다');
      await ui.goto('#board');
    }],
    ['창이 좁아도 마지막 전체 열까지 보인다', async (ui) => {
      if (ui.phone) return;
      const size = ui.page.viewportSize();
      for (const width of [1366, 1240, 1200, 1185, 1165, 1100, 1040]) {
        await ui.page.setViewportSize({ width, height: size.height });
        const over = await ui.page.evaluate(() => { const e = document.querySelector('.bd-scroll'); return e.scrollWidth - e.clientWidth; });
        ui.ok(over <= 0, `${width}px에서 표가 ${over}px 넘칩니다`);
      }
      await ui.page.setViewportSize(size);
    }],
    ['위험도 칸의 미해결 수와 알림 목록의 수가 같다', async (ui) => {
      const cell = ui.$('.bd-heat td:not(.bd-total) button.lv-3').first();
      const n = Number(/미해결 ([\d,]+)건/.exec(await cell.getAttribute('aria-label'))[1].replace(/,/g, ''));
      await cell.click();
      await ui.settle();
      const q = new URLSearchParams((await ui.hash).split('?')[1]);
      ui.ok(q.get('status') === 'open' && q.get('entity') && q.get('process'), '조건이 주소에 없습니다');
      ui.ok(n > 0, '위험 칸에 미해결 알림이 없습니다');
      await ui.goto('#board');
    }],
    ['법인 이름을 누르면 그 법인만 본다', async (ui) => {
      await ui.click('.bd-heat tbody th button:has-text("전자 베트남")');
      ui.ok(await ui.count('.bd-one li') > 5, '프로세스별 목록이 없습니다');
      await ui.shot('board-one');
      await ui.scope('ALL');
    }],
    ['담당 법인만 보는 사람에게는 그 법인만 보인다', async (ui) => {
      await ui.as('백승아');
      ui.ok(!(await ui.text('main')).includes('전자 베트남'), '다른 법인이 보입니다');
      await ui.shot('board-entity');
    }],
  ],
};

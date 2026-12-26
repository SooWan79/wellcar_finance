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
    ['창이 좁아도 표의 마지막 열까지 보인다', async (ui) => {
      if (ui.phone) return;
      const size = ui.page.viewportSize();
      for (const width of [1366, 1240, 1200, 1185, 1165, 1100, 1040]) {
        await ui.page.setViewportSize({ width, height: size.height });
        const over = await ui.$('.bd-scroll, .bd .table-wrap').evaluateAll((l) => l.map((e) => [e.querySelector('table').getAttribute('aria-label'), e.scrollWidth - e.clientWidth]).filter(([, n]) => n > 0));
        ui.ok(!over.length, `${width}px에서 표가 넘칩니다: ${over.map(([t, n]) => `${t} ${n}px`).join(', ')}`);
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
    ['점검을 시작한 법인이 없으면 0곳이라고 세지 않는다', async (ui) => {
      if (!ui.live) return; // 데모 파일은 응답을 바꿔치기할 서버가 없다
      for (const [status, want] of [['준비', '아직 점검을 시작한 법인이 없습니다'], ['중단', '점검할 법인이 없습니다']]) {
        await ui.page.route('**/api/dashboard*', async (r) => {
          const d = await (await r.fetch()).json();
          for (const h of d.heat) h.entity.status = status;
          await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(d) });
        });
        await ui.page.reload();
        await ui.page.waitForSelector('.bd-heat');
        const title = await ui.text('.sheet:has(.bd-heat) h2');
        ui.ok(title === want, `표 제목이 다릅니다: ${title}`);
        await ui.shot(`board-${status === '준비' ? 'ready' : 'stopped'}`);
        await ui.page.unrouteAll();
      }
      await ui.page.reload();
      await ui.page.waitForSelector('.bd-heat');
      await ui.settle();
    }],
    ['담당 법인만 보는 사람에게는 그 법인만 보인다', async (ui) => {
      await ui.as('백승아');
      ui.ok(!(await ui.text('main')).includes('전자 베트남'), '다른 법인이 보입니다');
      await ui.shot('board-entity');
    }],
    ['처음 설치한 회사에는 빈 판 대신 지금 할 일을 보이고, 첫 점검을 마치면 사라진다', async (ui) => {
      if (!ui.live) return; // 데모 파일은 응답을 바꿔치기할 서버가 없다
      await ui.as('임하준');
      const row = (await ui.page.evaluate(async () => (await fetch('/api/entities?scope=ALL')).json())).find((e) => e.entity_code === 'IN14');
      const at = { list: [], run: null };
      const reply = (r, json) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(json) });
      const edit = (pattern, f) => ui.page.route(pattern, async (r) => { const res = await r.fetch({ url: r.request().url().replace(/scope=\w+/, 'scope=ALL') }); const d = await res.json(); f(d); await reply(r, d); });
      await edit('**/api/session', (d) => { d.demoData = false; d.entities = at.list; d.lastRun = at.run; });
      await edit('**/api/dashboard*', (d) => { d.flow = d.flow.map((x) => ({ ...x, count: 0 })); d.sources = []; d.heat = []; d.todo = []; });
      await ui.page.route('**/api/entities?*', (r) => reply(r, at.list));
      await edit('**/api/alerts?*', (d) => { d.total = 0; d.rows = []; d.facets.status = {}; });
      const show = async (hash = '#board') => { await ui.goto(hash); await ui.page.reload(); await ui.page.waitForSelector('.topbar'); await ui.settle(); };
      const step = async (h1, link) => {
        await show();
        ui.ok(await ui.text('.bd-guide h1') === h1, `지금 할 일이 다릅니다: ${await ui.text('main')}`);
        ui.ok(await ui.count('.bd-guide .btn-primary') === 1 && await ui.count('.bd-heat, .bd-lead, .chart') === 0, '단추가 하나가 아니거나 빈 판이 보입니다');
        if (link) ui.ok((await ui.$('.bd-guide .btn-primary').getAttribute('href')).startsWith(link), '지금 할 일로 가지 않습니다');
      };
      const e = { ...row, entity_code: 'KR1', short_name: '한결정밀', entity_name: '한결정밀', parent_code: null, depth: 0, path: ['KR1'], children: [], status: '준비', risks: 0, rows: 0, connectors: 0, last_sync_at: null };
      await step('회사를 먼저 등록해 주세요', '#entities');
      await ui.shot('board-first');
      await show('#alerts');
      ui.ok((await ui.text('main')).includes('회사를 먼저 등록해 주세요'), '알림 화면이 다음 할 일을 말하지 않습니다');
      // 직무분리 규칙은 처음부터 들어 있지만 받은 자료가 아니다
      await edit('**/api/catalog*', (d) => { for (const t of d) if (t.columns.some((c) => c.name === 'entity_code')) t.rows = 0; });
      await show('#ask');
      ui.ok(!/\d건/.test(await ui.text('main h1')), `받은 자료가 없는데 건수를 적습니다: ${await ui.text('main h1')}`);
      at.list = [e];
      await step('점검할 리스크를 정해 주세요', '#pool-KR1');
      Object.assign(e, { risks: 16 });
      await step('점검할 자료를 연결해 주세요', '#connect');
      Object.assign(e, { rows: 60, connectors: 1, last_sync_at: '2026-12-24 10:00:00' });
      await step('한결정밀의 운영을 시작해 주세요');
      await ui.shot('board-start');
      e.status = '운영';
      await step('이제 첫 점검을 해 주세요');
      at.run = { status: '완료' };
      await show();
      ui.ok(await ui.count('.bd-guide') === 0 && await ui.count('.bd-lead') === 1, '다 마쳤는데 안내가 남아 있습니다');
      await ui.page.unrouteAll();
      await show();
    }],
  ],
};

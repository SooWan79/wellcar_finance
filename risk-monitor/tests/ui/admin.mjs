// 관리 점검. 세 폭이 함께 돌므로 사용자는 폭마다 따로 만들고, 설정은 넓은 화면에서만 바꿨다가 되돌린다.
const call = (ui, method, path, body) => ui.page.evaluate(async ([m, p, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json', 'x-requested-with': 'risk-monitor' }, body: b ? JSON.stringify(b) : undefined }); return { ok: r.ok, body: await r.json() }; }, [method, path, body]);
const get = async (ui, path) => (await call(ui, 'GET', path)).body;
const field = (ui, label) => ui.$(`dialog[open] .field:has(label:text-is("${label}")) input`).first();
const dialog = (ui) => ui.$('dialog[open]').last();
const line = (ui, text) => ui.$(`main .ad-line:has-text("${text}")`).first();

export default {
  name: '관리', user: 'admin',
  steps: [
    ['사용자 목록이 자료와 같고 역할 표를 펼쳐 본다', async (ui) => {
      await ui.goto('#admin');
      const main = await ui.text('main');
      for (const u of await get(ui, '/api/users')) if (!u.login.startsWith('zt')) ui.ok(main.includes(u.name) && main.includes(u.login), `${u.name}이 없습니다`);
      ui.ok(!main.includes('*'), '볼 수 있는 법인이 기호로 보입니다');
      await ui.shot('admin');
      await ui.click('main summary');
      const row = ui.$('.ad-roles tr:has-text("자료 수집")');
      ui.ok(await row.locator('svg').count() === 2, '자료 수집은 두 역할만 할 수 있어야 합니다');
      await ui.click('main summary');
    }],
    ['사용자를 추가하고 고치고 비밀번호를 바꾸고 쓰지 못하게 한다', async (ui) => {
      const login = `zt${ui.view}${Date.now() % 1e6}`;
      await ui.click('main button:has-text("사용자 추가")');
      await dialog(ui).locator('button:has-text("사용자 추가")').click();
      ui.ok(await dialog(ui).locator('[role=alert]').count() >= 4, '빈칸을 모두 알리지 않습니다');
      await field(ui, '아이디').fill(login);
      await field(ui, '이름').fill(`시험 ${ui.view}`);
      await field(ui, '처음 쓸 비밀번호').fill('1234');
      await dialog(ui).getByText('케미칼', { exact: true }).click();
      ui.ok(await dialog(ui).locator('label:has-text("케미칼 유럽") input').isDisabled(), '위 법인을 고르면 아래 법인은 따로 고를 수 없어야 합니다');
      await dialog(ui).locator('button:has-text("사용자 추가")').click();
      await dialog(ui).locator('.notice-bad').waitFor();
      await ui.shot('admin-new');
      await field(ui, '처음 쓸 비밀번호').fill('barram-sokdo-71');
      await dialog(ui).locator('button:has-text("사용자 추가")').click();
      await ui.page.waitForFunction(() => !document.querySelector('dialog[open]')); await ui.settle();
      let u = (await get(ui, '/api/users')).find((x) => x.login === login);
      ui.ok(u && u.role === 'entity' && JSON.stringify(u.scope) === '["KR20"]', `저장된 값이 다릅니다: ${JSON.stringify(u)}`);
      await ui.goto(`#admin?user=${u.id}`);
      await field(ui, '직책').fill('시험 과장');
      await dialog(ui).getByText('감사 조회', { exact: true }).click();
      await dialog(ui).getByText('홀딩스', { exact: true }).click();
      await dialog(ui).locator('[role=switch]').click();
      // 데모 파일에는 비밀번호가 없다
      if (ui.live) {
        await dialog(ui).locator('button:has-text("새로 정하기")').click();
        await field(ui, '새 비밀번호').fill(login);
        await dialog(ui).locator('button:has-text("비밀번호 저장")').click();
        await dialog(ui).locator('[role=alert]').first().waitFor();
        await field(ui, '새 비밀번호').fill('sokdo-barram-82');
        await dialog(ui).locator('button:has-text("비밀번호 저장")').click();
        await dialog(ui).locator('button:has-text("새로 정하기")').waitFor();
        ui.ok(await field(ui, '직책').inputValue() === '시험 과장', '비밀번호를 정하는 사이에 적던 것이 사라졌습니다');
      }
      await ui.shot('admin-user');
      await dialog(ui).getByRole('button', { name: '저장', exact: true }).click();
      await ui.page.waitForFunction(() => !document.querySelector('dialog[open]')); await ui.settle();
      u = (await get(ui, '/api/users')).find((x) => x.login === login);
      ui.ok(u.role === 'auditor' && u.scope[0] === '*' && !u.active && u.title === '시험 과장', `고친 값이 다릅니다: ${JSON.stringify(u)}`);
      ui.ok(await ui.count('main :text("중지")') > 0, '중지한 사용자가 표시되지 않습니다');
    }],
    ['설정을 바꾸고 저장하고 되돌린다', async (ui) => {
      await ui.goto('#admin?tab=settings');
      const was = await get(ui, '/api/settings');
      ui.ok(await ui.$('main button:has-text("설정 저장")').isDisabled(), '바꾼 것이 없는데 저장할 수 있습니다');
      await ui.shot('admin-settings');
      const days = ui.$('main input[aria-label="알림을 만드는 기간"]');
      await days.fill('10'); await days.blur();
      await ui.click('main button:has-text("설정 저장")');
      await ui.page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '알림을 만드는 기간');
      ui.ok((await ui.text('main')).includes('30일에서 365일') && (await get(ui, '/api/settings')).alertWindowDays === was.alertWindowDays, '잘못된 기간을 막지 않습니다');
      await days.fill('120'); await days.blur();
      await line(ui, '조회한 거래 내용도 보내기').locator('[role=switch]').click();
      await line(ui, '개인정보 가리기').locator('[role=switch]').click();
      ui.ok((await ui.text('main .ad-sent')).includes('보내지 않는 것') === was.llm.sendRows, '보내는 범위의 설명이 따라 바뀌지 않습니다');
      ui.ok(await ui.count('main .notice-warn') === 1, '개인정보를 드러내기 전에 알리지 않습니다');
      if (ui.view === 'wide') {
        await ui.click('main button:has-text("설정 저장")');
        await ui.page.waitForFunction(() => document.querySelector('h1').innerText.includes('120일'));
        const now = await get(ui, '/api/settings');
        ui.ok(now.alertWindowDays === 120 && now.llm.sendRows === !was.llm.sendRows && now.maskPii === !was.maskPii && now.detectAt === was.detectAt, `저장된 값이 다릅니다: ${JSON.stringify(now)}`);
        await call(ui, 'PUT', '/api/settings', was);
        await ui.goto('#board');
      } else {
        await ui.click('main button:has-text("되돌리기")');
        ui.ok(await days.inputValue() === String(was.alertWindowDays), '되돌려지지 않았습니다');
      }
    }],
    ['저장하지 않은 설정은 다른 메뉴에 다녀와도 남고, 남았다고 알린다', async (ui) => {
      await ui.goto('#admin?tab=settings');
      const days = ui.$('main input[aria-label="알림을 만드는 기간"]');
      const was = await days.inputValue();
      await days.fill('61'); await days.blur();
      await ui.goto('#board');
      ui.ok(await ui.count('.toast:has-text("저장하지 않은")') === 1, '떠날 때 알리지 않습니다');
      await ui.goto('#admin?tab=settings');
      ui.ok(await days.inputValue() === '61' && (await ui.text('main')).includes('아직 저장하지 않아'), `고치던 값이 사라졌습니다: ${await days.inputValue()}`);
      await ui.click('main button:has-text("되돌리기")');
      ui.ok(await days.inputValue() === was, '되돌려지지 않았습니다');
    }],
    ['역할은 어디서나 같은 이름이고, 맡은 법인의 조사가 맞다', async (ui) => {
      await ui.goto('#admin?tab=users');
      const main = await ui.text('main');
      ui.ok(main.includes('리스크 관리자') && !/리스크관리실(?![장 ])/.test(main), '역할 이름이 다릅니다');
      ui.ok(/전자과 하위|전자와 하위 \d+곳/.test(main) && !/케미칼와|전자과/.test(main), '조사가 맞지 않습니다');
    }],
    ['작업 기록을 찾고 쪽을 넘긴다', async (ui) => {
      await ui.goto('#admin?tab=audit');
      ui.ok(await ui.count('.ad-day li') > 0, '기록이 없습니다');
      ui.ok((await ui.text('main')).includes('님이'), '문장으로 보이지 않습니다');
      await ui.shot('admin-audit');
      await ui.fill('main .ad-find input', `시험 ${ui.view}`);
      await ui.page.waitForFunction(() => location.hash.includes('q=')); await ui.settle();
      const word = encodeURIComponent(`시험 ${ui.view}`);
      const total = (await get(ui, `/api/audit?q=${word}&page=1&size=30`)).total;
      ui.ok(total > 0 && (await ui.text('h1')).includes(`${total.toLocaleString('ko-KR')}건`), `찾은 수가 다릅니다: ${await ui.text('h1')}, ${total}`);
      await ui.fill('main .ad-find input', '없는말없는말');
      await ui.page.waitForFunction(() => document.querySelector('main').innerText.includes('찾는 기록이 없습니다'));
      await ui.click('main button:has-text("모든 기록 보기")');
      ui.ok(!(await ui.hash).includes('q='), '찾는 말이 지워지지 않았습니다');
      const first = await ui.text('.ad-day li');
      ui.ok(await ui.count('main .pager [aria-label="뒤쪽"]:enabled') === 1, '기록이 한 쪽뿐이라 쪽을 넘겨 볼 수 없습니다');
      await ui.click('main .pager [aria-label="뒤쪽"]');
      ui.ok((await ui.hash).includes('page=2') && await ui.text('.ad-day li') !== first, '쪽이 넘어가지 않았거나 주소에 없습니다');
    }],
    ['감사와 리스크 관리자에게는 볼 수 있는 갈래만 보인다', async (ui) => {
      for (const who of ['황보람', '서민영']) {
        await ui.as(who);
        await ui.goto('#admin?tab=users');
        const main = await ui.text('main');
        ui.ok(await ui.count('main [role=tab]:has-text("사용자")') === 0 && main.includes('작업 기록은'), `${who}에게 사용자 갈래가 보입니다`);
        await ui.goto('#admin?tab=settings');
        ui.ok(await ui.count('main [role=switch], main input, main .btn-primary') === 0, `${who}가 설정을 바꿀 수 있습니다`);
      }
      await ui.shot('admin-viewer');
    }],
    ['법인 담당자는 관리 화면에 들어오지 못한다', async (ui) => {
      await ui.as('백승아');
      await ui.goto('#admin');
      ui.ok(await ui.count('main [role=tab]') === 0, '관리 갈래가 보입니다');
      await ui.goto('#board');
    }],
  ],
};

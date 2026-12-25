// 리스크 라이브러리 점검. 세 폭이 함께 돌아도 부딪히지 않게 폭마다 다른 회사를 고친다.
const TARGET = { wide: ['KR20', '케미칼'], phone: ['KR50', '제약'], dark: ['KR60', '로지스'] };
const get = (ui, path) => (ui.live ? ui.page.evaluate(async (p) => (await fetch(p)).json(), path) : null);
const send = (ui, method, path, body) => ui.page.evaluate(async ([m, p, b]) => (await fetch(p, { method: m, headers: { 'content-type': 'application/json', 'x-requested-with': 'risk-monitor' }, body: b && JSON.stringify(b) })).status, [method, path, body]);
const found = async (ui) => Number(/([\d,]+)개/.exec(await ui.text('.lb-list h2'))[1].replace(/,/g, ''));
const row = (ui) => (ui.phone ? '.lb-list .cards > li' : '.lb-list tbody tr');
const closeAll = async (ui) => { while (await ui.count('dialog[open]')) { await ui.page.keyboard.press('Escape'); await ui.settle(); } };

export default {
  name: '리스크 라이브러리', user: 'risk',
  steps: [
    ['첫 문장과 목록의 수가 API와 같다', async (ui) => {
      await ui.goto('#library');
      const list = await get(ui, '/api/library');
      if (list) {
        const auto = list.filter((r) => r.indicators.length + r.detectors.length).length;
        const h1 = await ui.text('.page-head h1');
        ui.ok(h1.includes(`${list.length}개`) && h1.includes(`${auto}개`), `첫 문장의 수가 다릅니다: ${h1}`);
        ui.ok(await found(ui) === list.length, '목록의 수가 다릅니다');
      }
      await ui.shot('library');
    }],
    ['매트릭스의 칸을 누르면 적힌 수만큼 남고 주소에 남는다', async (ui) => {
      const cell = ui.$('.lb-matrix .heatgrid button.q5').first();
      const n = Number(await cell.innerText());
      await cell.click(); await ui.settle();
      ui.ok(await found(ui) === n, `칸에는 ${n}개인데 목록은 ${await found(ui)}개입니다`);
      const q = new URLSearchParams((await ui.hash).split('?')[1]);
      ui.ok(q.get('chain') && q.get('process'), '조건이 주소에 없습니다');
      ui.ok(await cell.getAttribute('aria-pressed') === 'true', '고른 칸이 표시되지 않습니다');
      await ui.shot('library-cell');
      await cell.click(); await ui.settle();
      ui.ok(!(await ui.hash).includes('chain='), '다시 눌러도 풀리지 않습니다');
    }, 'wide,dark'],
    ['휴대폰에서는 고르는 줄로 좁힌다', async (ui) => {
      ui.ok(!(await ui.$('.lb-matrix').isVisible()), '휴대폰에 매트릭스가 보입니다');
      await ui.$('select[aria-label="업무 프로세스"]').selectOption('P2P'); await ui.settle();
      const list = await get(ui, '/api/library');
      if (list) ui.ok(await found(ui) === list.filter((r) => r.process === 'P2P').length, '업무로 좁힌 수가 다릅니다');
      await ui.$('select[aria-label="업무 프로세스"]').selectOption(''); await ui.settle();
    }, 'phone'],
    ['산업을 고르면 공통을 함께 세고, 공통을 뺄 수 있다', async (ui) => {
      await ui.click('.lb-industry .chip:has-text("건설")');
      const both = await found(ui);
      await ui.click('.lb-industry .check input');
      const only = await found(ui);
      const list = await get(ui, '/api/library');
      if (list) {
        ui.ok(both === list.filter((r) => r.industries.includes('CONST') || r.industries.includes('COMMON')).length, '공통을 포함한 수가 다릅니다');
        ui.ok(only === list.filter((r) => r.industries.includes('CONST')).length, '공통을 뺀 수가 다릅니다');
      }
      ui.ok(only < both, '공통을 빼도 줄지 않습니다');
      await ui.goto('#library');
    }],
    ['찾기와 유형 조건이 함께 걸리고, 없으면 조건을 풀 수 있다', async (ui) => {
      await ui.fill('.lb-narrow input', '계좌');
      await ui.page.waitForFunction(() => location.hash.includes('q='));
      await ui.settle();
      const n = await found(ui);
      ui.ok(n > 0 && n < 30, `'계좌'로 찾은 수가 이상합니다: ${n}`);
      await ui.fill('.lb-narrow input', '세상에없는말');
      await ui.$('.lb-list .empty button').click(); await ui.settle();
      ui.ok(await found(ui) > 100, '조건이 풀리지 않았습니다');
      ui.ok(await ui.$('.lb-narrow input').inputValue() === '', '찾기 칸이 비지 않았습니다');
    }],
    ['상세를 열고 뒤로 가면 목록의 조건과 쪽이 그대로다', async (ui) => {
      await ui.goto('#library?type=부정&page=2');
      const first = await ui.text(`${row(ui)} >> nth=0 >> strong`);
      await ui.$(row(ui)).first().locator('strong').first().click(); await ui.settle();
      ui.ok((await ui.text('dialog[open] h2')) === first, '다른 리스크가 열렸습니다');
      ui.ok(await ui.count('dialog[open] .pl-controls li') > 0, '통제가 없습니다');
      await ui.shot('library-detail');
      await ui.page.goBack(); await ui.settle();
      ui.ok(!(await ui.count('dialog[open]')) && (await ui.hash).includes('page=2'), '뒤로 가기로 창만 닫히지 않습니다');
      ui.ok(await ui.text(`${row(ui)} >> nth=0 >> strong`) === first, '목록이 달라졌습니다');
    }],
    ['고르는 칸은 네모 밖을 눌러도 상세가 열리지 않고, 고른 것은 다른 화면에 다녀와도 남는다', async (ui) => {
      await ui.goto('#library');
      const cell = ui.$('.lb-list tbody td.pick').nth(1);
      const { height } = await cell.boundingBox();
      await cell.click({ position: { x: 3, y: height - 4 } }); await ui.settle();
      ui.ok(!await ui.count('dialog[open]') && (await ui.text('.lb-bar')).includes('1개를 골랐습니다'), '칸의 모서리를 눌렀더니 골라지지 않거나 상세가 열립니다');
      await ui.goto('#board'); await ui.goto('#library');
      ui.ok(await ui.count('.lb-bar') === 1 && (await ui.text('.lb-bar')).includes('1개를 골랐습니다'), '다른 화면에 다녀왔더니 고른 것이 사라졌습니다');
      // 조건을 바꿔 가며 고를 수 있게 담을 회사가 같으면 남긴다
      await ui.goto('#library?type=부정');
      ui.ok((await ui.text('.lb-bar')).includes('1개를 골랐습니다'), '조건을 바꿨더니 고른 것이 사라졌습니다');
      await ui.goto('#library');
      await cell.click({ position: { x: 3, y: 4 } }); await ui.settle();
      ui.ok(await ui.count('.lb-bar') === 0, '다시 눌러도 풀리지 않습니다');
    }, 'wide,dark'],
    ['번호 주소로 바로 열리고, 없는 번호는 알려 준다', async (ui) => {
      await ui.goto('#library-R-CMP-03');
      ui.ok((await ui.text('dialog[open] h2')).includes('특수관계자'), '번호로 열리지 않습니다');
      ui.ok((await ui.$('dialog[open] .pl-links a').first().getAttribute('href')) === '#kri-CMP-03', '지표로 가는 주소가 다릅니다');
      await ui.click('dialog[open] [aria-label="닫기"]');
      ui.ok((await ui.hash).replace(/\?.*/, '') === '#library', '닫아도 번호가 주소에 남습니다');
      await ui.goto('#library-R-NONE-99');
      ui.ok((await ui.text('dialog[open] h2')).includes('없습니다'), '없는 번호를 알리지 않습니다');
      await closeAll(ui);
    }],
    ['여러 건을 골라 회사 Pool에 담고, 다시 보면 담김으로 보인다', async (ui) => {
      const [code, name] = TARGET[ui.view];
      await ui.goto(`#library?to=${code}&is=new`);
      const boxes = ui.$(`${row(ui)} input[type=checkbox]`);
      const names = [await ui.text(`${row(ui)} >> nth=0 >> strong`), await ui.text(`${row(ui)} >> nth=1 >> strong`)];
      await boxes.nth(0).check(); await boxes.nth(1).check();
      ui.ok((await ui.text('.lb-bar')).includes('2개를 골랐습니다'), '고른 수가 보이지 않습니다');
      await ui.shot('library-pick');
      await ui.click('.lb-bar .btn-primary');
      await ui.page.waitForSelector('.lb-bar', { state: 'detached' });
      await closeAll(ui);
      const list = await get(ui, '/api/library');
      if (list) {
        const ids = names.map((n) => list.find((r) => r.name === n).id);
        const on = (await get(ui, `/api/pool/${code}`)).items.filter((x) => ids.includes(x.risk.id) && x.status === '적용');
        ui.ok(on.length === 2, 'Pool에 담기지 않았습니다');
        await ui.goto(`#library?to=${code}&q=${encodeURIComponent(names[0])}`);
        await ui.page.waitForFunction((n) => document.querySelector('.lb-list')?.innerText.includes(`${n}에 담김`), name);
        ui.ok(await send(ui, 'DELETE', `/api/pool/${code}`, { riskIds: ids }) === 200, '되돌리지 못했습니다');
      }
    }],
    ['직접 만들 때 틀린 칸 옆에 까닭이 나오고, 만들고 고치고 지울 수 있다', async (ui) => {
      const name = `점검용 리스크 ${ui.view} ${Date.now() % 100000}`;
      await ui.goto('#library');
      await ui.click('.page-head button:has-text("직접 만들기")');
      await ui.click('dialog[open] .btn-primary');
      ui.ok(await ui.count('dialog[open] .field-bad') >= 5, '빈 칸의 오류가 보이지 않습니다');
      await ui.shot('library-new');
      const f = (label) => ui.page.locator('dialog[open]').getByLabel(label, { exact: true });
      await f('이름').fill('의료인과 판촉 대행업체를 통한 리베이트');
      await f('설명').fill('점검할 때 만든 항목으로, 확인이 끝나면 바로 지웁니다.');
      await f('업무 프로세스').selectOption('CTR');
      await ui.click('dialog[open] .chips[aria-label="밸류체인 단계"] .chip');
      await f('원인').fill('첫 번째 원인\n두 번째 원인');
      await f('영향').first().fill('첫 번째 영향').catch(async () => { await ui.$('dialog[open] textarea').nth(2).fill('첫 번째 영향'); });
      await ui.click('dialog[open] button:has-text("통제 더하기")');
      await f('통제 1').fill('두 사람이 함께 확인한다');
      await f('이을 지표').selectOption({ index: 1 });
      await ui.click('dialog[open] .btn-primary');
      ui.ok((await ui.text('dialog[open] .field-bad')).includes('같은 이름'), '같은 이름을 이름 칸에서 알리지 않습니다');
      await f('이름').fill(name);
      await ui.click('dialog[open] .btn-primary');
      await ui.page.waitForFunction((n) => document.querySelector('dialog[open] h2')?.textContent === n, name);
      ui.ok(await ui.count('dialog[open] .pl-links a') === 1, '이은 지표가 보이지 않습니다');
      await ui.click('dialog[open] button:has-text("고치기")');
      await ui.page.locator('dialog[open]').last().getByLabel('이름', { exact: true }).fill(`${name} 고침`);
      await ui.click('dialog[open] button:has-text("고친 내용 저장")');
      await ui.page.waitForFunction((n) => document.querySelector('dialog[open] h2')?.textContent === n, `${name} 고침`);
      await ui.click('dialog[open] .lb-own [aria-haspopup=menu]');
      await ui.click('dialog[open] [role=menuitem]:has-text("지우기")');
      await ui.click('dialog[open] .btn-danger');
      await ui.page.waitForFunction(() => !document.querySelector('dialog[open]'));
      await ui.settle();
      const list = await get(ui, '/api/library');
      if (list) ui.ok(!list.some((r) => r.name.startsWith(name)), '지워지지 않았습니다');
    }],
    ['법인 담당자는 담을 수 있지만 만들 수는 없다', async (ui) => {
      await ui.as('백승아');
      await ui.goto('#library-R-P2P-01');
      ui.ok(await ui.count('.page-head button') === 0, '만들기 버튼이 보입니다');
      ui.ok(await ui.count('dialog[open] .lb-own') === 0, '고치기가 보입니다');
      ui.ok(await ui.count('dialog[open] .lb-addone') === 1, '담기가 없습니다');
      await closeAll(ui);
    }],
    ['감사팀에게는 고르는 칸과 담기 버튼이 없다', async (ui) => {
      await ui.as('황보람');
      await ui.goto('#library-R-P2P-01');
      ui.ok(await ui.count('dialog[open] .dlg-foot') === 0, '담기가 보입니다');
      await closeAll(ui);
      ui.ok(await ui.count('.lb-list input[type=checkbox]') === 0, '고르는 칸이 보입니다');
      await ui.shot('library-audit');
      await ui.as('서민영');
    }],
  ],
};

// 내 대시보드 점검: 만들기, 이름 붙이기, 고치기(순서, 크기, 더하기, 빼기, 공유), 그만두기, 복사, 틀린 위젯, 권한
const api = (ui, path, init) => ui.page.evaluate(async ([p, i]) => { const r = await fetch(p, { ...i, headers: { 'x-requested-with': 'risk-monitor', 'content-type': 'application/json' } }); return r.ok ? r.json() : { status: r.status }; }, [path, init]);
const live = (ui) => ui.live;
const idOf = async (ui) => (await ui.hash).slice(8).split('?')[0];
const titles = (ui) => ui.$('.bo-w header h2').allInnerTexts();
const drafts = (ui) => ui.$('.bo-tools > input').evaluateAll((l) => l.map((x) => x.value));
const edit = (ui) => ui.click('.page-head button:has-text("고치기")');
const save = (ui) => ui.click('.bo-fix .btn-primary:has-text("저장")');
let mine = '';

export default {
  name: '내 대시보드', user: 'risk',
  steps: [
    ['공유된 대시보드의 숫자가 API와 같다', async (ui) => {
      await ui.goto('#boards');
      await ui.shot('boards');
      await ui.click('a:has-text("그룹 경영진 보기")');
      ui.ok(await ui.count('.bo-w') === 8, '위젯이 8개가 아닙니다');
      ui.ok(await ui.count('button:has-text("고치기")') === 0, '남의 대시보드에 고치기가 있습니다');
      if (live(ui)) {
        const id = await idOf(ui);
        const [b, d] = [(await api(ui, '/api/boards')).find((x) => x.id === id), await api(ui, `/api/boards/${id}/data?scope=ALL`)];
        const n = d[b.widgets[0].id].result.rows[0][0];
        ui.ok((await ui.text('.bo-num strong')) === `${n.toLocaleString('ko-KR')}건`, '첫 숫자가 API와 다릅니다');
      }
      await ui.shot('board-shared');
    }],
    ['위젯을 표로 보고, SQL을 보고, 엑셀로 받고, 질문으로 잇는다', async (ui) => {
      const at = await ui.hash;
      const w = '.bo-w:has(h2:text-is("법인별 영업이익률"))';
      await ui.click(`${w} [aria-label$="메뉴"]`);
      await ui.click('[role=menuitem]:has-text("표로 보기")');
      ui.ok(await ui.count(`${w} table`) === 1 && await ui.count(`${w} .hbars`) === 0, '표로 바뀌지 않았습니다');
      await ui.click(`${w} [aria-label$="메뉴"]`);
      const [f] = await Promise.all([ui.page.waitForEvent('download'), ui.$('[role=menuitem]:has-text("엑셀로 받기")').click()]);
      ui.ok(f.suggestedFilename() === '법인별 영업이익률.xlsx', `파일 이름: ${f.suggestedFilename()}`);
      await ui.click(`${w} [aria-label$="메뉴"]`);
      ui.ok(await ui.count('[role=menuitem]:has-text("빼기")') === 0, '남의 위젯에 빼기가 있습니다');
      await ui.click('[role=menuitem]:has-text("SQL 보기")');
      ui.ok((await ui.text('dialog[open] code')).startsWith('SELECT'), 'SQL이 없습니다');
      await ui.click('dialog[open] [aria-label="닫기"]');
      await ui.click(`${w} [aria-label$="메뉴"]`);
      await ui.click('[role=menuitem]:has-text("이어서 질문하기")');
      await ui.page.waitForSelector('.ak-by'); await ui.settle();
      ui.ok((await ui.hash).startsWith('#ask') && (await ui.text('main h1')).includes('법인별 영업이익률') && await ui.count('.ak-data') === 1, `위젯의 질문에 답하지 못합니다: ${await ui.text('main')}`);
      await ui.goto(at);
      if (!live(ui)) return;
      // 물을 말이 없는 위젯은 답하지 못할 질문으로 보내지 않는다
      const { widgets } = (await api(ui, '/api/boards')).find((x) => at.includes(x.id));
      for (const [i, { title, question }] of widgets.entries()) {
        await ui.$('.bo-w').nth(i).locator('[aria-label$="메뉴"]').click();
        ui.ok(await ui.count('[role=menuitem]:has-text("이어서 질문하기")') === (question ? 1 : 0), `${title}: 물을 말(${question})과 메뉴가 다릅니다`);
        await ui.page.keyboard.press('Escape');
      }
    }],
    ['목표를 말하면 위젯이 하나씩 놓이고, 이름을 붙여 저장한다', async (ui) => {
      await ui.goto('#boards');
      await ui.click('.bo-try button >> nth=1');
      await ui.$('.ag-goal .btn-primary').click();
      await ui.$('.bo-build .bo-w header').nth(1).waitFor();
      ui.ok(await ui.count('.bo-build .bo-w header') < 5, '위젯이 한꺼번에 놓였습니다');
      await ui.shot('boards-build');
      await ui.click('button:has-text("바로 완성본 보기")');
      await ui.page.waitForFunction(() => location.hash.includes('made=1'), undefined, { timeout: 20_000 });
      await ui.settle();
      const n = await ui.count('.bo-w');
      ui.ok(n >= 4 && n <= 8, `위젯이 ${n}개입니다`);
      await ui.fill('.bo-name input', `점검 ${ui.view}`);
      await ui.click('.bo-name .btn-primary');
      ui.ok((await ui.text('h1')).startsWith(`점검 ${ui.view}`) && await ui.count('.bo-name') === 0, '이름이 바뀌지 않았습니다');
      mine = await idOf(ui);
      await ui.shot('board-made');
    }],
    ['순서와 크기와 제목을 바꾸고 위젯을 더해 저장하면 그대로 남는다', async (ui) => {
      await edit(ui);
      const before = await drafts(ui);
      await ui.click(`[aria-label="${before[0]} 뒤로"]`);
      ui.ok((await drafts(ui))[1] === before[0], '순서가 바뀌지 않았습니다');
      if (!ui.phone) {
        // 사람처럼 여러 번에 나누어 움직인다. 한 번에 건너뛰면 지나가는 카드에서 생기는 문제를 놓친다
        const from = await drafts(ui);
        await ui.$('.bo-w').nth(2).scrollIntoViewIfNeeded();
        const [g, t] = [await ui.$('.bo-grip').first().boundingBox(), await ui.$('.bo-w').nth(2).boundingBox()];
        await ui.page.mouse.move(g.x + 8, g.y + 8);
        await ui.page.mouse.down();
        await ui.page.mouse.move(t.x + 60, t.y + 90, { steps: 14 });
        await ui.page.waitForTimeout(80);
        ui.ok(await ui.count('.bo-over') === 1, '놓을 자리 표시가 없습니다');
        await ui.page.mouse.up();
        await ui.settle();
        ui.ok((await drafts(ui)).join() === [from[1], from[2], from[0], ...from.slice(3)].join(), '끌어서 셋째 자리로 옮겨지지 않았습니다');
        ui.ok(await ui.count('.bo-drag, .bo-over') === 0, '끌기 표시가 남았습니다');
        await ui.$('.bo-grip').nth(1).focus();
        const was = await drafts(ui);
        await ui.page.keyboard.press('ArrowUp');
        ui.ok((await drafts(ui))[0] === was[1], '키보드로 옮겨지지 않았습니다');
      }
      await ui.$('.bo-tools > input').first().fill('제목을 고친 위젯');
      await ui.$('.bo-tools .seg').first().locator('button:has-text("넓게")').click();
      await ui.click('button:has-text("위젯 더하기")');
      await ui.fill('dialog[open] input', '해외법인 위험도');
      await ui.click('[aria-label="해외법인 위험도 담기"]');
      ui.ok(await ui.count('dialog[open] .tag:has-text("담음")') === 1, '담은 표시가 없습니다');
      await ui.click('dialog[open] .dlg-foot .btn');
      await ui.$('.bo-w').last().locator('.chart, .hbars').first().waitFor();
      await ui.shot('board-edit');
      const want = await drafts(ui);
      await save(ui);
      ui.ok(JSON.stringify(await titles(ui)) === JSON.stringify(want), '저장한 순서와 다릅니다');
      ui.ok(want[0] === '제목을 고친 위젯' && want.at(-1) === '해외법인 위험도', want.join());
      if (live(ui)) { const b = (await api(ui, '/api/boards')).find((x) => x.id === mine); ui.ok(b.widgets[0].size === 'l' && b.widgets.map((w) => w.title).join() === want.join(), '서버의 내용과 다릅니다'); }
    }],
    ['고치다 다른 화면에 다녀와도 남고, 그만두면 처음대로 돌아간다', async (ui) => {
      const was = await titles(ui);
      const other = live(ui) && await api(ui, '/api/boards', { method: 'POST', body: JSON.stringify({ name: `다른 판 ${ui.view}`, widgets: [{ id: '', title: '건수', sql: 'SELECT count(*) AS 건수 FROM risk_alerts', chart: { type: 'number', y: ['건수'] }, size: 's' }] }) });
      if (other) { await ui.page.reload(); await ui.page.waitForSelector('.bo-w'); await ui.settle(); }
      await edit(ui);
      await ui.click(`[aria-label="${was[1]} 빼기"]`);
      ui.ok(await ui.count('.bo-w') === was.length - 1, '빠지지 않았습니다');
      await ui.goto('#boards');
      if (other) {
        // 다른 대시보드를 고쳐도 서로 지우지 않는다
        await ui.goto(`#boards-${other.id}`); await edit(ui); await ui.fill('.bo-set input', '고치던 이름');
        await ui.goto(`#boards-${mine}`); await ui.goto(`#boards-${other.id}`);
        await ui.click('.notice button:has-text("이어서 고치기")');
        ui.ok(await ui.$('.bo-set input').first().inputValue() === '고치던 이름', '다른 대시보드에서 고치던 내용이 사라졌습니다');
        await ui.click('.bo-fix .btn:has-text("그만두기")'); await ui.click('dialog[open] .btn-danger');
        await api(ui, `/api/boards/${other.id}`, { method: 'DELETE' });
      }
      await ui.goto(`#boards-${mine}`);
      await ui.click('.notice button:has-text("이어서 고치기")');
      ui.ok(await ui.count('.bo-w') === was.length - 1, '고치던 내용이 사라졌습니다');
      await ui.click('.bo-fix .btn:has-text("그만두기")');
      await ui.click('dialog[open] .btn-danger');
      ui.ok((await titles(ui)).join() === was.join(), '처음대로 돌아가지 않았습니다');
    }],
    ['버리기를 묻는 창에서 Enter를 눌러도 버려지지 않는다', async (ui) => {
      const was = await titles(ui);
      await edit(ui);
      await ui.click(`[aria-label="${was[1]} 빼기"]`);
      await ui.click('.bo-fix .btn:has-text("그만두기")');
      ui.ok(await ui.page.evaluate(() => document.activeElement?.textContent) === '계속 고치기', '버리기에 초점이 있습니다');
      await ui.page.keyboard.press('Enter'); await ui.settle();
      ui.ok(await ui.count('.bo-fix') === 1 && await ui.count('.bo-w') === was.length - 1, 'Enter로 고친 것이 버려졌습니다');
      await ui.click('.bo-fix .btn:has-text("그만두기")'); await ui.click('dialog[open] .btn-danger');
      ui.ok((await titles(ui)).join() === was.join(), '처음대로 돌아가지 않았습니다');
      if (!ui.phone) ui.ok(await ui.page.evaluate(() => document.activeElement?.textContent) === '고치기', '고치기 버튼으로 돌아오지 않았습니다');
    }],
    ['큰 숫자가 칸을 넘지 않고, 격자는 업무 이름을 하나도 빼지 않는다', async (ui) => {
      const at = await ui.hash;
      await ui.goto('#boards');
      await ui.click('.bo-item:has-text("그룹 경영진 보기")');
      await ui.$('.heatgrid').waitFor();
      const heads = await ui.$('.heatgrid thead th').evaluateAll((l) => l.map((e) => [e.innerText.trim(), e.getAttribute('aria-label')]));
      ui.ok(heads.length > 8 && heads.every(([t, a]) => t && a), `이름이 빠진 업무가 있습니다: ${JSON.stringify(heads)}`);
      ui.ok(await ui.$('.bo-num strong').evaluateAll((l) => l.every((e) => e.scrollWidth <= e.clientWidth + 1)), '숫자가 칸을 넘습니다');
      await ui.goto(at);
    }],
    ['위험도 격자는 상황판과 같은 차례와 단계 색이고, 자판으로 칸의 값을 읽는다', async (ui) => {
      await ui.goto('#board');
      // 상황판의 머리글은 줄여 적고 온 이름을 title에 둔다
      const names = (sel) => ui.$(sel).evaluateAll((l) => l.map((e) => (e.getAttribute('aria-label') ?? (e.title.split(':')[0] || e.innerText)).trim()));
      const [cols, rows] = [await names('.bd-heat thead th'), await names('.bd-heat tbody tr:not(.bd-group) > th')];
      await ui.goto('#boards');
      await ui.click('.bo-item:has-text("그룹 경영진 보기")');
      const grid = '.bo-w:has(.heatgrid-box)';
      await ui.$(`${grid} td button`).first().waitFor();
      for (const [what, got, want] of [['업무', await names(`${grid} thead th`), cols], ['법인', await names(`${grid} tbody th`), rows]]) {
        const at = got.map((n) => want.findIndex((w) => w.startsWith(n)));
        ui.ok(got.length > 5 && at.every((i, k) => i >= 0 && (!k || i > at[k - 1])), `${what} 차례가 상황판과 다릅니다: ${got.join(', ')} / ${want.join(', ')}`);
      }
      // 20, 45, 70점에서 단계가 바뀐다. 칸에 점수를 적고, 색이 무엇인지 범례로 알린다
      const cells = await ui.$(`${grid} td button`).evaluateAll((l) => l.map((e) => [e.innerText.trim(), /lv-(\d)/.exec(e.className)?.[1] ?? null, e.getAttribute('aria-label')]));
      const odd = cells.filter(([n, lv]) => (n ? Number(lv) !== [20, 45, 70].filter((c) => Number(n) >= c).length : lv !== null));
      ui.ok(cells.filter(([n]) => n).length > 20 && !odd.length, `점수와 단계 색이 다릅니다: ${JSON.stringify(odd.slice(0, 4))}`);
      const key = await ui.text(`${grid} .hg-key`);
      ui.ok(['위험', '경고', '주의', '정상'].every((w) => key.includes(w)), `범례가 없습니다: ${key}`);
      // 탭 한 번에 들어와 화살표로 옮긴다
      ui.ok(await ui.count(`${grid} td button[tabindex="0"]`) === 1, '탭 자리가 하나가 아닙니다');
      await ui.$(`${grid} td button[tabindex="0"]`).focus();
      const now = () => ui.page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');
      const a = await now(); await ui.page.keyboard.press('ArrowRight'); const b = await now(); await ui.page.keyboard.press('ArrowDown'); const c = await now();
      ui.ok(new Set([a, b, c]).size === 3 && [a, b, c].every((t) => /점 |없음/.test(t)), `화살표로 옮겨지지 않거나 값이 없습니다: ${[a, b, c].join(' / ')}`);
      ui.ok(await ui.count('.tip') === 1, '초점이 간 칸의 값이 보이지 않습니다');
      await ui.shot('board-heat');
    }],
    ['표의 알림 번호를 누르면 그 알림이 열리고, 돌아오면 보던 대시보드다', async (ui) => {
      await ui.goto(`#boards-${mine}`);
      await edit(ui);
      await ui.click('button:has-text("위젯 더하기")');
      await ui.fill('dialog[open] input', '먼저 볼 알림');
      await ui.click('[aria-label="먼저 볼 알림 담기"]');
      await ui.click('dialog[open] .dlg-foot .btn');
      await save(ui);
      const link = ui.$('.bo-w:has(h2:text-is("먼저 볼 알림")) a[href^="#alert-"]').first();
      const id = (await link.innerText()).trim();
      ui.ok(/^A-\d+$/.test(id), `번호가 아닙니다: ${id}`);
      const { width, height } = await link.boundingBox();
      ui.ok(width >= 24 && height >= 24, `누르는 자리가 ${width}x${height}px입니다`);
      await link.click(); await ui.settle();
      ui.ok(await ui.hash === `#alert-${id}` && await ui.count('.al-lead') === 1, `알림이 열리지 않습니다: ${await ui.hash}`);
      await ui.page.goBack(); await ui.settle();
      ui.ok((await ui.hash).startsWith(`#boards-${mine}`), '보던 대시보드로 돌아오지 않습니다');
    }],
    ['제목이 빈 위젯이 있으면 저장하지 않고 그 칸으로 데려간다', async (ui) => {
      const was = await titles(ui);
      await edit(ui);
      await ui.$('.bo-tools > input').nth(2).fill('');
      await ui.page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await ui.blocked('.bo-fix .btn-primary:has-text("저장")', '제목', 1);
      await ui.click('.bo-fix .btn:has-text("그만두기")'); await ui.click('dialog[open] .btn-danger');
      ui.ok((await titles(ui)).join() === was.join(), '빈 제목이 저장됐습니다');
    }],
    ['공유하면 다른 사람에게 보이고, 그 사람은 고칠 수 없고 복사할 수 있다', async (ui) => {
      await edit(ui);
      await ui.click('.bo-set [role=switch]');
      await save(ui);
      await ui.as('백승아');
      await ui.goto(`#boards-${mine}`);
      ui.ok(await ui.count('button:has-text("고치기")') === 0 && await ui.count('.bo-w') > 4, '남의 대시보드를 고칠 수 있거나 보이지 않습니다');
      ui.ok(!(await ui.text('main')).includes('리테일'), '맡지 않은 법인의 자료가 보입니다');
      await ui.click('button:has-text("복사해서 쓰기")');
      ui.ok((await ui.text('h1')).includes('사본') && await ui.count('button:has-text("고치기")') === 1, '복사한 것이 내 것이 아닙니다');
      await ui.click('[aria-label="대시보드 메뉴"]');
      await ui.click('[role=menuitem]:has-text("대시보드 지우기")');
      await ui.click('dialog[open] .btn-danger');
      ui.ok(await ui.hash === '#boards', '목록으로 가지 않았습니다');
      await ui.as('서민영');
    }],
    ['위젯 하나가 틀려도 나머지는 보이고 까닭과 할 일을 알린다', async (ui) => {
      if (!live(ui)) return;
      await ui.page.route('**/api/boards/*/data*', async (r) => { const res = await r.fetch(); const d = await res.json(); d[Object.keys(d)[1]] = { error: 'amount_kr 열이 없습니다. 데이터 사전에서 열 이름을 확인해 주세요.' }; await r.fulfill({ response: res, json: d }); });
      await ui.goto('#boards');
      await ui.page.reload();
      await ui.goto(`#boards-${mine}`);
      await ui.$('.bo-bad').waitFor();
      ui.ok(await ui.count('.bo-bad') === 1 && (await ui.text('.bo-bad')).includes('열이 없습니다'), '틀린 위젯의 안내가 없습니다');
      ui.ok(await ui.count('.bo-w .chart, .bo-w .hbars, .bo-num, .bo-w table') >= 3, '나머지 위젯이 보이지 않습니다');
      await ui.shot('board-error');
      await ui.page.unroute('**/api/boards/*/data*');
      await ui.click('.bo-bad button:has-text("다시 읽기")');
      ui.ok(await ui.count('.bo-bad') === 0, '다시 읽어도 그대로입니다');
    }],
    ['위젯을 바로 빼고, 대시보드를 지우면 사라진다', async (ui) => {
      await ui.goto(`#boards-${mine}`);
      const n = await ui.count('.bo-w');
      await ui.$('.bo-w').last().locator('[aria-label$="메뉴"]').click();
      await ui.click('[role=menuitem]:has-text("빼기")');
      await ui.click('dialog[open] .btn-danger');
      ui.ok(await ui.count('.bo-w') === n - 1, '빠지지 않았습니다');
      await ui.click('[aria-label="대시보드 메뉴"]');
      await ui.click('[role=menuitem]:has-text("대시보드 지우기")');
      await ui.click('dialog[open] .btn-danger');
      await ui.goto(`#boards-${mine}`);
      ui.ok((await ui.text('main')).includes('볼 수 없습니다'), '지운 대시보드의 안내가 없습니다');
    }],
    ['빈 대시보드는 다음에 할 일을 알려 준다', async (ui) => {
      await ui.goto('#boards');
      await ui.click('button:has-text("빈 대시보드 만들기")');
      ui.ok(await ui.count('dialog[open] .bo-topic') === 10, '준비된 위젯 주제가 10개가 아닙니다');
      await ui.click('dialog[open] .dlg-foot .btn');
      await ui.click('.bo-fix .btn:has-text("그만두기")');
      ui.ok((await ui.text('.empty')).includes('위젯'), '빈 안내가 없습니다');
      await ui.shot('board-blank');
      await ui.click('[aria-label="대시보드 메뉴"]');
      await ui.click('[role=menuitem]:has-text("대시보드 지우기")');
      await ui.click('dialog[open] .btn-danger');
    }],
    ['자료가 없는 법인을 골라도 화면이 깨지지 않는다', async (ui) => {
      if (!live(ui)) return;
      await ui.scope('IN14');
      await ui.goto('#boards');
      await ui.click('a:has-text("전자 계열 재고와 채권")');
      ui.ok((await ui.text('main')).includes('보일 자료가 없습니다'), '자료 없음 안내가 없습니다');
      ui.ok(await ui.count('.bo-num') === 0 && (await ui.text('.notice-warn')).includes('시작하지 않은'), '자료가 없는데 0원으로 보입니다');
      await ui.shot('board-nodata');
      await ui.scope('ALL');
    }],
  ],
};

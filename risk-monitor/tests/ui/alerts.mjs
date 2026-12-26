// 리스크 알림 점검. 세 폭이 함께 돌아도 부딪히지 않게 폭마다 다른 회사를 보고, 고칠 알림은 직접 등록해 쓴다.
const HOME = { wide: ['KR20', '케미칼'], phone: ['KR50', '제약'], dark: ['KR60', '로지스'] };
const http = (ui) => ui.live;
const get = (ui, path) => (http(ui) ? ui.page.evaluate(async (p) => (await fetch(p)).json(), path) : null);
const post = (ui, path, body) => ui.page.evaluate(async ([p, b]) => { const r = await fetch(p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'risk-monitor' }, body: JSON.stringify(b) }); return { status: r.status, ...(await r.json()) }; }, [path, body]);
const make = async (ui, entity, title, more = {}) => (await post(ui, '/api/alerts', { entity_code: entity, process: 'P2P', severity: 3, title, summary: '점검하려고 만든 알림입니다.', amount_krw: 12_000_000, party: '시험 거래처', ...more })).alert.alert_id;
const row = (ui) => (ui.phone ? '.al-list .cards > li' : '.al-list tbody tr');
const num = (s) => Number(s.replace(/[^\d]/g, ''));
const tab = async (ui, name) => num((await ui.text(`.al-list .tabs button:has-text("${name}")`)).replace(name, ''));
const now = async (ui) => (await get(ui, `/api/alerts/${(await ui.hash).slice(7)}`));
/** 처리 면. 휴대폰은 아래 버튼을 눌러 연다 */
const panel = async (ui) => { if (ui.phone && !(await ui.count('dialog[open] .al-act'))) await ui.click('.al-dock .btn:last-child'); };
const move = async (ui, name) => { await panel(ui); await ui.click(`.al-moves .btn:has-text("${name}")`); };
const until = (ui, fn, arg) => ui.page.waitForFunction(fn, arg, { timeout: 10_000 });
const stateIs = (ui, s) => until(ui, (x) => [...document.querySelectorAll('.al-state .tag')].some((e) => e.textContent.startsWith(x)), s);
const shut = async (ui) => { while (await ui.count('dialog[open]')) { await ui.page.keyboard.press('Escape'); await ui.settle(); } };
const focused = (ui) => ui.page.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName} ${e.getAttribute('aria-label') ?? e.labels?.[0]?.innerText ?? e.textContent?.trim().slice(0, 40) ?? ''}` : '없음'; });

export default {
  name: '리스크 알림', user: 'risk',
  steps: [
    ['첫 문장과 상태별 건수가 API와 같다', async (ui) => {
      await ui.scope(HOME[ui.view][0]);
      await ui.goto('#alerts');
      const d = await get(ui, `/api/alerts?scope=${HOME[ui.view][0]}&status=open&size=200`);
      if (d) {
        const today = (await get(ui, '/api/session')).today;
        const late = d.rows.filter((a) => a.due_date && a.due_date < today).length;
        if (late) await until(ui, () => /기한이 지났습니다/.test(document.querySelector('.page-head h1').innerText));
        const h1 = await ui.text('.page-head h1');
        ui.ok(h1.includes(`${d.total}건`) && (!late || h1.includes(late === d.total ? '모두' : `${late}건`)), `첫 문장의 수가 다릅니다(${d.total}, ${late}): ${h1}`);
        ui.ok(await tab(ui, '진행 중') === d.total, '진행 중 건수가 다릅니다');
        for (const s of ['신규', '확인중', '소명요청', '조치중', '종결']) ui.ok(await tab(ui, s) === (d.facets.status[s] ?? 0), `${s} 건수가 다릅니다`);
      }
      ui.ok(await ui.count('.al .circle') <= 1, '동그라미는 하나까지입니다');
      await ui.shot('alerts');
    }],
    ['조건으로 좁히면 주소와 조각에 남고, 다시 읽어도 그대로이며, 모두 지울 수 있다', async (ui) => {
      const before = await tab(ui, '진행 중');
      if (ui.phone) {
        await ui.click('.al-bar .btn:has-text("거르기")');
        await ui.click('dialog[open] .chip:has-text("위험")');
        await ui.shot('alerts-filter');
        await ui.click('dialog[open] .btn-primary');
      } else {
        await ui.click('.al-drop:has-text("심각도")');
        await ui.click('.al-multi label:has-text("위험")');
        await ui.shot('alerts-filter');
        await ui.page.keyboard.press('Escape'); await ui.settle();
      }
      ui.ok((await ui.hash).includes('severity=4'), '조건이 주소에 없습니다');
      const n = await tab(ui, '진행 중');
      const d = await get(ui, `/api/alerts?scope=${HOME[ui.view][0]}&status=open&severity=4`);
      if (d) ui.ok(n === d.total, `좁힌 건수가 다릅니다: ${n}, ${d.total}`);
      ui.ok(n < before && await ui.count('.al-picked .chip') === 1, '좁혀지지 않았습니다');
      await ui.page.reload(); await ui.page.waitForSelector('.al-list'); await ui.settle();
      ui.ok(await ui.count('.al-picked .chip:has-text("위험")') === 1, '다시 읽으면 조건이 사라집니다');
      await ui.click('.al-picked .btn:has-text("모두 지우기")');
      ui.ok(await tab(ui, '진행 중') === before && !(await ui.hash).includes('severity'), '조건이 지워지지 않았습니다');
    }],
    ['글자로 찾고, 없으면 조건을 지우게 안내한다', async (ui) => {
      await ui.fill('.al-bar input', '없을이름없을이름');
      await ui.page.waitForSelector('.al-list >> text=조건에 맞는 알림이 없습니다'); await ui.settle();
      await ui.shot('alerts-none');
      await ui.click('.al-list .btn:has-text("조건 모두 지우기")');
      ui.ok(await ui.$('.al-bar input').inputValue() === '' && await ui.count(row(ui)) > 0, '찾기 칸이 비지 않았습니다');
    }],
    ['금액이 큰 순서로 줄을 세운다', async (ui) => {
      await ui.$('.al-bar select').selectOption('amount'); await ui.settle();
      const d = await get(ui, `/api/alerts?scope=${HOME[ui.view][0]}&status=open&sort=amount`);
      if (d) ui.ok((await ui.text(`${row(ui)} .al-title`)) === d.rows[0].title, '맨 위 알림이 다릅니다');
      await ui.$('.al-bar select').selectOption('priority'); await ui.settle();
    }],
    ['담당자로 좁힌다', async (ui) => {
      await ui.scope('ALL'); await ui.goto('#alerts');
      if (ui.phone) await ui.click('.al-mine');
      else { await ui.click('.al-drop:has-text("담당자")'); const n = num(await ui.text('.al-people button:has-text("나 (") b')); await ui.click('.al-people button:has-text("나 (")'); ui.ok(await tab(ui, '진행 중') === n, '담당자 건수가 좁힌 수와 다릅니다'); }
      ui.ok((await ui.hash).includes('assignee=me') && (await ui.text('.page-head h1')).includes('내가 맡은'), '내 담당으로 좁혀지지 않았습니다');
      await ui.click('.al-picked .chip');
    }],
    ['보던 쪽이 없어지면 남은 것의 마지막 쪽을 보이고, 다 처리했다고 하지 않는다', async (ui) => {
      await ui.goto('#alerts?status=all'); await ui.click('.pager [aria-label="뒤쪽"]');
      await ui.click('.scope-btn'); await ui.click(`.scope-tree button:has-text("${HOME[ui.view][1]}")`);
      ui.ok(!(await ui.hash).includes('page=') && await ui.count(row(ui)) > 0, `법인을 바꿨더니 첫 쪽이 아닙니다: ${await ui.hash}`);
      await ui.scope('ALL');
      // 뒤쪽을 보다가 여러 건을 종결해 그 쪽이 없어진 것과 같다
      for (const [hash, line] of [['#alerts?status=open', row(ui)], ['#cards?flag=all', ui.phone ? '.cd-list .cards > li' : '.cd-list tbody tr'], ['#docs?kind=', ui.phone ? '.dc-list .cards > li' : '.dc-list tbody tr'], ['#admin?tab=audit', '.ad-day li']]) {
        await ui.goto(`${hash}&page=999`);
        await until(ui, () => !location.hash.includes('page=999')); await ui.settle();
        ui.ok(await ui.count(line) > 0 && !await ui.$('.pager [aria-label="뒤쪽"]:enabled').count(), `${hash}: 마지막 쪽이 아닙니다: ${await ui.hash}, ${(await ui.text('main')).slice(0, 80)}`);
      }
    }],
    ['둘째 쪽에서 상세로 갔다 오면 같은 쪽 같은 줄이고, 앞뒤로 넘길 수 있다', async (ui) => {
      await ui.goto('#alerts?status=all&sort=recent');
      await ui.click('.pager [aria-label="뒤쪽"]');
      const list = await ui.hash;
      ui.ok(list.includes('page=2'), '쪽이 주소에 없습니다');
      const title = (i) => ui.$(`${row(ui)} .al-title`).nth(i).innerText();
      const [a, b] = [await title(9), await title(10)];
      await until(ui, () => !document.querySelector('.load-again'));
      await ui.page.waitForTimeout(700);
      await ui.$(row(ui)).nth(9).click({ position: { x: 200, y: 14 } }); await ui.settle();
      ui.ok((await ui.text('.al-lead h1')).replace(/\s/g, '') === a.replace(/\s/g, ''), '누른 알림이 열리지 않았습니다');
      const pos = await ui.text('.al-top nav');
      ui.ok(/가운데 40번째/.test(pos), `몇 번째인지 다릅니다: ${pos}`);
      await ui.click('.al-top [aria-label="다음 알림"]');
      ui.ok((await ui.text('.al-lead h1')).replace(/\s/g, '') === b.replace(/\s/g, ''), '다음 알림이 아닙니다');
      await ui.click('.al-top .back');
      ui.ok(await ui.hash === list, `목록의 조건이 달라졌습니다: ${await ui.hash}`);
      await ui.page.waitForTimeout(200);
      const on = await ui.page.evaluate(() => { const e = document.querySelector('.al-list tr.on, .al-list li.on'); const r = e?.getBoundingClientRect(); return r ? { t: e.querySelector('.al-title').innerText, seen: r.top >= 0 && r.bottom <= innerHeight } : null; });
      ui.ok(on?.seen && on.t === b, '보던 줄로 돌아오지 않았습니다');
    }],
    ['키보드로 줄을 열 수 있다', async (ui) => {
      await ui.$(`${row(ui)} .row-open`).first().focus(); await ui.page.keyboard.press('Enter'); await ui.settle();
      ui.ok((await ui.hash).startsWith('#alert-'), '엔터로 열리지 않습니다');
      await ui.page.goBack(); await ui.settle();
      await until(ui, () => !!document.activeElement?.closest('.al-list tr'));
      ui.ok(await ui.count('.al-list tr[tabindex]') === 0, '줄 자체가 탭 자리입니다');
    }, 'wide,dark'],
    ['줄을 여는 단추의 이름은 그 줄의 제목이고 서로 겹치지 않는다', async (ui) => {
      await ui.goto('#alerts');
      const at = await ui.$(row(ui)).evaluateAll((l) => l.map((r) => { const b = r.querySelector('.row-open'); return [b.getAttribute('aria-label') ?? document.getElementById(b.getAttribute('aria-labelledby'))?.innerText, r.querySelector('.al-title').innerText]; }));
      const odd = at.filter(([n, t], i) => !n?.replace(/\s/g, '').startsWith(t.replace(/\s/g, '')) || at.findIndex((x) => x[0] === n) !== i);
      ui.ok(at.length > 5 && !odd.length, `제목이 아니거나 겹치는 이름: ${JSON.stringify(odd.slice(0, 3))}`);
    }],
    ['고르는 칸은 모서리를 눌러도 골라지고, 고른 것은 상세에 다녀와도 남는다', async (ui) => {
      await ui.goto('#alerts');
      const picked = async () => ((await ui.count('.al-bulk')) ? num(await ui.text('.al-bulk strong')) : 0);
      if (ui.phone) await ui.click('.al-tools .btn');
      else {
        const cell = ui.$(`${row(ui)} td.pick`).nth(2);
        const { width, height } = await cell.boundingBox();
        ui.ok(width >= 24 && height >= 24, `누르는 자리가 ${width}x${height}px입니다`);
        let on = 0;
        for (const [x, y] of [[2, 2], [width - 2, 2], [2, height - 3], [width - 2, height - 3]]) {
          await cell.click({ position: { x, y } }); on = 1 - on;
          ui.ok(await ui.hash === '#alerts' && await picked() === on, `칸의 (${x}, ${y})를 눌렀더니 ${await ui.hash}, 고른 것 ${await picked()}건`);
        }
      }
      for (const i of [0, 1]) await ui.$(`${row(ui)} .check`).nth(i).click();
      await ui.$(`${row(ui)} .al-title`).nth(4).click(); await ui.settle();
      ui.ok((await ui.hash).startsWith('#alert-'), '제목을 눌러도 열리지 않습니다');
      await ui.click('.al-top .back');
      ui.ok(await picked() === 2, `상세에 다녀왔더니 고른 것이 ${await picked()}건입니다`);
      await ui.goto('#alerts?severity=4');
      ui.ok(await picked() === 0, '거르기를 바꿨는데 보이지 않는 것이 골라져 있습니다');
      await ui.goto('#alerts');
    }],
    ['메뉴의 알림 수는 눌러 들어간 화면의 진행 중과 같고, 종결하면 함께 줄어든다', async (ui) => {
      const menu = async () => num(await ui.text(ui.phone ? '.bottom b' : '.side .nav-group b'));
      const [code] = HOME[ui.view];
      const id = http(ui) ? await make(ui, code, '메뉴의 수를 보는 알림') : null;
      for (const at of ['ALL', code]) {
        await ui.scope(at); await ui.goto('#alerts');
        const [m, t] = [await menu(), await tab(ui, '진행 중')];
        ui.ok(m === t, `${at}: 메뉴는 ${m}건, 화면은 ${t}건입니다`);
      }
      if (id) {
        const was = await menu();
        await ui.goto(`#alert-${id}`);
        await move(ui, '종결하기'); await ui.click('.al-move label:has-text("정탐")'); await ui.click('.al-move .btn-primary'); await stateIs(ui, '종결'); await shut(ui);
        ui.ok(await menu() === was - 1, `종결했는데 메뉴의 수가 ${was}에서 ${await menu()}입니다`);
      }
      await ui.scope('ALL');
    }],
    ['엑셀로 받는다', async (ui) => {
      await ui.goto('#alerts?status=all');
      const [file] = await Promise.all([ui.page.waitForEvent('download'), ui.$('.page-head .btn:has-text("엑셀로 받기")').click()]);
      ui.ok(/^리스크 알림.*\.xlsx$/.test(file.suggestedFilename()), `파일 이름: ${file.suggestedFilename()}`);
      await ui.page.waitForSelector('text=/[\\d,]+건을 엑셀로 저장했습니다/'); await ui.settle();
    }, 'wide,dark'],
    ['직접 등록은 빠진 칸을 알려 주고, 저장하면 그 상세로 간다', async (ui) => {
      const [code] = HOME[ui.view];
      await ui.scope('ALL'); await ui.goto('#alerts');
      await ui.click('.page-head .btn:has-text("직접 등록")');
      await ui.blocked('dialog[open] .btn-primary', '법인', 4);
      ui.ok((await ui.text('dialog[open]')).includes('법인을 골라 주세요.'), '빠진 칸을 알려 주지 않습니다');
      await ui.shot('alerts-new');
      await ui.$('dialog[open] select').nth(0).selectOption(code);
      await ui.$('dialog[open] select').nth(1).selectOption('INV');
      await ui.click('dialog[open] .seg button:has-text("위험")');
      await ui.fill('dialog[open] input[placeholder^="예: 폐기"]', '폐기한 원재료가 창고에 있음');
      await ui.fill('dialog[open] textarea', '12월 20일에 창고를 돌아보다 폐기 처리한 원재료를 보았습니다.');
      await ui.fill('dialog[open] .field:has-text("관련 금액") input', '34500000');
      await ui.click('dialog[open] .btn-primary');
      await ui.page.waitForSelector('.al-lead'); await ui.settle();
      ui.ok((await ui.text('.al-lead')).includes('3,450만 원'), '적은 금액이 보이지 않습니다');
      const d = await now(ui);
      if (d) ui.ok(d.alert.entity_code === code && d.alert.severity === 4 && d.alert.source === 'MANUAL' && d.alert.amount_krw === 34_500_000, '저장한 값이 다릅니다');
    }],
    ['확인을 시작하고, 의견을 남기고, 담당자를 바꾼다', async (ui) => {
      if (ui.phone) { await ui.click('.al-dock .btn-primary'); await panel(ui); } else await move(ui, '확인 시작하기');
      await stateIs(ui, '확인중');
      await ui.fill('.al-say textarea', '창고 담당자에게 물어보았습니다.');
      await ui.click('.al-say .btn'); await until(ui, () => document.querySelector('.al-say textarea').value === '');
      const sel = ui.$('.al-act > .field select');
      const other = await sel.evaluate((s) => [...s.options].find((o) => o.value && o.value !== s.value).value);
      await sel.selectOption(other); await ui.settle();
      await until(ui, () => /담당자로|담당자를/.test(document.querySelector('.al-log').innerText) || document.querySelectorAll('.al-log li').length >= 4);
      const d = await now(ui);
      if (d) ui.ok(d.alert.status === '확인중' && d.alert.assignee_id === other && d.timeline.some((e) => e.kind === '의견'), '서버에 남지 않았습니다');
      await shut(ui);
      ui.ok((await ui.text('.al-log')).includes('창고 담당자에게 물어보았습니다.'), '이력에 의견이 없습니다');
    }],
    ['기한을 정해 소명을 요청한다', async (ui) => {
      await move(ui, '소명 요청하기');
      await ui.fill('.al-move textarea', '폐기 확인서를 보내 주세요.');
      const due = await ui.$('.al-move input[type="date"]').inputValue();
      await ui.shot('alert-ask');
      await ui.click('.al-move .btn-primary'); await stateIs(ui, '소명요청');
      const d = await now(ui);
      if (d) ui.ok(d.alert.status === '소명요청' && d.alert.due_date === due, '기한이 다릅니다');
      await shut(ui);
      ui.ok((await ui.text('.al-log')).includes('폐기 확인서를 보내 주세요.'), '이력에 요청이 없습니다');
    }],
    ['전화로 받은 소명을 적으면 누구에게 받아 누가 적었는지 남고, 보냈다고 하지 않는다', async (ui) => {
      await move(ui, '받은 소명 적기');
      await ui.fill('.al-move .field:has-text("답한 사람") input', '창고 담당자');
      await ui.fill('.al-move textarea', '전화로 폐기한 날짜를 들었습니다.');
      await ui.$('.al-move .btn-primary').click(); await ui.page.waitForSelector('.toast:has-text("받은 소명을 적었습니다")');
      ui.ok(await ui.count('.toast:has-text("소명을 보냈습니다")') === 0, '적은 사람이 소명을 보냈다고 합니다');
      await stateIs(ui, '소명완료'); await shut(ui);
      const log = await ui.text('.al-log');
      ui.ok(log.includes('님이 창고 담당자에게 받은 소명을 적었습니다') && !log.includes('소명했습니다'), `이력이 다릅니다: ${log.slice(-200)}`);
      await ui.shot('alert-relay');
    }],
    ['처리 양식은 열면 첫 칸으로, 닫으면 열었던 버튼으로 초점이 간다', async (ui) => {
      await ui.$('.al-moves .btn:has-text("종결하기")').focus(); await ui.page.keyboard.press('Enter'); await ui.settle();
      ui.ok(/INPUT .*정탐/.test(await focused(ui)), `첫 칸에 초점이 없습니다: ${await focused(ui)}`);
      await ui.page.keyboard.press('Escape'); await ui.settle();
      ui.ok(await ui.count('.al-move') === 0 && /BUTTON 종결하기/.test(await focused(ui)), `열었던 버튼으로 돌아오지 않습니다: ${await focused(ui)}`);
    }, 'wide,dark'],
    ['적던 처리 내용은 다른 화면에 다녀와도 남고, 버리기는 한 번 더 묻는다', async (ui) => {
      const at = await ui.hash;
      await move(ui, '종결하기');
      await ui.fill('.al-move textarea', '아직 저장하지 않은 글입니다.');
      if (ui.phone) await ui.click('dialog[open] [aria-label="닫기"]');
      await ui.goto('#kri');
      ui.ok(await ui.count('.toast:has-text("저장하지 않은")') === 1, '저장하지 않은 것이 있다고 알리지 않습니다');
      await ui.goto(at);
      if (ui.phone) await ui.click('button:has-text("이어서 쓰기")');
      ui.ok(await ui.$('.al-move textarea').inputValue() === '아직 저장하지 않은 글입니다.', '적던 글이 사라졌습니다');
      await ui.click('.al-move .btn:has-text("그만두기")');
      ui.ok(/계속 고치기/.test(await focused(ui)), `버리기에 초점이 있습니다: ${await focused(ui)}`);
      await ui.page.keyboard.press('Enter'); await ui.settle();
      ui.ok(await ui.$('.al-move textarea').inputValue() === '아직 저장하지 않은 글입니다.', 'Enter로 버려졌습니다');
      await ui.click('.al-move .btn:has-text("그만두기")'); await ui.click('dialog[open] .btn-danger:has-text("버리기")');
      ui.ok(await ui.count('.al-move') === 0, '버려지지 않았습니다');
      await shut(ui);
    }],
    ['종결은 판단이 있어야 하고, 오탐은 이유까지 적어야 하며, 도장이 찍힌다', async (ui) => {
      await move(ui, '종결하기');
      const send = ui.$('.al-move .btn-primary');
      ui.ok(await send.isDisabled(), '판단 없이 종결할 수 있습니다');
      await ui.click('.al-move label:has-text("오탐")');
      ui.ok(await send.isDisabled(), '이유 없이 오탐으로 종결할 수 있습니다');
      await ui.fill('.al-move textarea', '폐기 예정일이 다음 달이었습니다.');
      await ui.click('.al-move .btn-primary'); await stateIs(ui, '종결');
      await ui.page.waitForSelector('.al-act .stamp');
      await ui.shot('alert-closed');
      const d = await now(ui);
      if (d) ui.ok(d.alert.status === '종결' && d.alert.verdict === '오탐', '종결이 저장되지 않았습니다');
      await shut(ui);
      if (!http(ui)) await ui.page.waitForTimeout(4000); // 데모는 바뀐 자료를 잠시 뒤에 저장한다
      await ui.page.reload(); await ui.page.waitForSelector('.al-lead', { timeout: 60_000 }); await ui.settle();
      ui.ok(await ui.count('.al-act .stamp') === 0, '다시 열어도 도장이 찍힙니다');
      await move(ui, '다시 열기'); await ui.click('.al-move .btn-primary'); await stateIs(ui, '확인중'); await shut(ui);
    }],
    ['처리하거나 다음 알림으로 넘어가면 초점이 새 제목으로 간다', async (ui) => {
      if (!http(ui)) return;
      const word = `초점${Date.now() % 1e6}`;
      for (const i of [1, 2]) await make(ui, HOME[ui.view][0], `${word} ${i}`);
      const press = async (sel) => { await ui.$(sel).first().focus(); await ui.page.keyboard.press('Enter'); await ui.settle(); };
      const on = (what) => until(ui, (s) => document.activeElement.matches(s), what).catch(async () => ui.ok(false, `초점이 ${what}이 아니라 ${await focused(ui)}에 있습니다`));
      await ui.goto(`#alerts?q=${encodeURIComponent(word)}`);
      const first = await ui.text(`${row(ui)} .al-title`);
      await press(`${row(ui)} .row-open`);
      await press('.al-moves .btn-primary'); await stateIs(ui, '확인중'); await on('.al-state h2');
      await press('.al-moves .btn:has-text("종결하기")'); await ui.click('.al-move label:has-text("정탐")'); await press('.al-move .btn-primary'); await stateIs(ui, '종결');
      await press('.btn:has-text("다음 알림 보기")'); await on('.al-lead h1');
      ui.ok((await focused(ui)).endsWith(`${word} ${first.endsWith('1') ? 2 : 1}`), `다음 알림이 아닙니다: ${await focused(ui)}`);
    }, 'wide,dark'],
    ['그사이 다른 사람이 바꿨으면 알려 주고 지금 상태를 다시 보인다', async (ui) => {
      if (!http(ui)) return;
      const id = await make(ui, HOME[ui.view][0], '먼저 바뀐 알림');
      await ui.goto(`#alert-${id}`);
      ui.ok(await ui.count('.al-top nav') === 0, '목록을 거치지 않았는데 앞뒤 버튼이 있습니다');
      ui.ok((await post(ui, `/api/alerts/${id}/status`, { status: '확인중' })).alert.status === '확인중', '준비하지 못했습니다');
      await ui.click(ui.phone ? '.al-dock .btn-primary' : '.al-moves .btn-primary');
      await ui.page.waitForSelector('.al-body .notice, .al-act .notice'); await ui.settle();
      await ui.shot('alert-clash');
      if (ui.phone) await panel(ui);
      await stateIs(ui, '확인중'); await shut(ui);
    }],
    ['여러 건을 골라 바꾸고, 못 바꾼 까닭을 보인다', async (ui) => {
      if (!http(ui)) return;
      const [code] = HOME[ui.view];
      const word = `묶음${Date.now() % 1e6}`;
      const ids = [];
      for (const i of [1, 2, 3]) ids.push(await make(ui, code, `${word} ${i}`));
      await post(ui, `/api/alerts/${ids[2]}/status`, { status: '종결', verdict: '정탐' });
      await ui.goto(`#alerts?status=all&q=${encodeURIComponent(word)}`);
      ui.ok(await ui.count(row(ui)) === 3, '세 건이 보이지 않습니다');
      if (ui.phone) { await ui.click('.al-tools .btn'); for (let i = 0; i < 3; i += 1) await ui.$(`${row(ui)} .check`).nth(i).click(); } else await ui.click('thead .check');
      ui.ok((await ui.text('.al-bulk strong')) === '3건 고름', '고른 수가 다릅니다');
      await ui.click('.al-bulk .btn:has-text("담당자 정하기")');
      await ui.page.waitForSelector('dialog[open] select');
      await ui.$('dialog[open] select').selectOption({ index: 1 }); await ui.settle();
      await ui.shot('alerts-bulk');
      await ui.click('dialog[open] .btn-primary');
      await ui.page.waitForSelector('dialog[open] h2:has-text("2건의 담당자를")');
      ui.ok((await ui.text('dialog[open]')).includes('종결한 알림은 담당자를 바꿀 수 없습니다.'), '못 바꾼 까닭이 없습니다');
      await ui.click('dialog[open] .btn-primary');
      ui.ok(await ui.count('.al-bulk') === 0, '고른 것이 풀리지 않았습니다');
      const all = await Promise.all(ids.map((id) => get(ui, `/api/alerts/${id}`)));
      ui.ok(all[0].alert.assignee_id && all[0].alert.assignee_id === all[1].alert.assignee_id, '담당자가 바뀌지 않았습니다');
      if (ui.phone) { await ui.click('.al-tools .btn'); await ui.click('.al-tools .btn:has-text("모두 고르기")'); } else await ui.click('thead .check');
      await ui.click('.al-bulk .btn:has-text("종결하기")');
      const left = await ui.$('dialog[open] .al-choice label').first().evaluate((l) => ['strong', 'small'].map((s) => { const r = document.createRange(); r.selectNodeContents(l.querySelector(s)); return Math.round(r.getBoundingClientRect().left); }));
      ui.ok(left[0] === left[1], `이름과 설명의 왼쪽이 어긋납니다: ${left.join(', ')}px`);
      await ui.click('dialog[open] label:has-text("정탐")');
      await ui.click('dialog[open] .btn-primary');
      await ui.page.waitForSelector('dialog[open] h2:has-text("2건을 정탐으로 종결했습니다")');
      await ui.click('dialog[open] .btn-primary');
      ui.ok(await tab(ui, '종결') === 3, '모두 종결되지 않았습니다');
    }],
    ['근거에 문제 값과 원장이 보이고, 설명을 받을 수 있다', async (ui) => {
      const id = http(ui) ? (await get(ui, '/api/alerts?indicator=AI-CRD')).rows[0].alert_id : (await ui.goto('#alerts?source=AI'), await ui.$('.al-title').first().getAttribute('href')).slice(7);
      await ui.goto(`#alert-${id}`);
      ui.ok(await ui.count('.al-factors .hbars li') > 1, 'AI가 본 이유가 없습니다');
      ui.ok(await ui.count('.al-ledger .al-mark, .al-ledger .flag') > 0, '원장에 문제 값 표시가 없습니다');
      ui.ok(await ui.count('.al-lead .circle') === 1, '동그라미가 하나가 아닙니다');
      await ui.click('.al-explain .btn:has-text("설명 받기")');
      await ui.page.waitForSelector('.al-explain .btn:has-text("다시 받기")', { timeout: 40_000 });
      ui.ok((await ui.text('.al-text')).length > 80 && /썼습니다/.test(await ui.text('.al-explain > .hint')), '설명이나 쓴 곳이 없습니다');
      await ui.click('.al-steps .check');
      ui.ok(await ui.count('.al-steps .done') === 1, '점검 순서에 표시되지 않습니다');
      await ui.shot('alert-ai');
    }],
    ["'함께 볼 알림 N건 모두 보기'를 누르면 어느 법인을 고르고 있어도 그 N건이 나온다", async (ui) => {
      if (!http(ui)) return;
      let d;
      for (const r of (await get(ui, '/api/alerts?indicator=AI-CRD&size=100')).rows) { d = await get(ui, `/api/alerts/${r.alert_id}`); if (d.relatedTotal.all > d.related.length) break; }
      await ui.scope(d.alert.entity_code === 'KR50' ? 'KR60' : 'KR50');
      await ui.goto(`#alert-${d.alert.alert_id}`);
      const link = ui.$('.al a:has-text("모두 보기")');
      const n = num(await link.innerText());
      await link.click(); await ui.settle();
      ui.ok(n === d.relatedTotal.all && await tab(ui, '모두') === n && await ui.count(row(ui)) === Math.min(n, 30), `${n}건이라고 적고 ${await tab(ui, '모두')}건을 보입니다`);
      ui.ok((await ui.text('.al-picked')).includes(`${d.alert.alert_id}`), '무엇과 함께 볼 알림인지 적지 않습니다');
      await ui.shot('alerts-related');
      await ui.scope('ALL');
    }],
    ['지표 알림은 달마다의 값을 그림으로 보인다', async (ui) => {
      if (!http(ui)) return;
      await ui.goto(`#alert-${(await get(ui, '/api/alerts?indicator=P2P-15')).rows[0].alert_id}`);
      ui.ok(await ui.count('.al-ledger svg') > 0 && (await ui.text('.al-params')).includes('20% 이상'), '추이나 단계 기준이 없습니다');
      await ui.shot('alert-kri');
    }],
    ['자료를 연결하지 않은 법인은 준비 중이라고 말한다', async (ui) => {
      await ui.scope('IN14'); await ui.goto('#alerts');
      ui.ok((await ui.text('.page-head h1')).includes('아직 점검을 시작하지 않았습니다') && await ui.count('.al a:has-text("리스크 Pool 정하기")') === 1, '준비 중 안내가 없습니다');
      await ui.shot('alerts-ready');
    }],
    ['읽지 못하면 까닭과 다시 읽기를 보인다', async (ui) => {
      if (!http(ui)) return;
      await ui.scope('ALL'); await ui.goto('#board');
      await ui.page.route('**/api/alerts?*', (r) => r.abort());
      try { await ui.goto('#alerts?status=all&sort=amount&severity=4'); await ui.page.waitForSelector('main .btn:has-text("다시 읽기")'); await ui.shot('alerts-fail'); } finally { await ui.page.unroute('**/api/alerts?*'); ui.take(); }
      await ui.click('main .btn:has-text("다시 읽기")'); await ui.page.waitForSelector('.al-list'); ui.take();
    }],
    ['없는 번호는 목록으로 안내한다', async (ui) => {
      await ui.goto('#alert-A-99999');
      ui.ok((await ui.text('main')).includes('이 알림을 찾지 못했습니다'), '안내가 없습니다');
    }],
    ['소명을 요청받은 법인 담당자는 맨 위에서 소명을 쓴다', async (ui) => {
      if (!http(ui)) return;
      const id = await make(ui, 'VN11', `소명할 알림 ${ui.view}`);
      const other = await make(ui, 'KR10', '다른 법인 알림');
      const asked = await post(ui, `/api/alerts/${id}/status`, { status: '소명요청', note: '받는 분을 확인한 기록을 보내 주세요.' });
      ui.ok(asked.status === 200 || asked.alert, '요청하지 못했습니다');
      await ui.as('Hạnh');
      await ui.goto(`#alert-${id}`);
      ui.ok((await ui.text('.al-answer')).includes('받는 분을 확인한 기록을 보내 주세요.'), '요청한 글이 없습니다');
      ui.ok(await ui.count('.al .btn-primary') === 1, '파란 버튼은 소명 보내기 하나여야 합니다');
      ui.ok(await ui.$('.al-answer .btn-primary').isDisabled(), '빈 소명을 보낼 수 있습니다');
      await ui.fill('.al-answer textarea', '은행에 전화로 확인하고 통화 기록을 남겼습니다.');
      await ui.shot('alert-answer');
      await ui.click('.al-answer .btn-primary');
      await until(ui, () => !document.querySelector('.al-answer')); await ui.settle();
      ui.ok((await now(ui)).alert.status === '소명완료' && (await ui.text('.al-log')).includes('통화 기록을 남겼습니다.'), '소명이 남지 않았습니다');
      await ui.goto(`#alert-${other}`);
      ui.ok((await ui.text('main')).includes('이 알림을 찾지 못했습니다'), '다른 법인의 알림이 보입니다');
    }],
    ['소명이 도착한 알림은 처리 단추 가까이에서 소명을 읽는다', async (ui) => {
      const id = await make(ui, 'VN11', `소명 읽을 알림 ${ui.view}`);
      await post(ui, `/api/alerts/${id}/status`, { status: '소명요청', note: '받는 분을 확인한 기록을 보내 주세요.' });
      await post(ui, `/api/alerts/${id}/comment`, { kind: '소명', note: '거래처 대표와 통화해 확인했습니다.' });
      await ui.goto(`#alert-${id}`);
      const shown = ui.$('.al-quote').first();
      ui.ok((await shown.innerText()).includes('거래처 대표와 통화해 확인했습니다.'), '소명 글이 없습니다');
      // 휴대폰은 첫 화면에서, 컴퓨터는 종결하기 바로 위에서 읽는다
      const [b, h] = [await shown.boundingBox(), ui.page.viewportSize().height];
      ui.ok(b.y + b.height < h - (ui.phone ? 130 : 0), `첫 화면에서 보이지 않습니다: ${Math.round(b.y)}px`);
      if (ui.phone) { await panel(ui); ui.ok(await ui.$('dialog[open] .al-quote').isVisible(), '처리 창에 소명이 없습니다'); await shut(ui); }
    }],
    ['조회 전용은 처리할 수 없고 이력만 본다', async (ui) => {
      if (!http(ui)) return;
      await ui.as('황');
      await ui.goto('#alerts');
      ui.ok(await ui.count('.page-head .btn:has-text("직접 등록"), .al-list .pick, .al-tools, .al-mine') === 0, '조회 전용에게 처리 버튼이 있습니다');
      await ui.click(`${row(ui)} .al-title`);
      ui.ok(await ui.count('.al-act, .al-moves, .al-dock, .al-answer') === 0 && await ui.count('.al-log li') > 0 && await ui.count('.al-state') === 1, '조회 전용 화면이 다릅니다');
      await ui.shot('alert-audit');
    }],
  ],
};

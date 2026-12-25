// 회사별 Pool 점검. 고치는 일은 폭마다 다른 회사에서 하고, 끝나면 처음대로 되돌린다.
import { readFileSync } from 'node:fs';

const MINE = { wide: ['KR20', '케미칼', '백승아'], phone: ['KR50', '제약', '차은석'], dark: ['KR60', '로지스', '노유진'] };
const live = (ui) => ui.live;
const get = (ui, path) => ui.page.evaluate(async (p) => (await fetch(p)).json(), path);
const send = (ui, method, path, body) => ui.page.evaluate(async ([m, p, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json', 'x-requested-with': 'risk-monitor' }, body: b && JSON.stringify(b) }); return r.status; }, [method, path, body]);
const row = (ui) => (ui.phone ? '.pl-list .cards > li' : '.pl-list tbody tr');
const shown = async (ui) => Number(/([\d,]+)개/.exec(await ui.text('.pl-listhead .row strong'))[1]);
const toast = (ui, text) => ui.page.waitForFunction((t) => document.querySelector('.toasts')?.innerText.includes(t), text);
/** 이 리스크를 빼면 꺼지는 지표가 있는 항목. 켜고 끄는 알림을 보려고 고른다 */
const alone = (v) => v.items.find((x) => x.status === '적용' && x.open === 0 && x.indicators.length === 1 && x.indicators[0].enabled && v.items.filter((y) => y.status === '적용' && y.indicators.some((i) => i.id === x.indicators[0].id)).length === 1);

export default {
  name: '회사별 리스크 Pool', user: 'risk',
  steps: [
    ['첫 문장과 회사별 수가 API와 같고 법인 나무 순서다', async (ui) => {
      await ui.goto('#pool');
      ui.ok(await ui.count('.circle') === 1, '동그라미는 하나여야 합니다');
      if (live(ui)) {
        const rows = await get(ui, '/api/pool');
        const top = [...rows].sort((a, b) => b.high - a.high)[0];
        ui.ok((await ui.text('.page-head h1')).includes(`${top.short_name} ${top.high}개`), '가장 많은 회사가 다릅니다');
        const names = await ui.$(ui.phone ? '.pl-over .cards .pl-tree strong' : '.pl-over tbody .pl-tree strong').allInnerTexts();
        ui.ok(names.join() === rows.map((r) => r.short_name).join(), `순서가 다릅니다: ${names}`);
        const kr30 = await ui.text(ui.phone ? '.pl-over .cards li:has(strong:text-is("건설"))' : '.pl-over tbody tr:has(strong:text-is("건설"))');
        const r = rows.find((x) => x.entity_code === 'KR30');
        for (const n of [`${r.total}개`, `${r.auto}개`, `${r.manual}개`, `${r.high}개`, `${r.open}건`]) ui.ok(kr30.includes(n), `건설 줄에 ${n}가 없습니다: ${kr30}`);
      }
      await ui.shot('pool');
    }],
    ['회사를 누르면 그 회사로 가고, 지도의 칸 수만큼 목록이 남는다', async (ui) => {
      await ui.goto('#pool');
      await ui.$(ui.phone ? '.pl-over .cards li:has(strong:text-is("건설"))' : '.pl-over tbody tr:has(strong:text-is("건설"))').locator('strong').click(); await ui.settle();
      ui.ok((await ui.hash) === '#pool-KR30', '그 회사로 가지 않았습니다');
      await ui.shot('pool-company');
      const all = await shown(ui);
      const cells = await ui.$('.pl-map button').allInnerTexts();
      ui.ok(cells.reduce((a, t) => a + Number(t || 0), 0) === all, '지도의 합과 목록의 수가 다릅니다');
      const cell = ui.$('.pl-map button.lv-3:not(:disabled)').first();
      const n = Number(await cell.innerText());
      await cell.click(); await ui.settle();
      ui.ok(await shown(ui) === n && /at=\dx\d/.test(await ui.hash), '칸을 눌러도 목록이 맞지 않습니다');
      ui.ok((await ui.$(`${row(ui)} .lv-3`).count()) >= Math.min(n, 20), '위험 칸인데 위험이 아닌 리스크가 있습니다');
      await ui.click('.pl-listhead button:has-text("조건 모두 풀기")');
      await ui.click('.pl-map-view, [role=radiogroup][aria-label="어느 점수로 볼지"] button:has-text("고유위험")');
      ui.ok((await ui.hash).includes('view=inherent'), '고유위험으로 바뀌지 않습니다');
      const other = await ui.$('.pl-map button').allInnerTexts();
      ui.ok(other.join() !== cells.join(), '고유위험과 현재 위험의 지도가 같습니다');
    }],
    ['업무 막대와 조건을 함께 건다', async (ui) => {
      await ui.goto('#pool-KR30');
      const bar = ui.$('.pl-byproc .hbars button').first();
      const n = Number(await bar.locator('.hb-value').innerText());
      await bar.click(); await ui.settle();
      ui.ok(await shown(ui) === n, '막대의 수와 목록의 수가 다릅니다');
      await ui.$('select[aria-label="단계"]').selectOption('3'); await ui.settle();
      ui.ok(await shown(ui) <= n && await ui.count(`${row(ui)} .lv-3`) > 0, '단계 조건이 걸리지 않습니다');
    }, 'wide,dark'],
    ['점수와 메모를 고치면 저장되고, 까닭과 점수가 다시 계산된다', async (ui) => {
      const [code] = MINE[ui.view];
      await ui.goto(`#pool-${code}?way=manual`);
      const name = await ui.text(`${row(ui)} >> nth=0 >> strong`);
      await ui.$(row(ui)).first().locator('strong').first().click(); await ui.settle();
      ui.ok(await ui.text('dialog[open] h2') === name, '다른 리스크가 열렸습니다');
      ui.ok((await ui.text('dialog[open] .pl-now')).includes('지표가 없어'), '현재 점수를 매긴 까닭이 없습니다');
      ui.ok(await ui.$('dialog[open] .btn-primary').isDisabled(), '바꾼 것이 없는데 저장할 수 있습니다');
      const before = live(ui) ? (await get(ui, `/api/pool/${code}`)).items.find((x) => x.risk.name === name) : null;
      const now = Number(await ui.text('dialog[open] [aria-label="발생가능성"] [aria-checked=true]'));
      const next = now === 1 ? 2 : now - 1;
      await ui.click(`dialog[open] [aria-label="발생가능성"] button:text-is("${next}")`);
      await ui.fill('dialog[open] textarea', '점검하며 적은 메모');
      await ui.shot('pool-item');
      await ui.click('dialog[open] .dlg-foot .btn-primary');
      await toast(ui, '저장했습니다'); await ui.settle();
      if (before) {
        const after = (await get(ui, `/api/pool/${code}`)).items.find((x) => x.risk.name === name);
        ui.ok(after.likelihood === next && after.note === '점검하며 적은 메모', '저장되지 않았습니다');
        ui.ok((await ui.text('dialog[open] .pl-big')) === `${after.current}점`, '창의 점수가 서버와 다릅니다');
        await send(ui, 'PUT', `/api/pool/${code}/${after.risk.id}`, { likelihood: before.likelihood, note: before.note });
      }
      await ui.page.goBack(); await ui.settle();
      ui.ok(!(await ui.count('dialog[open]')) && (await ui.hash).includes('way=manual'), '뒤로 가기로 창만 닫히지 않습니다');
    }],
    ['까닭 없이는 제외할 수 없고, 제외와 다시 적용이 지표의 켜짐을 알린다', async (ui) => {
      if (!live(ui)) return;
      const [code, , who] = MINE[ui.view];
      await ui.as(who);
      const x = alone(await get(ui, `/api/pool/${code}`));
      await ui.goto(`#pool-${code}?risk=${x.risk.id}`);
      await ui.click('dialog[open] button:has-text("제외하기")');
      const box = ui.page.locator('dialog[open]').last();
      await box.locator('.btn-primary').click();
      ui.ok((await box.innerText()).includes('까닭을 적어 주세요'), '까닭이 비었다고 알리지 않습니다');
      await box.locator('textarea').fill('점검하며 잠시 제외합니다');
      await box.locator('.btn-primary').click();
      await ui.page.waitForSelector('dialog[open] .pl-told'); await ui.settle();
      const text = await ui.text('dialog[open]');
      ui.ok(text.includes('지표 1개가 다음 점검부터 꺼집니다') && text.includes(x.indicators[0].name), `꺼지는 지표를 알리지 않습니다: ${text}`);
      ui.ok(!text.includes('지금 점검\n') && await ui.count('dialog[open] button:has-text("지금 점검")') === 0, '점검 권한이 없는데 버튼이 있습니다');
      await ui.shot('pool-told');
      await ui.click('dialog[open] .dlg-foot .btn');
      await ui.as('서민영');
      await ui.goto(`#pool-${code}`);
      await ui.click('.pl-listhead [role=tab]:has-text("제외함")');
      ui.ok((await ui.text('.pl-list')).includes(x.risk.name), '제외함에 없습니다');
      await ui.$(`${row(ui)}:has-text("${x.risk.name}")`).first().locator('strong').first().click(); await ui.settle();
      ui.ok((await ui.text('dialog[open] .notice')).includes('점검하며 잠시 제외합니다'), '제외한 까닭이 보이지 않습니다');
      await ui.click('dialog[open] button:has-text("다시 적용하기")');
      await ui.page.waitForSelector('dialog[open] .pl-told');
      ui.ok((await ui.page.locator('dialog[open] .pl-told').innerText()).includes('켜집니다'), '켜지는 지표를 알리지 않습니다');
      await ui.page.locator('dialog[open]:has(.pl-told) button:has-text("지금 점검")').click(); await ui.settle();
      ui.ok(await ui.count('dialog[open]') > 0, '점검 창이 열리지 않습니다');
      await ui.shot('pool-run');
      while (await ui.count('dialog[open]')) { await ui.page.keyboard.press('Escape'); await ui.settle(); }
      const back = (await get(ui, `/api/pool/${code}`)).items.find((y) => y.risk.id === x.risk.id);
      ui.ok(back.status === '적용' && back.note === null, '다시 적용되지 않았습니다');
      while (await ui.count('dialog[open]')) { await ui.page.keyboard.press('Escape'); await ui.settle(); }
    }],
    ['비어 있는 준비 법인을 추천으로 시작한다', async (ui) => {
      await ui.goto('#pool');
      await ui.click('.pl-over a:has-text("추천으로 시작하기")');
      ui.ok((await ui.hash).startsWith('#pool-IN14'), '준비 법인으로 가지 않았습니다');
      await ui.page.waitForSelector('dialog[open] .pl-rec li');
      // 꼭 필요한 것과 저절로 점검하는 것을 미리 골라 둔다. 법인카드 지표가 여기에 든다
      const must = await ui.page.$$eval('dialog[open] .pl-rec h3', (h) => h.slice(0, 2).reduce((n, x) => n + Number(/(\d+)개/.exec(x.textContent)[1]), 0));
      ui.ok((await ui.text('dialog[open] .pl-picked')).startsWith(`${must}개`), '꼭 필요한 것과 저절로 점검하는 것이 미리 골라지지 않았습니다');
      ui.ok(await ui.page.$$eval('dialog[open] .pl-rec li', (l) => l.some((x) => x.textContent.includes('휴일과 심야의 개인 용도 사용') && x.querySelector('input').checked)), '법인카드 점검이 미리 골라지지 않았습니다');
      await ui.shot('pool-recommend');
      await ui.click('dialog[open] .dlg-foot .btn-primary');
      await toast(ui, `리스크 ${must}개를 담았습니다`); await ui.settle();
      ui.ok(await shown(ui) === must, '담은 수가 다릅니다');
      ui.ok((await ui.text('.notice')).includes('자료'), '자료를 연결하라는 안내가 없습니다');
      ui.ok(await ui.count('.notice a[href="#connect"]') === 1, '데이터 연결로 가는 링크가 없습니다');
      const go = (await get(ui, '/api/pool/IN14')).items.some((x) => x.status === '적용' && x.coverage === 'start');
      ui.ok((await ui.count('.notice button:has-text("운영 시작")') > 0) === go, go ? '바로 도는 지표가 있는데 운영을 시작하라고 하지 않습니다' : '바로 도는 지표가 없는데 운영을 시작하라고 합니다');
      ui.ok(/자료를 (더 )?연결하면 저절로 점검/.test(await ui.text('.page-head')), '지표가 이어진 리스크를 사람이 평가할 것으로 말합니다');
      ui.ok((await ui.text('.pl-list')).includes('자료 없음') && await ui.count('.pl-signals .lv-0') === 0, '돌지 않는 지표를 정상으로 보입니다');
      await ui.shot('pool-ready');
      await ui.goto('#board');
      ui.ok(!(await ui.text('.bd-ready')).includes('리스크 Pool 정하기'), '리스크를 담은 법인에 상황판이 다시 Pool을 정하라고 합니다');
      await ui.goto('#pool-IN14?add=copy');
      await ui.$('dialog[open] select').selectOption('VN11');
      await ui.page.waitForSelector('dialog[open] .pl-plan strong');
      await ui.click('dialog[open] [role=radio]:has-text("똑같이 바꾸기")');
      await ui.click('dialog[open] .dlg-foot .btn-danger');
      await ui.page.locator('dialog[open]').last().locator('.btn-danger').click();
      await ui.page.waitForFunction(() => !document.querySelector('dialog[open] .pl-plan')); await ui.settle();
      if (live(ui)) {
        const on = async (c) => (await get(ui, `/api/pool/${c}`)).items.filter((x) => x.status === '적용').map((x) => x.risk.id).sort().join();
        ui.ok(await on('IN14') === await on('VN11'), '바꾼 뒤에도 두 회사의 Pool이 다릅니다');
      }
      if (live(ui)) { const v = await get(ui, '/api/pool/IN14'); await send(ui, 'DELETE', '/api/pool/IN14', { riskIds: v.items.map((x) => x.risk.id) }); }
    }, 'wide'],
    ['다른 회사와 견준 수가 맞고, 바꾸기는 한 번 더 묻는다', async (ui) => {
      const [code] = MINE[ui.view];
      await ui.goto(`#pool-${code}`);
      await ui.click('.page-head button:has-text("리스크 더하기")');
      await ui.click('[role=menuitem]:has-text("다른 회사")');
      await ui.$('dialog[open] select').selectOption('KR30');
      await ui.page.waitForSelector('dialog[open] .pl-plan strong');
      if (live(ui)) {
        const [a, b] = [await get(ui, `/api/pool/${code}`), await get(ui, '/api/pool/KR30')];
        const fresh = b.items.filter((x) => x.status === '적용' && !a.items.some((y) => y.risk.id === x.risk.id)).length;
        ui.ok(await ui.text('dialog[open] .pl-plan strong') === `${fresh}개`, '새로 들어올 수가 다릅니다');
      }
      await ui.click('dialog[open] [role=radio]:has-text("똑같이 바꾸기")');
      await ui.shot('pool-copy');
      await ui.click('dialog[open] .dlg-foot .btn-danger');
      ui.ok((await ui.page.locator('dialog[open]').last().innerText()).includes('바꿀까요'), '되묻지 않습니다');
      await ui.page.locator('dialog[open]').last().locator('button:has-text("그만두기")').click(); await ui.settle();
      await ui.page.keyboard.press('Escape'); await ui.settle();
      ui.ok(await ui.count('dialog[open]') === 0, '창이 닫히지 않습니다');
    }],
    ['받은 엑셀을 그대로 올리면 바뀌는 것이 없고, 틀린 줄은 까닭을 알려 준다', async (ui) => {
      const [code] = MINE[ui.view];
      await ui.goto(`#pool-${code}`);
      const total = await shown(ui);
      const [file] = await Promise.all([ui.page.waitForEvent('download'), ui.click('.page-head button:has-text("엑셀로 받기")')]);
      ui.ok(file.suggestedFilename().includes('통제기술서'), `파일 이름이 다릅니다: ${file.suggestedFilename()}`);
      const buffer = readFileSync(await file.path());
      await ui.goto(`#pool-${code}?add=excel`);
      const input = ui.$('dialog[open] input[type=file]');
      await input.setInputFiles({ name: file.suggestedFilename(), mimeType: 'application/octet-stream', buffer });
      await ui.page.waitForFunction(() => /줄을 읽었습니다/.test(document.querySelector('dialog[open]')?.innerText ?? ''));
      await ui.click('dialog[open] .dlg-foot .btn-primary');
      await ui.page.waitForFunction(() => /모두 반영했습니다/.test(document.querySelector('dialog[open]')?.innerText ?? ''));
      ui.ok((await ui.text('dialog[open] .dlg-body')).includes('파일과 같아'), '그대로인 줄을 알리지 않습니다');
      await ui.click('dialog[open] button:has-text("다른 파일 올리기")');
      const first = live(ui) ? (await get(ui, `/api/pool/${code}`)).items[0].risk.id : 'R-P2P-01';
      await input.setInputFiles({ name: '고친 표.csv', mimeType: 'text/csv', buffer: Buffer.from(`리스크 번호,발생가능성(1~5),적용 여부,메모\n${first},9,,\nR-없음-01,3,,\n`, 'utf8') });
      await ui.page.waitForFunction(() => /2줄을 읽었습니다/.test(document.querySelector('dialog[open]')?.innerText ?? ''));
      await ui.click('dialog[open] .dlg-foot .btn-primary');
      await ui.page.waitForFunction(() => /2줄을 반영하지 못했습니다/.test(document.querySelector('dialog[open]')?.innerText ?? ''));
      const text = await ui.text('dialog[open]');
      ui.ok(text.includes('1부터 5까지') && text.includes('라이브러리에 없는 번호'), `까닭이 없습니다: ${text}`);
      await ui.shot('pool-excel');
      await input.count();
      await ui.click('dialog[open] .dlg-foot .btn-primary');
      ui.ok(await shown(ui) === total, '틀린 파일이 Pool을 바꿨습니다');
      if (live(ui)) {
        const x = (await get(ui, `/api/pool/${code}`)).items.find((y) => y.risk.id === first);
        const next = x.impact === 5 ? 4 : x.impact + 1;
        await ui.goto(`#pool-${code}?add=excel`);
        await input.setInputFiles({ name: '한 줄.csv', mimeType: 'text/csv', buffer: Buffer.from(`리스크 번호,영향도(1~5)\n${first},${next}\n`, 'utf8') });
        await ui.page.waitForFunction(() => /1줄을 읽었습니다/.test(document.querySelector('dialog[open]')?.innerText ?? ''));
        await ui.click('dialog[open] .dlg-foot .btn-primary');
        await ui.page.waitForFunction(() => /1개를 (고쳤|반영)/.test(document.body.innerText));
        const y = (await get(ui, `/api/pool/${code}`)).items.find((z) => z.risk.id === first);
        ui.ok(y.impact === next && y.likelihood === x.likelihood && y.note === x.note, '적은 칸만 바뀌지 않았습니다');
        await send(ui, 'PUT', `/api/pool/${code}/${first}`, { impact: x.impact });
        await ui.click('dialog[open] .dlg-foot .btn-primary');
      }
      await ui.goto(`#pool-${code}?add=excel`);
      await input.setInputFiles({ name: '다른 표.csv', mimeType: 'text/csv', buffer: Buffer.from('이름,값\n가,1\n', 'utf8') });
      await ui.page.waitForSelector('dialog[open] .notice-bad');
      ui.ok((await ui.text('dialog[open] .notice-bad')).includes('리스크 번호'), '무엇이 잘못됐는지 알리지 않습니다');
      await ui.page.keyboard.press('Escape'); await ui.settle();
    }],
    ['감사팀은 볼 수만 있다', async (ui) => {
      await ui.as('황보람');
      await ui.goto('#pool-IN14');
      ui.ok(await ui.count('main .btn-primary') === 0, '빈 Pool에 시작하기가 보입니다');
      await ui.goto('#pool-KR10?risk=R-CMP-03');
      ui.ok(await ui.count('.page-head button:has-text("리스크 더하기")') === 0, '더하기가 보입니다');
      ui.ok(await ui.count('dialog[open] .dlg-foot, dialog[open] textarea, dialog[open] .pl-score') === 0, '고치는 칸이 보입니다');
      await ui.shot('pool-audit');
      await ui.page.keyboard.press('Escape'); await ui.settle();
      await ui.goto('#pool-KR10?add=recommend');
      ui.ok(await ui.count('dialog[open]') === 0, '주소로 추천 창이 열립니다');
    }],
    ['한 법인 담당자는 바로 그 법인을 보고, 다른 법인은 열리지 않는다', async (ui) => {
      await ui.as('Hạnh');
      await ui.goto('#pool');
      ui.ok((await ui.text('.page-head h1')).includes('전자 베트남'), '담당 법인이 바로 열리지 않습니다');
      ui.ok(await ui.count('.page-head .back') === 0, '돌아갈 곳이 없는데 링크가 있습니다');
      await ui.goto('#pool-KR30');
      ui.ok((await ui.text('main')).includes('볼 수 없는 법인입니다'), '다른 법인이 열립니다');
      await ui.as('서민영');
    }],
  ],
};

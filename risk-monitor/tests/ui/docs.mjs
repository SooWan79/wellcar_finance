// 증빙 대사 점검: 올리고, 고치고, 거래를 고르고, 확인하고, 지운 뒤 API가 준 값과 화면이 같은지 본다.
import { statSync } from 'node:fs';

const live = (ui) => ui.live;
const get = (ui, path) => ui.page.evaluate(async (p) => (await fetch(p)).json(), path);
const STATUS = ['불일치', '확인 필요', '원장 없음', '실패', '일치', '확인 완료'];
const idOf = async (ui) => decodeURIComponent((await ui.hash).slice(5));
/** 세 폭이 같은 서버를 함께 쓰므로 폭마다 다른 데모 문서를 쓴다. 상호는 가상 자료에 따라 달라지므로 설명으로 찾는다 */
const SAMPLE = { wide: ['뒤바뀐 영수증', /합계가 원장보다.*(적|많)습니다/], phone: ['거래명세서', /수량이 원장보다.*많습니다/], dark: ['통장 사본', /예금주가 원장과 다릅니다/] };
const h1 = async (ui) => (await ui.text('.dc h1')).replace(/\s+/g, ' ').replace(/ (?=[이가을를] )/g, '');

const upload = async (ui, name, text) => {
  await ui.goto('#docs');
  await ui.$('.drop input[type=file]').last().setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await opened(ui);
};
const opened = async (ui) => { await ui.page.waitForFunction(() => location.hash.startsWith('#doc-'), undefined, { timeout: 40_000 }); await ui.settle(); };
const remove = async (ui) => { await ui.click('.dc [aria-haspopup]'); await ui.click('text=지우기'); await ui.click('dialog[open] .btn-danger, dialog[open] button:has-text("지우기")'); await ui.page.waitForFunction(() => location.hash.startsWith('#docs')); await ui.settle(); };
const receipt = (ui, shop, total) => `영수증\n가맹점 ${shop}\n사업자번호 111-22-33333\n거래일시 2026-11-20 12:10\n합계 ${total}원\n점검 ${ui.view} ${Date.now()}\n`;
/** 다른 폭이 그사이 문서를 올릴 수 있어 몇 번까지 다시 읽어 견준다 */
const agree = async (ui, read) => { let why = ''; for (let i = 0; i < 5; i += 1) { await ui.page.reload(); await ui.page.waitForSelector('.dc h1'); await ui.settle(); why = await read(); if (!why) return; } ui.ok(false, why); };

export default {
  name: '증빙 대사', user: 'risk',
  steps: [
    ['첫 문장과 목록의 수가 API와 같다', async (ui) => {
      await ui.goto('#docs');
      if (live(ui)) await agree(ui, async () => {
        const n = Object.fromEntries(await Promise.all(STATUS.map(async (s) => [s, (await get(ui, `/api/docs?status=${encodeURIComponent(s)}&size=1`)).total])));
        const all = Object.values(n).reduce((a, b) => a + b, 0);
        const [title, tabs] = [await h1(ui), await ui.text('.dc-list [role=tablist], .dc-list .tabs')];
        return title.includes(`${all}건 가운데`) && title.includes(`${n.불일치 || n['확인 필요']}건`) && tabs.replace(/\s+/g, '').includes(`모두${all}`) ? '' : `문장이 자료와 다릅니다: ${title}, ${JSON.stringify(n)}`;
      });
      ui.ok(await ui.count('.circle') === 1, '동그라미는 한 화면에 하나여야 합니다');
      ui.ok(await ui.count('.dc-samples canvas') >= 6, '데모 문서 그림이 없습니다');
      if (ui.phone) {
        const top = await ui.$('.dc-shoot').boundingBox();
        ui.ok(top.y < (await ui.$('.dc h1').boundingBox()).y && top.height >= 44, '찍기 단추가 맨 위에 있지 않습니다');
      }
      await ui.shot('docs');
    }],
    ['데모 문서를 누르면 읽는 과정이 보이고 무엇이 다른지 말한다', async (ui) => {
      const [title, want] = SAMPLE[ui.view];
      await ui.$(`.dc-samples li button:has-text("${title}")`).first().click();
      await ui.page.waitForSelector('.dc-stage li');
      await ui.page.waitForSelector('.dc-reading img');
      await ui.shot('docs-reading');
      await opened(ui);
      ui.ok(want.test(await h1(ui)), `결과 문장이 다릅니다: ${await h1(ui)}`);
      ui.ok(await ui.$('.dc-cmp tbody tr').first().locator('mark').count() > 0, '다른 항목이 맨 위에 없습니다');
      if (live(ui)) {
        const d = await get(ui, `/api/docs/${await idOf(ui)}`);
        ui.ok(await ui.count('.dc-result > .dc-cmp tbody tr') === d.match.rows.length, '대사표 줄 수가 API와 다릅니다');
        ui.ok(await ui.count('.dc-result > .dc-cmp mark') > 0 && d.match.rows.filter((r) => r.verdict === '불일치').length === await ui.$('.dc-result > .dc-cmp tbody tr').filter({ has: ui.page.locator('mark') }).count(), '불일치 줄 수가 API와 다릅니다');
        ui.ok((await ui.text('.dc-result')).includes(d.match.title), '짝지은 거래가 없습니다');
      }
      await ui.shot('docs-detail');
    }],
    ['그림은 제자리에서 커지고 표를 가리지 않는다', async (ui) => {
      if (ui.phone) await ui.click('summary:has-text("문서 그림 보기")');
      await ui.page.waitForSelector('.dc-look img');
      const before = await ui.$('.dc-look img').boundingBox();
      await ui.click('.dc-tools button:has-text("확대")');
      const [img, box] = [await ui.$('.dc-look img').boundingBox(), await ui.$('.dc-look').boundingBox()];
      ui.ok(img.width > before.width * 1.3, '그림이 커지지 않았습니다');
      if (!ui.phone) ui.ok(box.x + box.width <= (await ui.$('.dc-result').boundingBox()).x, '그림이 표를 가립니다');
      await ui.shot('docs-zoom');
      await ui.click('.dc-tools button:has-text("한눈에 보기")');
      ui.ok(Math.abs((await ui.$('.dc-look img').boundingBox()).width - before.width) < 2, '원래 크기로 돌아오지 않았습니다');
      const [file] = await Promise.all([ui.page.waitForEvent('download'), ui.click('button:has-text("원본 받기")')]);
      ui.ok(statSync(await file.path()).size > 20_000, '받은 원본이 비어 있습니다');
    }],
    ['없는 거래를 올려 값을 고치고, 이유를 적어 확인하고, 지운다', async (ui) => {
      await upload(ui, `점검-${ui.view}.txt`, receipt(ui, `점검식당${ui.view}`, '987,654,321'));
      const id = await idOf(ui);
      ui.ok((await h1(ui)).includes('찾지 못했습니다'), `원장 없음이 아닙니다: ${await h1(ui)}`);
      await ui.shot('docs-none');
      await ui.$('.dc-no select').selectOption('KR10');
      await ui.fill('.dc-no input', 'CT0000-0000');
      await ui.click('.dc-no button');
      ui.ok(await ui.count('.dc-no [role=alert]') === 1, '없는 번호를 알려 주지 않습니다');
      await ui.click('button:has-text("읽은 값 고치기")');
      ui.ok(await ui.$('.dc-foot .btn-primary').isDisabled(), '고친 것이 없는데 저장할 수 있습니다');
      await ui.$('.dc-fields .field').filter({ hasText: '합계' }).locator('input').fill('91234');
      await ui.shot('docs-edit');
      await ui.click('.dc-foot .btn-primary');
      ui.ok((await ui.text('.dc .stack')).includes('91,234원') && (await ui.text('.dc .stack')).includes('사람이 고친 값'), '고친 값이 보이지 않습니다');
      if (live(ui)) { const f = (await get(ui, `/api/docs/${id}`)).fields.find((x) => x.key === 'total'); ui.ok(f.value === 91234 && f.edited, '고친 값이 저장되지 않았습니다'); }
      await ui.click('button:has-text("확인 마치기")');
      ui.ok(await ui.$('dialog[open] .btn-primary').isDisabled(), '이유 없이 확인할 수 있습니다');
      await ui.fill('dialog[open] textarea', '개인 카드로 낸 것을 확인했습니다.');
      await ui.shot('docs-confirm');
      await ui.click('dialog[open] .btn-primary');
      ui.ok(await ui.count('.stamp') === 1 && (await ui.text('.dc-done')).includes('개인 카드로 낸 것을 확인했습니다.'), '확인한 이유가 보이지 않습니다');
      await ui.shot('docs-done');
      await remove(ui);
      if (live(ui)) ui.ok((await get(ui, `/api/docs?q=${encodeURIComponent(`점검-${ui.view}.txt`)}`)).rows.every((r) => r.id !== id), '지워지지 않았습니다');
      await ui.goto(`#doc-${id}`);
      ui.ok((await h1(ui)) === '찾는 증빙이 없습니다', '지운 문서가 열립니다');
    }],
    ['읽은 값 고치기는 첫 칸에서 시작하고, 고친 것이 있으면 닫기 전에 묻는다', async (ui) => {
      await ui.goto('#docs'); await ui.$('.row-open').first().focus(); await ui.page.keyboard.press('Enter'); await ui.settle();
      const now = () => ui.page.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.textContent?.trim().slice(0, 30)}`);
      await ui.$('button:has-text("읽은 값 고치기")').first().focus(); await ui.page.keyboard.press('Enter'); await ui.settle();
      ui.ok(/INPUT|SELECT|H\d/.test(await now()) && await ui.page.evaluate(() => !!document.activeElement?.closest('form')), `양식 안에 초점이 없습니다: ${await now()}`);
      await ui.$('.dc-fields input').first().fill('고친 값');
      await ui.page.keyboard.press('Escape');
      await ui.page.waitForSelector('dialog[open] .btn-danger:has-text("버리기")');
      ui.ok(/계속 고치기/.test(await now()), `버리기에 초점이 있습니다: ${await now()}`);
      await ui.click('dialog[open] .btn-danger');
      ui.ok(await ui.count('.dc-fields .field') === 0 && /읽은 값 고치기/.test(await now()), `열었던 버튼으로 돌아오지 않습니다: ${await now()}`);
    }, 'wide,dark'],
    ['값을 적어 저장하면 양식이 닫히고 견준 결과가 있는 맨 위로 간다', async (ui) => {
      await upload(ui, `자리-${ui.view}.txt`, receipt(ui, `자리식당${ui.view}`, '987,652,003'));
      await ui.$('button:has-text("읽은 값 고치기")').first().click(); await ui.settle();
      await ui.$('.dc-fields .field').filter({ hasText: '합계' }).locator('input').fill('5100');
      await ui.click('.dc-foot .btn-primary');
      await ui.page.waitForFunction(() => !document.querySelector('.dc-fields .field'), undefined, { timeout: 10_000 }); await ui.settle();
      ui.ok(await ui.page.evaluate(() => scrollY) < 10, `결과가 보이는 자리로 가지 않았습니다: ${await ui.page.evaluate(() => scrollY)}px`);
      await remove(ui);
    }],
    ['이유를 적다가 휴대폰을 돌리거나 창을 좁혀도 적던 글이 남는다', async (ui) => {
      const size = ui.page.viewportSize();
      const other = ui.phone ? { width: size.height, height: size.width } : { width: 700, height: 900 };
      await upload(ui, `돌리기-${ui.view}.txt`, receipt(ui, `돌리기식당${ui.view}`, '987,653,004'));
      await ui.click('.dc button:has-text("확인 마치기")');
      await ui.fill('dialog[open] textarea', '적다 만 이유');
      for (const s of [other, size]) {
        await ui.page.setViewportSize(s); await ui.settle();
        ui.ok(await ui.count('dialog[open] textarea') === 1 && await ui.$('dialog[open] textarea').inputValue() === '적다 만 이유', `폭이 ${s.width}이 되자 적던 글이 사라졌습니다`);
      }
      await ui.page.keyboard.press('Escape');
      await ui.click('dialog[open] .btn-danger:has-text("버리기")');
      ui.ok(await ui.count('dialog[open]') === 0, '버렸는데 창이 남아 있습니다');
      await remove(ui);
    }],
    ['파일로 직접 연 데모도 곁의 도구로 사진을 읽는다', async (ui) => {
      if (!ui.page.url().startsWith('file:')) return;
      await ui.goto('#docs'); await ui.click('.dc-samples li button:has-text("모두 맞는 영수증")'); await opened(ui);
      ui.ok((await ui.$('.dc').textContent()).includes('내장 글자 인식'), `곁의 ocr 폴더를 쓰지 않았습니다: ${(await ui.$('.dc').textContent()).slice(0, 300)}`);
      await remove(ui);
    }],
    ['원장 번호로 거래를 골라 다시 견준다', async (ui) => {
      if (!live(ui)) return;
      await upload(ui, `고르기-${ui.view}.txt`, receipt(ui, `고르기식당${ui.view}`, '987,651,002'));
      const [ref, code] = await ui.page.evaluate(async () => { const r = await (await fetch('/api/docs?q=IMG_2260')).json(); const d = await (await fetch(`/api/docs/${r.rows[0].id}`)).json(); return [d.match.ref_id, d.match.entity_code]; });
      await ui.$('.dc-no select').selectOption(code);
      await ui.fill('.dc-no input', ref);
      await ui.click('.dc-no button');
      const d = await get(ui, `/api/docs/${await idOf(ui)}`);
      ui.ok(d.match?.ref_id === ref && d.match.entity_code === code && d.status === '불일치', '고른 거래와 견주지 않았습니다');
      ui.ok(await ui.count('.dc-result mark') > 0, '다른 값이 표시되지 않습니다');
      await remove(ui);
    }],
    ['알림으로 올리면 이어진 알림을 열 수 있다', async (ui) => {
      await upload(ui, `알림-${ui.view}.txt`, receipt(ui, `알림식당${ui.view}`, '987,650,001'));
      await ui.click('.btn-primary:has-text("알림 만들기")');
      const pick = ui.$('dialog[open] select');
      if (await pick.count()) { ui.ok(await ui.$('dialog[open] .btn-primary').isDisabled(), '법인 없이 올릴 수 있습니다'); await pick.selectOption({ index: 1 }); }
      await ui.shot('docs-alert');
      await ui.click('dialog[open] .btn-primary');
      await ui.page.waitForSelector('a:has-text("이어진 알림 보기")');
      if (live(ui)) { const d = await get(ui, `/api/docs/${await idOf(ui)}`); ui.ok(d.alert_id && (await ui.$('a:has-text("이어진 알림 보기")').getAttribute('href')) === `#alert-${d.alert_id}`, '알림이 이어지지 않았습니다'); }
      await ui.click('a:has-text("이어진 알림 보기")');
      ui.ok((await ui.hash).startsWith('#alert-'), '알림으로 가지 않았습니다');
    }],
    ['알아보지 못한 문서는 종류를 골라 직접 적는다', async (ui) => {
      await upload(ui, `메모-${ui.view}.txt`, `오늘 회의는 세 시입니다 ${ui.view} ${Date.now()}`);
      ui.ok((await h1(ui)).includes('알아보지 못했습니다'), `실패로 보이지 않습니다: ${await h1(ui)}`);
      await ui.shot('docs-unknown');
      await ui.$('.dc-fields select').first().selectOption('receipt');
      await ui.page.waitForSelector('.dc-fields .field:has-text("가맹점")');
      await ui.settle();
      await ui.$('.dc-fields .field').filter({ hasText: '합계' }).locator('input').fill('5000');
      await ui.click('.dc-foot .btn-primary');
      ui.ok(/찾지 못했습니다|찾았습니다|원장/.test(await h1(ui)), '적은 값으로 견주지 않았습니다');
      await remove(ui);
    }],
    ['목록에서 거르고 상세를 보고 돌아와도 조건이 남는다', async (ui) => {
      await ui.goto('#docs');
      await ui.click('.dc-list button:has-text("일치"):not(:has-text("불일치"))');
      await ui.$('.dc-list select').selectOption('bankbook');
      await ui.page.waitForFunction(() => /kind=bankbook/.test(location.hash));
      await ui.settle();
      if (live(ui)) { const r = await get(ui, `/api/docs?status=${encodeURIComponent('일치')}&kind=bankbook`); ui.ok(await ui.count(ui.phone ? '.dc-list .cards > li' : '.dc-list tbody tr') === r.total, '걸러진 수가 API와 다릅니다'); }
      const was = await ui.hash;
      await ui.click(ui.phone ? '.dc-list .cards > li' : '.dc-list tbody tr');
      ui.ok((await h1(ui)).includes('원장과 맞'), '일치 문장이 아닙니다');
      await ui.shot('docs-match');
      await ui.click('.page-head a:has-text("증빙 대사")');
      ui.ok(await ui.hash === was, `조건이 사라졌습니다: ${await ui.hash}`);
      await ui.fill('.dc-list input[type=search], .dc-list .searchbox input', '없는상대이름');
      await ui.page.waitForSelector('text=조건에 맞는 증빙이 없습니다');
      await ui.shot('docs-empty');
      await ui.click('text=조건 모두 지우기');
      ui.ok((await ui.hash) === '#docs', '조건이 지워지지 않았습니다');
    }],
    ['읽을 수 없는 파일은 까닭을 알려 주고 다시 올릴 수 있다', async (ui) => {
      await ui.goto('#docs');
      await ui.$('.drop input[type=file]').last().setInputFiles({ name: '그림.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>') });
      await ui.page.waitForSelector('.notice-bad');
      await ui.shot('docs-error');
      await ui.click('text=다른 파일 올리기');
      ui.ok(await ui.count('.drop') > 0, '올리는 자리로 돌아오지 않았습니다');
    }],
    ['읽는 동안 다른 화면으로 가도 끝나면 알려 준다', async (ui) => {
      await ui.page.route('**/api/docs', async (r) => { if (r.request().method() === 'POST') await new Promise((ok) => { setTimeout(ok, 1500); }); await r.continue(); });
      await ui.goto('#docs');
      await ui.$('.drop input[type=file]').last().setInputFiles({ name: `옮기기-${ui.view}.txt`, mimeType: 'text/plain', buffer: Buffer.from(receipt(ui, `옮기기식당${ui.view}`, '54,320')) });
      await ui.page.waitForSelector('.dc-stage');
      await ui.click('button:has-text("기다리지 않고 목록 보기")');
      ui.ok(await ui.count('.dc-busy') === 1, '읽고 있다는 말이 없습니다');
      await ui.goto('#board');
      await ui.page.locator('button:has-text("결과 보기")').click({ timeout: 30_000 });
      await ui.page.unroute('**/api/docs');
      await opened(ui);
      await remove(ui);
    }],
    ['아래 메뉴의 증빙 촬영을 누르면 카메라가 열린다', async (ui) => {
      await ui.goto('#board');
      const [chooser] = await Promise.all([ui.page.waitForEvent('filechooser'), ui.page.locator('a[href*="shoot=1"]').first().click()]);
      ui.ok(await chooser.element().getAttribute('capture') !== null, '카메라가 아니라 파일 고르기가 열립니다');
      await ui.settle();
      ui.ok(!(await ui.hash).includes('shoot'), '새로 고치면 카메라가 또 열립니다');
    }, 'phone'],
    ['자료가 없는 법인은 다음 할 일을 알려 준다', async (ui) => {
      await ui.scope('IN14');
      await ui.goto('#docs');
      // 연결 점검이 이 법인에 자료를 남겼으면 올릴 수 있어야 하고, 없으면 연결부터 하라고 해야 한다
      const { rows } = (await get(ui, '/api/entities?scope=ALL')).find((e) => e.entity_code === 'IN14');
      if (rows) ui.ok(await ui.count('.drop') > 0, '자료를 받은 법인인데 올리는 곳이 없습니다');
      else ui.ok(await ui.count('.drop') === 0 && await ui.count('.dc a[href="#connect"]') > 0, '연결을 안내하지 않습니다');
      await ui.shot('docs-preparing');
      await ui.scope('ALL');
    }],
    ['계열사 담당자는 그 법인의 증빙만 본다', async (ui) => {
      await ui.as('백승아');
      await ui.goto('#docs');
      if (live(ui)) { const r = await get(ui, '/api/docs?size=50'); ui.ok(r.rows.length > 0 && new Set(r.rows.map((x) => x.short_name)).size <= 2, '다른 법인의 증빙이 보입니다'); }
      ui.ok(await ui.count('.drop') > 0, '올리는 자리가 없습니다');
      await ui.shot('docs-entity');
    }],
    ['감사는 보기만 한다', async (ui) => {
      await ui.as('황');
      await ui.goto('#docs');
      ui.ok(await ui.count('.drop') === 0 && await ui.count('.dc-samples') === 0, '감사에게 올리는 자리가 보입니다');
      await ui.click('.dc-list button:has-text("불일치")');
      await ui.click(ui.phone ? '.dc-list .cards > li' : '.dc-list tbody tr');
      for (const t of ['알림 만들기', '확인 마치기', '읽은 값 고치기', '다른 거래로 바꾸기', '지우기']) ui.ok(await ui.$('main').getByText(t).count() === 0, `감사에게 '${t}'가 보입니다`);
      await ui.shot('docs-audit');
    }],
  ],
};

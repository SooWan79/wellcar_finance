// 화면 점검: 서버를 임시 폴더로 켜고, 처음 설정부터 인터뷰·분해·검토·승인·분석·산출물까지 브라우저로 눌러 봅니다.
//   LANG=C.UTF-8 NODE_PATH=$(npm root -g) node tests/ui_smoke.js      (SHOT_DIR을 주면 화면을 저장합니다)
// AI는 정해 둔 답을 돌려주는 시험용(tests/fake_ai.js)이고, 그래프DB는 실제(Ladybug)입니다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { fakeAi } from './fake_ai.js';
import { open, must, same, unzip, PHONE } from './ui_kit.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-ui-'));
const app = await createApp({ dataDir: dir, ai: fakeAi(), log: (m) => console.log('  서버:', m) });
await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
const base = `http://localhost:${app.server.address().port}`;
const { person, step, finish } = await open();
let ok = false;

try {
  const lead = await person('컨설턴트'), p = lead.page;
  let pid = '', invite = '', packed = null;
  const graph = () => p.evaluate(async (id) => (await (await fetch(`/api/p/${id}`)).json()).graph, pid);
  const names = async (t) => (await graph()).nodes.filter((n) => n.t === t).map((n) => n.name);
  const count = async (t) => (await graph()).nodes.filter((n) => n.t === t).length;

  await step('처음 설정: 코드가 틀리면 막고, 맞으면 관리자로 들어간다', async () => {
    await p.goto(base);
    await lead.sees('처음 사용 설정');
    await lead.shot('00-setup');
    await lead.fill({ '설정 코드': '00000000', 아이디: 'boss', 이름: '김컨설턴트', 비밀번호: 'long-enough-1', '비밀번호 한 번 더': 'long-enough-1' });
    await p.keyboard.press('Enter');
    await p.locator('.form-error').waitFor();
    await lead.fill({ '설정 코드': app.setupCode });
    await p.keyboard.press('Enter');
    await lead.sees('아직 프로젝트가 없습니다');
  });

  await step('새 프로젝트를 만든다. 빠진 칸은 알려 준다', async () => {
    await lead.click('새 프로젝트');
    await lead.click('만들기');
    await lead.sees('칸을 채워 주세요');
    await lead.fill({ '프로젝트 이름': '구매 업무 개선', 고객사: '가상 회사' });
    await lead.shot('01-project');
    await lead.click('만들기');
    await p.waitForURL(/#\/p\/\w+\/home/);
    pid = /#\/p\/(\w+)/.exec(p.url())[1];
    await lead.sees('구매 업무 개선');
  });

  await step('업무를 정하고 AI 인터뷰를 시작한다', async () => {
    await lead.click('업무와 인터뷰 추가');
    const box = p.locator('dialog');
    for (const [i, v] of ['경영지원', '구매 관리', '구매 요청 처리'].entries()) await box.locator('input').nth(i).fill(v);
    await lead.fill({ '답할 분': '박담당', 부서: '총무팀' });
    await lead.click('인터뷰 시작');
    await lead.sees('구매 요청 처리’는 왜 하는 일이고');
    await lead.shot('02-first-question');
  });

  await step('답하면 되짚고 다음을 묻는다. 보기와 예시 답도 쓸 수 있다', async () => {
    const box = p.locator('.next textarea');
    await lead.click('답하기');
    await p.locator('.next .form-error', { hasText: '답을 적어 주세요' }).waitFor();
    await box.fill('요청 부서가 물건을 신청하면 사서 검수까지 하는 일입니다.');
    await p.keyboard.press('Control+Enter');
    await lead.sees('요청서가 들어온 뒤 물건을 받을 때까지');
    await lead.sees('물건이 들어올 때까지 책임지는 일이군요');
    await p.locator('.hint', { hasText: '요청을 확인하고' }).click();
    must((await box.inputValue()).startsWith('요청을 확인하고'), '보기를 누르면 답 칸에 들어간다');
    await lead.click('예시 답 만들기');
    await p.waitForFunction(() => /발주서를 보내고/.test(document.querySelector('.next textarea').value) && !document.querySelector('.next textarea').disabled);
    await lead.click('답하기');
    await lead.sees('업체를 고를 때 어떤 자료를');
    await box.fill('견적서를 메일로 받고, 예산 현황표를 같이 봅니다. 목록을 두 번 적는 게 번거롭습니다.');
    await lead.click('답하기');
    await lead.sees('필요한 내용을 모두 여쭸습니다');
    await lead.sees('파악한 내용 100%');
    await lead.shot('03-interview-done');
  });

  await step('AI가 L7까지 나누는 동안 진행이 보이고, 끝나면 흐름도로 간다', async () => {
    await lead.click('AI로 L7까지 나누기');
    await p.locator('.coming li').first().waitFor();
    await lead.toast('L4~L7');
    await p.locator('.toast button', { hasText: '흐름도 보기' }).click();
    await p.locator('.map').first().waitFor();
    const g = await graph(), levels = [4, 5, 6, 7].map((l) => g.nodes.filter((n) => n.t === 'Unit' && n.level === l).length);
    same(levels, [3, 5, 6, 9], 'L4~L7 개수');
    await lead.sees('견적 비교');
    await lead.shot('04-map');
  });

  await step('흐름도: 단계를 바꾸고, 데이터를 켜고, 업무를 누르면 정의가 열린다', async () => {
    for (const l of ['L4', 'L6', 'L7', 'L5']) { await lead.click(l, { exact: true }); await p.waitForTimeout(80); }
    await p.getByLabel('데이터 표시').check();
    await lead.sees('구매 요청서');
    await p.locator('.map .box[aria-label*="견적 비교"] rect').first().click();
    await p.locator('.side-panel h2', { hasText: '견적 비교' }).waitFor();
    for (const t of ['Input', '공유 데이터', 'Output', '연결 업무', '근거가 된 답변']) await p.locator('.side-panel h3', { hasText: t }).first().waitFor();
    must(await p.locator('.def-io li', { hasText: '요청 목록' }).count() > 0, '앞 업무가 만든 데이터가 Input으로 이어진다');
    await lead.shot('05-unit');
  });

  await step('정의를 고치고 되돌린다', async () => {
    const panel = p.locator('.side-panel');
    await panel.getByRole('button', { name: /걸리는 시간/ }).first().click();
    await panel.getByLabel('걸리는 시간').fill('사흘쯤');
    await p.keyboard.press('Enter');
    await lead.toast('걸리는 시간');
    await panel.getByText('사흘쯤').first().waitFor();
    await p.locator('.toast button', { hasText: '되돌리기' }).last().click();
    await p.waitForFunction(() => !/사흘쯤/.test(document.querySelector('.side-panel .def').innerText));
    await panel.locator('.adder').first().click();
    await panel.locator('input.field').last().fill('거래처 목록');
    await p.keyboard.press('Enter');
    await panel.locator('.def-io li', { hasText: '거래처 목록' }).waitFor();
    must((await names('Data')).includes('거래처 목록'), '새 Input이 저장된다');
    await panel.locator('.def-io li', { hasText: '거래처 목록' }).hover(); // 고치는 단추는 줄에 올렸을 때 나온다
    await panel.locator('.def-io li', { hasText: '거래처 목록' }).getByRole('button', { name: /빼기/ }).click();
    await p.waitForFunction(() => !/거래처 목록/.test(document.querySelector('.side-panel .def').innerText));
    must(!(await names('Data')).includes('거래처 목록'), '쓰는 곳이 없어진 새 데이터는 남지 않는다');
  });

  await step('연결·데이터 그림과 정의표', async () => {
    await lead.click('연결·데이터');
    await lead.sees('공유 데이터');
    await lead.shot('06-context');
    await lead.click('정의표');
    await p.locator('.def-table tbody tr').first().waitFor();
    must(await p.locator('.def-table tbody tr').count() >= 5, '정의표에 하위 업무가 모두 나온다');
    await lead.shot('07-table');
  });

  await step('검증에서 찾은 빈칸을 다시 묻고, 답을 반영한다', async () => {
    await lead.menu('인터뷰');
    await lead.click('빠진 것 보완 질문 만들기');
    await p.locator('.next .tag', { hasText: '보완 질문' }).waitFor();
    must(await count('Answer') > 3, '보완 질문이 생긴다');
    await p.locator('.next textarea').fill('견적서는 업체가 메일로 보내 줍니다. 회사 밖에서 받는 자료입니다.');
    await lead.click('답하기');
    await lead.click(/새 답변 1개 반영하기/);
    await lead.toast('새 답변 1개를 반영했습니다');
    const g = await graph();
    same(g.nodes.find((n) => n.name === '업체 견적서').isExternal, true, '범위 밖에서 받는 자료로 바뀐다');
    same(g.nodes.find((n) => n.name === '입고 검수').effort, '반나절', '걸리는 시간이 채워진다');
  });

  await step('참고 자료와 텍스트로 넣기', async () => {
    await lead.click('참고 자료 붙이기');
    await lead.fill({ '자료 이름': '구매 규정', 내용: '백만 원이 넘으면 견적을 세 곳에서 받는다.' });
    await lead.click('붙이기', { exact: true });
    await lead.sees('구매 규정');
    await lead.click('텍스트로 넣기');
    await lead.fill({ '업무 목록': '정산 | @재무팀 | <발주서 | >지급 전표\n  세금계산서 확인\n    금액 대조\n  전표 만들기' });
    await lead.click('넣기', { exact: true });
    await p.waitForFunction(() => /L4 4개/.test(document.querySelector('.talk-side').innerText));
  });

  await step('데이터: 거르고, 업무×데이터로 보고, 책임 부서를 정한다', async () => {
    await lead.menu('데이터');
    await p.locator('.data-table tbody tr').first().waitFor();
    await p.getByLabel('데이터 이름으로 찾기').fill('예산');
    await p.waitForFunction(() => document.querySelectorAll('.data-table tbody tr').length === 1);
    await p.locator('.data-table tbody tr').first().click();
    const panel = p.locator('.side-panel');
    await panel.locator('h2', { hasText: '예산 현황표' }).waitFor();
    await panel.getByRole('button', { name: /책임 부서/ }).first().click();
    await panel.getByLabel('책임 부서').fill('재무팀');
    await p.keyboard.press('Enter');
    await lead.toast('책임');
    await p.getByLabel('데이터 이름으로 찾기').fill('');
    await lead.shot('07-data');
    await lead.click('업무×데이터');
    await p.locator('.matrix .use.share').nth(1).waitFor(); // 두 업무가 함께 쓴다
  });

  await step('찾기: / 를 누르고 이름을 적어 바로 간다', async () => {
    await p.locator('main').click({ position: { x: 5, y: 5 } });
    await p.keyboard.press('/');
    await p.locator('dialog input').fill('발주서 만들');
    await p.keyboard.press('Enter');
    await p.locator('.side-panel h2', { hasText: '발주서 만들어 보내기' }).waitFor();
  });

  await step('현업을 초대하고, 현업은 휴대폰에서 링크로 바로 들어온다', async () => {
    await p.evaluate((id) => { location.hash = `#/p/${id}/people`; }, pid);
    await lead.click('현업 초대');
    await lead.fill({ 이름: '박담당', 부서: '총무팀' });
    await lead.click('링크 만들기');
    invite = await p.locator('.invite-link input').inputValue();
    must(/#\/join\/[\w-]{20,}$/.test(invite), '링크 모양');
    await lead.click('닫기');
    await p.locator('.table td', { hasText: '박담당' }).waitFor();
  });

  const sme = await person('현업', PHONE), m = sme.page;
  await step('현업: 할 일이 보이고, 산출물·구성원 화면은 없다', async () => {
    await m.goto(invite);
    await sme.sees('확인할 내용이');
    must(!/산출물|구성원/.test(await m.locator('nav.bottom').innerText()), '컨설턴트 화면은 숨긴다');
    must(!(await m.evaluate(() => location.hash)).includes('join'), '초대 토큰이 주소에 남지 않는다');
    await sme.fits('현업 개요');
    await sme.shot('08-sme-home');
  });

  await step('현업: 한 건씩 맞다고 하고, 다른 것은 고칠 점을 남긴다', async () => {
    await sme.follow('확인하기');
    await m.locator('.paper').waitFor();
    await sme.fits('현업 검토');
    await sme.shot('09-sme-review');
    must((await m.getByLabel('볼 장 고르기').innerText()).startsWith('업무 개요'), '맨 앞 장은 업무 전체를 본다');
    await m.locator('.paper h3', { hasText: '큰 단계' }).waitFor();
    for (let i = 0; i < 2; i++) { // 업무 개요 한 장, 액티비티 한 장
      const now = await m.locator('.paper h2').innerText();
      await sme.click(/모두 맞습니다/);
      await m.waitForFunction((t) => document.querySelector('.paper h2').innerText !== t, now);
      same(await m.evaluate(() => scrollY), 0, '다음 장은 맨 위부터 보인다');
    }
    await m.locator('.sheet-bar').getByRole('button', { name: '고칠 것이 있습니다' }).click();
    await m.locator('dialog textarea').fill('예산은 재무팀이 확인합니다.');
    await sme.click('남기기');
    await m.locator('.margin .comment', { hasText: '재무팀이 확인합니다' }).waitFor();
  });

  await step('컨설턴트: 새로 고치지 않아도 수정 요청이 보이고, 고쳐서 닫는다', async () => {
    await lead.menu('개요');
    await p.getByText('수정 요청이 1건').first().waitFor({ timeout: 9000 });
    await lead.shot('10-home');
    await p.locator('li', { hasText: '수정 요청이 1건' }).getByRole('link').first().click();
    await lead.sees('예산은 재무팀이 확인합니다');
    await lead.click('고쳤습니다');
    await lead.sees('남은 의견이나 수정 요청이 없습니다').catch(() => lead.sees('없습니다'));
  });

  await step('검증 결과를 보고 예외로 인정한다', async () => {
    await lead.click(/검증 결과/);
    await p.locator('.finding').first().waitFor();
    await lead.shot('11-check');
    const before = await p.locator('.finding').count();
    await p.getByRole('button', { name: '예외로 인정' }).first().click();
    await lead.fill({ 까닭: '다음 단계에서 정하기로 함' });
    await lead.click('인정하기');
    await p.waitForFunction((n) => document.querySelectorAll('.finding').length === n - 1, before);
  });

  await step('승인: 현업이 확인한 것만 도장을 찍는다', async () => {
    await lead.click('검토표');
    await p.getByLabel('보여 줄 것').selectOption('checked');
    same(await p.locator('.sheet-list li a').count(), 2, '현업이 확인한 두 장만 나온다');
    for (const at of ['last', 'first']) {
      await p.locator('.sheet-list li a')[at]().click();
      await lead.click(/^승인 \(/);
      await p.locator('.seal').waitFor();
    }
    await lead.shot('12-approved');
    const g = await graph();
    must(g.nodes.some((n) => n.status === 'approved' && n.approvedBy === '김컨설턴트' && n.checkedBy === '박담당(총무팀)'), '누가 확인하고 승인했는지 남는다');
  });

  await step('자판만으로 하나씩 확인하고 이름을 고친다. 커서는 하던 자리에 남는다', async () => {
    await p.getByLabel('보여 줄 것').selectOption('open');
    await p.locator('.sheet-list li a', { hasText: /[4-9]건/ }).first().click();
    await p.waitForFunction(() => document.querySelectorAll('.paper .tickbox').length > 1);
    const boxes = p.locator('.paper .tickbox'), before = await boxes.count();
    await boxes.first().focus();
    await p.keyboard.press('Enter');
    await p.waitForFunction((n) => document.querySelectorAll('.paper .tickbox').length < n, before);
    await p.waitForFunction(() => document.activeElement?.classList.contains('tickbox'));
    const name = p.locator('.task .edit.inline').first(), was = (await name.innerText()).trim();
    await name.focus();
    await p.keyboard.press('Enter');
    await p.locator('.task input.field').fill(`${was} 다시`);
    await p.keyboard.press('Enter');
    await p.waitForFunction((t) => document.activeElement?.classList.contains('edit') && document.activeElement.innerText.trim() === t, `${was} 다시`);
    await p.locator('.toast button', { hasText: '되돌리기' }).click();
    await p.waitForFunction((t) => document.querySelector('.task .edit.inline').innerText.trim() === t, was);
  });

  await step('부서 이름을 정리하고, 태블릿 폭에서도 넘치지 않는다', async () => {
    await lead.menu('개요');
    await lead.click('부서·시스템 이름');
    await p.locator('dialog').getByRole('button', { name: /^부서 이름 고치기: 총무팀/ }).click();
    await p.locator('dialog input.field').fill('총무지원팀');
    await p.keyboard.press('Enter');
    await p.locator('dialog').getByRole('button', { name: /총무지원팀/ }).first().waitFor();
    must((await names('Org')).includes('총무지원팀') && !(await names('Org')).includes('총무팀'), '이름을 바꾸면 모든 업무에 반영된다');
    await p.locator('dialog').getByRole('button', { name: /총무지원팀/ }).first().click();
    await p.locator('dialog input.field').fill('총무팀');
    await p.keyboard.press('Enter');
    await p.locator('dialog').getByRole('button', { name: /^부서 이름 고치기: 총무팀/ }).waitFor();
    await lead.click('닫기');
    await p.setViewportSize({ width: 880, height: 1000 });
    for (const t of ['개요', '인터뷰', '프로세스', '데이터', '그래프 분석', '검토', '산출물']) { await lead.menu(t); await lead.fits(`태블릿 ${t}`); }
    await lead.menu('프로세스');
    await lead.click('업무 구조');
    await p.locator('.side-tree .tree').waitFor({ state: 'visible' });
    await lead.click('업무 구조 접기');
    await p.locator('.side-tree').waitFor({ state: 'hidden' });
    await p.setViewportSize({ width: 1440, height: 900 });
  });

  await step('현업은 승인된 것을 고칠 수 없다', async () => {
    await m.evaluate((id) => { location.hash = `#/p/${id}/review`; }, pid);
    await m.locator('.paper').waitFor();
    const sheet = await m.evaluate(async (id) => { const g = (await (await fetch(`/api/p/${id}`)).json()).graph; return g.nodes.find((n) => n.t === 'Unit' && n.level === 6 && n.status === 'approved')?.id; }, pid);
    must(sheet, '승인된 태스크가 있어야 한다');
    await m.evaluate(([id, u]) => { location.hash = `#/p/${id}/map/${u}?sel=${u}`; }, [pid, sheet]);
    await m.locator('.side-panel .def-head .mark.approved').waitFor({ timeout: 12000 }); // 승인한 것이 현업 화면에 저절로 도착한 뒤에 봅니다
    same(await m.locator('.side-panel .def-moves').count(), 0, '옮기기·지우기 단추가 없다');
  });

  await step('이력에서 하나를 골라 되돌린다', async () => {
    await lead.menu('검토');
    await lead.click('수정 이력');
    await p.locator('.history li').first().waitFor();
    const all = await p.locator('.history li').count();
    must(all > 8, '이력이 쌓인다');
    await p.locator('.history li', { hasText: '책임' }).first().getByRole('button', { name: '되돌리기' }).click();
    await p.locator('.history li.undone').first().waitFor();
  });

  await step('그래프 분석 12가지와 Cypher 직접 질의', async () => {
    await lead.menu('그래프 분석');
    for (const kind of ['ahead', 'back', 'path', 'around']) {
      await lead.go(`#/p/${pid}/graph?kind=${kind}`, '.starters');
      const chip = p.locator('.starters .hint').first();
      if (await chip.count()) { await chip.click(); await p.locator('.analyze-main .found, .analyze-main .around, .analyze-main .empty').first().waitFor(); }
    }
    for (const kind of ['links', 'shared', 'hand', 'loop', 'manual', 'issue', 'system']) { await lead.go(`#/p/${pid}/graph?kind=${kind}`, '.analyze-main .table, .analyze-main .empty'); await lead.fits(`분석 ${kind}`); }
    await lead.go(`#/p/${pid}/graph?kind=cypher`, '.console');
    for (const x of await p.locator('.console .hint').allInnerTexts()) {
      await p.locator('.console .hint', { hasText: x }).first().click();
      await p.waitForTimeout(60);
      await p.locator('.console .found, .console .empty').first().waitFor();
      must(!(await p.locator('.console .form-error').count()), `예시 질의 ‘${x}’가 실패: ${await p.locator('.console .form-error').allInnerTexts()}`);
    }
    await p.locator('.console textarea').fill('MATCH (n:Unit) DELETE n');
    await lead.click('실행');
    await p.locator('.console .form-error').waitFor();
    await lead.shot('13-cypher');
  });

  await step('산출물: 엑셀, PPT, 그림, Cypher, 프로젝트 파일을 받는다', async () => {
    await lead.menu('산출물');
    await p.locator('.preview img').waitFor();
    await lead.shot('14-files');
    const said = '목록을 두 번 적는 게 번거롭습니다', book = async () => { const f = await lead.save(() => lead.click('엑셀 받기')); must(/As-Is 정의서 .*\.xlsx$/.test(f.name), f.name); return unzip(f.bytes()); };
    const plain = await book(), all = (z) => [...z].filter(([n]) => n.endsWith('.xml')).map(([, d]) => d.toString()).join('');
    must([...plain.keys()].some((n) => n.startsWith('xl/media/')), '흐름도 그림이 들어 있다');
    must(all(plain).includes('업체 선정') && !all(plain).includes(said), '업무는 들어가고 인터뷰 원문은 빠진다');
    await p.getByLabel('흐름도 그림 넣기').uncheck();
    await p.getByLabel('인터뷰 원문과 검토 의견 넣기').check();
    const full = await book();
    must(![...full.keys()].some((n) => n.startsWith('xl/media/')) && all(full).includes(said), '그림을 빼고 원문을 넣는다');
    const deck = await lead.save(() => lead.click('PPT 받기'));
    must(/흐름도 .*\.pptx$/.test(deck.name) && [...unzip(deck.bytes()).keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).length > 1, 'PPT 장 수');
    const svg = await lead.save(() => lead.click('SVG 받기'));
    must(/흐름도 L5\.svg$/.test(svg.name) && svg.text().startsWith('<svg'), `SVG ${svg.name}`);
    const png = await lead.save(() => lead.click('PNG 받기'));
    same([...png.bytes().subarray(0, 4)], [137, 80, 78, 71], 'PNG 머리글');
    const script = await lead.save(() => lead.click('Cypher 받기'));
    must(script.name.endsWith('.cypher') && script.text().includes('MERGE (n:Unit') && !script.text().includes(said), 'Cypher 스크립트');
    const json = await lead.save(() => lead.click('JSON 받기'));
    packed = json.text();
    same(JSON.parse(packed).format, 'pi-studio', '프로젝트 파일');
  });

  await step('받은 프로젝트 파일을 새 프로젝트로 불러온다', async () => {
    const units = await count('Unit');
    await lead.go('#/', '.projects');
    await lead.click('파일 불러오기');
    await p.locator('dialog input[type=file]').setInputFiles({ name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(packed) });
    await lead.click('불러오기', { exact: true });
    await p.waitForFunction((old) => /#\/p\/\w+\/home/.test(location.hash) && !location.hash.includes(old), pid);
    const made = /#\/p\/(\w+)/.exec(p.url())[1];
    same(await p.evaluate(async (id) => (await (await fetch(`/api/p/${id}`)).json()).graph.nodes.filter((n) => n.t === 'Unit').length, made), units, '업무 수');
  });

  await step('예시 프로젝트를 만들고 모든 화면을 PC와 휴대폰에서 연다', async () => {
    await lead.go('#/', '.projects');
    await lead.click('예시 만들기');
    await p.waitForFunction(() => /#\/p\/\w+\/home/.test(location.hash) && /A사 업무 재설계/.test(document.body.innerText));
    const demo = /#\/p\/(\w+)/.exec(p.url())[1], phone = await person('컨설턴트 휴대폰', PHONE), q = phone.page;
    await phone.ctx.addCookies(await lead.ctx.cookies());
    await q.goto(base);
    const g = await p.evaluate(async (id) => (await (await fetch(`/api/p/${id}`)).json()).graph, demo), l3 = g.nodes.filter((n) => n.t === 'Unit' && n.level === 3).map((n) => n.id), unit = g.nodes.find((n) => n.name === '취합 파일 만들기').id, data = g.nodes.find((n) => n.name === '부문 계획서').id;
    const all = ['home', 'talk', ...l3.flatMap((u) => [`map/${u}`, `map/${u}?view=link`, `map/${u}?view=table`, `review/${u}`, `review/${u}?tab=check`, `review/${u}?tab=notes`]), `map/${unit}?sel=${unit}`, 'data', 'data?view=matrix', `data/${data}`, 'graph', 'review?tab=history', 'files', 'people'];
    await Promise.all([lead, phone].map(async (who) => {
      for (const at of all) {
        await who.go(`#/p/${demo}/${at}`, 'main');
        await who.page.waitForTimeout(90);
        await who.fits(at);
        must(!/undefined|NaN|\[object/.test(await who.page.evaluate(() => document.querySelector('main').innerText)), `${at}에 빈 값이 보인다`);
      }
    }));
    await phone.shot('15-phone', { fullPage: false });
  });

  await step('업무 일부의 흐름도: 이어지는 업무 이름표를 누르면 그 업무가 열린다', async () => {
    const id = /#\/p\/(\w+)/.exec(p.url())[1], part = await p.evaluate(async (pid) => (await (await fetch(`/api/p/${pid}`)).json()).graph.nodes.find((n) => n.name === '전사 손익 작성·조정').id, id);
    await lead.go(`#/p/${id}/map/${part}`, '.map-svg');
    must(await p.locator('.box.away').count() >= 3, '앞 업무, 다음 업무, 되돌아온 곳');
    await p.getByRole('button', { name: '이어지는 업무 4 사업계획 확정·배포' }).click();
    await p.locator('.def-head h2', { hasText: '사업계획 확정·배포' }).waitFor();
    await lead.shot('15-part');
  });

  await step('계정을 만들고, 새 계정으로 들어와 비밀번호를 바꾼다', async () => {
    await lead.go('#/users', '.table');
    await lead.click('계정 만들기');
    await lead.fill({ 아이디: 'lee', 이름: '이컨설턴트', '처음 비밀번호': 'short' });
    await lead.click('만들기', { exact: true });
    await p.locator('dialog .form-error').waitFor(); // 너무 짧은 비밀번호는 막는다
    await lead.fill({ '처음 비밀번호': 'lee-pass-12' });
    await lead.click('만들기', { exact: true });
    await p.locator('td', { hasText: '이컨설턴트' }).waitFor();
    await lead.shot('16-users');
    await lead.click('내 메뉴');
    await lead.click('로그아웃');
    await lead.fill({ 아이디: 'lee', 비밀번호: 'lee-pass-12' });
    await p.keyboard.press('Enter');
    await lead.sees('아직 프로젝트가 없습니다'); // 구성원이 아닌 프로젝트는 보이지 않는다
    await lead.go('#/password', 'form');
    await lead.fill({ '지금 비밀번호': 'lee-pass-12', '새 비밀번호': 'lee-pass-34', '새 비밀번호 한 번 더': 'lee-pass-34' });
    await lead.click('바꾸기', { exact: true });
    await lead.toast('비밀번호를 바꿨습니다');
  });
  ok = true;
} catch (e) { console.log(`\n${e.message}`); } finally {
  const clean = await finish();
  await app.close();
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(ok && clean ? 0 : 1);
}

// 심층 분석 점검: 고르고, 시작하고, 단계와 근거를 보고, 멈추고, 보고서를 읽고, 저장하고, 지운다
import { readFileSync } from 'node:fs';

const api = (ui, path, init) => ui.page.evaluate(async ([p, i]) => { const r = await fetch(p, { ...i, headers: { 'x-requested-with': 'risk-monitor', 'content-type': 'application/json' } }); return r.ok ? r.json() : { status: r.status }; }, [path, init]);
const live = (ui) => ui.live;
const start = async (ui, title) => {
  await ui.goto('#agent');
  const b = ui.$(`.ag-books button:has-text("${title}")`);
  if (await b.getAttribute('aria-pressed') !== 'true') await b.click();
  await ui.$('.ag-goal .btn-primary').click();
};
let made = '';

export default {
  name: '심층 분석', user: 'risk',
  steps: [
    ['목표가 비면 시작할 수 없고, 준비된 조사를 고르면 채워진다', async (ui) => {
      await ui.goto('#agent');
      ui.ok(await ui.$('.ag-goal .btn-primary').isDisabled(), '목표가 없는데 시작할 수 있습니다');
      ui.ok(await ui.count('.ag-books li') === 9, '준비된 조사가 9개가 아닙니다');
      await ui.shot('agent');
      await ui.$('.ag-books button').nth(1).click();
      const goal = await ui.$('.ag-goal textarea').inputValue();
      ui.ok(goal.includes('계좌'), `목표가 채워지지 않았습니다: ${goal}`);
      if (live(ui)) ui.ok((await api(ui, '/api/agent/playbooks'))[1].goal === goal, 'API의 목표와 다릅니다');
      await ui.$('.ag-books button').nth(1).click();
      ui.ok(await ui.$('.ag-goal textarea').inputValue() === '', '다시 누르면 비워져야 합니다');
    }],
    ['막대 차트에 법인 이름이 하나도 빠지지 않는다', async (ui) => {
      if (!live(ui)) return;
      const at = (await api(ui, '/api/agent/reports')).find((r) => r.title === '그룹 리스크 주간 브리핑');
      await ui.goto(`#report-${at.id}`);
      const chart = ui.$('.hbars-side').first();
      const names = await chart.locator('.hb-label').allInnerTexts();
      ui.ok(names.length >= 10 && names.every((n) => n.trim()), `막대의 이름이 빠졌습니다: ${names.join(', ')}`);
      ui.ok(await chart.locator('.hb-track').count() === names.length * 2, '두 계열의 막대가 모두 있지 않습니다');
    }],
    ['단계가 하나씩 나오고 근거가 보이며, 단계를 누르면 그때의 근거가 나온다', async (ui) => {
      await start(ui, '바뀐 계좌로 나간 지급 추적');
      await ui.$('.ag-step').nth(1).waitFor();
      ui.ok(await ui.count('.ag-step') < 6, '단계가 한꺼번에 나왔습니다');
      await ui.$('.ag-step').nth(2).waitFor();
      ui.ok(await ui.count('.ag-found') >= 1, '알아낸 것이 없습니다');
      await ui.$('.ag-step button').first().click();
      const title = await ui.text(ui.phone ? '.ag-inline h3' : '.ag-look h2');
      ui.ok(title === '계좌를 바꾼 거래처', `첫 단계의 근거가 아닙니다: ${title}`);
      await ui.shot('agent-live');
    }],
    ['다른 화면에 다녀와도 이어지고, 끝나면 보고서로 간다', async (ui) => {
      await ui.goto('#boards');
      await ui.goto('#agent');
      ui.ok(await ui.count('.ag-step') >= 3, '조사가 이어지지 않았습니다');
      await ui.page.waitForFunction(() => location.hash.startsWith('#report-'), undefined, { timeout: 30_000 });
      await ui.settle();
      made = await ui.hash;
      if (live(ui)) {
        const r = await api(ui, `/api/agent/reports/${made.slice(8)}`);
        ui.ok((await ui.text('.ag-lead h1')).replace(/\s/g, '') === r.headline.replace(/\s/g, ''), '첫 문장이 API와 다릅니다');
        ui.ok(await ui.count('.ag-finding') === r.findings.length, '발견 수가 다릅니다');
        ui.ok(await ui.count(ui.phone ? '.ag-todo .cards > li' : '.ag-todo tbody tr') === r.actions.length, '할 일 수가 다릅니다');
      }
      ui.ok(await ui.count('.circle') === 1, '동그라미는 하나여야 합니다');
      ui.ok(await ui.count('.ag-finding .chart') >= 1, '근거 차트가 없습니다');
      await ui.$('.ag-related .al-line').first().waitFor();
      await ui.shot('report');
    }],
    ['조사한 단계를 펴 보고, 관련 알림으로 갔다가 돌아온다', async (ui) => {
      ui.ok(!(await ui.$('.ag-how .ag-step').first().isVisible()), '단계가 처음부터 펼쳐져 있습니다');
      await ui.click('.ag-how summary');
      ui.ok(await ui.$('.ag-how .ag-step').first().isVisible(), '단계가 펴지지 않습니다');
      await ui.click('.ag-related .al-line');
      ui.ok((await ui.hash).startsWith('#alert-'), '알림으로 가지 않았습니다');
      await ui.page.goBack();
      await ui.settle();
      ui.ok(await ui.hash === made, '보고서로 돌아오지 않았습니다');
    }],
    ['저장한 HTML 파일이 혼자 열리고 차트와 표가 들어 있다', async (ui) => {
      const [file] = await Promise.all([ui.page.waitForEvent('download'), ui.$('.ag .btn-primary').click()]);
      ui.ok(/^심층 분석 .+\d{4}-\d{2}-\d{2}\.html$/.test(file.suggestedFilename()), `파일 이름: ${file.suggestedFilename()}`);
      const html = readFileSync(await file.path(), 'utf8');
      ui.ok(html.includes('<svg') && html.includes('p-table') && !/<script|https?:\/\/(?!www\.w3\.org)/.test(html), '차트와 표가 없거나 밖을 부르는 것이 있습니다');
      const page = await ui.page.context().newPage();
      await page.setContent(html);
      const got = await page.evaluate(() => ({ h: document.querySelector('h1').innerText, over: document.documentElement.scrollWidth - innerWidth, chart: document.querySelector('.chart svg')?.getBoundingClientRect().width ?? 0, button: document.querySelectorAll('button').length }));
      await page.close();
      ui.ok(got.h.length > 10 && got.chart > 100 && !got.button, `파일 내용: ${JSON.stringify(got)}`);
    }],
    ['멈추면 보고서가 남지 않고, 목표를 고칠 수 있다', async (ui) => {
      const before = live(ui) ? (await api(ui, '/api/agent/reports')).length : 0;
      await start(ui, '재고와 폐기 점검');
      await ui.$('.ag-step').nth(1).waitFor();
      await ui.$('.page-head button:has-text("멈추기")').click();
      ui.ok((await ui.text('h1')).includes('멈췄습니다'), '멈춘 표시가 없습니다');
      ui.ok(await ui.count('.ag-log .spin') === 0, '멈췄는데 돌고 있는 표시가 있습니다');
      await ui.page.waitForTimeout(400);
      if (live(ui)) ui.ok((await api(ui, '/api/agent/reports')).length === before, '멈춘 조사가 저장됐습니다');
      await ui.click('.page-head button:has-text("목표 고치기")');
      ui.ok((await ui.$('.ag-goal textarea').inputValue()).includes('재고'), '적던 목표가 사라졌습니다');
      await ui.fill('.ag-goal textarea', '');
    }],
    ['바로 보고서로 건너뛰고, 다시 분석하고, 만든 사람이 지운다', async (ui) => {
      await ui.goto(made);
      await ui.click('.ag button:has-text("다시 분석")');
      await ui.click('.page-head button:has-text("바로 보고서 보기")');
      await ui.page.waitForFunction((m) => location.hash.startsWith('#report-') && location.hash !== m, made, { timeout: 15_000 });
      await ui.settle();
      for (const at of [await ui.hash, made]) {
        await ui.goto(at);
        await ui.click('[aria-label="보고서 메뉴"]');
        await ui.click('[role=menuitem]:has-text("보고서 지우기")');
        await ui.click('dialog[open] .btn-danger');
        ui.ok(await ui.hash === '#agent', '목록으로 돌아가지 않았습니다');
        if (live(ui)) ui.ok((await api(ui, `/api/agent/reports/${at.slice(8)}`)).status === 404, '지워지지 않았습니다');
      }
      await ui.goto(made);
      ui.ok((await ui.text('main')).includes('볼 수 없습니다'), '지운 보고서의 안내가 없습니다');
    }],
    ['끊기면 까닭을 알리고 다시 할 수 있다', async (ui) => {
      if (!live(ui)) return;
      await ui.page.route('**/api/agent', (r) => r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '{"t":"text","delta":"먼저 자료를 봅니다."}\n{"t":"error","message":"언어 모델이 답하지 않았습니다. 잠시 뒤 다시 해 주세요."}\n' }));
      await start(ui, '재고와 폐기 점검');
      await ui.$('.notice-bad').waitFor();
      ui.ok((await ui.text('.notice-bad')).includes('답하지 않았습니다') && await ui.count('.ag-say') === 1, '오류 안내가 없습니다');
      await ui.page.unroute('**/api/agent');
      await ui.click('.page-head button:has-text("목표 고치기")');
      await ui.fill('.ag-goal textarea', '');
    }],
    ['자료가 없는 법인은 아직 알 수 없다고 한다', async (ui) => {
      if (!live(ui)) return;
      await ui.goto('#agent');
      await ui.scope('IN14');
      await start(ui, '바뀐 계좌로 나간 지급 추적');
      await ui.page.waitForFunction(() => location.hash.startsWith('#report-'), undefined, { timeout: 20_000 });
      await ui.settle();
      ui.ok((await ui.text('.ag-lead')).includes('아직 알 수 없다'), '자료 없음 안내가 없습니다');
      ui.ok(await ui.count('.ag-todo') === 0, '할 일이 없는데 표가 있습니다');
      await ui.shot('report-empty');
      await api(ui, `/api/agent/reports/${(await ui.hash).slice(8)}`, { method: 'DELETE' });
      await ui.goto('#agent');
      await ui.scope('ALL');
    }],
    ['맡은 법인의 보고서만 보이고, 남의 보고서는 지울 수 없다', async (ui) => {
      await ui.as('황보람');
      await ui.goto('#agent');
      await ui.click('.ag-past a:has-text("리테일")');
      ui.ok(await ui.count('.ag-lead') === 1 && await ui.count('[aria-label="보고서 메뉴"]') === 0, '남의 보고서에 지우기가 있습니다');
      await ui.as('백승아');
      ui.ok(await ui.count('.ag-lead') === 0, '맡지 않은 법인의 보고서가 보입니다');
      await ui.goto('#agent');
      ui.ok(!(await ui.text('main')).includes('함정담'), '다른 법인의 보고서가 목록에 있습니다');
    }],
  ],
};

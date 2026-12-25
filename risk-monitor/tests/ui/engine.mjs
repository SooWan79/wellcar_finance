// 탐지 엔진 점검. 민감도를 바꾸는 탐지기를 폭마다 달리하고 끝나면 되돌린다. 점검 실행은 한 폭에서만 한다.
const get = (ui, path) => ui.page.evaluate(async (p) => (await fetch(p, { headers: { 'x-requested-with': 'risk-monitor' } })).json(), path);
const num = (s) => Number(/[\d,]+/.exec(s)[0].replace(/,/g, ''));
const MINE = { wide: ['AI-PAY', 'KR20', '케미칼'], phone: ['AI-NET', 'KR30', '건설'], dark: ['AI-TXT', 'KR40', '리테일'] };
const line = (ui, box) => (ui.phone ? `${box} .cards > *` : `${box} tbody tr`);

export default {
  name: '탐지 엔진', user: 'risk',
  steps: [
    ['첫 문장과 탐지기별 수가 서버의 자료와 같다', async (ui) => {
      await ui.goto('#engine');
      const [list, runs] = [await get(ui, '/api/detectors?scope=ALL'), await get(ui, '/api/runs')];
      const h1 = await ui.text('main h1');
      ui.ok(runs[0].created + runs[0].reopened ? h1.includes(`${runs[0].created + runs[0].reopened}건`) : h1.includes('새로 나온 알림은 없습니다'), `첫 문장이 마지막 점검과 다릅니다: ${h1}`);
      ui.ok(await ui.count(line(ui, '.eg-main .sheet-flush')) === list.length, '탐지기 수가 다릅니다');
      ui.ok(num((await ui.text('.eg-main .sheet-flush h2')).replace('90일', '')) === list.reduce((a, d) => a + d.flagged, 0), '찾은 건수가 다릅니다');
      ui.ok(!h1.includes('그룹 전체에'), '모두 보는 사람에게 그룹 전체라고 거듭 말합니다');
      await ui.shot('detectors');
    }],
    ['운영 중인 법인이 없는 범위에서는 점검했다고 하지 않고 할 일을 말한다', async (ui) => {
      await ui.scope('IN14'); await ui.goto('#engine');
      const t = await ui.text('.page-head');
      ui.ok(t.includes('점검할 법인이 없습니다') && t.includes('준비 중') && !t.includes('초 만에'), `점검한 것처럼 말합니다: ${t}`);
      ui.ok(await ui.count('.page-head a[href="#entities-IN14"]') === 1 && await ui.count('.page-head button:has-text("지금 점검")') === 0, '운영 시작으로 가는 길이 없습니다');
      await ui.scope('ALL'); await ui.goto('#engine');
    }],
    ['탐지기를 고르면 설명과 판단 결과가 바뀌고 주소에 남는다', async (ui) => {
      const d = (await get(ui, '/api/detectors?scope=ALL')).find((x) => x.meta.id === 'AI-PAY');
      await ui.click(`${line(ui, '.eg-main .sheet-flush')}:has-text("${d.meta.name}")`);
      ui.ok((await ui.hash).includes('detector=AI-PAY'), '고른 탐지기가 주소에 없습니다');
      const t = await ui.text('.eg-one');
      ui.ok(t.includes(d.meta.name) && t.includes(`${d.flagged}건을 찾았습니다`), '설명이 바뀌지 않았습니다');
      if (d.muted) ui.ok(t.includes(`유형 ${d.muted}가지`), '덜 찾는 유형의 수가 다릅니다');
      await ui.page.reload();
      await ui.page.waitForSelector('.eg-one');
      ui.ok((await ui.text('.eg-one h2')) === d.meta.name, '다시 읽으면 고른 것이 사라집니다');
    }],
    ['한 법인의 민감도를 바꾸고 되돌린다', async (ui) => {
      const [id, code, name] = MINE[ui.view];
      await ui.goto(`#engine?detector=${id}`);
      const row = `${line(ui, '.eg-one')}:has-text("${name}")`;
      await ui.$(row).filter({ hasNotText: `${name} 유럽` }).first().click();
      ui.ok(await ui.$('dialog[open] .btn-primary').isDisabled(), '바꾼 것이 없는데 저장할 수 있습니다');
      const range = ui.$('dialog[open] input[type=range]');
      const old = Number(await range.inputValue());
      await range.focus();
      for (let i = 0; i < 3; i += 1) await ui.page.keyboard.press('ArrowLeft');
      const next = Number(await range.inputValue());
      ui.ok(next < old && num(await ui.text('dialog[open] output')) === next, '점수가 움직이지 않습니다');
      // 저장하기 전에 새 기준의 결과가 서버가 센 것과 같게 보인다
      const p = await ui.page.evaluate(async ([i, e, cut]) => (await fetch(`/api/detectors/${i}/preview`, { method: 'POST', headers: { 'x-requested-with': 'risk-monitor', 'content-type': 'application/json' }, body: JSON.stringify({ entity_code: e, params: { cut } }) })).json(), [id, code, next]);
      await ui.page.waitForSelector('.kr-try h3');
      const seen = await ui.text('.kr-ab');
      ui.ok(seen.includes(`${p.before.count}건`) && seen.includes(`${p.after.count}건`), `미리 보기의 숫자가 서버와 다릅니다: ${seen}`);
      await ui.shot('tune');
      await ui.click('dialog[open] .btn-primary');
      ui.ok((await ui.text('.notice')).includes(`${old}점에서 ${next}점으로`), `무엇이 바뀌었는지 알리지 않습니다: ${await ui.text('.notice')}`);
      const at = async () => (await get(ui, '/api/detectors?scope=ALL')).find((x) => x.meta.id === id).entities.find((e) => e.entity_code === code);
      ui.ok((await at()).params.cut === next && (await at()).overridden, '서버에 저장되지 않았습니다');
      await ui.$(row).filter({ hasNotText: `${name} 유럽` }).first().click();
      await ui.click('dialog[open] button:has-text("물려받은 값으로")');
      await ui.click('dialog[open] button:has-text("되돌리기")');
      ui.ok(!(await at()).overridden && (await at()).params.cut === old, '되돌아가지 않았습니다');
    }],
    ['그룹 공통에서 끄고 다시 켠다', async (ui) => {
      await ui.goto('#engine?detector=AI-BEN');
      await ui.click('.eg-one button:has-text("민감도 바꾸기")');
      await ui.click('dialog[open] .switch');
      await ui.click('dialog[open] .btn-primary');
      ui.ok((await get(ui, '/api/detectors?scope=ALL')).find((x) => x.meta.id === 'AI-BEN').enabled === 0, '꺼지지 않았습니다');
      ui.ok((await ui.text('.eg-one')).includes('돌지 않습니다'), '꺼졌다는 말이 없습니다');
      await ui.click('.eg-one button:has-text("민감도 바꾸기")');
      await ui.click('dialog[open] .switch');
      await ui.click('dialog[open] .btn-primary');
      ui.ok((await get(ui, '/api/detectors?scope=ALL')).find((x) => x.meta.id === 'AI-BEN').enabled > 0, '다시 켜지지 않았습니다');
    }, 'wide'],
    ['탐지 성능이 서버와 같고 한계를 함께 적는다', async (ui) => {
      await ui.goto('#engine');
      await ui.click('[role=tab]:has-text("탐지 성능")');
      ui.ok((await ui.hash).includes('tab=score'), '탭이 주소에 없습니다');
      const p = await get(ui, '/api/detectors/performance?scope=ALL');
      const t = await ui.text('.eg-score');
      ui.ok(t.includes(`${p.planted}건`) && t.includes('낮을 수 있습니다'), '정답 수나 한계가 없습니다');
      ui.ok((await ui.text('main')).includes(`${p.aiOnlyPlanted}건`) && await ui.count('.eg-method li') === p.method.length, 'AI만 찾은 수나 잰 방법이 다릅니다');
      ui.ok(await ui.count(line(ui, '.eg-ai')) === p.rows.filter((r) => r.kind === 'AI').length, 'AI 탐지기 줄 수가 다릅니다');
      await ui.click('.eg-fold summary');
      ui.ok(await ui.count(line(ui, '.eg-fold')) === p.rows.filter((r) => r.kind === 'RULE').length, 'Rule 지표 줄 수가 다릅니다');
      await ui.click('.eg-fold summary');
      await ui.shot('score');
    }],
    ['실행 기록이 서버와 같고 쪽을 넘긴다', async (ui) => {
      await ui.goto('#engine?tab=runs');
      const runs = await get(ui, '/api/runs');
      const rows = line(ui, '.sheet-flush');
      ui.ok(await ui.count(rows) === Math.min(15, runs.length), '줄 수가 다릅니다');
      await ui.shot('runs');
      if (runs.length > 15) {
        await ui.click('.pager button:last-child');
        ui.ok((await ui.hash).includes('page=2') && await ui.count(rows) === Math.min(15, runs.length - 15), '다음 쪽이 다릅니다');
      }
    }],
    ['지금 점검을 돌리면 기록이 한 줄 는다', async (ui) => {
      const before = (await get(ui, '/api/runs'))[0].id;
      await ui.goto('#engine?tab=runs');
      await ui.click('.page-head button:has-text("지금 점검")');
      await ui.click('dialog[open] button:has-text("점검 시작")');
      await ui.page.waitForSelector('dialog[open] >> text=점검을 마쳤습니다', { timeout: 60_000 });
      await ui.click('dialog[open] button:has-text("닫기")');
      const now = (await get(ui, '/api/runs'))[0];
      ui.ok(now.id !== before && (await ui.text(line(ui, '.sheet-flush'))).includes('서민영 님이 직접'), '새 기록이 맨 위에 없거나 누가 돌렸는지 없습니다');
    }, 'wide'],
    ['법인 하나나 준비 중인 법인을 골라도 말이 맞다', async (ui) => {
      await ui.goto('#engine');
      await ui.scope('IN14');
      ui.ok((await ui.text('.eg-one')).includes('돌지 않습니다'), '준비 중인 법인인데 돈다고 보입니다');
      await ui.goto('#engine?tab=score');
      ui.ok((await ui.text('.empty')).includes('정답이 없습니다'), '빈 성능 화면에 말이 없습니다');
      await ui.scope('ALL');
    }],
    ['조회만 하는 사람에게는 점검과 바꾸기 버튼이 없다', async (ui) => {
      for (const who of ['황보람', '구자훈']) {
        await ui.as(who);
        await ui.goto('#engine');
        await ui.page.waitForSelector('.eg-one');
        ui.ok(await ui.count('main button:has-text("지금 점검")') === 0 && await ui.count('main button:has-text("바꾸기")') === 0, `${who}에게 고치는 버튼이 보입니다`);
      }
      ui.ok(!(await ui.text('main')).includes('전자 베트남'), '다른 법인이 보입니다');
      // 점검 기록은 그룹 전체의 수라 담당 법인의 수로 읽히면 안 된다
      ui.ok((await ui.text('main h1')).includes('그룹 전체에'), `누구의 수인지 없습니다: ${await ui.text('main h1')}`);
      await ui.goto('#engine?tab=runs');
      const runs = await ui.text('.sheet-flush');
      ui.ok(runs.includes('그룹 전체의 것입니다') && runs.includes('그룹 새 알림'), `기록이 그룹 전체의 수라고 하지 않습니다: ${runs.slice(0, 160)}`);
      await ui.shot('entity');
    }],
  ],
};

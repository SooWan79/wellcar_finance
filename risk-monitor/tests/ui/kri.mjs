// 리스크 지표 점검. 세 폭이 같은 서버를 함께 쓰므로 기준을 바꾸는 지표를 폭마다 달리하고 끝나면 되돌린다.
const api = (ui, path, method = 'GET', body) => ui.page.evaluate(async ([p, m, b]) => {
  const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json', 'x-requested-with': 'risk-monitor' }, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, data: await r.json() };
}, [path, method, body]);
const num = (s) => Number(/[\d,]+/.exec(s)[0].replace(/,/g, ''));
const rows = (ui) => (ui.phone ? '.kr-group .cards > *' : '.kr-group tbody tr');
const MINE = { wide: 'CRD-01', phone: 'R2R-01', dark: 'CRD-02' };
const waitTry = async (ui) => { await ui.page.waitForTimeout(450); await ui.page.waitForFunction(() => document.querySelector('.kr-ab') && !document.querySelector('.kr-try.load-again')); };

export default {
  name: '리스크 지표', user: 'risk',
  steps: [
    ['첫 문장과 단계별 수가 서버의 자료와 같다', async (ui) => {
      await ui.goto('#kri');
      const { data } = await api(ui, '/api/indicators?scope=ALL');
      const on = data.filter((c) => c.enabled > 0);
      ui.ok(num(await ui.text('.kr-lead h1')) === on.filter((c) => c.level > 0).length, `첫 문장의 수가 다릅니다: ${await ui.text('.kr-lead h1')}`);
      ui.ok(await ui.count('.circle') === 1, '동그라미는 하나여야 합니다');
      for (const [i, l] of [3, 2, 1, 0].entries()) ui.ok(num(await ui.$('.kr-levels b').nth(i).innerText()) === on.filter((c) => c.level === l).length, `${l}단계의 수가 다릅니다`);
      ui.ok(await ui.count(rows(ui)) === on.length, `줄 수가 다릅니다: ${await ui.count(rows(ui))}, ${on.length}`);
      await ui.shot('list');
    }],
    ['거르면 주소에 남고 목록이 줄어든다', async (ui) => {
      const { data } = await api(ui, '/api/indicators?scope=ALL');
      const on = data.filter((c) => c.enabled > 0);
      await ui.click('.chip:has-text("기준을 벗어난 것만")');
      ui.ok((await ui.hash).includes('level=over'), '조건이 주소에 없습니다');
      ui.ok(await ui.count(rows(ui)) === on.filter((c) => c.level > 0).length, '벗어난 지표 수와 다릅니다');
      await ui.click('.kr-tools .seg button:has-text("비율로 재는 지표")');
      ui.ok(await ui.count(rows(ui)) === on.filter((c) => c.level > 0 && c.kind === 'metric').length, '종류로 거른 수가 다릅니다');
      await ui.click('.kr-levels button:has-text("위험")');
      ui.ok(await ui.count(rows(ui)) === on.filter((c) => c.level === 3 && c.kind === 'metric').length, '단계로 거른 수가 다릅니다');
      await ui.goto('#kri?custom=1');
      ui.ok(await ui.count(rows(ui)) >= 2 && await ui.count('.kr-name .tag') === await ui.count(rows(ui)), '직접 만든 지표만 보이지 않습니다');
      await ui.goto('#kri?process=' + on[0].process);
      ui.ok(await ui.count('.kr-group') === 1, '업무 하나만 보이지 않습니다');
    }],
    ['찾는 말이 없으면 조건을 지우라고 알려 준다', async (ui) => {
      await ui.goto('#kri');
      await ui.fill('.kr-tools input', '없는 지표 이름');
      await ui.page.waitForSelector('.empty');
      await ui.click('.empty button');
      ui.ok(await ui.count(rows(ui)) > 50, '조건이 지워지지 않았습니다');
    }],
    ['상세에 다녀오면 조건과 자리가 그대로다', async (ui) => {
      await ui.goto('#kri?level=over');
      const row = ui.$(rows(ui)).nth(30);
      await row.scrollIntoViewIfNeeded();
      const y = await ui.page.evaluate(() => scrollY);
      await row.click();
      await ui.settle();
      ui.ok(/#kri-[A-Z0-9]+-\d+/.test(await ui.hash), '상세로 가지 않았습니다');
      await ui.click('.back');
      await ui.page.waitForTimeout(200);
      ui.ok((await ui.hash).includes('level=over'), '조건이 사라졌습니다');
      ui.ok(Math.abs(await ui.page.evaluate(() => scrollY) - y) < 80, '보던 자리로 돌아오지 않았습니다');
    }],
    ['키보드로도 지표를 연다', async (ui) => {
      await ui.goto('#kri?level=3');
      await ui.$('.kr-tools input').first().focus();
      for (let i = 0; i < 20 && !(await ui.page.evaluate(() => !!document.activeElement?.closest('.kr-group'))); i += 1) await ui.page.keyboard.press('Tab');
      await ui.page.keyboard.press('Enter');
      await ui.settle();
      ui.ok((await ui.hash).startsWith('#kri-'), '엔터로 열리지 않습니다');
    }, 'wide'],
    ['상세의 값이 서버와 같고, 법인을 고르면 추이가 바뀐다', async (ui) => {
      await ui.goto('#kri-P2P-15');
      const { data } = await api(ui, '/api/indicators/P2P-15?scope=ALL');
      const on = data.entities.filter((e) => e.enabled && e.inPool && e.status === '운영');
      const line = ui.phone ? '.kr-ents .cards > *' : '.kr-ents tbody tr';
      ui.ok(await ui.count(line) === on.length, '도는 법인 수가 다릅니다');
      const top = [...on].sort((a, b) => b.values.at(-1).value - a.values.at(-1).value)[0];
      ui.ok((await ui.text(line)).includes(top.short_name) && (await ui.text(line)).includes(String(Math.round(top.values.at(-1).value * 10) / 10)), '가장 나쁜 법인의 값이 다릅니다');
      ui.ok(await ui.count('.refline') === 3, '기준선이 셋이 아닙니다');
      const other = ui.$(line).nth(2);
      const name = (await other.innerText()).split('\n')[0].trim();
      await other.click();
      await ui.settle();
      ui.ok((await ui.text('.kr-one h2')).includes(name), `추이가 ${name}의 것으로 바뀌지 않았습니다`);
      ui.ok((await ui.hash).includes('entity='), '고른 법인이 주소에 없습니다');
      await ui.click('.kr-sql summary, .kr-sql button');
      ui.ok(/select/i.test(await ui.text('.kr-sql')), 'SQL이 보이지 않습니다');
      await ui.shot('detail');
    }],
    ['기준을 바꾸면 미리 보고, 저장하면 바뀌고, 되돌릴 수 있다', async (ui) => {
      const id = MINE[ui.view];
      await ui.goto(`#kri-${id}`);
      await ui.click('.page-head button:has-text("기준 바꾸기")');
      ui.ok(await ui.$('dialog[open] .btn-primary').isDisabled(), '바꾼 것이 없는데 저장할 수 있습니다');
      const box = ui.$('dialog[open] .field', { hasText: '금액' }).filter({ hasText: '금액' }).locator('input').first();
      const old = num(await box.inputValue());
      const next = old * 3;
      await box.fill(String(next));
      await waitTry(ui);
      const { data: p } = await api(ui, `/api/indicators/${id}/preview`, 'POST', { entity_code: '*', params: { min_krw: next } });
      ui.ok(num(await ui.$('.kr-ab dd strong').nth(0).innerText()) === p.before.count && num(await ui.$('.kr-ab dd strong').nth(1).innerText()) === p.after.count, '미리 보기 수가 서버와 다릅니다');
      await ui.shot('edit');
      await ui.click('dialog[open] .btn-primary');
      ui.ok((await ui.text('.kr-head .notice')).includes('저장했습니다'), '저장했다는 말이 없습니다');
      ui.ok(await ui.count('.kr-head .notice button:has-text("지금 점검")') === 1, '점검을 권하지 않습니다');
      let { data } = await api(ui, `/api/indicators/${id}?scope=ALL`);
      ui.ok(data.common.params.min_krw === next, '서버의 기준이 그대로입니다');
      await ui.shot('saved');
      await ui.click('.page-head button:has-text("기준 바꾸기")');
      await ui.click('dialog[open] button:has-text("처음 기준으로")');
      await ui.click('dialog[open] button:has-text("되돌리기")');
      ({ data } = await api(ui, `/api/indicators/${id}?scope=ALL`));
      ui.ok(!data.common.overridden && data.common.params.min_krw === old, '처음 기준으로 돌아가지 않았습니다');
    }],
    ['잘못 적은 기준은 저장하지 않고 그 칸으로 데려가며, 고친 채 닫으면 묻는다', async (ui) => {
      await ui.goto('#kri-EHS-02');
      await ui.click('.page-head button:has-text("기준 바꾸기")');
      await ui.fill('dialog[open] .fl-limits input', '99');
      const was = (await api(ui, '/api/indicators/EHS-02?scope=ALL')).data.common;
      await ui.blocked('dialog[open] .btn-primary', '주의', 1);
      ui.ok(await ui.count('dialog[open]') === 1 && JSON.stringify((await api(ui, '/api/indicators/EHS-02?scope=ALL')).data.common) === JSON.stringify(was), '잘못된 기준이 저장됐습니다');
      await ui.page.keyboard.press('Escape');
      await ui.page.waitForSelector('text=고친 기준을 버릴까요?');
      await ui.click('dialog[open] button:has-text("버리기")');
      ui.ok(await ui.count('dialog[open]') === 0, '창이 닫히지 않았습니다');
    }],
    ['한 법인만 낱말과 켜고 끄기를 바꾼다', async (ui) => {
      const at = { wide: 'KR20', phone: 'KR30', dark: 'KR40' }[ui.view];
      await ui.goto(`#kri-R2R-05?entity=${at}`);
      await ui.click('.kr-now button');
      const field = 'dialog[open] .fl-add input';
      await ui.fill(field, '확인 전');
      await ui.page.keyboard.press('Enter');
      ui.ok(await ui.count('dialog[open] .fl-words li:has-text("확인 전")') === 1, '낱말이 더해지지 않았습니다');
      await waitTry(ui);
      await ui.click('dialog[open] .btn-primary');
      let { data } = await api(ui, `/api/indicators/R2R-05?scope=ALL`);
      const e = data.entities.find((x) => x.entity_code === at);
      ui.ok(e.overridden && Object.values(e.params).flat().includes('확인 전') && !Object.values(data.common.params).flat().includes('확인 전'), '한 법인에만 저장되지 않았습니다');
      ui.ok((await ui.text('.kr-now')).includes('이 법인만 따로 둠'), '기준을 따로 두었다는 표시가 없습니다');
      await ui.click('.kr-now button');
      await ui.click('dialog[open] button:has-text("물려받은 값으로")');
      await ui.click('dialog[open] button:has-text("되돌리기")');
      ({ data } = await api(ui, `/api/indicators/R2R-05?scope=ALL`));
      ui.ok(!data.entities.find((x) => x.entity_code === at).overridden, '물려받은 값으로 돌아가지 않았습니다');
    }],
    ['직접 만든 지표를 지운다', async (ui) => {
      await ui.goto('#kri-USR-01');
      ui.ok(await ui.count('.kr-ask') === 1, '질문이 보이지 않습니다');
      const { data: src } = await api(ui, '/api/indicators/USR-01?scope=ALL');
      const { data: made, status } = await api(ui, '/api/indicators', 'POST', { name: `점검용 지표 ${ui.view}`, process: src.card.process, severity: 2, sql: src.sql, logic: src.logic, entities: ['KR10'], question: '점검용 질문입니까?' });
      ui.ok(status < 300, `지표를 만들지 못했습니다: ${JSON.stringify(made)}`);
      await ui.goto(`#kri-${made.meta.id}`);
      await ui.click('button:has-text("지우기")');
      await ui.click('dialog[open] .btn-danger, dialog[open] button:has-text("지우기")');
      await ui.page.waitForFunction(() => /^#kri(\?|$)/.test(location.hash));
      // 지운 번호는 다른 폭의 점검이 다시 쓸 수 있어 이름으로 찾는다
      ui.ok(!(await api(ui, '/api/indicators?scope=ALL')).data.some((c) => c.name === made.meta.name), '지워지지 않았습니다');
    }],
    ['자본잠식인 법인의 부채비율은 숫자로 적지 않는다', async (ui) => {
      await ui.goto('#kri-TRE-06');
      ui.ok(!(await ui.text('main')).includes('999'), '999가 보입니다');
    }],
    ['없는 지표와 준비 중인 법인에도 다음 할 일이 보인다', async (ui) => {
      await ui.goto('#kri-NOPE-99');
      ui.ok((await ui.text('main h1')).includes('찾지 못했습니다'), '없는 지표라고 알리지 않습니다');
      await ui.goto('#kri');
      await ui.scope('IN14');
      ui.ok((await ui.text('.empty')).includes('아직 점검을 시작하지 않은'), '준비 중이라고 알리지 않습니다');
      await ui.shot('idle');
      await ui.scope('ALL');
    }],
    ['조회만 하는 사람에게는 고치는 버튼이 없다', async (ui) => {
      await ui.goto('#kri-CRD-01');
      await ui.as('황보람');
      await ui.goto('#kri-CRD-01');
      ui.ok(await ui.count('main button:has-text("바꾸기")') === 0 && await ui.count('main button:has-text("지금 점검")') === 0, '고치는 버튼이 보입니다');
      await ui.goto('#kri-USR-01');
      ui.ok(await ui.count('main button:has-text("지우기")') === 0, '지우는 버튼이 보입니다');
    }],
    ['담당 법인만 보는 사람에게는 그 법인만 보인다', async (ui) => {
      await ui.as('백승아');
      await ui.goto('#kri');
      ui.ok(!(await ui.text('main')).includes('전자 베트남'), '담당이 아닌 법인이 보입니다');
      await ui.as('구자훈');
      await ui.goto('#kri');
      ui.ok(!(await ui.text('main')).includes('케미칼') && await ui.count('.circle') <= 1, '다른 법인이 보입니다');
      ui.ok(!(await ui.text('.kr-list')).includes('가장 심한 법인'), '법인이 하나인데 견주는 칸이 있습니다');
      await ui.goto('#kri-R2R-05');
      ui.ok(await ui.count('main button:has-text("바꾸기")') === 0, '고치는 버튼이 보입니다');
      await ui.shot('entity');
    }],
  ],
};

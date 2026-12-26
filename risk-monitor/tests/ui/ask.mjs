// 질문하기 점검: 묻기, 이어 묻기, 멈추기, SQL 고치기, 데이터 사전, 대시보드에 담기, 지표로 만들기, 지우기, 권한, 자료 없는 법인
const api = (ui, path, init) => ui.page.evaluate(async ([p, i]) => { const r = await fetch(p, { ...i, headers: { 'x-requested-with': 'risk-monitor', 'content-type': 'application/json' } }); return r.ok ? r.json() : { status: r.status }; }, [path, init]);
const live = (ui) => ui.live;
const Q = '.ak-box textarea';
const LAST = '.ak-entry:last-child';
const same = (a, b) => a.replace(/\s+/g, ' ') === b.replace(/\s+/g, ' ');
/** 답이 끝나고 주소에 대화 번호가 붙을 때까지 기다린다 */
const answered = async (ui, n) => {
  await ui.page.waitForFunction((k) => document.querySelectorAll('.ak-entry').length === k && document.querySelectorAll('.ak-by').length === k && location.hash.includes('t='), n, { timeout: 20_000 });
  await ui.settle();
};
const send = async (ui, q, n) => { await ui.fill(Q, q); await ui.$(Q).press('Enter'); await answered(ui, n); };
const thread = async (ui) => new URLSearchParams((await ui.hash).split('?')[1]).get('t');
/** 넓은 화면에서는 옆 칸을, 좁은 화면에서는 창을 연다 */
const side = async (ui, name) => {
  if (!ui.phone) return ui.click(`.ak-rail .seg button:has-text("${name}")`);
  const menu = await ui.count('.ak-tools') > 0;
  if (menu) await ui.click('[aria-label="이 대화 메뉴"]');
  return ui.click(menu ? `[role=menuitem]:has-text("${name}")` : `.ak-hero button:has-text("${name}")`);
};
const PANEL = (ui) => (ui.phone ? 'dialog[open]' : '.ak-rail');
const erase = async (ui) => {
  await ui.click('[aria-label="이 대화 메뉴"]');
  await ui.click('[role=menuitem]:has-text("대화 지우기")');
  await ui.click('dialog[open] .btn-danger');
};
let first = '';

export default {
  name: '질문하기', user: 'risk',
  steps: [
    ['처음 화면에 자료 건수와 추천 질문이 나온다', async (ui) => {
      await ui.goto('#ask');
      if (live(ui)) {
        const rows = (await api(ui, '/api/catalog')).reduce((n, t) => n + t.rows, 0);
        ui.ok((await ui.text('h1')).includes(`${rows.toLocaleString('ko-KR')}건`), `첫 문장의 건수가 API와 다릅니다: ${await ui.text('h1')}`);
        const groups = await api(ui, '/api/ask/suggestions?scope=ALL');
        ui.ok(ui.phone ? await ui.count('.ak-try [role=tab]') === groups.length : await ui.count('.ak-groups section') === groups.length, '업무 묶음 수가 다릅니다');
        if (!ui.phone) { await ui.click('button:has-text("모두 보기")'); ui.ok(await ui.count('.ak-groups li') === groups.flatMap((g) => g.items).length, '추천 질문이 모두 나오지 않습니다'); await ui.click('button:has-text("간단히 보기")'); }
      }
      if (ui.phone) { await ui.click('.ak-try [role=tab]:has-text("법인카드")'); ui.ok(await ui.count('.ak-try li button:has-text("심야에 쓴 법인카드 내역")') === 1, '업무를 바꿔도 질문이 그대로입니다'); await ui.click('.ak-try [role=tab]:has-text("구매")'); }
      await ui.shot('ask');
    }],
    ['한글을 조합하는 중의 Enter와 Shift+Enter로는 묻지 않는다', async (ui) => {
      await ui.fill(Q, '업종별 카드 사용액 비');
      await ui.$(Q).evaluate((el) => { for (const x of [{ isComposing: true }, { keyCode: 229 }]) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...x })); });
      await ui.$(Q).press('Shift+Enter');
      await ui.settle();
      ui.ok(await ui.count('.ak-entry') === 0, '글자를 조합하는 중에 물었습니다');
      ui.ok((await ui.$(Q).inputValue()).endsWith('\n'), '줄이 바뀌지 않았습니다');
      await ui.fill(Q, '   ');
      ui.ok(await ui.$('.ak-box .btn-primary').isDisabled(), '빈 질문을 물을 수 있습니다');
      await ui.fill(Q, '');
    }],
    ['추천 질문을 누르면 답과 차트가 나오고, 이어서 묻는다', async (ui) => {
      await ui.click('.ak-try li button:has-text("올해 월별 지급액 추이")');
      await answered(ui, 1);
      first = await thread(ui);
      ui.ok(await ui.text('h1') === '올해 월별 지급액 추이' && await ui.count('.ak-data .chart') === 1, '차트가 없습니다');
      ui.ok((await ui.text('.ak-by')).includes('내장 분석 엔진'), '무엇이 답했는지 보이지 않습니다');
      if (live(ui)) {
        const { turns } = await api(ui, `/api/ask/threads/${first}`);
        ui.ok(turns.length === 1 && same(await ui.text('.ak-answer'), turns[0].answer), '답 글이 저장된 답과 다릅니다');
        await ui.click('.ak-data .seg button:has-text("표")');
        ui.ok((await ui.text('.ak-data')).includes(`${turns[0].data.result.rows.length}행`), '행 수가 다릅니다');
      }
      await ui.shot('ask-answer');
      const next = await ui.text('.ak-next button');
      await ui.click('.ak-next button');
      await answered(ui, 2);
      ui.ok(await ui.text(`${LAST} h2`) === next && await thread(ui) === first, '같은 노트에 이어지지 않았습니다');
      const top = await ui.$(LAST).evaluate((e) => e.getBoundingClientRect().top);
      ui.ok(top > 40 && top < 260, `새 답의 처음이 보이지 않습니다: ${top}`);
      ui.ok(await ui.count('.ak-next') === 1, '지난 답에도 이어 물을 질문이 있습니다');
      await ui.shot('ask-follow');
    }],
    ['알아듣지 못하면 답할 수 있는 질문을 보이고, 그것을 누르면 답한다', async (ui) => {
      await send(ui, '안녕', 3);
      ui.ok(await ui.count(`${LAST} .ak-data`) === 0 && await ui.count(`${LAST} .ak-next button`) >= 2, '고를 질문이 없습니다');
      await ui.shot('ask-options');
      await ui.click(`${LAST} .ak-next button`);
      await answered(ui, 4);
      ui.ok(await ui.count(`${LAST} .ak-data`) === 1, '고른 질문에 답하지 않았습니다');
    }],
    ['다른 화면에 다녀오거나 새로 고쳐도 노트가 그대로다', async (ui) => {
      await ui.page.evaluate(() => scrollTo(0, 500));
      const y = await ui.page.evaluate(() => scrollY);
      await ui.goto('#kri');
      await ui.page.goBack();
      await ui.settle();
      ui.ok(await ui.count('.ak-entry') === 4 && Math.abs(await ui.page.evaluate(() => scrollY) - y) < 40, '읽던 자리로 돌아오지 않았습니다');
      await ui.page.reload();
      await ui.page.waitForSelector('.ak-entry');
      await ui.settle();
      ui.ok(await ui.count('.ak-entry') === 4 && await thread(ui) === first, '새로 고친 뒤 노트가 달라졌습니다');
    }],
    ['주소로 온 질문은 바로 묻고, 새로 고쳐도 두 번 묻지 않는다', async (ui) => {
      await ui.goto(`#ask?q=${encodeURIComponent('업종별 카드 사용액 비중')}`);
      await answered(ui, 1);
      const id = await thread(ui);
      ui.ok(id !== first && !(await ui.hash).includes('q='), '주소에 질문이 남았습니다');
      await ui.page.reload();
      await ui.page.waitForSelector('.ak-entry');
      await ui.settle();
      ui.ok(await ui.count('.ak-entry') === 1 && await thread(ui) === id, '두 번 물었습니다');
      if (live(ui)) ui.ok((await api(ui, `/api/ask/threads/${id}`)).turns.length === 1, '서버에 두 번 물은 기록이 있습니다');
      await erase(ui);
      ui.ok(await ui.hash === '#ask' && await ui.count('.ak-hero') === 1, '지운 뒤 처음 화면으로 가지 않았습니다');
      if (live(ui)) ui.ok((await api(ui, `/api/ask/threads/${id}`)).status === 404, '서버에 남아 있습니다');
    }],
    ['받는 동안 하는 일을 보이고 멈출 수 있고, 끊기면 다시 묻는다', async (ui) => {
      if (!live(ui)) return;
      await ui.page.evaluate(() => {
        window.realFetch = window.fetch;
        window.fetch = (u, i) => (String(u).includes('/api/ask') && i?.method === 'POST' ? new Promise((ok, no) => {
          if (window.askFails) { no(new TypeError('Failed to fetch')); return; }
          const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"t":"status","text":"지급 자료를 찾고 있습니다"}\n')); i.signal?.addEventListener('abort', () => c.error(new DOMException('', 'AbortError'))); } });
          ok(new Response(body, { status: 200, headers: { 'content-type': 'application/x-ndjson' } }));
        }) : window.realFetch(u, i));
      });
      await ui.fill(Q, '올해 월별 지급액 추이');
      await ui.click('.ak-box .btn-primary');
      await ui.$('.ak-box button:has-text("멈추기")').waitFor();
      ui.ok((await ui.text('.ak-now')).includes('지급 자료를 찾고 있습니다'), '하는 일이 보이지 않습니다');
      await ui.shot('ask-running');
      await ui.click('.ak-box button:has-text("멈추기")');
      ui.ok((await ui.text('.ak-entry .notice')).includes('멈췄습니다') && await ui.count('.ak-now') === 0, '멈추지 않았습니다');
      await ui.page.evaluate(() => { window.askFails = true; });
      await ui.click('.ak-entry .notice button');
      ui.ok(await ui.count('.ak-entry .notice-bad') === 1, '오류가 보이지 않습니다');
      await ui.shot('ask-error');
      await ui.page.evaluate(() => { window.fetch = window.realFetch; });
      await ui.click('.ak-entry button:has-text("다시 묻기")');
      await answered(ui, 1);
      await erase(ui);
    }],
    ['SQL을 고쳐 돌리면 그 자리에서 결과가 바뀌고, 틀리면 까닭이 보인다', async (ui) => {
      await ui.goto(`#ask?t=${first}`);
      const e = '.ak-entry:first-child';
      const said = await ui.text(`${e} .ak-answer`);
      await ui.click(`${e} .fold summary, ${e} .fold > button`);
      const box = `${e} .ak-sql textarea`;
      const sql = await ui.$(box).inputValue();
      ui.ok(sql.startsWith('SELECT'), 'SQL이 없습니다');
      await ui.fill(box, 'DELETE FROM payments');
      await ui.click(`${e} button:has-text("SQL 실행")`);
      const why = await ui.text(`${e} .ak-sql .notice-bad`);
      if (live(ui)) { const m = await ui.page.evaluate(async () => (await (await fetch('/api/sql', { method: 'POST', headers: { 'x-requested-with': 'risk-monitor', 'content-type': 'application/json' }, body: JSON.stringify({ sql: 'DELETE FROM payments', scope: 'ALL' }) })).json())); ui.ok(JSON.stringify(m).includes(why.split('\n')[0]), `오류 문구가 다릅니다: ${why}`); }
      await ui.shot('ask-sql-error');
      await ui.fill(box, 'SELECT entity_code, COUNT(*) AS 건수 FROM payments GROUP BY entity_code');
      await ui.$(box).press('Control+Enter');
      await ui.$(`${e} .ak-data .notice`).waitFor();
      if (live(ui)) { const r = await api(ui, '/api/sql', { method: 'POST', body: JSON.stringify({ sql: 'SELECT entity_code, COUNT(*) AS 건수 FROM payments GROUP BY entity_code', scope: 'ALL' }) }); ui.ok((await ui.text(`${e} .ak-data`)).includes(`${r.result.rows.length}행`), '바뀐 결과가 API와 다릅니다'); }
      ui.ok(await ui.count(`${e} .notice-bad`) === 0 && await ui.text(`${e} .ak-answer`) === said, '오류가 남았거나 답 글이 바뀌었습니다');
      await ui.shot('ask-sql');
      await ui.click(`${e} button:has-text("처음 SQL로")`);
      ui.ok(await ui.count(`${e} .ak-data .notice`) === 0 && await ui.$(box).inputValue() === sql, '처음 결과로 돌아가지 않았습니다');
    }],
    ['표는 보이는 줄이 아니라 모든 줄을 정렬하고, 처음 결과로 돌아가면 SQL도 돌아온다', async (ui) => {
      await ui.goto(`#ask?t=${first}`);
      const e = '.ak-entry:first-child';
      const box = `${e} .ak-sql textarea`;
      if (!(await ui.$(box).isVisible())) await ui.click(`${e} .fold summary`);
      const was = await ui.$(box).inputValue();
      const sql = 'SELECT payment_id AS 지급번호, amount_krw AS 금액 FROM payments ORDER BY paid_at LIMIT 900';
      await ui.fill(box, sql);
      await ui.$(box).press('Control+Enter');
      await ui.$(`${e} .ak-data .notice`).waitFor();
      if (await ui.count(`${e} .ak-data .seg button:has-text("표")`)) await ui.click(`${e} .ak-data .seg button:has-text("표")`);
      const sort = `${e} .ak-data th button:has-text("금액")`;
      await ui.click(sort);
      const top = async () => Number((await ui.$(`${e} .ak-data tbody tr`).first().locator('td').nth(1).innerText()).replace(/[^\d]/g, ''));
      const [a] = [await top()]; await ui.click(sort); const b = await top();
      if (live(ui)) {
        const all = (await api(ui, '/api/sql', { method: 'POST', body: JSON.stringify({ sql, scope: 'ALL' }) })).result.rows.map((r) => r[1]);
        ui.ok(all.length > 300 && Math.max(a, b) === Math.round(Math.max(...all)), `가장 큰 금액이 맨 위가 아닙니다: ${Math.max(a, b)}, ${Math.max(...all)}`);
      }
      await ui.click(`${e} .ak-data .notice button`);
      ui.ok(await ui.count(`${e} .ak-data .notice`) === 0 && await ui.$(box).inputValue() === was, 'SQL 칸이 처음 SQL로 돌아오지 않았습니다');
    }],
    ['답의 표에서 알림 번호를 누르면 그 알림이 열리고, 돌아오면 답이 그대로다', async (ui) => {
      await ui.goto('#ask?new=1');
      await send(ui, '지금 열려 있는 알림 목록', 1);
      const link = ui.$(`${LAST} .ak-data a[href^="#alert-"]`).first();
      ui.ok(await link.count() === 1, `알림 번호가 링크가 아닙니다: ${(await ui.text('.ak-data')).slice(0, 80)}`);
      const id = (await link.innerText()).trim();
      const line = await link.evaluate((e) => getComputedStyle(e).textDecorationLine);
      const { width, height } = await link.boundingBox();
      ui.ok(line === 'underline' && width >= 24 && height >= 24, `밑줄이 없거나 누르는 자리가 좁습니다: ${line}, ${width}x${height}px`);
      await link.click(); await ui.settle();
      ui.ok(await ui.hash === `#alert-${id}` && await ui.count('.al-lead') === 1, `알림이 열리지 않습니다: ${await ui.hash}`);
      await ui.page.goBack(); await ui.settle();
      ui.ok(await ui.count('.ak-entry') === 1 && await ui.count(`${LAST} .ak-data a[href="#alert-${id}"]`) === 1, '돌아왔더니 답이 없습니다');
    }],
    ['데이터 사전에서 찾은 이름이 질문 칸에 들어간다', async (ui) => {
      await ui.goto('#ask');
      await ui.fill(Q, '지난달');
      await side(ui, '데이터 사전');
      const p = PANEL(ui);
      if (live(ui)) ui.ok(await ui.count(`${p} .ak-table`) === (await api(ui, '/api/catalog')).length, '표의 수가 다릅니다');
      await ui.fill(`${p} input`, '법인카드');
      await ui.settle();
      await ui.shot('ask-words');
      await ui.click(`${p} .ak-table`);
      const col = await ui.text(`${p} .ak-cols li strong`);
      ui.ok((await ui.count(`${p} .ak-cols li`)) > 3 && (await ui.text(`${p} .ak-table`)).includes('행'), '열이 보이지 않습니다');
      await ui.click(`${p} .ak-cols li button`);
      ui.ok((await ui.$(Q).inputValue()).trim() === `지난달 ${col}`, `질문 칸: ${await ui.$(Q).inputValue()}`);
      ui.ok(await ui.page.evaluate((s) => document.activeElement === document.querySelector(s), Q), '질문 칸으로 돌아오지 않았습니다');
      if (!ui.phone) { await ui.fill(`${p} input`, '없는말없는말'); await ui.settle(); ui.ok((await ui.text(p)).includes('맞는 표나 열이 없습니다'), '찾은 것이 없다는 말이 없습니다'); }
      await ui.fill(Q, '');
      if (!ui.phone) await side(ui, '지난 질문');
    }],
    ['답을 새 대시보드와 있는 대시보드에 담는다', async (ui) => {
      await ui.goto(`#ask?t=${first}`);
      const name = `질문에서 ${ui.view}`;
      await ui.click('.ak-entry:first-child button:has-text("대시보드에 담기")');
      await ui.$('dialog[open] select').selectOption({ label: '새 대시보드 만들기' });
      await ui.blocked('dialog[open] .btn-primary', '새 대시보드 이름', 1);
      await ui.fill('dialog[open] input >> nth=0', name);
      await ui.shot('ask-keep');
      await ui.click('dialog[open] .btn-primary');
      ui.ok(await ui.count('dialog[open]') === 0, '창이 닫히지 않았습니다');
      await ui.click(`${LAST} button:has-text("대시보드에 담기")`);
      const v = await ui.$('dialog[open] select option').evaluateAll((l, n) => l.find((o) => o.textContent === n)?.value, name);
      await ui.$('dialog[open] select').selectOption(v);
      await ui.$('dialog[open] input').first().fill('두 번째 위젯');
      await ui.click('dialog[open] .btn-primary');
      await ui.$('.toasts button:has-text("대시보드 보기")').last().click();
      await ui.settle();
      ui.ok((await ui.hash).startsWith(`#boards-${v}`) && await ui.count('.bo-w') === 2, '두 개가 담기지 않았습니다');
      if (live(ui)) {
        const b = (await api(ui, '/api/boards')).find((x) => x.id === v);
        ui.ok(b.widgets[1].title === '두 번째 위젯' && b.widgets[0].sql.includes(':today'), '날이 지나면 숫자가 멈추는 위젯입니다');
        const d = await api(ui, `/api/boards/${v}/data?scope=ALL`);
        const { turns } = await api(ui, `/api/ask/threads/${first}`);
        ui.ok(JSON.stringify(d[b.widgets[0].id].result.rows) === JSON.stringify(turns[0].data.result.rows), '위젯의 숫자가 답과 다릅니다');
        await api(ui, `/api/boards/${v}`, { method: 'DELETE' });
      }
    }],
    ['비율을 답한 숫자는 SQL을 다시 실행하거나 대시보드에 담아도 %다', async (ui) => {
      await ui.goto('#ask?new=1');
      await send(ui, '지난달 반품률', 1);
      const shown = () => ui.text(`${LAST} .figures strong`);
      const was = await shown();
      ui.ok(/^[\d.,]+%$/.test(was), `비율이 아닙니다: ${was}`);
      await ui.click(`${LAST} .fold summary`);
      await ui.click(`${LAST} button:has-text("SQL 실행")`); await ui.$(`${LAST} .ak-data .notice`).waitFor();
      ui.ok(await shown() === was, `다시 실행했더니 ${was}가 ${await shown()}이 됐습니다`);
      await ui.click(`${LAST} button:has-text("대시보드에 담기")`);
      await ui.$('dialog[open] select').selectOption({ label: '새 대시보드 만들기' });
      await ui.fill('dialog[open] .field:has-text("새 대시보드 이름") input', `단위 ${ui.view}`);
      await ui.click('dialog[open] .btn-primary');
      await ui.$('.toasts button:has-text("대시보드 보기")').last().click(); await ui.settle();
      ui.ok(await ui.text('.bo-w :is(.bo-num, .figures) strong') === was, `대시보드에 담았더니 ${was}가 ${await ui.text('.bo-w :is(.bo-num, .figures) strong')}이 됐습니다`);
      await ui.shot('ask-units');
      if (live(ui)) await api(ui, `/api/boards/${(await ui.hash).slice(8).split('?')[0]}`, { method: 'DELETE' });
    }],
    ['묶어서 더한 답에는 까닭을 알리고, 목록 답은 지표로 만든다', async (ui) => {
      await ui.goto(`#ask?t=${first}`);
      await ui.click('.ak-entry:first-child button:has-text("지표로 만들기")');
      ui.ok(await ui.count('dialog[open] .ak-next button') > 0 && await ui.count('dialog[open] input') === 0, '권하는 질문이 없습니다');
      await ui.shot('ask-rule-no');
      await ui.click('dialog[open] .dlg-foot .btn');
      await ui.goto('#ask');
      await send(ui, '발주 없이 들어온 송장', 1);
      await ui.click('button:has-text("지표로 만들기")');
      const name = `점검 지표 ${ui.view} ${Date.now() % 100000}`;
      await ui.fill('dialog[open] input', name);
      await ui.shot('ask-rule');
      await ui.click('dialog[open] .seg button:has-text("골라서")');
      await ui.blocked('dialog[open] .btn-primary', '홀딩스', 1);
      await ui.click('dialog[open] .seg button:has-text("모든 법인")');
      await ui.click('dialog[open] .fold summary, dialog[open] .fold > button');
      const sql = await ui.$('dialog[open] .ak-sql textarea').inputValue();
      await ui.fill('dialog[open] .ak-sql textarea', 'SELECT 1');
      await ui.click('dialog[open] .btn-primary');
      ui.ok(await ui.count('dialog[open] .notice-bad') === 1, '틀린 SQL의 까닭이 보이지 않습니다');
      await ui.shot('ask-rule-error');
      await ui.fill('dialog[open] .ak-sql textarea', sql);
      await ui.click('dialog[open] .btn-primary');
      await ui.$('dialog[open] h2:has-text("지표를 만들었습니다")').waitFor();
      await ui.shot('ask-rule-made');
      const said = await ui.text('dialog[open] .ak-lead');
      const href = await ui.$('dialog[open] a:has-text("지표 보기")').getAttribute('href');
      if (live(ui)) { const d = await api(ui, `/api/indicators/${href.slice(5)}`); ui.ok(d.meta.name === name, '만든 지표의 이름이 다릅니다'); }
      ui.ok(/\d+건|없습니다/.test(said), said);
      ui.ok(await ui.count('dialog[open] button:has-text("점검")') === 1, '지금 점검 단추가 없습니다');
      await ui.click('dialog[open] a:has-text("지표 보기")');
      ui.ok((await ui.hash) === href && (await ui.text('main')).includes(name), '지표로 가지 않았습니다');
      if (live(ui)) await api(ui, `/api/indicators/${href.slice(5)}`, { method: 'DELETE' });
    }],
    ['지난 질문에서 열고 지운다', async (ui) => {
      await ui.goto('#ask');
      await side(ui, '지난 질문');
      const p = PANEL(ui);
      ui.ok(await ui.count(`${p} .ak-past a`) >= 2, '지난 질문이 없습니다');
      await ui.click(`${p} .ak-past a[href*="${first}"]`);
      ui.ok(await ui.count('.ak-entry') === 4 && await ui.count('dialog[open]') === 0, '지난 답이 열리지 않았습니다');
      if (ui.phone) await side(ui, '지난 질문');
      await ui.click(`${p} .ak-past ol li:last-child button`);
      await ui.page.waitForTimeout(700);
      const at = await ui.$(LAST).evaluate((e) => e.getBoundingClientRect().top);
      ui.ok(at < 500, `고른 질문으로 옮겨지지 않았습니다: ${at}`);
      await erase(ui);
      ui.ok(await ui.count('.ak-hero') === 1 && await ui.count(`a[href*="${first}"]`) === 0, '지운 것이 목록에 남았습니다');
      await ui.goto('#ask?t=ask-none');
      ui.ok((await ui.text('main')).includes('찾는 대화가 없습니다'), '없는 대화의 안내가 없습니다');
    }],
    ['고른 법인의 자료로 묻고, 자료가 없는 법인은 그렇게 알린다', async (ui) => {
      await ui.scope('VN11');
      await ui.goto('#ask');
      ui.ok((await ui.text('.ak-where')).includes('베트남') && (await ui.text('h1')).includes('베트남'), '어느 법인에 묻는지 보이지 않습니다');
      await send(ui, '법인별 매출', 1);
      ui.ok((await ui.text('.ak-answer')).includes('베트남'), '고른 법인의 답이 아닙니다');
      await erase(ui);
      await ui.scope('IN14');
      await ui.goto('#ask');
      ui.ok(await ui.count('.ak-try') === 0 && await ui.count('main .empty') === 1, '자료가 없다는 안내가 없습니다');
      await ui.shot('ask-empty');
      await send(ui, '올해 월별 지급액 추이', 1);
      ui.ok(await ui.count('.ak-entry button:has-text("대시보드에 담기")') === 0, '빈 결과를 담을 수 있습니다');
      await ui.shot('ask-zero');
      await erase(ui);
      await ui.click('button:has-text("다른 법인까지 넓혀 묻기")');
      ui.ok(await ui.count('.ak-try') === 1, '범위가 넓어지지 않았습니다');
    }],
    ['지표를 만들 수 없는 역할에는 그 단추가 없고, 남의 대화가 보이지 않는다', async (ui) => {
      await ui.as('백승아');
      await ui.goto('#ask');
      await send(ui, '법인별 매출', 1);
      ui.ok(await ui.count('button:has-text("지표로 만들기")') === 0 && await ui.count('button:has-text("대시보드에 담기")') === 1, '역할에 맞지 않는 단추입니다');
      ui.ok(!(await ui.text('.ak-data')).includes('리테일'), '맡지 않은 법인의 자료가 보입니다');
      await ui.shot('ask-entity');
      await erase(ui);
      await ui.as('서민영');
    }, 'wide,phone'],
  ],
};

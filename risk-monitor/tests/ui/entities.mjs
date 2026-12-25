// 법인 관리 점검. 세 폭이 같은 서버에서 함께 돌므로 폭마다 다른 코드로 만들고 끝에 지운다.
const CODE = { wide: 'ZE1', phone: 'ZE2', dark: 'ZE3' };
const call = (ui, method, path, body) => ui.page.evaluate(async ([m, p, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json', 'x-requested-with': 'risk-monitor' }, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [method, path, body]);
/** 다른 폭이 만드는 시험 법인은 빼고 센다 */
const real = async (ui) => (await call(ui, 'GET', '/api/entities?scope=ALL')).filter((e) => !e.entity_code.startsWith('ZE'));
const row = (ui, code) => ui.$('main').locator('tr, .card, li').filter({ hasText: code }).first();
const field = (ui, label) => ui.$(`dialog[open] .field:has(label:text-is("${label}")) :is(input, select)`).first();
const open = (ui) => ui.$('dialog[open]');

export default {
  name: '법인 관리', user: 'admin',
  steps: [
    ['첫 문장과 표가 지금 자료와 같다', async (ui) => {
      await ui.goto('#entities');
      const list = await real(ui);
      ui.ok(/준비 중|점검하고 있/.test(await ui.text('h1')), `첫 문장: ${await ui.text('h1')}`);
      const main = await ui.text('main');
      for (const e of list) ui.ok(main.includes(e.entity_name) && main.includes(e.entity_code), `${e.entity_code}이 없습니다`);
      const kr = list.find((e) => e.entity_code === 'KR10');
      const text = await row(ui, 'KR10').innerText();
      ui.ok(text.includes(`${kr.open}건`) && text.includes(String(Math.round(kr.score))), `KR10의 숫자가 다릅니다: ${text}`);
      await ui.shot('entities');
    }],
    ['하위 법인을 접고 펴고, 새로 읽어도 그대로다', async (ui) => {
      await ui.click('main button:has-text("하위 법인 접기")');
      ui.ok(!(await ui.text('main')).includes('CN12'), '접히지 않았습니다');
      ui.ok((await ui.hash).includes('fold='), '접은 상태가 주소에 없습니다');
      await ui.page.reload(); await ui.page.waitForSelector('.topbar'); await ui.settle();
      ui.ok(!(await ui.text('main')).includes('CN12'), '새로 읽으니 펴졌습니다');
      await ui.click('main button:has-text("모두 펴기")');
      ui.ok((await ui.text('main')).includes('CN12'), '펴지지 않았습니다');
    }],
    ['운영 중인 법인을 열어 보고 닫으면 목록으로 돌아온다', async (ui) => {
      await ui.goto('#entities-KR10');
      const t = await open(ui).innerText();
      for (const w of ['전결 한도', '중요성 금액', '시간대', '열린 알림', '정보 고치기']) ui.ok(t.includes(w), `${w}이 없습니다`);
      await ui.shot('entities-kr10');
      await ui.click('dialog[open] button:has-text("법인 지우기")');
      await ui.click('dialog[open] >> nth=-1 >> button:has-text("지우기")');
      await ui.page.waitForSelector('dialog[open] .notice');
      ui.ok((await ui.text('dialog[open] .notice')).length > 10, '못 지우는 까닭이 없습니다');
      ui.ok((await real(ui)).some((e) => e.entity_code === 'KR10'), '자료가 있는 법인이 지워졌습니다');
      await ui.page.keyboard.press('Escape'); await ui.settle();
      ui.ok((await ui.hash).startsWith('#entities') && !(await ui.hash).includes('KR10'), '닫아도 주소가 그대로입니다');
    }],
    ['준비 중인 법인은 다음에 할 일을 보인다', async (ui) => {
      await ui.goto('#entities-IN14');
      const t = await open(ui).innerText();
      for (const w of ['자료 연결', '리스크 Pool', '담당자', '운영 시작']) ui.ok(t.includes(w), `${w} 단계가 없습니다`);
      ui.ok(t.includes('누르기 전까지는 자료가 들어와도 점검하지 않습니다') && /\d{4}년까지의 인도 공휴일/.test(t), `운영 시작이나 휴일 기준의 설명이 없습니다: ${t}`);
      await ui.shot('entities-in14');
      await ui.page.keyboard.press('Escape'); await ui.settle();
    }],
    ['법인을 추가하고, 옮기면 누가 보고 못 보는지 알리고, 지운다', async (ui) => {
      const code = CODE[ui.view];
      await call(ui, 'DELETE', `/api/entities/${code}`);
      await ui.goto('#entities?new=1&parent=KR10');
      await ui.click('dialog[open] button:has-text("법인 등록")');
      ui.ok((await open(ui).innerText()).includes('법인 이름을 적어 주세요'), '빈칸을 알리지 않습니다');
      await field(ui, '법인 이름').fill(`시험 법인 ${code}`);
      await field(ui, '법인 코드').fill(code.toLowerCase());
      await field(ui, '나라').selectOption('VN');
      ui.ok(await field(ui, '통화').inputValue() === 'VND', '나라를 골라도 통화가 바뀌지 않습니다');
      await ui.shot('entities-new');
      await field(ui, '통화').fill('ABC');
      await ui.click('dialog[open] button:has-text("법인 등록")');
      const said = () => { const [n, f] = ['.notice-bad', '.dlg-foot'].map((s) => document.querySelector(`dialog[open] ${s}`)?.getBoundingClientRect()); return !!n && n.top > 0 && n.bottom <= f.top; };
      ui.ok(await ui.page.waitForFunction(said, undefined, { timeout: 5000 }).then(() => true, () => false) && (await ui.text('dialog[open] .notice-bad')).includes("'ABC'"), '없는 통화라는 말이 보이는 자리에 없습니다');
      await field(ui, '통화').fill('VND');
      await ui.click('dialog[open] button:has-text("법인 등록")');
      await ui.page.waitForFunction((c) => location.hash.startsWith(`#entities-${c}`), code);
      await ui.settle();
      let e = (await call(ui, 'GET', '/api/entities?scope=ALL')).find((x) => x.entity_code === code);
      ui.ok(e?.parent_code === 'KR10' && e.currency === 'VND', `저장된 값이 다릅니다: ${JSON.stringify(e)}`);
      await ui.goto(`#entities-${code}?edit=1`);
      await field(ui, '상위 법인').selectOption('KR20');
      await ui.settle();
      const note = await ui.text('dialog[open] .notice');
      ui.ok(note.includes('백승아') && note.includes('오태경'), `누가 달라지는지 알리지 않습니다: ${note}`);
      await ui.shot('entities-move');
      await ui.click('dialog[open] .dlg-foot button:has-text("저장"), dialog[open] button:text-is("저장")');
      await ui.page.waitForFunction(() => !location.hash.includes('edit='));
      e = (await call(ui, 'GET', '/api/entities?scope=ALL')).find((x) => x.entity_code === code);
      ui.ok(e.parent_code === 'KR20', '상위 법인이 바뀌지 않았습니다');
      await ui.goto(`#entities-${code}`);
      await ui.click('dialog[open] button:has-text("법인 지우기")');
      await ui.click('dialog[open] >> nth=-1 >> button:has-text("지우기")');
      await ui.page.waitForFunction((c) => !location.hash.includes(c), code);
      ui.ok(!(await call(ui, 'GET', '/api/entities?scope=ALL')).some((x) => x.entity_code === code), '지워지지 않았습니다');
    }],
    ['없는 법인 주소로 와도 길을 알려 준다', async (ui) => {
      await ui.goto('#entities-NOPE');
      ui.ok(/없|찾을 수/.test(await ui.text('body')), '없는 법인이라고 알리지 않습니다');
      await ui.goto('#entities');
    }],
    ['담당자와 감사에게는 바꾸는 버튼이 없다', async (ui) => {
      for (const who of ['황보람', '백승아']) {
        await ui.as(who);
        await ui.goto('#entities');
        ui.ok(await ui.count('main button:has-text("법인 추가")') === 0, `${who}에게 법인 추가가 보입니다`);
        await ui.goto('#entities-KR20');
        const t = await open(ui).innerText();
        ui.ok(!t.includes('정보 고치기') && !t.includes('지우기') && !t.includes('더하기'), `${who}에게 바꾸는 버튼이 보입니다`);
        await ui.page.keyboard.press('Escape'); await ui.settle();
      }
      const main = await ui.text('main');
      ui.ok(main.includes('KR20') && main.includes('DE21') && !main.includes('KR10'), '맡지 않은 법인이 보입니다');
      await ui.shot('entities-one');
    }],
  ],
};

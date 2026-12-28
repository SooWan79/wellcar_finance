// 데이터 연결 점검. 세 폭이 함께 돌므로 폭마다 다른 연결을 수집하고, 만든 연결은 끝에 지운다.
const MINE = { wide: { sync: 'CN12', make: 'KR50' }, phone: { sync: 'VN11', make: 'KR60' }, dark: { sync: 'DE21', make: 'ID61' } };
const call = (ui, method, path, body) => ui.page.evaluate(async ([m, p, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json', 'x-requested-with': 'risk-monitor' }, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [method, path, body]);
const items = async (ui, scope = 'ALL') => (await call(ui, 'GET', `/api/connectors?scope=${scope}`)).items;
const field = (ui, label) => ui.$(`.field:has(label:text-is("${label}")) :is(input, select)`).first();
const dialog = (ui) => ui.$('dialog[open]').last();
const idOf = async (ui) => (await ui.hash).slice('#connect-'.length).split('?')[0];
const made = (ui) => `시험 ${ui.view}`;
const clean = async (ui) => { for (const c of await items(ui)) if (c.name === made(ui)) await call(ui, 'DELETE', `/api/connectors/${c.id}`); };
const VENDORS = '거래처코드,거래처명,사업자번호,은행,계좌번호\nZ001,가온테스트상사,123-45-67890,한빛은행,110-222-333333\nZ002,나루테스트,234-56-78901,여울은행,220-333-444444\n';

const staff = (n, p = 'T') => `사번,성명,재직구분\n${Array.from({ length: n }, (_, i) => `${p}${i},사원${i},${i % 50 ? 1 : 9}`).join('\n')}\n`;
const csv = (name, text) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
/** 차변과 대변이 줄로 나뉜 전표 둘. 열 이름으로는 분개장인지 알 수 없다 */
const lines = (p) => `일자,번호,과목,구분값,금액란,내용\n${[['1', '811', '가', 3000000], ['1', '817', '가', 200000], ['1', '103', '나', 3200000], ['2', '830', '가', 50000], ['2', '101', '나', 50000]].map(([no, code, side, won]) => `2026-12-01,${p}-${no},${code},${side},${won},시험 전표`).join('\n')}\n`;
/** 카드사가 계열사의 사용내역을 한 파일로 준 것 */
const shared = (p) => `승인번호,카드번호,이용일시,가맹점명,업종,이용금액,계열사명\n${Array.from({ length: 12 }, (_, i) => `${p}${i},5310-1234-0000-0001,2026-12-0${(i % 9) + 1} 12:10,한밭식당,일반음식점,${10000 + i},${['한빛유통', '한빛식품', '한빛물류'][i % 3]}`).join('\n')}\n`;
/** ERP에서 여러 회사를 한꺼번에 내려받은 파일. 표마다 회사코드가 있다 */
const group = (p) => ({
  '거래처마스터.csv': `회사코드,거래처코드,거래처명,사업자번호\n${Array.from({ length: 8 }, (_, i) => `${i % 2 ? 2000 : 1000},${p}V${i},시험상사 ${i},123-45-6789${i}`).join('\n')}\n`,
  '발주내역.csv': `회사코드,발주번호,발주일자,거래처코드,발주금액\n${Array.from({ length: 6 }, (_, i) => `${i % 2 ? 2000 : 1000},${p}P${i},2026-11-0${i + 1},${p}V${i},${100000 + i}`).join('\n')}\n`,
});
/** 같은 자료인데 공장에서 뽑은 것에는 두 열이 없다 */
const cards = (p, extra) => `승인번호,카드번호,이용일시,가맹점명,업종,이용금액${extra ? ',정산상태,영수증첨부' : ''}\n${Array.from({ length: 5 }, (_, i) => `${p}${i},5310-1234-0000-0002,2026-12-0${i + 1} 12:10,한밭식당,일반음식점,${20000 + i}${extra ? ',정산완료,Y' : ''}`).join('\n')}\n`;
/** 거래번호가 없고 월, 일, 연도 순서로 적힌 통장 내역 */
const BANK = `거래일시,적요,의뢰인/수취인,출금액,입금액,거래후잔액\n${Array.from({ length: 6 }, (_, i) => `12/0${i + 1}/2026 09:10:11,이체,한빛정밀,${i % 2 ? '' : 31000 + i},${i % 2 ? 52000 + i : ''},${99000 + i}`).join('\n')}\n`;
const send = (ui, files) => call(ui, 'POST', '/api/connectors/upload', { entity_code: 'IN14', name: made(ui), files: Object.entries(files).map(([name, text]) => ({ name, data: Buffer.from(text).toString('base64') })) });
/** 새 연결로 올린다. 앞 단계가 실패해 남긴 연결이 있으면 먼저 지운다 */
const upload = async (ui, files) => { await clean(ui); return (await send(ui, files)).id; };
/** 베트남 법인의 지급. 금액이 모두 '200.000' 모양이라 점이 천 단위인지 소수점인지 값만 봐서는 모른다 */
const viet = (p) => `Số UNC,Ngày thanh toán,Mã nhà cung cấp,Tên nhà cung cấp,Số tiền thanh toán\n${Array.from({ length: 6 }, (_, i) => `${p}${i},${14 + i}/11/2026,NCC${i % 2},Công ty Tân Bình ${i % 2},${200 + i}.000`).join('\n')}\n`;
/** 처리구분이 섞인 지급 */
const paid = (p, days) => `지급번호,지급일자,거래처코드,거래처명,지급금액,처리구분\n${days.map((d, i) => `${p}${d},2026-11-${String(d).padStart(2, '0')},V${i % 3},한빛정밀${i % 3},${10000 + d},${['확정', '확정', '반려'][i % 3]}`).join('\n')}\n`;
/** 첫 수집을 누르고 끝난 결과를 돌려준다 */
const first = async (ui, id) => {
  await ui.click('main button:has-text("저장하고 첫 수집")');
  await ui.page.waitForFunction(() => /행을 받았습니다|받지 못하고/.test(document.querySelector('main').innerText) && !document.querySelector('.cn-flow'), undefined, { timeout: 60_000 });
  await ui.settle();
  return (await call(ui, 'GET', `/api/connectors/${id}`)).runs[0];
};

export default {
  name: '데이터 연결', user: 'admin',
  steps: [
    ['첫 문장이 문제 있는 연결을 말하고, 목록이 자료와 같다', async (ui) => {
      await clean(ui);
      await ui.goto('#connect');
      const list = await items(ui);
      const main = await ui.text('main');
      for (const c of list.filter((x) => !x.name.startsWith('시험 '))) ui.ok(main.includes(c.name), `${c.name}이 없습니다`);
      const bad = list.filter((c) => c.status === '오류');
      if (bad.length === 1) { ui.ok((await ui.text('h1')).includes(bad[0].name), `첫 문장: ${await ui.text('h1')}`); ui.ok(main.includes(bad[0].message), '까닭이 보이지 않습니다'); }
      ui.ok(main.includes('전자 인디아'), '연결 없는 법인을 알리지 않습니다');
      await ui.shot('connect');
    }],
    ['지금 수집을 누르면 흐름이 보이고 결과가 바뀐다', async (ui) => {
      const c = (await items(ui, MINE[ui.view].sync)).find((x) => x.entity_code === MINE[ui.view].sync);
      await ui.goto(`#connect-${c.id}`);
      await ui.shot('connect-before');
      const before = (await call(ui, 'GET', `/api/connectors/${c.id}`)).runs.length;
      await ui.$('main .btn-primary').click();
      await ui.page.waitForSelector('.cn-flow li');
      await ui.shot('connect-flow');
      await ui.page.waitForSelector('.cn-flow', { state: 'detached', timeout: 60_000 });
      await ui.settle();
      const now = await call(ui, 'GET', `/api/connectors/${c.id}`);
      ui.ok(now.runs.length === before + 1 && now.runs[0].status !== '실패', '수집 이력이 늘지 않았습니다');
      const rows = now.runs[0].tables.reduce((n, t) => n + t.written, 0).toLocaleString('ko-KR');
      ui.ok((await ui.text('main')).includes(`${rows}행을 받았습니다`), `받은 행 수가 다릅니다. ${rows}행이어야 합니다`);
      ui.ok(await ui.count('main .notice-bad') === 0 && now.connector.status === '정상', '오류 안내가 그대로입니다');
      await ui.$('main table tbody tr, main .cards li, main .card').first().click();
      ui.ok(await dialog(ui).locator('.cn-checks li').count() > 0, '표를 눌러도 점검 결과가 없습니다');
      await ui.shot('connect-checks');
      await ui.page.keyboard.press('Escape'); await ui.settle();
    }],
    ['지난 수집을 고르면 그때의 결과로 바뀐다', async (ui) => {
      const d = await call(ui, 'GET', `/api/connectors/${await idOf(ui)}`);
      const old = d.runs.filter((r) => r.tables.length).at(-1);
      await ui.$('.cn-runs button').nth(d.runs.findIndex((r) => r.id === old.id)).click();
      ui.ok((await ui.hash).includes(`run=${old.id}`), '고른 수집이 주소에 없습니다');
      ui.ok((await ui.text('main')).includes(`${old.tables.reduce((n, t) => n + t.written, 0).toLocaleString('ko-KR')}행을 받았습니다`), '그때의 숫자가 아닙니다');
    }],
    ['설정을 고치면 예약이 바뀐다', async (ui) => {
      const id = await idOf(ui);
      const was = (await call(ui, 'GET', `/api/connectors/${id}`)).connector;
      await ui.$('main').getByRole('button', { name: '고치기', exact: true }).click();
      await ui.click('dialog[open] >> text="매시간"');
      await ui.click('dialog[open] button:has-text("접속 시험")');
      await ui.page.waitForSelector('dialog[open] .notice');
      await ui.shot('connect-settings');
      await ui.click('dialog[open] button:has-text("설정 저장")');
      await ui.page.waitForFunction(() => !document.querySelector('dialog[open]'));
      await ui.settle();
      ui.ok((await call(ui, 'GET', `/api/connectors/${id}`)).connector.schedule === '매시간', '저장되지 않았습니다');
      ui.ok((await ui.text('main')).includes('매시간 정각'), '화면이 바뀌지 않았습니다');
      await call(ui, 'PUT', `/api/connectors/${id}`, { name: was.name, config: was.config, schedule: was.schedule });
    }],
    ['접속하지 못하면 까닭을 말한다', async (ui) => {
      await ui.goto('#connect?new=1&entity=IN14');
      await ui.shot('connect-kinds');
      await ui.click('.cn-kinds button:has-text("PostgreSQL")');
      ui.ok((await ui.text('main')).includes('읽기 권한만 있는 계정'), '읽기 전용 계정 안내가 없습니다');
      await ui.click('main button:has-text("접속 시험")');
      ui.ok((await ui.text('main')).includes('적어 주세요'), '빈칸을 알리지 않습니다');
      await field(ui, '연결 이름').fill(made(ui));
      await field(ui, '서버 주소').fill('127.0.0.1');
      await field(ui, '포트').fill('1');
      await field(ui, 'DB 이름').fill('erp');
      await field(ui, '사용자').fill('reader');
      await ui.click('main button:has-text("접속 시험")');
      await ui.page.waitForSelector('main .notice-bad');
      ui.ok((await ui.text('main .notice-bad')).length > 20, '까닭이 없습니다');
      ui.ok(await ui.count('main button:has-text("접속은 나중에 하고 저장")') === 1, '그대로 저장할 길이 없습니다');
      await ui.shot('connect-fail');
    }],
    ['연결을 만들어 표를 맞추고 첫 수집까지 한다', async (ui) => {
      const entity = MINE[ui.view].make;
      await ui.goto(`#connect?new=1&entity=${entity}&kind=sample`);
      await field(ui, '연결 이름').fill(made(ui));
      await ui.click('main button:has-text("접속 시험")');
      await ui.click('main button:has-text("저장하고 표 맞추기")');
      await ui.page.waitForSelector('main table tbody tr, main .cards li, main .card, main [role=switch]');
      await ui.settle();
      const id = await idOf(ui);
      ui.ok((await items(ui, entity)).some((c) => c.id === id && c.name === made(ui)), '연결이 저장되지 않았습니다');
      await ui.shot('connect-map');
      await ui.click('main button:has-text("저장하고 첫 수집")');
      await ui.page.waitForFunction(() => /첫 수집|행을 받았습니다/.test(document.querySelector('main').innerText) && !document.querySelector('.cn-flow') && /행을 받았습니다/.test(document.querySelector('main').innerText), undefined, { timeout: 60_000 });
      const d = await call(ui, 'GET', `/api/connectors/${id}`);
      ui.ok(d.connector.mapped > 20 && d.runs.length === 1 && d.connector.status === '정상', `첫 수집이 끝나지 않았습니다: ${JSON.stringify(d.connector)}`);
      await ui.click('main button[aria-label="연결 다루기"]');
      await ui.page.getByText('연결 지우기').first().click();
      await ui.page.locator('dialog[open] button:has-text("연결 지우기")').click();
      await ui.page.waitForFunction(() => location.hash === '#connect');
      ui.ok(!(await items(ui)).some((c) => c.id === id), '지워지지 않았습니다');
    }],
    ['파일을 올려 열을 고치고 미리 본다', async (ui) => {
      await ui.goto('#connect?new=1&entity=IN14&kind=file');
      await field(ui, '연결 이름').fill(made(ui));
      await ui.$('main input[type=file]').setInputFiles([{ name: 'memo.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('x') }]);
      ui.ok((await ui.text('main .notice-bad')).includes('CSV'), '못 읽는 파일을 알리지 않습니다');
      await ui.$('main input[type=file]').setInputFiles([{ name: '거래처.csv', mimeType: 'text/csv', buffer: Buffer.from(VENDORS) }]);
      await ui.shot('connect-upload');
      await ui.click('main button:has-text("올리고 표 맞추기")');
      await ui.page.waitForSelector('main [role=switch]');
      await ui.settle();
      const id = await idOf(ui);
      await ui.goto(`#connect-${id}?view=map&first=1&table=vendors`);
      await dialog(ui).locator('.cn-col').first().waitFor();
      await dialog(ui).locator('select[aria-label^="거래처명에"]').selectOption('사업자번호');
      await dialog(ui).getByText('미리 보기', { exact: true }).click();
      await ui.settle();
      await dialog(ui).locator('table').waitFor();
      const t = await dialog(ui).locator('table').innerText();
      ui.ok(t.includes('Z001') && !t.includes('가온테스트상사'), `고친 짝으로 미리 보이지 않습니다: ${t.slice(0, 120)}`);
      await dialog(ui).getByText('열 맞추기', { exact: true }).click();
      await dialog(ui).locator('select[aria-label^="거래처명에"]').selectOption('거래처명');
      await ui.shot('connect-columns');
      await ui.click('dialog[open] button:has-text("다 봤습니다")');
      ui.ok(!(await ui.hash).includes('table='), '창이 닫히지 않았습니다');
      await clean(ui);
      await ui.goto('#connect');
    }],
    ['이름이 낯선 분개장을 골라 넣고, 차변 줄과 대변 줄을 전표로 묶는다', async (ui) => {
      const { id } = await call(ui, 'POST', '/api/connectors/upload', { entity_code: 'IN14', name: made(ui), files: [{ name: '장부.csv', data: Buffer.from(lines(ui.view)).toString('base64') }] });
      await ui.goto(`#connect-${id}?view=map&first=1`);
      await ui.click('main button:has-text("이어 주기")');
      await dialog(ui).locator('select').first().selectOption('journal_entries');
      await dialog(ui).locator('button:has-text("열 맞추기")').click();
      await dialog(ui).locator('.cn-col').first().waitFor();
      ui.ok(await dialog(ui).locator('select[aria-label^="전기일에"]').inputValue() === '일자', '이름이 비슷한 열을 먼저 잇지 않았습니다');
      await dialog(ui).getByText('받는 방식과 함께 읽는 표').click();
      await dialog(ui).locator('button:has-text("차변 줄과 대변 줄 묶기")').click();
      const go = dialog(ui).locator('button:has-text("묶어 읽기")');
      ui.ok(await go.isDisabled(), '고를 것이 남았는데 묶을 수 있습니다');
      ui.ok(await field(ui, '전표번호가 적힌 열').inputValue() === '번호' && await field(ui, '대변 계정이 적힌 열').inputValue() === '과목', '이어 둔 열이 채워져 있지 않습니다');
      await field(ui, '차변 금액이 적힌 열').selectOption('금액란');
      ui.ok(await field(ui, '대변 금액이 적힌 열').inputValue() === '금액란', '금액 열 하나를 고르면 양쪽에 채워지지 않습니다');
      await dialog(ui).locator('.field:has-text("차변인지 대변인지 적힌 열") select').selectOption('구분값');
      await field(ui, '차변을 뜻하는 값').fill('가'); await field(ui, '대변을 뜻하는 값').fill('가');
      ui.ok(await go.isDisabled() && (await dialog(ui).innerText()).includes('같은 값이 양쪽에 있으면 가를 수 없습니다'), '두 값이 같은 것을 알리지 않습니다');
      await field(ui, '대변을 뜻하는 값').fill('나');
      await ui.shot('connect-pair');
      await go.click();
      ui.ok((await dialog(ui).innerText()).includes("'가'이면 차변, '나'이면 대변"), '어떻게 묶는지 보이지 않습니다');
      ui.ok(await dialog(ui).locator('select[aria-label^="차변 계정에"]').inputValue() === '차변.과목', '차변 계정이 차변 줄의 열로 바뀌지 않았습니다');
      await dialog(ui).getByText('미리 보기', { exact: true }).click();
      await dialog(ui).locator('table').waitFor();
      const t = await dialog(ui).locator('table').innerText();
      ui.ok(t.includes(`${ui.view}-1[2]`) && t.includes(`${ui.view}-2`) && !t.includes(`${ui.view}-2[`), `전표로 묶이지 않았습니다: ${t.replace(/\s+/g, ' ').slice(0, 300)}`);
      await ui.shot('connect-pair-look');
      await ui.click('dialog[open] button:has-text("다 봤습니다")');
      await ui.click('main button:has-text("저장하고 첫 수집")');
      await ui.page.waitForFunction(() => /행을 받았습니다|받지 못하고/.test(document.querySelector('main').innerText) && !document.querySelector('.cn-flow'), undefined, { timeout: 60_000 });
      await ui.settle();
      const run = (await call(ui, 'GET', `/api/connectors/${id}`)).runs[0];
      ui.ok(run.checks.some((c) => c.detail.includes('분개장 5줄을 전표 2건으로 묶었습니다')) && !run.error, `수집 결과가 다릅니다: ${JSON.stringify(run)}`);
      await ui.shot('connect-pair-done');
      await clean(ui);
      await ui.goto('#connect');
    }],
    ['모르는 값을 잇고, 크게 줄면 묻고, 새 시트를 이어 붙인다', async (ui) => {
      const body = (name, text) => ({ entity_code: 'IN14', name: made(ui), files: [{ name, data: Buffer.from(text).toString('base64') }] });
      const { id } = await call(ui, 'POST', '/api/connectors/upload', body('사원.csv', staff(150, ui.view)));
      await ui.goto(`#connect-${id}?view=map&first=1`);
      await ui.page.waitForSelector('main .tag-amber');
      ui.ok((await ui.text('main')).includes('재직 상태 확인') && !(await ui.text('h1')).includes('모두'), `확인할 값을 알리지 않습니다: ${await ui.text('h1')}`);
      await ui.goto(`#connect-${id}?view=map&first=1&table=employees`);
      const seq = () => dialog(ui).locator('.cn-codes select').evaluateAll((l) => l.map((e) => e.getAttribute('aria-label')).join());
      const was = await seq();
      await dialog(ui).locator('select[aria-label="1의 뜻"]').selectOption('재직');
      ui.ok(await seq() === was, `뜻을 고르자 줄이 자리를 옮겼습니다: ${was} 다음 ${await seq()}`);
      ui.ok((await dialog(ui).innerText()).includes('3건'), '값마다 몇 건인지 보이지 않습니다');
      await ui.shot('connect-codes');
      await dialog(ui).locator('select[aria-label="9의 뜻"]').selectOption('퇴직');
      ui.ok(await seq() === was, '마지막 뜻을 고르자 줄이 자리를 옮겼습니다');
      ui.ok((await dialog(ui).innerText()).includes('비어 있는 열 가운데 지표가 쓰는 열'), '지표가 쓰는 빈 열을 알리지 않습니다');
      await ui.click('dialog[open] button:has-text("다 봤습니다")');
      ui.ok(await ui.count('main .tag-amber') === 0, '다 이었는데 확인할 것이 남아 있습니다');
      const done = () => ui.page.waitForFunction(() => /행을 받았습니다|받지 못하고/.test(document.querySelector('main').innerText) && !document.querySelector('.cn-flow'), undefined, { timeout: 60_000 });
      await ui.click('main button:has-text("저장하고 첫 수집")');
      await done(); await ui.settle();
      ui.ok((await ui.text('main')).includes('150행을 받았습니다'), '첫 수집이 끝나지 않았습니다');

      await call(ui, 'POST', '/api/connectors/upload', body('사원.csv', staff(3, ui.view)));
      await ui.click('main button:has-text("지금 수집")');
      await ui.page.waitForSelector('main button:has-text("줄어든 자료로 바꾸기")', { timeout: 60_000 });
      await ui.settle();
      await ui.shot('connect-drop');
      await ui.click('main button:has-text("줄어든 자료로 바꾸기")');
      await ui.click('dialog[open] button:has-text("줄어든 자료로 바꾸기")');
      await ui.page.waitForFunction(() => /1개에서 3행을 받았습니다/.test(document.querySelector('main').innerText), undefined, { timeout: 60_000 });
      await ui.settle();

      await ui.click('main button[aria-label="연결 다루기"]');
      await ui.page.getByText('파일 올리기').first().click();
      await dialog(ui).locator('input[type=file]').setInputFiles([csv('사원_추가.csv', staff(4, `${ui.view}b`)), csv('회의실.csv', '이름,자리\n가,10\n')]);
      await dialog(ui).locator('button:has-text("올리기")').last().click();
      await ui.page.waitForSelector('dialog[open] .cn-fresh');
      const t = await dialog(ui).innerText();
      ui.ok(t.includes('사원_추가') && t.includes('회의실'), `쓰이지 않는 시트를 알리지 않습니다: ${t}`);
      await ui.shot('connect-fresh');
      await ui.click('dialog[open] button:has-text("정하고 열 맞추기로 가기")');
      await ui.page.waitForFunction(() => location.hash.includes('view=map'));
      const { mappings } = await call(ui, 'GET', `/api/connectors/${id}`);
      ui.ok(mappings[0].source === '사원' && mappings[0].more?.[0] === '사원_추가', `이어 붙지 않았습니다: ${JSON.stringify(mappings[0]).slice(0, 200)}`);
      await clean(ui);
      await ui.goto('#connect');
    }],
    ['여러 회사가 섞인 파일은 이 법인의 값을 고르게 한다', async (ui) => {
      const id = await upload(ui, { '카드사용내역.csv': shared(ui.view) });
      await ui.goto(`#connect-${id}?view=map&first=1`);
      await ui.page.waitForSelector('main .tag-amber:has-text("다른 회사의 자료가 섞일 수 있음")');
      await ui.goto(`#connect-${id}?view=map&first=1&table=card_transactions`);
      await dialog(ui).locator('.cn-col').first().waitFor();
      ui.ok(await dialog(ui).locator('button:has-text("모두 이 법인의 자료입니다")').count() === 1, '섞이지 않은 자료라고 답할 길이 없습니다');
      await field(ui, '회사가 적힌 열').selectOption('계열사명');
      await dialog(ui).locator('.cn-who .check:has-text("한빛유통")').click();
      ui.ok((await dialog(ui).innerText()).includes('계열사명 값이 한빛유통인 행만 읽습니다'), '무엇만 읽는지 적지 않습니다');
      ui.ok(await dialog(ui).locator('.notice-warn').count() === 0, '골랐는데 안내가 남아 있습니다');
      await ui.shot('connect-company');
      await dialog(ui).getByText('미리 보기', { exact: true }).click();
      await dialog(ui).locator('table').waitFor();
      const t = await dialog(ui).locator('table').innerText();
      ui.ok(t.includes(`${ui.view}0`) && !t.includes(`${ui.view}1`), `다른 회사의 행이 섞였습니다: ${t.replace(/\s+/g, ' ').slice(0, 200)}`);
      await ui.click('dialog[open] button:has-text("다 봤습니다")');
      const run = await first(ui, id);
      ui.ok(run.tables[0].written === 4 && !run.error, `다른 회사의 자료까지 넣었습니다: ${JSON.stringify(run.tables)}`);
      await clean(ui);
      await ui.goto('#connect');
    }],
    ['열이 모자란 같은 자료를 알리고, 올린 파일을 하나씩 지운다', async (ui) => {
      const id = await upload(ui, { '법인카드_본사.csv': cards(`${ui.view}a`, true), '법인카드_공장.csv': cards(`${ui.view}b`) });
      await ui.goto(`#connect-${id}?view=map&first=1`);
      const kin = ui.$('main .cn-unused li:has-text("법인카드_공장")');
      await kin.waitFor();
      ui.ok((await kin.innerText()).includes('정산상태') && (await kin.innerText()).includes('새 연결로 올려'), `무엇이 모자란지 적지 않습니다: ${await kin.innerText()}`);
      await ui.shot('connect-kin');
      // 쓰지 않기로 한 파일은 더 묻지 않고, 언제든 되돌릴 수 있다
      await kin.locator('button:has-text("쓰지 않기")').click();
      const off = ui.$('main .cn-unused li:has-text("쓰지 않기로 함")');
      await off.waitFor();
      ui.ok(!(await ui.text('h1')).includes('받지 않고 있습니다'), `쓰지 않기로 한 파일을 아직 묻습니다: ${await ui.text('h1')}`);
      await ui.shot('connect-off');
      await off.locator('button:has-text("다시 보기")').click();
      await off.waitFor({ state: 'detached' });
      const run = await first(ui, id);
      ui.ok(run.status === '주의' && run.checks.some((c) => c.name === '받지 않은 파일' && c.detail.includes('법인카드_공장')), `받지 않은 파일을 알리지 않습니다: ${JSON.stringify(run.checks)}`);
      const kept = () => ui.$('main .cn-kept li');
      ui.ok(await kept().count() === 2 && (await kept().first().innerText()).includes('받지 않음'), `올린 파일이 보이지 않습니다: ${await ui.text('main')}`);
      await ui.shot('connect-kept');
      await ui.click('main button[aria-label="법인카드_공장.csv 지우기"]');
      ui.ok((await dialog(ui).innerText()).includes('지워도 받은 자료는 그대로'), '지우면 무엇이 달라지는지 적지 않습니다');
      await ui.click('dialog[open] button:has-text("파일 지우기")');
      await ui.page.waitForFunction(() => document.querySelectorAll('main .cn-kept li').length === 1);
      ui.ok(await ui.count('main .cn-kept button') === 0, '하나 남은 파일까지 지울 수 있습니다');
      ui.ok((await call(ui, 'GET', `/api/connectors/${id}`)).files.map((f) => f.name).join() === '법인카드_본사.csv', '다른 파일이 지워졌습니다');
      await clean(ui);
      await ui.goto('#connect');
    }],
    ['번호가 없는 통장 내역에 번호를 지어 붙이고 날짜의 순서를 정한다', async (ui) => {
      const id = await upload(ui, { '입출금내역.csv': BANK });
      await ui.goto(`#connect-${id}?view=map&first=1&table=bank_transactions`);
      await dialog(ui).locator('.cn-col').first().waitFor();
      ui.ok((await dialog(ui).innerText()).includes('값으로 번호를 지어 붙입니다'), '번호를 어떻게 짓는지 적지 않습니다');
      ui.ok(!(await dialog(ui).innerText()).includes('모르는 값'), '금액을 모르는 값으로 묻습니다');
      await field(ui, '날짜를 적은 순서').selectOption({ label: '월, 일, 연도' });
      await ui.shot('connect-order');
      await dialog(ui).getByText('미리 보기', { exact: true }).click();
      await dialog(ui).locator('table').waitFor();
      const t = await dialog(ui).locator('table').innerText();
      ui.ok(t.includes('12월 6일') || t.includes('2026-12-06'), `고른 순서로 읽지 않습니다: ${t.replace(/\s+/g, ' ').slice(0, 300)}`);
      ui.ok(t.includes('출금') && t.includes('입금'), '출금과 입금을 가르지 않습니다');
      await ui.click('dialog[open] button:has-text("다 봤습니다")');
      const run = await first(ui, id);
      ui.ok(run.tables[0].written === 6 && !run.error, `모두 들어가지 않았습니다: ${JSON.stringify(run)}`);
      await clean(ui);
      await ui.goto('#connect');
    }],
    ['해외법인 파일의 열은 우리말 이름과 함께 보이고, 점의 뜻을 고르면 금액이 바뀐다', async (ui) => {
      const id = await upload(ui, { 'Thanh toán.csv': viet(ui.view) });
      await ui.goto(`#connect-${id}?view=map&first=1&table=payments`);
      await dialog(ui).locator('.cn-col').first().waitFor();
      const col = dialog(ui).locator('.cn-col:has(select[aria-label^="금액(거래 통화)에"])');
      ui.ok((await col.locator('select').first().locator('option:checked').innerText()) === '지급금액 (Số tiền thanh toán)', '금액 열을 알아보지 못했거나 우리말 이름이 없습니다');
      const amounts = async () => { await dialog(ui).getByText('미리 보기', { exact: true }).click(); await dialog(ui).locator('table').waitFor(); await ui.settle(); const t = await dialog(ui).locator('table').innerText(); await dialog(ui).getByText('열 맞추기', { exact: true }).click(); await col.waitFor(); return t; };
      ui.ok((await amounts()).includes('200,000'), '금액을 천 단위로 읽지 않습니다');
      await field(ui, '점의 뜻').scrollIntoViewIfNeeded();
      await ui.shot('connect-dots');
      await field(ui, '점의 뜻').selectOption('decimal');
      const t = await amounts();
      ui.ok(!t.includes('200,000') && /\b200\b/.test(t), `소수점으로 바꿨는데 금액이 그대로입니다: ${t.replace(/\s+/g, ' ').slice(0, 300)}`);
      await field(ui, '점의 뜻').selectOption('group');
      await ui.click('dialog[open] button:has-text("다 봤습니다")');
      const run = await first(ui, id);
      ui.ok(run.tables[0].written === 6 && !run.error && !run.checks.some((c) => c.name === '숫자의 점' && c.status !== '통과'), `고른 뒤에도 묻거나 넣지 못했습니다: ${JSON.stringify(run)}`);
      await clean(ui);
      await ui.goto('#connect');
    }],
    ['고른 값이 적힌 줄만 읽고, 고르지 않은 값이 남으면 묻는다', async (ui) => {
      const id = await upload(ui, { '지급내역.csv': paid(ui.view, [2, 3, 4, 5, 6, 9]) });
      await ui.goto(`#connect-${id}?view=map&first=1&table=payments`);
      await dialog(ui).locator('.cn-col').first().waitFor();
      await dialog(ui).getByText('받는 방식과 함께 읽는 표').click();
      await dialog(ui).locator('button:has-text("일부 줄만 읽기")').click();
      await field(ui, '이 열의 값이').selectOption('처리구분');
      await field(ui, '이 값인 줄만').fill('확정');
      await dialog(ui).locator('button:has-text("이 값만 읽기")').click();
      const box = dialog(ui).locator('fieldset.cn-who:has-text("처리구분 열에서 읽을 값")');
      await box.locator('button:has-text("고른 값만 읽기")').waitFor();
      ui.ok((await box.innerText()).includes('반려') && (await box.innerText()).includes('읽지 않는 줄이 2개'), `읽지 않는 줄을 알리지 않습니다: ${await box.innerText()}`);
      await ui.shot('connect-only');
      await box.locator('button:has-text("고른 값만 읽기")').click();
      ui.ok(await box.locator('button:has-text("고른 값만 읽기")').count() === 0, '정했는데 다시 묻습니다');
      await ui.click('dialog[open] button:has-text("다 봤습니다")');
      const run = await first(ui, id);
      ui.ok(run.tables[0].written === 4 && !run.error && run.status !== '주의', `고른 줄만 넣지 않았습니다: ${JSON.stringify(run)}`);
      await clean(ui);
      await ui.goto('#connect');
    }],
    ['새것만 더하는 표에서 앞 날짜로 늦게 들어온 자료를 알리고, 처음부터 다시 받는다', async (ui) => {
      const id = await upload(ui, { '지급내역.csv': paid(ui.view, [2, 3, 6, 9]) });
      await ui.goto(`#connect-${id}?view=map&first=1&table=payments`);
      await dialog(ui).locator('.cn-col').first().waitFor();
      await dialog(ui).getByText('받는 방식과 함께 읽는 표').click();
      await field(ui, '수집할 때마다').selectOption('append');
      await ui.settle();
      await field(ui, '새것을 가려낼 열').selectOption({ label: '지급일자' });
      await ui.click('dialog[open] button:has-text("다 봤습니다")');
      ui.ok((await first(ui, id)).tables[0].written === 4, '첫 수집이 끝나지 않았습니다');
      // 6일까지 받은 뒤에 4일과 5일 거래가 들어왔다
      await send(ui, { '지급내역.csv': paid(ui.view, [2, 3, 4, 5, 6, 9, 10]) });
      const done = (re) => ui.page.waitForFunction((s) => new RegExp(s).test(document.querySelector('main').innerText) && !document.querySelector('.cn-flow'), re, { timeout: 60_000 });
      await ui.click('main button:has-text("지금 수집")');
      await done('받지 못한 자료가 있습니다'); await ui.settle();
      await ui.shot('connect-gap');
      await ui.click('main .notice button:has-text("처음부터 다시 받기")');
      ui.ok((await dialog(ui).innerText()).includes('읽은 기간의 자료는 새로 읽은 것으로'), '무엇이 바뀌는지 적지 않습니다');
      await ui.click('dialog[open] button:has-text("처음부터 다시 받기")');
      await ui.page.waitForFunction(() => !/받지 못한 자료가 있습니다/.test(document.querySelector('main').innerText) && !document.querySelector('.cn-flow') && /행을 받았습니다/.test(document.querySelector('main').innerText), undefined, { timeout: 60_000 });
      await ui.settle();
      const { runs } = await call(ui, 'GET', `/api/connectors/${id}`);
      ui.ok(runs[0].tables[0].written === 7 && runs[0].status !== '실패' && !runs[0].checks.some((c) => c.ask === 'full'), `다시 받지 못했습니다: ${JSON.stringify(runs[0])}`);
      await clean(ui);
      await ui.goto('#connect');
    }],
    ['맞춘 표를 고쳐 저장해도 함께 읽는 표와 조건이 남는다', async (ui) => {
      const [c] = (await items(ui, 'KR30')).filter((x) => x.mapped > 20);
      const before = (await call(ui, 'GET', `/api/connectors/${c.id}`)).mappings;
      if (ui.view === 'wide') {
        await ui.goto(`#connect-${c.id}?view=map`);
        ui.ok(await ui.$('main button:has-text("맞춘 표 저장")').isDisabled(), '바꾼 것이 없는데 저장할 수 있습니다');
        await ui.$('main [role=switch]').last().click();
        await ui.click('main button:has-text("맞춘 표 저장")');
        await ui.page.waitForFunction(() => !location.hash.includes('view=map'));
        const after = (await call(ui, 'GET', `/api/connectors/${c.id}`)).mappings;
        ui.ok(Math.abs(after.filter((m) => m.enabled).length - before.filter((m) => m.enabled).length) === 1, '끈 표가 저장되지 않았습니다');
        // 서버가 칸의 순서를 바꿔 담을 수 있어 이름순으로 맞춰 견준다
        const flat = (v) => (Array.isArray(v) ? v.map(flat) : v && typeof v === 'object' ? Object.keys(v).sort().map((k) => [k, flat(v[k])]) : v ?? null);
        const keep = (l) => JSON.stringify(l.map((m) => [m.target, flat(m.lookups), flat(m.filter), flat(m.watermarkColumn), m.origin]).sort());
        ui.ok(keep(after) === keep(before), '함께 읽는 표나 조건이 사라졌습니다');
        await call(ui, 'PUT', `/api/connectors/${c.id}/mappings`, { mappings: before });
      }
      await ui.goto('#connect-NOPE');
      ui.ok((await ui.text('main')).includes('찾을 수 없습니다'), '없는 연결을 알리지 않습니다');
      await ui.goto('#connect');
    }],
    ['꼭 필요한 열이 빈 채 저장하면 그 표를 열어 그 열로 데려간다', async (ui) => {
      const [c] = (await items(ui, 'KR30')).filter((x) => x.mapped > 20);
      const saved = async () => JSON.stringify((await call(ui, 'GET', `/api/connectors/${c.id}`)).mappings);
      const before = await saved();
      await ui.goto(`#connect-${c.id}?view=map&table=vendors`);
      const must = ui.$('dialog[open] .cn-col:has-text("꼭 필요") select').first();
      const at = await must.getAttribute('aria-label');
      await must.selectOption({ label: '넣지 않음' });
      await ui.click('dialog[open] .dlg-foot .btn-primary');
      await ui.click('main button:has-text("맞춘 표 저장")');
      await ui.page.waitForFunction((n) => document.activeElement?.getAttribute('aria-label') === n, at, { timeout: 8000 }).catch(() => {});
      ui.ok(await ui.count('dialog[open]') === 1 && await ui.page.evaluate(() => document.activeElement?.matches('dialog[open] [aria-invalid=true]')), '비어 있는 열로 데려가지 않습니다');
      ui.ok((await ui.text('.tofix')).startsWith('1곳을 고쳐야'), `고칠 곳을 적지 않습니다: ${await ui.text('.tofix')}`);
      await ui.shot('connect-missing');
      await ui.click('dialog[open] .dlg-foot .btn-primary');
      ui.ok(await saved() === before, '비어 있는 채로 저장됐습니다');
      await ui.goto('#connect');
    }],
    ['리스크관리실은 수집만, 담당자와 감사는 보기만 한다', async (ui) => {
      await ui.as('서민영');
      await ui.goto('#connect');
      ui.ok(await ui.count('main :text("새 연결")') === 0, '리스크관리실에 새 연결이 보입니다');
      const [c] = await items(ui, 'KR20');
      await ui.goto(`#connect-${c.id}`);
      ui.ok(await ui.count('main button:has-text("지금 수집")') === 1 && await ui.count('main button[aria-label="연결 다루기"]') === 0, '리스크관리실의 버튼이 다릅니다');
      await ui.goto(`#connect-${c.id}?view=map&table=vendors`);
      await dialog(ui).locator('.cn-col').first().waitFor();
      ui.ok(await dialog(ui).locator('select').count() === 0, '고칠 수 없는 사람에게 고르는 칸이 보입니다');
      await ui.page.keyboard.press('Escape');
      for (const who of ['황보람', '백승아']) {
        await ui.as(who);
        await ui.goto(`#connect-${c.id}`);
        const t = await ui.text('main');
        ui.ok(await ui.count('main .btn-primary') === 0 && !t.includes('주소'), `${who}에게 보이면 안 될 것이 있습니다`);
      }
      await ui.shot('connect-viewer');
      await ui.goto('#connect');
      const t = await ui.text('main');
      ui.ok(!t.includes('더존 iU'), '맡지 않은 법인의 연결이 보입니다');
    }],
    ['여러 표에 여러 회사가 섞여 있으면 어느 회사인지 한 번만 묻는다', async (ui) => {
      // 거래처가 들어오면 다른 단계의 점검 결과가 달라지므로 맨 뒤에 둔다
      await ui.as('임하준');
      const id = await upload(ui, group(ui.view));
      await ui.goto(`#connect-${id}?view=map&first=1`);
      const box = ui.$('main .cn-who');
      await box.waitFor();
      ui.ok((await ui.text('main')).includes('표 2개에 여러 회사의 자료가 함께 적혀 있습니다') && await box.count() === 1, '한 번에 묻지 않습니다');
      const go = box.locator('button:has-text("고른 값만 읽기")');
      ui.ok(await go.isDisabled(), '고르기 전에 정할 수 있습니다');
      await ui.click('main button:has-text("저장하고 첫 수집")');
      ui.ok((await box.innerText()).includes('정하지 않으면 수집이 멈춥니다') && !(await ui.text('main')).includes('행을 받았습니다'), '정하지 않았는데 수집합니다');
      await ui.shot('connect-whose');
      await box.locator('.check:has-text("1000")').click();
      await go.click();
      await box.waitFor({ state: 'detached' });
      const run = await first(ui, id);
      const got = Object.fromEntries(run.tables.map((x) => [x.target, x.written]));
      ui.ok(got.vendors === 4 && got.purchase_orders === 3 && !run.error, `고른 회사의 행만 받지 않았습니다: ${JSON.stringify(run.tables)} ${run.error ?? ''}`);
      await ui.shot('connect-whose-done');
      await clean(ui);
      await ui.goto('#connect');
    }],
  ],
};

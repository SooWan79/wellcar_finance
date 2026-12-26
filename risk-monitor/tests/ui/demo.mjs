// 가상 자료로 돌 때만 보이는 도구의 점검. 처음 상태로 되돌리므로 앞의 점검이 바꾼 자료도 함께 지워진다.
const Q = '.ak-box textarea';
const open = async (ui, name) => {
  if (ui.phone) await ui.click('.bottom button:has-text("전체")');
  await ui.click(`.demo-box:visible button:has-text("${name}")`);
};
const puts = (ui) => ui.count('dialog[open] .live button:has-text("넣기")');

export default {
  name: '데모 도구', user: 'admin',
  steps: [
    ['역할을 바꾸면 앞 사람이 적던 글을 넘겨주지 않는다', async (ui) => {
      await ui.goto('#ask'); await ui.fill(Q, '앞 사람이 적던 질문');
      await ui.as('서민영');
      ui.ok(await ui.hash === '#ask' && await ui.$(Q).inputValue() === '', `앞 사람의 글이 남았습니다: ${await ui.$(Q).inputValue()}`);
      await ui.as('임하준');
      ui.ok(await ui.$(Q).inputValue() === '', '돌아왔더니 다른 사람이 보던 글이 있습니다');
    }],
    ['새 거래를 넣고 처음 상태로 되돌리면 모두 다시 넣을 수 있고, 적던 질문도 남지 않는다', async (ui) => {
      await open(ui, '새 거래 넣어 보기');
      const all = await ui.count('dialog[open] .live li');
      ui.ok(all > 0 && await puts(ui) === all, '아직 넣지 않은 거래에 넣기 단추가 없습니다');
      await ui.click('dialog[open] .live button:has-text("넣기")');
      await ui.page.waitForSelector('dialog[open] .live-hit', { timeout: 60_000 });
      ui.ok(await puts(ui) === all - 1 && await ui.count('dialog[open] .live .tag:has-text("넣음")') === 1, '넣은 거래를 넣었다고 적지 않습니다');
      await ui.shot('demo-live');
      await ui.page.keyboard.press('Escape'); await ui.settle();
      await ui.goto('#ask'); await ui.fill(Q, '적다가 만 질문');

      await open(ui, '처음 상태로');
      await ui.$('dialog[open] .btn-danger').click();
      await ui.page.waitForSelector('.toast:has-text("처음 상태로 되돌렸습니다")', { timeout: 100_000 }); await ui.settle();
      ui.ok((await ui.hash).startsWith('#board') && await ui.count('dialog[open]') === 0, '되돌린 뒤 상황판으로 가지 않습니다');
      await open(ui, '새 거래 넣어 보기');
      ui.ok(await puts(ui) === all && await ui.count('dialog[open] .live-hit') === 0, `앞서 넣은 거래가 남아 ${all}가지 가운데 ${await puts(ui)}가지만 넣을 수 있습니다`);
      await ui.page.keyboard.press('Escape'); await ui.settle();
      await ui.goto('#ask');
      ui.ok(await ui.$(Q).inputValue() === '', '되돌리기 앞에 적던 질문이 남았습니다');
    }],
  ],
};

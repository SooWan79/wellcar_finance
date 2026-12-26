// README의 '10분 시연 순서'를 여는 날마다 그대로 밟아 본다. 따온 이름과 문장은 README에서 읽어 그날 만든 자료와 화면에서 찾는다.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { BOOKS } from '../src/core/agent/books/index.ts';
import type { AlertDetail, AskEvent, CardPerson, CardSummary, Dashboard, DocEvent, DocSample, PoolView, Recommendation, Session } from '../src/core/api/contract.ts';
import { LIVE_EVENTS } from '../src/core/demo/scenarios.ts';
import { DETECTORS, INDICATORS } from '../src/core/detect/catalog.ts';
import { ROLE_LABEL } from '../src/core/types.ts';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';

const ROOT = join(import.meta.dirname, '..');
const tour = readFileSync(join(ROOT, 'README.md'), 'utf8').split('## 10분 시연 순서')[1].split('\n## ')[0];
const line = (n: number): string => tour.split('\n').find((l) => l.startsWith(`${n}. `))!;
const quotes = (text: string): string[] => [...text.matchAll(/'([^']+)'/g)].map((m) => m[1]);
const [lead, action, question] = [1, 2, 5].map((n) => quotes(line(n))[0]);
/** 데모 문서에 적힌 설명을 따온 것. 가게 이름과 날짜는 여는 날마다 달라 설명으로 가리킨다 */
const papers = quotes(line(3)).filter((q) => q.endsWith('다'));
/** 사람을 눌러 보는 카드 알림의 제목에 있는 말. 마지막 하나가 오진솔의 것이다 */
const used = quotes(line(4)).slice(2);
const FELL = '매출총이익률 급락';
/** 머리글만 있는 그림. 데모 문서는 미리 읽어 둔 값을 쓴다 */
const png = (seed: number): string => { const b = Buffer.alloc(80); b.set([0x89, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 3, 0, 0, 0, 4, 0]); b[70] = seed; return b.toString('base64'); };

test('따온 이름은 화면, 지표 목록, 분석 절차에 있는 그대로다', () => {
  const web = readdirSync(join(ROOT, 'src/web'), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(join(ROOT, 'src/web', f), 'utf8')).join('\n');
  const names = [...INDICATORS, ...DETECTORS].map((x) => x.name).concat(BOOKS.map((b) => b.title));
  // 자료에서 따온 말은 아래에서 날마다 본다
  const data = [lead, action, question, ...papers, ...used, FELL];
  for (let n = 1; n <= 8; n += 1) for (const q of quotes(line(n))) assert.ok(data.includes(q) || names.includes(q) || web.includes(q), `${n}번 '${q}'`);
  assert.match(line(8), /거래 여섯 가지/);
  assert.equal(LIVE_EVENTS.length, 6);
});

// 성탄절, 달마다의 초순, 분기 첫날. 자료를 새로 만들지 않게 demo-history와 같은 날을 쓴다
for (const today of ['2026-12-25', '2027-01-05', '2027-02-08', '2027-03-05', '2027-04-01']) describe(`${today}에 밟아 본 시연 순서`, () => {
  let a: DemoApp;
  before(async () => { a = await demoApp({ today }); });
  after(() => a.close());
  const get = async <T>(path: string): Promise<T> => (await a.call<T>('admin', 'GET', path)).json;

  test('1, 2. 상황판 첫 줄과 그 알림의 이야기', async () => {
    const user = (await get<Session>('/api/session')).user!;
    assert.ok(tour.includes(`'${user.name}(${ROLE_LABEL[user.role]})'`));
    const h = (await get<Dashboard>('/api/dashboard')).headline;
    assert.deepEqual([h.before + h.mark + h.after, h.action], [`${lead}.`, action]);
    const { alert, records } = await get<AlertDetail>(`/api/alerts/${h.alertId}`);
    assert.match(alert.summary, /에 .+의 계좌를 바꿨고, \d+일 뒤인 .+에 그 계좌로 3억 8,200만 원이 나갔습니다/);
    assert.ok(records.length > 0);
  });

  test('3. 설명으로 가리킨 데모 문서가 하나씩 있고, 읽으면 적은 대로 알려 준다', async () => {
    const samples = await get<DocSample[]>('/api/docs/samples');
    assert.equal(papers.length, 2);
    for (const [i, finds] of [/바꾸기 전의 계좌와 같습니다\. 바꾼 뒤 .+ 나갔습니다/, /합계는 .+인데 원장에는/].entries()) {
      const found = samples.filter((s) => s.hint.includes(papers[i]));
      assert.equal(found.length, 1, papers[i]);
      const { events } = await a.lines<DocEvent>('admin', 'POST', '/api/docs', { name: 'a.png', data: png(i + 1), sampleId: found[0].id });
      const last = events.at(-1)!;
      assert.ok(last.t === 'done');
      assert.match(last.doc.findings.map((f) => f.text).join(' '), finds);
    }
  });

  test('4. 알림이 많은 사람 다섯 안에 두 사람이 있고, 누르면 적은 알림이 날짜순으로 나온다', async () => {
    const d = await get<CardSummary>('/api/cards/summary');
    // 맨 위라고는 적지 않는다. 두 사람의 순위는 날마다 다르다
    assert.match(line(4), /'알림이 많은 사람' 다섯 안에/);
    assert.equal(used.length, 4);
    for (const [who, want] of [['리테일 함정담 부장', used.slice(0, -1)], ['전자 연구소 오진솔 사원', used.slice(-1)]] as const) {
      assert.ok(line(4).includes(who));
      const p = d.flaggedPeople.slice(0, 5).find((x) => who === `${x.short_name} ${x.emp_name} ${x.position}` || who === `${x.short_name} ${x.dept_name} ${x.emp_name} ${x.position}`);
      assert.ok(p, who);
      const { alerts } = await get<CardPerson>(`/api/cards/people/${p.entity_code}/${p.emp_id}?month=${d.month}`);
      for (const w of want) assert.ok(alerts.some((x) => x.title.includes(w)), `${who} ${w}`);
      // 창은 다섯 건까지 펼쳐 보여 준다
      const first = want.map((w) => alerts.findIndex((x) => x.title.includes(w)));
      if (who.includes('함정담')) assert.ok(first[0] < 5 && first[1] >= 5 && first[2] >= 5, `나머지를 펼쳐야 보인다고 적었다: ${first.join()}`);
      else assert.ok(first[0] < 5 && alerts.every((x) => x.source === 'AI' || !x.title.includes(want[0])), 'AI가 찾은 것이라고 적었다');
      assert.deepEqual(alerts.map((x) => x.event_date), alerts.map((x) => x.event_date).sort().reverse());
    }
    // 달 초에는 지난달을 먼저 보여 주고 그렇다고 적는다
    assert.equal(!!d.insteadOf, today.slice(8) < '10');
    assert.equal(d.month < today.slice(0, 7), !!d.insteadOf);
  });

  test('5. 질문하면 표와 차트가 나온다', async () => {
    const last = (await a.lines<AskEvent>('admin', 'POST', '/api/ask', { question, scope: 'ALL' })).events.at(-1)!;
    assert.ok(last.t === 'done' && last.turn.data);
    assert.equal(last.turn.data.result.rows.length, 10);
    assert.ok(last.turn.data.chart && last.turn.sql);
  });

  test('7. 전자 아메리카에 추천 하나를 담고 점검하면 적은 알림이 새로 나온다', async () => {
    const picked = (await get<Recommendation[]>('/api/pool/US13/recommend')).filter((r) => (r.mandatory || r.auto) && !r.inPool && !r.excluded);
    assert.equal(picked.length, 1);
    const v = (await a.call<PoolView>('admin', 'POST', '/api/pool/US13/add', { riskIds: picked.map((r) => r.risk.id), source: '추천' })).json;
    assert.equal(v.entity.short_name, '전자 아메리카');
    assert.deepEqual(v.change?.on.map((x) => x.name), quotes(line(7)).slice(-2, -1));
    await a.lines('admin', 'POST', '/api/runs', { codes: ['US13'] });
    const made = a.mart.all<{ title: string }>('SELECT title FROM risk_alerts WHERE detected_at >= :now', { now: a.ctx.now() }).map((x) => x.title);
    assert.equal(quotes(line(7)).at(-1), FELL);
    assert.ok(made.some((t) => t.startsWith(FELL)), made.join());
  });
});

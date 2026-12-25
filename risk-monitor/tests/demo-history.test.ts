// 가상 자료의 처리 이력. 알림마다 남은 말이 그 지표에 맞는 한 이야기로 이어지고, 같은 일의 알림은 함께 움직이는지 본다.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentReport, AgentReportItem } from '../src/core/api/contract.ts';
import type { AlertStatus } from '../src/core/types.ts';
import { DETECTORS, INDICATORS } from '../src/core/detect/catalog.ts';
import { dealSql } from '../src/core/detect/deal.ts';
import { ANY, TALK, talkOf } from '../src/core/demo/seed/words.ts';
import type { Talk } from '../src/core/demo/seed/words.ts';
import { NEXT, STATUS_TEXT } from '../src/core/services/flow.ts';
import { addDays, isWeekend } from '../src/core/time.ts';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';

const said = (t: Talk): string[] => [t.ask, ...t.bad.flat(), ...(t.ok ?? []).slice(0, 2), ...(t.no ? [t.no] : [])].filter((x): x is string => !!x);

test('지표와 탐지기마다 이력에 쓸 말이 있고, 화면 글 규칙을 따른다', () => {
  assert.deepEqual([...INDICATORS, ...DETECTORS].map((x) => x.id).filter((id) => !TALK[id]), []);
  for (const [id, t] of Object.entries(TALK)) for (const x of [t].flat()) for (const s of said(x)) {
    assert.doesNotMatch(s, /[→·—!]|undefined|님이/, `${id}: ${s}`);
    assert.match(s, /(니다|세요)\.$/, `${id}: ${s}`);
    assert.match(s, /^[^\s].{9,}$/, `${id}: ${s}`);
  }
  for (const [id, t] of Object.entries(TALK)) for (const x of [t].flat()) for (const reply of [...x.bad.map((b) => b[0]), ...(x.ok ? [x.ok[0]] : [])]) assert.match(reply, /^[가-힣 ]+ 회신: |^본인 회신: /, `${id}: ${reply}`);
});

/** 같은 열쇠끼리 모은다 */
function group<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
}

interface Row { alert_id: string; entity_code: string; indicator_id: string; title: string; summary: string; severity: number; status: AlertStatus; verdict: string | null; detected_at: string; closed_at: string | null; due_date: string | null; deal: string }
interface Step { alert_id: string; at: string; actor: string; kind: string; note: string; meta: string | null }

for (const today of ['2026-12-25', '2027-04-01']) describe(`${today}에 만든 데모`, () => {
  let a: DemoApp;
  let rows: Row[];
  let steps: Map<string, Step[]>;
  before(async () => {
    a = await demoApp({ today });
    rows = a.mart.all<Row>(`SELECT a.alert_id, a.entity_code, a.indicator_id, a.title, a.summary, a.severity, a.status, a.verdict, a.detected_at, a.closed_at, a.due_date, a.entity_code || '|' || ${dealSql('a')} AS deal FROM risk_alerts a WHERE a.source IN ('RULE', 'AI')`);
    steps = group(a.mart.all<Step>("SELECT alert_id, at, actor, kind, note, meta FROM alert_events WHERE kind IN ('소명', '상태변경') ORDER BY alert_id, at, event_id"), (s) => s.alert_id);
  });
  after(() => a.close());

  test('한 알림에 남은 말은 그 지표의 한 이야기에서 나온다', () => {
    const plain = new Set<string>(Object.values(STATUS_TEXT));
    let told = 0;
    for (const r of rows) {
      const t = talkOf(r.indicator_id, r);
      assert.notEqual(t, ANY, `${r.indicator_id}의 말이 없습니다`);
      const mine = (steps.get(r.alert_id) ?? []).map((s) => s.note).filter((n) => !plain.has(n) && said(t).includes(n));
      if (!mine.length) continue;
      told += 1;
      const stories = [...t.bad.map((b) => [t.ask, ...b]), [t.ask, ...(t.ok ?? [])], [t.no ?? '']];
      assert.ok(stories.some((s) => mine.every((n) => s.includes(n))), `${r.alert_id} ${r.title}: ${mine.join(' / ')}`);
    }
    assert.ok(told > 200, `${told}건`);
  });

  test('같은 거래의 알림은 상태와 결과가 같다', () => {
    const late = `${addDays(today, -1)} 18:30:00`;
    const deals = [...group(rows, (r) => r.deal).values()].filter((g) => g.length > 1);
    assert.ok(deals.length >= 10, `${deals.length}묶음`);
    // 어제 저녁까지 아무도 볼 수 없었던 알림은 아직 신규다
    const odd = deals.map((g) => g.filter((r) => !(r.status === '신규' && r.detected_at > addDays(late, -1)))).filter((g) => new Set(g.map((r) => `${r.status} ${r.verdict}`)).size > 1);
    assert.deepEqual(odd.map((g) => g.map((r) => `${r.alert_id} ${r.indicator_id} ${r.status} ${r.verdict}`)), []);
  });

  test('처리 순서는 화면에서 고를 수 있는 순서이고, 쉬는 날에는 아무도 일하지 않는다', () => {
    const off = new Set(a.mart.all<{ d: string }>("SELECT holiday_date AS d FROM holidays WHERE country = 'KR'").map((h) => h.d));
    for (const [id, list] of steps) for (const s of list) {
      if (s.kind === '상태변경' && s.meta) { const m = JSON.parse(s.meta) as { from: AlertStatus; to: AlertStatus }; assert.ok(NEXT[m.from].includes(m.to), `${id} ${m.from}에서 ${m.to}`); }
      const day = s.at.slice(0, 10);
      if (day < today && s.actor !== '시스템') assert.ok(!isWeekend(day) && !off.has(day), `${id} ${s.at} ${s.note}`);
    }
  });

  test('이야기의 주인공은 정해 둔 자리에 있고, 위험 단계를 보름 넘게 손대지 않은 일은 없다', () => {
    const at = (k: string): string[] => { const [e, i] = k.split('|'); return rows.filter((r) => r.entity_code === e && r.indicator_id === i && r.detected_at > addDays(today, -14)).map((r) => r.status); };
    for (const k of ['VN11|P2P-07', 'VN11|TRY-02', 'VN11|AI-PAY', 'VN11|USR-01']) assert.deepEqual([...new Set(at(k))], ['신규'], k);
    assert.deepEqual(rows.filter((r) => r.status === '신규' && r.severity === 4 && r.detected_at < addDays(today, -15)).map((r) => `${r.alert_id} ${r.title}`), []);
  });

  test('기한이 지난 알림은 열린 알림의 셋에 하나를 넘지 않고, 답을 한 달 넘게 기다리는 건은 없다', () => {
    const open = rows.filter((r) => r.status !== '종결');
    const late = open.filter((r) => r.due_date && r.due_date < today);
    assert.ok(late.length > 5 && late.length < open.length / 3, `${open.length}건 가운데 ${late.length}건`);
    const asked = open.filter((r) => r.status === '소명요청' && (steps.get(r.alert_id) ?? []).at(-1)!.at < addDays(today, -30));
    assert.deepEqual(asked.map((r) => `${r.alert_id} ${r.title}`), []);
  });

  test('주간 브리핑의 앞 두 건은 서로 다른 일이다', async () => {
    const list = (await a.call<AgentReportItem[]>('admin', 'GET', '/api/agent/reports')).json;
    const r = (await a.call<AgentReport>('admin', 'GET', `/api/agent/reports/${list.find((x) => x.title.includes('주간 브리핑'))!.id}`)).json;
    const deal = new Map(rows.map((x) => [x.alert_id, x.deal]));
    const first = new Set(r.findings[0].alertIds.map((id) => deal.get(id)));
    assert.ok(first.size);
    assert.ok(r.findings[1].alertIds.length && r.findings[1].alertIds.every((id) => !first.has(deal.get(id))), `${r.findings[0].title} / ${r.findings[1].title}`);
  });
});

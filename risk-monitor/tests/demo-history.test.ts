// 가상 자료의 처리 이력. 알림마다 남은 말이 그 지표에 맞는 한 이야기로 이어지고, 같은 일의 알림은 함께 움직이는지 본다.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentReport, AgentReportItem } from '../src/core/api/contract.ts';
import type { AlertStatus } from '../src/core/types.ts';
import { DETECTORS, INDICATORS } from '../src/core/detect/catalog.ts';
import { dealSql } from '../src/core/detect/deal.ts';
import { ANY, TALK, talkOf } from '../src/core/demo/seed/words.ts';
import type { Talk } from '../src/core/demo/seed/words.ts';
import { josa } from '../src/core/format.ts';
import { NEXT, STATUS_TEXT } from '../src/core/services/flow.ts';
import { addDays, isWeekend } from '../src/core/time.ts';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';

const said = (t: Talk): string[] => [t.ask, ...t.bad.flat(), ...(t.ok ?? []).slice(0, 2), ...(t.no ? [t.no] : []), ...(t.hold ? [t.hold.note] : [])].filter((x): x is string => !!x);

test('지표와 탐지기마다 이력에 쓸 말이 있고, 화면 글 규칙을 따른다', () => {
  assert.deepEqual([...INDICATORS, ...DETECTORS].map((x) => x.id).filter((id) => !TALK[id]), []);
  for (const [id, t] of Object.entries(TALK)) for (const x of [t].flat()) for (const s of said(x)) {
    assert.doesNotMatch(s, /[→·—!]|undefined|님이/, `${id}: ${s}`);
    assert.match(s, /(니다|세요)\.$/, `${id}: ${s}`);
    assert.match(s, /^[^\s].{9,}$/, `${id}: ${s}`);
  }
  for (const [id, t] of Object.entries(TALK)) for (const x of [t].flat()) for (const reply of [...x.bad.map((b) => b[0]), ...(x.ok ? [x.ok[0]] : [])]) assert.match(reply, /^[가-힣 ]+ 회신: |^본인 회신: /, `${id}: ${reply}`);
});

test('조치와 끝맺음은 소명을 받지 않고도 쓰이므로, 답에 적힌 것을 보고 한 말처럼 쓰지 않는다', () => {
  for (const [id, t] of Object.entries(TALK)) for (const x of [t].flat()) for (const [, ...notes] of x.bad) for (const s of notes) assert.doesNotMatch(s ?? '', /(용도로|명단에|답에) 적[은힌]|회신/, `${id}: ${s}`);
});

/** 같은 열쇠끼리 모은다 */
function group<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
}

interface Row { alert_id: string; entity_code: string; indicator_id: string; ref_id: string; title: string; summary: string; severity: number; status: AlertStatus; verdict: string | null; detected_at: string; closed_at: string | null; due_date: string | null; deal: string }
interface Step { alert_id: string; at: string; actor: string; kind: string; note: string; meta: string | null }

/** 원장에 어느 날짜가 적힌 뒤에야 할 수 있는 일. 찾는 것부터 그날을 넘겨야 하는 지표와, 찾은 뒤의 조치와 끝맺음만 넘기면 되는 지표가 있다 */
const LEDGER: Record<string, { needs: '찾기' | '조치'; sql: string }> = {
  'O2C-05': { needs: '찾기', sql: 'SELECT ship_date AS d FROM ar_invoices WHERE entity_code = :e AND ar_id = :ref' },
  'CTR-02': { needs: '찾기', sql: 'SELECT k.signed_date AS d FROM purchase_orders p JOIN contracts k USING (entity_code, contract_no) WHERE p.entity_code = :e AND p.po_no = :ref' },
  'SUB-02': { needs: '찾기', sql: "SELECT closed_date AS d FROM monthly_financials WHERE entity_code = :e AND 'SUB-02:' || month = :ref" },
  'CMP-01': { needs: '조치', sql: 'SELECT substr(max(paid_at), 1, 10) AS d FROM payments WHERE entity_code = :e AND invoice_id = :ref' },
  'P2P-12': { needs: '조치', sql: 'SELECT min(g.gr_date) AS d FROM payments p JOIN ap_invoices i USING (entity_code, invoice_id) JOIN goods_receipts g ON g.entity_code = i.entity_code AND g.po_no = i.po_no WHERE p.entity_code = :e AND p.payment_id = :ref' },
};

for (const today of ['2026-12-25', '2027-01-05', '2027-02-08', '2027-03-05', '2027-04-01']) describe(`${today}에 만든 데모`, () => {
  let a: DemoApp;
  let rows: Row[];
  let steps: Map<string, Step[]>;
  before(async () => {
    a = await demoApp({ today });
    rows = a.mart.all<Row>(`SELECT a.alert_id, a.entity_code, a.indicator_id, a.ref_id, a.title, a.summary, a.severity, a.status, a.verdict, a.detected_at, a.closed_at, a.due_date, a.entity_code || '|' || ${dealSql('a')} AS deal FROM risk_alerts a WHERE a.source IN ('RULE', 'AI')`);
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
      const stories = [...t.bad.map((b) => [t.ask, ...b]), [t.ask, ...(t.ok ?? [])], [t.no ?? '']].map((x) => [...x, t.hold?.note]);
      assert.ok(stories.some((s) => mine.every((n) => s.includes(n))), `${r.alert_id} ${r.title}: ${mine.join(' / ')}`);
    }
    assert.ok(told > 200, `${told}건`);
  });

  test('알림의 글에서 괄호와 따옴표 뒤의 조사가 앞말과 맞는다', () => {
    const PAIR: Record<string, [string, string]> = { 이: ['이', '가'], 가: ['이', '가'], 을: ['을', '를'], 를: ['을', '를'], 은: ['은', '는'], 는: ['은', '는'], 과: ['과', '와'], 와: ['과', '와'], 이라고: ['이라고', '라고'], 라고: ['이라고', '라고'] };
    const wrong: string[] = [];
    let seen = 0;
    for (const r of rows) for (const text of [r.title, r.summary]) for (const re of [/([^\s()"]+)\([^()]*\)([가-힣]+)(?=\s)/g, /"([^"]+)"([가-힣]+)(?=\s)/g]) for (const [all, word, particle] of text.matchAll(re)) {
      if (!PAIR[particle]) continue;
      seen += 1;
      if (josa(word, ...PAIR[particle]) !== word + particle) wrong.push(`${r.alert_id} ${all}`);
    }
    assert.ok(seen >= 10, `${seen}곳`);
    assert.deepEqual(wrong, []);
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

  test('질문, 보고서, 대시보드, 증빙, 설정과 로그인도 근무일에 한 일로 적히고, 먼저 한 일이 뒤로 가지 않는다', () => {
    const off = new Set(a.mart.all<{ d: string }>("SELECT holiday_date AS d FROM holidays WHERE country = 'KR'").map((h) => h.d));
    const BY_HAND = ['audit_log.at', 'docs.uploaded_at', 'docs.updated_at', 'agent_reports.created_at', 'ask_threads.created_at', 'ask_messages.at', 'boards.created_at', 'boards.updated_at', 'indicator_config.updated_at', 'custom_indicators.created_at',
      'pool_items.added_at', 'pool_items.updated_at', 'connectors.created_at', 'connectors.last_test_at', 'connector_mappings.updated_at', 'users.created_at', 'users.last_login_at'];
    // 쉬는 날에 찾은 급한 알림을 오늘 아침에 들어와 본 기록만은 쉬는 날에도 남는다(leadWithStory)
    const urgent = [...steps.values()].flat().some((s) => s.at >= today && s.actor !== '시스템');
    for (const x of BY_HAND) {
      const [table, col] = x.split('.');
      const days = a.sys.all<{ d: string }>(`SELECT DISTINCT substr(${col}, 1, 10) AS d FROM ${table} WHERE ${col} IS NOT NULL`).map((r) => r.d);
      assert.ok(days.length, x);
      assert.deepEqual(days.filter((d) => (isWeekend(d) || off.has(d)) && !(urgent && d === today && /^(audit_log|users)/.test(x))), [], x);
    }
    // 이 표들에는 오래된 것부터 담는다
    for (const x of ['docs.uploaded_at', 'agent_reports.created_at', 'ask_threads.created_at']) {
      const [table, col] = x.split('.');
      const at = a.sys.all<{ at: string }>(`SELECT ${col} AS at FROM ${table} ORDER BY rowid`).map((r) => r.at);
      assert.deepEqual(at, [...at].sort(), x);
    }
    assert.deepEqual(a.sys.all('SELECT entity_code, risk_id FROM pool_items WHERE updated_at < added_at'), []);
  });

  test('아직 일어나지 않은 일을 말하지 않는다: 싣기 전에 찾거나, 지급하기 전에 지연이자를 계산한 이력이 없다', () => {
    const wrong: string[] = [];
    for (const [id, { needs, sql }] of Object.entries(LEDGER)) {
      const mine = rows.filter((r) => r.indicator_id === id);
      assert.ok(mine.length, id);
      for (const r of mine) {
        const day = a.mart.get<{ d: string | null }>(sql, { e: r.entity_code, ref: r.ref_id })?.d ?? null;
        if (needs === '찾기' && day && r.detected_at.slice(0, 10) <= day) wrong.push(`${id} ${r.ref_id} ${day}에 적힌 일을 ${r.detected_at}에 찾음`);
        if (needs === '조치') for (const s of steps.get(r.alert_id) ?? []) {
          const to = s.meta ? JSON.parse(s.meta) as { to: AlertStatus; verdict?: string } : null;
          // 아직 내보내지 않은 대금은 지연이자를 더해 지급할 날을 잡는 것이 조치다
          const acted = to?.verdict === '정탐' || to?.verdict === '오탐' || (to?.to === '조치중' && (day || id !== 'CMP-01'));
          if (acted && (!day || s.at.slice(0, 10) <= day)) wrong.push(`${id} ${r.ref_id} ${day ?? '아직 없는 날'}보다 앞선 ${s.at} ${s.note}`);
        }
      }
    }
    assert.deepEqual(wrong, []);
  });

  test('기한은 찾은 날보다 앞서지 않고, 끝난 알림에 두 달 뒤의 기한이 남지 않는다', () => {
    assert.deepEqual(rows.filter((r) => r.due_date && r.due_date < r.detected_at.slice(0, 10)).map((r) => `${r.alert_id} 찾은 날 ${r.detected_at}, 기한 ${r.due_date}`), []);
    assert.deepEqual(rows.filter((r) => r.closed_at && r.due_date && r.due_date > addDays(r.closed_at, 60)).map((r) => `${r.alert_id} 끝낸 날 ${r.closed_at}, 기한 ${r.due_date}`), []);
  });

  test('이미 끝낸 거래가 오늘 아침 새 알림으로 나오지 않고, 처리한 날이 어느 요일에도 몰리지 않는다', () => {
    const again = [...group(rows, (r) => r.deal).values()].filter((g) => g.some((r) => r.status === '종결') && g.some((r) => r.status === '신규' && r.detected_at >= today));
    assert.deepEqual(again.map((g) => g.map((r) => `${r.alert_id} ${r.indicator_id} ${r.status} ${r.detected_at}`)), []);
    const days = [...steps.values()].flat().map((s) => new Date(`${s.at.slice(0, 10)}T00:00:00Z`).getUTCDay());
    const share = [1, 2, 3, 4, 5].map((w) => Math.round((100 * days.filter((d) => d === w).length) / days.length));
    assert.ok(share.every((x) => x >= 14 && x <= 26), `월요일부터 ${share}`);
  });

  test('종 모양에는 오늘 아침 소식이 남아 있다', () => {
    const news = a.sys.all<{ user_id: string; link: string | null }>('SELECT user_id, link FROM notifications');
    const lead = rows.find((r) => r.entity_code === 'VN11' && r.indicator_id === 'P2P-07' && r.status === '신규')!;
    assert.ok(news.some((n) => n.user_id === 'vn11' && n.link === `#alert-${lead.alert_id}`));
    const hot = new Set(rows.filter((r) => r.severity === 4 && r.status === '신규').map((r) => `#alert-${r.alert_id}`));
    for (const id of ['admin', 'risk']) assert.ok(news.some((n) => n.user_id === id && hot.has(n.link!)), id);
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

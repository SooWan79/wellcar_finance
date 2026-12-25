// 상황판. 숫자는 이 파일에서 따로 쓴 SQL과 계산으로 대조한다.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { TOPICS } from '../src/core/agent/widgets.ts';
import type { AlertItem, AlertList, Dashboard } from '../src/core/api/contract.ts';
import { guardSql } from '../src/core/ask/sqlguard.ts';
import { DETECTORS, INDICATOR, INDICATORS } from '../src/core/detect/catalog.ts';
import { TABLE } from '../src/core/dict/tables.ts';
import { BASE_RISKS } from '../src/core/library/index.ts';
import { alertItems } from '../src/core/services/alert-items.ts';
import { HEADLINE_IDS, sentenceOf, subOf } from '../src/core/services/headline.ts';
import { testApp } from './helpers/app.ts';
import { dealAmount } from './helpers/deals.ts';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';
import { stopwatch } from './helpers/clock.ts';

const TODAY = '2026-12-24';
const day = (n: number, from = TODAY): string => new Date(Date.parse(`${from}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const inList = (codes: string[]): string => codes.map((c) => `'${c}'`).join(',');

describe('데모 자료의 상황판', () => {
  let a: DemoApp;
  before(async () => { a = await demoApp(); });
  after(() => a.close());
  const get = async (user: string, scope = 'ALL'): Promise<Dashboard> => {
    const r = await a.call<Dashboard>(user, 'GET', `/api/dashboard?scope=${scope}`);
    assert.equal(r.status, 200);
    return r.json;
  };
  const codesOf = (d: Dashboard): string[] => d.heat.map((h) => h.entity.entity_code);

  for (const [user, scope, size] of [['admin', 'ALL', 13], ['admin', 'KR10', 5], ['admin', 'KR20', 2], ['kr40', 'ALL', 1], ['vn11', 'ALL', 1], ['kr10', 'ALL', 5], ['audit', 'ALL', 13], ['admin', 'IN14', 1]] as const) {
    test(`${user}가 ${scope}을 볼 때 건수와 금액이 원장과 같다`, async () => {
      const d = await get(user, scope);
      const codes = codesOf(d);
      assert.equal(codes.length, size);
      const w = `entity_code IN (${inList(codes)})`;
      for (const s of d.severity) {
        const r = a.mart.get<{ n: number; fresh: number }>(`SELECT count(CASE WHEN status <> '종결' THEN 1 END) AS n, count(CASE WHEN date(detected_at) > date('${TODAY}', '-7 days') THEN 1 END) AS fresh FROM risk_alerts WHERE ${w} AND severity = ${s.severity}`);
        assert.deepEqual([s.open, s.fresh], [r?.n, r?.fresh]);
        assert.ok(Math.abs(s.amount - dealAmount(a.mart, `${w} AND status <> '종결' AND severity = ${s.severity}`)) < 1);
      }
      assert.deepEqual(d.flow.map((f) => f.status), ['신규', '확인중', '소명요청', '소명완료', '조치중', '종결']);
      for (const f of d.flow) assert.equal(f.count, a.mart.get<{ n: number }>(`SELECT count(*) AS n FROM risk_alerts WHERE ${w} AND status = :s`, { s: f.status })?.n);
      const open = d.severity.reduce((n, s) => n + s.open, 0);
      assert.equal(d.heat.reduce((n, h) => n + (h.total?.open ?? 0), 0), open);
      for (const h of d.heat) assert.equal(h.total?.open, Object.values(h.cells).reduce((n, c) => n + (c?.open ?? 0), 0));

      assert.equal(d.trend.length, 13);
      assert.deepEqual([d.trend[0].week, d.trend[12].week], ['2026-09-28', '2026-12-21']);
      const all = a.mart.all<{ s: 1 | 2 | 3 | 4; det: string; closed: string | null; status: string; verdict: string | null; detected_at: string; closed_at: string | null }>(`SELECT severity AS s, date(detected_at) AS det, date(closed_at) AS closed, status, verdict, detected_at, closed_at FROM risk_alerts WHERE ${w}`);
      for (const t of d.trend) {
        const within = (x: string | null): boolean => !!x && x >= t.week && x <= day(6, t.week);
        for (const s of [1, 2, 3, 4] as const) assert.equal(t.counts[s], all.filter((x) => x.s === s && within(x.det)).length);
        assert.equal(t.closed, all.filter((x) => x.status === '종결' && within(x.closed)).length);
      }
      const took = all.filter((x) => x.status === '종결' && x.verdict !== '조건해소' && x.closed && x.closed >= day(-90)).map((x) => (Date.parse(`${x.closed_at?.replace(' ', 'T')}Z`) - Date.parse(`${x.detected_at.replace(' ', 'T')}Z`)) / 86_400_000);
      if (!took.length) assert.equal(d.avgCloseDays, null);
      else assert.ok(Math.abs((d.avgCloseDays ?? -1) - took.reduce((x, y) => x + y, 0) / took.length) <= 0.051);
    });
  }

  test('위험 등급 알림에 걸린 금액은 상황판, 알림 목록, 질문의 답, 준비된 위젯이 모두 같다', async () => {
    const widget = TOPICS.flatMap((t) => t.widgets).find((w) => w.title === '위험 등급 알림에 걸린 금액');
    assert.ok(widget);
    for (const [user, scope] of [['admin', 'ALL'], ['admin', 'VN11'], ['kr10', 'ALL'], ['vn11', 'ALL']] as const) {
      const d = await get(user, scope);
      const codes = codesOf(d);
      const truth = dealAmount(a.mart, `entity_code IN (${inList(codes)}) AND status <> '종결' AND severity = 4`);
      assert.ok(truth > 0);
      const list = (await a.call<AlertList>(user, 'GET', `/api/alerts?scope=${scope}&status=open&severity=4`)).json;
      const { sql } = guardSql(widget.sql, { codes, pii: false });
      const { turn } = (await a.lines(user, 'POST', '/api/ask', { question: '열려 있는 위험 등급 알림에 걸린 금액은 얼마야?', scope })).events.at(-1);
      const said = Number(turn.data?.result.rows[0]?.[0]);
      assert.deepEqual([d.severity.find((s) => s.severity === 4)?.amount, list.amount, a.mart.get<{ 금액: number }>(sql)?.금액, said].map((v) => Math.round(Number(v))), Array(4).fill(Math.round(truth)));
    }
    // 바뀐 계좌로 나간 송금은 지급에서 둘, 은행 출금에서 하나가 잡혔다. 한 번만 더해야 한다
    const same = a.mart.get<{ n: number }>("SELECT count(*) AS n FROM risk_alerts x JOIN bank_transactions b ON b.entity_code = x.entity_code AND b.txn_id = x.ref_id JOIN risk_alerts y ON y.entity_code = x.entity_code AND y.ref_type = 'payments' AND y.ref_id = b.payment_id WHERE x.ref_type = 'bank_transactions' AND x.status <> '종결' AND y.status <> '종결'");
    assert.ok((same?.n ?? 0) > 0);
  });

  test('위험도는 탐지 엔진이 적어 둔 오늘과 이레 전 점수와 같다', async () => {
    const d = await get('admin');
    const stored = (date: string): Map<string, { score: number; level: number; open: number }> => new Map(a.mart.all<{ k: string; score: number; level: number; open: number }>("SELECT entity_code || '|' || process AS k, score, level, open_count AS open FROM risk_scores WHERE score_date = :date", { date }).map((r) => [r.k, r]));
    const [now, before7] = [stored(TODAY), stored(day(-7))];
    assert.ok(now.size > 40 && before7.size > 40);
    let n = 0;
    for (const h of d.heat) for (const [p, c] of [...Object.entries(h.cells), ['ALL', h.total] as const]) {
      const k = `${h.entity.entity_code}|${p}`;
      assert.deepEqual([k, c?.score, c?.level, c?.open, c?.prev], [k, now.get(k)?.score ?? 0, now.get(k)?.level ?? 0, now.get(k)?.open ?? 0, before7.get(k)?.score ?? 0]);
      if (now.delete(k)) n += 1;
    }
    assert.ok(n > 40);
    assert.equal(now.size, 0, '상황판에 나오지 않은 점수가 있다');
  });

  test('첫 줄은 베트남 송금이고 할 일에는 같은 돈이 다시 나오지 않는다', async () => {
    const d = await get('admin');
    assert.equal(`${d.headline.before}|${d.headline.mark}|${d.headline.after}`, '전자 베트남에서 바뀐 계좌로 |3억 8,200만 원|이 나갔습니다.');
    assert.equal(a.mart.get<{ i: string }>('SELECT indicator_id AS i FROM risk_alerts WHERE alert_id = :id', { id: d.headline.alertId })?.i, 'P2P-07');
    assert.equal(d.todo.length, 8);
    assert.ok(!d.todo.some((t) => t.alert_id === d.headline.alertId || (t.entity_code === 'VN11' && t.amount_krw === 382_000_000)));
    assert.equal(new Set(d.todo.map((t) => `${t.entity_code}${t.ref_type}${t.ref_id}`)).size, 8);
    assert.ok(d.todo.every((t, i) => t.status !== '종결' && (!i || d.todo[i - 1].priority >= t.priority)));
  });

  test('기준을 넘은 비율 지표는 단계가 높은 것부터 열세 달 값과 함께 나온다', async () => {
    const d = await get('admin');
    assert.ok(d.breaches.length > 0 && d.breaches.length <= 8);
    d.breaches.forEach((b, i) => {
      assert.ok(b.level >= 1 && (!i || d.breaches[i - 1].level >= b.level));
      assert.equal(b.spark.length, 13);
      const rows = a.mart.all<{ month: string; value: number }>("SELECT month, value FROM kri_values WHERE entity_code = :e AND indicator_id = :i AND value IS NOT NULL AND month < '2026-12' ORDER BY month DESC", { e: b.entity_code, i: b.indicator_id });
      assert.equal(b.value, rows[0].value);
      const up = INDICATORS.find((m) => m.id === b.indicator_id)?.direction === 'high';
      assert.ok(up ? b.value >= b.limit : b.value <= b.limit, `${b.indicator_id} ${b.value} ${b.limit}`);
      for (const s of b.spark) assert.equal(s.value, rows.find((r) => r.month === s.month)?.value ?? null);
    });
    // 여덟 건만 와도 벗어난 지표가 모두 몇 개인지는 따로 알려 준다
    const over = a.mart.all<{ id: string }>(`SELECT DISTINCT indicator_id AS id FROM kri_values k WHERE level > 0 AND month BETWEEN '2026-09' AND '2026-11'
      AND month = (SELECT max(month) FROM kri_values x WHERE x.entity_code = k.entity_code AND x.indicator_id = k.indicator_id AND x.value IS NOT NULL AND x.month < '2026-12')`).filter((r) => INDICATORS.find((m) => m.id === r.id)?.kind === 'metric');
    assert.equal(d.breachCount, over.length);
    assert.ok(d.breachCount >= new Set(d.breaches.map((b) => b.indicator_id)).size);
  });

  test('연결은 오류와 오래된 것이 앞에 온다', async () => {
    const all = (await get('admin')).sources;
    assert.equal(all.length, a.sys.get<{ n: number }>('SELECT count(*) AS n FROM connectors')?.n);
    assert.deepEqual([all[0].status, all[0].entity_code], ['오류', 'CN12']);
    a.sys.run("UPDATE connectors SET last_sync_at = '2026-12-20 05:00:00' WHERE id = (SELECT id FROM connectors WHERE entity_code = 'KR60' AND schedule IS NOT NULL AND status = '정상' LIMIT 1)");
    const late = (await get('admin')).sources[1];
    assert.deepEqual([late.entity_code, late.status], ['KR60', '주의']);
    assert.match(late.message ?? '', /하루 넘게/);
  });

  test('권한 밖 법인은 아무 데도 나오지 않는다', async () => {
    const d = await get('vn11');
    assert.deepEqual(codesOf(d), ['VN11']);
    for (const list of [d.todo, d.breaches, d.sources]) assert.ok(list.every((x) => x.entity_code === 'VN11'));
    assert.equal((await a.call('vn11', 'GET', '/api/dashboard?scope=KR20')).status, 403);
    assert.equal((await a.call(null, 'GET', '/api/dashboard')).status, 401);
  });

  test('준비 중인 법인은 점검하지 않는다고 알려 준다', async () => {
    const d = await get('admin', 'IN14');
    assert.equal(d.headline.alertId, null);
    assert.match(d.headline.before, /점검하지 않는/);
    assert.deepEqual([d.todo, d.breaches, d.heat[0].cells, d.avgCloseDays], [[], [], {}, null]);
  });

  test('모든 알림의 첫 줄 문장이 빈 값 없이 이어진다', () => {
    const codes = a.mart.all<{ c: string }>('SELECT entity_code AS c FROM entities').map((r) => r.c);
    const items = alertItems(a.ctx, { codes, limit: 5000 });
    assert.ok(items.length > 250);
    const bad = /undefined|null|NaN|Infinity|\[object|(^|\s)0원|\s{2}|[(（]\s*[)）]|→|—|·|!/;
    let fallback = 0;
    for (const x of items) {
      const ev = JSON.parse(a.mart.get<{ e: string }>('SELECT evidence AS e FROM risk_alerts WHERE alert_id = :id', { id: x.alert_id })?.e ?? '{}');
      const parts = sentenceOf(x, ev);
      const line = parts.join('');
      assert.doesNotMatch(line, bad, `${x.indicator_id} ${line}`);
      assert.match(line, /니다\.$/, line);
      assert.ok(parts[1].length > 0 && parts[1].length <= 20, `${x.indicator_id} ${parts[1]}`);
      assert.ok(line.length <= 90, line);
      const sub = subOf(x, ev);
      assert.doesNotMatch(sub, /undefined|null|NaN|\[object/, sub);
      assert.match(sub, /다\.$/, `${x.indicator_id} ${sub}`);
      if (line.includes('건을 확인해야 합니다') && !x.indicator_id.startsWith('USR-')) fallback += 1;
      // 근거가 비어 있어도 문장이 된다
      const bare = sentenceOf({ ...x, amount_krw: null }, { facts: [] } as never).join('');
      assert.doesNotMatch(bare, bad, bare);
      assert.match(bare, /니다\.$/, bare);
    }
    assert.equal(fallback, 0);
  });

  test('답하는 데 120ms를 넘지 않는다', async () => {
    await get('admin');
    const ms: number[] = [];
    for (let i = 0; i < 5; i++) { const t = stopwatch(); await get('admin'); ms.push(t()); }
    assert.ok(ms.sort((x, y) => x - y)[2] < 120, ms.join(', '));
  });

  test('알림을 모두 닫으면 마지막 점검 시각을 알려 준다', async () => {
    a.mart.run("UPDATE risk_alerts SET status = '종결', verdict = '정탐', closed_at = '2026-12-24 09:00:00' WHERE status <> '종결'");
    const d = await get('admin');
    assert.equal(d.headline.alertId, null);
    assert.equal(d.headline.before + d.headline.mark + d.headline.after, '확인할 알림이 없습니다.');
    const customs = a.sys.get<{ n: number }>('SELECT count(*) AS n FROM custom_indicators')?.n ?? 0;
    assert.equal(d.headline.sub, `오늘 06:10에 지표 ${INDICATORS.length + customs}개와 AI 탐지기 9개로 점검했습니다.`);
    assert.deepEqual(d.todo, []);
    assert.ok(d.heat.every((h) => h.total?.score === 0));
  });
});

test('지표와 탐지기마다 문장 틀이 있다', () => {
  for (const id of [...INDICATORS.map((m) => m.id), ...DETECTORS.map((m) => m.id), 'DOC', 'MANUAL']) assert.ok(HEADLINE_IDS.includes(id), id);
});

test('증빙 대사, 직접 등록, 질문에서 만든 지표도 문장이 된다', () => {
  const base = { short_name: '전자', amount_krw: 12_340_000, title: '거래처 A 송금 1,234만 원', summary: '설명입니다.', event_date: TODAY, ref_type: 'payments', party: 'A' } as AlertItem;
  const say = (x: Partial<AlertItem>): string => sentenceOf({ ...base, ...x }, { facts: [] } as never).join('');
  assert.equal(say({ source: 'DOC', indicator_id: 'DOC-1' }), '전자에서 증빙과 원장이 맞지 않는 1,234만 원 거래를 찾았습니다.');
  assert.equal(say({ source: 'MANUAL', indicator_id: 'MANUAL' }), '전자에서 담당자가 확인을 요청한 1,234만 원 건이 있습니다.');
  assert.equal(say({ source: 'RULE', indicator_id: 'USR-01' }), "전자에서 '거래처 A 송금 1,234만 원' 건을 확인해야 합니다.");
  assert.ok(say({ source: 'RULE', indicator_id: 'USR-01', title: '가'.repeat(500), amount_krw: null }).length < 100);
});

test('자료도 점검 기록도 없는 시스템', async () => {
  const a = testApp();
  const r = await a.call<Dashboard>('admin', 'GET', '/api/dashboard');
  assert.equal(r.status, 200);
  assert.equal(r.json.headline.alertId, null);
  assert.equal(r.json.headline.before, '켜 둔 지표가 없습니다.');
  assert.equal(r.json.heat.length, 4);
  assert.deepEqual([r.json.todo, r.json.sources, r.json.breaches], [[], [], []]);
  assert.ok(r.json.trend.every((t) => t.closed === 0));
  // Pool에 리스크를 담았지만 자료가 없는 때. 점검하지 않는 업무를 '정상'으로 보이지 않는다
  const kr10 = (d: Dashboard) => d.heat.find((h) => h.entity.entity_code === 'KR10')!;
  a.sys.run("INSERT INTO pool_items (entity_code, risk_id, status) VALUES ('KR10', 'R-P2P-01', '적용')");
  const waiting = (await a.call<Dashboard>('admin', 'GET', '/api/dashboard')).json;
  assert.equal(waiting.headline.before, '점검할 자료가 아직 없습니다.');
  assert.deepEqual([kr10(waiting).cells, kr10(waiting).empty], [{}, ['P2P']]);
  // 자료까지 들어왔지만 아직 한 번도 돌리지 않은 때. 꼭 채워져 있어야 하는 열까지 온 자료다
  const metas = BASE_RISKS.find((x) => x.id === 'R-P2P-01')!.indicators.map((id) => INDICATOR[id]);
  const needs = metas.flatMap((m) => m.needs ?? []).flatMap((n) => n.split('|'));
  for (const t of new Set(metas.flatMap((m) => m.tables))) {
    const cols = [...new Set([...TABLE[t].key, ...needs.filter((n) => n.startsWith(`${t}.`)).map((n) => n.slice(t.length + 1))])].filter((c) => c !== 'entity_code');
    a.mart.run(`INSERT INTO ${t} (entity_code, ${cols.join(', ')}) VALUES ('KR10', ${cols.map(() => "'X1'").join(', ')})`);
  }
  const fed = (await a.call<Dashboard>('admin', 'GET', '/api/dashboard')).json;
  assert.deepEqual([Object.keys(kr10(fed).cells), kr10(fed).empty], [['P2P'], []]);
  assert.equal((await a.call<Dashboard>('admin', 'GET', '/api/dashboard')).json.headline.before, '아직 점검한 기록이 없습니다.');
});

test('같은 거래의 다른 알림을 누가 맡고 있으면 첫 줄은 다음 거래를 말한다', async () => {
  const a = testApp();
  const put = (alert_id: string, ref_type: string, ref_id: string, severity: number) => a.add('risk_alerts', { alert_id, source: 'RULE', indicator_id: 'P2P-06', indicator_name: '작성자와 승인자가 같은 지급', process: 'P2P', severity, score: 100, title: alert_id, summary: '확인이 필요합니다.', event_date: '2026-12-20', detected_at: `2026-12-21 09:00:0${alert_id.slice(2)}`, amount_krw: 1000, ref_type, ref_id, evidence: '{"facts":[]}', status: '신규', dedupe_key: alert_id });
  // 한 지급을 지표 둘이 잡았고, 그 지급이 나간 은행 출금에서도 하나가 나왔다. 다른 지급에는 가벼운 것이 하나 있다
  a.add('bank_transactions', { txn_id: 'B-1', payment_id: 'PAY-1', amount_krw: -1000 });
  put('A-1', 'payments', 'PAY-1', 4);
  put('A-2', 'payments', 'PAY-1', 4);
  put('A-3', 'bank_transactions', 'B-1', 4);
  put('A-9', 'payments', 'PAY-9', 2);
  const first = async (alert_id: string, status: string): Promise<string | null> => {
    a.mart.run('UPDATE risk_alerts SET status = :status WHERE alert_id = :alert_id', { alert_id, status });
    return (await a.call<Dashboard>('risk', 'GET', '/api/dashboard')).json.headline.alertId;
  };
  assert.equal(await first('A-1', '신규'), 'A-1');
  for (const s of ['확인중', '소명요청', '조치중']) assert.equal(await first('A-1', s), 'A-9', s);
  // 소명이 도착한 건은 사람의 판단을 기다린다. 손대지 않은 다른 이름이 아니라 그 알림이 다시 앞에 온다
  assert.equal(await first('A-1', '소명완료'), 'A-1');
  assert.equal(await first('A-3', '소명완료'), 'A-1');
  // 손을 기다리는 거래가 없으면 처리하고 있는 그 알림을 보인다
  a.mart.run("UPDATE risk_alerts SET status = '신규' WHERE alert_id = 'A-3'");
  a.mart.run("UPDATE risk_alerts SET status = '종결' WHERE alert_id = 'A-9'");
  assert.equal(await first('A-1', '확인중'), 'A-1');
});

test('법인이 하나도 없으면 점검하지 않는 법인이라 하지 않고 등록부터 권한다', async () => {
  const a = testApp();
  a.mart.run('DELETE FROM entities');
  const h = (await a.call<Dashboard>('admin', 'GET', '/api/dashboard')).json.headline;
  assert.equal(h.before, '회사를 먼저 등록해 주세요.');
  assert.match(h.sub, /운영을 시작할 수 있습니다/);
});

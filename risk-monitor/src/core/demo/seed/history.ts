// 석 달 동안 사람들이 알림을 처리해 온 이력. 이미 지난 알림은 대부분 끝나 있고, 최근 것은 진행 중이어야 실제 화면처럼 보인다.
// 같은 거래를 여러 지표가 찾은 알림과 한 가지 일이 이어진 알림은 묶어서 함께 움직인다. 한쪽은 문제없다고 닫고 다른 쪽은 돈을 돌려받은 이력이 남지 않게 하기 위해서다.
import type { AlertStatus, Evidence, Severity, Verdict } from '../../types.ts';
import type { AlertItem } from '../../api/contract.ts';
import type { Db } from '../../db/types.ts';
import { INDICATOR } from '../../detect/catalog.ts';
import { DUE_DAYS } from '../../detect/engine.ts';
import { ANSWER_DAYS, STATUS_TEXT } from '../../services/flow.ts';
import { pickHeadline } from '../../services/headline.ts';
import { dealSql } from '../../detect/deal.ts';
import { won } from '../../format.ts';
import { addDays, diffDays, isWeekend } from '../../time.ts';
import { Rng } from '../gen/rng.ts';
import type { SeedEnv } from './env.ts';
import { DEMO_USERS } from './users.ts';
import { talkOf } from './words.ts';
import type { Talk } from './words.ts';

interface A { alert_id: string; entity_code: string; source: string; indicator_id: string; severity: Severity; ref_type: string; ref_id: string; party: string | null; detected_at: string; assignee_id: string | null; evidence: string; title: string; summary: string; deal: string }
interface Step { gap: [number, number]; /** 오늘에서 며칠 앞에 한 일인지. 적으면 gap 대신 쓴다 */ ago?: number; to: AlertStatus; note?: string; /** 담당 부서가 보낸 답 */ reply?: string; verdict?: Verdict; /** 다음 달 값까지 보고 정하기로 한 건 */ wait?: boolean }
/** 실제로 남길 이력 한 줄 */
interface Done { at: string; to: AlertStatus; note: string; reply?: string; verdict?: Verdict; due?: string }

/** 이야기의 주인공이 와 있는 자리 */
const STORY: Record<string, AlertStatus> = {
  'VN11|P2P-07': '신규', 'VN11|TRY-02': '신규', 'VN11|USR-01': '신규', 'KR30|P2P-03': '확인중', 'KR40|CRD-06': '소명요청', 'HQ01|ITG-04': '조치중', 'HQ01|ITG-01': '조치중', 'KR10|HRM-01': '조치중', 'KR10|AI-CRD': '조치중',
  'ID61|P2P-09': '신규', 'KR20|EHS-01': '조치중', 'HQ01|R2R-02': '확인중', 'US13|O2C-01': '소명요청', 'DE21|CMP-02': '신규',
};
/** 두 달 전에 찾아 여러 번 주고받은 이야기 */
const LONG: Record<string, (t: Talk) => Step[]> = {
  'KR30|P2P-08': (t) => [...upTo(t, '소명완료'), { gap: [1, 2], to: '확인중', note: '서류만으로는 관계를 알 수 없어 인사팀과 함께 살펴보고 있습니다.' },
    { gap: [0, 0], ago: 3, to: '소명요청', note: '확인하는 동안 같은 거래처에 한도 바로 아래의 발주가 이어졌습니다. 이해관계 신고를 했는지와 발주를 이어 간 까닭을 알려 주세요.' }],
  'KR60|HRM-02': (t) => [...upTo(t, '소명완료'), { gap: [1, 2], to: '확인중', note: '세 사람에게 따로 연락해 확인하고 있습니다.' },
    { gap: [0, 0], ago: 8, to: '소명요청', note: '급여가 아직 같은 계좌로 나가고 있습니다. 근로계약서와 본인에게 확인한 결과를 보내 주세요.' },
    { gap: [0, 0], ago: 2, to: '소명완료', reply: '인사팀 회신: 한 사람은 본인을 만나 확인했고, 두 사람은 아직 연락이 닿지 않습니다. 근로계약서를 보냈습니다.' }],
};

/** 정해 둔 상태까지 가는 가장 짧은 길 */
function upTo(t: Talk, to: AlertStatus): Step[] {
  const all: Step[] = [{ gap: [0, 1], to: '확인중' }, { gap: [0, 1], to: '소명요청', note: t.ask }, { gap: [1, 4], to: '소명완료', reply: t.bad[0][0] }, { gap: [0, 1], to: '조치중', note: t.bad[0][1] }];
  return to === '조치중' ? [all[0], all[3]] : all.slice(0, all.findIndex((s) => s.to === to) + 1);
}

/** 근거에 적힌 날짜. 아직 오지 않은 날은 '아직 마치지 않음'처럼 말로 적혀 있어 값이 없다 */
function factDay(a: Pick<A, 'evidence'>, label: string): string | undefined {
  const m = /(\d{4})(?:-|년 )(\d{1,2})(?:-|월 )(\d{1,2})/.exec(String((JSON.parse(a.evidence) as Evidence).facts.find((f) => f.label === label)?.value));
  return m ? [m[1], m[2].padStart(2, '0'), m[3].padStart(2, '0')].join('-') : undefined;
}

/**
 * 뒤의 날짜가 원장에 적혀야 걸리는 지표와 그 날짜. 엔진은 지난 알림의 찾은 날을 모두 거래일 다음 날로 적으므로(detect/engine.ts), 이 날의 다음 날 아침으로 옮긴다.
 * 그대로 두면 아직 싣지 않은 물건을 두고 실은 날이 다른 까닭을 묻게 된다.
 */
const KNOWN: Record<string, (day: (label: string) => string | undefined) => string | undefined> = {
  'O2C-05': (day) => day('출하일'),
  'CTR-02': (day) => day('계약 체결일'),
  // 아직 끝나지 않은 결산은 주의 기준만큼 늦어진 날 아침에 걸린다
  'SUB-02': (day) => day('결산을 끝낸 날') ?? addDays(day('말일')!, INDICATOR['SUB-02'].thresholds.warn - 1),
};
function foundWhenKnown({ mart, now }: SeedEnv): void {
  for (const a of mart.all<A>('SELECT * FROM risk_alerts WHERE indicator_id IN (SELECT value FROM json_each(:ids))', { ids: JSON.stringify(Object.keys(KNOWN)) })) {
    const day = KNOWN[a.indicator_id]((label) => factDay(a, label));
    const at = day && [`${addDays(day, 1)} 06:10:00`, now()].sort()[0];
    if (at && at > a.detected_at) foundOn(mart, a, at);
  }
}
/** 찾은 날을 옮긴다. 기한도 그날부터 다시 센다 */
function foundOn(mart: Db, a: A, at: string): void {
  mart.run('UPDATE risk_alerts SET detected_at = :at, updated_at = :at, due_date = :due WHERE alert_id = :id', { id: a.alert_id, at, due: addDays(at, DUE_DAYS[a.severity]) });
  mart.run("UPDATE alert_events SET at = :at WHERE alert_id = :id AND kind = '탐지'", { id: a.alert_id, at });
}

/** 심각도마다 며칠까지 아무도 열어 보지 않았을 수 있는지. 위험 단계를 보름 넘게 손대지 않았다면 이야기가 아니라 사고다 */
const UNSEEN: Record<Severity, number> = { 4: 14, 3: 21, 2: 45, 1: 60 };

/** 처음부터 끝까지의 처리 계획. 실제로는 어제까지 한 데까지만 남는다 */
function plan(a: A, t: Talk, rng: Rng, o: { planted: boolean; /** 심어 둔 거래를 AI가 찾은 묶음 */ ai: boolean; /** 찾은 지 며칠 됐는지 */ age: number; /** 같은 사람이나 상대에게서 되풀이된 일. 앞에서 안내를 받았으니 몰랐다거나 미리 승인받았다고 하지 않는다 */ again: boolean; /** 국내 법인인지 */ home: boolean }): Step[] {
  const start: Step = { gap: a.severity >= 3 ? [0, 2] : [0, 5], to: '확인중' };
  const ask: Step = { gap: [0, 2], to: '소명요청', note: t.ask };
  const answer = (reply: string): Step => ({ gap: [1, 5], to: '소명완료', reply });
  const close = (verdict: Verdict, note: string, gap: [number, number]): Step => ({ gap, to: '종결', note, verdict });
  // 아무도 열어 보지 않은 건
  if (o.age <= UNSEEN[a.severity] && rng.chance(a.severity <= 2 ? 0.09 : 0.03)) return [];
  if (o.age <= 20 && rng.chance(0.12)) return [start, ask]; // 답을 기다리는 건
  const [reply, act, done] = o.again ? t.bad[0] : rng.pick(t.bad);
  const fix: Step = { gap: [0, 2], to: '조치중', note: act };
  const excuse = t.ok && !o.again && (o.home || t.ok[2] !== '한국') ? [start, ask, answer(t.ok[0]), close('예외승인', t.ok[1], [0, 3])] : null;
  // 끝맺음이 없는 지표는 원장이 그대로라 끝났다고 할 수 없다. 늦은 결산은 비율과 달리 한 달 값으로도 분명해 바로 묻는다
  if (!done) return excuse && rng.chance(0.2) ? excuse : a.ref_type === 'kri' && a.indicator_id !== 'SUB-02' && rng.chance(0.5) ? [{ ...start, note: '한 달 값만으로는 알기 어려워 다음 달 값까지 보고 정하겠습니다.', wait: true }] : [start, ask, answer(reply), fix];
  const kind = o.planted ? rng.weighted([['정탐', 0.86], ['예외승인', excuse && !o.ai ? 0.14 : 0]] as const) : rng.weighted([['정탐', 0.2], ['오탐', t.no ? 0.5 : 0], ['예외승인', excuse ? 0.3 : 0]] as const);
  if (kind === '오탐') return [start, close('오탐', t.no!, [0, 3])];
  if (kind === '예외승인') return excuse!;
  return rng.chance(0.6) ? [start, ask, answer(reply), fix, close('정탐', done, [3, 14])] : [start, fix, close('정탐', done, [2, 10])];
}

/** 따로 난 거래라도 한 가지 일이 이어진 것이면 상대마다 묶는다. 하나를 끝냈다고 적은 뒤에 같은 일이 또 나오면 앞의 말이 거짓이 된다 */
const SERIES: Record<string, string> = { 'P2P-03': '나눈 발주', 'P2P-04': '나눈 발주', 'CTR-01': '끝난 계약', 'HRM-01': '퇴사자 급여', 'CRD-11': '퇴사자 카드', 'O2C-03': '분기 말 반품', 'SUB-01': '내부거래 잔액', 'SUB-03': '현금 지급' };

function bundles(rows: A[]): A[][] {
  interface Bundle { keys: string[]; list: A[] }
  const home = new Map<string, Bundle>();
  for (const a of rows) {
    const keys = [a.deal, ...(SERIES[a.indicator_id] && a.party ? [`${SERIES[a.indicator_id]}|${a.party}`] : [])].map((k) => `${a.entity_code}|${k}`);
    const met = [...new Set(keys.flatMap((k) => home.get(k) ?? []))];
    const b: Bundle = { keys: [...new Set([...keys, ...met.flatMap((m) => m.keys)])], list: [...met.flatMap((m) => m.list), a] };
    for (const k of b.keys) home.set(k, b);
  }
  return [...new Set(home.values())].map((b) => b.list);
}

/** gap일 뒤의 근무 시간을 고른다. 앞 일보다 늘 뒤이고, 주말과 공휴일은 건너뛴다 */
type Later = (rng: Rng, from: string, gap: [number, number]) => string;
function workHours(mart: Db): { off: (day: string) => boolean; later: Later } {
  const days = new Set(mart.all<{ d: string }>("SELECT holiday_date AS d FROM holidays WHERE country = 'KR'").map((r) => r.d));
  const off = (day: string): boolean => isWeekend(day) || days.has(day);
  const p = (n: number): string => String(n).padStart(2, '0');
  const later: Later = (rng, from, gap) => {
    const raw = addDays(from, rng.int(...gap));
    let day = raw;
    while (off(day)) day = addDays(day, 1);
    // 며칠 안에 하면 되는 일은 앞뒤 근무일로 나눈다. 모두 다음 근무일로 미루면 월요일에 몰린다
    if (day !== raw && gap[1] > gap[0]) day = new Rng(4025, `${from}|${raw}`).pick([-3, -2, -1, 1, 2, 3].map((n) => addDays(raw, n)).filter((d) => d >= addDays(from, gap[0]) && !off(d))) ?? day;
    const since = Number(from.slice(11, 13)) * 60 + Number(from.slice(14, 16));
    const minute = day === from.slice(0, 10) ? Math.max(since + rng.int(12, 110), 9 * 60 + rng.int(4, 95)) : rng.int(9 * 60 + 4, 17 * 60 + 40);
    return `${day} ${p(Math.floor(minute / 60) % 24)}:${p(minute % 60)}:${p(rng.int(0, 59))}`;
  };
  return { off, later };
}

/** 새로 적는 기한. 소명은 답할 날, 조치는 담당자가 끝내기로 한 날이다 */
function dueOf(a: A, s: Pick<Step, 'to' | 'wait'>, at: string): string | undefined {
  if (s.to === '소명요청') return addDays(at, ANSWER_DAYS);
  if (s.wait) return `${addDays(`${at.slice(0, 7)}-28`, 5).slice(0, 7)}-10`;
  return s.to === '조치중' ? addDays(at, new Rng(4023, a.alert_id).int(18, 45)) : undefined;
}

/** 지급이나 입고가 원장에 적힌 다음 날 아침. 그 전에는 조치하거나 끝냈다고 적을 수 없다 */
const readyAt = (a: A, hold: Talk['hold']): string => (hold ? `${addDays(factDay(a, hold.until) ?? '9998-12-30', 1)} 06:10:00` : '');

/** 계획을 날짜에 앉힌다. 묶음은 마지막 알림까지 나온 뒤에 끝난다 */
function walk(a: A, steps: Step[], rng: Rng, later: Later, o: { today: string; until: string; last: string; hold?: Talk['hold'] }): Done[] {
  const ready = readyAt(a, o.hold);
  const out: Done[] = [];
  let at = a.detected_at;
  for (const s of steps) {
    // 지급이나 입고가 원장에 적혀야 할 수 있는 조치와 끝맺음은 그 뒤로 미루고, 그때까지는 무엇을 기다리는지 적어 확인중으로 둔다
    if (at < ready && (s.to === '조치중' || s.verdict === '정탐' || s.verdict === '오탐')) {
      if (out.at(-1)?.to === '확인중') out.pop(); else at = later(rng, at, [0, 1]);
      if (at > o.until) break;
      if (at < ready) { out.push({ at, to: '확인중', note: o.hold!.note, due: dueOf(a, { to: '조치중' }, at) }); at = ready; }
    }
    const from = [at, s.to === '종결' ? o.last : at, s.ago ? `${addDays(o.today, -s.ago)} 08:00:00` : at].sort().at(-1)!;
    at = later(rng, from, s.gap);
    if (at > o.until) break;
    out.push({ at, to: s.to, note: s.note ?? STATUS_TEXT[s.to], reply: s.reply, verdict: s.verdict, due: dueOf(a, s, at) });
  }
  return out;
}

/** 다른 알림을 따라 움직인 알림에 남기는 말. 없으면 앞선 알림의 말을 그대로 쓴다 */
const ALONG: Partial<Record<AlertStatus, string>> = { 확인중: '다른 알림과 같은 일이라 함께 확인합니다.', 소명요청: '같은 일의 다른 알림과 함께 소명을 부탁했습니다.', 조치중: '같은 일의 다른 알림과 함께 조치하고 있습니다.' };
const WAY: Record<AlertStatus, AlertStatus[]> = { 신규: [], 확인중: ['확인중'], 소명요청: ['확인중', '소명요청'], 소명완료: ['확인중', '소명요청', '소명완료'], 조치중: ['확인중', '조치중'], 종결: ['종결'] };

/** 묶음에서 앞장선 알림을 따라간다. 나중에 찾은 알림은 그때까지 온 데를 한 번에 따라잡는다 */
function follow(head: Done[], a: A, rng: Rng, later: Later, until: string): Done[] {
  const first = later(rng, a.detected_at, [0, 0]);
  if (first > until) return [];
  const past = head.filter((d) => d.at <= first);
  const now = past.at(-1);
  const caught = (now ? WAY[now.to] : []).map((to) => {
    const d: Omit<Done, 'at' | 'to'> = past.findLast((x) => x.to === to) ?? { note: STATUS_TEXT[to] };
    // 앞선 알림의 기한이 이 알림을 찾기도 전에 지났으면 따라잡은 날부터 다시 센다
    return { ...d, to, at: first, due: d.due && d.due < a.detected_at ? dueOf(a, { to }, first) : d.due };
  });
  return [...caught, ...head.slice(past.length)].map((d) => ({ ...d, note: d.to === '종결' ? `같은 일의 다른 알림과 함께 끝냅니다. ${d.note}` : ALONG[d.to] ?? d.note }));
}

/** 오늘 화면을 여는 시각이 언제든 어긋나지 않게, 사람이 한 일은 어제 저녁까지만 만든다 */
const lastEvening = (today: string): string => `${addDays(today, -1)} 18:30:00`;

/** 처리 이력, 배운 판정, 감사 기록을 모아 두었다가 한 번에 적는다 */
function pen({ mart, sys, today }: SeedEnv) {
  const names = new Map(DEMO_USERS.map((u) => [u.id, u.name]));
  const recent = `${addDays(today, -10)} 00:00:00`;
  const events: (string | null)[][] = [];
  const feedback: (string | null)[][] = [];
  const audits: (string | null)[][] = [];
  const write = (a: Pick<A, 'alert_id' | 'entity_code' | 'assignee_id'>, from: AlertStatus, d: Done): void => {
    const who = a.assignee_id ?? 'risk';
    const name = names.get(who) ?? who;
    const log = (kind: string, note: string, meta: unknown = null): void => { events.push([a.alert_id, a.entity_code, d.at, name, kind, note, meta ? JSON.stringify(meta) : null]); };
    if (d.reply) log('소명', d.reply);
    log('상태변경', d.note, { from, to: d.to, ...(d.verdict ? { verdict: d.verdict } : {}) });
    if (d.at > recent) audits.push([d.at, who, name, '알림 처리', a.alert_id, JSON.stringify({ 상태: d.to, ...(d.verdict ? { 결과: d.verdict } : {}) }), '10.20.4.31']);
  };
  /** 한 알림의 처리를 적고 지금 상태로 바꾼다 */
  const settle = (a: A, track: Done[], redo: string | null): void => {
    const end = track.at(-1);
    if (!end) return;
    track.forEach((d, i) => write(a, i ? track[i - 1].to : '신규', d));
    const verdict = end.verdict ?? null;
    const set = track.findLast((d) => d.due);
    const due = redo && end.to === '조치중' && set?.to === '조치중' && set.due! < today ? redo : set?.due ?? null;
    mart.run('UPDATE risk_alerts SET status = :status, verdict = :verdict, closed_at = :closed, updated_at = :at, due_date = coalesce(:due, due_date) WHERE alert_id = :id',
      { id: a.alert_id, status: end.to, verdict, closed: end.to === '종결' ? end.at : null, at: end.at, due });
    const pattern = (JSON.parse(a.evidence) as { pattern?: string }).pattern;
    if (a.source === 'AI' && pattern && (verdict === '정탐' || verdict === '오탐')) feedback.push([a.indicator_id, a.entity_code, pattern, verdict, a.alert_id, end.at, a.assignee_id ?? 'risk']);
  };
  const save = (): void => {
    let id = Number(mart.get<{ n: number }>('SELECT coalesce(max(event_id), 0) AS n FROM alert_events')?.n ?? 0);
    mart.insertMany('alert_events', ['event_id', 'alert_id', 'entity_code', 'at', 'actor', 'kind', 'note', 'meta'], events.map((e) => { id += 1; return [id, ...e]; }));
    sys.insertMany('detector_feedback', ['detector_id', 'entity_code', 'pattern', 'verdict', 'alert_id', 'at', 'user_id'], feedback);
    audits.sort((x, y) => String(x[0]).localeCompare(String(y[0])));
    sys.insertMany('audit_log', ['at', 'user_id', 'user_name', 'action', 'target', 'detail', 'ip'], audits);
  };
  return { write, settle, save };
}

/** 함께 움직인 알림 묶음. 나중에 찾은 알림도 앞장선 알림의 처리(head)를 따라간다 */
export interface Bundle { list: A[]; /** 앞장선 알림 */ lead: A; head: Done[]; redo: string | null }

/** 석 달 치 처리 이력을 적고, 알림마다 어느 묶음에 들었는지 돌려준다 */
export function seedHistory(o: SeedEnv): Map<string, Bundle> {
  const { mart } = o;
  const { later } = workHours(mart);
  const home = new Set(mart.all<{ c: string }>("SELECT entity_code AS c FROM entities WHERE country = 'KR'").map((r) => r.c));
  // 같은 거래를 규칙과 AI가 함께 찾았을 때 한쪽만 심은 것으로 보지 않게, 거래로도 견준다
  const truth = new Set(mart.all<{ k: string; d: string }>("SELECT entity_code || '|' || indicator_id || '|' || ref_type || '|' || ref_id AS k, entity_code || '|' || ref_type || '|' || ref_id AS d FROM _truth").flatMap((r) => [r.k, r.d]));
  const spot = (a: A): string => `${a.ref_type}|${a.ref_id}`;
  const own = (a: A): boolean => truth.has(`${a.entity_code}|${a.indicator_id}|${spot(a)}`);
  const until = lastEvening(o.today);
  const { write, settle, save } = pen(o);
  /** 손수 만든 지표는 정답표에 없어, 최근에 찾은 것이면 이야기의 주인공으로 본다 */
  const story = (a: A): string | null => {
    const k = `${a.entity_code}|${a.indicator_id}`;
    return (STORY[k] || LONG[k]) && (own(a) || (a.indicator_id.startsWith('USR-') && diffDays(a.detected_at, o.today) <= 14)) ? k : null;
  };
  const together = new Map<string, Bundle>();
  const met = new Set<string>();

  mart.tx(() => {
    foundWhenKnown(o);
    const rows = mart.all<A>(`SELECT a.alert_id, a.entity_code, a.source, a.indicator_id, a.severity, a.ref_type, a.ref_id, a.party, a.detected_at, a.assignee_id, a.evidence, a.title, a.summary, ${dealSql('a')} AS deal
      FROM risk_alerts a ORDER BY a.detected_at, a.severity DESC, a.source = 'AI', a.alert_id`);
    for (const list of bundles(rows)) {
      const open = list.filter((a) => !talkOf(a.indicator_id, a).bad[0][2]);
      // 지급이나 입고를 기다려야 하는 알림이 있으면 그 알림이 앞장선다. 다른 알림이 앞장서면 기다릴 날을 모른 채 먼저 끝난다
      const a = list.find((x) => story(x)) ?? list.find((x) => talkOf(x.indicator_id, x).hold) ?? open.find((x) => x.detected_at === list[0].detected_at) ?? list[0];
      const t = talkOf(a.indicator_id, a);
      const rng = new Rng(4021, a.alert_id);
      const key = story(a);
      const planted = list.some((x) => own(x) || truth.has(`${x.entity_code}|${spot(x)}`));
      const age = diffDays(a.detected_at, o.today);
      // 카드 알림의 상대는 가맹점이라 쓴 사람으로 본다
      const who = `${a.entity_code}|${a.indicator_id}|${/CRD/.test(a.indicator_id) ? a.title.split(/,| 님의| 카드/)[0] : a.party}`;
      // 신규로 정해 둔 건도 날짜에 따라 찾은 지 오래됐으면 벌써 조치하고 있는 것으로 한다
      let steps = key ? LONG[key]?.(t) ?? upTo(t, STORY[key] === '신규' && age > UNSEEN[a.severity] ? '조치중' : STORY[key]) : plan(a, t, rng, { planted, ai: list.some((x) => x.source === 'AI' && own(x)), age, home: home.has(a.entity_code), again: met.has(who) || new Set(list.map((x) => x.deal)).size > 1 });
      if (!planted && list.length === 1 && a.source === 'RULE' && a.severity === 1 && age > 14) steps = [{ gap: [2, 9], to: '종결', verdict: '예외승인', note: '금액이 작고 되풀이되지 않아 기록만 남깁니다.' }];
      // 묶음에 아직 이어지는 상태가 있으면 바로잡았다거나 문제가 없었다고 끝낼 수 없다
      if (open.length && steps.at(-1)?.verdict && steps.at(-1)!.verdict !== '예외승인') steps = steps.slice(0, -1);
      met.add(who);
      const head = walk(a, steps, rng, later, { today: o.today, until, last: list.at(-1)!.detected_at, hold: t.hold });
      // 아직 끝내지 못한 조치는 날짜를 다시 잡지만, 몇 건은 기한이 지난 채로 있다
      const redo = rng.chance(0.75) ? addDays(o.today, rng.int(3, 24)) : null;
      for (const x of list) {
        together.set(x.alert_id, { list, lead: a, head, redo });
        settle(x, x === a ? head : follow(head, x, new Rng(4024, x.alert_id), later, until), redo);
      }
    }
    leadWithStory(o, together, write);
  });
  save();
  return together;
}

/**
 * 지난 판정을 배워 오늘 아침에야 찾은 알림 가운데 이미 처리하던 거래의 것은, 그 유형을 처음 배운 다음 날 아침에 찾은 것으로 옮기고 앞선 알림을 따라가게 한다.
 * 그대로 두면 두 달 전에 끝낸 거래가 오늘 새 알림으로 나온다. 옮긴 것이 있으면 그 판정도 배웠으니 다시 점검해야 한다.
 */
export function followLate(o: SeedEnv, together: Map<string, Bundle>): boolean {
  const { mart, sys, today } = o;
  const { later } = workHours(mart);
  const { settle, save } = pen(o);
  const deals = new Map([...together.values()].flatMap((b) => b.list.map((x) => [`${x.entity_code}|${x.deal}`, b] as const)));
  let moved = false;
  mart.tx(() => {
    for (const a of mart.all<A & { event_date: string; pattern: string }>(`SELECT a.*, json_extract(a.evidence, '$.pattern') AS pattern, ${dealSql('a')} AS deal FROM risk_alerts a
      WHERE a.source = 'AI' AND a.status = '신규' AND a.detected_at >= :today ORDER BY a.alert_id`, { today })) {
      const b = deals.get(`${a.entity_code}|${a.deal}`);
      const learned = sys.get<{ at: string | null }>("SELECT min(at) AS at FROM detector_feedback WHERE detector_id = :d AND entity_code = :e AND pattern = :p AND verdict = '정탐'", { d: a.indicator_id, e: a.entity_code, p: a.pattern })?.at;
      if (!b || !learned) continue;
      const detected_at = `${addDays([a.event_date, learned.slice(0, 10)].sort()[1], 1)} 06:10:00`;
      if (detected_at >= today) continue;
      const track = follow(b.head, { ...a, detected_at }, new Rng(4024, a.alert_id), later, lastEvening(today));
      if (!track.length) continue;
      foundOn(mart, a, detected_at);
      settle(a, track, b.redo);
      moved = true;
    }
  });
  save();
  return moved;
}

/**
 * 최근 열흘의 로그인 기록과 사람마다의 마지막 로그인. 일한 날에는 그날 처음 한 일보다 먼저 들어온 것으로 적는다.
 * 문서와 보고서까지 다 만든 뒤에 부른다.
 */
export function seedLogins({ mart, sys, today }: SeedEnv): void {
  const { off } = workHours(mart);
  const first = new Map<string, string>();
  for (const x of sys.all<{ u: string | null; at: string | null }>(`SELECT user_id AS u, at FROM audit_log UNION ALL SELECT uploaded_by, uploaded_at FROM docs UNION ALL SELECT user_id, created_at FROM agent_reports
    UNION ALL SELECT t.user_id, m.at FROM ask_messages m JOIN ask_threads t ON t.id = m.thread_id UNION ALL SELECT owner_id, updated_at FROM boards`)) {
    if (!x.u || !x.at) continue;
    const k = `${x.u}|${x.at.slice(0, 10)}`;
    if (!first.has(k) || x.at < first.get(k)!) first.set(k, x.at);
  }
  const clock = (minute: number, sec: number): string => [Math.floor(minute / 60), minute % 60, sec].map((n) => String(n).padStart(2, '0')).join(':');
  const rows: (string | null)[][] = [];
  for (let i = 9; i >= 0; i -= 1) {
    const day = addDays(today, -i);
    for (const u of DEMO_USERS) {
      const rng = new Rng(77, `${u.id}${i}`);
      const act = first.get(`${u.id}|${day}`);
      if (!act && (!i || off(day) || !rng.chance(0.6))) continue;
      const minute = act ? Number(act.slice(11, 13)) * 60 + Number(act.slice(14, 16)) - rng.int(4, 25) : rng.int(8 * 60 + 5, 9 * 60 + 40);
      rows.push([`${day} ${clock(minute, rng.int(0, 59))}`, u.id, u.name, '로그인', null, null, `10.20.${rng.int(1, 9)}.${rng.int(11, 240)}`]);
    }
  }
  rows.sort((x, y) => String(x[0]).localeCompare(String(y[0])));
  sys.insertMany('audit_log', ['at', 'user_id', 'user_name', 'action', 'target', 'detail', 'ip'], rows);
  sys.run("UPDATE users SET last_login_at = (SELECT max(l.at) FROM audit_log l WHERE l.user_id = users.id AND l.action = '로그인')");
}

/**
 * 상황판의 첫 줄은 언제 데모를 열어도 베트남 송금 이야기다(README와 안내가 이 이야기로 시작한다).
 * 날짜에 따라 그보다 앞설 알림이 생기면, 담당자가 그 건에 손을 댄 것으로 한 걸음 나아가게 한다. 같은 묶음의 알림도 함께 나아간다.
 */
function leadWithStory({ mart, sys, today }: SeedEnv, together: Map<string, Bundle>, write: (a: Pick<A, 'alert_id' | 'entity_code' | 'assignee_id'>, from: AlertStatus, d: Done) => void): void {
  const codes = mart.all<{ c: string }>('SELECT entity_code AS c FROM entities').map((x) => x.c);
  const { off, later } = workHours(mart);
  let worked = addDays(today, -1);
  while (off(worked)) worked = addDays(worked, -1);
  const evening = `${worked} 18:30:00`;
  for (let i = 0; i < 40; i += 1) {
    const top: AlertItem | null = pickHeadline({ mart, sys, today: () => today }, codes);
    if (!top || (top.entity_code === 'VN11' && top.indicator_id === 'P2P-07')) return;
    const { list, lead, head } = together.get(top.alert_id)!;
    const ids = JSON.stringify(list.map((x) => x.alert_id));
    const same = mart.all<A & { updated_at: string | null }>('SELECT * FROM risk_alerts WHERE status = :s AND alert_id IN (SELECT value FROM json_each(:ids))', { s: top.status, ids });
    const from = same.map((x) => x.updated_at ?? x.detected_at).sort().at(-1)!;
    if (from >= today) return; // 오늘 아침에 처음 나온 건은 아직 아무도 손댈 수 없다
    const rng = new Rng(4022, top.alert_id);
    // 쉬는 날에 찾은 건은 오늘 출근하자마자 본 것으로 한다. 아홉 시 전에는 어제를 오늘로 보므로(demoToday) 앞날의 일이 되지 않는다
    const at = [later(rng, from, [0, 1]), from < evening ? evening : `${today} 08:${rng.int(31, 56)}:${rng.int(10, 59)}`].sort()[0];
    const { hold, bad } = talkOf(lead.indicator_id, lead);
    const told = head.findLast((d) => d.reply)?.reply;
    const act = bad.find((b) => b[0] === told)?.[1];
    // 답을 받은 건은 그 답에 이어지는 조치로 나아간다. 지급이나 입고를 기다리는 건은 무엇을 기다리는지 적고, 까닭이 있었다는 답이면 살펴보는 것으로 적어 확인중으로 둔다
    const [to, note]: [AlertStatus, string] = top.status !== '소명완료' ? ['확인중', STATUS_TEXT.확인중] : at < readyAt(lead, hold) ? ['확인중', hold!.note] : act ? ['조치중', act] : ['확인중', '보내온 답과 자료를 살펴보고 있습니다.'];
    const due = top.status === '소명완료' ? dueOf(lead, { to: '조치중' }, at) : undefined;
    for (const x of same) write(x, top.status, { at, to, note: x.alert_id === lead.alert_id ? note : ALONG[to]! });
    head.push({ at, to, note, due });
    mart.run('UPDATE risk_alerts SET status = :to, updated_at = :at, due_date = coalesce(:due, due_date) WHERE status = :s AND alert_id IN (SELECT value FROM json_each(:ids))', { to, at, due: due ?? null, s: top.status, ids });
  }
}

/** 매일 아침 탐지를 돌려 온 기록. 건수는 알림이 생기고 끝난 날에서 센다. 증빙에서 만든 알림까지 있어야 하므로 맨 뒤에 부른다 */
export function seedRuns({ mart, sys, today, now }: SeedEnv): void {
  const last = sys.get<{ id: string; stats: string }>('SELECT id, stats FROM detect_runs ORDER BY started_at DESC, rowid DESC LIMIT 1');
  if (!last) return;
  const s = JSON.parse(last.stats) as Record<string, number>;
  const at = [`${today} 06:10:04`, now()].sort()[0];
  const count = (sql: string, d: string): number => Number(mart.get<{ n: number }>(sql, { d })?.n ?? 0);
  const made = (d: string): number => count('SELECT count(*) AS n FROM risk_alerts WHERE substr(detected_at, 1, 10) = :d', d);
  const open = (d: string): number => count('SELECT count(*) AS n FROM risk_alerts WHERE substr(detected_at, 1, 10) <= :d AND (closed_at IS NULL OR substr(closed_at, 1, 10) >= :d)', d);
  const end = (t: string): string => t.slice(0, 17) + String(Math.min(59, Number(t.slice(17)) + Math.max(1, Math.round((s.ms ?? 3000) / 1000)))).padStart(2, '0');
  sys.run("UPDATE detect_runs SET started_at = :at, finished_at = :end, trigger = '예약', stats = :stats WHERE id = :id", { id: last.id, at, end: end(at), stats: JSON.stringify({ ...s, id: last.id, started_at: at, finished_at: end(at), trigger: '예약', created: made(today), reopened: 0, resolved: 0, open: open(today) }) });
  for (let i = 1; i <= 20; i += 1) {
    const d = addDays(today, -i);
    const id = `run-${d.replace(/-/g, '')}`;
    const from = `${d} 06:10:0${i % 7}`;
    sys.run("INSERT INTO detect_runs (id, started_at, finished_at, trigger, scope, status, stats) VALUES (:id, :at, :end, '예약', '[\"*\"]', '완료', :stats)", { id, at: from, end: end(from), stats: JSON.stringify({ indicators: s.indicators, detectors: s.detectors, created: made(d), reopened: 0, resolved: 0, open: open(d), ms: Math.round((s.ms ?? 3000) * (0.92 + ((i * 7) % 11) / 60)) }) });
  }
}

/** 화면 위 종 모양에 보일 소식 */
export function seedNotices({ mart, sys, today, now }: SeedEnv): void {
  const at = [`${today} 06:10:08`, now()].sort()[0];
  const tree = new Map(mart.all<{ entity_code: string; parent_code: string | null; entity_name: string }>('SELECT entity_code, parent_code, entity_name FROM entities').map((e) => [e.entity_code, e]));
  const under = (code: string, top: string): boolean => { for (let c: string | null = code; c; c = tree.get(c)?.parent_code ?? null) if (c === top) return true; return false; };
  const hot = mart.all<{ alert_id: string; entity_code: string; title: string; amount_krw: number | null; detected_at: string }>("SELECT alert_id, entity_code, title, amount_krw, detected_at FROM risk_alerts WHERE severity = 4 AND status = '신규' ORDER BY detected_at DESC, amount_krw DESC");
  const replied = mart.all<{ alert_id: string; entity_code: string; title: string; updated_at: string }>("SELECT alert_id, entity_code, title, updated_at FROM risk_alerts WHERE status = '소명완료' ORDER BY updated_at DESC");
  for (const u of DEMO_USERS) {
    if (u.role === 'auditor') continue;
    const mine = <T extends { entity_code: string }>(xs: T[]): T[] => (u.scope.includes('*') ? xs : xs.filter((x) => u.scope.some((s) => under(x.entity_code, s))));
    const rows: (string | null)[][] = [
      ...mine(hot).slice(0, 4).map((x) => [u.id, x.detected_at < at ? x.detected_at : at, '알림', x.title, `${tree.get(x.entity_code)?.entity_name}${x.amount_krw ? `, ${won(x.amount_krw)}` : ''}`, `#alert-${x.alert_id}`]),
      ...mine(replied).slice(0, 2).map((x) => [u.id, x.updated_at, '소명', '소명이 도착했습니다', x.title, `#alert-${x.alert_id}`]),
    ];
    sys.insertMany('notifications', ['user_id', 'at', 'kind', 'title', 'body', 'link'], rows.sort((x, y) => String(x[1]).localeCompare(String(y[1]))));
  }
}

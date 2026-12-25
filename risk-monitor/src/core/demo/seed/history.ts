// 석 달 동안 사람들이 알림을 처리해 온 이력. 이미 지난 알림은 대부분 끝나 있고, 최근 것은 진행 중이어야 실제 화면처럼 보인다.
import type { AlertStatus, ProcessCode, Severity, Verdict } from '../../types.ts';
import type { AlertItem } from '../../api/contract.ts';
import { ANSWER_DAYS, STATUS_TEXT } from '../../services/flow.ts';
import { pickHeadline } from '../../services/headline.ts';
import { isState } from '../../detect/refs.ts';
import { won } from '../../format.ts';
import { addDays, diffDays, isWeekend } from '../../time.ts';
import { Rng } from '../gen/rng.ts';
import type { SeedEnv } from './env.ts';
import { DEMO_USERS } from './users.ts';

/** 업무마다 소명을 부탁하는 말, 받은 답, 끝낼 때 남긴 말. 그 업무의 어느 지표에 붙어도 어색하지 않게 썼다 */
const WORDS: Record<ProcessCode, { ask: string; reply: string[]; fix: string; 정탐: string[]; 오탐: string[]; 예외승인: string }> = {
  P2P: { ask: '발주서와 검수서, 승인 기록을 보내 주세요.', reply: ['담당 부서 회신: 납기가 급해 절차를 나중에 밟았습니다. 발주서와 검수서를 함께 보냅니다.', '담당 부서 회신: 담당자가 바뀌면서 확인이 늦었습니다. 거래처 확인서를 붙입니다.'], fix: '거래처에 사실을 확인하고, 다음 지급은 확인이 끝날 때까지 멈췄습니다.', 정탐: ['거래처에 확인해 바로잡았고, 지급 전에 한 번 더 확인하는 단계를 넣었습니다.', '절차를 지키지 않은 것이 맞습니다. 담당 부서에 다시 안내하고 같은 거래처의 다른 건도 살펴봤습니다.'], 오탐: ['발주서와 검수서를 확인해 보니 정상 거래였습니다.', '자료가 늦게 들어와 생긴 차이였습니다. 지금은 금액이 맞습니다.'], 예외승인: '긴급 구매로 본부장 승인을 받은 건입니다. 승인 문서를 확인했습니다.' },
  O2C: { ask: '거래 조건을 승인한 기록과 고객에게 받은 확인서를 보내 주세요.', reply: ['영업팀 회신: 오래 거래한 고객이라 조건을 먼저 맞췄습니다. 이메일 합의 기록을 붙입니다.', '영업팀 회신: 고객 사정으로 일정이 바뀌었습니다. 바뀐 주문서를 보냅니다.'], fix: '고객과 갚을 일정을 정하고 추가 출하를 멈췄습니다.', 정탐: ['매출을 맞는 달로 옮기고 영업팀에 기준을 다시 안내했습니다.', '승인 없이 진행된 것이 맞아 영업본부장에게 알리고 조건을 바로잡았습니다.'], 오탐: ['고객과 맺은 계약 조건대로 처리된 건이었습니다.', '주문서를 확인해 보니 정상 거래였습니다.'], 예외승인: '전략 고객으로 영업본부장 승인을 받은 건입니다. 승인 문서를 확인했습니다.' },
  R2R: { ask: '전표를 넣은 까닭과 근거 서류를 알려 주세요.', reply: ['회계팀 회신: 결산 때 빠뜨린 비용을 넣은 것입니다. 세금계산서를 붙입니다.', '회계팀 회신: 잘못 넣은 전표를 되돌린 것입니다. 원래 전표 번호를 함께 보냅니다.'], fix: '전표를 되돌리고 다른 사람이 다시 승인하도록 했습니다.', 정탐: ['근거가 부족해 전표를 되돌리고 맞는 계정으로 다시 넣었습니다.', '작성자와 승인자를 나누도록 승인 단계를 고쳤습니다.'], 오탐: ['매달 되풀이하는 결산 전표로 확인했습니다.', '근거 서류와 금액이 맞습니다.'], 예외승인: '감사인과 협의한 결산 수정입니다. 재무팀장 승인을 확인했습니다.' },
  INV: { ask: '재고를 조정한 까닭과 실사 기록을 보내 주세요.', reply: ['창고 회신: 실사에서 나온 차이를 한 번에 반영했습니다. 실사표를 붙입니다.', '창고 회신: 유효기간이 지난 품목을 폐기했습니다. 폐기 사진을 보냅니다.'], fix: '해당 창고를 다시 실사하고 있습니다.', 정탐: ['다시 실사해 수량을 바로잡고, 큰 금액의 조정은 두 사람이 승인하도록 바꿨습니다.', '입출고를 늦게 적은 것이 원인이라 그날 바로 적도록 안내했습니다.'], 오탐: ['실사표와 조정 수량이 맞습니다.', '창고를 옮기면서 생긴 기록으로 확인했습니다.'], 예외승인: '단종 품목 정리로 생산본부장 승인을 받은 건입니다.' },
  TRY: { ask: '이체 요청서와 받는 분을 확인한 기록을 보내 주세요.', reply: ['자금팀 회신: 마감 시각에 맞추느라 등록을 나중에 했습니다. 이체 요청서를 붙입니다.', '자금팀 회신: 거래처 요청으로 다른 계좌로 보냈습니다. 확인서를 보냅니다.'], fix: '은행에 지급 정지를 요청하고 받는 분을 확인하고 있습니다.', 정탐: ['이체 등록과 승인을 서로 다른 사람이 하도록 권한을 나눴습니다.', '받는 분을 확인하고 계좌 등록 절차를 다시 안내했습니다.'], 오탐: ['등록이 늦었을 뿐 받는 분과 금액이 맞습니다.', '세금 납부 계좌로 확인했습니다.'], 예외승인: '재무본부장이 미리 승인한 긴급 이체입니다. 승인 문서를 확인했습니다.' },
  HRM: { ask: '근태 기록과 지급 근거를 확인해 주세요.', reply: ['인사팀 회신: 발령이 늦게 반영됐습니다. 발령 문서를 붙입니다.', '인사팀 회신: 생산 물량이 몰려 근무가 길어졌습니다. 근무표를 보냅니다.'], fix: '잘못 나간 금액을 돌려받는 절차를 시작했습니다.', 정탐: ['잘못 나간 금액을 다음 급여에서 바로잡았습니다.', '근무표를 다시 짜서 다음 달부터 한도를 지키도록 했습니다.'], 오탐: ['정산해야 할 수당이 남아 있어 나간 것으로 확인했습니다.', '가족이 함께 쓰는 계좌로 확인했습니다.'], 예외승인: '노사 합의로 정한 특별 근무입니다. 합의서를 확인했습니다.' },
  CRD: { ask: '사용 목적과 함께한 분을 적고 영수증을 올려 주세요.', reply: ['사용자 회신: 거래처와 저녁 식사를 했습니다. 영수증과 참석자를 올렸습니다.', '사용자 회신: 급하게 필요한 물품을 샀습니다. 영수증을 올렸습니다.'], fix: '사용한 금액을 돌려받고 카드 사용을 잠시 멈췄습니다.', 정탐: ['업무와 관계없는 사용으로 확인해 금액을 돌려받았습니다.', '규정에 맞지 않는 사용이라 본인과 부서장에게 안내했습니다.'], 오탐: ['영수증과 참석자를 확인해 보니 업무용이었습니다.', '결제가 늦게 잡힌 것으로 실제 사용은 업무 시간이었습니다.'], 예외승인: '부서장이 미리 승인한 행사 비용입니다. 승인 문서를 확인했습니다.' },
  ITG: { ask: '계정을 쓴 사람과 업무에 필요한 까닭을 알려 주세요.', reply: ['담당 부서 회신: 인수인계 때문에 계정을 잠시 남겨 두었습니다.', '담당 부서 회신: 월 마감 자료를 만들려고 받은 것입니다.'], fix: '계정을 막고 접속 기록을 모으고 있습니다.', 정탐: ['계정을 막고 퇴사 당일에 계정을 닫도록 절차를 고쳤습니다.', '필요 없는 권한을 거두고 부서장 확인을 받도록 했습니다.'], 오탐: ['월 마감 때마다 하는 작업으로 확인했습니다.', '비밀번호를 바꾼 뒤 자동 접속이 실패한 기록이었습니다.'], 예외승인: '인력이 적은 법인이라 두 권한을 함께 쓰되 매달 점검하기로 했습니다.' },
  CTR: { ask: '계약서와 조건을 바꾼 합의 기록을 보내 주세요.', reply: ['담당 부서 회신: 연장 계약을 준비하고 있습니다. 초안을 붙입니다.', '담당 부서 회신: 현장 일정 때문에 먼저 시작했습니다. 서명본을 보냅니다.'], fix: '연장 계약에 서명하기 전까지 새 발주를 멈췄습니다.', 정탐: ['계약을 다시 맺고 만료 두 달 전에 알리도록 했습니다.', '계약 단가로 다시 정산하고 차액을 돌려받았습니다.'], 오탐: ['자동 연장 조항이 있는 계약으로 확인했습니다.', '계약서 날짜를 잘못 적은 것이라 고쳤습니다.'], 예외승인: '법무팀이 조건을 검토하고 승인한 건입니다.' },
  CMP: { ask: '거래 상대를 확인한 기록과 승인 근거를 보내 주세요.', reply: ['담당 부서 회신: 검수가 늦어져 지급도 늦었습니다. 검수서를 붙입니다.', '담당 부서 회신: 경쟁 견적을 받지 못한 까닭을 적어 보냅니다.'], fix: '거래를 멈추고 법무팀이 살펴보고 있습니다.', 정탐: ['늦은 대금과 지연이자를 지급하고 기한 관리 표를 만들었습니다.', '이사회에 보고하고 다음 계약부터 경쟁 견적을 받기로 했습니다.'], 오탐: ['이름만 비슷한 다른 회사로 확인했습니다.', '검수를 다시 한 날을 기준으로 하면 기한 안입니다.'], 예외승인: '이사회 승인을 받은 거래입니다. 의사록을 확인했습니다.' },
  EHS: { ask: '현장 사진과 조치 계획을 보내 주세요.', reply: ['현장 회신: 안전 난간을 새로 달았습니다. 사진을 붙입니다.', '현장 회신: 이번 주 안에 점검을 마치겠습니다. 일정표를 보냅니다.'], fix: '해당 구역의 작업을 멈추고 설비를 고치고 있습니다.', 정탐: ['원인을 찾아 설비를 고치고 작업자 교육을 다시 했습니다.', '밀린 점검을 마치고 점검 담당자를 새로 정했습니다.'], 오탐: ['점검은 제때 했고 기록만 늦게 올린 것이었습니다.', '설비 공사로 점검 대상에서 빠진 곳이었습니다.'], 예외승인: '공사가 멈춘 현장이라 안전보건팀이 일정 변경을 승인했습니다.' },
  SUB: { ask: '상대 법인과 맞춰 본 잔액 명세를 보내 주세요.', reply: ['법인 회신: 월말에 보낸 물건이 상대 장부에는 다음 달로 잡혔습니다. 선적 서류를 붙입니다.', '법인 회신: 환율을 서로 다르게 썼습니다. 계산표를 보냅니다.'], fix: '두 법인이 함께 명세를 맞추고 있습니다.', 정탐: ['두 법인의 장부를 맞추고 월말에 잔액 확인서를 주고받기로 했습니다.', '현금 지급을 그만두고 계좌 이체로 바꿨습니다.'], 오탐: ['배에 실려 오는 중인 물건 때문에 생긴 차이로 확인했습니다.', '환율 차이였고 금액은 맞습니다.'], 예외승인: '현지 사정으로 본사 재무팀이 승인한 건입니다.' },
};

/** 이야기의 주인공은 정해 둔 데까지만 진행한다 */
const STORY: Record<string, AlertStatus> = {
  'VN11|P2P-07': '신규', 'VN11|TRY-02': '신규', 'KR30|P2P-03': '확인중', 'KR30|P2P-08': '소명요청', 'KR40|CRD-06': '소명요청', 'HQ01|ITG-04': '조치중', 'HQ01|ITG-01': '조치중',
  'ID61|P2P-09': '신규', 'KR20|EHS-01': '조치중', 'HQ01|R2R-02': '확인중', 'US13|O2C-01': '소명요청', 'DE21|CMP-02': '신규', 'KR60|HRM-02': '소명완료',
};

interface A { alert_id: string; entity_code: string; source: string; indicator_id: string; process: ProcessCode; severity: Severity; ref_type: string; ref_id: string; event_date: string; detected_at: string; assignee_id: string | null; evidence: string; title: string; amount_krw: number | null }
interface Step { gap: [number, number]; to: AlertStatus; note?: string; before?: { kind: '소명' | '의견'; note: string }; verdict?: Verdict }

/** 처음부터 끝까지의 처리 계획. 실제로는 오늘보다 앞선 데까지만 일어난 것으로 친다. old는 두 달 넘은 건으로, 손대지 않은 채 두지 않는다 */
function plan(a: A, rng: Rng, planted: boolean, old: boolean): Step[] {
  const w = WORDS[a.process];
  const start: Step = { gap: a.severity >= 3 ? [0, 2] : [0, 5], to: '확인중' };
  const ask: Step = { gap: [0, 2], to: '소명요청', note: w.ask };
  const reply: Step = { gap: [1, 5], to: '소명완료', before: { kind: '소명', note: rng.pick(w.reply) } };
  const fix: Step = { gap: [0, 2], to: '조치중', note: w.fix };
  const close = (verdict: Verdict, note: string, gap: [number, number]): Step => ({ gap, to: '종결', note, verdict });
  if (!old && rng.chance(a.severity <= 2 ? 0.09 : 0.03)) return []; // 아무도 열어 보지 않은 건
  if (!old && rng.chance(0.07)) return [start, ask]; // 답이 오지 않은 건
  // 계속 이어지는 상태를 보는 지표는 상태가 그대로라 끝났다고 할 수 없다
  if (isState(a.indicator_id)) return rng.chance(0.2) ? [start, ask, reply, close('예외승인', w.예외승인, [0, 3])] : [start, ask, reply, fix];
  if (a.ref_type === 'kri') return rng.chance(0.5) ? [start, ask, reply, fix] : [start];
  const kind = planted ? rng.weighted([['정탐', 0.86], ['예외승인', 0.14]] as const) : rng.weighted([['정탐', 0.2], ['오탐', 0.5], ['예외승인', 0.3]] as const);
  if (kind === '오탐') return [start, close('오탐', rng.pick(w.오탐), [0, 3])];
  if (kind === '예외승인') return [start, ask, reply, close('예외승인', w.예외승인, [0, 3])];
  return rng.chance(0.6) ? [start, ask, reply, fix, close('정탐', rng.pick(w.정탐), [3, 14])] : [start, fix, close('정탐', rng.pick(w.정탐), [2, 10])];
}

/** gap일 뒤의 근무 시간. 앞 일보다 늘 뒤다 */
function later(rng: Rng, from: string, gap: [number, number]): string {
  let day = addDays(from, rng.int(...gap));
  while (isWeekend(day)) day = addDays(day, 1);
  const same = day === from.slice(0, 10);
  const minute = same ? Math.max(9 * 60, Number(from.slice(11, 13)) * 60 + Number(from.slice(14, 16)) + rng.int(12, 150)) : rng.int(9 * 60, 17 * 60 + 40);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${day} ${p(Math.floor(minute / 60) % 24)}:${p(minute % 60)}:${p(rng.int(0, 59))}`;
}

export function seedHistory(o: SeedEnv): void {
  const { mart, sys } = o;
  const names = new Map(DEMO_USERS.map((u) => [u.id, u.name]));
  const truth = new Set(mart.all<{ k: string }>("SELECT entity_code || '|' || indicator_id || '|' || ref_type || '|' || ref_id AS k FROM _truth").map((r) => r.k));
  /** 같은 거래를 규칙과 AI가 함께 찾았을 때 한쪽만 오탐으로 닫히지 않게, 심은 거래면 어느 지표로 찾았든 심은 것으로 본다 */
  const spots = new Set(mart.all<{ k: string }>("SELECT DISTINCT entity_code || '|' || ref_type || '|' || ref_id AS k FROM _truth").map((r) => r.k));
  // 오늘 화면을 여는 시각이 언제든 어긋나지 않게, 사람이 한 일은 어제 저녁까지만 만든다
  const until = `${addDays(o.today, -1)} 18:30:00`;
  const events: (string | null)[][] = [];
  const feedback: (string | null)[][] = [];
  const audits: (string | null)[][] = [];
  const recent = `${addDays(o.today, -10)} 00:00:00`;

  mart.tx(() => {
    for (const a of mart.all<A>('SELECT alert_id, entity_code, source, indicator_id, process, severity, ref_type, ref_id, event_date, detected_at, assignee_id, evidence, title, amount_krw FROM risk_alerts ORDER BY alert_id')) {
      const rng = new Rng(4021, a.alert_id);
      const planted = truth.has(`${a.entity_code}|${a.indicator_id}|${a.ref_type}|${a.ref_id}`);
      const story = planted ? STORY[`${a.entity_code}|${a.indicator_id}`] : undefined;
      let steps = story ? path(a, rng, story) : plan(a, rng, planted || spots.has(`${a.entity_code}|${a.ref_type}|${a.ref_id}`), diffDays(a.detected_at, o.today) > 60);
      if (!planted && a.source === 'RULE' && a.severity === 1 && diffDays(a.detected_at, o.today) > 14) steps = [{ gap: [2, 9], to: '종결', verdict: '예외승인', note: '금액이 작고 되풀이되지 않아 기록만 남깁니다.' }];
      const who = a.assignee_id ?? 'risk';
      let at = a.detected_at;
      let status: AlertStatus = '신규';
      let verdict: Verdict | null = null;
      let due: string | null = null;
      const log = (kind: string, note: string, meta: unknown = null) => events.push([a.alert_id, a.entity_code, at, names.get(who) ?? who, kind, note, meta ? JSON.stringify(meta) : null]);
      for (const s of steps) {
        const next = later(rng, at, story ? [0, 1] : s.gap);
        if (next > until) break;
        at = next;
        if (s.before) log(s.before.kind, s.before.note);
        log('상태변경', s.note ?? STATUS_TEXT[s.to], { from: status, to: s.to, ...(s.verdict ? { verdict: s.verdict } : {}) });
        if (at > recent) audits.push([at, who, names.get(who) ?? who, '알림 처리', a.alert_id, JSON.stringify({ 상태: s.to, ...(s.verdict ? { 결과: s.verdict } : {}) }), '10.20.4.31']);
        status = s.to;
        verdict = s.verdict ?? null;
        if (s.to === '소명요청') due = addDays(at, ANSWER_DAYS);
        // 조치를 시작하며 담당자가 끝낼 날을 새로 적는다
        if (s.to === '조치중') due = addDays(at, new Rng(4023, a.alert_id).int(18, 45));
      }
      if (status === '신규') continue;
      mart.run('UPDATE risk_alerts SET status = :status, verdict = :verdict, closed_at = :closed, updated_at = :at, due_date = coalesce(:due, due_date) WHERE alert_id = :id', { id: a.alert_id, status, verdict, closed: status === '종결' ? at : null, at, due });
      const pattern = (JSON.parse(a.evidence) as { pattern?: string }).pattern;
      if (a.source === 'AI' && pattern && (verdict === '정탐' || verdict === '오탐')) feedback.push([a.indicator_id, a.entity_code, pattern, verdict, a.alert_id, at, who]);
    }
    leadWithStory(o, until, (a, at, status, before, note) => {
      const who = a.assignee_id ?? 'risk';
      events.push([a.alert_id, a.entity_code, at, names.get(who) ?? who, '상태변경', note, JSON.stringify({ from: before, to: status })]);
      if (at > recent) audits.push([at, who, names.get(who) ?? who, '알림 처리', a.alert_id, JSON.stringify({ 상태: status }), '10.20.4.31']);
    });
    let id = Number(mart.get<{ n: number }>('SELECT coalesce(max(event_id), 0) AS n FROM alert_events')?.n ?? 0);
    mart.insertMany('alert_events', ['event_id', 'alert_id', 'entity_code', 'at', 'actor', 'kind', 'note', 'meta'], events.map((e) => { id += 1; return [id, ...e]; }));
  });

  sys.insertMany('detector_feedback', ['detector_id', 'entity_code', 'pattern', 'verdict', 'alert_id', 'at', 'user_id'], feedback);
  audits.sort((x, y) => String(x[0]).localeCompare(String(y[0])));
  sys.insertMany('audit_log', ['at', 'user_id', 'user_name', 'action', 'target', 'detail', 'ip'], audits);
  seedNotices(o);
}

/**
 * 최근 열흘의 로그인 기록과 사람마다의 마지막 로그인. 일한 날에는 그날 처음 한 일보다 먼저 들어온 것으로 적는다.
 * 문서와 보고서까지 다 만든 뒤에 부른다.
 */
export function seedLogins({ sys, today }: SeedEnv): void {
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
      if (!act && (!i || isWeekend(day) || !rng.chance(0.6))) continue;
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
 * 날짜에 따라 그보다 앞설 알림이 생기면, 담당자가 어제까지 그 건에 손을 댄 것으로 한 걸음 나아가게 한다.
 */
function leadWithStory({ mart, sys, today }: SeedEnv, until: string, log: (a: AlertItem, at: string, status: AlertStatus, before: AlertStatus, note: string) => void): void {
  const codes = mart.all<{ c: string }>('SELECT entity_code AS c FROM entities').map((x) => x.c);
  for (let i = 0; i < 40; i += 1) {
    const a = pickHeadline({ mart, sys, today: () => today }, codes);
    if (!a || (a.entity_code === 'VN11' && a.indicator_id === 'P2P-07')) return;
    const from = a.updated_at ?? a.detected_at;
    if (from >= until) return; // 오늘 아침에 처음 나온 건은 아직 아무도 손댈 수 없다
    const next: AlertStatus = a.status === '소명완료' ? '조치중' : '확인중';
    const at = [later(new Rng(4022, a.alert_id), from, [0, 1]), until].sort()[0];
    log(a, at, next, a.status, next === '조치중' ? WORDS[a.process].fix : STATUS_TEXT[next]);
    mart.run('UPDATE risk_alerts SET status = :next, updated_at = :at WHERE alert_id = :id', { id: a.alert_id, next, at });
  }
}

/** 정해 둔 상태까지 가는 가장 짧은 길 */
function path(a: A, rng: Rng, to: AlertStatus): Step[] {
  const w = WORDS[a.process];
  const all: Step[] = [{ gap: [0, 1], to: '확인중' }, { gap: [0, 1], to: '소명요청', note: w.ask }, { gap: [0, 1], to: '소명완료', before: { kind: '소명', note: rng.pick(w.reply) } }, { gap: [0, 1], to: '조치중', note: w.fix }];
  if (to === '신규') return [];
  if (to === '조치중') return [all[0], all[3]];
  return all.slice(0, all.findIndex((s) => s.to === to) + 1);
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
function seedNotices({ mart, sys, today, now }: SeedEnv): void {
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

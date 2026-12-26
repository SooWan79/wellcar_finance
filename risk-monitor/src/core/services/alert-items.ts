// 알림을 화면에 보일 모양으로 꺼낸다. 알림 목록, 상황판, 지표, 법인카드, 심층 분석이 함께 쓴다.
import type { AppContext } from '../context.ts';
import type { AlertItem } from '../api/contract.ts';
import type { AlertStatus } from '../types.ts';
import type { Params } from '../db/types.ts';
import { DETECTORS, INDICATORS } from '../detect/catalog.ts';
import { dealSql } from '../detect/deal.ts';
import { isState } from '../detect/refs.ts';
import { TABLE } from '../dict/tables.ts';
import { userNames } from './users.ts';

/** 근거 자료는 상세에서만 보낸다 */
const COLUMNS = TABLE.risk_alerts.columns.filter((c) => c.name !== 'evidence' && c.name !== 'dedupe_key').map((c) => `a.${c.name}`).join(', ');

/**
 * 먼저 볼 순서(0~100). 심각도를 바탕으로 최근에 생겼는지, 금액이 그 법인에 비해 큰지,
 * 같은 거래를 다른 지표도 잡았는지, 이미 누가 처리하고 있는지를 곱한다. 화면의 설명도 이 순서로 적는다.
 */
export const PRIORITY = `round(min(100, 2 * (CASE a.severity WHEN 4 THEN 15 WHEN 3 THEN 7 WHEN 2 THEN 3 ELSE 1 END)
  * (CASE WHEN a.event_date >= date(:today, '-14 days') THEN 1.2 WHEN a.event_date >= date(:today, '-30 days') THEN 1 WHEN a.event_date >= date(:today, '-60 days') THEN 0.7 ELSE 0.5 END)
  * (1 + 0.25 * min(4, abs(coalesce(a.amount_krw, 0)) / max(1, coalesce(e.materiality_krw, 1))))
  * (1 + 0.2 * min(3, (SELECT count(*) FROM risk_alerts o WHERE o.ref_type = a.ref_type AND o.ref_id = a.ref_id AND o.entity_code = a.entity_code AND o.alert_id <> a.alert_id AND o.status <> '종결')))
  * (CASE a.status WHEN '신규' THEN 1 WHEN '소명완료' THEN 1 WHEN '확인중' THEN 0.8 WHEN '소명요청' THEN 0.6 WHEN '조치중' THEN 0.5 ELSE 0 END)), 1)`;

const listed = (names: string[]): string => names.map((x) => `'${x}'`).join(', ');
const LASTING = [...INDICATORS, ...DETECTORS].map((x) => x.id).filter(isState);
const UNDATED = Object.values(TABLE).filter((t) => !t.dateColumn && !t.name.startsWith('_')).map((t) => t.name);
const dealOf = (a: string): string => `${a}.entity_code || '|' || ${dealSql(a)}`;
const dealsIn = (...s: AlertStatus[]): string => `(SELECT ${dealOf('o')} FROM risk_alerts o WHERE o.status IN (${listed(s)}))`;
/**
 * 사람의 손을 기다리는 건. 신규와, 소명이 도착해 판단만 남은 것이다. 같은 거래의 다른 알림을 누가 맡고 있으면 그 거래는
 * 이미 보고 있는 것이라 뺀다. 그러지 않으면 방금 맡은 송금이 다른 지표의 이름으로 다시 첫 줄에 나온다.
 */
const PENDING = `(a.status = '신규' AND ${dealOf('a')} NOT IN ${dealsIn('확인중', '소명요청', '소명완료', '조치중')}
  OR a.status = '소명완료' AND ${dealOf('a')} NOT IN ${dealsIn('확인중', '소명요청', '조치중')})`;
/**
 * 하나만 꼽을 때의 순서. 상황판 첫 줄과 주간 브리핑이 함께 쓴다. 손을 기다리는 건이 먼저이고, 없으면 처리하고 있는 건이다.
 * 그 안에서는 방금 일어난 거래는 늦을수록 되돌리기 어려우므로 우선순위를 그대로 두고, 거래처나 계정의 이어지는 상태는 0.75,
 * 달마다 재는 비율은 0.5를 곱한다. 같으면 까닭이 뚜렷한 규칙 지표가 AI 탐지기보다 먼저이고, 그다음은 먼저 찾은 것부터다.
 */
export const LEAD = `CASE WHEN ${PENDING} THEN 0 WHEN a.status = '종결' THEN 3 WHEN a.status = '신규' THEN 2 ELSE 1 END,
  ${PRIORITY} * (CASE WHEN a.ref_type = 'kri' THEN 0.5 WHEN a.source IN ('DOC', 'MANUAL') THEN 1
  WHEN a.indicator_id IN (${listed(LASTING)}) OR a.ref_type IN (${listed([...UNDATED, 'custom'])}) THEN 0.75 ELSE 1 END) DESC, a.source = 'AI', a.detected_at, a.alert_id`;

/** 점수와 날짜가 같으면 늦게 점검한 것부터, 한 번의 점검 안에서는 번호순이다. 같은 거래를 여러 지표가 잡았을 때 '휴일에 나간 돈'보다 '다시 나간 돈'이 앞에 온다 */
export const PRIORITY_THEN = "a.event_date DESC, a.source = 'AI', a.detected_at DESC, a.alert_id";
const ORDER = {
  lead: LEAD,
  priority: `priority DESC, ${PRIORITY_THEN}`,
  // 찾은 순서. 한 번의 점검이 여러 건을 찾았으면 최근 거래부터 놓는다
  recent: 'a.detected_at DESC, a.event_date DESC, a.alert_id DESC',
  // 거래한 순서. 며칠 전 거래인지만 적는 짧은 목록에 쓴다. 늦게 찾은 옛 거래가 맨 위로 오지 않는다
  happened: 'a.event_date DESC, a.detected_at DESC, a.alert_id DESC',
  amount: 'abs(coalesce(a.amount_krw, 0)) DESC, a.alert_id DESC',
} as const;
export type AlertOrder = keyof typeof ORDER;

export interface AlertQuery {
  /** 볼 수 있는 법인 코드. 이 밖의 알림은 나오지 않는다 */
  codes: string[];
  /** 별칭 a(risk_alerts), e(entities)로 쓴 조건 */
  where?: string;
  params?: Params;
  order?: AlertOrder;
  limit?: number;
  offset?: number;
}

const FROM = 'FROM risk_alerts a JOIN entities e ON e.entity_code = a.entity_code';
const scoped = (q: Pick<AlertQuery, 'where'>): string => `a.entity_code IN (SELECT value FROM json_each(:codes))${q.where ? ` AND (${q.where})` : ''}`;

export function alertItems(ctx: Pick<AppContext, 'mart' | 'sys' | 'today'>, q: AlertQuery): AlertItem[] {
  const names = userNames(ctx.sys);
  return ctx.mart.all<Omit<AlertItem, 'assignee_name'>>(`SELECT ${COLUMNS}, e.short_name, e.entity_name, CAST(julianday(:today) - julianday(a.event_date) AS INTEGER) AS age_days, ${PRIORITY} AS priority
    ${FROM} WHERE ${scoped(q)} ORDER BY ${ORDER[q.order ?? 'priority']} LIMIT :limit OFFSET :offset`,
  { ...q.params, codes: JSON.stringify(q.codes), today: ctx.today(), limit: q.limit ?? 50, offset: q.offset ?? 0 })
    .map((a) => ({ ...a, assignee_name: a.assignee_id ? names.get(a.assignee_id) ?? null : null }));
}

/**
 * 건수와 관련 금액. 여러 지표가 잡은 같은 거래와 그 지급이 나간 은행 출금은 금액을 한 번만 더하고,
 * 비율형 지표(ref_type 'kri')의 금액은 매출이나 부채 총액이라 더하지 않는다.
 */
export function alertTotals(ctx: AppContext, q: Pick<AlertQuery, 'codes' | 'where' | 'params'>): { total: number; amount: number } {
  const r = ctx.mart.get<{ n: number; s: number | null }>(`SELECT sum(n) AS n, sum(m) AS s FROM (SELECT count(*) AS n, CASE WHEN a.ref_type = 'kri' THEN 0 ELSE max(abs(a.amount_krw)) END AS m ${FROM} WHERE ${scoped(q)} GROUP BY a.entity_code, ${dealSql('a')})`, { ...q.params, codes: JSON.stringify(q.codes), today: ctx.today() });
  return { total: Number(r?.n ?? 0), amount: Number(r?.s ?? 0) };
}

// 알림 화면이 함께 쓰는 말. 상태마다 부르는 이름, 할 일, 기한을 한곳에서 정한다.
import { PROCESS_NAME, PROCESS_SHORT } from '../../../core/library/axes.ts';
import { dateKo, int, josa } from '../../../core/format.ts';
import { diffDays } from '../../../core/time.ts';
import type { AlertEvent, AlertItem } from '../../../core/api/contract.ts';
import type { RelayMeta } from '../../../core/services/flow.ts';
import type { AlertStatus, ProcessCode, Verdict } from '../../../core/types.ts';

export type HumanVerdict = Exclude<Verdict, '조건해소'>;

/** 좁은 칸에는 짧은 이름, 고르는 자리에는 풀어 쓴 이름 */
export const processShort = (p: ProcessCode): string => PROCESS_SHORT[p] ?? p;
export const processLong = (p: ProcessCode): string => PROCESS_NAME[p] ?? p;

/** 첫 문장에서 세는 이름 */
export const COUNTED: Record<AlertStatus | 'open' | 'all', string> = {
  open: '확인할 알림', all: '알림', 신규: '아직 열어 보지 않은 알림', 확인중: '확인하고 있는 알림', 소명요청: '소명을 기다리는 알림', 소명완료: '소명이 도착한 알림', 조치중: '조치하고 있는 알림', 종결: '종결한 알림',
};

export const VERDICTS: { value: HumanVerdict; label: string; text: string }[] = [
  { value: '정탐', label: '정탐', text: '문제가 맞고 필요한 조치를 마쳤습니다.' },
  { value: '오탐', label: '오탐', text: '확인해 보니 문제가 아니었습니다.' },
  { value: '예외승인', label: '예외승인', text: '기준에는 걸리지만 까닭을 인정합니다.' },
];

/** 지금 어떤 상황인지 한 문장 */
export function stateText(a: Pick<AlertItem, 'status' | 'verdict' | 'assignee_name'>): string {
  switch (a.status) {
    case '신규': return '아직 확인을 시작하지 않았습니다';
    case '확인중': return a.assignee_name ? `${a.assignee_name} 님이 확인하고 있습니다` : '확인하고 있습니다';
    case '소명요청': return '소명을 기다리고 있습니다';
    case '소명완료': return '소명이 도착했습니다';
    case '조치중': return '조치하고 있습니다';
    case '종결': return a.verdict === '조건해소' ? '저절로 닫혔습니다' : a.verdict ? `${josa(a.verdict, '으로', '로')} 종결했습니다` : '종결했습니다';
  }
}
/** 다음에 할 수 있는 일의 버튼 이름 */
export function moveLabel(from: AlertStatus, to: AlertStatus): string {
  if (to === '확인중') return from === '종결' ? '다시 열기' : from === '신규' ? '확인 시작하기' : '확인중으로 되돌리기';
  return { 신규: '신규로 되돌리기', 소명요청: '소명 요청하기', 소명완료: '받은 소명 적기', 조치중: '조치 시작하기', 종결: '종결하기' }[to];
}
/** 끝난 뒤에 알리는 말 */
export function movedText(from: AlertStatus, to: AlertStatus, verdict?: HumanVerdict | null): string {
  if (to === '확인중') return from === '종결' ? '알림을 다시 열었습니다.' : from === '신규' ? '확인을 시작했습니다.' : '확인중으로 되돌렸습니다.';
  if (to === '종결') return `${verdict ? `${josa(verdict, '으로', '로')} ` : ''}종결했습니다.`;
  return { 신규: '신규로 되돌렸습니다.', 소명요청: '소명을 요청했습니다.', 소명완료: '받은 소명을 적었습니다.', 조치중: '조치를 시작했습니다.' }[to];
}
/** 남에게 받은 소명을 옮겨 적은 것이면 누구에게 받았는지. 적은 사람이 소명한 것처럼 읽히지 않게 한다 */
export const relayOf = (e: AlertEvent): RelayMeta | null => (e.kind === '소명' && e.meta?.relayed ? e.meta as unknown as RelayMeta : null);
/** 의견과 소명을 이력에 적는 말 */
export function saidText(e: AlertEvent): string {
  const relay = relayOf(e);
  return `${e.actor} 님이 ${relay ? `${relay.from ? `${relay.from}에게 ` : ''}받은 소명을 적었습니다` : e.kind === '소명' ? '소명했습니다' : '의견을 남겼습니다'}`;
}
/** 보통 다음에 하는 일. 이 버튼만 파랗게 칠한다 */
export const NEXT_BEST: Record<AlertStatus, AlertStatus | null> = { 신규: '확인중', 확인중: '종결', 소명요청: '소명완료', 소명완료: '종결', 조치중: '종결', 종결: null };

export const isLate = (a: Pick<AlertItem, 'status' | 'due_date'>, today: string): boolean => a.status !== '종결' && !!a.due_date && a.due_date < today;
/** '기한 3일 지남', '오늘까지', '1월 1일까지' */
export function dueShort(a: Pick<AlertItem, 'status' | 'due_date'>, today: string): string | null {
  if (a.status === '종결' || !a.due_date) return null;
  const d = diffDays(today, a.due_date);
  return d < 0 ? `기한 ${int(-d)}일 지남` : d === 0 ? '오늘까지' : `${dateKo(a.due_date, today)}까지`;
}
export function dueLong(a: Pick<AlertItem, 'status' | 'due_date' | 'closed_at'>, today: string): string {
  if (a.status === '종결') return a.closed_at ? `${dateKo(a.closed_at, today)}에 닫았습니다.` : '';
  if (!a.due_date) return '정한 기한이 없습니다.';
  const d = diffDays(today, a.due_date);
  const day = dateKo(a.due_date, today);
  return d < 0 ? `기한인 ${day}에서 ${int(-d)}일 지났습니다.` : d === 0 ? '오늘까지 마쳐야 합니다.' : `${day}까지이며 ${int(d)}일 남았습니다.`;
}

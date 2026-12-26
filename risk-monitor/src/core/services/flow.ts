// 알림 처리 흐름. 화면, API, 데모 이력이 같은 순서와 같은 말을 쓴다.
import type { AlertStatus } from '../types.ts';

/** 지금 상태에서 옮겨 갈 수 있는 상태. 종결한 건은 '확인중'으로 다시 열 수 있다 */
export const NEXT: Record<AlertStatus, AlertStatus[]> = {
  신규: ['확인중', '소명요청', '종결'],
  확인중: ['소명요청', '조치중', '종결'],
  소명요청: ['소명완료', '확인중', '종결'],
  소명완료: ['조치중', '확인중', '종결'],
  조치중: ['종결', '확인중'],
  종결: ['확인중'],
};

/** 소명을 요청하면서 기한을 정하지 않았을 때 주는 날수 */
export const ANSWER_DAYS = 7;

/** alert_events.kind. 상태변경의 meta에는 {from, to, verdict?}를 남긴다 */
export type EventKind = '탐지' | '상태변경' | '의견' | '배정' | '소명' | '첨부' | '분석';
export interface StatusMeta { from: AlertStatus; to: AlertStatus; verdict?: string }
/** 메일이나 전화로 받은 답을 다른 사람이 옮겨 적은 '소명'의 meta. 적은 사람(actor)이 소명한 것이 아니다. from은 답한 사람 */
export interface RelayMeta { relayed: true; from: string | null }

/** 처리 상태를 옮길 때 이력에 남는 말. 사람이 의견을 적지 않았을 때 쓴다 */
export const STATUS_TEXT: Record<AlertStatus, string> = {
  신규: '새 알림으로 되돌렸습니다.',
  확인중: '확인을 시작했습니다.',
  소명요청: '담당 부서에 소명을 요청했습니다.',
  소명완료: '소명을 받았습니다.',
  조치중: '조치를 시작했습니다.',
  종결: '처리를 마쳤습니다.',
};

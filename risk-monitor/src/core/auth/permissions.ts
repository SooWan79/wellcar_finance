// 역할별로 할 수 있는 일. 서버가 막고, 화면은 같은 표로 버튼을 숨긴다.
import type { Role } from '../types.ts';

export type Action =
  | 'alert.act' | 'doc.act' | 'pool.edit' | 'library.edit' | 'indicator.edit' | 'run'
  | 'connector.edit' | 'connector.sync' | 'entity.edit' | 'user.manage' | 'setting.edit' | 'audit.view' | 'pii';

const ALL: Action[] = ['alert.act', 'doc.act', 'pool.edit', 'library.edit', 'indicator.edit', 'run', 'connector.edit', 'connector.sync', 'entity.edit', 'user.manage', 'setting.edit', 'audit.view', 'pii'];
const MATRIX: Record<Role, readonly Action[]> = {
  admin: ALL,
  risk: ['alert.act', 'doc.act', 'pool.edit', 'library.edit', 'indicator.edit', 'run', 'connector.sync', 'entity.edit', 'audit.view', 'pii'],
  entity: ['alert.act', 'doc.act', 'pool.edit'],
  auditor: ['audit.view'],
};
export const can = (role: Role | undefined | null, action: Action): boolean => !!role && MATRIX[role].includes(action);

export const ACTION_LABEL: Record<Action, string> = {
  'alert.act': '알림 처리', 'doc.act': '증빙 올리기와 확인', 'pool.edit': '리스크 Pool 수정', 'library.edit': '라이브러리 수정', 'indicator.edit': '지표 기준 수정', run: '탐지 실행',
  'connector.edit': '연결 추가와 수정', 'connector.sync': '자료 수집', 'entity.edit': '법인 등록과 수정', 'user.manage': '사용자 관리', 'setting.edit': '설정 변경', 'audit.view': '작업 기록 보기', pii: '개인정보 원문 보기',
};

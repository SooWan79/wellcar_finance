// 역할을 이 화면의 말로
import type { Role } from '../../../core/types.ts';

export const ROLES: Role[] = ['admin', 'risk', 'entity', 'auditor'];
export const ROLE_NAME: Record<Role, string> = { admin: '시스템 관리자', risk: '그룹 리스크관리실', entity: '법인 담당자', auditor: '감사 조회' };
export const ROLE_DESC: Record<Role, string> = {
  admin: '모든 법인을 보고, 연결과 사용자와 설정까지 바꿉니다.',
  risk: '지표 기준과 라이브러리를 정하고, 점검을 돌리고, 알림을 처리합니다.',
  entity: '맡은 법인의 알림을 처리하고 증빙과 리스크 Pool을 관리합니다.',
  auditor: '보기만 합니다. 아무것도 바꾸지 못하고 작업 기록까지 볼 수 있습니다.',
};

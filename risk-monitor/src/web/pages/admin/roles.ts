// 역할마다 하는 일. 이름은 types.ts의 ROLE_LABEL을 쓴다
import type { Role } from '../../../core/types.ts';

export const ROLES: Role[] = ['admin', 'risk', 'entity', 'auditor'];
export const ROLE_DESC: Record<Role, string> = {
  admin: '모든 법인을 보고, 연결과 사용자와 설정까지 바꿉니다.',
  risk: '지표 기준과 라이브러리를 정하고, 점검을 돌리고, 알림을 처리합니다.',
  entity: '맡은 법인의 알림을 처리하고 증빙과 리스크 Pool을 관리합니다.',
  auditor: '보기만 합니다. 아무것도 바꾸지 못하고 작업 기록까지 볼 수 있습니다.',
};

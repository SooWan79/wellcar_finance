// 가상 그룹에서 이 시스템을 쓰는 사람들. 역할을 바꿔 보며 보이는 범위와 할 수 있는 일이 달라지는 것을 볼 수 있다.
import type { Role } from '../../types.ts';
import { setSetting } from '../../sys/schema.ts';
import { DEMO_GROUP } from '../entities.ts';
import { addDays } from '../../time.ts';
import { workdays } from './env.ts';
import type { SeedEnv } from './env.ts';

interface Person { id: string; name: string; title: string; role: Role; scope: string[] }
export const DEMO_USERS: Person[] = [
  { id: 'admin', name: '임하준', title: '그룹 리스크관리실장', role: 'admin', scope: ['*'] },
  { id: 'risk', name: '서민영', title: '그룹 리스크관리실 차장', role: 'risk', scope: ['*'] },
  { id: 'kr10', name: '오태경', title: '전자 내부통제팀장', role: 'risk', scope: ['KR10'] },
  { id: 'kr20', name: '백승아', title: '케미칼 준법지원팀 과장', role: 'entity', scope: ['KR20'] },
  { id: 'kr30', name: '구자훈', title: '건설 경영지원팀장', role: 'entity', scope: ['KR30'] },
  { id: 'kr40', name: '민소라', title: '리테일 감사팀 과장', role: 'entity', scope: ['KR40'] },
  { id: 'kr50', name: '차은석', title: '제약 준법감시팀 차장', role: 'entity', scope: ['KR50'] },
  { id: 'kr60', name: '노유진', title: '로지스 재무팀장', role: 'entity', scope: ['KR60'] },
  { id: 'vn11', name: 'Nguyễn Thị Hạnh', title: '전자 베트남 관리부장', role: 'entity', scope: ['VN11'] },
  { id: 'audit', name: '황보람', title: '내부감사팀(조회 전용)', role: 'auditor', scope: ['*'] },
];

/** 법인마다 리스크를 맡은 사람 */
export const OWNERS: Record<string, string> = {
  HQ01: 'risk', KR10: 'kr10', KR20: 'kr20', KR30: 'kr30', KR40: 'kr40', KR50: 'kr50', KR60: 'kr60',
  VN11: 'vn11', CN12: 'kr10', US13: 'kr10', IN14: 'kr10', DE21: 'kr20', ID61: 'kr60',
};

export function seedUsers(o: SeedEnv, passHash: string | null): void {
  const at = `${workdays(o.mart).before(addDays(o.today, -365))} 09:00:00`;
  o.sys.insertMany('users', ['id', 'login', 'name', 'title', 'role', 'scope', 'pass_hash', 'active', 'created_at'],
    DEMO_USERS.map((u) => [u.id, u.id, u.name, u.title, u.role, JSON.stringify(u.scope), passHash, 1, at]));
}

export function seedSettings(o: SeedEnv): void {
  const s: Record<string, unknown> = {
    groupName: DEMO_GROUP, alertWindowDays: 90, detectAt: '06:10', notifySeverity: 4, webhookUrl: null, llm: { enabled: true, sendRows: true }, maskPii: true,
  };
  for (const [k, v] of Object.entries(s)) setSetting(o.sys, k, v);
}

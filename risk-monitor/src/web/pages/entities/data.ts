// 법인 화면이 쓰는 목록과 계산
import type { EntityNode, EntityRow, UserRow } from '../../../core/api/contract.ts';
import type { Action } from '../../../core/auth/permissions.ts';
import { holidaysFirmTo } from '../../../core/calendar/holidays.ts';
import { INDUSTRIES } from '../../../core/library/axes.ts';
import { int, josa } from '../../../core/format.ts';
import type { IndustryCode } from '../../../core/types.ts';
import { goTo, href } from '../../lib/router.ts';

/** 옆 창은 화면이 아니라서 여닫을 때 뒤로 가기 기록을 늘리지 않는다 */
export const show = (params: Record<string, string | number | null>, code?: string): void => goTo(href('entities', params, code), { replace: true });

export const INDUSTRY_SHORT = Object.fromEntries(INDUSTRIES.map((i) => [i.code, i.short])) as Record<IndustryCode, string>;

/** 나라를 고르면 통화와 시간대를 함께 채운다. 목록에 없는 나라는 저장된 값을 그대로 보인다 */
export const COUNTRIES: { code: string; name: string; currency: string; zones: string[] }[] = [
  { code: 'KR', name: '대한민국', currency: 'KRW', zones: ['Asia/Seoul'] }, { code: 'VN', name: '베트남', currency: 'VND', zones: ['Asia/Ho_Chi_Minh'] },
  { code: 'CN', name: '중국', currency: 'CNY', zones: ['Asia/Shanghai'] }, { code: 'US', name: '미국', currency: 'USD', zones: ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles'] },
  { code: 'IN', name: '인도', currency: 'INR', zones: ['Asia/Kolkata'] }, { code: 'ID', name: '인도네시아', currency: 'IDR', zones: ['Asia/Jakarta', 'Asia/Makassar'] },
  { code: 'JP', name: '일본', currency: 'JPY', zones: ['Asia/Tokyo'] }, { code: 'TH', name: '태국', currency: 'THB', zones: ['Asia/Bangkok'] },
  { code: 'MY', name: '말레이시아', currency: 'MYR', zones: ['Asia/Kuala_Lumpur'] }, { code: 'SG', name: '싱가포르', currency: 'SGD', zones: ['Asia/Singapore'] },
  { code: 'PH', name: '필리핀', currency: 'PHP', zones: ['Asia/Manila'] }, { code: 'TW', name: '대만', currency: 'TWD', zones: ['Asia/Taipei'] },
  { code: 'HK', name: '홍콩', currency: 'HKD', zones: ['Asia/Hong_Kong'] }, { code: 'DE', name: '독일', currency: 'EUR', zones: ['Europe/Berlin'] },
  { code: 'FR', name: '프랑스', currency: 'EUR', zones: ['Europe/Paris'] }, { code: 'NL', name: '네덜란드', currency: 'EUR', zones: ['Europe/Amsterdam'] },
  { code: 'IT', name: '이탈리아', currency: 'EUR', zones: ['Europe/Rome'] }, { code: 'ES', name: '스페인', currency: 'EUR', zones: ['Europe/Madrid'] },
  { code: 'PL', name: '폴란드', currency: 'PLN', zones: ['Europe/Warsaw'] }, { code: 'HU', name: '헝가리', currency: 'HUF', zones: ['Europe/Budapest'] },
  { code: 'CZ', name: '체코', currency: 'CZK', zones: ['Europe/Prague'] }, { code: 'SK', name: '슬로바키아', currency: 'EUR', zones: ['Europe/Bratislava'] },
  { code: 'GB', name: '영국', currency: 'GBP', zones: ['Europe/London'] }, { code: 'TR', name: '튀르키예', currency: 'TRY', zones: ['Europe/Istanbul'] },
  { code: 'AE', name: '아랍에미리트', currency: 'AED', zones: ['Asia/Dubai'] }, { code: 'SA', name: '사우디아라비아', currency: 'SAR', zones: ['Asia/Riyadh'] },
  { code: 'MX', name: '멕시코', currency: 'MXN', zones: ['America/Mexico_City'] }, { code: 'BR', name: '브라질', currency: 'BRL', zones: ['America/Sao_Paulo'] },
  { code: 'CA', name: '캐나다', currency: 'CAD', zones: ['America/Toronto', 'America/Vancouver'] }, { code: 'AU', name: '호주', currency: 'AUD', zones: ['Australia/Sydney', 'Australia/Perth'] },
];

export interface Next { step: 'pool' | 'data' | 'start'; label: string; href: string; text: string }
/** 준비 중인 법인의 다음 할 일과 그 화면. 처음 설치한 회사의 안내, 상황판, 대시보드가 같은 판단을 쓴다. 그 일을 할 수 없는 사람은 남은 준비를 보는 화면으로 보낸다 */
export function nextOf(e: Pick<EntityRow, 'entity_code' | 'risks' | 'rows' | 'connectors'>, can: (a: Action) => boolean): Next {
  const code = e.entity_code;
  const rest = href('entities', {}, code);
  const go = (step: Next['step'], need: Action, label: string, to: string, text: string): Next => ({ step, text, ...(can(need) ? { label, href: to } : { label: '남은 준비 보기', href: rest }) });
  if (!e.risks) return go('pool', 'pool.edit', '리스크 Pool 정하기', href('pool', { add: 'recommend' }, code), `${e.rows ? '자료는 들어왔습니다. 리스크 Pool을 정한' : '리스크 Pool을 정하고 자료를 연결한'} 뒤 운영을 시작하면 점검합니다.`);
  if (!e.rows) return go('data', 'connector.edit', '데이터 연결하기', href('connect', { new: e.connectors ? null : 1, entity: code }), '점검할 리스크는 담았습니다. 자료를 연결한 뒤 운영을 시작하면 점검합니다.');
  return go('start', 'entity.edit', '운영 시작하기', rest, '리스크를 담고 자료도 받았습니다. 운영을 시작하면 점검합니다.');
}

/** 먼저 준비하기를 권할 법인. 지주회사는 점검할 거래가 적어 사업을 하는 법인을 앞에 둔다 */
export const pickFirst = <T extends { industry: string }>(list: T[]): T | undefined => list.find((e) => e.industry !== 'HOLD') ?? list[0];

/** 휴일 거래를 무엇으로 가리는지. to는 휴일이 들어 있는 마지막 해 */
export function holidayText(name: string, country: string, to: number | null): string {
  if (!to) return `${name} 휴일 자료가 없어 주말만 가립니다. 데이터 연결에서 휴일 표를 올리면 공휴일도 함께 가립니다.`;
  const firm = holidaysFirmTo(country);
  return `${to}년까지의 ${name} 공휴일과 주말로 휴일 거래를 가립니다.${firm && firm < to ? ` ${firm + 1}년부터는 그 나라 정부가 날짜를 다 알리기 전이라 빠진 날이 있을 수 있습니다.` : ''}`;
}

const names = (list: EntityRow[]): string => (list.length > 2 ? `${list.slice(0, 2).map((e) => e.short_name).join(', ')} 외 ${list.length - 2}곳` : list.map((e, i) => (i < list.length - 1 ? josa(e.short_name, '과', '와') : e.short_name)).join(' '));
/** 화면 맨 위 문장. 점검하지 않는 법인이 있으면 그것부터 말한다 */
export function headline(list: EntityRow[]): string {
  const [ready, stopped] = [list.filter((e) => e.status === '준비'), list.filter((e) => e.status === '중단')];
  const on = list.length - ready.length - stopped.length;
  if (list.length === 1) return ready.length ? `${josa(list[0].entity_name, '은', '는')} 점검을 준비하고 있습니다` : stopped.length ? `${josa(list[0].entity_name, '은', '는')} 점검을 중단한 상태입니다` : `${josa(list[0].entity_name, '을', '를')} 날마다 점검하고 있습니다`;
  if (ready.length === list.length) return `법인 ${int(list.length)}곳이 모두 점검을 준비하고 있습니다`;
  if (on === list.length) return `법인 ${int(on)}곳을 모두 날마다 점검하고 있습니다`;
  const rest = [ready.length && `${josa(names(ready), '은', '는')} 준비 중`, stopped.length && `${josa(names(stopped), '은', '는')} 중단한 상태`].filter(Boolean).join('이고, ');
  return `법인 ${int(list.length)}곳 가운데 ${int(on)}곳을 점검하고 있고, ${rest}입니다`;
}

/** 접은 법인의 아래쪽을 뺀 목록 */
export const unfolded = (list: EntityRow[], folded: Set<string>): EntityRow[] => list.filter((e) => !e.path.slice(0, -1).some((c) => folded.has(c)));

/** 상위 법인을 옮기면 볼 수 있는 사람이 어떻게 달라지는지. 서버가 저장한 뒤 알려 주는 것과 같은 셈이다 */
export function moved(users: UserRow[], tree: EntityNode[], code: string, parent: string): { gained: string[]; lost: string[] } {
  const above = (c: string | null | undefined): string[] => tree.find((e) => e.entity_code === c)?.path ?? [];
  const [was, now] = [above(tree.find((e) => e.entity_code === code)?.parent_code), above(parent)];
  const list = users.filter((u) => u.active && u.role !== 'admin' && !u.scope.includes('*') && !u.scope.includes(code));
  const sees = (u: UserRow, path: string[]) => u.scope.some((c) => path.includes(c));
  return { gained: list.filter((u) => !sees(u, was) && sees(u, now)).map((u) => u.name), lost: list.filter((u) => sees(u, was) && !sees(u, now)).map((u) => u.name) };
}
export function movedText(gained: string[], lost: string[], done: boolean): string {
  if (!gained.length && !lost.length) return done ? '볼 수 있는 사람은 그대로입니다.' : '옮겨도 볼 수 있는 사람은 그대로입니다.';
  const who = (list: string[]) => list.map((n) => `${n} 님`).join(', ');
  return [gained.length && `${josa(who(gained), '이', '가')} 새로 볼 수 있게 ${done ? '됐습니다' : '됩니다'}.`, lost.length && `${josa(who(lost), '은', '는')} 더는 볼 수 없${done ? '습니다' : '게 됩니다'}.`].filter(Boolean).join(' ');
}

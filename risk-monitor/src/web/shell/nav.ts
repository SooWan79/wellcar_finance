// 메뉴와 화면 목록. 화면은 처음 열 때 받는다.
import { lazy } from 'react';
import type { ComponentType, LazyExoticComponent } from 'react';
import type { Action } from '../../core/auth/permissions.ts';
import type { IconName } from '../ui/icon.tsx';

export interface PageDef { name: string; icon: IconName; group: '' | 'AI 분석' | '기준과 연결'; View: LazyExoticComponent<ComponentType>; needs?: Action; /** 이 화면에 딸린 상세 주소(#alert-번호) */ detail?: string[] }
/** 화면 파일을 받지 못했을 때. 새로 고쳐야 풀린다 */
export class LoadError extends Error {}
const AT = 'rm-reloaded';
/** 새 버전이 올라가면 예전 화면 파일은 사라진다. 서버가 살아 있으면 한 번만 새로 고치고, 아니면 알린다 */
async function lost(e: unknown): Promise<never> {
  console.error(e);
  try {
    const up = await fetch('/', { method: 'HEAD', cache: 'no-store' });
    if (up.ok && Date.now() - Number(sessionStorage.getItem(AT) ?? 0) > 60_000) {
      sessionStorage.setItem(AT, String(Date.now()));
      location.reload();
      await new Promise(() => {});
    }
  } catch { /* 서버에 닿지 않는다 */ }
  throw new LoadError('화면 파일을 받지 못했습니다. 연결을 확인하고 다시 읽어 주세요.');
}
const page = (load: () => Promise<{ default: ComponentType }>) => lazy(() => load().catch(lost));

export const PAGES: Record<string, PageDef> = {
  board: { name: '상황판', icon: 'board', group: '', View: page(() => import('../pages/board/index.tsx')) },
  alerts: { name: '알림', icon: 'flag', group: '', View: page(() => import('../pages/alerts/index.tsx')), detail: ['alert'] },
  kri: { name: '리스크 지표', icon: 'gauge', group: '', View: page(() => import('../pages/kri/index.tsx')) },
  cards: { name: '법인카드', icon: 'card', group: '', View: page(() => import('../pages/cards/index.tsx')) },
  docs: { name: '증빙 대사', icon: 'receipt', group: '', View: page(() => import('../pages/docs/index.tsx')), detail: ['doc'] },
  ask: { name: '질문하기', icon: 'ask', group: 'AI 분석', View: page(() => import('../pages/ask/index.tsx')) },
  agent: { name: '심층 분석', icon: 'trace', group: 'AI 분석', View: page(() => import('../pages/agent/index.tsx')), detail: ['report'] },
  boards: { name: '내 대시보드', icon: 'layout', group: 'AI 분석', View: page(() => import('../pages/boards/index.tsx')) },
  library: { name: '리스크 라이브러리', icon: 'books', group: '기준과 연결', View: page(() => import('../pages/library/index.tsx')) },
  pool: { name: '회사별 리스크 Pool', icon: 'pool', group: '기준과 연결', View: page(() => import('../pages/pool/index.tsx')) },
  entities: { name: '법인 관리', icon: 'tree', group: '기준과 연결', View: page(() => import('../pages/entities/index.tsx')) },
  connect: { name: '데이터 연결', icon: 'plug', group: '기준과 연결', View: page(() => import('../pages/connect/index.tsx')) },
  engine: { name: '탐지 엔진', icon: 'scan', group: '기준과 연결', View: page(() => import('../pages/engine/index.tsx')) },
  admin: { name: '관리', icon: 'sliders', group: '기준과 연결', View: page(() => import('../pages/admin/index.tsx')), needs: 'audit.view' },
};
// 부품 모음은 개발할 때만 #kit으로 연다
if (import.meta.env.DEV) PAGES.kit = { name: '부품 모음', icon: 'layout', group: '기준과 연결', View: page(() => import('../pages/kit/index.tsx')) };
/** 상세 주소도 어느 메뉴에 속하는지 찾는다 */
export const menuOf = (p: string): string => (PAGES[p] ? p : Object.keys(PAGES).find((k) => PAGES[k].detail?.includes(p)) ?? 'board');

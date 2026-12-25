// 법인 나무와 볼 수 있는 범위 계산
import type { Db } from './db/types.ts';
import type { Entity, User } from './types.ts';
import type { EntityNode } from './api/contract.ts';
import { forbidden } from './context.ts';
import { josa } from './format.ts';

/** 법인을 나무 순서(상위 다음에 그 하위)로 돌려준다. 같은 층에서는 본사, 국내, 해외, 코드 순 */
export function entityTree(db: Db): EntityNode[] {
  const all = db.all<Entity & { [k: string]: string | number | null }>('SELECT * FROM entities');
  const codes = new Set(all.map((e) => e.entity_code));
  const rank = { HQ: 0, DOMESTIC: 1, OVERSEAS: 2 } as const;
  const order = (a: Entity, b: Entity) => rank[a.entity_type] - rank[b.entity_type] || a.entity_code.localeCompare(b.entity_code);
  const kids = new Map<string, Entity[]>();
  for (const e of all) {
    const p = e.parent_code && codes.has(e.parent_code) && e.parent_code !== e.entity_code ? e.parent_code : '';
    kids.set(p, [...(kids.get(p) ?? []), e as Entity]);
  }
  const out: EntityNode[] = [];
  const seen = new Set<string>();
  const walk = (list: Entity[], depth: number, path: string[]) => {
    for (const e of [...list].sort(order)) {
      if (seen.has(e.entity_code)) continue;
      seen.add(e.entity_code);
      const children = (kids.get(e.entity_code) ?? []).sort(order);
      out.push({ ...e, depth, path: [...path, e.entity_code], children: children.map((c) => c.entity_code) });
      walk(children, depth + 1, [...path, e.entity_code]);
    }
  };
  walk(kids.get('') ?? [], 0, []);
  // 서로를 상위로 가리키는 잘못된 자료도 빠뜨리지 않는다
  for (const e of all) if (!seen.has(e.entity_code)) { seen.add(e.entity_code); out.push({ ...(e as Entity), depth: 0, path: [e.entity_code], children: [] }); }
  return out;
}

/** code와 그 아래 모든 법인 */
export function descendants(tree: EntityNode[], code: string): string[] {
  return tree.filter((e) => e.path.includes(code)).map((e) => e.entity_code);
}

/** 사용자가 볼 수 있는 법인 코드 */
export function allowedCodes(tree: EntityNode[], user: User): string[] {
  if (user.role === 'admin' || user.scope.includes('*')) return tree.map((e) => e.entity_code);
  const set = new Set(user.scope.flatMap((c) => descendants(tree, c)));
  return tree.filter((e) => set.has(e.entity_code)).map((e) => e.entity_code);
}

/** 화면에서 고른 범위를 볼 수 있는 법인으로 좁힌다. 볼 수 없는 범위를 고르면 막는다 */
export function resolveScope(tree: EntityNode[], user: User, scope: string | undefined | null): string[] {
  const allowed = allowedCodes(tree, user);
  if (!scope || scope === 'ALL') return allowed;
  const want = new Set(descendants(tree, scope));
  const hit = allowed.filter((c) => want.has(c));
  if (!hit.length) throw forbidden('이 법인의 자료를 볼 권한이 없습니다.');
  return hit;
}

export function scopeLabel(tree: EntityNode[], user: User, scope: string | undefined | null, groupName: string): string {
  if (!scope || scope === 'ALL') return allowedCodes(tree, user).length === tree.length ? `${groupName} 전체` : '담당 법인 전체';
  const e = tree.find((x) => x.entity_code === scope);
  if (!e) return scope;
  return e.children.length ? `${josa(e.entity_name, '과', '와')} 하위 법인` : e.entity_name;
}

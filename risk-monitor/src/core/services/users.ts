// 사용자 자료
import type { Db, Row } from '../db/types.ts';
import type { Role, User } from '../types.ts';

export const toUser = (r: Row): User => ({ id: String(r.id), login: String(r.login), name: String(r.name), title: r.title ? String(r.title) : undefined, role: r.role as Role, scope: JSON.parse(String(r.scope)) as string[], active: r.active === 1 });
export const findUser = (sys: Db, id: string): User | null => { const r = sys.get('SELECT * FROM users WHERE id = :id AND active = 1', { id }); return r ? toUser(r) : null; };
export const listUsers = (sys: Db): User[] => sys.all('SELECT * FROM users ORDER BY active DESC, created_at, rowid').map(toUser);
/** 이름 찾기용. 알림 담당자와 Pool 담당자 표시에 쓴다 */
export const userNames = (sys: Db): Map<string, string> => new Map(sys.all<{ id: string; name: string }>('SELECT id, name FROM users').map((r) => [r.id, r.name]));

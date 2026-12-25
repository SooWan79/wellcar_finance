// 사용자 목록과 역할마다 할 수 있는 일
import type { ReactNode } from 'react';
import type { UserRow } from '../../../core/api/contract.ts';
import { ACTION_LABEL, can as may } from '../../../core/auth/permissions.ts';
import type { Action } from '../../../core/auth/permissions.ts';
import { dateTimeKo, int, josa } from '../../../core/format.ts';
import { ROLE_LABEL } from '../../../core/types.ts';
import type { Role } from '../../../core/types.ts';
import { patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { useApi } from '../../lib/store.ts';
import { Btn, Fold, Icon, Load, PageHead, Sheet, Table, Tag } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';
import { ROLES } from './roles.ts';
import { UserDialog } from './user.tsx';

/** 볼 수 있는 법인을 이름으로. 상위 법인을 고르면 그 아래가 모두 보인다 */
export function useScopeText(): (u: { role: Role; scope: string[] }) => string {
  const { session, nameOf } = useSession();
  return (u) => {
    if (u.role === 'admin' || u.scope.some((c) => c === '*' || session.entities.find((e) => e.entity_code === c)?.parent_code === null)) return '모든 법인';
    if (!u.scope.length) return '정하지 않음';
    return u.scope.map((c) => { const under = session.entities.filter((e) => e.entity_code !== c && e.path.includes(c)).length; return under ? `${josa(nameOf(c), '과', '와')} 하위 ${under}곳` : nameOf(c); }).join(', ');
  };
}

function RoleTable() {
  const actions = Object.keys(ACTION_LABEL) as Action[];
  return (
    <div className="ad-roles"><table aria-label="역할마다 할 수 있는 일">
      <thead><tr><th scope="col">할 수 있는 일</th>{ROLES.map((r) => <th scope="col" key={r}>{ROLE_LABEL[r]}</th>)}</tr></thead>
      <tbody>{actions.map((a) => <tr key={a}><th scope="row">{ACTION_LABEL[a]}</th>{ROLES.map((r) => <td key={r}>{may(r, a) ? <Icon name="check" size={16} label="할 수 있음" /> : <span className="muted" aria-label="할 수 없음">-</span>}</td>)}</tr>)}</tbody>
    </table></div>
  );
}

export function UsersTab({ bar }: { bar: ReactNode }) {
  const { session } = useSession();
  const { q } = useRoute();
  const list = useApi<UserRow[]>('/api/users');
  const scopeText = useScopeText();
  const cols: Col<UserRow>[] = [
    { key: 'name', label: '이름', phone: 'title', render: (u) => <><strong className="ad-name">{u.name}</strong><small className="ad-sub">{u.login}</small></>, sort: (u) => u.name },
    { key: 'title', label: '직책', phone: 'hide', render: (u) => u.title || '-' },
    { key: 'role', label: '역할', render: (u) => ROLE_LABEL[u.role] },
    { key: 'scope', label: '볼 수 있는 법인', wrap: true, render: scopeText },
    { key: 'last', label: '마지막 로그인', phone: 'hide', render: (u) => (u.last_login_at ? <span className="num">{dateTimeKo(u.last_login_at, session.today)}</span> : <span className="muted">없음</span>), sort: (u) => u.last_login_at ?? null },
    { key: 'on', label: '사용', phone: 'side', render: (u) => (u.active ? <span className="muted">사용 중</span> : <Tag tone="red">중지</Tag>) },
  ];
  return (
    <Load q={list} lines={9}>{(users) => {
      const on = users.filter((u) => u.active);
      const admins = on.filter((u) => u.role === 'admin');
      const open = users.find((u) => u.id === q.get('user'));
      return (
        <>
          <PageHead title={`사용자 ${int(on.length)}명이 들어올 수 있습니다`} sub={admins.length === 1 ? `시스템 관리자는 ${admins[0].name} 한 명입니다. 자리를 비울 때를 위해 한 명 더 두기를 권합니다.` : `시스템 관리자는 ${int(admins.length)}명입니다.`} actions={<Btn kind="primary" icon="plus" onClick={() => patchQuery({ add: 1 })}>사용자 추가</Btn>} />
          {bar}
          <div className="stack">
            <Sheet flush><Table label="사용자 목록" rows={users} rowKey={(u) => u.id} cols={cols} active={open?.id} onRow={(u) => patchQuery({ user: u.id })} /></Sheet>
            <Sheet className="ad-plain"><Fold title="역할마다 할 수 있는 일"><RoleTable /></Fold></Sheet>
          </div>
          {(open || q.get('add')) && <UserDialog key={open?.id ?? 'new'} user={open ?? null} onClose={() => patchQuery({ user: null, add: null })} />}
        </>
      );
    }}</Load>
  );
}

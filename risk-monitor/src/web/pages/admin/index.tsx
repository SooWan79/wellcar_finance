// 관리. 사용자와 설정은 관리자가, 작업 기록은 감사와 리스크 관리자도 본다. 갈래는 주소에 있다(#admin?tab=)
import { patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { Tabs } from '../../ui/index.ts';
import { AuditTab } from './audit.tsx';
import { SettingsTab } from './settings.tsx';
import { UsersTab } from './users.tsx';
import './admin.css';

type Tab = 'users' | 'settings' | 'audit';
export default function Admin() {
  const { q } = useRoute();
  const { can } = useSession();
  const tabs = [...(can('user.manage') ? [{ value: 'users' as Tab, label: '사용자' }] : []), { value: 'settings' as Tab, label: '설정' }, { value: 'audit' as Tab, label: '작업 기록' }];
  // 관리자가 아니면 가장 자주 보는 작업 기록을 먼저 연다
  const tab = tabs.find((t) => t.value === q.get('tab'))?.value ?? (can('user.manage') ? 'users' : 'audit');
  const bar = <Tabs<Tab> label="관리 갈래" value={tab} options={tabs} onPick={(v) => patchQuery({ tab: v, q: null, page: null, user: null, add: null })} />;
  if (tab === 'users') return <UsersTab bar={bar} />;
  return tab === 'settings' ? <SettingsTab bar={bar} /> : <AuditTab bar={bar} />;
}

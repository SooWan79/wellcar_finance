// 데이터 연결. 목록(#connect), 새 연결(#connect?new=1), 연결 하나(#connect-번호), 표 맞추기(#connect-번호?view=map)
import type { ConnectorDetail } from '../../../core/api/contract.ts';
import { href, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { useApi } from '../../lib/store.ts';
import { Empty, LinkBtn, Load, PageHead, Sheet } from '../../ui/index.ts';
import { Detail } from './detail.tsx';
import { ConnectList } from './list.tsx';
import { MapPage } from './mapping.tsx';
import { Wizard } from './wizard.tsx';
import './connect.css';

function One({ id, map }: { id: string; map: boolean }) {
  const q = useApi<ConnectorDetail>(`/api/connectors/${encodeURIComponent(id)}`);
  // 다른 연결로 옮겨 가는 동안 앞 연결을 보이지 않는다
  const shown = q.data && q.data.connector.id !== id ? { ...q, data: undefined } : q;
  if (!shown.data && shown.error?.status === 404) return <><PageHead title="연결을 찾을 수 없습니다" back={{ href: href('connect'), label: '데이터 연결' }} /><Sheet><Empty icon="plug" title="지웠거나 볼 수 없는 법인의 연결입니다" action={<LinkBtn href={href('connect')}>연결 목록 보기</LinkBtn>} /></Sheet></>;
  return <Load q={shown} lines={9}>{(d) => (map ? <MapPage key={id} d={d} /> : <Detail key={id} d={d} reload={q.reload} />)}</Load>;
}

export default function Connect() {
  const { id, q } = useRoute();
  const { can } = useSession();
  if (id) return <One id={id} map={q.get('view') === 'map' && can('connector.sync')} />;
  if (q.get('new') && can('connector.edit')) return <Wizard />;
  return <ConnectList />;
}

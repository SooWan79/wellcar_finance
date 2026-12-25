// 리스크 알림. 목록은 #alerts, 한 건은 #alert-번호로 연다.
import { useRoute } from '../../lib/router.ts';
import { Detail } from './detail.tsx';
import { List } from './list.tsx';
import './alerts.css';

export default function Alerts() {
  const { page, id } = useRoute();
  return page === 'alert' && id ? <Detail id={id} /> : <List />;
}

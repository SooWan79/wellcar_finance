// 리스크 지표. #kri는 목록, #kri-<번호>는 상세
import { useRoute } from '../../lib/router.ts';
import { Detail } from './detail.tsx';
import { List } from './list.tsx';
import './kri.css';

export default function Kri() {
  const { id } = useRoute();
  return id ? <Detail key={id} id={id} /> : <List />;
}

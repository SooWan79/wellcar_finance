// 증빙 대사: 문서를 올리면 그 자리에서 읽고 원장과 견준다. 목록은 #docs, 한 건은 #doc-번호
import { useRoute } from '../../lib/router.ts';
import { Detail } from './detail.tsx';
import { job } from './job.ts';
import { List } from './list.tsx';
import { Reading } from './upload.tsx';
import './docs.css';

export default function Docs() {
  const { page, id } = useRoute();
  const j = job.use();
  if (page === 'doc' && id) return <Detail id={id} />;
  return j && !j.hidden ? <div className="dc"><Reading j={j} /></div> : <List />;
}

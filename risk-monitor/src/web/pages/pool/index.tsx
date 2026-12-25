// 회사별 리스크 Pool. #pool은 회사 목록, #pool-KR10은 한 회사. 볼 수 있는 회사가 하나면 바로 그 회사를 연다.
import { useEffect, useRef } from 'react';
import { go, href, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { Empty, LinkBtn } from '../../ui/index.ts';
import { Company } from './company.tsx';
import { Overview } from './overview.tsx';
import { ChangeHost } from './shared.tsx';
import './pool.css';

export default function Pool() {
  const { id } = useRoute();
  const { session, scope, entity } = useSession();
  const leaf = scope !== 'ALL' && !entity(scope)?.children.length ? scope : null;
  // 한 회사를 보다가 상단에서 다른 법인을 고르면 그 법인으로 옮긴다
  const last = useRef(scope);
  useEffect(() => {
    if (last.current === scope) return;
    last.current = scope;
    if (id && id !== scope) { if (leaf) go('pool', {}, leaf); else go('pool'); }
  }, [scope, id, leaf]);
  const code = id ?? leaf;
  return (
    <>
      {!code ? <Overview /> : entity(code) ? <Company key={code} code={code} alone={session.entities.length === 1 || !id} />
        : <Empty icon="lock" title="볼 수 없는 법인입니다" action={<LinkBtn href={href('pool')}>회사별 Pool 보기</LinkBtn>}>담당하는 법인이 아니거나 없는 법인입니다.</Empty>}
      <ChangeHost />
    </>
  );
}

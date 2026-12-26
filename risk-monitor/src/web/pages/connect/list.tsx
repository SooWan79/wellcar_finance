// 연결 목록. 살펴볼 연결을 까닭과 함께 먼저 보이고, 나머지는 표로 둔다.
import type { ConnectorKindMeta, ConnectorView } from '../../../core/api/contract.ts';
import { dateTimeKo, int, josa, whenKo } from '../../../core/format.ts';
import { go, href, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { useApi, usePhone } from '../../lib/store.ts';
import { Empty, Health, LinkBtn, Load, PageHead, Sheet, Table } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';
import { listHeadline, needsLook, scheduleText, worstFirst } from './data.ts';

function Look({ list }: { list: ConnectorView[] }) {
  const { session, can } = useSession();
  return (
    <Sheet title="먼저 살펴볼 연결">
      <ul className="cn-look">{worstFirst(list).map((c) => (
        <li key={c.id}>
          <Health value={c.status} />
          <div>
            <strong><a href={href('connect', {}, c.id)}>{c.name}</a><small>{c.short_name}</small></strong>
            <p>{(c.status !== '미확인' && c.message) || (c.mapped ? `아직 자료를 받지 않았습니다.${can('connector.sync') ? " '첫 수집'을 눌러 받아 주세요." : ''}` : '표를 아직 맞추지 않아 자료를 받을 수 없습니다.')}{c.last_sync_at && c.status === '오류' && ` 지금 보는 자료는 ${dateTimeKo(c.last_sync_at, session.today)}에 받은 것입니다.`}</p>
          </div>
          {c.mapped > 0 && can('connector.sync') ? <LinkBtn icon="refresh" href={href('connect', { sync: 1 }, c.id)}>{c.last_sync_at ? '다시 수집' : '첫 수집'}</LinkBtn> : !c.mapped && can('connector.edit') ? <LinkBtn icon="table" href={href('connect', { view: 'map' }, c.id)}>표 맞추기</LinkBtn> : null}
        </li>
      ))}</ul>
    </Sheet>
  );
}

export function ConnectList() {
  const { session, scope, can, nameOf } = useSession();
  const { q: params } = useRoute();
  const phone = usePhone();
  const only = params.get('entity');
  const q = useApi<{ items: ConnectorView[]; kinds: ConnectorKindMeta[] }>(`/api/connectors?scope=${encodeURIComponent(only ?? scope)}`);
  const sync = can('connector.sync');
  const add = (entity?: string) => href('connect', { new: 1, entity });
  return (
    <Load q={q} lines={9}>{({ items }) => {
      const list = only ? items.filter((c) => c.entity_code === only) : items;
      const look = list.filter(needsLook);
      const rest = list.filter((c) => !needsLook(c));
      const target = session.entities.filter((e) => (only ? e.entity_code === only : scope === 'ALL' || e.path.includes(scope)) && e.status !== '중단');
      const bare = target.filter((e) => !items.some((c) => c.entity_code === e.entity_code));
      const last = list.map((c) => c.last_sync_at ?? '').sort().at(-1);
      const cols: Col<ConnectorView>[] = [
        { key: 'ent', label: '법인', phone: 'hide', render: (c) => c.short_name, sort: (c) => c.short_name },
        { key: 'name', label: '연결', phone: 'title', render: (c) => <><strong className="cn-strong">{c.name}</strong>{phone && <small className="cn-under">{c.short_name}</small>}</> },
        { key: 'kind', label: '종류', phone: 'hide', render: (c) => c.kind_label },
        ...(sync ? [{ key: 'at', label: '주소', phone: 'hide', render: (c) => <span className="clip cn-at" title={c.endpoint}>{c.endpoint}</span> } as Col<ConnectorView>] : []),
        { key: 'status', label: '상태', phone: 'side', render: (c) => <Health value={c.status} title={c.message ?? undefined} /> },
        { key: 'last', label: '마지막 수집', render: (c) => <span className="num">{c.last_sync_at ? dateTimeKo(c.last_sync_at, session.today) : '아직 없음'}</span>, sort: (c) => c.last_sync_at },
        { key: 'next', label: '다음 예정', wide: true, phone: 'hide', render: (c) => <span className="num muted">{c.next_sync_at ? whenKo(c.next_sync_at, session.today) : scheduleText(c.schedule)}</span> },
        { key: 'mapped', label: '받는 표', align: 'right', phone: 'hide', render: (c) => `${int(c.mapped)}개` },
        { key: 'rows', label: '행 수', align: 'right', render: (c) => int(c.rows), sort: (c) => c.rows },
      ];
      const title = list.length ? listHeadline(list) : only || target.length === 1 ? `${josa(nameOf(only ?? target[0]?.entity_code), '은', '는')} 아직 연결한 자료가 없습니다` : '아직 연결한 자료가 없습니다';
      return (
        <>
          <PageHead back={only ? { href: href('connect'), label: '모든 연결 보기' } : undefined} title={title}
            sub={!list.length ? undefined : look.length ? (rest.length ? `나머지 ${int(rest.length)}개는 정상입니다.` : undefined) : last ? `${dateTimeKo(last, session.today)}에 마지막으로 받았습니다.` : undefined}
            actions={can('connector.edit') && <LinkBtn kind="primary" icon="plus" href={add(only ?? undefined)}>새 연결</LinkBtn>} />
          <div className="stack">
            {look.length > 0 && <Look list={look} />}
            {rest.length > 0 && <Sheet flush title={look.length ? '정상 연결' : undefined}><Table label="연결 목록" rows={rest} rowKey={(c) => c.id} name={(c) => `${c.name}, ${c.short_name}`} cols={cols} onRow={(c) => go('connect', {}, c.id)} /></Sheet>}
            {!list.length && <Sheet><Empty icon="plug" title="회계, 구매, 카드 자료를 연결하면 점검할 수 있습니다" action={can('connector.edit') && <LinkBtn href={add(only ?? target[0]?.entity_code)}>자료 연결하기</LinkBtn>}>{can('connector.edit') ? 'DB에 바로 접속하거나 REST 주소, 엑셀과 CSV 파일로 받을 수 있습니다.' : '연결은 시스템 관리자가 만듭니다.'}</Empty></Sheet>}
            {list.length > 0 && bare.length > 0 && <Sheet className="cn-bare"><p>{bare.length > 3 ? `${bare.slice(0, 3).map((e) => e.short_name).join(', ')} 외 ${bare.length - 3}곳은` : josa(bare.map((e) => e.short_name).join(', '), '은', '는')} 아직 연결한 자료가 없습니다.</p>{can('connector.edit') && <LinkBtn size="sm" href={add(bare[0].entity_code)}>{bare[0].short_name} 자료 연결하기</LinkBtn>}</Sheet>}
          </div>
        </>
      );
    }}</Load>
  );
}

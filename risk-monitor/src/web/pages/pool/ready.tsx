// 점검에 필요한 자료가 들어와 있는지
import type { PoolView } from '../../../core/api/contract.ts';
import { dateKo, int, monthKo } from '../../../core/format.ts';
import { href } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { Fold, Health, LinkBtn, Notice, Sheet, Table } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';

type Row = PoolView['readiness'][number];
const lacking = (v: PoolView): Row[] => v.readiness.filter((r) => !(r.ready ?? r.rows > 0));

/** 자료가 빠져 있을 때만 화면 위에 보인다 */
export function ReadyNotice({ v }: { v: PoolView }) {
  const { can } = useSession();
  const none = lacking(v);
  if (!none.length || !v.summary.total) return null;
  const list = none.slice(0, 4).map((r) => r.label).join(', ') + (none.length > 4 ? ` 외 ${none.length - 4}가지` : '');
  return <Notice tone="warn" action={<LinkBtn size="sm" href={href('connect')} icon="plug">{can('connector.edit') ? '데이터 연결하기' : '데이터 연결 보기'}</LinkBtn>}>{none.length === v.readiness.length ? `점검에 필요한 자료 ${int(none.length)}가지가 아직 하나도 들어오지 않았습니다. 자료를 연결해야 지표가 돌기 시작합니다.` : `점검에 필요한 자료 ${int(none.length)}가지가 아직 없어 ${v.items.some((x) => x.indicators.some((i) => i.ready && i.enabled)) ? '일부 지표가 돌지 않습니다' : '지표가 하나도 돌지 않습니다'}. ${list}입니다.`}</Notice>;
}
export function Ready({ v }: { v: PoolView }) {
  const { session } = useSession();
  if (!v.readiness.length) return null;
  const none = lacking(v);
  const last = v.readiness.map((r) => r.last ?? '').filter((d) => d.length === 10).sort().at(-1);
  const day = (d: string | null) => (!d ? <span className="muted">날짜가 없는 목록</span> : d.length === 7 ? monthKo(d) : dateKo(d, session.today));
  const cols: Col<Row>[] = [
    { key: 'label', label: '자료', phone: 'title', render: (r) => <strong>{r.label}</strong> },
    { key: 'ok', label: '상태', phone: 'side', render: (r) => (none.includes(r) ? <Health value="없음" /> : <Health value="정상" />) },
    { key: 'last', label: '마지막 날짜', render: (r) => (none.includes(r) ? <span className="muted">들어온 자료 없음</span> : day(r.last)) },
    { key: 'rows', label: '쌓인 자료', align: 'right', render: (r) => `${int(r.rows)}건` },
    { key: 'needed', label: '이 자료를 쓰는 지표', align: 'right', render: (r) => `${int(r.needed)}개` },
  ];
  return (
    <Sheet className="pl-ready" title={none.length ? `점검에 필요한 자료 ${int(v.readiness.length)}가지 가운데 ${int(none.length)}가지가 없습니다` : `점검에 필요한 자료 ${int(v.readiness.length)}가지가 모두 들어와 있습니다`} sub={last ? `가장 최근 자료는 ${dateKo(last, session.today)}의 것입니다.` : undefined} actions={<a href={href('connect')}>데이터 연결 보기</a>}>
      <Fold title="자료별로 보기" count={v.readiness.length} open={none.length > 0}><Table label="점검에 필요한 자료" dense rows={[...v.readiness].sort((a, b) => Number(none.includes(b)) - Number(none.includes(a)) || b.needed - a.needed)} rowKey={(r) => r.table} cols={cols} /></Fold>
    </Sheet>
  );
}

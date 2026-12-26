// 올린 증빙 목록. 지금 자료에서 센 사실로 시작하고, 그 아래에서 바로 올린다.
import { useEffect, useState } from 'react';
import type { DocItem, DocStatus, Page } from '../../../core/api/contract.ts';
import { dateTimeKo, int, josa, won } from '../../../core/format.ts';
import { toPage, useInPage, usePage } from '../../lib/pages.ts';
import { href, patchQuery, go, useRoute } from '../../lib/router.ts';
import { useScoped, useSession } from '../../lib/session.tsx';
import { onStartOver, usePhone, useSettled } from '../../lib/store.ts';
import { Btn, Circle, Empty, Fail, LinkBtn, Load, PageHead, Pager, SearchBox, Select, Sheet, Skeleton, Table, Tabs, Tag } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';
import { useWaiting } from '../entities/start.tsx';
import { job } from './job.ts';
import { STATUS, STATUSES } from './text.ts';
import { UploadArea, kindOptions } from './upload.tsx';

const SIZE = 20;
/** 상세에서 돌아올 목록의 조건과 마지막으로 연 문서 */
export const trail = { hash: 'docs', last: null as string | null };
onStartOver(() => { Object.assign(trail, { hash: 'docs', last: null }); });
export const StatusOf = ({ value }: { value: DocStatus }) => <Tag tone={STATUS[value].tone}>{STATUS[value].label}</Tag>;

type Counts = Partial<Record<DocStatus, number>> & { all: number };
/** 상태마다 몇 건인지. 목록 API가 세어 주지 않아 한 건씩만 청해 전체 수를 읽는다 */
function useCounts(): { counts: Counts | null; error: Error | null; retry: () => void } {
  const all = STATUSES.map((status) => useScoped<Page<DocItem>>('/api/docs', { status, size: 1 }));
  const bad = all.find((x) => x.error && !x.data);
  if (all.some((x) => !x.data)) return { counts: null, error: bad?.error ?? null, retry: () => all.forEach((x) => x.reload()) };
  const n = all.map((x) => x.data!.total);
  return { counts: { ...Object.fromEntries(STATUSES.map((s, i) => [s, n[i]])), all: n.reduce((a, b) => a + b, 0) }, error: null, retry: () => {} };
}

function Lead({ c, preparing }: { c: Counts; preparing: boolean }) {
  const { scope, scopeLabel, can } = useSession();
  const [off, look, none, unread] = [c.불일치 ?? 0, c['확인 필요'] ?? 0, c['원장 없음'] ?? 0, c.실패 ?? 0];
  const where = scope === 'ALL' ? '올린 증빙' : `${scopeLabel}의 증빙`;
  // 가장 급한 것은 제목으로, 나머지는 그 아래 한 줄로 말한다
  const left = [look && off && `항목은 맞지만 살펴볼 것이 ${int(look)}건`, none && (off || look) && `원장에서 찾지 못한 것이 ${int(none)}건`, unread && (off || look || none) && `읽지 못한 것이 ${int(unread)}건`].filter(Boolean).join(', ');
  const title = !c.all ? (preparing ? `${scopeLabel}에는 견줄 원장 자료가 아직 없습니다` : can('doc.act') ? '영수증이나 송장을 올리면 그 자리에서 원장과 견줍니다' : `${where}이 아직 없습니다`)
    : off ? <>{where} {int(c.all)}건 가운데 <Circle>{int(off)}건</Circle>이 원장과 맞지 않습니다</>
    : look ? <>{where} {int(c.all)}건 가운데 <Circle>{int(look)}건</Circle>은 항목은 맞지만 살펴볼 것이 있습니다</>
    : none ? <>{where} {int(c.all)}건 가운데 <Circle>{int(none)}건</Circle>을 원장에서 찾지 못했습니다</>
    : unread ? <>{where} {int(c.all)}건 가운데 <Circle>{int(unread)}건</Circle>을 읽지 못했습니다</>
    : `${where} ${int(c.all)}건이 모두 원장과 맞거나 확인을 마쳤습니다`;
  return <PageHead title={title} sub={left ? `${left} 더 있습니다.` : undefined} />;
}

const partyOf = (d: DocItem): string => d.party ?? (d.kind === 'unknown' ? '알아보지 못한 문서' : d.kind_label);
const what = (d: DocItem): string => (d.kind === 'unknown' ? d.name : `${d.kind_label}, ${d.name}`);

function useCols(): Col<DocItem>[] {
  const { session, entity, scope } = useSession();
  const phone = usePhone();
  const single = scope !== 'ALL' && !entity(scope)?.children.length;
  const name = (d: DocItem) => <a href={href('doc', {}, d.id)} tabIndex={-1}>{partyOf(d)}</a>;
  const amount = (d: DocItem) => (d.amount_krw == null ? null : <b className="num">{d.amount_krw < 1_000_000 ? `${int(d.amount_krw)}원` : won(d.amount_krw)}</b>);
  const todo = (d: DocItem) => (d.mismatches ? <span className={d.status === '확인 완료' ? 'num' : 'num red'}>{int(d.mismatches)}가지</span> : d.status === '원장 없음' ? '거래 찾기' : d.status === '실패' ? '값 적기' : null);
  const none = <span className="muted">-</span>;
  if (phone) return [{ key: 'doc', label: '문서', phone: 'title', render: (d) => (
    <span className="dc-card">
      <span><StatusOf value={d.status} />{d.status !== '확인 완료' && todo(d) && <small>{d.mismatches ? '확인할 것 ' : ''}{todo(d)}</small>}<small>{dateTimeKo(d.uploaded_at, session.today)}</small></span>
      <span>{name(d)}{amount(d)}</span>
      <span><small className="clip">{what(d)}</small><small>{[!single && d.short_name, d.uploaded_by].filter(Boolean).join(', ')}</small></span>
    </span>
  ) }];
  const cols: (Col<DocItem> | false)[] = [
    { key: 'status', label: '결과', width: 92, render: (d) => <StatusOf value={d.status} /> },
    { key: 'doc', label: '문서', phone: 'title', wrap: true, render: (d) => <span className="dc-two">{name(d)}<small>{what(d)}</small></span> },
    { key: 'amount', label: '금액', align: 'right', render: (d) => amount(d) ?? none },
    { key: 'off', label: '확인할 것', align: 'right', render: (d) => todo(d) ?? none },
    !single && { key: 'entity', label: '법인', render: (d) => d.short_name ?? <span className="muted">정하지 않음</span> },
    { key: 'who', label: '올린 사람', render: (d) => <span className="dc-two"><span>{d.uploaded_by}</span><small>{dateTimeKo(d.uploaded_at, session.today)}</small></span> },
    { key: 'alert', label: '알림', render: (d) => (d.alert_id ? <a href={href('alert', {}, d.alert_id)}>{d.alert_id}</a> : none) },
  ];
  return cols.filter((c): c is Col<DocItem> => !!c);
}

export function List() {
  const { raw, q } = useRoute();
  const { can, scope, scopeLabel } = useSession();
  const preparing = useWaiting([scope])[0]?.rows === 0;
  const { counts, error, retry } = useCounts();
  const [status, kind, word] = [q.get('status') ?? '', q.get('kind') ?? '', q.get('q') ?? ''];
  const page = usePage();
  const list = useInPage(useScoped<Page<DocItem>>('/api/docs', { status, kind, q: word, page, size: SIZE }));
  const cols = useCols();
  const j = job.use();
  useEffect(() => { if (!q.get('shoot')) trail.hash = raw || 'docs'; }, [raw]);

  // 글자를 칠 때마다 묻지 않고 멈추면 한 번 찾는다
  const [text, setText] = useState(word);
  const settled = useSettled(text);
  useEffect(() => { if (settled.trim() !== word) patchQuery({ q: settled.trim() || null, page: null }); }, [settled]);
  useEffect(() => { setText((t) => (t.trim() === word ? t : word)); }, [word]);

  if (!counts) return error ? <Fail error={error} retry={retry} /> : <Skeleton lines={9} />;
  const act = can('doc.act');
  const narrowed = !!kind || !!word;
  const tabs = [{ value: '', label: '모두', count: narrowed ? undefined : counts.all }, ...STATUSES.filter((s) => (counts[s] ?? 0) > 0 || s === status).map((s) => ({ value: s as string, label: STATUS[s].label, count: narrowed ? undefined : counts[s] ?? 0 }))];
  return (
    <div className="dc">
      <div className="dc-first"><Lead c={counts} preparing={preparing} /></div>
      {j && <p className="notice dc-busy" role="status"><span className="spin" /><span>{j.name} 파일을 읽고 있습니다. {j.stages.at(-1)}</span></p>}
      {preparing && counts.all > 0 && <div className="notice notice-warn"><div>{josa(scopeLabel, '은', '는')} 원장 자료를 아직 연결하지 않아 증빙을 올려도 견줄 거래가 없습니다.</div><a href={href('connect')}>데이터 연결 보기</a></div>}
      {act && !preparing && <UploadArea />}
      {counts.all > 0 ? (
        <Sheet className="dc-list">
          <Tabs label="대사 결과" value={status} options={tabs} onPick={(v) => patchQuery({ status: v || null, page: null })} />
          <div className="dc-bar">
            <SearchBox value={text} onChange={setText} placeholder="거래처, 파일, 번호 찾기" />
            <Select aria-label="문서 종류" value={kind} onPick={(v) => patchQuery({ kind: v || null, page: null })} options={[{ value: '', label: '모든 종류' }, ...kindOptions]} />
          </div>
          <Load q={list} lines={6}>{(d) => (
            <>
              <Table<DocItem> label="올린 증빙" rows={d.rows} rowKey={(x) => x.id} name={(x) => `${partyOf(x)} ${what(x)}`} cols={cols} active={trail.last} onRow={(x) => go('doc', {}, x.id)}
                empty={<Empty title="조건에 맞는 증빙이 없습니다" action={<Btn onClick={() => { setText(''); patchQuery({ status: null, kind: null, q: null, page: null }); }}>조건 모두 지우기</Btn>} />} />
              <Pager page={d.page} size={d.size} total={d.total} onPage={toPage} />
            </>
          )}</Load>
        </Sheet>
      ) : preparing ? <Sheet><Empty icon="plug" title="원장 자료를 연결하면 증빙과 견줄 수 있습니다" action={<LinkBtn href={href('connect')}>데이터 연결 보기</LinkBtn>}>자료를 연결하기 전에는 올려도 비교할 거래가 없습니다.</Empty></Sheet>
        : !act && <Sheet><Empty icon="receipt" title="올라온 증빙이 없습니다">계열사 담당자가 증빙을 올리면 여기에서 결과를 볼 수 있습니다.</Empty></Sheet>}
    </div>
  );
}

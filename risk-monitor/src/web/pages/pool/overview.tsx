// 회사별 Pool 한눈에 보기. 법인 나무 순서 그대로 줄을 세운다.
import type { CSSProperties } from 'react';
import type { PoolSummary } from '../../../core/api/contract.ts';
import { dateKo, int } from '../../../core/format.ts';
import { go, href } from '../../lib/router.ts';
import { usePhone } from '../../lib/store.ts';
import { useScoped, useSession } from '../../lib/session.tsx';
import { Circle, Empty, LinkBtn, Load, PageHead, Sheet, Table } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';
import { industryName } from './shared.tsx';

function Lead({ rows }: { rows: PoolSummary[] }) {
  const live = rows.filter((r) => r.total);
  const high = live.reduce((n, r) => n + r.high, 0);
  const manual = live.reduce((n, r) => n + r.manual, 0);
  const waiting = live.reduce((n, r) => n + r.waiting, 0);
  const top = live.reduce<PoolSummary | null>((a, b) => (b.high > (a?.high ?? 0) ? b : a), null);
  const same = live.filter((r) => r.high === top?.high).length;
  const empty = rows.filter((r) => !r.total && r.status !== '중단');
  if (!live.length) return <PageHead title="아직 리스크를 담은 법인이 없습니다" sub="법인을 골라 추천으로 시작해 주세요. 담은 리스크의 지표만 그 회사에서 돕니다." />;
  const sub = [`사람이 직접 평가해야 하는 리스크가 ${int(manual)}개 있습니다.`, waiting ? `지표가 이어진 ${int(waiting)}개는 자료를 연결${live.some((r) => r.waiting && r.status !== '운영') ? '하고 운영을 시작' : ''}하면 저절로 점검합니다.` : '', empty.length ? `${empty.map((r) => r.short_name).join(', ')}의 Pool은 아직 비어 있습니다.` : ''].filter(Boolean).join(' ');
  return <PageHead title={top ? <>위험 단계인 리스크가 {int(high)}개이고, {live.length === 1 ? <><Circle>{top.short_name}</Circle>에 모두 있습니다</> : same > 1 ? <>가장 많은 회사는 <Circle>{int(top.high)}개</Circle>씩인 {int(same)}곳입니다</> : <>가장 많은 곳은 <Circle>{top.short_name} {int(top.high)}개</Circle>입니다</>}</> : '위험 단계인 리스크가 있는 회사가 없습니다'} sub={sub} />;
}

export function Overview() {
  const q = useScoped<PoolSummary[]>('/api/pool');
  const { session, entity, can } = useSession();
  const phone = usePhone();
  return (
    <Load q={q} lines={12}>{(rows) => {
      if (!rows.length) return <Sheet><Empty icon="pool" title="회사를 먼저 등록해 주세요" action={can('entity.edit') && <LinkBtn kind="primary" href={href('entities', { new: 1 })}>법인 등록하기</LinkBtn>}>{can('entity.edit') ? '법인을 등록하면 업종과 나라에 맞는 리스크를 추천해 드립니다.' : '법인은 관리자나 리스크 관리 담당자가 등록합니다. 등록하면 여기에 나옵니다.'}</Empty></Sheet>;
      const depth = Math.min(...rows.map((r) => entity(r.entity_code)?.depth ?? 0));
      // 휴대폰에서는 카드 전체가 누르는 칸이라 안쪽 숫자를 따로 누르게 하지 않는다
      const link = (to: string, text: string, className?: string) => (phone ? <span className={className}>{text}</span> : <a className={className} href={to}>{text}</a>);
      const start = (r: PoolSummary) => (r.status === '중단' ? null : can('pool.edit') ? <LinkBtn size="sm" kind="primary" href={href('pool', { add: 'recommend' }, r.entity_code)}>추천으로 시작하기</LinkBtn> : <span className="muted">아직 시작하지 않음</span>);
      const none = <span className="muted">없음</span>;
      const cols: Col<PoolSummary>[] = [
        { key: 'name', label: '법인', phone: 'title', render: (r) => <span className="pl-two pl-tree" style={{ '--d': (entity(r.entity_code)?.depth ?? depth) - depth } as CSSProperties}><strong>{r.short_name}</strong><small>{industryName(r.industry as never)}{r.entity_type === 'OVERSEAS' && entity(r.entity_code)?.country_name ? `, ${entity(r.entity_code)?.country_name}` : ''}</small></span> },
        { key: 'high', label: '위험 단계', align: 'right', phone: 'side', sort: (r) => r.high, render: (r) => (r.high ? link(href('pool', { level: 3 }, r.entity_code), `${phone ? '위험 ' : ''}${int(r.high)}개`, 'pl-high') : r.total ? <span className="muted">{phone ? '위험 없음' : '없음'}</span> : phone ? start(r) : '') },
        { key: 'total', label: '담은 리스크', align: 'right', sort: (r) => r.total, render: (r) => (r.total ? `${int(r.total)}개` : none) },
        { key: 'auto', label: '지표로 점검', align: 'right', sort: (r) => (r.total ? r.auto / r.total : null), render: (r) => (r.total ? <span className="pl-share"><i aria-hidden="true"><b style={{ width: `${(r.auto / r.total) * 100}%` }} /></i>{int(r.auto)}개</span> : none) },
        ...(rows.some((r) => r.waiting) ? [{ key: 'waiting', label: '점검 대기', wide: true, align: 'right' as const, sort: (r: PoolSummary) => r.waiting, render: (r: PoolSummary) => (r.waiting ? link(href('pool', { way: 'waiting' }, r.entity_code), `${int(r.waiting)}개`) : none) }] : []),
        { key: 'manual', label: '사람이 평가', wide: true, align: 'right', sort: (r) => r.manual, render: (r) => (r.manual ? link(href('pool', { way: 'manual' }, r.entity_code), `${int(r.manual)}개`) : none) },
        { key: 'open', label: '열린 알림', align: 'right', sort: (r) => r.open, render: (r) => (r.open ? link(href('alerts', { status: 'open', entity: r.entity_code }), `${int(r.open)}건`) : none) },
        { key: 'at', label: '마지막으로 바꾼 때', align: 'right', sort: (r) => r.updated_at, render: (r) => (!r.total && !phone && start(r)) || <span className="muted">{r.updated_at ? dateKo(r.updated_at, session.today) : '바꾼 적 없음'}</span> },
      ];
      return (
        <>
          <Lead rows={rows} />
          <Sheet flush title={`법인 ${int(rows.length)}곳의 Pool`} sub="법인을 누르면 담은 리스크를 보고 고칠 수 있습니다." actions={<LinkBtn href={href('library')} icon="books">라이브러리 보기</LinkBtn>}>
            <div className="pl-over"><Table label="회사별 리스크 Pool" rows={rows} rowKey={(r) => r.entity_code} cols={cols} onRow={(r) => go('pool', {}, r.entity_code)} empty={<Empty title="볼 수 있는 회사가 없습니다" />} /></div>
          </Sheet>
        </>
      );
    }}</Load>
  );
}

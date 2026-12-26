// 법인카드. 이 달에 확인할 사용과 그 까닭으로 시작한다. 까닭, 업종, 시간을 누르면 목록이 그 자리에서 좁혀진다.
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { CardSummary } from '../../../core/api/contract.ts';
import { dateKo, int, josa, monthKo, pct, won } from '../../../core/format.ts';
import { href, patchQuery, useRoute } from '../../lib/router.ts';
import { useScoped, useSession } from '../../lib/session.tsx';
import { usePhone } from '../../lib/store.ts';
import { Btn, Circle, Columns, HBars, HeatGrid, LinkBtn, Load, Notice, PageHead, Segment, Select, Sheet, Table, Tag } from '../../ui/index.ts';
import { List } from './list.tsx';
import { PersonDialog } from './person.tsx';
import { DAYS, monthName, narrow, openPerson, showList, team, who } from './text.ts';
import './cards.css';

type Person = CardSummary['topPeople'][number];
const NIGHT = (h: number): boolean => h >= 22 || h < 6;
/** 한 사람에게 이만큼 몰리면 첫 문장에 적는다 */
const CROWD = 3;

function compare(d: CardSummary, today: string): string | null {
  if (!d.prevAmount) return null;
  const now = d.month === today.slice(0, 7);
  const gap = ((d.amount - d.prevAmount) / d.prevAmount) * 100;
  const base = now ? '지난달 같은 때' : '그 앞 달';
  return Math.abs(gap) < 1 ? `${base}와 비슷합니다` : `${base}보다 ${pct(Math.abs(gap), 0)} ${gap > 0 ? '많습니다' : '적습니다'}`;
}

/** 고른 달은 이번 달이어도 주소에 적는다. 비워 두면 서버가 볼 것이 쌓인 달을 고른다 */
const toMonth = (month: string): void => patchQuery({ month, page: null, weekday: null, hour: null, category: null, merchant: null, emp: null, flag: null });

function Head({ d }: { d: CardSummary }) {
  const { session } = useSession();
  const m = monthName(d.month, session.today);
  const [top, crowd, kri] = [d.rules[0], d.flaggedPeople?.[0], d.basis === 'kri'];
  const title = !d.count ? `${m}에는 카드 사용 기록이 없습니다`
    : !d.flagged.count ? `${m} 카드 사용 ${int(d.count)}건에서 확인할 건을 찾지 못했습니다`
    : <>{m} 카드 사용 {int(d.count)}건 가운데 <Circle>{int(d.flagged.count)}건</Circle>{kri ? '이 기준에 걸렸습니다' : '에 알림이 있습니다'}</>;
  const vs = compare(d, session.today);
  return (
    <PageHead title={title}
      sub={d.count ? (
        <span className="cd-sub">
          {top && <span>{`${josa(top.name, '이', '가')} ${int(top.count)}건으로 가장 많${crowd && crowd.flagged >= CROWD ? `고, ${team(crowd)} ${who(crowd)}의 사용에 ${int(crowd.flagged)}건이 몰려 있습니다.` : '습니다.'}`}{!!d.flagged.open && ` 아직 닫지 않은 건은 ${int(d.flagged.open)}건입니다.`}</span>}
          <span>{`${int(d.people)}명이 ${josa(won(d.amount), '을', '를')} 썼${vs ? `고, ${vs}.` : '습니다.'}`}{d.unsettled.count > 0 && ` 정산이 끝나지 않은 사용이 ${int(d.unsettled.count)}건(${won(d.unsettled.amount)}) 있습니다.`}</span>
        </span>
      ) : '카드사 자료를 받았는지 확인하거나 다른 달을 골라 주세요.'}
      actions={<><Select aria-label="볼 달" value={d.month} onPick={toMonth} options={d.months.map((x) => ({ value: x, label: monthKo(x) }))} />{!d.count && <LinkBtn href={href('connect')} icon="plug">데이터 연결</LinkBtn>}</>} />
  );
}

/** 달 초에는 이번 달에 볼 것이 거의 없어 앞 달을 먼저 연다. 어느 달을 보고 있는지와 이번 달로 가는 길을 적는다 */
function Early({ now, month }: { now: NonNullable<CardSummary['insteadOf']>; month: string }) {
  const { session } = useSession();
  const [m, shown] = [now.month, month].map((x) => monthName(x, session.today));
  return <Notice action={<Btn size="sm" onClick={() => toMonth(now.month)}>{m} 보기</Btn>}>{m} 사용은 아직 {now.count ? `${int(now.count)}건이라` : '없어'} {josa(shown, '을', '를')} 먼저 보여 드립니다.</Notice>;
}

/** 걸린 까닭과 업종. 누르면 목록의 조건이 되고, 다시 누르면 풀린다 */
function Facets({ d }: { d: CardSummary }) {
  const { q } = useRoute();
  const [flag, category] = [q.get('flag'), q.get('category')];
  return (
    <div className="stack cd-facets">
      <Sheet className="cd-why-list" title="걸린 까닭" sub={d.basis === 'kri' ? '지표별 월 건수입니다.' : '누르면 그 건만 모아 봅니다.'} actions={<a href={href('kri', { process: 'CRD' })}>기준 보기</a>}>
        {d.rules.length ? <HBars label="걸린 까닭별 건수" format="int" rows={d.rules.map((r) => ({
          key: r.id, value: r.count, on: flag === r.id, title: `${r.name}, 관련 금액 ${won(r.amount)}`,
          label: <>{r.name}{r.source === 'AI' && <Tag tone="blue">AI</Tag>}</>,
          onClick: d.basis === 'kri' ? undefined : () => { narrow({ flag: flag === r.id ? null : r.id }); showList(); },
        }))} /> : <p className="none">이 달에는 기준에 걸린 사용이 없습니다.</p>}
      </Sheet>
      {d.categories.length > 0 && (
        <Sheet className="cd-cats" title="업종별 사용액">
          <HBars label="업종별 사용액" format="krw" rows={d.categories.map((c) => ({
            key: c.category, label: c.category, value: c.amount, on: category === c.category, sub: `${int(c.count)}건${c.flagged ? `, 알림 ${int(c.flagged)}건` : ''}`,
            onClick: () => { narrow(category === c.category ? { category: null } : { category: c.category, ...(c.flagged ? {} : { flag: 'all' }) }); showList(); },
          }))} />
        </Sheet>
      )}
    </div>
  );
}

function Hours({ d }: { d: CardSummary }) {
  const phone = usePhone();
  let [night, weekend] = [0, 0];
  d.hours.forEach((row, w) => row.forEach((c, h) => { if (NIGHT(h)) night += c.count; if (w > 4) weekend += c.count; }));
  // 휴대폰에서는 스물네 칸이 너무 좁다. 세 시간씩 묶어 보여만 준다
  const step = phone ? 3 : 1;
  const cols = Array.from({ length: 24 / step }, (_, i) => (phone ? `${i * step}~${i * step + step}시` : `${i}시`));
  const at = (w: number, c: number, key: 'count' | 'flagged'): number => d.hours[w].slice(c * step, c * step + step).reduce((s, x) => s + x[key], 0);
  if (d.untimed === d.count) return <Sheet title="쓴 시각을 알 수 없습니다"><p className="none">받은 카드 자료에 날짜만 있어 요일과 시간대를 나누지 않았습니다. 원천에 승인 시각이 있으면 데이터 연결에서 이어 주세요.</p></Sheet>;
  return (
    <Sheet title={night || weekend ? `밤 10시부터 새벽 6시 사이에 ${int(night)}건, 주말에 ${int(weekend)}건을 썼습니다` : '밤 10시 이후와 주말에는 쓰지 않았습니다'} sub={`색이 짙을수록 많이 썼고, 빨간 점은 알림이 있는 때입니다.${phone ? '' : ' 칸을 누르면 그때 쓴 건을 봅니다.'}${d.untimed ? ` 시각이 없는 사용 ${int(d.untimed)}건은 뺐습니다.` : ''}`}>
      <HeatGrid label="요일과 시간별 카드 사용" rows={DAYS} cols={cols} unit="건" format="int" values={d.hours.map((_, w) => cols.map((__, c) => at(w, c, 'count')))} mark={(w, c) => at(w, c, 'flagged')}
        onPick={phone ? undefined : (w, h) => { if (!d.hours[w][h].count) return; narrow({ weekday: w, hour: h, flag: d.hours[w][h].flagged ? null : 'all' }); showList(); }} />
    </Sheet>
  );
}

/** 휴대폰에서는 앞의 몇 줄만 보이고 나머지는 눌러서 편다 */
function useShort<T>(rows: T[], n = 5): [T[], ReactNode] {
  const phone = usePhone();
  const [all, setAll] = useState(false);
  const cut = phone && !all && rows.length > n + 1;
  return [cut ? rows.slice(0, n) : rows, cut && <Btn size="sm" onClick={() => setAll(true)}>나머지 {int(rows.length - n)}줄 더 보기</Btn>];
}

function People({ d }: { d: CardSummary }) {
  const crowd = d.flaggedPeople;
  const [by, setBy] = useState<'flag' | 'amount'>('flag');
  // 알림이 있는 사람이 없는 달에는 금액으로 세운다
  const flagged = by === 'flag' && crowd.length > 0;
  const [rows, more] = useShort(flagged ? crowd : d.topPeople);
  return (
    <Sheet title={flagged ? '알림이 많은 사람' : '많이 쓴 사람'} sub="누르면 같은 일을 하는 동료와 견준 내역이 열립니다." actions={crowd.length > 0 && <Segment label="줄 세우는 기준" value={by} onPick={setBy} options={[{ value: 'flag', label: '알림' }, { value: 'amount', label: '금액' }]} />}>
      <Table<Person> label="카드 사용자" rows={rows} rowKey={(r) => `${r.entity_code}|${r.emp_id}`} onRow={(r) => openPerson(r.entity_code, r.emp_id)} cols={[
        { key: 'name', label: '사용자', phone: 'title', render: (r) => <span className="cd-two"><strong>{who(r)}</strong><small>{team(r)}</small></span> },
        { key: 'flag', label: '알림', align: 'right', render: (r) => (r.flagged ? <span className="red">{int(r.flagged)}건</span> : <span className="muted">없음</span>) },
        { key: 'count', label: '사용', align: 'right', render: (r) => `${int(r.count)}건` },
        { key: 'amount', label: '금액', align: 'right', phone: 'side', render: (r) => won(r.amount) },
      ]} />
      {more}
    </Sheet>
  );
}

function Merchants({ d }: { d: CardSummary }) {
  const [rows, more] = useShort(d.topMerchants);
  return (
    <Sheet title="많이 쓴 가맹점" sub="누르면 그곳에서 쓴 건을 모두 봅니다.">
      <Table label="많이 쓴 가맹점" rows={rows} rowKey={(r) => r.merchant_name} onRow={(r) => { narrow({ merchant: r.merchant_name, flag: 'all', category: null, weekday: null, hour: null, emp: null }); showList(); }} cols={[
        { key: 'name', label: '가맹점', phone: 'title', render: (r) => <span className="cd-two"><strong>{r.merchant_name}</strong><small>{r.category}</small></span> },
        { key: 'flag', label: '알림', align: 'right', render: (r) => (r.flagged ? <span className="red">{int(r.flagged)}건</span> : <span className="muted">없음</span>) },
        { key: 'people', label: '사람', align: 'right', phone: 'hide', render: (r) => `${int(r.people)}명` },
        { key: 'count', label: '사용', align: 'right', render: (r) => `${int(r.count)}건` },
        { key: 'amount', label: '금액', align: 'right', phone: 'side', render: (r) => won(r.amount) },
      ]} />
      {more}
    </Sheet>
  );
}

function Entities({ d }: { d: CardSummary }) {
  const { setScope } = useSession();
  const [rows, more] = useShort(d.entities);
  return (
    <Sheet title="법인별 사용" sub="누르면 그 법인만 봅니다.">
      <Table label="법인별 카드 사용" rows={rows} rowKey={(r) => r.entity_code} onRow={(r) => { setScope(r.entity_code); window.scrollTo({ top: 0 }); }} cols={[
        { key: 'name', label: '법인', phone: 'title', render: (r) => <strong>{r.short_name}</strong>, sort: (r) => r.short_name },
        { key: 'flag', label: '알림', align: 'right', sort: (r) => r.flagged, render: (r) => (r.flagged ? <span className="red">{int(r.flagged)}건</span> : <span className="muted">없음</span>) },
        { key: 'unsettled', label: '미정산', align: 'right', sort: (r) => r.unsettled, render: (r) => (r.unsettled == null ? <span className="muted">알 수 없음</span> : `${int(r.unsettled)}건`) },
        { key: 'count', label: '사용', align: 'right', sort: (r) => r.count, render: (r) => `${int(r.count)}건` },
        { key: 'amount', label: '금액', align: 'right', phone: 'side', sort: (r) => r.amount, render: (r) => won(r.amount) },
      ]} />
      {more}
    </Sheet>
  );
}

function Trend({ d }: { d: CardSummary }) {
  const { session } = useSession();
  const live = d.trend.length > 0 && d.trend[d.trend.length - 1].month === session.today.slice(0, 7);
  const done = d.trend.filter((t) => t.month !== session.today.slice(0, 7)).slice(-12);
  // 카드 자료가 들어오기 시작한 달부터 센다
  const last = done.slice(Math.max(0, done.findIndex((t) => t.amount > 0)));
  const avg = last.length ? last.reduce((s, t) => s + t.amount, 0) / last.length : 0;
  return (
    <Sheet title={avg ? `한 달에 평균 ${josa(won(avg), '을', '를')} 씁니다` : '월별 사용액'} sub={live ? '마지막 칸은 아직 끝나지 않은 이번 달입니다.' : undefined}>
      <Columns title="월별 카드 사용액" height={210} partial={live} labels={d.trend.map((t) => t.month)} series={[{ name: '사용액', values: d.trend.map((t) => t.amount) }]} format="krw"
        note={(i) => (d.trend[i].flagged ? `${d.trend[i].basis === 'kri' ? '기준에 걸린 건' : '알림이 있는 건'} ${int(d.trend[i].flagged)}건` : null)} />
    </Sheet>
  );
}

export default function Cards() {
  const { q } = useRoute();
  const { session } = useSession();
  const s = useScoped<CardSummary>('/api/cards/summary', { month: q.get('month') });
  return (
    <>
      <Load q={s} lines={11}>{(d) => (
        <div className="stack cd">
          <Head d={d} />
          {d.insteadOf && <Early now={d.insteadOf} month={d.month} />}
          {d.count > 0 && d.basis === 'kri' && d.alertsFrom && <Notice>건별 알림은 {dateKo(d.alertsFrom, session.today)} 뒤의 사용부터 있습니다. 이 달은 지표가 센 월 건수를 보여 드립니다. 한 건이 두 지표에 걸리면 두 번 셉니다.</Notice>}
          {d.count > 0 && (
            <>
              <div className="cd-main"><Facets d={d} /><List d={d} /></div>
              <div className="cols-2">
                <div className="stack"><People key={d.month} d={d} /><Merchants d={d} /></div>
                <div className="stack"><Hours d={d} /><Trend d={d} />{(d.entities?.length ?? 0) > 1 && <Entities d={d} />}</div>
              </div>
            </>
          )}
        </div>
      )}</Load>
      <PersonDialog />
    </>
  );
}

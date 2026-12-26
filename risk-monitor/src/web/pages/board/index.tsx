// 상황판. 숫자판이 아니라 지금 가장 먼저 확인할 한 건으로 시작한다.
import { useEffect } from 'react';
import type { AlertList, Dashboard, EntityRow } from '../../../core/api/contract.ts';
import { kriText } from '../../../core/detect/kri.ts';
import { dateTimeKo, dec, int, won } from '../../../core/format.ts';
import { SEVERITY_LABEL } from '../../../core/types.ts';
import type { Severity } from '../../../core/types.ts';
import { api } from '../../lib/api.ts';
import { go, href } from '../../lib/router.ts';
import { useScoped, useSession } from '../../lib/session.tsx';
import { refreshAll, useApi, useMedia } from '../../lib/store.ts';
import { Circle, Columns, Empty, Health, HBars, LevelTag, LinkBtn, Load, Sheet, Spark, Table, unitText } from '../../ui/index.ts';
import { AlertLines } from '../../views/alerts.tsx';
import { Guide, useGuide } from './guide.tsx';
import { Heat } from './heat.tsx';
import './board.css';

const TONE: Record<Severity, string> = { 4: 'var(--l3)', 3: 'var(--l2)', 2: 'var(--l1)', 1: 'var(--mute)' };

function Lead({ d }: { d: Dashboard }) {
  const { headline: h, severity } = d;
  const open = severity.reduce((a, s) => a + s.open, 0);
  const fresh = severity.reduce((a, s) => a + s.fresh, 0);
  const list = [...severity].sort((a, b) => b.severity - a.severity);
  return (
    <section className="sheet bd-lead">
      <div className="bd-find">
        <h1>{h.before}{h.mark && <>{h.before.length > 12 && <br className="only-wide" />}<Circle>{h.mark}</Circle></>}{h.after.replace(/\.$/, '')}</h1>
        <p>{h.sub}</p>
        {h.alertId && <LinkBtn kind="primary" href={href('alert', {}, h.alertId)}>{h.action}</LinkBtn>}
      </div>
      {open > 0 && (
        <div className="bd-wait">
          <p>확인을 기다리는 알림이 <strong>{int(open)}건</strong> 있습니다.{fresh > 0 && ` 최근 7일 동안 ${int(fresh)}건이 새로 생겼습니다.`}</p>
          <div className="bd-bar" aria-hidden="true">{list.filter((s) => s.open > 0).map((s) => <i key={s.severity} style={{ flexGrow: s.open, background: TONE[s.severity] }} />)}</div>
          <ul>{list.map((s) => <li key={s.severity}><a href={href('alerts', { status: 'open', severity: s.severity })} title={s.amount ? `관련 금액 ${won(s.amount)}` : undefined}><i style={{ background: TONE[s.severity] }} />{SEVERITY_LABEL[s.severity]}<b>{int(s.open)}</b></a></li>)}</ul>
        </div>
      )}
    </section>
  );
}

function Weeks({ d }: { d: Dashboard }) {
  const made = d.trend.map((w) => Object.values(w.counts).reduce((a, n) => a + n, 0));
  const last = (list: number[]) => list.slice(-4).reduce((a, n) => a + n, 0);
  const [m, c] = [last(made), last(d.trend.map((w) => w.closed))];
  return (
    <Sheet title={m && c ? `최근 4주 동안 ${int(m)}건이 생기고 ${int(c)}건을 닫았습니다` : m ? `최근 4주 동안 ${int(m)}건이 생겼고 닫은 것은 아직 없습니다` : c ? `최근 4주 동안 새 알림은 없고 ${int(c)}건을 닫았습니다` : '최근 4주 동안 새 알림이 없었습니다'} sub="주별 건수이며 마지막 칸은 아직 끝나지 않은 이번 주입니다.">
      <Columns title="주별 새 알림과 닫은 알림" partial height={196} labels={d.trend.map((w) => w.week)} series={[{ name: '새 알림', values: made, color: 'var(--pencil)' }, { name: '닫은 알림', values: d.trend.map((w) => w.closed), color: 'var(--blue)' }]} format="int" note={(i) => { const x = d.trend[i].counts; return x[4] ? `새 알림 가운데 위험 ${x[4]}건` : null; }} />
    </Sheet>
  );
}

function Flow({ d }: { d: Dashboard }) {
  const list = d.flow.filter((f) => f.status !== '종결');
  const top = [...list].sort((a, b) => b.count - a.count)[0];
  if (!top?.count) return null;
  return (
    <Sheet className="bd-flow" title={`${top.status} 단계에 ${int(top.count)}건이 머물러 있습니다`} sub={d.avgCloseDays != null ? `최근 90일 동안 닫은 알림은 종결까지 평균 ${dec(d.avgCloseDays)}일이 걸렸습니다.` : '아직 닫은 알림이 없습니다.'}>
      <HBars label="처리 단계별 알림 수" format="int" rows={list.map((f) => ({ key: f.status, label: f.status, value: f.count, onClick: () => go('alerts', { status: f.status }) }))} />
    </Sheet>
  );
}

/** 서버가 보내는 가장 많은 줄 수 */
const MOST = 8;
function Breaches({ d }: { d: Dashboard }) {
  // 옆 판과 나란히 좁아지면 추이를 줄여 단계까지 한눈에 보이게 한다
  const tight = useMedia('(max-width: 1320px)');
  const list = d.breaches;
  return (
    <Sheet title={list.length ? `비율 지표 ${int(d.breachCount)}개가 기준을 벗어났습니다` : d.metricCount ? `비율 지표 ${int(d.metricCount)}개가 모두 기준 안에 있습니다` : '아직 값이 나온 비율 지표가 없습니다'} sub={list.length ? `한 달치 값을 법인마다 정한 기준과 견줍니다. 점선이 기준입니다.${list.length === MOST ? ` 크게 벗어난 ${MOST}건만 보였습니다.` : ''}` : undefined} actions={<a href={href('kri', { kind: 'metric' })}>비율 지표 모두 보기</a>}>
      {list.length > 0 && (
        <Table label="기준을 벗어난 비율 지표" rows={list} rowKey={(r) => `${r.indicator_id}${r.entity_code}`} onRow={(r) => go('kri', {}, r.indicator_id)} cols={[
          { key: 'name', label: '지표', phone: 'title', wrap: true, render: (r) => <span className="bd-two"><strong>{r.name}</strong><small>{r.short_name}</small></span> },
          { key: 'spark', label: '최근 13개월', phone: 'hide', render: (r) => <Spark values={r.spark.map((s) => s.value)} level={r.level} limit={r.limit} width={tight ? 60 : 104} label={`${r.name} 추이`} /> },
          { key: 'value', label: '최근 값', align: 'right', phone: 'side', render: (r) => <strong>{kriText({ id: r.indicator_id, format: r.format, unit: r.unit }, r.value)}</strong> },
          { key: 'limit', label: '기준', align: 'right', render: (r) => <span className="muted">{unitText(r.limit, r.format, r.unit)}</span> },
          { key: 'level', label: '단계', align: 'right', render: (r) => <LevelTag value={r.level} /> },
        ]} />
      )}
    </Sheet>
  );
}

function Sources({ d }: { d: Dashboard }) {
  const { session } = useSession();
  const bad = d.sources.filter((s) => s.status !== '정상');
  const list = (bad.length ? bad : d.sources).slice(0, 5);
  if (!d.sources.length) return <Sheet title="연결한 자료가 없습니다"><Empty title="ERP나 카드사 자료를 연결하면 점검할 수 있습니다" action={<LinkBtn href={href('connect')} icon="plug">데이터 연결하기</LinkBtn>} /></Sheet>;
  return (
    <Sheet title={bad.length ? `자료 연결 ${int(d.sources.length)}개 가운데 ${int(bad.length)}개를 살펴봐야 합니다` : `자료 연결 ${int(d.sources.length)}개가 모두 정상입니다`} actions={<a href={href('connect')}>연결 모두 보기</a>}>
      <ul className="bd-src">{list.map((s) => <li key={s.entity_code + s.name}><Health value={s.status} /><span><strong>{s.name.startsWith(s.short_name) ? s.name : `${s.short_name} ${s.name}`}</strong><small>{(s.status !== '미확인' && s.message) || (s.last_sync_at ? `${dateTimeKo(s.last_sync_at, session.today)}에 받았습니다.` : '아직 받은 자료가 없습니다.')}</small></span></li>)}</ul>
    </Sheet>
  );
}

/** 알림이 한 번도 없던 회사. 첫 알림이 나오거나 다섯 단계를 마칠 때까지 빈 판 대신 할 일을 보인다 */
function First({ d }: { d: Dashboard }) {
  const list = useApi<EntityRow[]>('/api/entities?scope=ALL');
  const ever = useApi<AlertList>('/api/alerts?scope=ALL&size=1');
  return <Load q={list} lines={9}>{(rows) => <Load q={ever} lines={9}>{(a) => <FirstView d={d} rows={rows} any={a.total > 0} />}</Load>}</Load>;
}
function FirstView({ d, rows, any }: { d: Dashboard; rows: EntityRow[]; any: boolean }) {
  const g = useGuide(rows);
  const waiting = !any && g.next >= 0;
  // 예약된 첫 점검은 이 화면을 열어 둔 사이에 끝나기도 한다. 알림이 나오면 바로 상황판으로 바꾼다
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => { if (document.visibilityState === 'visible') api.get<AlertList>('/api/alerts?scope=ALL&size=1').then((a) => { if (a.total) refreshAll(); }, () => {}); }, 15_000);
    return () => clearInterval(t);
  }, [waiting]);
  if (!waiting) return <Panels d={d} />;
  return <div className="stack bd"><Guide {...g} />{d.sources.some((s) => s.status !== '정상') && <Sources d={d} />}</div>;
}

export default function Board() {
  const q = useScoped<Dashboard>('/api/dashboard');
  const { session } = useSession();
  return <Load q={q} lines={9}>{(d) => (session.demoData || d.flow.some((f) => f.count) ? <Panels d={d} /> : <First d={d} />)}</Load>;
}

function Panels({ d }: { d: Dashboard }) {
  // 법인이 적으면 위험도 표가, 벗어난 지표가 적으면 비율 지표 판이 짧다. 옆 판과 키를 맞추려고 다른 판을 그 아래에 둔다
  const few = d.heat.length <= 5;
  const light = d.breaches.length < 3;
  return (
    <div className="stack bd">
      <Lead d={d} />
      <div className="bd-main">
        <div className="stack"><Heat rows={d.heat} />{few && <Weeks d={d} />}</div>
        <Sheet className="bd-todo" title="이어서 확인할 일" sub="심각도, 금액, 지난 날짜를 함께 따져 골랐습니다." actions={<a href={href('alerts', { status: 'open' })}>모두 보기</a>}><AlertLines list={d.todo} empty="먼저 확인할 다른 알림이 없습니다." /></Sheet>
      </div>
      <div className="cols-2">
        <div className="stack">{!few && <Weeks d={d} />}<Flow d={d} />{!light && <Sources d={d} />}</div>
        {light ? <div className="stack"><Breaches d={d} /><Sources d={d} /></div> : <Breaches d={d} />}
      </div>
    </div>
  );
}

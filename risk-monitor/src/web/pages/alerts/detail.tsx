// 알림 한 건. 왼쪽에 왜 걸렸는지와 근거, 오른쪽에 처리와 이력을 둔다.
// 좁은 화면에서는 처리 버튼을 아래에 붙이고, 누르면 처리 면이 창으로 열린다.
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { AlertDetail } from '../../../core/api/contract.ts';
import { dateKo, dateTimeKo, int, won } from '../../../core/format.ts';
import type { AlertStatus } from '../../../core/types.ts';
import { goTo, href } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { useApi, useMedia } from '../../lib/store.ts';
import { AlertLine } from '../../views/alerts.tsx';
import { Btn, Check, Circle, Dialog, Empty, Icon, LinkBtn, Load, Notice, Sev, Sheet, SourceTag, StatusTag, Tag, useRefocus } from '../../ui/index.ts';
import { ActPanel, Answer, Said, StatusView, lastSaid, useActs, wantsAnswer } from './act.tsx';
import { enter, trail } from './data.ts';
import { Explain } from './explain.tsx';
import { Ledger } from './ledger.tsx';
import { NEXT_BEST, moveLabel, processShort } from './text.ts';
import { Timeline } from './timeline.tsx';
import { Why } from './why.tsx';

/** 문장 안에서 금액 하나를 찾아 동그라미를 친다. 못 찾으면 null */
function circled(text: string, mark: string | null): ReactNode | null {
  const i = mark ? text.indexOf(mark) : -1;
  return i < 0 ? null : <>{text.slice(0, i)}<Circle>{mark}</Circle>{text.slice(i + mark!.length)}</>;
}

function useNeighbors(id: string) {
  const t = trail.use();
  if (!t?.entered.has(id)) return null;
  const i = t.ids.indexOf(id);
  const at = (k: number) => { const to = t.ids[k]; return to ? () => { enter(to); goTo(href('alert', {}, to), { replace: true }); } : null; };
  return i < 0 ? null : { hash: t.hash, at: i + 1, total: t.ids.length, prev: at(i - 1), next: at(i + 1) };
}

function Top({ id }: { id: string }) {
  const n = useNeighbors(id);
  return (
    <div className="al-top">
      <a className="back" href={n ? `#${n.hash}` : href('alerts')}><Icon name="left" size={16} />알림 목록</a>
      {n && n.total > 1 && (
        <nav aria-label="앞뒤 알림">
          <span>{int(n.total)}건 가운데 {int(n.at)}번째</span>
          <Btn size="sm" icon="left" aria-label="앞 알림" disabled={!n.prev} onClick={() => n.prev?.()} />
          <Btn size="sm" icon="right" aria-label="다음 알림" disabled={!n.next} onClick={() => n.next?.()} />
        </nav>
      )}
    </div>
  );
}

function Lead({ d }: { d: AlertDetail }) {
  const { session } = useSession();
  const a = d.alert;
  const mark = a.amount_krw ? won(a.amount_krw) : null;
  const title = circled(a.title, mark);
  const summary = title ? null : circled(a.summary, mark);
  return (
    <section className="sheet al-lead">
      <p className="al-meta"><Sev value={a.severity} big /><span className="narrow-only"><StatusTag value={a.status} verdict={a.verdict} /></span><strong>{a.short_name}</strong><span>{processShort(a.process)}</span><span>{dateKo(a.event_date, session.today)}</span><SourceTag value={a.source} /></p>
      <h1 tabIndex={-1}>{title ?? a.title}</h1>
      <p className="al-sum">{summary ?? a.summary}</p>
      {mark && !title && !summary && <p className="al-amount">관련 금액 <Circle>{mark}</Circle></p>}
      <p className="al-no">{a.alert_id}</p>
    </section>
  );
}

/** 처리하는 사이에 조건이 사라진 알림. 저절로 닫지 않으므로 사람이 보고 끝내야 한다 */
function Gone({ d }: { d: AlertDetail }) {
  const { session } = useSession();
  const { status, evidence: { gone } } = d.alert;
  if (!gone || status === '종결') return null;
  return <Notice>{dateTimeKo(gone, session.today)}에 다시 점검해 보니 지금 자료로는 이 조건에 걸리지 않습니다. 아래 설명은 앞서 걸렸을 때의 것입니다.{d.canAct && ' 무엇이 바뀌었는지 확인하고 종결해 주세요.'}</Notice>;
}

function Checklist({ list }: { list: string[] }) {
  const [done, setDone] = useState<Set<number>>(new Set());
  if (!list.length) return null;
  const toggle = (i: number) => setDone((s) => { const n = new Set(s); if (!n.delete(i)) n.add(i); return n; });
  return (
    <Sheet title="이 순서로 확인해 보세요" sub="표시는 지금 보는 동안만 남고 저장되지 않습니다. 확인한 내용은 의견으로 남겨 주세요.">
      <ol className="al-steps">{list.map((t, i) => <li key={i} className={done.has(i) ? 'done' : undefined}><Check checked={done.has(i)} onToggle={() => toggle(i)}>{t}</Check></li>)}</ol>
    </Sheet>
  );
}

function Related({ d }: { d: AlertDetail }) {
  const { all, open } = d.relatedTotal;
  const kri = d.alert.ref_type === 'kri';
  if (!all) return null;
  return (
    <Sheet title={open === all ? `함께 볼 알림 ${int(all)}건도 아직 열려 있습니다` : open ? `함께 볼 알림 ${int(all)}건 가운데 ${int(open)}건이 아직 열려 있습니다` : `함께 볼 알림 ${int(all)}건은 모두 종결했습니다`} sub={kri ? '같은 지표의 다른 달에서 나온 알림입니다.' : '같은 거래, 같은 상대, 같은 직원에게서 나온 알림입니다.'}>
      <ul className="al-lines">{d.related.map((a) => <li key={a.alert_id}><AlertLine a={a} status hideEntity note={a.same && <Tag>같은 거래</Tag>} /></li>)}</ul>
      {all > d.related.length && <p className="small"><a href={href('alerts', { related: d.alert.alert_id, status: 'all' })}>함께 볼 알림 {int(all)}건 모두 보기</a></p>}
    </Sheet>
  );
}

function Risks({ d }: { d: AlertDetail }) {
  if (!d.risks.length && !d.controls.length) return null;
  return (
    <Sheet title="이어진 리스크와 통제" sub="회사별 리스크 Pool에서 이 지표가 살피는 리스크와, 이를 막는 통제입니다.">
      {d.risks.length > 0 && <ul className="al-risks">{d.risks.map((r) => <li key={r.id}><a href={href('library', { q: r.name })}>{r.name}</a></li>)}</ul>}
      {d.controls.length > 0 && <ul className="al-controls">{d.controls.map((c, i) => <li key={i}><span>{c.name}</span><span className="row"><Tag>{c.type}</Tag><Tag>{c.method}</Tag></span></li>)}</ul>}
    </Sheet>
  );
}

function Body({ d, set, reload }: { d: AlertDetail; set: (d: AlertDetail) => void; reload: () => void }) {
  const { session } = useSession();
  const narrow = useMedia('(max-width: 960px)');
  const [open, setOpen] = useState(false);
  const n = useNeighbors(d.alert.alert_id);
  const acts = useActs(d, set, reload);
  useRefocus(acts.busy ? undefined : `${d.alert.status} ${d.timeline.length}`, '.al-state h2');
  const answer = wantsAnswer(d, session.user!);
  const best = NEXT_BEST[d.alert.status];
  const said = lastSaid(d);
  const can = best && d.transitions.includes(best) ? best : null;
  const start = (to: AlertStatus) => { if (to === '확인중') void acts.move({ status: to }); else { acts.choose(to); setOpen(true); } };
  const panel = <ActPanel d={d} acts={acts} next={n?.next ?? null} calm={answer} />;
  const history = <Timeline d={d} />;
  return (
    <div className="al-body">
      <div className="stack">
        {!narrow && answer && <Answer d={d} acts={acts} />}
        <Lead d={d} />
        <Gone d={d} />
        {narrow && answer && <Answer d={d} acts={acts} />}
        {narrow && said && <Sheet className="al-said" title="소명이 도착했습니다"><Said d={d} /></Sheet>}
        {narrow && acts.notice}
        {narrow && !open && acts.form.dirty && <Notice tone="warn" action={<Btn size="sm" onClick={() => setOpen(true)}>이어서 쓰기</Btn>}>저장하지 않은 처리 내용이 있습니다.</Notice>}
        <Why d={d} />
        {/* 직접 등록한 건은 원장에서 온 것이 아니고, 적은 값은 위에 이미 있다 */}
        {d.alert.source !== 'MANUAL' && <Ledger records={d.records} params={d.params} />}
        <Explain id={d.alert.alert_id} />
        <Checklist list={d.checklist} />
        <Related d={d} />
        <Risks d={d} />
        {narrow && <>{!d.canAct && <Sheet><StatusView d={d} /></Sheet>}{history}</>}
      </div>
      {!narrow && <aside className="al-side">{d.canAct ? panel : <Sheet><StatusView d={d} /></Sheet>}{history}</aside>}
      {narrow && d.canAct && (
        <>
          <div className="al-dock" role="region" aria-label="처리">
            {can && !answer && <Btn kind="primary" busy={acts.busy} onClick={() => start(can)}>{moveLabel(d.alert.status, can)}</Btn>}
            <Btn onClick={() => { if (!acts.form.dirty) acts.choose(null); setOpen(true); }}>{can || answer ? '다른 처리' : '처리하기'}</Btn>
          </div>
          <Dialog open={open} busy={acts.busy} onClose={() => setOpen(false)} title="알림 처리">{panel}</Dialog>
        </>
      )}
    </div>
  );
}

export function Detail({ id }: { id: string }) {
  const q = useApi<AlertDetail>(`/api/alerts/${encodeURIComponent(id)}`);
  useRefocus(q.loading ? undefined : q.data?.alert.alert_id, '.al-lead h1');
  if (q.error?.status === 404) return <><Top id={id} /><Sheet><Empty icon="flag" title="이 알림을 찾지 못했습니다" action={<LinkBtn href={href('alerts')}>알림 목록 보기</LinkBtn>}>번호가 틀렸거나, 볼 수 없는 법인의 알림입니다.</Empty></Sheet></>;
  return (
    <div className="al al-detail">
      <Top id={id} />
      <Load q={q} lines={10}>{(d) => <Body key={d.alert.alert_id} d={d} set={q.set} reload={q.reload} />}</Load>
    </div>
  );
}

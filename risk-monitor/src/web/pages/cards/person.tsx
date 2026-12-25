// 한 사람의 카드 사용. 같은 일을 하는 동료와 견준다. 주소의 person=법인|사번 으로 열린다.
import type { CardPerson } from '../../../core/api/contract.ts';
import { dec, int, josa, won } from '../../../core/format.ts';
import { url } from '../../lib/api.ts';
import { patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { useApi } from '../../lib/store.ts';
import { Btn, Columns, Dialog, Fold, HBars, Kv, Load, Sev, Table } from '../../ui/index.ts';
import { AlertLines } from '../../views/alerts.tsx';
import { dayText, monthName, place, showList, team, who } from './text.ts';

const RANGE = { entity: '같은 법인에서 같은 일을 하는', industry: '같은 업종의 법인에서 같은 일을 하는', group: '그룹에서 같은 일을 하는' } as const;
const SHOWN = 5;

/** 동료의 중간값과 견준 말. 견줄 사람이 없으면 적지 않는다 */
function against(d: CardPerson, amount: number): string {
  const { amount: mid, people = 0, basis = 'entity' } = d.peer;
  if (!people) return '같은 일을 하는 동료가 없어 견주지 못했습니다.';
  const peer = `${RANGE[basis]} 동료 ${int(people)}명의 중간값`;
  if (!mid) return `${peer}은 0원입니다.`;
  const x = amount / mid;
  const named = `${peer}(${won(mid)})`;
  return x >= 1.5 ? `${named}의 ${dec(x)}배입니다.` : x <= 0.67 ? `${named}보다 적습니다.` : `${josa(named, '과', '와')} 비슷합니다.`;
}

function Body({ d }: { d: CardPerson }) {
  const { session } = useSession();
  const { person: p } = d;
  const month = d.month ?? d.months[d.months.length - 1].month;
  const at = d.months.find((m) => m.month === month) ?? { amount: 0, count: 0, flagged: 0 };
  const most = Math.max(...d.months.map((m) => m.amount));
  const cats = d.categories.filter((c) => c.mine > 0 || c.peers > 0);
  return (
    <>
      <p className="cd-lead">{`${monthName(month, session.today)}에 ${int(at.count)}건, ${josa(won(at.amount), '을', '를')} 썼습니다. ${against(d, at.amount)}`}</p>
      <Kv items={[{ label: '월 한도', value: p.limit ? won(p.limit) : '정하지 않음' }, { label: '이 달에 알림이 있는 건', value: `${int(at.flagged)}건`, flag: at.flagged > 0 }, { label: '카드', value: p.card_id ?? '없음' }, ...(p.status && p.status !== '재직' ? [{ label: '재직 상태', value: p.status, flag: true }] : [])]} />
      <section><h3>월별 사용액</h3>
        <Columns title={`${p.emp_name} 월별 사용액`} height={170} partial={month === session.today.slice(0, 7)} labels={d.months.map((m) => m.month)} series={[{ name: '사용액', values: d.months.map((m) => m.amount) }]} format="krw" refs={p.limit && p.limit <= most * 1.6 ? [{ label: '월 한도', value: p.limit }] : undefined} note={(i) => (d.months[i].flagged ? `알림이 있는 건 ${int(d.months[i].flagged)}건` : null)} />
      </section>
      {cats.length > 0 && <section><h3>업종별 사용액</h3>{!!d.peer.people && <p className="hint">막대는 이 사람, 세로 눈금은 동료 한 사람의 평균입니다.</p>}
        <HBars label="업종별 사용액과 동료 평균" format="krw" rows={cats.map((c) => ({ key: c.category, label: c.category, value: c.mine, mark: d.peer.people ? c.peers : undefined, title: d.peer.people ? `동료 평균 ${won(c.peers)}` : undefined }))} />
      </section>}
      <section><h3>카드 알림</h3>
        <AlertLines list={d.alerts.slice(0, SHOWN)} hideEntity status empty="이 사람의 카드 사용에는 알림이 없습니다." />
        {d.alerts.length > SHOWN && <Fold title={`나머지 ${int(d.alerts.length - SHOWN)}건 보기`}><AlertLines list={d.alerts.slice(SHOWN)} hideEntity status /></Fold>}
      </section>
      <section><h3>{monthName(month, session.today)} 사용 내역</h3>
        <Table label="이 사람의 사용 내역" dense rows={d.transactions} rowKey={(t) => t.txn_id} empty={<p className="none">이 달에는 쓴 내역이 없습니다.</p>} cols={[
          { key: 'at', label: '쓴 때', render: (t) => `${dayText(t.used_at, session.today)} ${t.used_at.slice(11, 16)}` },
          { key: 'shop', label: '가맹점', phone: 'title', wrap: true, render: (t) => <span className="cd-two"><strong>{t.merchant_name}</strong><small>{[t.merchant_category, place(t)].filter(Boolean).join(', ')}</small></span> },
          { key: 'flag', label: '걸린 까닭', wrap: true, render: (t) => (t.flags.length ? <span className="cd-flags">{t.flags.map((f) => <span key={f.alert_id} className={f.status === '종결' ? 'done' : undefined}><Sev value={f.severity} />{f.name}</span>)}</span> : <span className="muted">없음</span>) },
          { key: 'amount', label: '금액', align: 'right', phone: 'side', render: (t) => <strong className="num">{int(t.amount_krw)}원</strong> },
        ]} />
      </section>
    </>
  );
}

export function PersonDialog() {
  const { q } = useRoute();
  const key = q.get('person');
  const [ent, emp] = (key ?? '').split('|');
  const d = useApi<CardPerson>(ent && emp ? url(`/api/cards/people/${encodeURIComponent(ent)}/${encodeURIComponent(emp)}`, { month: q.get('month') }) : null);
  const p = d.data?.person;
  const mine = p && p.entity_code === ent && p.emp_id === emp ? p : null;
  const close = () => patchQuery({ person: null });
  return (
    <Dialog side size="lg" open={!!key} onClose={close} title={mine ? who(mine) : '카드 사용자'} sub={mine ? team(mine) : undefined}
      foot={mine && <Btn icon="card" onClick={() => { patchQuery({ person: null, emp: key, flag: 'all', category: null, merchant: null, weekday: null, hour: null, q: null, page: null }); showList(); }}>목록에서 이 사람만 보기</Btn>}>
      <Load q={d} lines={9}>{(x) => <div className="stack cd-person"><Body d={x} /></div>}</Load>
    </Dialog>
  );
}

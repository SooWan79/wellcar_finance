// 카드 사용 목록. 조건은 모두 주소에 있고, 고른 조건은 위에 적어 하나씩 풀 수 있다.
import { useEffect, useRef, useState } from 'react';
import type { CardSummary, CardTxn, Page } from '../../../core/api/contract.ts';
import { int, won } from '../../../core/format.ts';
import { SEVERITY_LABEL } from '../../../core/types.ts';
import { api, url } from '../../lib/api.ts';
import { toPage, useInPage, usePage } from '../../lib/pages.ts';
import { patchQuery, useRoute } from '../../lib/router.ts';
import { useScoped, useSession } from '../../lib/session.tsx';
import { saveSheets } from '../../lib/sheet.ts';
import { toast, useAction, useSettled } from '../../lib/store.ts';
import { Btn, Empty, Icon, Load, Pager, SearchBox, Segment, Select, Sev, Sheet, Table, Tag } from '../../ui/index.ts';
import { TxnDialog } from './detail.tsx';
import { DAYS, clock, dayText, narrow, place, purposeOf, receiptText, team, who } from './text.ts';
import type { Narrow } from './text.ts';

const SIZE = 20;
/** 엑셀 한 번에 받는 건수의 끝 */
const MOST = 5000;
type Rows = Page<CardTxn> & { amount: number };

/** 찾기 칸. 입력이 멈추면 주소에 넣고, 밖에서 조건을 지우면 칸도 비운다 */
function useSearch(): [string, (v: string) => void] {
  const inUrl = useRoute().q.get('q') ?? '';
  const [text, setText] = useState(inUrl);
  const settled = useSettled(text, 350);
  const mine = useRef(inUrl);
  useEffect(() => { const v = settled.trim(); if (v !== mine.current) { mine.current = v; narrow({ q: v || null }); } }, [settled]);
  useEffect(() => { if (inUrl !== mine.current) { mine.current = inUrl; setText(inUrl); } }, [inUrl]);
  return [text, setText];
}

export function List({ d }: { d: CardSummary }) {
  const { q } = useRoute();
  const { session, scope } = useSession();
  const [text, setText] = useSearch();
  const [open, setOpen] = useState<CardTxn | null>(null);
  const first = d.basis === 'alert' && d.flagged.count > 0 ? 'any' : 'all';
  const flag = q.get('flag') ?? first;
  const sort = q.get('sort') ?? (flag === 'all' ? 'recent' : 'risk');
  const page = usePage();
  const [category, merchant, emp, day, hour] = [q.get('category'), q.get('merchant'), q.get('emp'), q.get('weekday'), q.get('hour')];
  const params = { month: d.month, q: q.get('q'), category, merchant, emp, weekday: day, hour, flag: flag === 'all' ? null : flag, sort };
  const list = useInPage(useScoped<Rows>('/api/cards/transactions', { ...params, page, size: SIZE }));

  const rule = flag !== 'any' && flag !== 'all' ? d.rules.find((r) => r.id === flag)?.name ?? flag : null;
  const people = [...d.flaggedPeople, ...d.topPeople];
  const person = emp && (people.find((p) => `${p.entity_code}|${p.emp_id}` === emp)?.emp_name ?? list.data?.rows.find((r) => `${r.entity_code}|${r.emp_id}` === emp)?.emp_name ?? `사번 ${emp.split('|').pop()}`);
  const picked: { label: string; off: Narrow }[] = [
    ...(rule ? [{ label: rule, off: { flag: null } }] : []),
    ...(category ? [{ label: category, off: { category: null } }] : []),
    ...(merchant ? [{ label: merchant, off: { merchant: null } }] : []),
    ...(person ? [{ label: person, off: { emp: null } }] : []),
    ...(day != null || hour != null ? [{ label: [day != null ? `${DAYS[+day]}요일` : '', hour != null ? `${hour}시` : ''].filter(Boolean).join(' '), off: { weekday: null, hour: null } }] : []),
  ];
  const clear = () => narrow({ category: null, merchant: null, emp: null, weekday: null, hour: null, q: null, flag: null });

  const [save, saving] = useAction(async () => {
    const rows: CardTxn[] = [];
    for (let p = 1; rows.length < MOST; p += 1) {
      const r = await api.get<Rows>(url('/api/cards/transactions', { scope, ...params, page: p, size: 100 }));
      rows.push(...r.rows);
      if (!r.rows.length || rows.length >= r.total) break;
    }
    await saveSheets(`법인카드 사용 ${d.month}`, [{ name: '카드 사용', columns: ['사용 일시', '법인', '부서', '사번', '이름', '직위', '가맹점', '업종', '나라', '도시', '금액(원)', '금액(결제 통화)', '통화', '용도', '메모', '참석 인원', '영수증', '정산', '알림', '심각도', '알림 번호'].map((header) => ({ header })),
      rows: rows.map((t) => [t.used_at, t.short_name, t.dept_name, t.emp_id, t.emp_name, t.position, t.merchant_name, t.merchant_category, t.country, t.city, t.amount_krw, t.amount, t.currency, purposeOf(t), t.memo, t.attendees, receiptText(t), t.settlement_status || '알 수 없음', t.flags.map((f) => f.name).join(', ') || null, t.flags.length ? SEVERITY_LABEL[t.flags[0].severity] : null, t.flags.map((f) => f.alert_id).join(', ') || null]) }]);
    toast(rows.length >= MOST ? `앞의 ${int(MOST)}건을 엑셀로 저장했습니다. 조건을 좁히면 나머지도 받을 수 있습니다.` : `${int(rows.length)}건을 엑셀로 저장했습니다.`);
  });

  const n = list.data?.total;
  const kind = flag === 'all' ? '카드 사용' : '알림이 있는 사용';
  return (
    <Sheet id="cd-list" className="cd-list" title={n == null ? kind : `${kind} ${int(n)}건, ${won(list.data!.amount)}`} actions={<Btn size="sm" kind="quiet" icon="download" busy={saving} disabled={!n} onClick={() => void save()}>엑셀로 받기</Btn>}>
      <div className="cd-bar">
        <Segment label="볼 사용" value={flag === 'all' ? 'all' : 'any'} onPick={(v) => narrow({ flag: v === first ? null : v })} options={[{ value: 'any', label: '알림 있는 건' }, { value: 'all', label: '모든 사용' }]} />
        <SearchBox value={text} onChange={setText} placeholder="가맹점, 이름, 메모" />
        <Select aria-label="정렬" value={sort} onPick={(v) => patchQuery({ sort: v, page: null })} options={[{ value: 'risk', label: '심각한 순서' }, { value: 'recent', label: '최근 순서' }, { value: 'amount', label: '금액이 큰 순서' }]} />
      </div>
      {picked.length > 0 && (
        <div className="cd-picked">{picked.map((p) => <button key={p.label} type="button" className="chip" aria-label={`${p.label} 조건 풀기`} onClick={() => narrow(p.off)}>{p.label}<Icon name="close" size={13} /></button>)}{picked.length > 1 && <Btn size="sm" kind="quiet" onClick={clear}>조건 모두 풀기</Btn>}</div>
      )}
      <Load q={list} lines={8}>{(r) => (r.rows.length ? (
        <>
          <Table<CardTxn> label={kind} rows={r.rows} rowKey={(t) => `${t.entity_code}|${t.txn_id}`} name={(t) => [t.merchant_name, who(t), `${dayText(t.used_at, session.today)} ${clock(t.used_at)}`.trim(), won(t.amount_krw)].filter(Boolean).join(', ')} onRow={setOpen} active={open && `${open.entity_code}|${open.txn_id}`} cols={[
            { key: 'at', label: '쓴 때', render: (t) => <span className="cd-two"><span>{dayText(t.used_at, session.today)}</span><small>{clock(t.used_at) || '시각 없음'}</small></span> },
            { key: 'who', label: '쓴 사람', render: (t) => <span className="cd-two"><span>{who(t)}</span><small>{team(t)}</small></span> },
            { key: 'shop', label: '가맹점', phone: 'title', wrap: true, render: (t) => <span className="cd-two"><strong>{t.merchant_name}</strong><small>{[t.merchant_category, place(t)].filter(Boolean).join(', ')}</small></span> },
            { key: 'flags', label: flag === 'all' ? '알림' : '걸린 까닭', wrap: true, render: (t) => (t.flags.length ? <span className="cd-flags">{t.flags.map((f) => <span key={f.alert_id}><Sev value={f.severity} /><span>{f.name}{f.status === '종결' && <> <Tag>종결</Tag></>}</span></span>)}</span> : <span className="muted">없음</span>) },
            { key: 'amount', label: '금액', align: 'right', phone: 'side', render: (t) => <span className="cd-two"><strong className="num">{int(t.amount_krw)}원</strong>{t.currency !== 'KRW' && <small className="num">{t.currency} {int(t.amount)}</small>}</span> },
            { key: 'settle', label: '정산', align: 'right', phone: 'hide', render: (t) => <span className="cd-two"><span className={t.settlement_status === '정산완료' ? 'muted' : undefined}>{t.settlement_status || '알 수 없음'}</span>{t.receipt_attached === 0 && <small className="red">영수증 없음</small>}</span> },
          ]} />
          <Pager page={r.page} size={r.size} total={r.total} onPage={(p) => { toPage(p); document.getElementById('cd-list')?.scrollIntoView({ block: 'start' }); }} />
        </>
      ) : <Empty title={flag === 'all' ? '조건에 맞는 사용이 없습니다' : '이 조건에는 알림이 있는 사용이 없습니다'} action={<span className="row">{flag !== 'all' && <Btn onClick={() => narrow({ flag: 'all' })}>모든 사용에서 보기</Btn>}{(picked.length > 0 || q.get('q')) && <Btn kind="quiet" onClick={clear}>조건 모두 풀기</Btn>}</span>} />)}</Load>
      <TxnDialog t={open} onClose={() => setOpen(null)} />
    </Sheet>
  );
}

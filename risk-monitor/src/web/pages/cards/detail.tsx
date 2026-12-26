// 카드 사용 한 건. 걸린 까닭, 사용 내용, 알림이 없던 건의 알림 만들기
import { useEffect, useState } from 'react';
import type { AlertItem, CardTxn } from '../../../core/api/contract.ts';
import { dateTimeKo, int, won } from '../../../core/format.ts';
import { weekday } from '../../../core/time.ts';
import { api } from '../../lib/api.ts';
import { useDraft } from '../../lib/draft.ts';
import { go, href } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, toast, useAction } from '../../lib/store.ts';
import { Area, Btn, Dialog, Field, Fold, Kv, LinkBtn, Sev, StatusTag } from '../../ui/index.ts';
import { DAYS, openPerson, place, purposeOf, receiptText, team, who } from './text.ts';

/** 1인당 금액은 참석 인원을 적었을 때만 뜻이 있다 */
const perHead = (t: CardTxn): string | null => (t.attendees ? `${int(t.attendees)}명, 한 사람에 ${int(t.amount_krw / t.attendees)}원` : null);

function Raise({ t, done }: { t: CardTxn; done: () => void }) {
  // 영수증이나 다른 사용을 보고 돌아와도 적던 것이 남게 한다
  const { value: text, put: setText, clear, back } = useDraft(`raise ${t.txn_id}`, '');
  const [save, busy] = useAction(async () => {
    const a = await api.post<AlertItem>('/api/alerts', { entity_code: t.entity_code, process: 'CRD', severity: 2, title: `${t.emp_name}, ${t.merchant_name}에서 쓴 ${won(t.amount_krw)} 확인 요청`, summary: text.trim(), amount_krw: t.amount_krw, party: t.merchant_name, ref_type: 'card_transactions', ref_id: t.txn_id });
    clear();
    refreshAll();
    done();
    toast('알림을 만들었습니다.', 'ok', { label: '보기', run: () => go('alert', {}, a.alert_id) });
  });
  return (
    <Fold title="확인할 점이 있으면 알림 만들기" open={back}>
      <div className="stack-s">
        <Field label="무엇을 확인해야 하나요" hint={back ? '전에 적던 글입니다. 아직 알림을 만들지 않았습니다.' : '담당자가 이 글을 보고 확인을 시작합니다.'}><Area value={text} onChange={(e) => setText(e.target.value)} placeholder="예: 회의비로 정산했는데 참석자가 적혀 있지 않습니다." maxLength={1000} /></Field>
        <div><Btn kind="primary" busy={busy} disabled={text.trim().length < 5} onClick={() => void save()}>알림 만들기</Btn></div>
      </div>
    </Fold>
  );
}

export function TxnDialog({ t, onClose }: { t: CardTxn | null; onClose: () => void }) {
  const { session, can } = useSession();
  // 닫히는 동안에도 내용이 비지 않게 마지막 것을 들고 있는다
  const [last, setLast] = useState<CardTxn | null>(t);
  useEffect(() => { if (t) setLast(t); }, [t]);
  const x = t ?? last;
  if (!x) return null;
  const settled = x.settlement_status === '정산완료';
  return (
    <Dialog side open={!!t} onClose={onClose} title={`${x.merchant_name}에서 ${int(x.amount_krw)}원`} sub={`${dateTimeKo(x.used_at, session.today)} ${DAYS[(weekday(x.used_at) + 6) % 7]}요일, ${team(x)} ${who(x)}`}
      foot={<><LinkBtn href={href('docs')} icon="camera">영수증과 맞춰 보기</LinkBtn><Btn icon="user" onClick={() => { onClose(); openPerson(x.entity_code, x.emp_id); }}>이 사람의 사용 보기</Btn></>}>
      {x.flags.length ? (
        <section className="cd-why">
          <h3>걸린 까닭</h3>
          <ul>{x.flags.map((f) => <li key={f.alert_id}><a href={href('alert', {}, f.alert_id)}><Sev value={f.severity} /><span><strong>{f.name}</strong><small>{f.source === 'AI' ? 'AI 탐지' : f.source === 'RULE' ? 'Rule 지표' : '직접 등록'}, {f.alert_id}</small></span><StatusTag value={f.status} /></a></li>)}</ul>
        </section>
      ) : <p className="muted">이 사용에는 알림이 없습니다.</p>}
      <Kv items={[
        { label: '업종', value: x.merchant_category },
        { label: '장소', value: place(x) || '적히지 않음' },
        ...(x.currency !== 'KRW' ? [{ label: '결제 통화 금액', value: `${x.currency} ${int(x.amount)}` }] : []),
        { label: '용도', value: purposeOf(x) ?? '적지 않음', flag: !purposeOf(x) && settled },
        { label: '참석 인원', value: perHead(x) ?? '적지 않음' },
        { label: '영수증', value: receiptText(x), flag: x.receipt_attached === 0 },
        { label: '정산', value: x.settlement_status || '알 수 없음', flag: !!x.settlement_status && !settled },
        { label: '승인', value: x.approval_status || '알 수 없음' },
        { label: '카드', value: x.card_id || '알 수 없음' },
        ...(x.memo ? [{ label: '메모', value: x.memo }] : []),
      ]} />
      {!x.flags.length && can('alert.act') && <Raise key={x.txn_id} t={x} done={onClose} />}
    </Dialog>
  );
}

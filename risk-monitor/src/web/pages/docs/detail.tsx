// 증빙 한 건. 왼쪽은 문서 그림, 오른쪽은 원장과 견준 결과. 휴대폰에서는 문장과 표가 먼저 온다.
import { useEffect, useState } from 'react';
import type { DocDetail } from '../../../core/api/contract.ts';
import { dateTimeKo, josa } from '../../../core/format.ts';
import { useSession } from '../../lib/session.tsx';
import { useApi, usePhone } from '../../lib/store.ts';
import { Btn, Circle, Empty, Fold, LinkBtn, Load, Notice, PageHead, Sheet, Stamp, useRefocus } from '../../ui/index.ts';
import { ActDialog, Actions } from './act.tsx';
import type { Act } from './act.tsx';
import { Candidates, othersOf } from './candidates.tsx';
import { CompareTable, FieldTable, Findings, Lines } from './compare.tsx';
import { Edit } from './edit.tsx';
import { fresh } from './job.ts';
import { trail } from './list.tsx';
import { Picture } from './picture.tsx';
import { headline, subline, whatOf } from './text.ts';

function Done({ d }: { d: DocDetail }) {
  const { session } = useSession();
  const c = d.confirmed;
  if (!c) return null;
  return (
    <Sheet className="dc-done">
      <Stamp top="확인" main="완료" bottom={`${+c.at.slice(5, 7)}.${+c.at.slice(8, 10)}`} />
      <div><h2>{c.by} 님이 {dateTimeKo(c.at, session.today)}에 확인을 마쳤습니다</h2><p>{c.note ?? '원장과 맞는 문서라 따로 남긴 이유가 없습니다.'}</p></div>
    </Sheet>
  );
}

function Result({ d, onDone, onEdit }: { d: DocDetail; onDone: (d: DocDetail) => void; onEdit: () => void }) {
  const edit = d.canAct && <Btn size="sm" icon="edit" data-edit onClick={onEdit}>읽은 값 고치기</Btn>;
  const others = othersOf(d);
  if (!d.match) return (
    <>
      {!d.confirmed && <Sheet title={d.candidates.length ? `비슷한 ${whatOf(d)}` : '확인할 점'}><Findings d={d} /><Candidates d={d} onDone={onDone} /></Sheet>}
      <Sheet className="dc-result" title="문서에서 읽은 값" actions={edit}>
        <FieldTable d={d} />
        <Lines d={d} />
        {d.confirmed && d.canAct && <Fold title={`${josa(whatOf(d), '을', '를')} 골라 다시 견주기`}><Candidates d={d} onDone={onDone} /></Fold>}
      </Sheet>
    </>
  );
  return (
    <Sheet className="dc-result" title={d.match.title} sub={`${d.short_name ?? ''} 원장에 있는 이 ${josa(whatOf(d), '과', '와')} 견줬습니다.`.trim()} actions={edit}>
      <Findings d={d} />
      <CompareTable d={d} />
      <Lines d={d} />
      {d.canAct && <Fold title={`다른 ${josa(whatOf(d), '으로', '로')} 바꾸기`} count={others.length || undefined}><Candidates d={d} onDone={onDone} /></Fold>}
    </Sheet>
  );
}

function Body({ d, onDone }: { d: DocDetail; onDone: (d: DocDetail) => void }) {
  const { session } = useSession();
  const phone = usePhone();
  const [editing, setEditing] = useState(false);
  const [act, setAct] = useState<Act | null>(null);
  // 새로 올린 문서로 옮겨 가면 고치던 칸과 창을 닫는다
  useEffect(() => { setEditing(false); setAct(null); }, [d.id]);
  useRefocus(`${d.id} ${d.status}`, '.page-head h1');
  const h = headline(d);
  const form = d.canAct && (editing || d.status === '실패');
  // 고치는 동안에는 저장만 앞세운다
  const actions = !(form && editing) && <Actions key={d.id} d={d} onDone={onDone} onOpen={setAct} />;
  const meta = [d.kind === 'unknown' ? null : d.kind_label, d.party, d.short_name, `${dateTimeKo(d.uploaded_at, session.today)}에 ${d.uploaded_by} 님이 올림`].filter(Boolean).join(', ');
  const notice = fresh.get(d.id)?.notice;
  return (
    <>
      <PageHead back={{ href: `#${trail.hash}`, label: '증빙 대사' }} title={<>{h.before}{h.mark && <Circle>{h.mark}</Circle>}{h.after}</>} sub={<>{subline(d)} <small className="dc-meta">{meta}</small></>} actions={(!phone && actions) || undefined} />
      {notice && <Notice>{notice}</Notice>}
      <div className="dc-view">
        {phone ? null : <Picture d={d} />}
        <div className="stack">
          {phone && form && <Sheet className="dc-fold"><Fold title="문서 그림 보기" open><Picture d={d} /></Fold></Sheet>}
          <Done d={d} />
          {form ? <><Edit key={d.id} d={d} onDone={onDone} onKind={() => setEditing(true)} onClose={d.status === '실패' ? undefined : () => setEditing(false)} onSaved={() => { setEditing(false); window.scrollTo(0, 0); }} /></> : d.status === '실패' ? null : <Result d={d} onDone={onDone} onEdit={() => { setEditing(true); window.scrollTo(0, 0); }} />}
          {phone && actions && <div className="dc-acts">{actions}</div>}
          {phone && !form && <Sheet className="dc-fold"><Fold title="문서 그림 보기"><Picture d={d} /></Fold></Sheet>}
        </div>
      </div>
      {act && d.canAct && <ActDialog act={act} d={d} onDone={onDone} onClose={() => setAct(null)} />}
    </>
  );
}

export function Detail({ id }: { id: string }) {
  const q = useApi<DocDetail>(`/api/docs/${encodeURIComponent(id)}`);
  // 방금 올린 문서는 이미 받은 결과로 바로 그린다. 주소가 바뀐 직후에는 앞 문서가 남아 있을 수 있다
  const data = q.data?.id === id ? q.data : fresh.get(id);
  useEffect(() => { trail.last = id; }, [id]);
  // 다른 문서로 옮기면 '이미 올린 파일' 같은 한 번 알릴 말은 지운다
  useEffect(() => () => { const f = fresh.get(id); if (f?.notice) fresh.set(id, { ...f, notice: undefined }); }, [id]);
  if (!data && q.error?.status === 404) return <div className="dc"><PageHead back={{ href: `#${trail.hash}`, label: '증빙 대사' }} title="찾는 증빙이 없습니다" /><Sheet><Empty icon="receipt" title="지웠거나 볼 수 있는 법인의 증빙이 아닙니다" action={<LinkBtn href={`#${trail.hash}`}>증빙 목록으로 가기</LinkBtn>} /></Sheet></div>;
  const onDone = (d: DocDetail) => { fresh.delete(d.id); q.set(d); };
  return <div className="dc"><Load q={{ ...q, data, loading: q.loading && !data, error: data ? null : q.error }} lines={9}>{(d) => <Body d={d} onDone={onDone} />}</Load></div>;
}

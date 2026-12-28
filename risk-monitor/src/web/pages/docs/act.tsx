// 결과를 보고 하는 일: 확인 마치기, 알림 만들기, 지우기
import { useState } from 'react';
import type { DocDetail } from '../../../core/api/contract.ts';
import { josa } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { go, goTo, href } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, toast, useAction } from '../../lib/store.ts';
import { Area, Btn, Dialog, Field, LinkBtn, Menu, Select, ask, useLeave } from '../../ui/index.ts';
import { fresh, pictures } from './job.ts';
import { trail } from './list.tsx';

interface Props { d: DocDetail; onDone: (d: DocDetail) => void }
type BoxProps = Props & { onClose: () => void };
/** 이유나 남길 말을 적는 창 */
export type Act = 'confirm' | 'alert';

function ConfirmDialog({ d, onDone, onClose }: BoxProps) {
  const [note, setNote] = useState('');
  const leave = useLeave(note, onClose);
  const [run, busy] = useAction(async () => { onDone(await api.post<DocDetail>(`/api/docs/${encodeURIComponent(d.id)}/confirm`, { note: note.trim() })); refreshAll(); onClose(); toast('확인을 마쳤습니다.'); });
  return (
    <Dialog open onClose={leave} busy={busy} size="sm" title="확인 마치기" sub={d.status === '확인 필요' ? '살펴본 결과를 남깁니다.' : d.match ? '원장과 다르지만 괜찮은 이유를 남깁니다.' : '원장에 없지만 확인을 마치는 이유를 남깁니다.'}
      foot={<><Btn onClick={leave} disabled={busy}>그만두기</Btn><Btn kind="primary" busy={busy} disabled={!note.trim()} onClick={() => void run()}>확인 마치기</Btn></>}>
      <Field label={d.status === '확인 필요' ? '확인한 내용' : '이유'} hint="감사 때 다시 볼 수 있게 무엇을 확인했는지 적어 주세요."><Area value={note} maxLength={1000} autoFocus placeholder={d.status === '확인 필요' ? '예: 계약 연장 합의서를 받아 확인했습니다.' : d.match ? '예: 봉사료가 빠진 금액이라 카드 전표로 확인했습니다.' : '예: 개인 카드로 먼저 내고 경비로 정산한 건입니다.'} onChange={(e) => setNote(e.target.value)} /></Field>
    </Dialog>
  );
}

function AlertDialog({ d, onDone, onClose }: BoxProps) {
  const { session } = useSession();
  const [note, setNote] = useState('');
  const [entity, setEntity] = useState('');
  const leave = useLeave({ note, entity }, onClose);
  const path = `/api/docs/${encodeURIComponent(d.id)}`;
  const [run, busy] = useAction(async () => {
    if (!d.entity_code) onDone(await api.put<DocDetail>(`${path}/fields`, { fields: {}, entity_code: entity }));
    const next = await api.post<DocDetail>(`${path}/alert`, { note: note.trim() || null });
    onDone(next); refreshAll(); onClose();
    toast(`알림 ${josa(next.alert_id ?? '', '을', '를')} 만들었습니다.`, 'ok', { label: '알림 보기', run: () => go('alert', {}, next.alert_id!) });
  });
  return (
    <Dialog open onClose={leave} busy={busy} size="sm" title="알림 만들기" sub="이 문서와 원장 값을 근거로 담아 알림을 만듭니다."
      foot={<><Btn onClick={leave} disabled={busy}>그만두기</Btn><Btn kind="primary" busy={busy} disabled={!d.entity_code && !entity} onClick={() => void run()}>알림 만들기</Btn></>}>
      {!d.entity_code && <Field label="어느 법인의 문서인가요"><Select value={entity} onPick={setEntity} options={[{ value: '', label: '법인 고르기' }, ...session.entities.map((e) => ({ value: e.entity_code, label: e.entity_name }))]} /></Field>}
      <Field label="남길 말" optional><Area value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="담당자가 먼저 볼 내용을 적어 주세요" /></Field>
    </Dialog>
  );
}

/** 단추는 폭에 따라 위와 아래로 자리를 옮긴다. 휴대폰을 돌려도 열어 둔 창과 적던 글이 남게 창은 자리를 옮기지 않는 쪽(Body)이 그린다 */
export const ActDialog = ({ act, ...p }: BoxProps & { act: Act }) => (act === 'confirm' ? <ConfirmDialog {...p} /> : <AlertDialog {...p} />);

export function Actions({ d, onDone, onOpen }: Props & { onOpen: (act: Act) => void }) {
  const [confirm, confirming] = useAction(async () => { onDone(await api.post<DocDetail>(`/api/docs/${encodeURIComponent(d.id)}/confirm`)); refreshAll(); toast('확인을 마쳤습니다.'); });
  const [remove, removing] = useAction(async () => {
    if (!(await ask({ title: '이 증빙을 지울까요?', text: '올린 파일과 대사 결과가 함께 지워지고 되돌릴 수 없습니다. 원장 자료는 그대로 있습니다.', ok: '지우기', danger: true }))) return;
    await api.del(`/api/docs/${encodeURIComponent(d.id)}`);
    const u = pictures.get(d.id);
    if (u) URL.revokeObjectURL(u);
    pictures.delete(d.id); fresh.delete(d.id);
    goTo(`#${trail.hash}`); refreshAll(); toast('증빙을 지웠습니다.');
  });
  /** 원장과 다르거나 따로 살펴볼 것이 있다 */
  const off = d.status === '불일치' || d.status === '확인 필요';
  const alertLink = d.alert_id && <LinkBtn href={href('alert', {}, d.alert_id)} icon="flag" kind={off ? 'primary' : 'plain'}>이어진 알림 보기</LinkBtn>;
  if (!d.canAct) return <>{alertLink}</>;
  const raise = !d.alert_id && d.status !== '실패';
  /** 사람이 먼저 거래를 골라야 하는 때에는 알림을 앞세우지 않는다 */
  const lead = off || (d.status === '원장 없음' && !d.candidates.length);
  const more = [raise && !lead && { label: '알림 만들기', icon: 'flag' as const, run: () => onOpen('alert') }, d.canDelete && { label: '지우기', icon: 'trash' as const, danger: true, run: () => void remove() }].filter((x) => !!x);
  return (
    <>
      {alertLink}
      {raise && lead && <Btn kind="primary" icon="flag" onClick={() => onOpen('alert')}>알림 만들기</Btn>}
      {d.status === '일치' && <Btn kind="primary" icon="check" busy={confirming} onClick={() => void confirm()}>확인 마치기</Btn>}
      {(off || d.status === '원장 없음') && <Btn onClick={() => onOpen('confirm')}>확인 마치기</Btn>}
      {more.length > 0 && !removing && <Menu items={more} />}
    </>
  );
}

// 어느 거래와 견줄지 사람이 고른다. 점수 대신 왜 비슷한지를 말로 보인다.
import { useState } from 'react';
import type { DocCandidate, DocDetail } from '../../../core/api/contract.ts';
import { josa } from '../../../core/format.ts';
import { ApiFail, api } from '../../lib/api.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, toast, useAction } from '../../lib/store.ts';
import { Btn, Field, Input, Select } from '../../ui/index.ts';
import { REFS, headline, plainHeadline, whatOf } from './text.ts';

export const othersOf = (d: DocDetail): DocCandidate[] => d.candidates.filter((c) => !(d.match && c.ref_type === d.match.ref_type && c.ref_id === d.match.ref_id && c.entity_code === d.match.entity_code));

export function Candidates({ d, onDone }: { d: DocDetail; onDone: (d: DocDetail) => void }) {
  const { nameOf, session } = useSession();
  const [no, setNo] = useState('');
  // 법인마다 같은 번호를 쓰므로 법인까지 정해야 한 건을 가리킨다
  const [entity, setEntity] = useState(d.match?.entity_code ?? d.entity_code ?? (session.entities.length === 1 ? session.entities[0].entity_code : ''));
  const [error, setError] = useState<string | null>(null);
  const path = `/api/docs/${encodeURIComponent(d.id)}/match`;
  const end = (next: DocDetail) => { onDone(next); refreshAll(); toast(`고른 ${josa(whatOf(next), '과', '와')} 다시 견줬습니다. ${plainHeadline(headline(next))}.`); };
  const [pick, picking] = useAction(async (c: DocCandidate) => end(await api.post<DocDetail>(path, { ref_type: c.ref_type, ref_id: c.ref_id, entity_code: c.entity_code })));
  const [find, finding] = useAction(async () => {
    setError(null);
    // 번호만 보고는 어느 원장인지 모르므로 이 문서가 견줄 수 있는 원장을 차례로 찾는다
    for (const ref_type of REFS[d.kind].types) {
      try { end(await api.post<DocDetail>(path, { ref_type, ref_id: no.trim(), entity_code: entity })); setNo(''); return; } catch (e) { if (!(e instanceof ApiFail) || e.status !== 404) throw e; }
    }
    setError('이 법인에는 그 번호가 없습니다. 법인과 번호가 맞는지 확인해 주세요.');
  });
  const list = othersOf(d);
  return (
    <div className="dc-cands">
      {list.length > 0 && <ul>{list.map((c) => (
        <li key={`${c.entity_code}${c.ref_type}${c.ref_id}`}><div><strong>{c.title}</strong><small>{nameOf(c.entity_code)}, {c.ref_id}</small><p>{c.reasons.length ? `${c.reasons.join('. ')}.` : '일부 값이 비슷합니다.'}</p></div>{d.canAct && <Btn size="sm" disabled={picking || finding} onClick={() => void pick(c)}>{`이 ${josa(whatOf(d), '과', '와')} 견주기`}</Btn>}</li>
      ))}</ul>}
      {d.canAct && REFS[d.kind].types.length > 0 && (
        <form className="dc-no" onSubmit={(e) => { e.preventDefault(); if (no.trim() && entity) void find(); }}>
          {session.entities.length > 1 && <Field label="법인"><Select value={entity} onPick={(v) => { setEntity(v); setError(null); }} options={[...(entity ? [] : [{ value: '', label: '법인 고르기' }]), ...session.entities.map((e) => ({ value: e.entity_code, label: e.entity_name }))]} /></Field>}
          <Field label={`${REFS[d.kind].no}로 직접 찾기`} error={error}><Input value={no} onChange={(e) => { setNo(e.target.value); setError(null); }} maxLength={100} /></Field>
          <Btn type="submit" busy={finding} disabled={!no.trim() || !entity || picking}>찾아서 견주기</Btn>
        </form>
      )}
    </div>
  );
}

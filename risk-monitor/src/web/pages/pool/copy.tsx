// 다른 회사 Pool에서 가져오기. 무엇이 들어오고 빠지는지 먼저 보인다.
import { useState } from 'react';
import type { PoolSummary, PoolView } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { useAction, useApi } from '../../lib/store.ts';
import { Btn, Dialog, Empty, Field, Load, Segment, Select, ask } from '../../ui/index.ts';
import { tellChange } from './shared.tsx';

type Mode = 'merge' | 'replace';
export function CopyDialog({ v, open, onClose }: { v: PoolView; open: boolean; onClose: () => void }) {
  const code = v.entity.entity_code;
  const me = v.entity.short_name;
  const list = useApi<PoolSummary[]>(open ? '/api/pool' : null);
  const [from, setFrom] = useState('');
  const [mode, setMode] = useState<Mode>('merge');
  const src = useApi<PoolView>(open && from ? `/api/pool/${encodeURIComponent(from)}` : null);
  const source = src.data?.entity.entity_code === from ? src.data.items.filter((x) => x.status === '적용') : null;
  const have = new Map(v.items.map((x) => [x.risk.id, x]));
  const fresh = source?.filter((x) => !have.has(x.risk.id)).length ?? 0;
  const gone = source ? v.items.filter((x) => !source.some((s) => s.risk.id === x.risk.id)).length : 0;
  const changed = source?.filter((x) => { const m = have.get(x.risk.id); return m && (m.status !== '적용' || m.likelihood !== x.likelihood || m.impact !== x.impact || m.note !== x.note); }).length ?? 0;
  const none = mode === 'merge' ? !fresh : !fresh && !gone && !changed;
  const others = (list.data ?? []).filter((s) => s.entity_code !== code && s.total);
  const [run, busy] = useAction(async () => {
    if (mode === 'replace' && v.items.length && !(await ask({ title: `${me}의 Pool을 바꿀까요?`, text: `지금 담긴 리스크 가운데 ${int(gone)}개가 빠지고, 거기에 적어 둔 점수와 담당자와 메모도 함께 사라집니다. 되돌리려면 먼저 엑셀로 받아 두세요.`, ok: 'Pool 바꾸기', danger: true }))) return;
    const view = await api.post<PoolView>(`/api/pool/${encodeURIComponent(code)}/copy`, { from, mode });
    const c = view.change;
    onClose();
    const parts = [c?.added && `${int(c.added)}개를 새로 담고`, c?.updated && `${int(c.updated)}개를 고치고`, c?.removed && `${int(c.removed)}개를 뺐습니다`].filter(Boolean) as string[];
    const last = parts.pop() ?? '';
    tellChange(view, `${me} Pool에 리스크 ${[...parts, last.replace(/담고$/, '담았습니다').replace(/고치고$/, '고쳤습니다')].join(' ')}`);
  });
  return (
    <Dialog open={open} busy={busy} onClose={onClose} title="다른 회사 Pool에서 가져오기" sub={`${me}의 Pool에 다른 회사가 담은 리스크를 옮깁니다. 담당자는 옮기지 않습니다.`} foot={others.length ? <><Btn disabled={busy} onClick={onClose}>그만두기</Btn><Btn kind={mode === 'replace' ? 'danger' : 'primary'} busy={busy} disabled={!source || none} onClick={() => void run()}>{mode === 'replace' ? '이대로 바꾸기' : source && fresh ? `${int(fresh)}개 가져오기` : '가져오기'}</Btn></> : undefined}>
      <Load q={list} lines={3}>{() => (!others.length ? <Empty title="가져올 수 있는 회사가 없습니다">담당하는 회사가 하나이거나 다른 회사의 Pool이 비어 있습니다.</Empty> : (
        <div className="stack">
          <Field label="어느 회사에서 가져올까요"><Select value={from} onPick={setFrom} options={[{ value: '', label: '회사를 고르세요' }, ...others.map((s) => ({ value: s.entity_code, label: `${s.short_name} (${s.total}개)` }))]} /></Field>
          <Segment label="가져오는 방식" value={mode} onPick={setMode} options={[{ value: 'merge', label: '없는 것만 더하기' }, { value: 'replace', label: '그 회사와 똑같이 바꾸기' }]} />
          <div className="pl-plan" aria-live="polite">
            {!from ? <p className="muted">회사를 고르면 무엇이 달라지는지 보여 드립니다.</p>
              : src.error ? <p className="red">{src.error.message}</p>
              : !source ? <p className="muted">두 회사의 Pool을 견주고 있습니다.</p>
              : none ? <p>{mode === 'merge' ? '그 회사가 담은 리스크를 이미 모두 담고 있어 가져올 것이 없습니다.' : '두 회사의 Pool이 이미 같습니다.'}</p>
              : <ul className="pl-lines"><li><strong>{int(fresh)}개</strong>가 새로 들어옵니다.</li>{mode === 'merge' ? <li>이미 담긴 {int(source.length - fresh)}개는 점수와 메모를 그대로 둡니다.</li> : <><li>{changed ? <><strong>{int(changed)}개</strong>는 점수나 메모가 그 회사 것으로 바뀝니다.</> : '이미 담긴 것의 점수는 바뀌지 않습니다.'}</li><li className={gone ? 'red' : undefined}><strong>{int(gone)}개</strong>가 Pool에서 빠집니다.</li></>}</ul>}
          </div>
        </div>
      ))}</Load>
    </Dialog>
  );
}

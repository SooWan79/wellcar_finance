// 어느 법인을 볼지 고른다. 상위 법인을 고르면 하위 법인까지 함께 본다.
import { useMemo, useState } from 'react';
import type { EntityNode } from '../../core/api/contract.ts';
import { useSession } from '../lib/session.tsx';
import { usePhone } from '../lib/store.ts';
import { Dialog, Icon, Popover, SearchBox, cx } from '../ui/index.ts';

function Tree({ done }: { done: () => void }) {
  const { session, scope, setScope, allLabel } = useSession();
  const [q, setQ] = useState('');
  const list = useMemo(() => session.entities.filter((e) => !q || `${e.entity_name} ${e.entity_code} ${e.country_name}`.toLowerCase().includes(q.toLowerCase())), [session.entities, q]);
  const pick = (code: string) => { setScope(code); done(); };
  const under = (code: string) => session.entities.filter((x) => x.entity_code !== code && x.path.includes(code)).length;
  const minDepth = Math.min(...session.entities.map((e) => e.depth), 0);
  return (
    <div className="scope-tree">
      {session.entities.length > 6 && <SearchBox value={q} onChange={setQ} placeholder="법인 이름이나 나라" />}
      <ul role="listbox" aria-label="법인">
        {!q && <li><button type="button" role="option" aria-selected={scope === 'ALL'} onClick={() => pick('ALL')}><span>{allLabel}</span><small>법인 {session.entities.length}곳</small></button></li>}
        {list.map((e) => <li key={e.entity_code}><button type="button" role="option" aria-selected={scope === e.entity_code} style={{ paddingLeft: 12 + (q ? 0 : (e.depth - minDepth) * 16) }} onClick={() => pick(e.entity_code)}><span>{e.entity_name}</span><small>{under(e.entity_code) ? `하위 ${under(e.entity_code)}곳 포함` : e.entity_type === 'OVERSEAS' ? e.country_name : ''}{e.status !== '운영' ? ` ${e.status} 중` : ''}</small></button></li>)}
        {!list.length && <li className="none">찾는 법인이 없습니다.</li>}
      </ul>
    </div>
  );
}
export function ScopePicker() {
  const { session, scopeLabel, scope, entity } = useSession();
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const text = phone && scope !== 'ALL' ? entity(scope)?.short_name ?? scopeLabel : scopeLabel;
  if (session.entities.length === 1) return <span className="scope-btn scope-only">{text}</span>;
  if (phone) return <><button type="button" className="scope-btn" onClick={() => setOpen(true)}><span>{text}</span><Icon name="down" size={16} /></button><Dialog open={open} onClose={() => setOpen(false)} title="어느 법인을 볼까요"><Tree done={() => setOpen(false)} /></Dialog></>;
  return <Popover width={340} button={({ open: o, toggle }) => <button type="button" className={cx('scope-btn', o && 'on')} aria-haspopup="listbox" aria-expanded={o} onClick={toggle}><span>{text}</span><Icon name="down" size={16} /></button>}>{(close) => <Tree done={close} />}</Popover>;
}
/** 화면 안에서 법인 하나를 고를 때 쓰는 목록 */
export const entityOptions = (list: EntityNode[]): { value: string; label: string }[] => list.map((e) => ({ value: e.entity_code, label: `${'\u2003'.repeat(e.depth)}${e.entity_name}` }));

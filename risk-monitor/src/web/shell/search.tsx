// 상단의 찾기 칸. 질문이면 질문하기로, 이름이면 알림·법인·화면으로 보낸다.
import { useEffect, useMemo, useRef, useState } from 'react';
import { INDICATORS } from '../../core/detect/catalog.ts';
import { go } from '../lib/router.ts';
import { useSession } from '../lib/session.tsx';
import { Icon } from '../ui/index.ts';
import type { IconName } from '../ui/index.ts';
import { PAGES } from './nav.ts';

interface Hit { icon: IconName; text: string; sub?: string; run: () => void }
export function GlobalSearch({ onDone, autoFocus }: { onDone?: () => void; autoFocus?: boolean }) {
  const { session, setScope, can } = useSession();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); ref.current?.focus(); } };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  }, []);
  const hits = useMemo<Hit[]>(() => {
    const t = q.trim();
    if (!t) return [];
    const has = (s: string) => s.toLowerCase().replace(/\s/g, '').includes(t.toLowerCase().replace(/\s/g, ''));
    const ask: Hit = { icon: 'ask', text: t, sub: '자료에 질문하기', run: () => go('ask', { q: t }) };
    const find: Hit = { icon: 'flag', text: t, sub: '알림에서 거래처, 직원, 전표 찾기', run: () => go('alerts', { q: t, status: 'all' }) };
    // 띄어쓰기가 여럿이거나 물음으로 끝나면 질문일 가능성이 크다
    const asking = /[?？]$|(줘|까|나요|은|는|가|요)$/.test(t) || t.split(/\s+/).length > 2;
    return [
      ...(asking ? [ask, find] : [find, ask]),
      ...session.entities.filter((e) => has(e.entity_name) || has(e.entity_code)).slice(0, 4).map((e): Hit => ({ icon: 'tree', text: e.entity_name, sub: '이 법인만 보기', run: () => { setScope(e.entity_code); go('board'); } })),
      ...INDICATORS.filter((i) => has(i.name) || has(i.id)).slice(0, 4).map((i): Hit => ({ icon: 'gauge', text: i.name, sub: '리스크 지표', run: () => go('kri', {}, i.id) })),
      ...Object.entries(PAGES).filter(([, p]) => has(p.name) && (!p.needs || can(p.needs))).slice(0, 3).map(([k, p]): Hit => ({ icon: p.icon, text: p.name, sub: '화면 열기', run: () => go(k) })),
    ];
  }, [q, session.entities, setScope, can]);
  const done = (h?: Hit) => { if (!h) return; h.run(); setQ(''); setOpen(false); ref.current?.blur(); onDone?.(); };
  return (
    <div className="gsearch" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <Icon name="search" size={16} />
      <input ref={ref} type="search" role="combobox" aria-expanded={open && hits.length > 0} aria-controls="gsearch-list" aria-activedescendant={open && hits[at] ? `gs-${at}` : undefined} autoComplete="off" autoFocus={autoFocus} aria-label="찾기와 질문" placeholder="거래처나 지표를 찾거나 질문하세요" value={q}
        onChange={(e) => { setQ(e.target.value); setAt(0); setOpen(true); }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return; // 한글 조합 중의 Enter는 글자를 정하는 키다
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % Math.max(1, hits.length)); }
          if (e.key === 'Enter') { e.preventDefault(); done(hits[at]); }
          if (e.key === 'Escape') { setOpen(false); ref.current?.blur(); }
        }} />
      {open && hits.length > 0 && <ul id="gsearch-list" role="listbox" className="pop-box">{hits.map((h, i) => <li key={i} id={`gs-${i}`} role="option" aria-selected={i === at} onPointerEnter={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); done(h); }}><Icon name={h.icon} /><span>{h.text}</span><small>{h.sub}</small></li>)}</ul>}
    </div>
  );
}

// 데이터 사전: 어떤 자료가 있는지 묶음별로 보고, 이름을 눌러 질문 칸에 넣는다
import { useMemo, useState } from 'react';
import type { CatalogColumn, CatalogTable } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';
import { useApi } from '../../lib/store.ts';
import { Btn, Icon, Load, SearchBox, Tag, cx } from '../../ui/index.ts';
import { insertName } from './box.tsx';

interface Hit { t: CatalogTable; /** 찾는 말이 든 열. 표 이름이 맞으면 모두 */ columns: CatalogColumn[]; byColumn: boolean }
function search(list: CatalogTable[], word: string): Hit[] {
  const w = word.replace(/\s/g, '').toLowerCase();
  const has = (...s: (string | undefined)[]) => s.some((x) => x?.replace(/\s/g, '').toLowerCase().includes(w));
  return list.flatMap((t): Hit[] => {
    if (!w || has(t.label, t.name, t.desc)) return [{ t, columns: t.columns, byColumn: false }];
    const columns = t.columns.filter((c) => has(c.label, c.name, c.desc, ...c.enum ?? []));
    return columns.length ? [{ t, columns, byColumn: true }] : [];
  });
}

function TableItem({ hit, open, toggle, onPut }: { hit: Hit; open: boolean; toggle: () => void; onPut: (label: string, name: string) => void }) {
  const { t, columns, byColumn } = hit;
  return (
    <li className={cx(open && 'on')}>
      <button type="button" className="ak-table" aria-expanded={open} onClick={toggle}><Icon name={open ? 'down' : 'right'} size={15} /><span><strong>{t.label}</strong><small>{t.desc}</small></span><small className="num">{int(t.rows)}행</small></button>
      {open && (
        <div className="ak-cols">
          <Btn size="sm" icon="plus" onClick={() => onPut(t.label, t.name)}>'{t.label}' 넣기</Btn>
          <ul>{columns.map((c) => (
            <li key={c.name}><button type="button" title={`${c.label} 넣기`} onClick={() => onPut(c.label, c.name)}>
              <span><strong>{c.label}</strong> <code>{c.name}</code>{c.pii && <Tag icon="lock">개인정보</Tag>}</span>
              {c.desc && <span className="ak-desc">{c.desc}</span>}
              {c.enum && !c.enum.every((v) => c.desc?.includes(v)) && <span className="ak-desc">값: {c.enum.join(', ')}</span>}
            </button></li>
          ))}</ul>
          {byColumn && columns.length < t.columns.length && <p className="hint">찾는 말이 든 열만 보였습니다. 이 표의 열은 모두 {int(t.columns.length)}개입니다.</p>}
        </div>
      )}
    </li>
  );
}

export function Words({ onDone }: { /** 넣은 뒤에 할 일(창을 닫는다) */ onDone?: () => void }) {
  const q = useApi<CatalogTable[]>('/api/catalog');
  const [word, setWord] = useState('');
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const hits = useMemo(() => search(q.data ?? [], word.trim()), [q.data, word]);
  const groups = useMemo(() => [...new Set(hits.map((h) => h.t.group_label))].map((name) => ({ name, list: hits.filter((h) => h.t.group_label === name) })), [hits]);
  const toggle = (name: string) => setOpen((s) => { const n = new Set(s); if (!n.delete(name)) n.add(name); return n; });
  const put = (label: string, name: string) => { onDone?.(); insertName(label, name); };
  return (
    <div className="ak-words">
      <SearchBox value={word} onChange={(v) => { setWord(v); setOpen(new Set()); }} placeholder="표나 열 이름, 값" />
      <p className="hint">이름을 누르면 질문 칸에 들어갑니다. SQL을 고치는 중이면 SQL에 들어갑니다.</p>
      <Load q={q} lines={8}>{() => (groups.length ? groups.map(({ name, list }) => (
        <section key={name}><h3>{name}</h3><ul>{list.map((h) => <TableItem key={h.t.name} hit={h} open={open.has(h.t.name) !== (h.byColumn && hits.length <= 12)} toggle={() => toggle(h.t.name)} onPut={put} />)}</ul></section>
      )) : <p className="none">'{word}'에 맞는 표나 열이 없습니다. 다른 말로 찾아 주세요.</p>)}</Load>
    </div>
  );
}

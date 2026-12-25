// 준비된 위젯에서 골라 담는 서랍
import { useEffect, useMemo, useState } from 'react';
import type { Widget } from '../../../core/api/contract.ts';
import type { Topic } from '../../../core/agent/widgets.ts';
import { int } from '../../../core/format.ts';
import { Btn, Dialog, Notice, SearchBox, Skeleton, Tag } from '../../ui/index.ts';
import { MAX_WIDGETS } from './store.ts';

const KIND: Record<Widget['chart']['type'], string> = { number: '숫자', bar: '막대', hbar: '순위', line: '추이', heat: '교차표', scatter: '관계', table: '표' };

export function Pick({ open, onClose, widgets, onAdd }: { open: boolean; onClose: () => void; widgets: Widget[]; onAdd: (w: Omit<Widget, 'id'>) => void }) {
  const [topics, setTopics] = useState<Topic[] | null>(null);
  const [word, setWord] = useState('');
  useEffect(() => { if (open && !topics) void import('../../../core/agent/widgets.ts').then((m) => setTopics(m.TOPICS)); }, [open, topics]);
  const list = useMemo(() => {
    const t = word.trim().toLowerCase();
    return (topics ?? []).map((x) => ({ ...x, widgets: x.widgets.filter((w) => !t || `${x.name} ${w.title} ${w.note ?? ''}`.toLowerCase().includes(t)) })).filter((x) => x.widgets.length);
  }, [topics, word]);
  const have = new Set(widgets.map((w) => w.sql.trim()));
  const full = widgets.length >= MAX_WIDGETS;
  return (
    <Dialog open={open} onClose={onClose} side title="위젯 더하기" sub={`지금 ${int(widgets.length)}개를 담았고, ${MAX_WIDGETS}개까지 담을 수 있습니다.`} foot={<Btn onClick={onClose}>다 골랐습니다</Btn>}>
      <SearchBox value={word} onChange={setWord} placeholder="위젯 찾기" />
      {full && <Notice tone="warn">더 담으려면 쓰지 않는 위젯을 먼저 빼 주세요.</Notice>}
      {!topics ? <Skeleton lines={8} /> : !list.length ? <p className="none">'{word}'에 맞는 위젯이 없습니다. 질문하기에서 직접 물어 만들 수 있습니다.</p> : list.map((t) => (
        <section key={t.id} className="bo-topic"><h3>{t.name}</h3>
          <ul>{t.widgets.map((w) => (
            <li key={w.title}><span><strong>{w.title}</strong> <small>{KIND[w.chart.type]}</small>{w.note && <p>{w.note}</p>}</span>
              {have.has(w.sql.trim()) ? <Tag tone="blue" icon="check">담음</Tag> : <Btn size="sm" icon="plus" disabled={full} aria-label={`${w.title} 담기`} onClick={() => onAdd(w)}>담기</Btn>}</li>
          ))}</ul>
        </section>
      ))}
    </Dialog>
  );
}

// 고치기: 이름, 공유, 순서(끌기와 버튼), 크기, 위젯 더하고 빼기. 저장하기 전에는 아무것도 바뀌지 않는다.
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { Board, SqlResult, Widget } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { messageOf, refreshAll, toast, useAction, usePhone } from '../../lib/store.ts';
import { Btn, Empty, Field, Icon, Input, PageHead, Segment, Sheet, Switch, ToFix, askDiscard, cx, toFirstError, useInline } from '../../ui/index.ts';
import { SIZES, spans } from './pack.ts';
import { Pick } from './pick.tsx';
import { MAX_NAME, MAX_WIDGETS, NEW, draftStore, newId } from './store.ts';
import type { Data, Draft } from './store.ts';
import { Body } from './widget.tsx';

/** 방금 담아 아직 저장하지 않은 위젯은 SQL을 바로 돌려 미리 그린다 */
function usePreviews(widgets: Widget[]): Data {
  const { scope, session } = useSession();
  const [got, setGot] = useState<Data>({});
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const w of widgets) {
      if (!w.id.startsWith(NEW) || asked.current.has(w.id)) continue;
      asked.current.add(w.id);
      api.post<SqlResult>('/api/sql', { sql: w.sql.replace(/:today\b/g, `'${session.today}'`), scope })
        .then((d) => setGot((g) => ({ ...g, [w.id]: d })), (e: unknown) => setGot((g) => ({ ...g, [w.id]: { error: messageOf(e) } })));
    }
  }, [widgets, scope, session.today]);
  return got;
}

export function Edit({ b, data }: { b: Board; data: Data | undefined }) {
  const { session } = useSession();
  const { q } = useRoute();
  const phone = usePhone();
  const user = session.user!.id;
  const kept = draftStore.use();
  const d: Draft = kept?.id === b.id && kept.user === user ? kept : { id: b.id, user, name: b.name, shared: b.shared, widgets: b.widgets };
  const set = (p: Partial<Draft>) => draftStore.set({ ...d, ...p });
  const changed = d.name !== b.name || d.shared !== b.shared || JSON.stringify(d.widgets) !== JSON.stringify(b.widgets);
  const [pick, setPick] = useState(q.get('edit') === 'add');
  const [drag, setDrag] = useState<string | null>(null);
  // 지나가는 동안 옮기면 카드가 밀리며 자리가 되돌아온다. 놓을 자리만 보여 주고 놓을 때 한 번 옮긴다
  const [over, setOver] = useState<string | null>(null);
  const held = useRef<string | null>(null);
  const [say, setSay] = useState('');
  const previews = usePreviews(d.widgets);
  const span = spans(d.widgets.map((w) => w.size));
  const grid = useRef<HTMLUListElement>(null);

  const move = (id: string, to: number) => {
    const from = d.widgets.findIndex((w) => w.id === id);
    if (from < 0 || to < 0 || to >= d.widgets.length || to === from) return;
    const next = [...d.widgets];
    next.splice(to, 0, ...next.splice(from, 1));
    set({ widgets: next });
    setSay(`${d.widgets[from].title} 위젯을 ${to + 1}번째로 옮겼습니다.`);
  };
  const step = (w: Widget, i: number, by: number) => {
    move(w.id, i + by);
    requestAnimationFrame(() => { const el = grid.current?.querySelector<HTMLElement>(`[data-id="${w.id}"]`); el?.scrollIntoView({ block: 'nearest' }); });
  };
  const change = (id: string, p: Partial<Widget>) => set({ widgets: d.widgets.map((w) => (w.id === id ? { ...w, ...p } : w)) });
  const drop = (w: Widget) => { const was = d.widgets; set({ widgets: was.filter((x) => x.id !== w.id) }); toast(`'${w.title}' 위젯을 뺐습니다.`, 'info', { label: '되돌리기', run: () => { const now = draftStore.get(); if (now?.id === b.id) draftStore.set({ ...now, widgets: now.widgets.some((x) => x.id === w.id) ? now.widgets : was.filter((x) => x.id === w.id || now.widgets.some((y) => y.id === x.id)) }); } }); };
  const leave = () => { draftStore.set(null); patchQuery({ edit: null }); };
  const cancel = async () => { if (changed && !(await askDiscard('고친 내용을 버릴까요?', '저장하지 않은 이름, 순서, 위젯이 처음대로 돌아갑니다.'))) return; leave(); };
  const box = useInline<HTMLDivElement>(cancel, ['.bo [data-edit]']);
  const [save, saving] = useAction(async () => {
    await api.put(`/api/boards/${b.id}`, { name: d.name.trim(), shared: d.shared, widgets: d.widgets.map((w) => ({ ...w, id: w.id.startsWith(NEW) ? '' : w.id })) });
    leave();
    refreshAll();
    toast(`'${d.name.trim()}' 대시보드를 저장했습니다.`);
  });
  const blank = [d.name, ...d.widgets.map((w) => w.title)].filter((x) => !x.trim()).length;
  const acts = <><ToFix n={blank} /><Btn icon="plus" onClick={() => setPick(true)} disabled={saving}>위젯 더하기</Btn><Btn onClick={() => void cancel()} disabled={saving}>그만두기</Btn><Btn kind="primary" icon="save" busy={saving} disabled={!changed} onClick={() => { if (blank) toFirstError(); else void save(); }}>저장</Btn></>;
  return (
    <div className="stack bo bo-fix" ref={box.ref}>
      <PageHead title="대시보드 고치기" sub={phone ? '저장하기 전에는 아무것도 바뀌지 않습니다.' : '끌거나 버튼을 눌러 순서를 바꿉니다. 줄에 빈칸이 남지 않게 폭은 조금씩 맞춰집니다.'}
        actions={!phone && acts} />
      {phone && <div className="bo-acts">{acts}</div>}
      <Sheet className="bo-set">
        <Field label="대시보드 이름" error={d.name.trim() ? null : '이름을 적어 주세요.'}><Input value={d.name} maxLength={MAX_NAME} onChange={(e) => set({ name: e.target.value })} /></Field>
        <div><Switch on={d.shared} onToggle={(v) => set({ shared: v })} label="모든 사용자에게 공유" /><p className="hint">공유해도 숫자는 보는 분이 맡은 법인의 것만 나옵니다. 제목과 SQL은 그대로 보입니다.</p></div>
      </Sheet>
      {d.widgets.length === 0 && <Sheet><Empty icon="layout" title="담은 위젯이 없습니다" action={<Btn icon="plus" onClick={() => setPick(true)}>위젯 더하기</Btn>}>준비된 위젯에서 골라 담아 주세요.</Empty></Sheet>}
      <ul className="bo-grid bo-editing" ref={grid} aria-label="위젯">
        {d.widgets.map((w, i) => (
          <li key={w.id} data-id={w.id} className={cx('sheet bo-w', `bo-${span[i]}`, drag === w.id && 'bo-drag', over === w.id && drag !== w.id && 'bo-over')}
            onDragOver={(e) => { if (!held.current) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== w.id) setOver(w.id); }}
            onDragEnter={() => { if (held.current) setOver(w.id); }}
            onDrop={(e) => { e.preventDefault(); if (held.current) move(held.current, i); }}>
            <div className="bo-tools">
              <button type="button" className="bo-grip" draggable aria-label={`${w.title || '위젯'} 끌어서 옮기기. 화살표 키로도 옮깁니다`}
                onDragStart={(e) => { held.current = w.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', w.id); const card = e.currentTarget.closest('li'); if (card) e.dataTransfer.setDragImage(card, 24, 24); setTimeout(() => setDrag(held.current)); }}
                onDragEnd={() => { held.current = null; setDrag(null); setOver(null); }}
                onKeyDown={(e: KeyboardEvent) => { const by = ['ArrowUp', 'ArrowLeft'].includes(e.key) ? -1 : ['ArrowDown', 'ArrowRight'].includes(e.key) ? 1 : 0; if (by) { e.preventDefault(); step(w, i, by); } }}><Icon name="menu" size={17} /></button>
              <Input aria-label={`${i + 1}번째 위젯 제목`} aria-invalid={!w.title.trim() || undefined} placeholder="위젯 제목을 적어 주세요" value={w.title} maxLength={80} onChange={(e) => change(w.id, { title: e.target.value })} />
              <span className="bo-move">
                <Btn size="sm" kind="quiet" icon="up" aria-label={`${w.title} 앞으로`} disabled={i === 0} onClick={() => step(w, i, -1)} />
                <Btn size="sm" kind="quiet" icon="down" aria-label={`${w.title} 뒤로`} disabled={i === d.widgets.length - 1} onClick={() => step(w, i, 1)} />
                <Btn size="sm" kind="quiet" icon="trash" aria-label={`${w.title} 빼기`} onClick={() => drop(w)} />
              </span>
              <Segment label={`${w.title} 크기`} value={w.size} options={SIZES} onPick={(size) => change(w.id, { size })} />
            </div>
            <div className="bo-shade"><Body w={w} data={previews[w.id] ?? data?.[w.id]} /></div>
          </li>
        ))}
      </ul>
      <p className="bo-say" role="status">{say}</p>
      <Pick open={pick} onClose={() => { setPick(false); if (q.get('edit') === 'add') patchQuery({ edit: 1 }); }} widgets={d.widgets} onAdd={(w) => { if (d.widgets.length < MAX_WIDGETS) { set({ widgets: [...d.widgets, { ...w, id: newId() }] }); toast(`'${w.title}' 위젯을 ${int(d.widgets.length + 1)}번째에 담았습니다.`, 'info'); } }} />
    </div>
  );
}

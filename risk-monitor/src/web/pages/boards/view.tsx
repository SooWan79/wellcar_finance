// 대시보드 하나 보기. 고치기는 edit.tsx가 맡는다.
import { useState } from 'react';
import type { Board, Widget } from '../../../core/api/contract.ts';
import { dateKo, int, josa } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { go, href, patchQuery, useRoute } from '../../lib/router.ts';
import { useScoped, useSession } from '../../lib/session.tsx';
import { refreshAll, toast, useAction } from '../../lib/store.ts';
import { Btn, Empty, Input, LinkBtn, Menu, Notice, PageHead, Sheet, Tag, ask } from '../../ui/index.ts';
import { useNext } from '../entities/start.tsx';
import { Edit } from './edit.tsx';
import { spans } from './pack.ts';
import { MAX_NAME, draftStore } from './store.ts';
import type { Data } from './store.ts';
import { WidgetView } from './widget.tsx';

/** 방금 만들어 준 대시보드에 이름을 붙이거나 물린다 */
function NameIt({ b }: { b: Board }) {
  const [name, setName] = useState(b.name);
  const [save, saving] = useAction(async () => { await api.put(`/api/boards/${b.id}`, { name: name.trim() }); patchQuery({ made: null }); refreshAll(); toast(`'${name.trim()}' 대시보드를 저장했습니다.`); });
  const [drop, dropping] = useAction(async () => { await api.del(`/api/boards/${b.id}`); go('boards'); refreshAll(); toast('만든 대시보드를 지웠습니다.'); });
  return (
    <Sheet title={`위젯 ${int(b.widgets.length)}개로 대시보드를 만들었습니다`} sub="마음에 들면 이름을 정해 저장해 주세요. 위젯은 나중에 더하거나 뺄 수 있습니다.">
      <form className="bo-name" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void save(); }}>
        <Input aria-label="대시보드 이름" value={name} maxLength={MAX_NAME} onChange={(e) => setName(e.target.value)} />
        <Btn kind="primary" type="submit" icon="save" busy={saving} disabled={!name.trim() || dropping}>이 이름으로 저장</Btn>
        <Btn busy={dropping} disabled={saving} onClick={() => void drop()}>저장하지 않고 지우기</Btn>
      </form>
    </Sheet>
  );
}

export function BoardPage({ b, all }: { b: Board; all: Board[] }) {
  const { session, scope, scopeLabel } = useSession();
  const next = useNext(scope);
  const { q } = useRoute();
  const user = session.user!;
  const data = useScoped<Data>(b.widgets.length ? `/api/boards/${b.id}/data` : null);
  const draft = draftStore.use();
  const kept = draft?.id === b.id && draft.user === user.id;
  const begin = (add = false) => patchQuery({ edit: add ? 'add' : 1, made: null });
  const [copy, copying] = useAction(async () => {
    const r = await api.post<Board>('/api/boards', { name: `${b.name.slice(0, MAX_NAME - 3)} 사본`, from: b.id });
    refreshAll();
    go('boards', {}, r.id);
    toast('내 대시보드로 복사했습니다. 이제 고칠 수 있습니다.');
  });
  const [remove] = useAction(async () => {
    if (!(await ask({ title: `'${b.name}' 대시보드를 지울까요?`, text: b.shared ? '공유받은 분들도 더는 볼 수 없습니다. 지운 대시보드는 되돌릴 수 없습니다.' : '지운 대시보드는 되돌릴 수 없습니다. 원래 자료는 그대로 남습니다.', ok: '대시보드 지우기', danger: true }))) return;
    await api.del(`/api/boards/${b.id}`);
    if (kept) draftStore.set(null);
    go('boards');
    refreshAll();
    toast('대시보드를 지웠습니다.');
  });
  const [drop] = useAction(async (w: Widget) => {
    if (!(await ask({ title: `'${w.title}' 위젯을 뺄까요?`, text: '다시 보려면 위젯을 새로 담아야 합니다.', ok: '위젯 빼기', danger: true }))) return;
    await api.put(`/api/boards/${b.id}`, { widgets: b.widgets.filter((x) => x.id !== w.id) });
    refreshAll();
    toast(`'${w.title}' 위젯을 뺐습니다.`);
  });
  if (b.mine && q.get('edit')) return <Edit key={b.id} b={b} data={data.data} />;

  const span = spans(b.widgets.map((w) => w.size));
  const made = b.mine && !!q.get('made');
  const others = all.filter((x) => x.id !== b.id);
  return (
    <div className="stack bo">
      <PageHead back={{ href: href('boards'), label: '내 대시보드' }} title={<>{b.name}{b.mine && b.shared && <> <Tag tone="blue">공유 중</Tag></>}</>}
        sub={`${scopeLabel}의 자료입니다. ${b.mine ? '' : `${b.owner} 님이 공유했고, `}${dateKo(b.updated_at, session.today)}에 마지막으로 고쳤습니다.`}
        actions={!made && <>
          {others.length > 0 && <Menu kind="plain" label="다른 대시보드 보기" button="다른 대시보드" items={others.map((x) => ({ label: x.name, sub: x.mine ? '내가 만든 것' : `${x.owner} 님이 공유`, href: href('boards', {}, x.id) }))} />}
          {b.mine
            ? <><Btn icon="edit" data-edit onClick={() => begin()}>고치기</Btn><Menu label="대시보드 메뉴" items={[{ label: '복사해서 쓰기', icon: 'copy', run: () => void copy() }, { label: '대시보드 지우기', icon: 'trash', danger: true, run: () => void remove() }]} /></>
            : <Btn icon="copy" kind="primary" busy={copying} onClick={() => void copy()}>복사해서 쓰기</Btn>}
        </>} />
      {made && <NameIt b={b} />}
      {kept && <Notice tone="warn" action={<span className="row"><Btn size="sm" onClick={() => begin()}>이어서 고치기</Btn><Btn size="sm" kind="quiet" onClick={() => draftStore.set(null)}>버리기</Btn></span>}>저장하지 않은 고친 내용이 있습니다.</Notice>}
      {next && b.widgets.length > 0 && <Notice tone="warn" action={<LinkBtn size="sm" href={next.href}>{next.label}</LinkBtn>}>{josa(scopeLabel, '은', '는')} 아직 점검을 시작하지 않은 법인이라 비어 있는 위젯이 있습니다. {next.text}</Notice>}
      {data.error && <Notice tone="bad" action={<Btn size="sm" onClick={data.reload}>다시 읽기</Btn>}>{data.error.message}</Notice>}
      {b.widgets.length === 0
        ? <Sheet><Empty icon="layout" title="아직 담은 위젯이 없습니다" action={b.mine ? <span className="row"><Btn kind="primary" icon="plus" onClick={() => begin(true)}>준비된 위젯 고르기</Btn><LinkBtn href={href('ask')} icon="ask">질문하기로 가기</LinkBtn></span> : undefined}>{b.mine ? '준비된 위젯에서 고르거나, 질문하기에서 얻은 결과를 담을 수 있습니다.' : '만든 분이 위젯을 담으면 여기에 보입니다.'}</Empty></Sheet>
        : (
          <ul className={`bo-grid${data.loading && data.data ? ' load-again' : ''}`} aria-label="위젯">
            {b.widgets.map((w, i) => <li key={w.id} className={`sheet bo-w bo-${span[i]}`}><WidgetView w={w} data={data.error ? { error: data.error.message } : data.data?.[w.id]} mine={b.mine} owner={b.owner} reload={data.reload} onSize={() => begin()} onDrop={() => void drop(w)} /></li>)}
          </ul>
        )}
    </div>
  );
}

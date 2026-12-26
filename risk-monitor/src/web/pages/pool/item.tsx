// Pool에 담은 리스크 하나를 옆 창에서 본다: 점수를 매긴 까닭, 지표 상태, 고치기, 제외하기
import { useEffect, useState } from 'react';
import type { PoolItem, PoolView } from '../../../core/api/contract.ts';
import { kriText } from '../../../core/detect/kri.ts';
import { dateKo, int, josa } from '../../../core/format.ts';
import { PROCESS_SHORT } from '../../../core/library/axes.ts';
import { api } from '../../lib/api.ts';
import { href } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, toast, useAction } from '../../lib/store.ts';
import { Area, Btn, Dialog, Empty, Field, Fold, Kv, LevelTag, Menu, Notice, Select, Sev, Tag, ToFix, ask, askDiscard, toFirstError, useLeave } from '../../ui/index.ts';
import { Controls, Lines, Part, ScorePick, ScoreTag, Stopped, running, signalHref, tellChange } from './shared.tsx';

const NOTE_MAX = 500;

export function ItemPanel({ v, id, onClose }: { v: PoolView; id: string | null; onClose: () => void }) {
  const x = v.items.find((i) => i.risk.id === id);
  if (id && !x) return <Dialog side open onClose={onClose} title="이 회사가 담지 않은 리스크입니다"><Empty title="Pool에서 뺐거나 아직 담지 않은 리스크입니다" action={<a className="btn btn-plain" href={href('library', { to: v.entity.entity_code }, id)}><span>라이브러리에서 보기</span></a>} /></Dialog>;
  return x ? <Panel key={x.risk.id} v={v} x={x} onClose={onClose} /> : null;
}

function Panel({ v, x, onClose }: { v: PoolView; x: PoolItem; onClose: () => void }) {
  const { session } = useSession();
  const code = v.entity.entity_code;
  const path = `/api/pool/${encodeURIComponent(code)}/${encodeURIComponent(x.risk.id)}`;
  const [l, setL] = useState(x.likelihood);
  const [i, setI] = useState(x.impact);
  const [owner, setOwner] = useState(x.owner_id ?? '');
  const [note, setNote] = useState(x.note ?? '');
  const [out, setOut] = useState(false);
  // 저장한 뒤 서버가 다듬은 값으로 칸을 다시 채운다. 창을 새로 만들면 뒤이어 뜬 알림 창 위를 덮는다
  useEffect(() => { setL(x.likelihood); setI(x.impact); setOwner(x.owner_id ?? ''); setNote(x.note ?? ''); }, [x.status, x.likelihood, x.impact, x.owner_id, x.note]);
  const off = x.status === '제외';
  const long = note.trim().length > NOTE_MAX ? `${NOTE_MAX}자까지 적을 수 있습니다. ${note.trim().length - NOTE_MAX}자를 줄여 주세요.` : off && !note.trim() ? '제외한 까닭은 비울 수 없습니다.' : null;
  const patch = { ...(l !== x.likelihood ? { likelihood: l } : {}), ...(i !== x.impact ? { impact: i } : {}), ...(owner !== (x.owner_id ?? '') ? { owner_id: owner || null } : {}), ...(note.trim() !== (x.note ?? '') ? { note: note.trim() || null } : {}) };
  const dirty = Object.keys(patch).length > 0;
  const [save, saving] = useAction(async () => {
    const view = await api.put<PoolView>(path, patch);
    const now = view.items.find((y) => y.risk.id === x.risk.id);
    refreshAll();
    toast(now && now.current !== x.current ? `저장했습니다. 현재 위험이 ${x.current}점에서 ${now.current}점으로 바뀌었습니다.` : '바꾼 내용을 저장했습니다.');
  });
  const [back, returning] = useAction(async () => { tellChange(await api.put<PoolView>(path, { status: '적용' }), `${josa(`'${x.risk.name}'`, '을', '를')} 다시 적용했습니다`); });
  const [drop] = useAction(async () => {
    if (!(await ask({ title: 'Pool에서 빼시겠습니까?', text: `${josa(`'${x.risk.name}'`, '과', '와')} 여기에 매긴 점수, 담당자, 메모가 사라집니다. 검토한 기록을 남기려면 빼지 말고 제외해 주세요.`, ok: 'Pool에서 빼기', danger: true }))) return;
    const view = await api.del<PoolView>(`/api/pool/${encodeURIComponent(code)}`, { riskIds: [x.risk.id] });
    onClose();
    tellChange(view, `${josa(`'${x.risk.name}'`, '을', '를')} Pool에서 뺐습니다`);
  });
  const close = async () => { if (!dirty || await askDiscard('고친 내용을 버릴까요?', '저장하지 않은 점수나 메모는 사라집니다.')) onClose(); };
  const gap = x.current - x.inherent;
  const alarmed = x.indicators.filter((d) => d.open > 0);
  return (
    <>
      <Dialog side open onClose={() => void close()} busy={saving} title={x.risk.name} sub={<>{v.entity.short_name}의 {PROCESS_SHORT[x.risk.process]} 업무{x.risk.subprocess && `, ${x.risk.subprocess}`}</>}
        foot={v.canEdit ? <div className="pl-foot">
          <ToFix n={long ? 1 : 0} />
          {off ? <Btn busy={returning} onClick={() => void back()}>다시 적용하기</Btn> : <Btn onClick={() => setOut(true)}>제외하기</Btn>}
          <Menu label="더 보기" align="left" items={[{ label: 'Pool에서 빼기', sub: '잘못 담았을 때 기록까지 지웁니다', icon: 'trash', danger: true, run: () => void drop() }]} />
          <Btn kind="primary" busy={saving} disabled={!dirty} onClick={() => { if (long) toFirstError(); else void save(); }}>바꾼 내용 저장</Btn>
        </div> : undefined}>
        {off && <Notice action={undefined}><strong>이 회사에서는 보지 않기로 한 리스크입니다.</strong><br />{x.note}</Notice>}
        <div className="pl-now">
          <p><span className="pl-big">{x.current}점</span><LevelTag value={x.level} /><span className="muted">{off || !gap ? `고유위험 ${x.inherent}점 그대로입니다.` : `고유위험 ${x.inherent}점에서 ${Math.abs(gap)}점 ${gap > 0 ? '올랐습니다' : '내렸습니다'}.`}</span></p>
          <p>{x.current_reason}</p>
          {v.scoring && <Fold title="현재 위험을 매기는 방법"><p className="muted small">{v.scoring}</p></Fold>}
        </div>
        <Part title={x.indicators.length ? `이어진 지표 ${int(x.indicators.length)}개의 지금 상태` : '이어진 지표'}>
          {x.indicators.length ? <ul className="pl-inds">{x.indicators.map((d) => (
            <li key={d.id}>
              {running(x, d) ? <LevelTag value={d.level} /> : <Stopped i={d} />}
              <span><a href={signalHref(d.id, d.kind)}>{d.name}</a>
                <small>{!d.enabled ? '이 회사에서 꺼져 있습니다.' : !d.ready ? '필요한 자료가 아직 없습니다.' : !running(x, d) ? '이 회사의 운영을 시작하면 점검합니다.' : d.kind === 'AI' ? 'AI가 평소와 다른 거래를 찾습니다.' : d.value == null ? '아직 점검한 값이 없습니다.' : `최근 값 ${kriText(d, d.value)}`}</small></span>
              {d.open > 0 && <span className="pl-toalert">{d.worst && <Sev value={d.worst} />}<a href={href('alerts', { status: 'open', entity: code, indicator: d.id })}>알림 {int(d.open)}건 보기</a></span>}
            </li>
          ))}{alarmed.length > 1 && <li className="pl-all"><a href={href('alerts', { status: 'open', entity: code, indicator: alarmed.map((d) => d.id).join(',') })}>이 리스크의 알림 {int(alarmed.reduce((n, d) => n + d.open, 0))}건을 한꺼번에 보기</a></li>}</ul> : <p className="muted">지표가 없어 담당자가 직접 평가해야 합니다. 아래 점수를 상황에 맞게 고쳐 주세요.</p>}
        </Part>
        {v.canEdit ? (
          <Part title="이 회사에 맞게 고치기" className="pl-edit">
            <div className="pl-pair"><ScorePick kind="likelihood" value={l} onPick={setL} /><ScorePick kind="impact" value={i} onPick={setI} /></div>
            {l * i !== x.inherent && <p className="row small"><span className="muted">고유위험이 {x.inherent}점에서 바뀝니다.</span><ScoreTag score={l * i} /></p>}
            <Field label="담당자" hint="새 알림을 이 사람에게 맡깁니다."><Select value={owner} onPick={setOwner} options={[{ value: '', label: '담당자 없음' }, ...v.owners.map((o) => ({ value: o.id, label: o.name })), ...(x.owner_id && !v.owners.some((o) => o.id === x.owner_id) ? [{ value: x.owner_id, label: `${x.owner_name ?? '예전 담당자'}(이 회사를 맡지 않음)` }] : [])]} /></Field>
            <Field label={off ? '제외한 까닭' : '메모'} optional={!off} error={long}><Area rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={off ? undefined : '점수를 고친 까닭이나 확인할 점을 남겨 주세요'} /></Field>
          </Part>
        ) : <Kv items={[{ label: '발생가능성과 영향', value: `${x.likelihood}점과 ${x.impact}점` }, { label: '담당자', value: x.owner_name ?? '없음' }, ...(x.note && !off ? [{ label: '메모', value: x.note }] : [])]} />}
        <Part title="무슨 리스크인가요"><p>{x.risk.statement}</p></Part>
        <Part title="통제"><Controls list={x.risk.controls} /></Part>
        <Fold title="원인, 영향, 관련 법규"><div className="stack"><Part title="원인"><Lines list={x.risk.causes} /></Part><Part title="영향"><Lines list={x.risk.impacts} /></Part><Part title="관련 법규"><Lines list={x.risk.regulations} none="적어 둔 법규가 없습니다." /></Part></div></Fold>
        <p className="hint">{x.added_at ? `${dateKo(x.added_at, session.today)}에 담았습니다.` : ''} {x.reason ? `담은 까닭: ${x.reason}.` : ''} {x.risk.custom && <Tag tone="blue">직접 만든 리스크</Tag>}</p>
      </Dialog>
      {out && <OutDialog name={x.risk.name} who={v.entity.short_name} onClose={() => setOut(false)} run={async (why) => { const view = await api.put<PoolView>(path, { status: '제외', note: why }); setOut(false); onClose(); tellChange(view, `${josa(`'${x.risk.name}'`, '을', '를')} 제외했습니다`); }} />}
    </>
  );
}

function OutDialog({ name, who, onClose, run }: { name: string; who: string; onClose: () => void; run: (why: string) => Promise<void> }) {
  const [why, setWhy] = useState('');
  const [tried, setTried] = useState(false);
  const [go, busy] = useAction(run);
  const leave = useLeave(why, onClose);
  const n = why.trim().length;
  const error = n > NOTE_MAX ? `${NOTE_MAX}자까지 적을 수 있습니다. ${n - NOTE_MAX}자를 줄여 주세요.` : tried && !n ? '제외하는 까닭을 적어 주세요.' : null;
  return (
    <Dialog open size="sm" busy={busy} onClose={leave} title={`${who}에서 이 리스크를 제외합니다`} sub={name} foot={<><Btn disabled={busy} onClick={leave}>그만두기</Btn><Btn kind="primary" busy={busy} onClick={() => { setTried(true); if (n && n <= NOTE_MAX) void go(why.trim()); else toFirstError(); }}>제외하기</Btn></>}>
      <Field label="제외하는 까닭" hint="감사 때 근거가 됩니다. 언제든 다시 적용할 수 있습니다." error={error}><Area autoFocus rows={4} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="예: 이 회사는 정부 과제를 수행하지 않습니다" /></Field>
    </Dialog>
  );
}

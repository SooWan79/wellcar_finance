// 리스크 하나를 옆 창에서 본다. 여기서 회사 Pool에 담고, 직접 만든 것은 고치거나 지운다.
import { useState } from 'react';
import type { DetectorCard, IndicatorCard } from '../../../core/api/contract.ts';
import { int, josa } from '../../../core/format.ts';
import type { LibraryRisk } from '../../../core/types.ts';
import { api } from '../../lib/api.ts';
import { href } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, toast, useAction, useApi } from '../../lib/store.ts';
import { Btn, Dialog, Empty, Menu, Select, Tag, ask } from '../../ui/index.ts';
import { Controls, Lines, Part, ScoreTag, chainName, industryName, processName, signalHref } from '../pool/shared.tsx';
import { inherent, linkCount } from './filter.ts';
import type { Places } from './places.ts';
import { useAdd, useTargets } from './add.ts';

/** 지표와 탐지기 번호를 이름으로. 이름을 아직 모르면 번호를 보인다 */
export function useSignalNames(): (id: string) => string {
  const a = useApi<IndicatorCard[]>('/api/indicators').data;
  const b = useApi<DetectorCard[]>('/api/detectors').data;
  return (id) => a?.find((x) => x.id === id)?.name ?? b?.find((x) => x.meta.id === id)?.meta.name ?? id;
}

export function Detail({ risk, open, missing, places, to, onClose, onEdit }: { risk: LibraryRisk | undefined; open: boolean; /** 주소의 번호가 라이브러리에 없다 */ missing: boolean; places: Places | undefined; to: string; onClose: () => void; onEdit: (r: LibraryRisk, copy: boolean) => void }) {
  const { can } = useSession();
  if (missing) return <Dialog side open={open} onClose={onClose} title="찾는 리스크가 없습니다"><Empty title="라이브러리에서 지워졌거나 주소가 잘못됐습니다" action={<Btn onClick={onClose}>라이브러리 보기</Btn>} /></Dialog>;
  return (
    <Dialog side open={open && !!risk} onClose={onClose} title={risk?.name ?? ''} sub={risk && <>{processName(risk.process)}{risk.subprocess && `, ${risk.subprocess}`}</>} foot={risk && can('pool.edit') ? <AddOne key={risk.id} risk={risk} places={places} to={to} /> : undefined}>
      {risk && <Body risk={risk} places={places} onClose={onClose} onEdit={onEdit} />}
    </Dialog>
  );
}

function Body({ risk: r, places, onClose, onEdit }: { risk: LibraryRisk; places: Places | undefined; onClose: () => void; onEdit: (r: LibraryRisk, copy: boolean) => void }) {
  const { can, nameOf } = useSession();
  const nameFor = useSignalNames();
  const at = places?.get(r.id);
  const [remove] = useAction(async () => {
    if (!(await ask({ title: `${josa(`'${r.name}'`, '을', '를')} 지울까요?`, text: '라이브러리에서 사라지며 되돌릴 수 없습니다. 어느 회사 Pool에든 들어 있으면 지워지지 않습니다.', ok: '지우기', danger: true }))) return;
    await api.del(`/api/library/${encodeURIComponent(r.id)}`);
    onClose();
    refreshAll();
    toast('리스크를 라이브러리에서 지웠습니다.');
  });
  return (
    <>
      <p className="lb-say">{r.statement}</p>
      <div className="row"><ScoreTag score={inherent(r)} /><span className="muted small">발생가능성 {r.likelihood}점과 영향 {r.impact}점을 곱한 고유위험입니다.</span></div>
      <div className="row lb-tags"><Tag>{r.type}</Tag>{r.industries.map((x) => <Tag key={x}>{industryName(x)}</Tag>)}{r.chains.map((x) => <Tag key={x}>{chainName(x)}</Tag>)}{r.overseas && <Tag tone="blue">해외법인에 중요</Tag>}{r.domestic && <Tag>국내 법인만</Tag>}{r.custom && <Tag tone="blue">직접 만든 것</Tag>}</div>
      <Part title={linkCount(r) ? `날마다 점검하는 지표 ${int(linkCount(r))}개` : '날마다 점검하는 지표'}>
        {linkCount(r) ? <ul className="pl-links">{[...r.indicators.map((id) => ({ id, kind: 'RULE' as const })), ...r.detectors.map((id) => ({ id, kind: 'AI' as const }))].map((x) => <li key={x.id}><a href={signalHref(x.id, x.kind)}>{nameFor(x.id)}</a>{x.kind === 'AI' && <Tag tone="blue">AI 탐지</Tag>}</li>)}</ul>
          : <p className="muted">이어진 지표가 없어 담당자가 직접 평가해야 하는 리스크입니다.</p>}
      </Part>
      <Part title="통제"><Controls list={r.controls} /></Part>
      <div className="pl-pair"><Part title="원인"><Lines list={r.causes} /></Part><Part title="영향"><Lines list={r.impacts} /></Part></div>
      {r.regulations.length > 0 && <Part title="관련 법규"><Lines list={r.regulations} /></Part>}
      <Part title={at?.on.length ? `${int(at.on.length)}개 회사가 Pool에 담았습니다` : '담은 회사'}>
        {!places ? <p className="muted">회사별 Pool을 읽고 있습니다.</p> : at?.on.length || at?.off.length
          ? <div className="lb-where">{at.on.map((c) => <a key={c} href={href('pool', { risk: r.id }, c)}>{nameOf(c)}</a>)}{at.off.map((c) => <a key={c} className="off" href={href('pool', { risk: r.id, state: 'off' }, c)}>{nameOf(c)}(제외함)</a>)}</div>
          : <p className="muted">아직 담은 회사가 없습니다.</p>}
      </Part>
      {can('library.edit') && (
        <div className="row lb-own">
          {r.custom ? <Btn size="sm" icon="edit" onClick={() => onEdit(r, false)}>고치기</Btn> : <Btn size="sm" icon="copy" onClick={() => onEdit(r, true)}>내용을 바꿔 새로 만들기</Btn>}
          {r.custom && <Menu size="sm" items={[{ label: '내용을 바꿔 새로 만들기', icon: 'copy', run: () => onEdit(r, true) }, { label: '라이브러리에서 지우기', icon: 'trash', danger: true, run: () => void remove() }]} />}
        </div>
      )}
    </>
  );
}

function AddOne({ risk, places, to }: { risk: LibraryRisk; places: Places | undefined; to: string }) {
  const targets = useTargets();
  const at = places?.get(risk.id);
  const has = (c: string) => !!at?.on.includes(c);
  const [pick, setPick] = useState(to);
  const [add, busy] = useAdd();
  const code = pick || (targets.length === 1 ? targets[0].value : '');
  return (
    <div className="lb-addone">
      {targets.length > 1 && <Select aria-label="담을 회사" value={code} onPick={setPick} options={[{ value: '', label: '담을 회사 고르기' }, ...targets.map((t) => (has(t.value) ? { ...t, label: `${t.label} (담겨 있음)`, disabled: true } : t))]} />}
      <Btn kind="primary" busy={busy} disabled={!code || has(code)} onClick={() => void add(code, [risk.id])}>{code && has(code) ? '이미 담겨 있습니다' : 'Pool에 담기'}</Btn>
    </div>
  );
}

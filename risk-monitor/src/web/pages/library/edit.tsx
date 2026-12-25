// 라이브러리에 없는 리스크를 직접 만들거나 고친다
import { useMemo, useState } from 'react';
import type { DetectorCard, IndicatorCard } from '../../../core/api/contract.ts';
import { CHAINS, INDUSTRIES, LIB_PROCESSES } from '../../../core/library/axes.ts';
import type { LibraryRisk } from '../../../core/types.ts';
import { josa } from '../../../core/format.ts';
import { ApiFail, api } from '../../lib/api.ts';
import { refreshAll, toast, useAction, useApi } from '../../lib/store.ts';
import { Area, Btn, Chips, Dialog, Field, Icon, Input, Notice, Select, ToFix, askDiscard, toFirstError } from '../../ui/index.ts';
import { COUNTRIES } from '../entities/data.ts';
import { Part, ScorePick, ScoreTag, chainName, processName } from '../pool/shared.tsx';
import { check, toBody, toForm } from './draft.ts';
import type { Errors, Form } from './draft.ts';

export type Draft = { mode: 'new' } | { mode: 'edit' | 'copy'; base: LibraryRisk };
const TYPES = ['부정', '재무보고', '운영', '준법', '전략'].map((v) => ({ value: v, label: v }));

export function Editor({ draft, onClose, onSaved }: { draft: Draft; onClose: () => void; onSaved: (r: LibraryRisk) => void }) {
  const base = draft.mode === 'new' ? undefined : draft.base;
  const first = useMemo(() => toForm(base, draft.mode === 'copy'), [base, draft.mode]);
  const [f, setF] = useState<Form>(first);
  const [tried, setTried] = useState(false);
  const [twin, setTwin] = useState<{ name: string; message: string } | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const indicators = useApi<IndicatorCard[]>('/api/indicators').data ?? [];
  const detectors = useApi<DetectorCard[]>('/api/detectors').data ?? [];
  const isAi = (id: string) => detectors.some((d) => d.meta.id === id) || (!indicators.some((i) => i.id === id) && !!base?.detectors.includes(id));
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const found = check(f);
  const errors: Errors = tried ? found : {};
  const nameError = errors.name ?? (twin && twin.name === f.name ? twin.message : null);
  const [save, busy] = useAction(async () => {
    setTried(true);
    setFail(null);
    if (Object.keys(found).length) { toFirstError(); return; }
    try {
      const body = toBody(f, isAi);
      const r = draft.mode === 'edit' ? await api.put<LibraryRisk>(`/api/library/${encodeURIComponent(draft.base.id)}`, body) : await api.post<LibraryRisk>('/api/library', body);
      refreshAll();
      toast(draft.mode === 'edit' ? '고친 내용을 저장했습니다.' : `${josa(`'${r.name}'`, '을', '를')} 라이브러리에 더했습니다.`);
      onSaved(r);
    } catch (e) {
      // 이름이 겹치면 이름 칸에, 나머지는 창 위에 보인다
      if (e instanceof ApiFail && e.status === 409 && e.message.includes('같은 이름')) setTwin({ name: f.name, message: e.message }); else setFail(e instanceof Error ? e.message : String(e));
      toFirstError();
    }
  });
  const close = async () => { if (JSON.stringify(f) === JSON.stringify(first) || await askDiscard('적은 내용을 버릴까요?')) onClose(); };
  const signals = [...indicators.map((i) => ({ value: i.id, label: i.name, group: `${processName(i.process)} 지표` })), ...detectors.map((d) => ({ value: d.meta.id, label: d.meta.name, group: 'AI 탐지기' }))];
  const wrong = new Set([...Object.keys(errors), ...(nameError ? ['name'] : [])]).size;
  return (
    <Dialog open size="lg" busy={busy} onClose={() => void close()} title={draft.mode === 'edit' ? '리스크 고치기' : '리스크 직접 만들기'} sub={draft.mode === 'copy' ? `'${draft.base.name}'의 내용을 옮겨 왔습니다. 새 이름을 붙여 주세요.` : draft.mode === 'edit' ? '이 리스크를 담은 모든 회사에 바뀐 내용이 보입니다.' : '만든 리스크는 라이브러리에 더해져 모든 회사가 골라 담을 수 있습니다.'}
      foot={<><ToFix n={wrong} /><Btn disabled={busy} onClick={() => void close()}>그만두기</Btn><Btn kind="primary" icon="save" busy={busy} onClick={() => void save()}>{draft.mode === 'edit' ? '고친 내용 저장' : '라이브러리에 더하기'}</Btn></>}>
      {fail && <Notice tone="bad">{fail}</Notice>}
      <div className="lb-form">
        <Field label="이름" hint="60자까지 적을 수 있습니다." error={nameError}><Input value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="예: 협력사 대리점의 가격 담합" /></Field>
        <Field label="설명" hint={`무엇 때문에 어떤 일이 생기고 어떤 손실로 이어지는지 한 문장으로 적습니다. ${f.statement.trim().length}/300자`} error={errors.statement}><Area rows={3} value={f.statement} onChange={(e) => set('statement', e.target.value)} /></Field>
        <div className="lb-three">
          <Field label="유형"><Select value={f.type} onPick={(v) => set('type', v)} options={TYPES} /></Field>
          <Field label="업무 프로세스" error={errors.process}><Select value={f.process} onPick={(v) => set('process', v)} options={[{ value: '', label: '고르세요' }, ...LIB_PROCESSES.map((p) => ({ value: p.code, label: processName(p.code) }))]} /></Field>
          <Field label="세부 업무" optional error={errors.subprocess}><Input value={f.subprocess} onChange={(e) => set('subprocess', e.target.value)} placeholder="예: 거래처 등록" /></Field>
        </div>
        <Pick label="산업" error={errors.industries}><Chips label="산업" value={f.industries} onChange={(v) => { const all = v.includes('COMMON') && !f.industries.includes('COMMON'); set('industries', all ? ['COMMON'] : v.length > 1 ? v.filter((x) => x !== 'COMMON') : v); }} options={INDUSTRIES.map((i) => ({ value: i.code, label: i.code === 'COMMON' ? '전 산업 공통' : i.short }))} /></Pick>
        <Pick label="밸류체인 단계" error={errors.chains}><Chips label="밸류체인 단계" value={f.chains} onChange={(v) => set('chains', v)} options={CHAINS.map((c) => ({ value: c.code, label: chainName(c.code) }))} /></Pick>
        <Part title="고유위험"><div className="lb-two"><ScorePick kind="likelihood" value={f.likelihood} onPick={(v) => set('likelihood', v)} /><ScorePick kind="impact" value={f.impact} onPick={(v) => set('impact', v)} /></div><p className="row small muted"><ScoreTag score={f.likelihood * f.impact} />두 점수를 곱한 값입니다.</p></Part>
        <div className="lb-two">
          <Field label="원인" hint="한 줄에 하나씩, 10줄까지 적습니다." error={errors.causes}><Area rows={4} value={f.causes} onChange={(e) => set('causes', e.target.value)} /></Field>
          <Field label="영향" hint="한 줄에 하나씩, 10줄까지 적습니다." error={errors.impacts}><Area rows={4} value={f.impacts} onChange={(e) => set('impacts', e.target.value)} /></Field>
        </div>
        <Pick label="통제" error={errors.controls}>
          <ul className="lb-controls">{f.controls.map((c, i) => {
            const put = (p: Partial<typeof c>) => set('controls', f.controls.map((x, k) => (k === i ? { ...x, ...p } : x)));
            return <li key={i}><Input aria-label={`통제 ${i + 1}`} placeholder="예: 견적을 두 곳 이상 받아 비교합니다" value={c.name} onChange={(e) => put({ name: e.target.value })} /><Select aria-label={`통제 ${i + 1} 시점`} value={c.type} onPick={(v) => put({ type: v as typeof c.type })} options={[{ value: '예방', label: '예방' }, { value: '적발', label: '적발' }]} /><Select aria-label={`통제 ${i + 1} 방법`} value={c.method} onPick={(v) => put({ method: v as typeof c.method })} options={[{ value: '자동', label: '자동' }, { value: '수동', label: '수동' }]} /><Btn kind="quiet" icon="trash" aria-label={`통제 ${i + 1} 지우기`} onClick={() => set('controls', f.controls.filter((_, k) => k !== i))} /></li>;
          })}</ul>
          {f.controls.length < 20 && <Btn size="sm" icon="plus" onClick={() => set('controls', [...f.controls, { name: '', type: '예방', method: '수동' }])}>통제 더하기</Btn>}
        </Pick>
        <Pick label="날마다 점검할 지표" hint="지표를 이으면 이 리스크를 담은 회사에서 그 지표가 켜집니다. 잇지 않으면 담당자가 직접 평가합니다." error={errors.links}>
          <Adder label="이을 지표" first="지표나 AI 탐지기를 골라 더하기" value={f.links} onChange={(v) => set('links', v)} options={signals} />
        </Pick>
        <div className="lb-two">
          <Field label="관련 법규" optional hint="확실한 것만 한 줄에 하나씩 적습니다." error={errors.regulations}><Area rows={2} value={f.regulations} onChange={(e) => set('regulations', e.target.value)} /></Field>
          <Field label="어느 법인에 해당하나요"><Select value={f.where} onPick={(v) => set('where', v as Form['where'])} options={[{ value: 'all', label: '모든 법인' }, { value: 'overseas', label: '해외법인에 특히 중요' }, { value: 'domestic', label: '국내 법인만' }]} /></Field>
        </div>
        {f.where === 'overseas' && (
          <Pick label="해당하는 나라" hint="그 나라의 법이나 제도에서 생기는 리스크이면 나라를 고릅니다. 고르지 않으면 모든 해외법인에 권합니다.">
            <Adder label="더할 나라" first="나라를 골라 더하기" value={f.countries} onChange={(v) => set('countries', v)} options={COUNTRIES.filter((c) => c.code !== 'KR').map((c) => ({ value: c.code, label: c.name }))} />
          </Pick>
        )}
      </div>
    </Dialog>
  );
}
/** 고른 것은 눌러서 빼는 칩으로, 더할 것은 고르는 칸으로 보인다 */
function Adder({ label, first, value, options, onChange }: { label: string; first: string; value: string[]; options: { value: string; label: string; group?: string }[]; onChange: (v: string[]) => void }) {
  return (
    <>
      {value.length > 0 && <div className="chips">{value.map((v) => { const name = options.find((o) => o.value === v)?.label ?? v; return <button key={v} type="button" className="chip" aria-label={`${name} 빼기`} onClick={() => onChange(value.filter((x) => x !== v))}>{name}<Icon name="close" size={13} /></button>; })}</div>}
      <Select aria-label={label} value="" onPick={(v) => { if (v) onChange([...value, v]); }} options={[{ value: '', label: first }, ...options.filter((o) => !value.includes(o.value))]} />
    </>
  );
}
/** 입력칸이 여럿이라 이름표 하나로 묶는 부분 */
function Pick({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return <div className={`field lb-pick${error ? ' field-bad' : ''}`}><span className="lb-label">{label}</span>{children}{(error || hint) && <p className="hint" role={error ? 'alert' : undefined}>{error || hint}</p>}</div>;
}

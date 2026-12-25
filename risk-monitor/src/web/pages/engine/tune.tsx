// AI 탐지기의 민감도와 켜고 끄기(옆 창)
import { useState } from 'react';
import type { DetectorCard, IndicatorSetting } from '../../../core/api/contract.ts';
import type { IndicatorParam } from '../../../core/types.ts';
import { api } from '../../lib/api.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, useAction } from '../../lib/store.ts';
import { Btn, Dialog, Field, Switch, Tag, ToFix, ask, askDiscard, toFirstError } from '../../ui/index.ts';
import { ParamField, Target } from '../kri/fields.tsx';
import type { Draft } from '../kri/fields.tsx';
import { PreviewBox, say, usePreview } from '../kri/preview.tsx';
import { changesOf, paramError, paramText, same } from '../kri/text.ts';

export interface Tuned { entity: string; name: string; where: string; changes: string[]; /** 되돌렸는지 */ back?: boolean }
interface At { enabled: boolean; params: Record<string, number | string[]>; base: Record<string, number | string[]>; own: boolean }

/** 점수 칸은 끌어서 고른다. 숫자의 뜻을 몰라도 어느 쪽이 더 많이 찾는지 보인다 */
function Cut({ p, value, from, origin, onChange }: { p: IndicatorParam; value: number; from: number; origin: string; onChange: (v: number) => void }) {
  return (
    <div className="eg-cut">
      <Field label={p.label} hint={value === from ? undefined : `${origin} 값은 ${paramText(p, from)}입니다.`}><input type="range" min={p.min} max={p.max} step={p.step} value={value} aria-valuetext={paramText(p, value)} onChange={(e) => onChange(Number(e.target.value))} /></Field>
      <output>{paramText(p, value)}</output>
      <div aria-hidden="true"><span>더 많이 찾기</span><span>확실한 것만</span></div>
    </div>
  );
}

export function TunePanel({ d, first, onClose, onSaved }: { d: DetectorCard; first: string; onClose: () => void; onSaved: (t: Tuned) => void }) {
  const { nameOf } = useSession();
  const { meta } = d;
  const rows = d.entities ?? [];
  const first0 = Object.fromEntries(meta.params.map((p) => [p.key, p.default]));
  const at = (code: string): At => {
    if (code === '*') return { enabled: d.common!.enabled, params: d.common!.params, base: first0, own: d.common!.overridden };
    const r = rows.find((x) => x.entity_code === code)!;
    return { enabled: r.enabled, params: r.params, base: r.inherited, own: r.overridden };
  };
  const [entity, setEntity] = useState(first);
  const now = at(entity);
  const [enabled, setEnabled] = useState(now.enabled);
  const [params, setParams] = useState<Record<string, Draft>>({ ...now.params });
  const where = entity === '*' ? '그룹 공통' : nameOf(entity);
  const origin = entity === '*' ? '처음' : '물려받는';
  // 끄면 기준을 적는 칸이 사라진다. 고치던 기준은 두고 끄기만 저장해야 보이지 않는 칸 때문에 막히지 않는다
  const use: Record<string, Draft> = enabled ? params : now.params;
  const changed = Object.fromEntries(meta.params.filter((p) => !same(use[p.key], now.params[p.key])).map((p) => [p.key, use[p.key]]));
  const dirty = enabled !== now.enabled || Object.keys(changed).length > 0;
  const wrong = meta.params.filter((p) => paramError(p, use[p.key])).length;
  const bad = wrong > 0;
  const patch = { ...(enabled !== now.enabled ? { enabled } : {}), ...(Object.keys(changed).length ? { params: changed } : {}) };
  const t = usePreview(`/api/detectors/${meta.id}`, entity, dirty && !bad ? patch : null);
  const leave = async (): Promise<boolean> => !dirty || askDiscard('고친 기준을 버릴까요?');
  const close = async () => { if (await leave()) onClose(); };
  const move = async (code: string) => { if (await leave()) { const n = at(code); setEntity(code); setEnabled(n.enabled); setParams({ ...n.params }); } };
  const none = { thresholds: { warn: 1, alert: 1, critical: 1 }, severity: 2 } as const;
  const diff = (b: { enabled: boolean; params: Record<string, Draft> }): string[] => changesOf(meta, { ...none, enabled: now.enabled, params: now.params }, { ...none, enabled: b.enabled, params: b.params as IndicatorSetting['params'] });
  const put = async (body: object, changes: string[], back?: boolean) => {
    await api.put(`/api/detectors/${meta.id}/config`, { entity_code: entity, ...body });
    refreshAll();
    onSaved({ entity, name: meta.name, where, changes, back });
  };
  const [save, saving] = useAction(() => put(patch, diff({ enabled, params: use })));
  const [reset, resetting] = useAction(async () => {
    if (!await ask({ title: entity === '*' ? '처음 기준으로 되돌릴까요?' : '물려받은 기준으로 되돌릴까요?', text: `${where}에 따로 둔 값을 지웁니다.`, ok: '되돌리기', danger: true })) return;
    await put({ reset: true }, diff({ enabled: now.enabled, params: now.base }), true);
  });
  return (
    <Dialog side size="lg" open busy={saving || resetting} onClose={() => void close()} title="민감도 바꾸기" sub={meta.name}
      foot={<><ToFix n={wrong} />{now.own && <span className="fl-foot"><Btn kind="quiet" busy={resetting} disabled={saving} onClick={() => void reset()}>{entity === '*' ? '처음 기준으로' : '물려받은 값으로'}</Btn></span>}<Btn disabled={saving} onClick={() => void close()}>그만두기</Btn><Btn kind="primary" busy={saving} disabled={!dirty || resetting} onClick={() => { if (bad) toFirstError(); else void save(); }}>민감도 저장</Btn></>}>
      <div className="kr-edit">
      <div className="stack">
      <Target value={entity} onPick={(v) => void move(v)} common={!!d.common?.canEdit} codes={rows.map((r) => r.entity_code)} />
      <div className="fl-switch"><Switch on={enabled} onToggle={setEnabled} label={enabled ? '이 탐지기를 켜 두었습니다' : '이 탐지기를 껐습니다'} />{now.own && <Tag tone="blue">{entity === '*' ? '처음 기준에서 바꿈' : '따로 둔 기준'}</Tag>}</div>
      {enabled && meta.params.map((p) => (p.key === 'cut' ? <Cut key={p.key} p={p} value={Number(params[p.key])} from={Number(now.base[p.key])} origin={origin} onChange={(v) => setParams({ ...params, [p.key]: v })} />
        : <ParamField key={`${entity}${p.key}`} p={p} value={params[p.key]} inherited={now.base[p.key]} origin={origin} onChange={(v) => setParams({ ...params, [p.key]: v })} />))}
      <p className="muted small">탐지기는 자료마다 0점부터 100점까지 점수를 매기고, 기준 점수 이상인 건만 알림으로 만듭니다.</p>
      </div>
      <div className="kr-side-try">{dirty && !bad ? <PreviewBox kind="ai" t={t} /> : <p className="kr-try hint">{bad ? '빨간 글씨로 적은 곳을 고치면 새 기준의 결과를 미리 보입니다.' : '기준을 바꾸면 최근 90일 자료로 다시 찾아 무엇이 달라지는지 여기에 보입니다.'}</p>}</div>
      </div>
      {dirty && !bad && t.data && <p className="only-phone kr-sum">{say('ai', t.data)}</p>}
    </Dialog>
  );
}

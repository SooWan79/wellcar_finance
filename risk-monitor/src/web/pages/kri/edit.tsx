// 기준 바꾸기(옆 창). 바꾸는 동안 새 기준의 결과를 미리 보인다.
import { useState } from 'react';
import type { IndicatorDetail, IndicatorSetting } from '../../../core/api/contract.ts';
import { SEVERITY_LABEL } from '../../../core/types.ts';
import type { Severity, Thresholds } from '../../../core/types.ts';
import { api } from '../../lib/api.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, useAction } from '../../lib/store.ts';
import { Btn, Dialog, Notice, Segment, Switch, Tag, ask } from '../../ui/index.ts';
import { LimitFields, ParamField, Target } from './fields.tsx';
import type { Draft, LimitDraft } from './fields.tsx';
import { PreviewBox, say, usePreview } from './preview.tsx';
import { changesOf, limitError, paramError, same } from './text.ts';

export interface Saved { entity: string; where: string; changes: string[]; /** 되돌렸는지 */ back?: boolean }
interface Form { enabled: boolean; params: Record<string, Draft>; thresholds: LimitDraft; severity: Severity }
const formOf = (s: IndicatorSetting): Form => ({ enabled: s.enabled, params: { ...s.params }, thresholds: { ...s.thresholds }, severity: s.severity });

/** 고르는 곳마다의 지금 값과 물려받는 값 */
function settingAt(d: IndicatorDetail, entity: string): { now: IndicatorSetting; base: IndicatorSetting; own: boolean } {
  const { meta } = d;
  if (entity === '*') return { now: d.common!, base: { enabled: true, params: Object.fromEntries(meta.params.map((p) => [p.key, p.default])), thresholds: meta.thresholds, severity: meta.severity }, own: d.common!.overridden };
  const r = d.entities.find((e) => e.entity_code === entity)!;
  return { now: r, base: r.inherited ?? r, own: r.overridden };
}

export function EditPanel({ d, first, onClose, onSaved }: { d: IndicatorDetail; first: string; onClose: () => void; onSaved: (s: Saved) => void }) {
  const { meta } = d;
  const { nameOf } = useSession();
  const [entity, setEntity] = useState(first);
  const { now, base, own } = settingAt(d, entity);
  const [form, setForm] = useState<Form>(() => formOf(now));
  const set = (p: Partial<Form>) => setForm((f) => ({ ...f, ...p }));
  const origin = entity === '*' ? '처음' : '물려받는';
  const where = entity === '*' ? '그룹 공통' : nameOf(entity);

  const bad = meta.params.some((p) => paramError(p, form.params[p.key])) || !!limitError(meta, form.thresholds)
    || (meta.params.some((p) => p.key === 'night_from') && form.params.night_from === form.params.night_to);
  const next = { ...form, params: form.params as IndicatorSetting['params'], thresholds: form.thresholds as Thresholds };
  const params = Object.fromEntries(meta.params.filter((p) => !same(form.params[p.key], now.params[p.key])).map((p) => [p.key, form.params[p.key]]));
  const patch = {
    ...(form.enabled !== now.enabled ? { enabled: form.enabled } : {}), ...(Object.keys(params).length ? { params } : {}),
    ...(LIMIT_KEYS.some((k) => form.thresholds[k] !== now.thresholds[k]) ? { thresholds: form.thresholds } : {}),
  };
  const severity = form.severity !== now.severity;
  const counts = Object.keys(patch).length > 0;
  const dirty = counts || severity;
  const t = usePreview(`/api/indicators/${meta.id}`, entity, counts && !bad ? patch : null);

  const leave = async (): Promise<boolean> => !dirty || ask({ title: '고친 내용을 버릴까요?', text: '아직 저장하지 않았습니다.', ok: '버리기' });
  const close = async () => { if (await leave()) onClose(); };
  const move = async (code: string) => { if (await leave()) { setEntity(code); setForm(formOf(settingAt(d, code).now)); } };
  const [save, saving] = useAction(async () => {
    await api.put(`/api/indicators/${meta.id}/config`, { entity_code: entity, ...patch, ...(severity ? { severity: form.severity } : {}) });
    refreshAll();
    onSaved({ entity, where, changes: changesOf(meta, now, next) });
  });
  const [reset, resetting] = useAction(async () => {
    const yes = await ask({ title: entity === '*' ? '처음 기준으로 되돌릴까요?' : '물려받은 기준으로 되돌릴까요?', text: entity === '*' ? '그룹 공통으로 바꿔 둔 값을 지우고 이 시스템의 처음 기준을 씁니다.' : `${where}에 따로 둔 값을 지우고 위에서 정한 기준을 따라갑니다.`, ok: '되돌리기' });
    if (!yes) return;
    await api.put(`/api/indicators/${meta.id}/config`, { entity_code: entity, reset: true });
    refreshAll();
    onSaved({ entity, where, changes: changesOf(meta, now, base), back: true });
  });

  return (
    <Dialog side size="lg" open busy={saving || resetting} onClose={() => void close()} title="기준 바꾸기" sub={meta.name}
      foot={<>{own && <span className="fl-foot"><Btn kind="quiet" busy={resetting} disabled={saving} onClick={() => void reset()}>{entity === '*' ? '처음 기준으로' : '물려받은 값으로'}</Btn></span>}<Btn disabled={saving} onClick={() => void close()}>그만두기</Btn><Btn kind="primary" busy={saving} disabled={!dirty || bad || resetting} onClick={() => void save()}>기준 저장</Btn></>}>
      <div className="kr-edit">
      <div className="stack">
      <Target value={entity} onPick={(v) => void move(v)} common={!!d.common?.canEdit} codes={d.entities.map((e) => e.entity_code)} />
      <div className="fl-switch"><Switch on={form.enabled} onToggle={(enabled) => set({ enabled })} label={form.enabled ? '이 지표를 켜 두었습니다' : '이 지표를 껐습니다'} />{own && <Tag tone="blue">{entity === '*' ? '처음 기준에서 바꿈' : '따로 둔 기준'}</Tag>}</div>
      {form.enabled && <>
        {meta.params.filter((p) => p.type !== 'list').length > 0 && <div className="fl-pair">{meta.params.filter((p) => p.type !== 'list').map((p) => <ParamField key={`${entity}${p.key}`} p={p} value={form.params[p.key]} inherited={base.params[p.key]} origin={origin} onChange={(v) => set({ params: { ...form.params, [p.key]: v } })} />)}</div>}
        {meta.params.filter((p) => p.type === 'list').map((p) => <ParamField key={`${entity}${p.key}`} p={p} value={form.params[p.key]} inherited={base.params[p.key]} origin={origin} onChange={(v) => set({ params: { ...form.params, [p.key]: v } })} />)}
        {form.params.night_from !== undefined && form.params.night_from === form.params.night_to && <Notice tone="bad">심야 시작과 끝이 같으면 심야 시간이 없어집니다. 서로 다른 시각을 적어 주세요.</Notice>}
        <LimitFields meta={meta} value={form.thresholds} inherited={base.thresholds} origin={origin} onChange={(thresholds) => set({ thresholds })} />
        {meta.kind === 'exception' && (
          <div className="field"><span className="fl-label">알림의 심각도</span>
            <Segment label="알림의 심각도" value={String(form.severity)} onPick={(v) => set({ severity: Number(v) as Severity })} options={([1, 2, 3, 4] as Severity[]).map((s) => ({ value: String(s), label: SEVERITY_LABEL[s] }))} />
            <p className="hint">금액이 큰 건은 여기서 한 단계 올라갈 수 있습니다.</p>
          </div>
        )}
      </>}
      </div>
      <div className="kr-side-try">{counts && !bad ? <PreviewBox kind={meta.kind} t={t} /> : <p className="kr-try hint">{bad ? '빨간 글씨로 적은 곳을 고치면 새 기준의 결과를 미리 보입니다.' : severity ? '심각도는 새로 만드는 알림에 적용하며, 잡히는 건수는 그대로입니다.' : '값을 바꾸면 최근 거래로 다시 센 결과를 여기에서 미리 보입니다.'}</p>}</div>
      </div>
      {counts && !bad && t.data && <p className="only-phone kr-sum">{say(meta.kind, t.data)}</p>}
    </Dialog>
  );
}
const LIMIT_KEYS = ['warn', 'alert', 'critical'] as const;

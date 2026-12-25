// 읽은 값 고치기. 원본 그림을 보면서 적도록 창을 띄우지 않고 대사표 자리에 연다.
import { useState } from 'react';
import type { DocDetail, DocField } from '../../../core/api/contract.ts';
import { josa } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, toast, useAction } from '../../lib/store.ts';
import { Btn, Field, Input, NumberInput, Select, Sheet, askDiscard, useInline } from '../../ui/index.ts';
import { isUnsure } from './compare.tsx';
import { headline, plainHeadline } from './text.ts';
import { kindOptions } from './upload.tsx';

type Value = string | number | null;
const isMoney = (f: DocField): boolean => f.format === 'krw' || f.format === 'num';
/** 입력 칸이 받는 모양으로. 날짜만 읽은 일시는 날짜 칸으로 연다 */
const typeOf = (f: DocField): string => (f.format === 'date' || (f.format === 'datetime' && String(f.value ?? '').length === 10) ? 'date' : f.format === 'datetime' ? 'datetime-local' : 'text');
const toInput = (f: DocField): Value => (f.value == null ? (isMoney(f) ? null : '') : isMoney(f) ? Number(f.value) : typeOf(f) === 'datetime-local' ? String(f.value).replace(' ', 'T').slice(0, 16) : String(f.value));
const toApi = (f: DocField, v: Value): Value => (v === '' ? null : typeOf(f) === 'datetime-local' ? String(v).replace('T', ' ') : v);

export function Edit({ d, onDone, onClose, onKind, onSaved }: { d: DocDetail; onDone: (d: DocDetail) => void; /** 읽은 값이 없어 꼭 적어야 할 때는 비운다 */ onClose?: () => void; /** 종류를 바꾸면 값을 마저 적도록 열어 둔다 */ onKind: () => void; /** 저장이 끝나면 닫고 결과를 보인다 */ onSaved: () => void }) {
  const { session } = useSession();
  const [form, setForm] = useState<Record<string, Value>>({});
  const [entity, setEntity] = useState(d.entity_code ?? '');
  const path = `/api/docs/${encodeURIComponent(d.id)}/fields`;
  const changed = d.fields.filter((f) => f.key in form && form[f.key] !== toInput(f));
  const moved = !!entity && entity !== d.entity_code;

  const [pickKind, changing] = useAction(async (kind: string) => {
    const next = await api.put<DocDetail>(path, { kind, fields: {} });
    setForm({}); onKind(); onDone(next); refreshAll();
    const n = next.fields.filter((f) => f.value != null && f.key !== 'currency').length;
    toast(n ? `${josa(next.kind_label, '으로', '로')} 바꾸고 항목 ${n}개를 다시 읽었습니다.` : `${josa(next.kind_label, '으로', '로')} 바꿨습니다. 원본을 보고 항목을 적어 주세요.`);
  });
  const [save, saving] = useAction(async () => {
    const next = await api.put<DocDetail>(path, { fields: Object.fromEntries(changed.map((f) => [f.key, toApi(f, form[f.key])])), ...(moved ? { entity_code: entity } : {}) });
    onDone(next); refreshAll();
    toast(`고친 값으로 다시 견줬습니다. ${plainHeadline(headline(next))}.`);
    onSaved();
  });
  const close = async () => { if (!(changed.length || moved) || await askDiscard('고친 내용을 버릴까요?')) onClose?.(); };
  const box = useInline(onClose && (() => { if (!saving) void close(); }), ['[data-edit]']);
  const input = (f: DocField) => {
    const v = f.key in form ? form[f.key] : toInput(f);
    const set = (x: Value) => setForm({ ...form, [f.key]: x });
    return isMoney(f) ? <NumberInput value={v as number | null} onChange={set} unit={f.format === 'krw' ? '원' : undefined} /> : <Input type={typeOf(f)} value={String(v ?? '')} onChange={(e) => set(e.target.value)} />;
  };
  return (
    <Sheet title={onClose ? '읽은 값 고치기' : '항목 직접 적기'} sub={onClose ? '원본과 다른 값만 고쳐 주세요. 저장하면 원장과 다시 견줍니다.' : '원본을 보며 적어 주세요. 저장하면 원장과 견줍니다.'}>
      <form className="dc-edit" ref={box.ref} onKeyDown={box.onKeyDown} onSubmit={(e) => { e.preventDefault(); if (changed.length || moved) void save(); }}>
        <div className="dc-fields">
          <Field label="문서 종류" hint={d.kind === 'unknown' ? '종류를 고르면 그 문서에 맞는 칸이 나옵니다.' : undefined}><Select value={d.kind === 'unknown' ? '' : d.kind} disabled={changing || saving} onPick={(v) => { if (v) void pickKind(v); }} options={[...(d.kind === 'unknown' ? [{ value: '', label: '종류 고르기' }] : []), ...kindOptions]} /></Field>
          {session.entities.length > 1 && <Field label="법인"><Select value={entity} disabled={saving} onPick={setEntity} options={[...(d.entity_code ? [] : [{ value: '', label: '정하지 않음' }]), ...session.entities.map((e) => ({ value: e.entity_code, label: e.entity_name }))]} /></Field>}
          {d.fields.map((f) => <Field key={`${d.kind}${f.key}`} className={isUnsure(f) ? 'dc-unsure' : undefined} label={f.label} hint={isUnsure(f) ? '글자가 흐려 잘못 읽었을 수 있습니다. 원본과 견줘 주세요.' : undefined}>{input(f)}</Field>)}
        </div>
        <div className="dc-foot">{onClose && <Btn onClick={() => void close()} disabled={saving}>그만두기</Btn>}{d.fields.length > 0 && <Btn type="submit" kind="primary" busy={saving} disabled={changing || (!changed.length && !moved)}>저장하고 다시 견주기</Btn>}</div>
      </form>
    </Sheet>
  );
}

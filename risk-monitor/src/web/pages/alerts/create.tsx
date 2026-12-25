// 지표가 찾지 못한 일을 사람이 직접 등록한다. 저장하면 그 알림의 상세로 간다.
import { useEffect, useState } from 'react';
import type { AlertDetail } from '../../../core/api/contract.ts';
import { PROCESSES } from '../../../core/library/axes.ts';
import { SEVERITY_LABEL } from '../../../core/types.ts';
import type { ProcessCode, Severity } from '../../../core/types.ts';
import { won } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { go } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, toast, useAction } from '../../lib/store.ts';
import { Area, Btn, Dialog, Field, Input, NumberInput, Segment, Select, ToFix, toFirstError } from '../../ui/index.ts';
import { processShort } from './text.ts';

interface Form { entity: string; process: ProcessCode | ''; severity: Severity; title: string; summary: string; amount: number | null; party: string }
const HINT: Record<Severity, string> = { 4: '3일 안에 확인합니다.', 3: '7일 안에 확인합니다.', 2: '14일 안에 확인합니다.', 1: '30일 안에 확인합니다.' };

export function Create({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { session, scope } = useSession();
  const empty: Form = { entity: scope === 'ALL' ? '' : scope, process: '', severity: 3, title: '', summary: '', amount: null, party: '' };
  const [f, setF] = useState(empty);
  const [tried, setTried] = useState(false);
  useEffect(() => { if (open) { setF(empty); setTried(false); } }, [open]);
  const put = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  const need = { entity: f.entity ? null : '법인을 골라 주세요.', process: f.process ? null : '업무를 골라 주세요.', title: f.title.trim() ? null : '무슨 일인지 한 줄로 적어 주세요.', summary: f.summary.trim() ? null : '알게 된 내용을 적어 주세요.', amount: f.amount != null && f.amount < 0 ? '금액은 0 이상으로 적어 주세요.' : null };
  const err = (k: keyof typeof need) => (tried ? need[k] : null);
  const wrong = Object.values(need).filter(Boolean).length;
  const [save, busy] = useAction(async () => {
    setTried(true);
    if (wrong) { toFirstError(); return; }
    const d = await api.post<AlertDetail>('/api/alerts', { entity_code: f.entity, process: f.process, severity: f.severity, title: f.title.trim(), summary: f.summary.trim(), amount_krw: f.amount, party: f.party.trim() || null });
    refreshAll();
    toast('알림을 등록했습니다.');
    onClose();
    go('alert', {}, d.alert.alert_id);
  });
  return (
    <Dialog open={open} onClose={onClose} busy={busy} title="알림 직접 등록하기" sub="지표가 찾지 못했지만 살펴볼 일이 있으면 적어 주세요." foot={<><ToFix n={tried ? wrong : 0} to="등록할" /><Btn disabled={busy} onClick={onClose}>그만두기</Btn><Btn kind="primary" busy={busy} onClick={() => void save()}>알림 등록</Btn></>}>
      <div className="cols-2 al-form">
        <Field label="법인" error={err('entity')}><Select value={f.entity} onPick={(v) => put({ entity: v })} options={[{ value: '', label: '법인을 고르세요' }, ...session.entities.map((e) => ({ value: e.entity_code, label: e.short_name }))]} /></Field>
        <Field label="업무" error={err('process')}><Select value={f.process} onPick={(v) => put({ process: v as ProcessCode })} options={[{ value: '', label: '업무를 고르세요' }, ...PROCESSES.map((p) => ({ value: p.code, label: `${processShort(p.code)} (${p.desc})` }))]} /></Field>
      </div>
      <div className="field"><span className="al-label">심각도</span><Segment label="심각도" value={String(f.severity)} onPick={(v) => put({ severity: Number(v) as Severity })} options={([4, 3, 2, 1] as Severity[]).map((s) => ({ value: String(s), label: SEVERITY_LABEL[s] }))} /><p className="hint">{HINT[f.severity]}</p></div>
      <Field label="제목" error={err('title')}><Input value={f.title} maxLength={200} placeholder="예: 폐기한 원재료가 창고에 그대로 있음" onChange={(e) => put({ title: e.target.value })} /></Field>
      <Field label="내용" error={err('summary')} hint="언제, 어디서, 무엇을 보았는지 적어 주세요."><Area rows={4} value={f.summary} maxLength={2000} onChange={(e) => put({ summary: e.target.value })} /></Field>
      <div className="cols-2 al-form">
        <Field label="관련 금액" optional error={err('amount')} hint={f.amount ? won(f.amount) : undefined}><NumberInput value={f.amount} onChange={(v) => put({ amount: v })} unit="원" /></Field>
        <Field label="상대" optional><Input value={f.party} maxLength={200} placeholder="거래처나 직원 이름" onChange={(e) => put({ party: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}

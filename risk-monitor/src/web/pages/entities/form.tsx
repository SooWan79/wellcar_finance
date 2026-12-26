// 법인 추가와 고치기. 국내인지 해외인지는 나라에서 정해지므로 따로 묻지 않는다.
import { useState } from 'react';
import type { EntityRow, UserRow } from '../../../core/api/contract.ts';
import { holidaysTo } from '../../../core/calendar/holidays.ts';
import { INDUSTRIES } from '../../../core/library/axes.ts';
import { won } from '../../../core/format.ts';
import type { Entity } from '../../../core/types.ts';
import { api } from '../../lib/api.ts';
import { useSession } from '../../lib/session.tsx';
import { messageOf, refreshAll, toast, useApi } from '../../lib/store.ts';
import { entityOptions } from '../../shell/scope.tsx';
import { Btn, Dialog, Field, Input, Notice, NumberInput, Select, ToFix, toFirstError, useLeave } from '../../ui/index.ts';
import { COUNTRIES, holidayText, moved, movedText } from './data.ts';

type Draft = Omit<Entity, 'ownership_pct' | 'approval_limit_krw' | 'materiality_krw'> & { ownership_pct: number | null; approval_limit_krw: number | null; materiality_krw: number | null };
const EMPTY: Draft = { entity_code: '', entity_name: '', short_name: '', entity_type: 'DOMESTIC', parent_code: null, country: 'KR', country_name: '대한민국', currency: 'KRW', industry: 'MFG', erp_system: '', ownership_pct: 100, timezone: 'Asia/Seoul', approval_limit_krw: 50_000_000, materiality_krw: 100_000_000, status: '준비' };
const KEYS = Object.keys(EMPTY) as (keyof Draft)[];

export function EntityForm({ open, e, tree, parent, onClose, onSaved }: { open: boolean; e?: EntityRow; tree: EntityRow[]; parent?: string | null; onClose: () => void; onSaved: (r: EntityRow) => void }) {
  const { can } = useSession();
  const root = e ? e.parent_code === null : tree.length === 0;
  const [d, setD] = useState<Draft>(() => (e ? Object.fromEntries(KEYS.map((k) => [k, e[k]])) as unknown as Draft : { ...EMPTY, entity_type: root ? 'HQ' : 'DOMESTIC', parent_code: root ? null : tree.find((x) => x.entity_code === parent)?.entity_code ?? tree[0].entity_code }));
  const [tried, setTried] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const leave = useLeave(d, onClose);
  const set = (patch: Partial<Draft>) => { setFail(null); setD((x) => ({ ...x, ...patch })); };
  const users = useApi<UserRow[]>(e && !root && can('user.manage') ? '/api/users' : null);

  const missing = (v: unknown, text: string): string | null => (tried && (v == null || v === '') ? text : null);
  const codeBad = !e && (d.entity_code ? (/^[A-Z0-9]{2,10}$/.test(d.entity_code) ? null : '영문 대문자와 숫자 2자에서 10자로 적어 주세요.') : missing(d.entity_code, '법인 코드를 적어 주세요.'));
  const wrong = [d.entity_name.trim(), /^[A-Z0-9]{2,10}$/.test(d.entity_code), d.ownership_pct != null, d.approval_limit_krw, d.materiality_krw].filter((ok) => !ok).length;
  const country = COUNTRIES.find((c) => c.code === d.country);
  const zones = [...new Set([...(country?.zones ?? []), d.timezone])];
  const pickCountry = (code: string) => {
    const c = COUNTRIES.find((x) => x.code === code)!;
    set({ country: code, country_name: c.name, currency: c.currency, timezone: c.zones[0], entity_type: root ? 'HQ' : code === 'KR' ? 'DOMESTIC' : 'OVERSEAS' });
  };
  const parents = tree.filter((x) => !e || !x.path.includes(e.entity_code));
  const newParent = e && !root && d.parent_code !== e.parent_code ? d.parent_code : null;
  const who = newParent && users.data ? moved(users.data, tree, e!.entity_code, newParent) : null;

  const save = async () => {
    setTried(true);
    if (busy) return;
    if (wrong) { toFirstError(); return; }
    setBusy(true);
    try {
      const body = { ...d, entity_name: d.entity_name.trim(), short_name: d.short_name.trim() || d.entity_name.trim(), erp_system: d.erp_system?.trim() || null };
      const r = e ? await api.put<EntityRow>(`/api/entities/${e.entity_code}`, body) : await api.post<EntityRow>('/api/entities', body);
      toast(r.access ? `저장했습니다. ${movedText(r.access.gained.map((u) => u.name), r.access.lost.map((u) => u.name), true)}` : e ? '법인 정보를 저장했습니다.' : '새 법인을 등록했습니다. 남은 순서를 마치고 운영을 시작하면 점검합니다.');
      refreshAll();
      onSaved(r);
    } catch (x) { setFail(messageOf(x)); toFirstError(); } finally { setBusy(false); }
  };

  return (
    <Dialog side open={open} onClose={leave} busy={busy} title={e ? `${e.short_name} 정보 고치기` : root ? '최상위 회사 등록' : '법인 추가'} sub={e ? undefined : '등록한 뒤 리스크를 담고 자료를 연결하고 운영을 시작하면 점검합니다.'}
      foot={<><ToFix n={tried ? wrong : 0} /><Btn onClick={leave} disabled={busy}>그만두기</Btn><Btn kind="primary" busy={busy} onClick={() => void save()}>{e ? '저장' : '법인 등록'}</Btn></>}>
      <form className="en-form" onSubmit={(x) => { x.preventDefault(); void save(); }}>
        <Field label="법인 이름" className="en-full" error={missing(d.entity_name.trim(), '법인 이름을 적어 주세요.')}><Input value={d.entity_name} maxLength={60} onChange={(x) => set({ entity_name: x.target.value })} /></Field>
        <Field label="짧은 이름" optional hint="좁은 칸에 보입니다."><Input value={d.short_name} maxLength={60} placeholder={d.entity_name} onChange={(x) => set({ short_name: x.target.value })} /></Field>
        <Field label="법인 코드" hint={e ? '자료가 이 코드로 이어져 있어 바꿀 수 없습니다.' : '예: VN15. 등록한 뒤에는 바꿀 수 없습니다.'} error={codeBad || null}><Input value={d.entity_code} disabled={!!e} maxLength={10} onChange={(x) => set({ entity_code: x.target.value.toUpperCase().trim() })} /></Field>
        {!root && <Field label="상위 법인" className="en-full"><Select value={d.parent_code ?? ''} onPick={(v) => set({ parent_code: v })} options={entityOptions(parents)} /></Field>}
        {newParent && <div className="en-full"><Notice tone={who?.lost.length ? 'warn' : 'info'}>{who ? movedText(who.gained, who.lost, false) : '상위 법인을 옮기면 볼 수 있는 사람이 달라질 수 있습니다. 저장하면 누가 달라졌는지 알려 드립니다.'}</Notice></div>}
        <Field label="나라" hint={holidayText(country?.name ?? d.country_name, d.country, e?.country === d.country ? e.holiday_year : holidaysTo(d.country))}><Select value={d.country} onPick={pickCountry} options={[...(country ? [] : [{ value: d.country, label: d.country_name }]), ...COUNTRIES.map((c) => ({ value: c.code, label: c.name }))]} /></Field>
        <Field label="업종" hint="리스크 추천에 씁니다."><Select value={d.industry} onPick={(v) => set({ industry: v as Entity['industry'] })} options={INDUSTRIES.map((i) => ({ value: i.code, label: i.short }))} /></Field>
        <Field label="통화"><Input value={d.currency} maxLength={3} onChange={(x) => set({ currency: x.target.value.toUpperCase().trim() })} /></Field>
        <Field label="시간대">{zones.length > 1 ? <Select value={d.timezone} onPick={(v) => set({ timezone: v })} options={zones.map((z) => ({ value: z, label: z }))} /> : <Input value={d.timezone} onChange={(x) => set({ timezone: x.target.value })} />}</Field>
        <Field label="전결 한도" hint={d.approval_limit_krw ? `${won(d.approval_limit_krw)}. 이 금액 바로 아래로 나눈 발주를 찾습니다.` : undefined} error={missing(d.approval_limit_krw || null, '금액을 적어 주세요.')}><NumberInput value={d.approval_limit_krw} unit="원" onChange={(v) => set({ approval_limit_krw: v })} /></Field>
        <Field label="중요성 금액" hint={d.materiality_krw ? `${won(d.materiality_krw)} 이상이면 심각도를 한 단계 올립니다.` : undefined} error={missing(d.materiality_krw || null, '금액을 적어 주세요.')}><NumberInput value={d.materiality_krw} unit="원" onChange={(v) => set({ materiality_krw: v })} /></Field>
        <Field label="지분율" error={missing(d.ownership_pct, '지분율을 적어 주세요.')}><NumberInput value={d.ownership_pct} unit="%" onChange={(v) => set({ ownership_pct: v })} /></Field>
        <Field label="ERP 이름" optional><Input value={d.erp_system ?? ''} maxLength={60} onChange={(x) => set({ erp_system: x.target.value })} /></Field>
        {e && <Field label="상태" className="en-full" hint={{ 운영: '날마다 자료를 점검합니다.', 준비: '운영으로 바꾸기 전까지 점검하지 않습니다.', 중단: '날마다 하는 점검에서 빠집니다. 자료와 알림은 그대로 남습니다.' }[d.status]}><Select value={d.status} onPick={(v) => set({ status: v as Entity['status'] })} options={['운영', '준비', '중단'].map((s) => ({ value: s, label: s }))} /></Field>}
        {fail && <div className="en-full"><Notice tone="bad">{fail}</Notice></div>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

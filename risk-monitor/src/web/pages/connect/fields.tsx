// 접속 정보 입력과 접속 시험. 새 연결과 설정 고치기가 함께 쓴다.
import { useState } from 'react';
import type { ConnectorKindMeta } from '../../../core/api/contract.ts';
import type { ConnectorConfig } from '../../../core/connect/types.ts';
import { dec, josa } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { messageOf } from '../../lib/store.ts';
import { Area, Field, Fold, Input, Notice, Segment, Select } from '../../ui/index.ts';
import { emptyTest } from './data.ts';

export interface ConnDraft { config: ConnectorConfig; secret: string }
type F = ConnectorKindMeta['fields'][number];
export const firstDraft = (k: ConnectorKindMeta): ConnDraft => ({ config: Object.fromEntries(k.fields.filter((f) => f.type !== 'password' && f.default != null).map((f) => [f.key, f.default])), secret: '' });

/** 고른 인증 방법과 쪽 나눔에 필요한 칸만 보인다 */
function needed(f: F, c: ConnectorConfig): boolean {
  const auth = c.auth as string | undefined;
  if (auth !== undefined && f.key === 'user') return auth === '아이디와 비밀번호';
  if (auth !== undefined && f.key === 'secret') return auth !== '없음';
  if (f.key === 'header') return auth === '헤더 열쇠';
  if (f.key === 'pageParam') return c.paging === '쪽 번호';
  if (f.key === 'nextPath') return c.paging === '다음 주소';
  return true;
}
const MORE = ['schema', 'tls', 'ca', 'company', 'rows', 'paging', 'pageParam', 'nextPath'];
export const missingOf = (k: ConnectorKindMeta, d: ConnDraft): string[] => k.fields.filter((f) => f.required && needed(f, d.config) && (d.config[f.key] == null || String(d.config[f.key]).trim() === '')).map((f) => f.key);

export function ConnFields({ kind, d, onChange, tried, hasSecret }: { kind: ConnectorKindMeta; d: ConnDraft; onChange: (d: ConnDraft) => void; tried: boolean; hasSecret?: boolean }) {
  const missing = tried ? missingOf(kind, d) : [];
  const set = (key: string, v: string | number | undefined) => onChange({ ...d, config: { ...d.config, [key]: v } });
  const one = (f: F) => {
    const v = d.config[f.key];
    const error = missing.includes(f.key) ? `${josa(f.label, '을', '를')} 적어 주세요.` : null;
    const wide = f.type === 'textarea' || f.key === 'url' || f.key === 'company';
    if (f.type === 'password') return <Field key={f.key} label={f.label} optional={hasSecret} hint={hasSecret ? '비워 두면 저장된 비밀번호를 그대로 씁니다.' : '암호화해서 저장하고 다시 보여 주지 않습니다.'}><Input type="password" autoComplete="new-password" value={d.secret} onChange={(e) => onChange({ ...d, secret: e.target.value })} /></Field>;
    return (
      <Field key={f.key} label={f.label} hint={f.help} error={error} optional={!f.required && f.type !== 'select'} className={wide ? 'cn-full' : undefined}>
        {f.type === 'select' ? <Select aria-label={f.label} value={String(v ?? f.default ?? '')} onPick={(x) => set(f.key, x)} options={(f.options ?? []).map((o) => ({ value: o, label: o }))} />
          : f.type === 'number' ? <Input aria-label={f.label} inputMode="numeric" value={v == null ? '' : String(v)} onChange={(e) => set(f.key, e.target.value.replace(/\D/g, ''))} />
          : f.type === 'textarea' ? <Area rows={f.key === 'ca' ? 4 : 3} placeholder={f.placeholder} value={String(v ?? '')} onChange={(e) => set(f.key, e.target.value)} />
          : <Input placeholder={f.placeholder} value={String(v ?? '')} onChange={(e) => set(f.key, e.target.value)} />}
      </Field>
    );
  };
  const list = kind.fields.filter((f) => needed(f, d.config));
  const [main, more] = [list.filter((f) => !MORE.includes(f.key)), list.filter((f) => MORE.includes(f.key))];
  if (!list.length) return null;
  return (
    <>
      {main.length > 0 && <div className="cn-form">{main.map(one)}</div>}
      {more.length > 0 && (main.length ? <Fold title={`필요할 때만 적는 것: ${more.map((f) => f.label).join(', ')}`} open={more.some((f) => { const v = d.config[f.key]; return v != null && v !== '' && v !== f.default; })}><div className="cn-form">{more.map(one)}</div></Fold> : <div className="cn-form">{more.map(one)}</div>)}
    </>
  );
}

// ───────────── 수집 예약 ─────────────
export function ScheduleField({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const kind = !value ? 'none' : value === '매시간' ? 'hour' : 'day';
  const time = kind === 'day' ? value!.slice(-5) : '05:00';
  return (
    <div className="field">
      <label>자료를 받는 때</label>
      <div className="row">
        <Segment label="자료를 받는 때" value={kind} onPick={(k) => onChange(k === 'none' ? null : k === 'hour' ? '매시간' : `매일 ${time}`)} options={[{ value: 'day', label: '매일' }, { value: 'hour', label: '매시간' }, { value: 'none', label: '직접만' }]} />
        {kind === 'day' && <Input type="time" className="cn-time" aria-label="받는 시각" value={time} onChange={(e) => { if (e.target.value) onChange(`매일 ${e.target.value}`); }} />}
      </div>
      <p className="hint">{kind === 'day' ? '한국 시각입니다. 사람들이 ERP를 덜 쓰는 새벽을 권합니다.' : kind === 'hour' ? '매시간 정각에 받습니다.' : '화면에서 수집을 누를 때만 받습니다.'}</p>
    </div>
  );
}

// ───────────── 접속 시험 ─────────────
export interface TestState { ok: boolean; version?: string; message: string; ms: number }
export function useTest(body: () => unknown): { result: TestState | null; busy: boolean; run: () => Promise<TestState | null>; clear: () => void } {
  const [result, setResult] = useState<TestState | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true); setResult(null);
    let r: TestState;
    try { r = await api.post<TestState>('/api/connectors/test', body()); } catch (e) { r = { ok: false, message: messageOf(e), ms: 0 }; }
    setResult(r); setBusy(false);
    return r;
  };
  return { result, busy, run, clear: () => setResult(null) };
}
export function TestResult({ r }: { r: TestState }) {
  if (!r.ok) return <Notice tone="bad"><strong>접속하지 못했습니다.</strong> {r.message}</Notice>;
  return <Notice tone={emptyTest(r.message) ? 'warn' : 'ok'}>{r.message} {r.ms >= 100 ? `${dec(r.ms / 1000)}초` : '0.1초도 안'} 걸렸습니다.</Notice>;
}

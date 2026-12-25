// 그룹 설정. 바꾼 것만 모아 한 번에 저장한다.
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Settings } from '../../../core/api/contract.ts';
import { SEVERITY_LABEL as WORD } from '../../../core/types.ts';
import type { Severity } from '../../../core/types.ts';
import { int, whenKo } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { useDraft } from '../../lib/draft.ts';
import { useSession } from '../../lib/session.tsx';
import { messageOf, refreshAll, toast, useApi } from '../../lib/store.ts';
import { Btn, Field, Input, Load, Notice, NumberInput, PageHead, Segment, Sheet, Switch, ToFix, toFirstError } from '../../ui/index.ts';

const line = (title: string, hint: ReactNode, control: ReactNode) => <div className="ad-line"><span>{title}<small>{hint}</small></span>{control}</div>;

function Form({ saved, onSaved, head }: { saved: Settings; onSaved: (s: Settings) => void; head: (title: string, sub: string | undefined, actions: ReactNode) => ReactNode }) {
  const { session, can } = useSession();
  const edit = can('setting.edit');
  const draft = useDraft<Partial<Settings>>('settings', {}, edit ? '저장하지 않은 설정을 남겨 두었습니다. 돌아가면 이어서 고칠 수 있습니다.' : undefined);
  const d: Settings = { ...saved, ...draft.value };
  const [fail, setFail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 처음 값으로 돌아온 것은 남기지 않는다
  const set = (x: Partial<Settings>) => { draft.put(Object.fromEntries(Object.entries({ ...draft.value, ...x }).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(saved[k as keyof Settings])))); setFail(null); };
  const changed = (Object.keys(d) as (keyof Settings)[]).filter((k) => JSON.stringify(d[k]) !== JSON.stringify(saved[k]));
  const badDays = !(d.alertWindowDays >= 30 && d.alertWindowDays <= 365);
  const save = async () => {
    if (!changed.length || busy) return;
    if (badDays) { toFirstError(); return; }
    setBusy(true); setFail(null);
    try { onSaved(await api.put<Settings>('/api/settings', Object.fromEntries(changed.map((k) => [k, d[k]])))); draft.clear(); refreshAll(); toast('설정을 저장했습니다.'); } catch (e) { setFail(messageOf(e)); } finally { setBusy(false); }
  };
  const yes = (v: boolean) => <strong className="ad-value">{v ? '켜짐' : '꺼짐'}</strong>;
  const out = d.llm.enabled && session.llm.ready;
  const next = saved.nextDetectAt;
  const when = next ? `다음 점검은 ${whenKo(next, session.today)}에 합니다.` : next === null ? '운영 중인 법인이 없어 아직 점검하지 않습니다.' : '';
  return (
    <>
      {head(saved.detectAt ? `매일 ${saved.detectAt}에 최근 ${int(saved.alertWindowDays)}일 거래를 점검합니다` : '매일 하는 자동 점검이 꺼져 있습니다', [when, edit ? '' : '설정은 시스템 관리자가 바꿉니다.'].filter(Boolean).join(' ') || undefined,
        edit && <><ToFix n={badDays ? 1 : 0} />{changed.length > 0 && <Btn disabled={busy} onClick={() => { draft.clear(); setFail(null); }}>되돌리기</Btn>}<Btn kind="primary" busy={busy} disabled={!changed.length} onClick={() => void save()}>설정 저장</Btn></>)}
      {fail && <div className="ad-fail"><Notice tone="bad">{fail}</Notice></div>}
      {draft.back && changed.length > 0 && <Notice tone="warn">전에 고치던 설정입니다. 아직 저장하지 않아 적용되지 않았습니다.</Notice>}
      <div className="ad-sets">
        <div className="stack">
        <Sheet title="점검">
          {line('매일 자동 점검', '끄면 사람이 탐지 엔진이나 지표 화면에서 누를 때만 점검합니다.', edit ? <Switch hideLabel label="매일 자동 점검" on={!!d.detectAt} onToggle={(v) => set({ detectAt: v ? saved.detectAt ?? '06:30' : null })} /> : yes(!!d.detectAt))}
          {d.detectAt && line('점검 시각', '한국 시각입니다. 자료를 받는 시각보다 늦게 잡아 주세요.', edit ? <Input type="time" className="ad-short" aria-label="점검 시각" value={d.detectAt} onChange={(e) => { if (e.target.value) set({ detectAt: e.target.value }); }} /> : <strong className="ad-value num">{d.detectAt}</strong>)}
          {line('알림을 만드는 기간', badDays ? <span className="red" role="alert">30일에서 365일 사이로 적어 주세요.</span> : '이보다 오래된 거래는 점검해도 새 알림을 만들지 않습니다.', edit ? <div className="ad-short"><NumberInput aria-label="알림을 만드는 기간" aria-invalid={badDays || undefined} value={d.alertWindowDays} unit="일" onChange={(v) => set({ alertWindowDays: v ?? 0 })} /></div> : <strong className="ad-value num">{int(d.alertWindowDays)}일</strong>)}
        </Sheet>
        <Sheet title="AI 분석">
          {line('외부 AI 모델 사용', session.llm.ready ? `지금은 ${session.llm.label} 모델로 답합니다.` : '아직 연결한 모델이 없어 켜 두어도 내장 분석 엔진이 답합니다. 자료는 밖으로 나가지 않습니다.', edit ? <Switch hideLabel label="외부 AI 모델 사용" on={d.llm.enabled} onToggle={(v) => set({ llm: { ...d.llm, enabled: v } })} /> : yes(d.llm.enabled))}
          {line('조회한 거래 내용도 보내기', '켜면 답을 풀어 쓰도록 조회 결과와 알림 내용을 모델에 보냅니다.', edit ? <Switch hideLabel label="조회한 거래 내용도 보내기" disabled={!d.llm.enabled} on={d.llm.enabled && d.llm.sendRows} onToggle={(v) => set({ llm: { ...d.llm, sendRows: v } })} /> : yes(d.llm.enabled && d.llm.sendRows))}
          <div className="ad-sent"><div><h3>{!d.llm.enabled ? '밖으로 나가는 것' : out ? '모델에 보내는 것' : '모델을 연결하면 보내는 것'}</h3><p>{!d.llm.enabled ? '없습니다. 모든 분석을 이 시스템 안에서 합니다.' : d.llm.sendRows ? '질문, 표와 열의 이름, 조회 결과의 거래 내용, 알림 내용' : '질문, 표와 열의 이름'}</p></div>{d.llm.enabled && !d.llm.sendRows && <div><h3>보내지 않는 것</h3><p>거래처, 금액, 사람 이름을 비롯한 거래 내용</p></div>}</div>
        </Sheet>
        </div>
        <div className="stack">
        <Sheet title="알려 주기">
          <div className="ad-line ad-down"><span>담당자에게 알릴 심각도<small>새 알림이 이 심각도 이상이면 알림함에 넣고, 받을 주소가 있으면 그곳에도 보냅니다.</small></span>{edit ? <Segment label="담당자에게 알릴 심각도" value={String(d.notifySeverity)} onPick={(v) => set({ notifySeverity: Number(v) as Severity })} options={([1, 2, 3, 4] as Severity[]).map((s) => ({ value: String(s), label: s === 4 ? `${WORD[s]}만` : s === 1 ? '모두' : `${WORD[s]} 이상` }))} /> : <strong className="ad-value">{WORD[d.notifySeverity]}{d.notifySeverity < 4 ? ' 이상' : '만'}</strong>}</div>
          {edit && <Field label="사내 메신저로 받을 주소" optional hint="메신저의 웹훅 주소를 넣으면 점검이 끝날 때 새 알림의 법인, 제목, 금액을 한 번에 10건까지 보냅니다."><Input type="url" placeholder="https://" value={d.webhookUrl ?? ''} onChange={(e) => set({ webhookUrl: e.target.value.trim() || null })} /></Field>}
        </Sheet>
        <Sheet title="개인정보">
          {line('개인정보 가리기', d.maskPii ? '계좌번호, 전화번호, 이메일, IP 주소를 감사와 법인 담당자에게 가립니다.' : '계좌번호, 전화번호, 이메일, IP 주소가 모든 사용자에게 그대로 보입니다.', edit ? <Switch hideLabel label="개인정보 가리기" on={d.maskPii} onToggle={(v) => set({ maskPii: v })} /> : yes(d.maskPii))}
          {edit && !d.maskPii && saved.maskPii && <Notice tone="warn">저장하면 감사와 법인 담당자에게도 원문이 보입니다. 꼭 필요한지 먼저 확인해 주세요.</Notice>}
        </Sheet>
        </div>
      </div>
    </>
  );
}

export function SettingsTab({ bar }: { bar: ReactNode }) {
  const q = useApi<Settings>('/api/settings');
  return <Load q={q} lines={9}>{(s) => <Form key={JSON.stringify(s)} saved={s} onSaved={q.set} head={(title, sub, actions) => <><PageHead title={title} sub={sub} actions={actions} />{bar}</>} />}</Load>;
}

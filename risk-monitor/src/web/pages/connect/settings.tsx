// 만든 연결의 이름, 받는 때, 접속 정보를 고친다
import { useState } from 'react';
import type { ConnectorView } from '../../../core/api/contract.ts';
import { KIND } from '../../../core/connect/kinds.ts';
import { api } from '../../lib/api.ts';
import { messageOf, refreshAll, toast } from '../../lib/store.ts';
import { Btn, Dialog, Field, Input, Notice, ToFix, toFirstError, useLeave } from '../../ui/index.ts';
import { ConnFields, ScheduleField, TestResult, missingOf, useTest } from './fields.tsx';
import type { ConnDraft } from './fields.tsx';

export function SettingsDialog({ c, onClose }: { c: ConnectorView; onClose: () => void }) {
  const kind = KIND[c.kind];
  const [name, setName] = useState(c.name);
  const [schedule, setSchedule] = useState(c.schedule);
  const [d, setD] = useState<ConnDraft>({ config: c.config, secret: '' });
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const leave = useLeave({ name, schedule, d }, onClose);
  const test = useTest(() => ({ id: c.id, kind: c.kind, config: d.config, secret: d.secret || null }));
  const wrong = (name.trim() ? 0 : 1) + missingOf(kind, d).length;
  const save = async () => {
    setTried(true); setFail(null);
    if (busy) return;
    if (wrong) { toFirstError(); return; }
    setBusy(true);
    try {
      await api.put(`/api/connectors/${c.id}`, { name: name.trim(), config: d.config, secret: d.secret || null, schedule });
      refreshAll();
      toast('연결 설정을 저장했습니다.');
      onClose();
    } catch (e) { setFail(messageOf(e)); toFirstError(); } finally { setBusy(false); }
  };
  const canTest = c.kind !== 'file';
  return (
    <Dialog side open onClose={leave} busy={busy} title="연결 설정" sub={`${c.short_name}, ${c.kind_label}`} foot={<><ToFix n={tried ? wrong : 0} />{canTest && <Btn className="cn-left" busy={test.busy} onClick={() => { setTried(true); if (missingOf(kind, d).length) toFirstError(); else void test.run(); }}>접속 시험</Btn>}<Btn onClick={leave} disabled={busy}>그만두기</Btn><Btn kind="primary" busy={busy} onClick={() => void save()}>설정 저장</Btn></>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="연결 이름" error={tried && !name.trim() ? '연결 이름을 적어 주세요.' : null}><Input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /></Field>
        <ScheduleField value={schedule} onChange={setSchedule} />
        <ConnFields kind={kind} d={d} onChange={(x) => { setD(x); test.clear(); setFail(null); }} tried={tried} hasSecret={c.has_secret} />
        {test.result && <TestResult r={test.result} />}
        {fail && <Notice tone="bad">{fail}</Notice>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

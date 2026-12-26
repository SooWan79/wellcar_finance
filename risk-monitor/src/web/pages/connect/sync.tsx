// 수집 실행과 그 흐름. 화면을 떠나도 서버는 끝까지 받는다.
import { useCallback, useState } from 'react';
import type { SyncEvent, SyncRun, SyncTable, TableMapping } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { messageOf, refreshAll, toast } from '../../lib/store.ts';
import { Icon, Progress, Sheet, cx } from '../../ui/index.ts';
import { checkText, targetOf } from './data.ts';

export interface Flow { text: string; done: number; total: number; tables: SyncTable[] }

export function useSync(id: string, name: string): { flow: Flow | null; error: string | null; start: (o?: { allowDrop?: boolean; full?: boolean }) => Promise<SyncRun | null> } {
  const [flow, setFlow] = useState<Flow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const start = useCallback(async (o: { allowDrop?: boolean; full?: boolean } = {}) => {
    setError(null);
    setFlow({ text: '원천에 접속하고 있습니다.', done: 0, total: 1, tables: [] });
    let run: SyncRun | null = null;
    try {
      await api.stream<SyncEvent>(`/api/connectors/${encodeURIComponent(id)}/sync`, o, (e) => {
        if (e.t === 'stage') setFlow((f) => ({ text: e.text, done: e.done, total: e.total, tables: f?.tables ?? [] }));
        if (e.t === 'table') setFlow((f) => f && ({ ...f, tables: [...f.tables, e.table] }));
        if (e.t === 'done') run = e.run;
        if (e.t === 'error') throw new Error(e.message);
      });
      const r = run as SyncRun | null;
      if (r) {
        if (r.status === '실패') toast(`'${name}' 수집에 실패했습니다. 까닭을 확인해 주세요.`, 'bad');
        else toast(`표 ${int(r.tables.length)}개에서 ${int(r.tables.reduce((n, t) => n + t.written, 0))}행을 받았습니다. ${checkText(r.checks)}`, r.status === '주의' ? 'info' : 'ok');
      }
      return r;
    } catch (e) { setError(messageOf(e)); return null; } finally { setFlow(null); refreshAll(); }
  }, [id, name]);
  return { flow, error, start };
}

/** 표마다 읽은 행과 넣은 행. 모두 읽은 뒤 한꺼번에 바꿔 넣으므로 숫자는 끝에 채워진다 */
export function FlowView({ flow, mappings }: { flow: Flow; mappings: TableMapping[] }) {
  const on = mappings.filter((m) => m.enabled);
  const got = new Map(flow.tables.map((t) => [t.target, t]));
  return (
    <Sheet title="자료를 받고 있습니다" sub="끝날 때까지 기존 자료를 그대로 씁니다. 다른 화면으로 가도 계속 받습니다.">
      <div className="stack">
        <div className="stack-s" role="status"><p>{flow.text}</p><Progress label="수집" value={flow.done / Math.max(1, flow.total)} /></div>
        <ul className="cn-flow">{on.map((m, i) => {
          const t = got.get(m.target);
          const state = t ? 'done' : i < flow.done ? 'read' : i === flow.done ? 'now' : '';
          return <li key={m.target} className={cx(state)}><span className="cn-tick">{state === 'now' ? <span className="spin" /> : (state === 'done' || state === 'read') && <Icon name="check" size={14} />}</span><span className="clip">{targetOf(m).label}</span><small className="num">{t ? (t.error ? '넣지 못함' : t.read === t.written ? `${int(t.written)}행` : `${int(t.read)}행 읽어 ${int(t.written)}행 넣음`) : state === 'read' ? '읽음' : state === 'now' ? '읽는 중' : '기다림'}</small></li>;
        })}</ul>
      </div>
    </Sheet>
  );
}

// 답에 쓴 SQL을 보고, 고쳐서 그 자리에서 다시 조회한다
import { useEffect, useRef, useState } from 'react';
import type { SqlResult } from '../../../core/api/contract.ts';
import { api } from '../../lib/api.ts';
import { copyText } from '../../lib/host.ts';
import { useSession } from '../../lib/session.tsx';
import { messageOf, toast } from '../../lib/store.ts';
import { Area, Btn, Fold, Notice } from '../../ui/index.ts';
import { aimAt } from './box.tsx';
import { patchEntry } from './note.ts';
import type { Entry } from './note.ts';
import { sameColumns } from './reuse.ts';

export function SqlPanel({ e, sql }: { e: Entry; sql: string }) {
  const { scope, scopeLabel } = useSession();
  const [text, setText] = useState(e.edited?.sql ?? sql);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const lock = useRef(false);
  // 결과 위의 '처음 결과로'를 눌러도 SQL이 결과와 같이 돌아가게 한다
  useEffect(() => { if (!e.edited) { setText(sql); setFail(null); } }, [e.edited, sql]);
  const run = async () => {
    if (lock.current || !text.trim()) return;
    lock.current = true;
    setBusy(true);
    setFail(null);
    // 문구를 보면서 고칠 수 있게 오류를 알림 띠가 아니라 SQL 바로 아래에 둔다
    try {
      const chart = text.trim() === sql.trim() && e.data?.chart;
      const d = await api.post<SqlResult>('/api/sql', { sql: text, scope, columns: sameColumns(e.data?.columns ?? [], sql, text), ...(chart ? { chart } : {}) });
      patchEntry(e.key, { edited: d });
      toast(d.result.rows.length ? '고친 SQL로 결과를 바꿨습니다.' : '조회했지만 조건에 맞는 자료가 없습니다.', d.result.rows.length ? 'ok' : 'info');
    } catch (x) { setFail(messageOf(x)); } finally { lock.current = false; setBusy(false); }
  };
  const back = () => { setText(sql); setFail(null); patchEntry(e.key, { edited: null }); };
  return (
    <Fold title="이 숫자를 뽑은 SQL">
      <div className="ak-sql">
        <Area value={text} rows={Math.min(22, text.split('\n').length + 1)} spellCheck={false} maxLength={20_000} aria-label="SQL" aria-invalid={fail ? true : undefined}
          onFocus={(x) => aimAt({ el: x.currentTarget, sql: true, set: setText })} onChange={(x) => setText(x.target.value)}
          onKeyDown={(x) => { if (x.key === 'Enter' && (x.ctrlKey || x.metaKey)) { x.preventDefault(); void run(); } }} />
        {fail && <Notice tone="bad">{fail}</Notice>}
        <div className="row">
          <Btn size="sm" icon="play" busy={busy} disabled={!text.trim()} onClick={() => void run()}>SQL 실행</Btn>
          {(text !== sql || e.edited) && <Btn size="sm" kind="quiet" disabled={busy} onClick={back}>처음 SQL로</Btn>}
          <Btn size="sm" kind="quiet" icon="copy" onClick={async () => { toast(await copyText(text) ? 'SQL을 복사했습니다.' : '복사하지 못했습니다. 글자를 직접 골라 복사해 주세요.', 'info'); }}>복사</Btn>
          <span className="hint">고친 SQL도 {scopeLabel}의 자료만 조회하고, 원장은 바꾸지 않습니다.</span>
        </div>
      </div>
    </Fold>
  );
}

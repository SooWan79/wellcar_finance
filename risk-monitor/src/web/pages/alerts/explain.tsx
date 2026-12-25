// 글로 풀어 주는 설명. 버튼을 누르면 흘러나오고, 누가 썼는지 함께 적는다.
import { useEffect, useRef, useState } from 'react';
import type { ExplainEvent } from '../../../core/api/contract.ts';
import { josa } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { messageOf, onStartOver } from '../../lib/store.ts';
import { Btn, Notice, Sheet } from '../../ui/index.ts';

/** 이미 받은 설명은 앞뒤로 오가도 남겨 둔다 */
const kept = new Map<string, { text: string; engine: string }>();
onStartOver(() => kept.clear());

export function Explain({ id }: { id: string }) {
  const [st, setSt] = useState<{ text: string; engine: string }>(() => kept.get(id) ?? { text: '', engine: '' });
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  const run = async () => {
    const ac = new AbortController();
    stop.current = ac;
    let text = '';
    setSt({ text, engine: '' }); setFail(null); setBusy(true);
    try {
      await api.stream<ExplainEvent>(`/api/alerts/${encodeURIComponent(id)}/explain`, {}, (e) => {
        if (e.t === 'text') { text += e.delta; setSt({ text, engine: '' }); }
        if (e.t === 'done') { kept.set(id, { text, engine: e.engine }); setSt({ text, engine: e.engine }); }
        if (e.t === 'error') setFail(e.message);
      }, ac.signal);
    } catch (e) { setFail(messageOf(e)); } finally { setBusy(false); }
  };
  const has = !!st.text;
  return (
    <Sheet className="al-explain" title="쉬운 말로 풀어 보기" sub={has || busy ? undefined : '왜 걸렸는지, 문제가 아닐 수 있는 까닭, 먼저 확인할 일을 글로 정리합니다.'}
      actions={busy ? <Btn size="sm" icon="stop" onClick={() => stop.current?.abort()}>멈추기</Btn> : <Btn size="sm" icon={has ? 'refresh' : undefined} onClick={() => void run()}>{has ? '다시 받기' : '설명 받기'}</Btn>}>
      {fail && <Notice tone="bad">{fail}</Notice>}
      {(has || busy) && <div className="al-text" aria-live="polite" aria-busy={busy}>{st.text || '자료를 읽고 있습니다.'}</div>}
      {has && !busy && <p className="hint">{st.engine ? `${josa(st.engine, '이', '가')} 썼습니다. 판단하기 전에 위의 근거 자료와 견주어 보세요.` : '중간에 멈춘 설명입니다.'}</p>}
    </Sheet>
  );
}

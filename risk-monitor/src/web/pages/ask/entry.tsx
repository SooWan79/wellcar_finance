// 노트의 한 칸: 물은 말, 알아낸 것, 차트와 표, 그 숫자를 뽑은 SQL, 이어서 물을 것
import { memo, useState } from 'react';
import { dateTimeKo, josa } from '../../../core/format.ts';
import { useSession } from '../../lib/session.tsx';
import { usePhone } from '../../lib/store.ts';
import { Btn, Icon, Notice, Progress, Prose, cx } from '../../ui/index.ts';
import { ResultView } from '../../views/result.tsx';
import { useSlow } from './box.tsx';
import { KeepDialog } from './keep.tsx';
import { patchEntry } from './note.ts';
import type { Entry } from './note.ts';
import { ruleSql } from './reuse.ts';
import { RuleDialog } from './rule.tsx';
import { SqlPanel } from './sql.tsx';

/** 첫 문장이 답이고 나머지는 뒷받침이다. 소수점이나 '(주)A.B'에서 끊기지 않게 문장 끝만 본다 */
function split(text: string): [string, string] {
  const m = /^[^\n]*?[다요]\.(?=\s|$)/.exec(text);
  return m ? [m[0], text.slice(m[0].length).trim()] : [text, ''];
}

function Next({ title, list, onAsk }: { title: string; list: string[]; onAsk: (q: string) => void }) {
  if (!list.length) return null;
  return <div className="ak-next"><h3>{title}</h3><ul>{list.map((q) => <li key={q}><button type="button" onClick={() => onAsk(q)}><Icon name="ask" size={16} />{q}</button></li>)}</ul></div>;
}

export interface EntryProps { e: Entry; /** 제목으로 이미 보인 첫 질문 */ first: boolean; last: boolean; /** 방금 물은 답. 처음이 화면 위에 오도록 자리를 넉넉히 둔다 */ room: boolean; onAsk: (q: string) => void; onAgain: (e: Entry) => void; onRephrase: (q: string) => void }
export const EntryView = memo(function EntryView({ e, first, last, room, onAsk, onAgain, onRephrase }: EntryProps) {
  const { session, can } = useSession();
  const phone = usePhone();
  const slow = useSlow(e.state === 'running');
  const [open, setOpen] = useState<'board' | 'rule' | null>(null);
  const { turn } = e;
  const data = e.edited ?? e.data;
  const [lead, rest] = split(e.text);
  const failed = turn?.error;
  return (
    <section className={cx('sheet ak-entry', room && 'ak-room')} data-key={e.key} aria-label={`질문: ${e.question}`} aria-busy={e.state === 'running' || undefined}>
      {!first && <h2 className="ak-q">{e.question}</h2>}
      {e.state === 'running' && (
        <div className="ak-now" role="status"><p>{e.status}</p>{slow && <Progress label="답을 찾는 중" />}</div>
      )}
      {e.state === 'stopped' && <Notice action={<Btn size="sm" icon="refresh" onClick={() => onAgain(e)}>다시 묻기</Btn>}>답을 받다가 멈췄습니다.</Notice>}
      {e.state === 'error' && <Notice tone="bad" action={<span className="row"><Btn size="sm" onClick={() => onRephrase(e.question)}>질문 고치기</Btn><Btn size="sm" icon="refresh" onClick={() => onAgain(e)}>다시 묻기</Btn></span>}>{e.error}</Notice>}
      {failed ? <Notice tone="bad" action={<Btn size="sm" onClick={() => onRephrase(e.question)}>질문 고치기</Btn>}>{failed}</Notice>
        : lead && <div className="ak-answer" aria-live={last ? 'polite' : undefined}><p className="ak-lead">{lead}</p>{rest && <Prose text={rest} />}</div>}
      {data && (
        <div className="ak-data">
          {e.edited && <Notice action={<Btn size="sm" onClick={() => patchEntry(e.key, { edited: null })}>처음 결과로</Btn>}>고친 SQL로 다시 조회한 결과입니다. 위의 설명은 처음 결과를 두고 쓴 것입니다.</Notice>}
          <ResultView key={data.sql} data={data} title={e.question} height={phone ? 210 : 260} hideSql actions={e.state === 'done' && <>
            {data.result.rows.length > 0 && <Btn size="sm" kind="quiet" icon="layout" onClick={() => setOpen('board')}>대시보드에 담기</Btn>}
            {can('indicator.edit') && (data.result.rows.length > 0 || ruleSql(data.sql)) && <Btn size="sm" kind="quiet" icon="gauge" onClick={() => setOpen('rule')}>지표로 만들기</Btn>}
          </>} />
        </div>
      )}
      {turn?.sql && <SqlPanel e={e} sql={turn.sql} />}
      {turn && last && <><Next title="이 질문에는 답할 수 있습니다" list={turn.options ?? []} onAsk={onAsk} /><Next title="이어서 물어보기" list={turn.followups} onAsk={onAsk} /></>}
      {turn && <p className="ak-by">{josa(turn.engine, '이', '가')} {dateTimeKo(turn.at, session.today)}에 답했습니다.</p>}
      {open === 'board' && data && <KeepDialog data={data} question={e.question} whole={first && !e.edited} answer={e.text} onClose={() => setOpen(null)} />}
      {open === 'rule' && data && <RuleDialog data={data} question={e.question} answer={e.text} onClose={() => setOpen(null)} onAsk={onAsk} />}
    </section>
  );
});

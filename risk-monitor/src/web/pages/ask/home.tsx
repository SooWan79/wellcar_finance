// 처음 화면: 큰 질문 칸과 업무별 추천 질문
import { useState } from 'react';
import type { CatalogTable } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';
import { href } from '../../lib/router.ts';
import { useScoped, useSession } from '../../lib/session.tsx';
import { useApi, usePhone } from '../../lib/store.ts';
import { Btn, Empty, LinkBtn, Load, Sheet, Tabs } from '../../ui/index.ts';
import { QuestionBox } from './box.tsx';
import { askable } from './data.ts';
import { RailButtons } from './rail.tsx';

interface Group { group: string; items: string[] }
/** 넓은 화면에서 묶음마다 먼저 보일 질문 수 */
const SHOWN = 3;

function Samples({ list, onAsk }: { list: Group[]; onAsk: (q: string) => void }) {
  const phone = usePhone();
  const [all, setAll] = useState(false);
  const [tab, setTab] = useState(list[0].group);
  const line = (q: string) => <li key={q}><button type="button" onClick={() => onAsk(q)}>{q}</button></li>;
  if (phone) {
    const now = list.find((g) => g.group === tab) ?? list[0];
    return <Sheet title="이런 것을 물어보세요" className="ak-try"><Tabs label="업무" value={now.group} onPick={setTab} options={list.map((g) => ({ value: g.group, label: g.group }))} /><ul>{now.items.map(line)}</ul></Sheet>;
  }
  const more = list.some((g) => g.items.length > SHOWN);
  return (
    <Sheet title="이런 것을 물어보세요" className="ak-try" actions={more && <Btn size="sm" kind="quiet" aria-expanded={all} onClick={() => setAll(!all)}>{all ? '간단히 보기' : `${int(list.reduce((n, g) => n + g.items.length, 0))}개 모두 보기`}</Btn>}>
      <div className="ak-groups">{list.map((g) => <section key={g.group}><h3>{g.group}</h3><ul>{(all ? g.items : g.items.slice(0, SHOWN)).map(line)}</ul></section>)}</div>
    </Sheet>
  );
}

export function Home({ wide, onAsk }: { /** 옆 칸이 보이는 폭 */ wide: boolean; onAsk: (q: string) => void }) {
  const { scope, scopeLabel, setScope, session, entity, can } = useSession();
  const words = useApi<CatalogTable[]>('/api/catalog');
  const samples = useScoped<Group[]>('/api/ask/suggestions');
  const rows = words.data && askable(words.data);
  const one = scope === 'ALL' ? undefined : entity(scope);
  return (
    <>
      <section className="sheet ak-hero">
        <h1>{one ? `${one.short_name}의 자료에` : rows ? `자료 ${int(rows)}건에` : '모아 둔 자료에'} 우리말로 물어보세요</h1>
        <QuestionBox big running={false} onAsk={onAsk} />
        {!wide && <div className="row"><RailButtons /></div>}
      </section>
      <Load q={samples} lines={7}>{(list) => (list.length ? <Samples key={scope} list={list} onAsk={onAsk} /> : (
        <Sheet><Empty icon="plug" title={`${one?.short_name ?? scopeLabel}에는 아직 받은 자료가 없습니다`} action={<span className="row">{session.entities.length > 1 && <Btn onClick={() => setScope('ALL')}>다른 법인까지 넓혀 묻기</Btn>}{can('connector.sync') && <LinkBtn href={href('connect')} icon="plug">데이터 연결 보기</LinkBtn>}</span>}>ERP 자료를 연결하면 물어볼 수 있는 질문이 여기에 나옵니다.</Empty></Sheet>
      ))}</Load>
    </>
  );
}

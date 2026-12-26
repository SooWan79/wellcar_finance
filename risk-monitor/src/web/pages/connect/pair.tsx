// 분개장처럼 전표 한 건이 차변 줄과 대변 줄로 나뉜 자료를 전표마다 묶어 읽게 한다.
import { useState } from 'react';
import type { SourceColumn, TableMapping } from '../../../core/api/contract.ts';
import { CREDIT, DEBIT, PAIR_AMOUNT, PAIR_NO, lineColumn, pairUp, pairedAmount, sidesIn, wordsOf } from '../../../core/connect/lines.ts';
import { pairMarks } from '../../../core/connect/marks.ts';
import type { LinePair } from '../../../core/connect/types.ts';
import { Btn, Check, Field, Input, Select } from '../../ui/index.ts';
import type { Option } from '../../ui/index.ts';
import type { Source } from './columns.tsx';

/** 묶어야 생기는 열의 이름. 원천에 있는 열이면 null */
export const pairName = (ref: string, name: (ref: string) => string): string | null =>
  ref === PAIR_NO ? '묶은 전표번호' : ref === PAIR_AMOUNT ? '묶은 금액' : ref.startsWith(DEBIT) ? `차변 줄의 ${name(ref.slice(DEBIT.length))}` : ref.startsWith(CREDIT) ? `대변 줄의 ${name(ref.slice(CREDIT.length))}` : null;

/** 묶어 읽는 표에서는 차변 줄의 열, 대변 줄의 열, 묶은 결과도 고를 수 있다 */
export function withPairs(list: Source[], m: TableMapping): Source[] {
  const p = m.pair;
  if (!p) return list;
  const made = (ref: string, like: string): Source => ({ name: ref, type: 'text', ref, table: '묶은 결과', sample: list.find((s) => s.ref === like)?.sample });
  return [...list, ...([[DEBIT, '차변 줄'], [CREDIT, '대변 줄']] as const).flatMap(([side, table]) => list.map((s) => ({ ...s, ref: side + s.ref, table }))), made(PAIR_NO, p.entry[0]), made(PAIR_AMOUNT, p.debit)];
}

/** '차변'이나 '결차'이면 */
const orText = (text: string): string => { const list = wordsOf(text).map((v) => `'${v}'`); return `${list.length > 1 ? `${list.slice(0, -1).join(', ')}이나 ` : ''}${list.at(-1) ?? ''}이면`; };

/** 어떻게 묶는지를 문장으로 */
export function pairSay(p: LinePair, name: (ref: string) => string): string {
  const side = p.side ? `${name(p.side.column)} 열이 ${orText(p.side.debit)} 차변, ${orText(p.side.credit)} 대변입니다.` : p.debit === p.credit ? `${name(p.debit)} 값이 양수면 차변, 음수면 대변입니다.` : `${name(p.debit)}에 적힌 줄은 차변, ${name(p.credit)}에 적힌 줄은 대변입니다.`;
  return `${p.entry.map(name).join(', ')} 값이 같은 줄을 전표 한 건으로 봅니다. ${side}${p.down ? ' 번호가 빈 줄은 바로 위 전표에 넣습니다.' : ''}`;
}

const MAX_ENTRY = 4;
const has = (c: SourceColumn, re: RegExp): boolean => [c.name, c.label ?? ''].some((x) => re.test(x));

/** 전표를 알아보는 열, 계정, 금액, 차대 구분을 고르는 자리. 이미 묶었거나 이어 둔 것이 있으면 그대로 채워 둔다 */
export function PairForm({ m, sources, currency, name, onDone, onClose }: { m: TableMapping; /** 묶기 전의 열 */ sources: Source[]; currency: string; name: (ref: string) => string; onDone: (m: TableMapping) => void; onClose: () => void }) {
  const p = m.pair;
  const now = (column: string): string => lineColumn(m.columns[column]?.from?.[0] ?? '') ?? '';
  const guess = (re: RegExp, not: RegExp): string => sources.find((c) => has(c, re) && !has(c, not))?.ref ?? '';
  const ledger = (own: string, other: string): string => now(own) || now(other) || guess(/계정|과목|acct|account/i, /명$|이름|name|금액|amount/i);
  const [entry, setEntry] = useState<string[]>(p?.entry ?? [now('je_no')].filter(Boolean));
  const [account, setAccount] = useState<[string, string]>([ledger('account_debit', 'account_credit'), ledger('account_credit', 'account_debit')]);
  const [money, setMoney] = useState<[string, string]>([p?.debit ?? (guess(/차변|debit/i, /계정|과목|acct|account/i) || now('amount_krw')), p?.credit ?? (guess(/대변|credit/i, /계정|과목|acct|account/i) || now('amount_krw'))]);
  const [side, setSide] = useState(p?.side ?? null);
  const [down, setDown] = useState(!!p?.down);

  const options = (none: string): Option[] => [{ value: '', label: none }, ...sources.map((s) => ({ value: s.ref, label: name(s.ref), ...(m.lookups?.length ? { group: s.table } : {}) }))];
  /** 한 열에 다 적힌 원천이 많아, 앞을 고르면 비어 있거나 앞과 같던 뒤도 함께 바꾼다 */
  const both = ([a, b]: [string, string], v: string): [string, string] => [v, !b || a === b ? v : b];
  const pickSide = (column: string) => { const [debit, credit] = sidesIn(sources.find((s) => s.ref === column)?.sample) ?? ['', '']; setSide(column ? { column, debit, credit } : null); };
  const pickEntry = (i: number, v: string) => setEntry((old) => [...old.slice(0, i), ...(v ? [v] : []), ...old.slice(i + 1)].filter((x, at, all) => all.indexOf(x) === at));
  const clash = !!side && wordsOf(side.debit).some((v) => wordsOf(side.credit).includes(v));
  const ready = entry.length > 0 && account.every(Boolean) && money.every(Boolean) && !clash && (!side || (wordsOf(side.debit).length > 0 && wordsOf(side.credit).length > 0));
  const done = () => {
    const pair: LinePair = { entry, debit: money[0], credit: money[1], ...(side ? { side: { column: side.column, debit: wordsOf(side.debit).join(', '), credit: wordsOf(side.credit).join(', ') } } : {}), ...(down ? { down } : {}) };
    // 금액에 이미 정해 둔 단위와 환율 계산은 그대로 둔다
    const was = m.columns.amount_krw;
    const amount = was?.from?.length ? { from: [PAIR_AMOUNT, ...was.from.slice(1)], transform: was.transform, ...(was.factor ? { factor: was.factor } : {}) } : pairedAmount(sources.find((s) => s.ref === money[0])!, currency);
    const next = pairUp(m, pair, account, amount);
    onDone(next.mode === 'append' && (down || !pairMarks(next).includes(next.watermarkColumn!)) ? { ...next, mode: 'replace', watermarkColumn: undefined } : next);
  };
  return (
    <div className="cn-join">
      <div className="cn-form">
        {[...entry, ...(entry.length < MAX_ENTRY ? [''] : [])].map((v, i) => (
          <Field key={i} label={i === 0 ? '전표번호가 적힌 열' : i === 1 ? '번호가 겹치면 함께 볼 열' : '또 함께 볼 열'} optional={i > 0} hint={i === 1 ? '날마다 1번부터 다시 매기면 전표일자를, 해마다 매기면 회계연도를 고릅니다.' : undefined}>
            <Select value={v} onPick={(to) => pickEntry(i, to)} options={options(i === 0 ? '열을 골라 주세요' : '없음')} />
          </Field>
        ))}
        <Field className="cn-from" label="차변 계정이 적힌 열"><Select value={account[0]} onPick={(v) => setAccount((old) => both(old, v))} options={options('열을 골라 주세요')} /></Field>
        <Field label="대변 계정이 적힌 열"><Select value={account[1]} onPick={(v) => setAccount(([a]) => [a, v])} options={options('열을 골라 주세요')} /></Field>
        <Field className="cn-from" label="차변 금액이 적힌 열" hint="금액 열이 하나면 양쪽에 같은 열을 고릅니다."><Select value={money[0]} onPick={(v) => setMoney((old) => both(old, v))} options={options('열을 골라 주세요')} /></Field>
        <Field label="대변 금액이 적힌 열"><Select value={money[1]} onPick={(v) => setMoney(([a]) => [a, v])} options={options('열을 골라 주세요')} /></Field>
        <Field className="cn-full" label="차변인지 대변인지 적힌 열" optional hint={side ? undefined : money[0] && money[0] === money[1] ? '고르지 않으면 양수를 차변, 음수를 대변으로 봅니다.' : '고르지 않으면 금액이 적힌 쪽으로 봅니다.'}><Select value={side?.column ?? ''} onPick={pickSide} options={options('없음')} /></Field>
        {side && <>
          <Field label="차변을 뜻하는 값" error={clash ? '같은 값이 양쪽에 있으면 가를 수 없습니다.' : null} hint={clash ? undefined : '여럿이면 쉼표로 나눠 적습니다.'}><Input value={side.debit} placeholder="예: 차변, 결차" onChange={(e) => setSide({ ...side, debit: e.target.value })} /></Field>
          <Field label="대변을 뜻하는 값"><Input value={side.credit} placeholder="예: 대변, 결대" onChange={(e) => setSide({ ...side, credit: e.target.value })} /></Field>
        </>}
      </div>
      <Check checked={down} onToggle={setDown}>번호와 날짜가 전표의 첫 줄에만 적혀 있습니다</Check>
      <div className="row"><Btn size="sm" onClick={onClose}>그만두기</Btn><Btn size="sm" kind="primary" disabled={!ready} onClick={done}>{p ? '이대로 바꾸기' : '묶어 읽기'}</Btn></div>
    </div>
  );
}

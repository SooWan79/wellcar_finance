// 하나를 고르는 줄(뜻을 한 줄씩 붙인 것)과, 종결할 때 적는 판단과 이유
import { useId } from 'react';
import { Area, Field, cx } from '../../ui/index.ts';
import { VERDICTS } from './text.ts';
import type { HumanVerdict } from './text.ts';

export function Choice({ label, value, options, onPick }: { label: string; value: string; options: { value: string; label: string; text?: string; disabled?: boolean }[]; onPick: (v: string) => void }) {
  const name = useId();
  return (
    <fieldset className="al-choice">
      <legend>{label}</legend>
      {options.map((o) => <label key={o.value} className={cx(value === o.value && 'on', o.disabled && 'off')}><input type="radio" name={name} value={o.value} checked={value === o.value} disabled={o.disabled} onChange={() => onPick(o.value)} /><span><strong>{o.label}</strong>{o.text && <small>{o.text}</small>}</span></label>)}
    </fieldset>
  );
}

export function VerdictFields({ verdict, onVerdict, note, onNote, ai }: { verdict: HumanVerdict | ''; onVerdict: (v: HumanVerdict) => void; note: string; onNote: (v: string) => void; /** AI가 찾은 건 */ ai?: boolean }) {
  const must = verdict === '오탐' || verdict === '예외승인';
  return (
    <>
      <Choice label="판단" value={verdict} onPick={(v) => onVerdict(v as HumanVerdict)} options={VERDICTS} />
      <Field label={must ? '이유' : '조치한 내용'} optional={!must} hint={must ? '나중에 보는 사람이 알 수 있게 적어 주세요.' : ai ? '정탐과 오탐은 AI 탐지기가 다음 점검에 참고합니다.' : undefined}><Area value={note} maxLength={2000} onChange={(e) => onNote(e.target.value)} /></Field>
    </>
  );
}

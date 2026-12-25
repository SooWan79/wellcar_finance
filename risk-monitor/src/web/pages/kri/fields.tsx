// 기준을 고치는 칸. 지표와 AI 탐지기가 함께 쓴다.
import { useId, useState } from 'react';
import { int, won } from '../../../core/format.ts';
import type { IndicatorMeta, IndicatorParam, Thresholds } from '../../../core/types.ts';
import { useSession } from '../../lib/session.tsx';
import { Btn, Field, Icon, Input, LevelTag, NumberInput, Select, cx } from '../../ui/index.ts';
import { LIMITS, limitError, paramError, paramText, same } from './text.ts';
import './fields.css';

/** 어디에 적용할지. 그룹 공통은 모든 법인을 볼 수 있는 사람에게만 보인다 */
export function Target({ value, onPick, common, codes }: { value: string; onPick: (v: string) => void; common: boolean; codes: string[] }) {
  const { entity, session } = useSession();
  const base = Math.min(...codes.map((c) => entity(c)?.depth ?? 0));
  const below = session.entities.filter((e) => e.entity_code !== value && e.path.includes(value)).length;
  return (
    <Field label="적용할 곳" hint={value === '*' ? '기준을 따로 둔 법인은 그대로 두고, 나머지 법인이 모두 따라갑니다.' : below ? `아래 법인 ${below}곳도 이 기준을 물려받습니다.` : '이 법인에만 적용합니다.'}>
      <Select value={value} onPick={onPick} options={[...(common ? [{ value: '*', label: '그룹 공통' }] : []), ...session.entities.filter((e) => codes.includes(e.entity_code)).map((e) => ({ value: e.entity_code, label: `${'\u2003'.repeat(Math.max(0, e.depth - base))}${e.entity_name}` }))]} />
    </Field>
  );
}

/** 낱말 목록. 조각을 눌러 빼고, 칸에 적어 더한다 */
function Words({ p, value, onChange, error, from }: { p: IndicatorParam; value: string[]; onChange: (v: string[]) => void; error: string | null; from: string | null }) {
  const [text, setText] = useState('');
  const id = useId();
  const add = () => {
    const next = [...new Set([...value, ...text.split(/[,\n]/).map((s) => s.trim()).filter(Boolean)])];
    setText('');
    if (next.length !== value.length) onChange(next);
  };
  return (
    <div className={cx('field', error && 'field-bad')} role="group" aria-labelledby={id}>
      <span className="fl-label" id={id}>{p.label}</span>
      {value.length > 0 && <ul className="fl-words">{value.map((w) => <li key={w}>{w}<button type="button" aria-label={`${w} 빼기`} onClick={() => onChange(value.filter((x) => x !== w))}><Icon name="close" size={13} /></button></li>)}</ul>}
      <div className="fl-add"><Input value={text} maxLength={40} aria-label={`${p.label}에 더할 말`} aria-describedby={error || from ? `${id}-n` : undefined} aria-invalid={error ? true : undefined} placeholder="더할 말" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); add(); } }} /><Btn icon="plus" disabled={!text.trim()} onClick={add}>더하기</Btn></div>
      {(error || from) && <p id={`${id}-n`} className="hint" role={error ? 'alert' : undefined}>{error ?? from}</p>}
    </div>
  );
}

export type Draft = number | string[] | null;
/** 기준값 하나. inherited와 다르면 원래 물려받는 값을 함께 적는다 */
export function ParamField({ p, value, inherited, origin, clash, onChange }: { p: IndicatorParam; value: Draft; inherited: number | string[]; /** '물려받는'이나 '처음' */ origin: string; /** 다른 칸과 함께 보아야 아는 잘못 */ clash?: string | null; onChange: (v: Draft) => void }) {
  const error = paramError(p, value) ?? clash ?? null;
  const from = same(value, inherited) ? null : `${origin} 값은 ${paramText(p, inherited)}입니다.`;
  if (p.type === 'list') return <Words p={p} value={Array.isArray(value) ? value : []} onChange={onChange} error={error} from={from} />;
  const n = typeof value === 'number' ? value : null;
  const read = p.type === 'krw' && n != null && n >= 10_000 ? `${won(n)}입니다.` : null;
  return (
    <Field label={p.label} error={error} hint={[read, from, p.help && (/[.다]$/.test(p.help) ? p.help : null)].filter(Boolean).join(' ') || undefined}>
      <NumberInput value={n} unit={p.unit} onChange={onChange} />
    </Field>
  );
}

export type LimitDraft = Record<keyof Thresholds, number | null>;
export function LimitFields({ meta, value, inherited, origin, onChange }: { meta: IndicatorMeta; value: LimitDraft; inherited: Thresholds; origin: string; onChange: (v: LimitDraft) => void }) {
  const error = limitError(meta, value);
  const id = useId();
  const say = LIMITS.map((l) => `${l.label} ${int(inherited[l.key]) === String(inherited[l.key]) ? int(inherited[l.key]) : inherited[l.key]}${meta.unit}`).join(', ');
  return (
    <div className={cx('field', error && 'field-bad')} role="group" aria-labelledby={id}>
      <span className="fl-label" id={id}>단계 기준</span>
      <div className="fl-limits">{LIMITS.map((l) => <label key={l.key}><LevelTag value={l.level} /><NumberInput value={value[l.key]} unit={meta.unit} aria-label={`${l.label} 단계 기준`} aria-describedby={`${id}-n`} aria-invalid={error ? true : undefined} onChange={(v) => onChange({ ...value, [l.key]: v })} /></label>)}</div>
      <p id={`${id}-n`} className="hint" role={error ? 'alert' : undefined}>{error ?? `${meta.kind === 'exception' ? '한 법인에서 한 달에 이 건수부터 해당 단계가 됩니다.' : `값이 이 숫자 ${meta.direction === 'high' ? '이상이면' : '이하이면'} 해당 단계가 됩니다.`}${same(value, inherited) ? '' : ` ${origin} 값은 ${say}입니다.`}`}</p>
    </div>
  );
}

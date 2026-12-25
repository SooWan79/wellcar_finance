// 왜 걸렸는지: 문제가 된 값, AI가 이상하게 본 이유, 적용된 기준
import type { AlertDetail } from '../../../core/api/contract.ts';
import { int, show, won } from '../../../core/format.ts';
import type { Fact } from '../../../core/types.ts';
import { href } from '../../lib/router.ts';
import { HBars, Kv, Sheet } from '../../ui/index.ts';
import { findsText } from '../kri/text.ts';

const factText = (f: Fact): string => (f.value == null || f.value === '' ? '없음' : f.format === 'krw' ? won(Number(f.value)) : show(f.value, f.format));

/** 기준을 어디서 고치거나 확인하는지 */
function Source({ d }: { d: AlertDetail }) {
  const a = d.alert;
  if (a.evidence.docId) return <a href={href('doc', {}, a.evidence.docId)}>올린 문서 보기</a>;
  if (a.source === 'RULE') return <a href={href('kri', {}, a.indicator_id)}>지표와 기준 보기</a>;
  return a.source === 'AI' ? <a href={href('engine')}>탐지 엔진 보기</a> : null;
}

export function Why({ d }: { d: AlertDetail }) {
  const a = d.alert;
  const factors = [...(a.evidence.factors ?? [])].sort((x, y) => y.weight - x.weight);
  const facts = a.evidence.facts.filter((f) => f.flag || (f.value != null && f.value !== ''));
  const flagged = facts.filter((f) => f.flag).length;
  const ratio = a.ref_type === 'kri' && a.source === 'RULE';
  const what = a.source === 'MANUAL' ? '사람이 살펴볼 일이라고 보고 직접 등록했습니다.' : a.source === 'DOC' ? '올린 문서에서 읽은 값과 원장에 적힌 값이 서로 달랐습니다.' : findsText(ratio ? 'metric' : 'exception', d.logic);
  return (
    <Sheet className="al-why" title={a.source === 'AI' ? `AI가 100점 만점에 ${int(a.score)}점으로 보았습니다` : flagged ? `문제가 된 값 ${int(flagged)}개` : '근거가 된 값'} sub={a.source === 'AI' ? a.indicator_name : flagged ? '빨간 밑줄을 그은 값이 기준에 걸렸습니다.' : undefined} actions={<Source d={d} />}>
      {factors.length > 0 && <div className="al-factors"><HBars label="AI가 이상하게 본 이유와 크기" format="pct" max={100} rows={factors.map((f, i) => ({ key: String(i), label: <strong>{f.label}</strong>, value: Math.round(f.weight * 100), sub: <><span>이번 값: {f.value}</span><span>평소 값: {f.normal}</span></> }))} /><p className="hint">막대는 점수에서 차지한 몫입니다.</p></div>}
      {facts.length > 0 && <Kv items={facts.map((f) => ({ label: f.label.replace('(원)', ''), value: factText(f), flag: f.flag }))} />}
      <div className="al-rule">
        <p><b>{a.source === 'MANUAL' || a.source === 'DOC' ? '등록한 까닭' : ratio ? '재는 방법' : a.source === 'AI' ? '찾는 방법' : '적용한 기준'}</b><span>{what} {d.why}</span></p>
        {d.params.length > 0 && <p><b>{ratio ? '단계' : '기준값'}</b><span className="al-params">{d.params.map((p) => <span key={p.label}>{p.label.replace(/ 단계$/, '')} <strong>{p.value}</strong></span>)}</span></p>}
      </div>
    </Sheet>
  );
}

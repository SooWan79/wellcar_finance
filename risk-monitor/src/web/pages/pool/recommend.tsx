// 추천: 업종, 나라, 고유위험으로 고른 리스크를 까닭과 함께 보이고 한꺼번에 담는다
import { useEffect, useMemo, useState } from 'react';
import type { PoolView, Recommendation } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { useAction, useApi } from '../../lib/store.ts';
import { Btn, Check, Dialog, Empty, Load } from '../../ui/index.ts';
import { pickedText } from './filter.ts';
import { processName, tellChange } from './shared.tsx';

export function Recommend({ v, open, onClose }: { v: PoolView; open: boolean; onClose: () => void }) {
  const code = v.entity.entity_code;
  const q = useApi<Recommendation[]>(open ? `/api/pool/${encodeURIComponent(code)}/recommend` : null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const rest = useMemo(() => (q.data ?? []).filter((r) => !r.inPool), [q.data]);
  // 이미 검토하고 제외한 것은 새로 권하지 않고 맨 아래에 까닭과 함께 보인다
  const [fresh, out] = [rest.filter((r) => !r.excluded), rest.filter((r) => r.excluded)];
  const must = fresh.filter((r) => r.mandatory);
  // 꼭 필요한 것과 자료만 연결하면 저절로 점검하는 것(법인카드, 지급, 전표 등)을 미리 골라 둔다
  useEffect(() => { if (open && !q.loading) setPicked(new Set(rest.filter((r) => (r.mandatory || r.auto) && !r.excluded).map((r) => r.risk.id))); }, [open, q.loading, rest]);
  const byRule = rest.filter((r) => picked.has(r.risk.id) && r.auto).length;
  const [add, busy] = useAction(async () => {
    const ids = rest.filter((r) => picked.has(r.risk.id)).map((r) => r.risk.id);
    const view = await api.post<PoolView>(`/api/pool/${encodeURIComponent(code)}/add`, { riskIds: ids, source: '추천' });
    onClose();
    tellChange(view, `${v.entity.short_name} Pool에 리스크 ${int(ids.length)}개를 담았습니다`);
  });
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  // 준비 중인 법인은 자료가 아직 없는 것이 당연해 줄마다 되풀이하지 않는다
  const why = (r: Recommendation): string => {
    const note = r.excluded && v.items.find((x) => x.risk.id === r.risk.id)?.note;
    return note ? `제외한 까닭: ${note}` : `${r.reasons.filter((x) => v.entity.status !== '준비' || !x.includes('자료를 연결해야')).join(', ')}.`;
  };
  const group = (title: string, sub: string, list: Recommendation[]) => list.length > 0 && (
    <section className="pl-rec">
      <h3>{title} <b>{int(list.length)}개</b></h3><p className="hint">{sub}</p>
      <ul>{list.map((r) => (
        <li key={r.risk.id}>
          <Check checked={picked.has(r.risk.id)} onToggle={() => toggle(r.risk.id)}>
            <span className="pl-rec-main"><strong>{r.risk.name}</strong><span>{processName(r.risk.process)}. {why(r)}</span></span>
          </Check>
          <span className="num pl-rec-score" title="추천 점수">{r.score}점</span>
        </li>
      ))}</ul>
    </section>
  );
  return (
    <Dialog open={open} size="lg" busy={busy} onClose={onClose} title={`${v.entity.short_name}에 맞는 리스크를 골랐습니다`} sub="업종, 나라, 고유위험, 바로 점검할 수 있는지를 따져 100점 만점으로 매겼습니다."
      foot={rest.length ? <><span className="pl-picked">{picked.size ? `${int(picked.size)}개를 골랐습니다. ${pickedText(byRule, picked.size - byRule)}` : '담을 리스크를 골라 주세요.'}</span><Btn disabled={busy} onClick={onClose}>그만두기</Btn><Btn kind="primary" busy={busy} disabled={!picked.size} onClick={() => void add()}>{picked.size ? `${int(picked.size)}개 담기` : '담기'}</Btn></> : undefined}>
      <Load q={q} lines={8}>{() => (
        <div className="stack">
          {fresh.length ? <div className="row">
            {must.length > 0 && <Btn size="sm" onClick={() => setPicked(new Set(must.map((r) => r.risk.id)))}>꼭 필요한 것만 고르기</Btn>}
            <Btn size="sm" onClick={() => setPicked(new Set(fresh.map((r) => r.risk.id)))}>모두 고르기</Btn>
            {picked.size > 0 && <Btn size="sm" kind="quiet" onClick={() => setPicked(new Set())}>고르기 풀기</Btn>}
          </div> : <Empty icon="check" title="추천할 리스크를 이미 모두 담았습니다" action={!out.length && <Btn onClick={onClose}>닫기</Btn>} />}
          {group('꼭 필요한 것', '이 법인의 업종과 나라에 해당하고 고유위험이 16점 이상인 리스크입니다.', must)}
          {group('저절로 점검하는 것', '지표나 AI 탐지기가 이어져 있어 자료를 연결하면 날마다 점검합니다. 법인카드와 지급 점검이 여기에 있습니다.', fresh.filter((r) => !r.mandatory && r.auto))}
          {group('사람이 평가하는 것', '이어진 지표가 없어 담당자가 직접 살펴보고 점수를 매기는 리스크입니다.', fresh.filter((r) => !r.mandatory && !r.auto))}
          {group('앞서 제외한 것', '이 회사에 맞지 않아 뺀 리스크입니다. 사정이 달라졌으면 다시 고를 수 있습니다.', out)}
        </div>
      )}</Load>
    </Dialog>
  );
}

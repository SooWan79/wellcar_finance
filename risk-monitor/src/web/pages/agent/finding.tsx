// 발견 하나: 심각도, 금액, 설명, 바로 아래에 근거 차트, 관련 알림
import { useEffect, useState } from 'react';
import type { AgentEvidence, AgentFinding, AlertDetail, AlertItem } from '../../../core/api/contract.ts';
import { int, won } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { usePhone } from '../../lib/store.ts';
import { Btn, Fold, Sev, Sheet, Skeleton } from '../../ui/index.ts';
import { AlertLines } from '../../views/alerts.tsx';
import { ResultView } from '../../views/result.tsx';
import { drawable, withAlerts } from './text.tsx';
import type { Placed } from './text.tsx';

export function Proof({ e }: { e: AgentEvidence }) {
  const phone = usePhone();
  return <ResultView data={e.data} title={e.title} height={!drawable(e) ? 190 : e.data.chart!.type === 'scatter' ? 170 : phone ? 210 : 260} />;
}

const FIRST = 3;
/** 보고서에는 번호만 남아 있어 제목과 지금 상태는 그때그때 읽는다 */
function Related({ ids }: { ids: string[] }) {
  const [all, setAll] = useState(false);
  const [list, setList] = useState<AlertItem[] | null>(null);
  const want = (all ? ids : ids.slice(0, FIRST)).join(',');
  useEffect(() => {
    const ac = new AbortController();
    // 지워졌거나 볼 수 없는 알림은 뺀다
    void Promise.all(want.split(',').map((id) => api.get<AlertDetail>(`/api/alerts/${id}`, ac.signal).then((d) => d.alert as AlertItem, () => null)))
      .then((r) => { if (!ac.signal.aborted) setList(r.filter((a): a is AlertItem => !!a)); });
    return () => ac.abort();
  }, [want]);
  return (
    <div className="ag-related">
      <h3>관련 알림 {int(ids.length)}건</h3>
      {list ? <AlertLines list={list} status empty="지금 볼 수 있는 관련 알림이 없습니다." /> : <Skeleton lines={2} />}
      {!all && ids.length > FIRST && <Btn size="sm" kind="quiet" onClick={() => setAll(true)}>나머지 {int(ids.length - FIRST)}건도 보기</Btn>}
    </div>
  );
}

export function Finding({ f, proof }: { f: AgentFinding; proof: Placed }) {
  return (
    <Sheet className="ag-finding">
      <header><Sev value={f.severity} big /><h2>{f.title}</h2>{f.amount_krw != null && <strong className="num">{won(f.amount_krw)}</strong>}</header>
      <p className="ag-detail">{withAlerts(f.detail)}</p>
      {proof.main && <div className="ag-proof"><h3>{proof.main.title}</h3><Proof e={proof.main} /></div>}
      {f.alertIds.length > 0 && <Related ids={f.alertIds} />}
      {proof.rest.length > 0 && <div className="ag-more"><h3>다른 근거</h3>{proof.rest.map((e) => <Fold key={e.id} title={e.title}><Proof e={e} /></Fold>)}</div>}
    </Sheet>
  );
}

// 탐지 성능. 가상 자료는 심어 둔 정답과, 실제 자료는 담당자의 판단과 견준다.
import type { Performance, PerformanceRow } from '../../../core/api/contract.ts';
import { int, pct } from '../../../core/format.ts';
import { href } from '../../lib/router.ts';
import { useScoped, useSession } from '../../lib/session.tsx';
import { Empty, Fold, Load, Sheet, Table } from '../../ui/index.ts';

const total = (rows: PerformanceRow[], f: 'planted' | 'found' | 'extra' | 'related'): number => rows.reduce((a, r) => a + (r[f] ?? 0), 0);
/** 다 찾지 못했는데 반올림으로 100%가 되지 않게 한다 */
const rate = (a: number, b: number): string => (b ? pct(a < b ? Math.min(99.9, (a / b) * 100) : 100) : '-');

function Rows({ rows, truth, label }: { rows: PerformanceRow[]; truth: boolean; label: string }) {
  return (
    <Table label={label} rows={rows} rowKey={(r) => r.id} cols={[
      { key: 'name', label: '이름', phone: 'title', wrap: true, render: (r) => (r.id.startsWith('sum') ? r.name : r.kind === 'RULE' ? <a href={href('kri', {}, r.id)}>{r.name}</a> : <a href={href('engine', { detector: r.id })}>{r.name}</a>) },
      { key: 'found', label: truth ? '찾은 정답' : '정탐', align: 'right', render: (r) => <span>{truth && <span className="muted">{int(r.planted)}건 중 </span>}<strong>{int(r.found)}건</strong></span> },
      { key: 'rate', label: truth ? '찾은 비율' : '정탐 비율', align: 'right', phone: 'side', render: (r) => rate(r.found, truth ? r.planted : r.found + r.extra) },
      { key: 'extra', label: truth ? '정답에 없는 알림' : '오탐', align: 'right', wrap: true, render: (r) => (r.extra ? <span>{int(r.extra)}건{truth && !!r.related && <small className="eg-related">{int(r.related)}건은 정답과 같은 거래</small>}</span> : <span className="muted">없음</span>) },
    ]} />
  );
}

function Result({ p }: { p: Performance }) {
  const { scope, scopeLabel } = useSession();
  const truth = p.basis === 'truth';
  const [rule, ai] = [p.rows.filter((r) => r.kind === 'RULE'), p.rows.filter((r) => r.kind === 'AI')];
  const judged = p.confirmed + p.dismissed;
  const extra = total(p.rows, 'extra');
  const miss = p.planted - p.found;
  if (!p.rows.length) return <Sheet><Empty icon="chart" title={truth ? '이 범위에는 심어 둔 정답이 없습니다' : '아직 성능을 잴 자료가 없습니다'}>{truth ? '다른 법인을 고르거나 그룹 전체로 보세요.' : '담당자가 알림을 정탐이나 오탐으로 닫으면 여기에 결과가 쌓입니다.'}</Empty></Sheet>;
  const sum = (id: string, name: string, kind: 'RULE' | 'AI', rows: PerformanceRow[]): PerformanceRow => ({ id: `sum-${id}`, name, kind, planted: total(rows, 'planted'), found: total(rows, 'found'), extra: total(rows, 'extra'), related: total(rows, 'related') });
  // 놓친 것과 더 찾은 것이 있는 줄부터 보여 준다
  const order = (a: PerformanceRow, b: PerformanceRow): number => (b.planted - b.found) - (a.planted - a.found) || b.extra - a.extra || b.planted - a.planted;
  const where = scope === 'ALL' ? '' : `${scopeLabel}에서 `;
  return (
    <div className="stack">
      <section className="sheet eg-score">
        <h2>{truth ? (miss ? `${where}가상 자료에 심어 둔 ${int(p.planted)}건 가운데 ${int(p.found)}건을 찾고 ${int(miss)}건을 놓쳤습니다` : `${where}가상 자료에 심어 둔 ${int(p.planted)}건을 모두 찾았고, 정답에 없는 알림도 ${int(extra)}건 만들었습니다`)
          : judged ? `${where}담당자가 판단한 ${int(judged)}건 가운데 ${int(p.confirmed)}건이 실제 문제였습니다` : `${where}아직 담당자가 판단한 알림이 없습니다`}</h2>
        <p>{truth ? '지표가 찾는 유형에 맞춰 만든 자료에서 잰 값입니다. 실제 회사 자료에서는 찾는 비율이 이보다 낮을 수 있습니다.' : '최근 90일 동안 정탐(문제가 맞음)이나 오탐(문제가 아님)으로 닫은 알림으로 잰 값입니다. 아무도 찾지 못한 건은 알 수 없습니다.'}</p>
        <Rows truth={truth} label="탐지 방법별 성능" rows={[...(rule.length ? [sum('rule', 'Rule 지표', 'RULE', rule)] : []), ...(ai.length ? [sum('ai', 'AI 탐지기', 'AI', ai)] : [])]} />
      </section>
      <div className="eg-cols">
        <div className="stack">
          {ai.length > 0 && <Sheet className="eg-ai" title={truth ? p.aiOnlyFound === p.aiOnlyPlanted ? `규칙으로는 못 잡는 ${int(p.aiOnlyPlanted)}건을 AI가 모두 찾았습니다` : `규칙으로는 못 잡는 ${int(p.aiOnlyPlanted)}건 가운데 AI가 ${int(p.aiOnlyFound)}건을 찾았습니다` : `규칙에 걸리지 않고 AI만 찾은 문제가 ${int(p.aiOnlyFound)}건입니다`}><Rows truth={truth} label="AI 탐지기별 성능" rows={[...ai].sort(order)} /></Sheet>}
          {rule.length > 0 && <Sheet className="eg-fold"><Fold title="Rule 지표별로 보기" count={rule.length}><Rows truth={truth} label="Rule 지표별 성능" rows={[...rule].sort(order)} /></Fold></Sheet>}
        </div>
        <div className="stack">
          <Sheet title={p.missed.length ? `놓친 것이 ${int(p.missed.length)}건 있습니다` : '놓친 것으로 확인된 건이 없습니다'} sub={!p.missed.length ? (truth ? '정답 목록에 적힌 건은 모두 알림으로 만들어졌습니다.' : '사람이 먼저 찾아 등록한 문제 가운데 지표가 지나친 건이 없습니다.') : undefined}>
            {p.missed.length > 0 && <ul className="eg-missed">{p.missed.slice(0, 20).map((m, i) => <li key={i}><strong>{m.label}</strong><small>{m.short_name}, {m.name}</small></li>)}</ul>}
            {p.missed.length > 20 && <p className="hint">{int(p.missed.length)}건 가운데 20건만 보였습니다.</p>}
          </Sheet>
          {truth && judged > 0 && <Sheet title={`담당자가 판단한 ${int(judged)}건 가운데 ${int(p.confirmed)}건이 실제 문제였습니다`} sub={`최근 90일 동안 닫은 알림입니다. ${int(p.dismissed)}건은 문제가 아니라고 판단했습니다. 담당자의 판단도 가상 자료입니다.`} />}
          {!!p.method?.length && <Sheet title="이렇게 쟀습니다"><ul className="eg-method">{p.method.map((m) => <li key={m}>{m}</li>)}</ul></Sheet>}
        </div>
      </div>
    </div>
  );
}
export function PerformanceTab() {
  const q = useScoped<Performance>('/api/detectors/performance');
  return <Load q={q} lines={9}>{(p) => <Result p={p} />}</Load>;
}

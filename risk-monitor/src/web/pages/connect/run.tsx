// 수집 한 번의 결과: 받은 표와 적재 점검
import { useState } from 'react';
import type { LoadCheck, SyncRun, SyncTable, TableMapping } from '../../../core/api/contract.ts';
import { dateTimeKo, int } from '../../../core/format.ts';
import { useSession } from '../../lib/session.tsx';
import { Btn, Dialog, Health, Notice, Sheet, Table, cx } from '../../ui/index.ts';
import type { Col } from '../../ui/index.ts';
import { TARGETS, checkText, countChecks, tookText, targetOf } from './data.ts';

const RANK = { 실패: 0, 주의: 1, 통과: 2 } as const;
export function Checks({ list, showTable }: { list: LoadCheck[]; showTable?: boolean }) {
  return <ul className="cn-checks">{[...list].sort((a, b) => RANK[a.status] - RANK[b.status]).map((c, i) => <li key={i}><Health value={c.status} /><span><strong>{showTable && `${c.label}, `}{c.name}</strong><span>{c.detail}</span></span></li>)}</ul>;
}
const worst = (list: LoadCheck[]): LoadCheck['status'] => (list.some((c) => c.status === '실패') ? '실패' : list.some((c) => c.status === '주의') ? '주의' : '통과');
const PAGE = 12;

/** 수집을 한 번도 안 했으면 run이 없고, 맞춰 둔 표만 보인다 */
export function RunSheet({ run, mappings, actions, onMap }: { run: SyncRun | null; mappings: TableMapping[]; actions?: React.ReactNode; onMap?: (target: string) => void }) {
  const { session } = useSession();
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const source = new Map(mappings.map((m) => [m.target, m.source]));
  const rows: SyncTable[] = run ? run.tables : mappings.filter((m) => m.enabled).map((m) => ({ target: m.target, label: targetOf(m).label, read: 0, written: 0, skipped: 0, ms: 0, error: null }));
  const of = (t: SyncTable) => run?.checks.filter((c) => c.table === t.target) ?? [];
  const sorted = [...rows].sort((a, b) => (of(a).length || a.error ? RANK[a.error ? '실패' : worst(of(a))] : 3) - (of(b).length || b.error ? RANK[b.error ? '실패' : worst(of(b))] : 3));
  const look = run?.checks.filter((c) => c.status !== '통과') ?? [];
  const n = countChecks(look);
  // 합계 줄이나 다른 회사의 자료를 뺀 것은 잘못이 아니라서 빨갛게 적지 않는다
  const lost = (t: SyncTable) => of(t).some((c) => (c.name === '필수 값' || c.name === '열쇠 중복') && c.status !== '통과');
  const cols: Col<SyncTable>[] = [
    { key: 'label', label: '들어간 표', phone: 'title', render: (t) => <strong className="cn-strong">{t.label}</strong> },
    { key: 'source', label: '원천 표', render: (t) => <span className="clip cn-src">{source.get(t.target) ?? '지금은 받지 않음'}</span> },
    ...(run ? [
      { key: 'read', label: '읽은 행', align: 'right', render: (t) => int(t.read) }, { key: 'written', label: '넣은 행', align: 'right', render: (t) => <b>{int(t.written)}</b> },
      { key: 'skipped', label: '건너뜀', align: 'right', phone: 'hide', render: (t) => (t.skipped ? <span className={cx(lost(t) && 'red')}>{int(t.skipped)}</span> : <span className="muted">없음</span>) },
      { key: 'check', label: '점검', phone: 'side', render: (t) => (t.error ? <Health value="실패" /> : of(t).length ? <Health value={worst(of(t))} /> : <span className="muted">기록 없음</span>) },
    ] as Col<SyncTable>[] : []),
  ];
  const at = open ? rows.find((t) => t.target === open) : undefined;
  return (
    <Sheet title={run ? (run.tables.length ? `표 ${int(run.tables.length)}개에서 ${int(run.tables.reduce((a, t) => a + t.written, 0))}행을 받았습니다` : '받은 자료가 없습니다') : `표 ${int(rows.length)}개를 받도록 맞춰 두었습니다`}
      sub={run ? `${dateTimeKo(run.started_at, session.today)}에 시작해 ${tookText(run.started_at, run.finished_at)}${run.tables.length ? ` ${checkText(run.checks)}` : ''}` : '첫 수집을 하면 표마다 몇 행이 들어왔고 맞게 들어왔는지 여기에 나옵니다.'} actions={actions}>
      <div className="stack">
        {run?.error && <Notice tone="bad">{run.error}</Notice>}
        {look.length > 0 && <div className="cn-warned"><Checks list={look.slice(0, 6)} showTable /><p className="hint">{n.bad > 0 ? '실패가 있으면 새 자료를 넣지 않고 기존 자료를 그대로 둡니다.' : '주의는 자료를 넣었지만 한 번 확인할 것이 있다는 뜻입니다.'}{look.length > 6 && ` 그 밖의 ${int(look.length - 6)}가지는 표를 눌러 보세요.`}</p></div>}
        {rows.length > 0 && <div><Table label="받은 표" rows={all ? sorted : sorted.slice(0, PAGE)} rowKey={(t) => t.target} cols={cols} onRow={run ? (t) => setOpen(t.target) : undefined} />{rows.length > PAGE && <Btn size="sm" kind="quiet" className="cn-more" onClick={() => setAll(!all)}>{all ? '줄여 보기' : `표 ${int(rows.length)}개 모두 보기`}</Btn>}</div>}
      </div>
      <Dialog side open={!!at} onClose={() => setOpen(null)} title={at?.label ?? ''} sub={at && `${int(at.read)}행을 읽어 ${int(at.written)}행을 넣었습니다.${at.skipped ? ` ${int(at.skipped)}행은 건너뛰었습니다.` : ''}`} foot={at && onMap && source.has(at.target) ? <Btn icon="edit" onClick={() => onMap(at.target)}>이 표의 열 맞추기 보기</Btn> : undefined}>
        {at?.error && <Notice tone="bad">{at.error}</Notice>}
        {at && (of(at).length ? <Checks list={of(at)} /> : <p className="none">이때의 점검 결과는 남아 있지 않습니다. 지금 수집하면 새로 점검합니다.</p>)}
        {at && <p className="hint">{TARGETS.find((t) => t.name === at.target)?.desc}</p>}
      </Dialog>
    </Sheet>
  );
}

export function History({ runs, now, onPick }: { runs: SyncRun[]; now: string | null; onPick: (id: string) => void }) {
  const { session } = useSession();
  return (
    <Sheet title="수집 이력">
      {runs.length ? <ul className="cn-runs">{runs.map((r) => (
        <li key={r.id}><button type="button" aria-current={now === r.id || undefined} className={cx(now === r.id && 'on')} onClick={() => onPick(r.id)}><Health value={r.status === '수집중' ? '수집중' : r.status} /><span>{dateTimeKo(r.started_at, session.today)}</span><small>{r.tables.length ? `${int(r.tables.reduce((n, t) => n + t.written, 0))}행` : '받지 못함'}</small></button></li>
      ))}</ul> : <p className="none">아직 수집한 적이 없습니다.</p>}
    </Sheet>
  );
}

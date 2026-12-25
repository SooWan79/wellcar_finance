// 라이브러리와 Pool 화면이 함께 쓰는 조각: 점수 표시, 옆 창 여닫기, 바꾼 뒤 알리기
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { PoolChange, PoolIndicator, PoolView, Ref } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';
import { CHAIN_NAME, INDUSTRY_NAME, PROCESS_NAME } from '../../../core/library/axes.ts';
import { LEVEL_LABEL } from '../../../core/types.ts';
import type { Level, LibraryRisk, RiskControl } from '../../../core/types.ts';
import { currentRoute, goTo, href, patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, store, toast } from '../../lib/store.ts';
import { Btn, Dialog, LevelTag, Tag, cx } from '../../ui/index.ts';
import { RunDialog } from '../../views/run.tsx';

/** 이름 목록에 쓰는 가운뎃점을 문장에 맞게 쉼표로 바꾼다 */
export const plain = (s: string): string => s.replace(/·/g, ', ');
export const processName = (c: LibraryRisk['process']): string => plain(PROCESS_NAME[c]);
export const chainName = (c: LibraryRisk['chains'][number]): string => plain(CHAIN_NAME[c]);
export const industryName = (c: LibraryRisk['industries'][number]): string => plain(INDUSTRY_NAME[c]);

// services/pool.ts의 BANDS와 같다. 그 파일은 탐지 엔진 전체를 끌고 와서 화면에서 바로 부르지 않는다
export const BANDS: [min: number, level: Level][] = [[16, 3], [10, 2], [5, 1], [1, 0]];
export const levelOf = (score: number): Level => BANDS.find(([min]) => score >= min)?.[1] ?? 0;
export function ScoreTag({ score }: { score: number }) {
  const level = levelOf(score);
  return <LevelTag value={level}>{LEVEL_LABEL[level]} {score}점</LevelTag>;
}

/** 옆 창을 주소에 둔다. 뒤로 가기로 닫히고, 닫으면 목록의 조건과 자리가 그대로다 */
export function usePanel(key = 'risk'): { value: string | null; open: (v: string) => void; close: () => void } {
  const { q } = useRoute();
  const value = q.get(key);
  const pushed = useRef(false);
  useEffect(() => { if (!value) pushed.current = false; }, [value]);
  return {
    value,
    open: (v) => { const r = currentRoute(); pushed.current = true; goTo(href(r.page, { ...Object.fromEntries(r.q), [key]: v }, r.id ?? undefined)); },
    close: () => { if (pushed.current) { pushed.current = false; history.back(); } else patchQuery({ [key]: null }); },
  };
}

// ───────────── 바꾼 뒤 알리기 ─────────────
interface Told { code: string; title: string; change: PoolChange }
const told = store<Told | null>(null);
/** Pool을 바꾼 답을 받아 화면을 새로 읽게 하고, 켜지거나 꺼진 지표가 있으면 창으로, 없으면 띠로 알린다 */
export function tellChange(view: PoolView, title: string): void {
  refreshAll();
  const c = view.change;
  if (c && (c.on.length || c.off.length)) told.set({ code: view.entity.entity_code, title, change: c }); else toast(`${title}.`);
}
const names = (list: Ref[]): string => list.slice(0, 5).map((x) => x.name).join(', ') + (list.length > 5 ? ` 외 ${int(list.length - 5)}개` : '');
export function ChangeHost() {
  const t = told.use();
  const { can, nameOf } = useSession();
  const [run, setRun] = useState<{ code: string; why: string } | null>(null);
  const close = () => told.set(null);
  const start = () => { if (!t) return; setRun({ code: t.code, why: `방금 바꾼 Pool에 맞춰 ${nameOf(t.code)}의 지표를 지금 자료로 돌립니다. 이미 처리한 알림은 그대로 둡니다.` }); close(); };
  return (
    <>
      <Dialog open={!!t} onClose={close} size="sm" title={t?.title ?? ''} foot={<><Btn onClick={close}>{can('run') ? '나중에' : '닫기'}</Btn>{can('run') && <Btn kind="primary" icon="play" onClick={start}>지금 점검</Btn>}</>}>
        {t && (
          <div className="pl-told stack-s">
            {t.change.on.length > 0 && <p><strong>지표 {int(t.change.on.length)}개가 다음 점검부터 켜집니다.</strong><span>{names(t.change.on)}</span></p>}
            {t.change.off.length > 0 && <p><strong>지표 {int(t.change.off.length)}개가 다음 점검부터 꺼집니다.</strong><span>{names(t.change.off)}</span></p>}
            <p className="muted">{can('run') ? '지금 점검하면 바로 알림에 반영됩니다.' : '다음 정기 점검에서 알림에 반영됩니다. 더 빨리 확인해야 하면 그룹 리스크관리실에 점검을 요청해 주세요.'}</p>
          </div>
        )}
      </Dialog>
      <RunDialog open={!!run} onClose={() => setRun(null)} codes={run ? [run.code] : undefined} why={run?.why} />
    </>
  );
}

// ───────────── 리스크 설명 ─────────────
export function Part({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return <section className={cx('pl-part', className)}><h3>{title}</h3>{children}</section>;
}
export const Lines = ({ list, none }: { list: string[]; none?: string }) => (list.length ? <ul className="pl-lines">{list.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="muted">{none}</p>);
export function Controls({ list }: { list: RiskControl[] }) {
  if (!list.length) return <p className="muted">등록한 통제가 없습니다.</p>;
  return <ul className="pl-controls">{list.map((c) => <li key={c.name}><span>{c.name}</span><Tag>{c.type}, {c.method}</Tag></li>)}</ul>;
}
/** 지표는 지표 화면으로, AI 탐지기는 탐지 엔진으로 간다 */
export const signalHref = (id: string, kind: 'RULE' | 'AI'): string => (kind === 'AI' ? href('engine', {}, id) : href('kri', {}, id));

/** 1~5점을 고르는 줄과 그 점수의 뜻. 뜻은 엑셀 통제기술서의 작성 안내와 같다 */
const LIKELY = ['5년에 한 번도 일어나기 어렵습니다.', '몇 년에 한 번 일어날 수 있습니다.', '1년에 한 번쯤 일어날 수 있습니다.', '1년에 여러 번 일어날 수 있습니다.', '거의 달마다 일어날 수 있습니다.'];
const IMPACT = ['업무에 거의 지장이 없습니다.', '한 부서 안에서 해결할 수 있습니다.', '법인의 손익이나 일정에 영향을 줍니다.', '법인의 재무제표나 대외 신뢰에 큰 영향을 줍니다.', '그룹 전체의 손실, 제재, 인명 피해로 이어질 수 있습니다.'];
export function ScorePick({ kind, value, onPick }: { kind: 'likelihood' | 'impact'; value: number; onPick: (v: number) => void }) {
  const label = kind === 'likelihood' ? '발생가능성' : '영향';
  return (
    <div className="pl-score" role="radiogroup" aria-label={label}>
      <span>{label}</span>
      <div>{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={value === n} tabIndex={value === n ? 0 : -1} onClick={() => onPick(n)} onKeyDown={(e) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        const next = n + d;
        if (!d || next < 1 || next > 5) return;
        e.preventDefault();
        onPick(next);
        (e.currentTarget.parentElement?.children[next - 1] as HTMLElement | undefined)?.focus();
      }}>{n}</button>)}</div>
      <p className="hint">{(kind === 'likelihood' ? LIKELY : IMPACT)[value - 1]}</p>
    </div>
  );
}
/** "'가'와 '나' 등 3건" 대신 문장에 넣을 짧은 이름 */
/** 이 회사에서 지금 도는 지표인지. 돌지 않는 지표의 '정상'은 아직 보지 않았다는 뜻이라 단계를 보이지 않는다 */
export const running = (i: PoolIndicator): boolean => i.ready && i.enabled;
export const Stopped = ({ i }: { i: PoolIndicator }) => <Tag>{i.ready ? '꺼짐' : '자료 없음'}</Tag>;

// 법인과 업무 프로세스를 엮은 위험도 표. 칸을 누르면 그 법인과 프로세스의 알림으로 간다.
import { Fragment, useRef, useState } from 'react';
import type { HeatCell, HeatRow } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';
import { PROCESSES } from '../../../core/library/axes.ts';
import { LEVEL_LABEL } from '../../../core/types.ts';
import type { ProcessCode } from '../../../core/types.ts';
import { go, href } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { useEdges, usePhone } from '../../lib/store.ts';
import { LinkBtn, Sheet } from '../../ui/index.ts';
import { nextOf } from '../entities/data.ts';
import { useNext, useWaiting } from '../entities/start.tsx';

/** 한 주 사이에 이만큼 오르면 칸 모서리에 표시한다 */
const JUMP = 10;
interface At { row: HeatRow; code: ProcessCode | null; cell: HeatCell; x: number; y: number }

const openAlerts = (entity: string, process: ProcessCode | null): void => go('alerts', { status: 'open', entity, process });
const say = (r: HeatRow, name: string, c: HeatCell): string => `${r.entity.short_name} ${name}, 위험도 ${c.score}점 ${LEVEL_LABEL[c.level]}, 미해결 ${c.open}건`;

function Cell({ row, code, name, cell, over }: { row: HeatRow; code: ProcessCode | null; name: string; cell: HeatCell | undefined; over: (a: At | null) => void }) {
  if (!cell) {
    const why = code && row.empty?.includes(code) ? '점검할 자료가 아직 들어오지 않았습니다' : '이 법인의 리스크 Pool에 담긴 지표가 없습니다';
    return <td className="bd-off" title={why}><span role="img" aria-label={`${row.entity.short_name} ${name}, 점검하지 않음. ${why}`} /></td>;
  }
  const point = (el: HTMLElement) => { const box = el.closest('.bd-heat')!.getBoundingClientRect(); const r = el.getBoundingClientRect(); over({ row, code, cell, x: r.left - box.left + r.width / 2, y: r.bottom - box.top + 5 }); };
  return (
    <td className={code ? undefined : 'bd-total'}>
      <button type="button" className={`lv-${cell.level}`} tabIndex={cell.open ? 0 : -1} aria-label={say(row, name, cell)} onPointerEnter={(e) => point(e.currentTarget)} onFocus={(e) => point(e.currentTarget)} onBlur={() => over(null)} onClick={() => openAlerts(row.entity.entity_code, code)}>
        {cell.score > 0 ? cell.score : ''}{cell.score - cell.prev >= JUMP && <i aria-hidden="true" />}
      </button>
    </td>
  );
}

/** 법인 하나만 볼 때는 프로세스를 줄로 세운다 */
function One({ row }: { row: HeatRow }) {
  const { can } = useSession();
  const list = PROCESSES.filter((p) => row.cells[p.code]).map((p) => ({ ...p, cell: row.cells[p.code]! })).sort((a, b) => b.cell.score - a.cell.score);
  const wait = PROCESSES.filter((p) => row.empty?.includes(p.code)).map((p) => p.name);
  return (
    <>
    <ul className="bd-one">{list.map(({ code, name, desc, cell }) => (
      <li key={code}><button type="button" onClick={() => openAlerts(row.entity.entity_code, code)}>
        <b className={`lv-${cell.level}`}>{cell.score}</b><span><strong>{name}</strong><small>{desc}</small></span>
        <span className="bd-one-side">{cell.open ? `미해결 ${int(cell.open)}건` : '미해결 없음'}<small>{cell.score === cell.prev ? '지난주와 같음' : `지난주보다 ${Math.abs(cell.score - cell.prev)}점 ${cell.score > cell.prev ? '오름' : '내림'}`}</small></span>
      </button></li>
    ))}</ul>
    {wait.length > 0 && <p className="bd-nodata">자료가 아직 들어오지 않아 점검하지 않는 업무: {wait.join(', ')}. <a href={href('connect')}>{can('connector.edit') ? '자료 연결하기' : '데이터 연결 보기'}</a></p>}
    </>
  );
}

export function Heat({ rows }: { rows: HeatRow[] }) {
  const { setScope, can } = useSession();
  const waiting = useWaiting(rows.map((r) => r.entity.entity_code));
  const next = (code: string) => { const e = waiting.find((x) => x.entity_code === code); const n = e && nextOf(e, can); return n && <a href={n.href}>{n.label}</a>; };
  const [tip, setTip] = useState<At | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  useEdges(scroll, rows.length);
  const phone = usePhone();
  const live = rows.filter((r) => r.entity.status === '운영');
  if (rows.length === 1) return <Sheet title={`${rows[0].entity.short_name}의 업무 프로세스별 위험도`} sub="아직 닫지 않은 알림의 심각도와 지난 날짜로 매긴 점수(100점 만점)입니다.">{live.length ? <One row={rows[0]} /> : <Waiting row={rows[0]} />}</Sheet>;
  const groups = [{ name: '지주회사와 국내 계열사', rows: rows.filter((r) => r.entity.entity_type !== 'OVERSEAS') }, { name: '해외법인', rows: rows.filter((r) => r.entity.entity_type === 'OVERSEAS') }].filter((g) => g.rows.length);
  const high = live.filter((r) => r.total.level === 3).length;
  const title = high ? `법인 ${int(live.length)}곳 가운데 ${int(high)}곳이 위험 단계입니다`
    : live.length ? `법인 ${int(live.length)}곳의 업무 프로세스별 위험도`
    : rows.some((r) => r.entity.status === '준비') ? '아직 점검을 시작한 법인이 없습니다' : '점검할 법인이 없습니다';
  return (
    <Sheet title={title} sub={live.length ? '아직 닫지 않은 알림의 심각도와 지난 날짜로 매긴 점수(100점 만점)입니다. 전체 점수는 그 법인에서 가장 높은 업무의 점수입니다.' : '법인의 운영을 시작해 첫 점검을 마치면 업무마다 위험도가 나옵니다.'}>
      <div className="bd-heat" ref={box} onPointerLeave={() => setTip(null)}>
        <div className="bd-scroll" ref={scroll}>
          <table aria-label="법인별, 업무 프로세스별 위험도">
            <thead><tr><td />{PROCESSES.map((p) => <th key={p.code} scope="col" title={`${p.name}: ${p.desc}`}>{p.short}</th>)}<th scope="col" className="bd-total">전체</th></tr></thead>
            <tbody>{groups.map((g) => (
              <Fragment key={g.name}>
                {groups.length > 1 && <tr className="bd-group"><th colSpan={PROCESSES.length + 2} scope="rowgroup"><span>{g.name}</span></th></tr>}
                {g.rows.map((r) => (
                  <tr key={r.entity.entity_code}>
                    <th scope="row"><button type="button" onClick={() => setScope(r.entity.entity_code)} title={`${r.entity.entity_name}만 보기`}>{r.entity.short_name}</button></th>
                    {r.entity.status === '운영'
                      ? <>{PROCESSES.map((p) => <Cell key={p.code} row={r} code={p.code} name={p.name} cell={r.cells[p.code]} over={setTip} />)}<Cell row={r} code={null} name="전체" cell={r.total} over={setTip} /></>
                      : <td colSpan={PROCESSES.length + 1} className="bd-ready"><span>{phone ? (r.entity.status === '준비' ? '준비 중' : '운영을 멈춤') : r.entity.status === '준비' ? '점검을 준비하고 있습니다.' : '운영을 멈춘 법인입니다.'} {next(r.entity.entity_code)}</span></td>}
                  </tr>
                ))}
              </Fragment>
            ))}</tbody>
          </table>
        </div>
        {tip && (
          <div className="tip" style={{ top: tip.y, ...(tip.x > (box.current?.clientWidth ?? 0) / 2 ? { right: (box.current?.clientWidth ?? 0) - tip.x - 24 } : { left: tip.x - 24 }) }}>
            <strong>{tip.row.entity.short_name} {tip.code ? PROCESSES.find((p) => p.code === tip.code)?.name : '전체'}</strong>
            <p><b>{tip.cell.score}점</b>{LEVEL_LABEL[tip.cell.level]}</p><p><b>{int(tip.cell.open)}건</b>미해결 알림</p><p><b>{tip.cell.prev}점</b>지난주 같은 날</p>
          </div>
        )}
      </div>
      <ul className="bd-key">
        <li><i className="lv-0" />정상</li><li><i className="lv-1" />주의 20점부터</li><li><i className="lv-2" />경고 45점부터</li><li><i className="lv-3" />위험 70점부터</li><li><i className="bd-up" />한 주 사이 {JUMP}점 넘게 오름</li><li><i className="bd-off" />점검하지 않음</li>
      </ul>
    </Sheet>
  );
}
function Waiting({ row }: { row: HeatRow }) {
  const next = useNext(row.entity.entity_code);
  return <div className="empty"><strong>{row.entity.status === '준비' ? '아직 점검을 시작하지 않은 법인입니다' : '운영을 멈춘 법인입니다'}</strong>{next && <><p>{next.text}</p><LinkBtn href={next.href}>{next.label}</LinkBtn></>}</div>;
}

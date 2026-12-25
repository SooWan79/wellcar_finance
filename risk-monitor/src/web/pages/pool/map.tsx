// 발생가능성 × 영향 지도. 칸의 색은 점수의 단계이고 숫자는 그 자리에 있는 리스크 수다.
import type { PoolItem } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';
import { LEVEL_LABEL } from '../../../core/types.ts';
import { patchQuery } from '../../lib/router.ts';
import { Segment, Sheet, cx } from '../../ui/index.ts';
import { spot } from './filter.ts';
import type { Filter } from './filter.ts';
import { BANDS, poolLevel } from '../../../core/pool/bands.ts';

const FIVE = [5, 4, 3, 2, 1];
export function RiskMap({ items, f, onPicked }: { items: PoolItem[]; f: Filter; onPicked: () => void }) {
  const at = new Map<string, number>();
  for (const x of items) { const k = spot(x, f.view).join('x'); at.set(k, (at.get(k) ?? 0) + 1); }
  const up = items.filter((x) => x.current > x.inherent).length;
  const down = items.filter((x) => x.current < x.inherent).length;
  const title = f.at ? `발생가능성 ${f.at[0]}점, 영향 ${f.at[2]}점인 리스크가 ${int(at.get(f.at) ?? 0)}개 있습니다` : f.off ? '제외한 리스크의 자리' : up ? `지표를 반영하니 ${int(up)}개의 점수가 올랐습니다` : down ? `지표를 반영하니 ${int(down)}개의 점수가 내렸습니다` : '점수로 본 리스크의 자리';
  return (
    <Sheet title={title} sub={f.at ? '아래 목록에 그 리스크만 보입니다. 다시 누르면 풀립니다.' : !f.off && up && down ? `${int(down)}개는 내렸습니다. 칸을 누르면 그 리스크만 봅니다.` : '칸을 누르면 그 리스크만 봅니다.'}
      actions={<Segment label="어느 점수로 볼지" value={f.view} onPick={(v) => patchQuery({ view: v === 'inherent' ? v : null, at: null, page: null })} options={[{ value: 'current', label: '현재 위험' }, { value: 'inherent', label: '고유위험' }]} />}>
      <table className="pl-map" aria-label="발생가능성과 영향 점수별 리스크 수">
        <tbody>{FIVE.map((l) => (
          <tr key={l}>
            {l === 5 && <td rowSpan={5} className="pl-axis"><span>발생가능성</span></td>}
            <th scope="row">{l}</th>
            {[1, 2, 3, 4, 5].map((i) => {
              const [k, n, level] = [`${l}x${i}`, at.get(`${l}x${i}`) ?? 0, poolLevel(l * i)];
              return <td key={i}><button type="button" className={cx(`lv-${level}`, !n && 'zero')} disabled={!n && f.at !== k} aria-pressed={f.at === k} aria-label={`발생가능성 ${l}점, 영향 ${i}점, ${l * i}점 ${LEVEL_LABEL[level]}, 리스크 ${n}개`} onClick={() => { patchQuery({ at: f.at === k ? null : k, page: null }); if (f.at !== k) onPicked(); }}>{n || ''}</button></td>;
            })}
          </tr>
        ))}</tbody>
        <tfoot><tr><td /><td />{[1, 2, 3, 4, 5].map((i) => <th key={i} scope="col">{i}</th>)}</tr><tr><td /><td /><td colSpan={5} className="pl-axis-x">영향</td></tr></tfoot>
      </table>
      <ul className="pl-key">{[...BANDS].reverse().map(([min, level], _, all) => <li key={level}><i className={`lv-${level}`} />{LEVEL_LABEL[level]} {level ? `${min}점부터` : `${all[1][0] - 1}점까지`}</li>)}</ul>
    </Sheet>
  );
}

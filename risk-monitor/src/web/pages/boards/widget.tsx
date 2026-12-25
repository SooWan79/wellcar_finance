// 위젯 하나: 제목, 한 줄 설명, 차트나 표, 메뉴. 틀린 위젯은 그 자리에 까닭과 고칠 방법을 보인다.
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { SqlResult, Widget } from '../../../core/api/contract.ts';
import { int, josa } from '../../../core/format.ts';
import { go, href } from '../../lib/router.ts';
import { resultSheet, saveSheets } from '../../lib/sheet.ts';
import { useSession } from '../../lib/session.tsx';
import { useAction } from '../../lib/store.ts';
import { Btn, DataGrid, Dialog, HeatGrid, Icon, LinkBtn, Menu, Skeleton, fullText, tickText } from '../../ui/index.ts';
import { ResultView, SqlText } from '../../views/result.tsx';

/** 순위에서 바로 보일 줄 수. 나란히 놓인 차트와 높이가 비슷해진다 */
const MOST = 8;
/** 질문하기에서 이 위젯을 두고 이어서 물을 첫 질문 */
const question = (w: Widget): string => `${josa(w.title, '을', '를')} ${w.title.includes('법인') ? '' : '법인별로 '}자세히 보여 주세요`;

/** 숫자 하나. 세는 값에는 단위를 붙인다 */
function Figure({ w, data }: { w: Widget; data: SqlResult }) {
  const { scope, entity } = useSession();
  const at = data.result.columns.indexOf(w.chart.y![0]);
  const [v, col] = [data.result.rows[0][at], data.columns[at]];
  const unit = /(건수|알림수)$/.test(col?.name ?? '') ? '건' : /(명수|인원)$/.test(col?.name ?? '') ? '명' : '';
  // 자료가 아직 없는 법인의 0은 '없다'가 아니라 '모른다'이다
  if (!v && entity(scope)?.status === '준비') return <p className="none">아직 자료가 들어오지 않아 숫자를 알 수 없습니다.</p>;
  return <div className="bo-num"><strong>{typeof v === 'number' ? fullText(v, col?.format ?? w.chart.format) : '-'}{typeof v === 'number' && unit}</strong>{w.note && <p>{w.note}</p>}</div>;
}
/** 교차표. 줄은 SQL이 정한 차례대로 모두 보인다(월요일부터, 법인을 묶지 않고) */
function Heat({ w, data }: { w: Widget; data: SqlResult }) {
  const at = (n?: string) => data.result.columns.indexOf(n ?? '');
  const [x, y, v] = [at(w.chart.x), at(w.chart.series), at(w.chart.y?.[0])];
  if (x < 0 || y < 0 || v < 0) return <DataGrid result={data.result} columns={data.columns} label={w.title} maxHeight={330} />;
  const text = (i: number) => [...new Set(data.result.rows.map((r) => String(r[i] ?? '-')))];
  const [rows, cols] = [text(y), text(x)];
  const cell = new Map(data.result.rows.map((r) => [`${r[y]}\u0001${r[x]}`, r[v]]));
  return <div className={rows.some((r) => r.length > 4) ? 'bo-long' : undefined}><HeatGrid label={w.title} rows={rows} cols={cols.map((c, i) => tickText(c, i))} format={data.columns[v].format} values={rows.map((r) => cols.map((c) => { const n = cell.get(`${r}\u0001${c}`); return typeof n === 'number' ? n : null; }))} /></div>;
}
/** 숫자 위젯의 설명은 숫자 아래에 적어, 나란히 놓인 숫자의 높이를 맞춘다 */
export const Title = ({ w }: { w: Pick<Widget, 'title' | 'note'> & { chart?: Widget['chart'] } }) => <div><h2>{w.title}</h2>{w.note && w.chart?.type !== 'number' && <p>{w.note}</p>}</div>;

export function Body({ w, data, table, broken, onMore }: { w: Widget; data: SqlResult | { error: string } | undefined; table?: boolean; /** 틀렸을 때 할 수 있는 일 */ broken?: ReactNode; /** 줄인 순위를 표로 모두 본다 */ onMore?: () => void }) {
  if (!data) return <Skeleton lines={w.size === 's' ? 2 : 5} />;
  if ('error' in data) return <div className="bo-bad" role="alert"><Icon name="warn" size={20} /><div><strong>이 위젯을 그리지 못했습니다</strong><p>{data.error}</p>{broken}</div></div>;
  if (!data.result.rows.length) return <p className="none">지금 고른 법인에는 보일 자료가 없습니다.</p>;
  if (!table && w.chart.type === 'number' && data.result.rows.length === 1 && w.chart.y?.length === 1) return <Figure w={w} data={data} />;
  if (!table && w.chart.type === 'heat') return <Heat w={w} data={data} />;
  if (table) return <DataGrid result={data.result} columns={data.columns} label={w.title} maxHeight={330} />;
  const all = data.result.rows;
  if (w.chart.type === 'hbar' && all.length > MOST && !w.chart.series) return (
    <div><ResultView bare data={{ ...data, result: { ...data.result, rows: all.slice(0, MOST) } }} title={w.title} chart={w.chart} />
      {onMore ? <Btn size="sm" kind="quiet" className="bo-more" onClick={onMore}>앞의 {MOST}개입니다. {int(all.length)}개 모두 보기</Btn> : <p className="hint">{int(all.length)}개 가운데 앞의 {MOST}개입니다.</p>}
    </div>
  );
  return <ResultView bare data={data} title={w.title} chart={w.chart} height={w.size === 's' ? 170 : 220} />;
}

export function WidgetView({ w, data, mine, owner, reload, onSize, onDrop }: { w: Widget; data: SqlResult | { error: string } | undefined; mine: boolean; owner: string; reload: () => void; onSize: () => void; onDrop: () => void }) {
  const [table, setTable] = useState(false);
  const [sql, setSql] = useState(false);
  const good = data && !('error' in data) ? data : null;
  const drawn = w.chart.type !== 'table' && !!good?.result.rows.length;
  const [save] = useAction(async () => { if (good) await saveSheets(w.title, [resultSheet(w.title, good)]); });
  return (
    <>
      <header>
        <Title w={w} />
        <Menu label={`${w.title} 메뉴`} size="sm" items={[
          drawn && { label: table ? '차트로 보기' : '표로 보기', icon: table ? 'chart' : 'table', run: () => setTable(!table) },
          good && good.result.rows.length > 0 && { label: '엑셀로 받기', icon: 'download', run: () => void save() },
          { label: '이어서 질문하기', icon: 'ask', run: () => go('ask', { q: question(w) }) },
          { label: 'SQL 보기', icon: 'code', run: () => setSql(true) },
          mine && { label: '크기 바꾸기', icon: 'layout', run: onSize },
          mine && { label: '빼기', icon: 'trash', danger: true, run: onDrop },
        ]} />
      </header>
      <Body w={w} data={data} table={table} onMore={() => setTable(true)} broken={<>
        <p>{mine ? '질문하기에서 같은 내용을 다시 물어 새로 담거나, 이 위젯을 뺄 수 있습니다.' : `만든 분(${owner})에게 알려 주시면 고칠 수 있습니다.`}</p>
        <div className="row"><Btn size="sm" icon="refresh" onClick={reload}>다시 읽기</Btn><LinkBtn size="sm" href={href('ask', { q: question(w) })}>질문하기로 가기</LinkBtn>{mine && <Btn size="sm" onClick={onDrop}>이 위젯 빼기</Btn>}</div>
      </>} />
      <Dialog open={sql} onClose={() => setSql(false)} title={w.title} sub="이 숫자를 뽑은 SQL입니다.">
        <SqlText sql={good?.sql ?? w.sql} />
      </Dialog>
    </>
  );
}

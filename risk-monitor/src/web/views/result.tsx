// 조회 결과 하나를 차트나 표로 보인다. 질문하기, 심층 분석의 근거, 대시보드 위젯이 함께 쓴다.
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { SqlResult } from '../../core/api/contract.ts';
import type { ChartSpec } from '../../core/types.ts';
import { dec, int } from '../../core/format.ts';
import { copyText } from '../lib/host.ts';
import { resultSheet, saveSheets } from '../lib/sheet.ts';
import { toast, useAction } from '../lib/store.ts';
import { Btn, ChartView, DataGrid, Fold, Segment } from '../ui/index.ts';
import type { RefLine } from '../ui/index.ts';

/** SQL을 줄바꿈째 보이고 복사할 수 있게 한다 */
export function SqlText({ sql }: { sql: string }) {
  return (
    <div className="sqltext"><pre><code>{sql}</code></pre>
      <Btn size="sm" kind="quiet" icon="copy" onClick={async () => { toast(await copyText(sql) ? 'SQL을 복사했습니다.' : '복사하지 못했습니다. 글자를 직접 골라 복사해 주세요.', 'info'); }}>복사</Btn>
    </div>
  );
}

export interface ResultViewProps {
  data: SqlResult;
  /** 차트와 저장하는 파일의 이름 */
  title: string;
  /** 정해 둔 차트가 있으면 결과에 딸려 온 것보다 먼저 쓴다 */
  chart?: ChartSpec | null;
  height?: number;
  refs?: RefLine[];
  /** 오른쪽 위에 더 놓을 버튼 */
  actions?: ReactNode;
  /** 차트만 보일 때(대시보드 위젯). 표, SQL, 저장 버튼을 감춘다 */
  bare?: boolean;
  /** SQL을 직접 다루는 화면에서는 아래의 SQL 보기를 뺀다 */
  hideSql?: boolean;
}
export function ResultView({ data, title, chart, height = 250, refs, actions, bare, hideSql }: ResultViewProps) {
  const spec = chart ?? data.chart;
  const drawable = !!spec && spec.type !== 'table' && data.result.rows.length > 0;
  const [as, setAs] = useState<'chart' | 'table'>('chart');
  const [save, saving] = useAction(() => saveSheets(title, [resultSheet(title, data)]));
  const body = drawable && (as === 'chart' || bare)
    ? <ChartView spec={spec} result={data.result} columns={data.columns} title={title} height={height} refs={refs} />
    : <DataGrid result={data.result} columns={data.columns} label={title} maxHeight={height + 130} />;
  if (bare) return body;
  return (
    <div className="result">
      <div className="result-bar">
        {drawable && <Segment label="보는 방법" value={as} onPick={setAs} options={[{ value: 'chart', label: '차트' }, { value: 'table', label: '표' }]} />}
        <span className="muted small">{int(data.result.rows.length)}행, {dec(Math.max(data.ms, 10) / 1000, 2)}초</span>
        <span className="result-acts">{actions}{data.result.rows.length > 0 && <Btn size="sm" kind="quiet" icon="download" busy={saving} onClick={() => void save()}>엑셀로 받기</Btn>}</span>
      </div>
      {body}
      {!hideSql && <Fold title="이 숫자를 뽑은 SQL"><SqlText sql={data.sql} /></Fold>}
    </div>
  );
}

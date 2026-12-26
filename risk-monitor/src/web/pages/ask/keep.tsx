// 답을 내 대시보드에 위젯으로 담는다
import { useState } from 'react';
import type { Board, SqlResult, Widget } from '../../../core/api/contract.ts';
import { api } from '../../lib/api.ts';
import { go } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, toast, useAction, useApi } from '../../lib/store.ts';
import { Btn, Dialog, Field, Input, Load, Notice, Segment, Select, ToFix, toFirstError, useLeave } from '../../ui/index.ts';
import { moving } from './reuse.ts';

const NEW = '';
const MAX = 12;
type Size = Widget['size'];
const SIZES: { value: Size; label: string }[] = [{ value: 's', label: '좁게' }, { value: 'm', label: '보통' }, { value: 'l', label: '넓게' }];

export function KeepDialog({ data, question, whole, answer, onClose }: { data: SqlResult; question: string; /** 이 말만 물어도 같은 답이 나온다. 앞 질문에 이어 물었거나 SQL을 고쳤으면 아니다 */ whole: boolean; answer: string; onClose: () => void }) {
  const { session } = useSession();
  const boards = useApi<Board[]>('/api/boards');
  const mine = (boards.data ?? []).filter((b) => b.mine);
  const drawn = !!data.chart && data.chart.type !== 'table';
  const [picked, setPicked] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [title, setTitle] = useState(question.slice(0, 80));
  const [size, setSize] = useState<Size>(data.chart?.type === 'number' ? 's' : 'm');
  const [tried, setTried] = useState(false);
  const [as, setAs] = useState<'chart' | 'table'>(drawn ? 'chart' : 'table');
  const leave = useLeave({ picked, name, title, size, as }, onClose);
  const to = picked ?? mine.find((b) => b.widgets.length < MAX)?.id ?? NEW;
  const live = moving(data.sql, answer, session.today, 'board');
  const need = { name: to !== NEW || name.trim() ? null : '새 대시보드의 이름을 적어 주세요.', title: title.trim() ? null : '제목을 적어 주세요.' };
  const wrong = Object.values(need).filter(Boolean).length;
  const [save, saving] = useAction(async () => {
    setTried(true);
    if (wrong) { toFirstError(); return; }
    const w: Widget = { id: '', title: title.trim(), sql: live.sql, chart: as === 'chart' && data.chart ? data.chart : { type: 'table' }, size, columns: data.columns, ...(whole ? { question } : {}) };
    let b: Board;
    if (to === NEW) b = await api.post<Board>('/api/boards', { name: name.trim(), widgets: [w] });
    else {
      // 창을 연 뒤에 다른 곳에서 고쳤을 수 있어 지금 담긴 위젯을 다시 읽고 더한다
      const now = (await api.get<Board[]>('/api/boards')).find((x) => x.id === to);
      if (!now) throw new Error('고른 대시보드가 없습니다. 다른 대시보드를 골라 주세요.');
      b = await api.put<Board>(`/api/boards/${to}`, { widgets: [...now.widgets, w] });
    }
    refreshAll();
    onClose();
    toast(`'${b.name}' 대시보드에 담았습니다.`, 'ok', { label: '대시보드 보기', run: () => go('boards', {}, b.id) });
  });
  return (
    <Dialog open onClose={leave} busy={saving} title="대시보드에 담기"
      foot={<><ToFix n={tried ? wrong : 0} to="담을" /><Btn disabled={saving} onClick={leave}>그만두기</Btn><Btn kind="primary" busy={saving} disabled={!boards.data} onClick={() => void save()}>담기</Btn></>}>
      <Load q={boards} lines={3}>{() => (
        <div className="stack">
          <Field label="담을 대시보드"><Select value={to} onPick={setPicked} options={[...mine.map((b) => ({ value: b.id, label: `${b.name}${b.widgets.length >= MAX ? ' (위젯이 가득 찼습니다)' : ''}`, disabled: b.widgets.length >= MAX })), { value: NEW, label: '새 대시보드 만들기' }]} /></Field>
          {to === NEW && <Field label="새 대시보드 이름" error={tried ? need.name : null}><Input value={name} maxLength={60} placeholder="예: 매주 볼 지급 현황" onChange={(e) => setName(e.target.value)} /></Field>}
          <Field label="위젯 제목" error={need.title}><Input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} /></Field>
          <div className="row ak-pair">
            {drawn && <Segment label="보일 모양" value={as} onPick={setAs} options={[{ value: 'chart', label: '차트' }, { value: 'table', label: '표' }]} />}
            <Segment label="위젯 크기" value={size} onPick={setSize} options={SIZES} />
          </div>
          {live.stuck ? <Notice tone="warn">{live.stuck}까지로 기간이 정해진 답이라 날이 지나도 숫자가 그대로입니다.</Notice> : <p className="hint">대시보드를 열 때마다 그날까지의 자료로 다시 계산합니다.</p>}
        </div>
      )}</Load>
    </Dialog>
  );
}

// 처리 이력. 누가 언제 무엇을 했는지 오래된 것부터 말로 읽는다.
import { useEffect, useRef } from 'react';
import type { AlertDetail, AlertEvent } from '../../../core/api/contract.ts';
import { dateTimeKo, int, josa } from '../../../core/format.ts';
import { STATUS_TEXT } from '../../../core/services/flow.ts';
import type { AlertStatus } from '../../../core/types.ts';
import { useSession } from '../../lib/session.tsx';
import { Sheet, cx } from '../../ui/index.ts';

interface Line { e: AlertEvent; text: string; quote: string | null }
function lineOf(e: AlertEvent): Line {
  const who = e.actor === '시스템' ? '시스템이' : `${e.actor} 님이`;
  const m = e.meta as { from?: AlertStatus; to?: AlertStatus; verdict?: string } | null;
  if (e.kind === '상태변경' && m?.to) {
    const did = m.to === '확인중' ? (m.from === '종결' ? '다시 열었습니다' : m.from === '신규' || !m.from ? '확인을 시작했습니다' : '확인중으로 되돌렸습니다')
      : m.to === '종결' ? (m.verdict && m.verdict !== '조건해소' ? `${josa(m.verdict, '으로', '로')} 종결했습니다` : '닫았습니다')
      : { 신규: '새 알림으로 되돌렸습니다', 소명요청: '소명을 요청했습니다', 소명완료: '소명을 받았습니다', 조치중: '조치를 시작했습니다' }[m.to];
    return { e, text: `${who} ${did}`, quote: e.note && e.note !== STATUS_TEXT[m.to] ? e.note : null };
  }
  if (e.kind === '의견' || e.kind === '소명') return { e, text: `${who} ${e.kind === '소명' ? '소명했습니다' : '의견을 남겼습니다'}`, quote: e.note };
  if (e.kind === '탐지') return { e, text: e.note ?? '알림이 생겼습니다.', quote: null };
  return { e, text: e.actor === '시스템' ? e.note ?? '' : `${who} ${e.note ?? e.kind}`, quote: null };
}

export function Timeline({ d }: { d: AlertDetail }) {
  const { session } = useSession();
  const box = useRef<HTMLOListElement>(null);
  const list = d.timeline;
  // 칸이 좁아 다 보이지 않으면 가장 최근 일이 보이게 내려 둔다
  useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }, [list.length]);
  // 소명을 보내면 상태도 함께 바뀐다. 같은 일을 두 줄로 적지 않는다
  const lines = list.filter((e, i) => !(e.kind === '상태변경' && e.meta?.to === '소명완료' && list[i - 1]?.kind === '소명' && list[i - 1].at === e.at)).map(lineOf);
  return (
    <Sheet className={cx('al-log', lines.length > 3 && 'long')} title="처리 이력" actions={<span className="hint">{int(lines.length)}건</span>}>
      <ol ref={box} tabIndex={0} aria-label="처리 이력">{lines.map(({ e, text, quote }) => (
        <li key={e.event_id} className={cx(quote && 'said')}><p>{text}</p>{quote && <blockquote>{quote}</blockquote>}<small>{dateTimeKo(e.at, session.today)}</small></li>
      ))}</ol>
    </Sheet>
  );
}

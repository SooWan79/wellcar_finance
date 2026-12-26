// 여러 화면이 함께 쓰는 알림 조각
import type { ReactNode } from 'react';
import type { AlertItem } from '../../core/api/contract.ts';
import { won } from '../../core/format.ts';
import { href } from '../lib/router.ts';
import { Sev, StatusTag, Tag } from '../ui/index.ts';

/** 거래처를 등록한 날처럼 오래된 날이 근거인 알림은 해로 적는다 */
export const ageText = (days: number): string => (days <= 0 ? '오늘' : days === 1 ? '어제' : days < 365 ? `${days}일 전` : `${Math.floor(days / 365)}년 전`);

/** 알림 한 건을 가리키는 줄. 누르면 상세로 간다. 상황판, 지표, 카드, 문서처럼 목록 밖에서 쓴다 */
export function AlertLine({ a, hideEntity, status, note }: { a: AlertItem; /** 법인이 이미 정해진 화면 */ hideEntity?: boolean; /** 처리 상태도 보일 때 */ status?: boolean; note?: ReactNode }) {
  return (
    <a className="al-line" href={href('alert', {}, a.alert_id)}>
      <Sev value={a.severity} />
      <span className="al-line-main">
        <strong>{a.title}</strong>
        <span>{!hideEntity && <span>{a.short_name}</span>}{a.amount_krw != null && <span className="num">{won(a.amount_krw)}</span>}<span>{ageText(a.age_days)}</span>{a.source === 'AI' && <Tag tone="blue">AI 탐지</Tag>}{status && <StatusTag value={a.status} verdict={a.verdict} />}</span>
        {note && <span>{note}</span>}
      </span>
    </a>
  );
}
export function AlertLines({ list, empty = '해당하는 알림이 없습니다.', ...rest }: { list: AlertItem[]; empty?: ReactNode; hideEntity?: boolean; status?: boolean }) {
  return list.length ? <ul className="al-lines">{list.map((a) => <li key={a.alert_id}><AlertLine a={a} {...rest} /></li>)}</ul> : <p className="none">{empty}</p>;
}

// 작업 기록. 누가 언제 무엇을 했는지 문장으로 읽는다.
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { AuditItem, Page } from '../../../core/api/contract.ts';
import { dateKo, int } from '../../../core/format.ts';
import { toPage, useInPage, usePage } from '../../lib/pages.ts';
import { patchQuery, useRoute } from '../../lib/router.ts';
import { useApi, useSettled } from '../../lib/store.ts';
import { Btn, Empty, Load, PageHead, Pager, SearchBox, Sheet } from '../../ui/index.ts';

const SIZE = 30;
export function AuditTab({ bar }: { bar: ReactNode }) {
  const { q: params } = useRoute();
  const word = params.get('q') ?? '';
  const page = usePage();
  const [text, setText] = useState(word);
  const settled = useSettled(text, 300);
  useEffect(() => { if (settled.trim() !== word) patchQuery({ q: settled.trim() || null, page: null }); }, [settled]); // eslint-disable-line react-hooks/exhaustive-deps
  // 뒤로 가기로 찾는 말이 바뀌면 칸도 따라간다
  useEffect(() => { setText((t) => (t.trim() === word ? t : word)); }, [word]);
  const q = useInPage(useApi<Page<AuditItem>>(`/api/audit?${new URLSearchParams({ q: word, page: String(page), size: String(SIZE) })}`));
  return (
    <>
      <PageHead title={q.data ? (word ? `'${word}' 기록 ${int(q.data.total)}건` : q.data.total ? `지금까지 남은 작업 기록은 ${int(q.data.total)}건입니다` : '아직 남은 작업 기록이 없습니다') : '작업 기록'} sub="로그인, 알림 처리, 기준과 설정 변경을 모두 남깁니다. 화면에서는 고치거나 지울 수 없습니다." />
      {bar}
      <Sheet>
          <div className="ad-find"><SearchBox value={text} onChange={setText} placeholder="사람, 한 일, 내용으로 찾기" /></div>
          <Load q={q} lines={10}>{({ rows: items, total, page: at }) => {
            const days = [...new Set(items.map((i) => i.at.slice(0, 10)))];
            if (!items.length) return <Empty icon="search" title={word ? '찾는 기록이 없습니다' : '기록이 없습니다'} action={word ? <Btn onClick={() => { setText(''); patchQuery({ q: null, page: null }); }}>모든 기록 보기</Btn> : undefined} />;
            return <>{days.map((day) => (
              <section key={day} className="ad-day"><h3>{dateKo(day)}</h3><ul>{items.filter((i) => i.at.startsWith(day)).map((i) => (
                <li key={i.id}><time className="num">{i.at.slice(11, 16)}</time><div><p>{i.text ?? `${i.user_name}, ${i.action}`}</p>{i.detail_text && <small>{i.detail_text}</small>}</div>{i.ip && <small className="num ad-ip">접속 주소 {i.ip}</small>}</li>
              ))}</ul></section>
            ))}<Pager page={at} size={SIZE} total={total} onPage={toPage} /></>;
          }}</Load>
      </Sheet>
    </>
  );
}

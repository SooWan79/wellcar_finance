// 부품 모음. 개발할 때만 #kit으로 열린다. 새 화면을 만들 때 여기 있는 것을 먼저 쓴다.
import { useState } from 'react';
import type { Severity } from '../../../core/types.ts';
import { won } from '../../../core/format.ts';
import { toast } from '../../lib/store.ts';
import { Area, Btn, ChartView, Check, Chips, Circle, Columns, Dialog, Empty, Field, FileDrop, Fold, HBars, HeatGrid, Health, Input, Kv, LEVEL_COLOR, LevelTag, Lines, Menu, Notice, NumberInput, PageHead, Pager, PencilMark, Progress, Prose, Scatter, SearchBox, Segment, Select, Sev, Sheet, SourceTag, Spark, Stamp, StatusTag, Switch, Table, Tabs, Tag, ask } from '../../ui/index.ts';

const months = ['2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
const weeks = Array.from({ length: 13 }, (_, i) => `2026-${String(10 + Math.floor((i * 7) / 31)).padStart(2, '0')}-${String(((i * 7) % 28) + 1).padStart(2, '0')}`);
const wave = (n: number, a: number, b: number, k = 1.7) => Array.from({ length: n }, (_, i) => Math.round(a + b * Math.sin(i * k) + i * b * 0.12));
const rows = [
  { id: 'A1', sev: 4 as Severity, title: '계좌를 바꾼 지 이틀 만에 고액 지급', ent: '전자 베트남', party: '하노이 정밀부품', amt: 382_000_000, days: 2, spark: [2, 1, 3, 2, 4, 5, 9] },
  { id: 'A2', sev: 3 as Severity, title: '전결 한도 바로 아래로 나눈 발주 4건', ent: '건설', party: '대성자재산업', amt: 191_400_000, days: 6, spark: [1, 1, 0, 2, 1, 3, 3] },
  { id: 'A3', sev: 2 as Severity, title: '휴일 밤 법인카드 사용', ent: '리테일', party: '김도윤', amt: 184_000, days: 1, spark: [5, 6, 4, 6, 5, 4, 5] },
];
export default function Kit() {
  const [tab, setTab] = useState('a');
  const [seg, setSeg] = useState('week');
  const [chips, setChips] = useState(['P2P']);
  const [q, setQ] = useState('');
  const [on, setOn] = useState(true);
  const [n, setN] = useState<number | null>(5_000_000);
  const [dlg, setDlg] = useState<'mid' | 'side' | null>(null);
  const [picked, setPicked] = useState(new Set<string>(['A1']));
  const [page, setPage] = useState(2);
  return (
    <div className="stack">
      <PageHead title="부품 모음" sub="새 화면은 여기 있는 부품을 조합해 만듭니다." actions={<><Btn icon="download">엑셀로 받기</Btn><Btn kind="primary" icon="play" onClick={() => toast('탐지를 시작했습니다.', 'ok', { label: '보기', run: () => {} })}>탐지 실행</Btn></>} />
      <Sheet><p style={{ fontSize: '1.9375rem', lineHeight: 1.3, fontWeight: 600, letterSpacing: '-.035em', maxWidth: '22em' }}>베트남 법인에서 거래처 계좌를 바꾼 지 이틀 만에 <Circle>3억 8,200만 원</Circle>이 나갔습니다</p></Sheet>
      <div className="cols-2">
        <Sheet title="버튼과 표시" sub="파랑은 누를 수 있는 것, 빨강은 예외" actions={<Menu items={[{ label: '담당자 바꾸기', icon: 'user' }, { label: '의견 남기기', icon: 'edit' }, { label: '지우기', icon: 'trash', danger: true }]} />}>
          <div className="stack">
            <div className="row"><Btn kind="primary">확인하기</Btn><Btn icon="refresh">다시 읽기</Btn><Btn kind="quiet" icon="filter">조건</Btn><Btn kind="danger" onClick={async () => { if (await ask({ title: '연결을 지울까요?', text: '수집한 자료는 남고 연결 정보만 지워집니다.', ok: '지우기', danger: true })) toast('지웠습니다.'); }}>지우기</Btn><Btn busy>수집</Btn><Btn size="sm">작게</Btn><Btn size="sm" icon="plus" aria-label="추가" /></div>
            <div className="row"><Sev value={4} /><Sev value={3} /><Sev value={2} /><Sev value={1} /><LevelTag value={0} /><StatusTag value="신규" /><StatusTag value="확인중" /><StatusTag value="소명요청" /><StatusTag value="종결" verdict="오탐" /><SourceTag value="RULE" /><SourceTag value="AI" /><Tag icon="lock">개인정보</Tag></div>
            <div className="row"><Health value="정상" /><Health value="주의" /><Health value="오류" /><Health value="수집중" /><PencilMark ok /><PencilMark ok={false} /><Stamp top="종결" main="정탐" bottom="12.24" /></div>
            <Progress value={0.42} /><Progress />
          </div>
        </Sheet>
        <Sheet title="입력">
          <div className="stack">
            <Field label="법인" hint="상위 법인을 고르면 하위 법인도 함께 봅니다."><Select value="VN11" onPick={() => {}} options={[{ value: 'KR10', label: '누리벨전자', group: '국내' }, { value: 'VN11', label: '누리벨전자 베트남', group: '해외' }]} /></Field>
            <Field label="기준 금액" error={n != null && n < 0 ? '0보다 커야 합니다.' : null}><NumberInput value={n} onChange={setN} unit="원" /></Field>
            <Field label="의견" optional><Area placeholder="확인한 내용을 적어 주세요" /></Field>
            <Input placeholder="한 줄 입력" aria-label="한 줄" />
            <SearchBox value={q} onChange={setQ} placeholder="거래처나 직원" />
            <div className="row"><Check checked={on} onToggle={setOn}>하위 법인 포함</Check><Switch on={on} onToggle={setOn} label="탐지 켜기" /></div>
          </div>
        </Sheet>
      </div>
      <Sheet>
        <Tabs label="갈래" value={tab} onPick={setTab} options={[{ value: 'a', label: '미해결', count: 32 }, { value: 'b', label: '내 담당', count: 4 }, { value: 'c', label: '종결' }]} />
        <div className="row" style={{ marginBottom: 12 }}><Segment label="단위" value={seg} onPick={setSeg} options={[{ value: 'week', label: '주' }, { value: 'month', label: '월' }, { value: 'quarter', label: '분기' }]} /><Chips label="프로세스" value={chips} onChange={setChips} options={[{ value: 'P2P', label: '구매', count: 12 }, { value: 'O2C', label: '매출', count: 5 }, { value: 'CRD', label: '카드', count: 9 }]} /><span className="push row"><Btn onClick={() => setDlg('mid')}>창 열기</Btn><Btn onClick={() => setDlg('side')}>서랍 열기</Btn></span></div>
        <Table label="알림" rows={rows} rowKey={(r) => r.id} name={(r) => r.title} onRow={() => setDlg('side')} picked={picked} onPick={setPicked} cols={[
          { key: 'sev', label: '심각도', render: (r) => <Sev value={r.sev} />, sort: (r) => r.sev, width: 80, phone: 'hide' },
          { key: 'title', label: '내용', render: (r) => <strong>{r.title}</strong>, phone: 'title' },
          { key: 'ent', label: '법인', render: (r) => r.ent, sort: (r) => r.ent },
          { key: 'party', label: '상대', render: (r) => r.party },
          { key: 'spark', label: '추이', render: (r) => <Spark values={r.spark} level={(r.sev - 1) as 0 | 1 | 2 | 3} limit={4} />, phone: 'hide' },
          { key: 'amt', label: '금액', align: 'right', render: (r) => won(r.amt), sort: (r) => r.amt, phone: 'side' },
          { key: 'days', label: '경과', align: 'right', render: (r) => `${r.days}일`, sort: (r) => r.days },
        ]} />
        <Pager page={page} size={20} total={132} onPage={setPage} />
      </Sheet>
      <div className="cols-2">
        <Sheet title="지표 추이와 기준선"><Lines title="월별 중복 지급 의심" labels={months} series={[{ name: '건수', values: wave(15, 5, 3) }]} refs={[{ label: '주의', value: 5 }, { label: '위험', value: 10 }]} area format="int" /></Sheet>
        <Sheet title="주별 새 알림"><Columns stacked title="주별 새 알림" labels={weeks} partial series={[{ name: '위험', values: wave(13, 3, 1), color: LEVEL_COLOR[3] }, { name: '경고', values: wave(13, 6, 3, 1.1), color: LEVEL_COLOR[2] }, { name: '주의', values: wave(13, 9, 4, 0.8), color: LEVEL_COLOR[1] }]} /></Sheet>
        <Sheet title="여러 계열"><Lines title="법인별 지급" format="krw" labels={months} series={[{ name: '전자', values: wave(15, 9e8, 2e8) }, { name: '전자 베트남', values: wave(15, 5e8, 1e8, 1.2) }, { name: '전자 아메리카', values: wave(15, 3e8, 8e7, 0.7) }]} /></Sheet>
        <Sheet title="묶음 막대"><Columns title="비교" format="krw" labels={['구매', '매출', '자금', '카드']} series={[{ name: '이번 달', values: [3e8, 2e8, 5e8, 4e7] }, { name: '지난달', values: [2e8, 2.4e8, 3e8, 5e7] }]} /></Sheet>
        <Sheet title="많이 쓴 가맹점"><HBars label="가맹점" format="krw" rows={[{ key: '1', label: '한강뷰 다이닝', sub: '식당, 4명', value: 3_840_000, flagged: 1_200_000, onClick: () => {} }, { key: '2', label: '르메종 호텔', value: 2_100_000 }, { key: '3', label: '강남 라운지', value: 1_320_000, flagged: 1_320_000 }]} /></Sheet>
        <Sheet title="요일과 시간"><HeatGrid label="카드 사용" rows={['월', '화', '수', '목', '금', '토', '일']} cols={Array.from({ length: 24 }, (_, i) => `${i}시`)} values={Array.from({ length: 7 }, (_, r) => Array.from({ length: 24 }, (_, c) => (c < 7 ? 0 : Math.max(0, Math.round(20 * Math.exp(-((c - 12) ** 2) / 8) + 14 * Math.exp(-((c - 19) ** 2) / 5) - r * 1.5)))))} mark={(r, c) => (r > 4 && c > 21 ? 2 : 0)} onPick={() => {}} /></Sheet>
        <Sheet title="점 그림"><Scatter title="거래처별" xLabel="건수" yLabel="금액" yFormat="krw" dots={Array.from({ length: 40 }, (_, i) => ({ key: `${i}`, name: `거래처 ${i}`, x: (i * 7) % 31, y: ((i * 13) % 29) * 1e7, hot: i % 13 === 0 }))} /></Sheet>
        <Sheet title="조회 결과로 그리기"><ChartView title="결과" spec={{ type: 'bar', x: 'm', y: ['v'], series: 'e', format: 'krw' }} columns={[{ name: 'm', label: '월', format: 'month' }, { name: 'e', label: '법인', format: 'text' }, { name: 'v', label: '금액', format: 'krw' }]} result={{ columns: ['m', 'e', 'v'], truncated: false, rows: months.slice(-6).flatMap((m, i) => [[m, '전자', 3e8 + i * 2e7], [m, '건설', 1e8 + i * 1e7], [m, '리테일', 2e8 - i * 1e7]]) }} /></Sheet>
      </div>
      <div className="cols-3">
        <Sheet title="값 목록"><Kv items={[{ label: '지급일', value: '2026-12-21' }, { label: '바뀐 계좌', value: '110-***-***812', flag: true }, { label: '승인자', value: '박서연' }, { label: '금액', value: won(382_000_000) }]} /><Fold title="원장 자료" count={3}>접힌 내용</Fold></Sheet>
        <Sheet title="글"><Prose text={'계좌를 바꾼 뒤 **이틀 만에** 나갔습니다.\n- 계좌 변경 신청서가 없습니다.\n- 승인자와 신청자가 같습니다.\n\n지급을 멈추고 거래처에 `110-***` 계좌를 직접 확인해 주세요.'} /></Sheet>
        <Sheet><FileDrop accept="image/*" onFiles={() => {}}><strong>증빙을 끌어다 놓거나 눌러서 고르세요</strong><span>사진, PDF, 엑셀, 메일 파일</span></FileDrop><Empty title="확인할 알림이 없습니다" icon="check">새로 생기면 여기에 나옵니다.</Empty></Sheet>
      </div>
      <Notice>알림은 확인이 필요한 건을 뜻하며 부정이 확정된 것은 아닙니다.</Notice><Notice tone="warn">두 법인의 자료가 어제부터 들어오지 않았습니다.</Notice><Notice tone="bad">탐지를 끝내지 못했습니다.</Notice>
      <Dialog open={dlg === 'mid'} onClose={() => setDlg(null)} title="알림 닫기" sub="판단을 남기면 AI가 같은 유형을 배웁니다." foot={<><Btn onClick={() => setDlg(null)}>그만두기</Btn><Btn kind="primary" onClick={() => setDlg(null)}>종결하기</Btn></>}><Field label="판단"><Select value="a" onPick={() => {}} options={[{ value: 'a', label: '정탐: 문제가 맞음' }]} /></Field><Field label="확인한 내용"><Area /></Field></Dialog>
      <Dialog side open={dlg === 'side'} onClose={() => setDlg(null)} title="계좌를 바꾼 지 이틀 만에 고액 지급" sub="누리벨전자 베트남, 12월 21일" foot={<Btn kind="primary">확인 시작</Btn>}><Kv items={[{ label: '금액', value: won(382_000_000), flag: true }, { label: '거래처', value: '하노이 정밀부품' }]} /></Dialog>
    </div>
  );
}

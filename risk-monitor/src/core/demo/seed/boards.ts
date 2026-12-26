// 대시보드 예. 준비된 위젯에서 골라 담는다. 값은 저장하지 않고 볼 때마다 보는 사람의 범위로 조회한다.
import { TOPICS } from '../../agent/widgets.ts';
import { workdays } from './env.ts';
import type { SeedEnv } from './env.ts';

/** ago는 몇 근무일 앞인지 */
const BOARDS = [
  { name: '그룹 경영진 보기', by: 'admin', shared: 1, ago: 3, widgets: ['끝나지 않은 위험 등급 알림', '위험 등급 알림에 걸린 금액', '기한이 지난 알림', '지난달 매출', '법인과 업무별 위험도', '달마다 매출과 영업이익', '법인별 영업이익률', '먼저 볼 알림'] },
  { name: '법인카드 점검판', by: 'risk', shared: 1, ago: 1, widgets: ['확인할 카드 사용', '정산이 밀린 금액', '달마다 쓴 법인카드', '확인할 사용의 유형', '요일과 시간대별 사용', '확인할 건이 많은 분', '업종별 사용금액'] },
  { name: '전자 계열 재고와 채권', by: 'kr10', shared: 1, ago: 6, widgets: ['지난달 말 재고', '90일 넘게 받지 못한 돈', '재고 회전일수', '생산 불량률', '조정으로 줄어든 재고', '매출채권 회수일수', '오래 움직이지 않은 재고'] },
];

export async function seedBoards(o: SeedEnv): Promise<void> {
  const { before } = workdays(o.mart);
  const all = TOPICS.flatMap((t) => t.widgets);
  for (const b of BOARDS) {
    const widgets = b.widgets.map((title) => {
      const x = all.find((w) => w.title === title);
      if (!x) throw new Error(`준비된 위젯에 '${title}'이 없습니다.`);
      return { id: o.newId('W'), ...x };
    });
    const at = `${before(o.today, b.ago)} 11:10:00`;
    o.sys.run('INSERT INTO boards (id, name, owner_id, shared, widgets, created_at, updated_at) VALUES (:id, :name, :by, :shared, :widgets, :at, :at)', { id: o.newId('BRD'), name: b.name, by: b.by, shared: b.shared, widgets: JSON.stringify(widgets), at });
  }
}

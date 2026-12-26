// 법인마다 다르게 맞춘 지표 기준과 질문에서 만든 지표. 탐지보다 먼저 저장해 첫 탐지부터 이 기준으로 돈다.
import { DETECTOR, INDICATOR } from '../../detect/catalog.ts';
import { entityTree } from '../../scope.ts';
import { addDays } from '../../time.ts';
import { saveSetting } from '../../services/indicators.ts';
import type { SettingPatch } from '../../services/indicators.ts';
import { targetOf } from '../../services/detectors.ts';
import { workdays } from './env.ts';
import type { SeedEnv } from './env.ts';
import { DEMO_USERS } from './users.ts';

interface Tuned extends SettingPatch { id: string; entity: string; by: string; /** 며칠 전에 바꿨는지. 쉬는 날이면 그 앞 근무일로 당긴다 */ ago: number; reason: string }

/** 느슨하게 바꾸면 심어 둔 이야기를 놓칠 수 있어, 이야기가 있는 법인에서는 더 촘촘하게만 바꿨다 */
const TUNED: Tuned[] = [
  { id: 'R2R-05', entity: '*', by: 'risk', ago: 104, params: { words: ['임시', '차이 조정', '맞춤', '지시', '대표님', '원인불명', '추후 정리', '근거 추후 제출'] }, reason: '상반기 감사에서 근거 추후 제출이라고 적은 전표가 나와 찾을 말에 더했습니다.' },
  { id: 'P2P-03', entity: 'KR30', by: 'risk', ago: 97, params: { days: 10 }, reason: '현장에서 자재를 열흘 단위로 나눠 발주하는 일이 많아 묶는 기간을 늘렸습니다.' },
  { id: 'P2P-14', entity: 'KR30', by: 'risk', ago: 97, params: { min_krw: 30_000_000 }, reason: '3천만 원 이상이면 입찰하도록 정한 건설의 구매 규정에 맞췄습니다.' },
  { id: 'HRM-03', entity: 'VN11', by: 'kr10', ago: 88, params: { hours: 40 }, reason: '한국 기준인 52시간 대신 베트남 노동법의 월 연장근로 한도 40시간을 넣었습니다.' },
  { id: 'TRY-02', entity: 'VN11', by: 'kr10', ago: 88, params: { night_from: 21, night_to: 7 }, reason: '현지 은행과 사무실 시간에 맞춰 밤 9시부터 아침 7시까지를 심야로 봅니다.' },
  { id: 'HRM-03', entity: 'CN12', by: 'kr10', ago: 74, params: { hours: 36 }, reason: '중국 노동법의 월 연장근로 한도 36시간을 넣었습니다.' },
  { id: 'INV-02', entity: 'CN12', by: 'kr10', ago: 74, params: { min_krw: 20_000_000 }, reason: '작년 연말 실사 차이가 커서 더 작은 조정도 보기로 했습니다.' },
  { id: 'CRD-05', entity: 'KR40', by: 'risk', ago: 61, thresholds: { warn: 1, alert: 2, critical: 3 }, reason: '카드 월 한도 초과를 내부감사에서 지적받아 한 달에 세 건이면 위험으로 봅니다.' },
  { id: 'CRD-10', entity: 'KR50', by: 'risk', ago: 52, params: { min_krw: 50_000 }, reason: '의약품 판촉에 쓰이는 상품권은 적은 금액도 확인하기로 준법감시팀과 정했습니다.' },
  { id: 'SUB-03', entity: 'ID61', by: 'risk', ago: 38, params: { min_krw: 2_000_000 }, reason: '현지 거래 규모가 작아 현금 지급 기준을 200만 원으로 낮췄습니다.' },
  { id: 'AI-JNL', entity: 'US13', by: 'kr10', ago: 23, params: { cut: 90 }, reason: '회계 프로그램 계정을 정리하는 동안 낯선 조합이 많아 확실한 건만 보기로 했습니다.' },
];

const CUSTOM = [
  {
    id: 'USR-01', name: '승인 없이 바뀐 거래처 계좌', process: 'P2P', severity: 3, entities: ['*'], by: 'risk', ago: 45,
    question: '승인자 없이 계좌번호를 바꾼 거래처가 있나요?', logic: '승인자를 적지 않고 거래처 계좌번호를 바꾼 기록',
    sql: `SELECT c.entity_code, c.change_id, c.changed_at, v.vendor_name, c.field, e.emp_name AS 변경한_직원
FROM vendor_changes c
JOIN vendors v ON v.entity_code = c.entity_code AND v.vendor_id = c.vendor_id
LEFT JOIN employees e ON e.entity_code = c.entity_code AND e.emp_id = c.changed_by
WHERE c.field = '계좌번호' AND c.approved_by IS NULL`,
  },
  {
    id: 'USR-02', name: '3억 원 이상 되돌아온 반품', process: 'O2C', severity: 2, entities: ['KR10', 'VN11', 'CN12', 'US13'], by: 'kr10', ago: 30,
    question: '한 번에 3억 원 이상 반품된 건을 보여 주세요', logic: '한 건의 반품금액이 3억 원 이상인 매출 반품',
    sql: `SELECT r.entity_code, r.return_id, r.return_date, c.customer_name, r.amount_krw, r.reason
FROM sales_returns r
JOIN customers c ON c.entity_code = r.entity_code AND c.customer_id = r.customer_id
WHERE r.amount_krw >= 300000000`,
  },
];

export function seedConfig(o: SeedEnv): void {
  const tree = entityTree(o.mart);
  const { before } = workdays(o.mart);
  const names = new Map(DEMO_USERS.map((u) => [u.id, u.name]));
  const log = (at: string, by: string, action: string, on: string, detail: unknown): void => {
    o.sys.run("INSERT INTO audit_log (at, user_id, user_name, action, target, detail, ip) VALUES (:at, :by, :name, :action, :target, :detail, '10.20.4.17')", { at, by, name: names.get(by) ?? by, action, target: on, detail: JSON.stringify(detail) });
  };
  for (const [i, t] of TUNED.entries()) {
    const at = `${before(addDays(o.today, -t.ago))} ${10 + (i % 6)}:${String((i * 17) % 60).padStart(2, '0')}:00`;
    const m = INDICATOR[t.id] ?? targetOf(DETECTOR[t.id]);
    const { id, entity, by, ago: _, reason, ...patch } = t;
    const changes = saveSetting({ sys: o.sys, now: () => at }, tree, m, entity, patch, by);
    log(at, by, DETECTOR[t.id] ? '탐지기 기준 변경' : '지표 기준 변경', `${id} ${(INDICATOR[id] ?? DETECTOR[id]).name}`, { 법인: entity === '*' ? '그룹 공통' : entity, 변경: changes, 까닭: reason });
  }
  for (const c of CUSTOM) {
    const at = `${before(addDays(o.today, -c.ago))} 15:42:00`;
    o.sys.run('INSERT INTO custom_indicators (id, name, process, logic, why, sql, severity, entities, question, created_by, created_at) VALUES (:id, :name, :process, :logic, :why, :sql, :severity, :entities, :question, :by, :at)', {
      id: c.id, name: c.name, process: c.process, logic: c.logic, why: `질문하기에서 "${c.question}"라고 물은 결과로 만든 지표입니다.`, sql: c.sql, severity: c.severity, entities: JSON.stringify(c.entities), question: c.question, by: c.by, at,
    });
    log(at, c.by, '지표 만들기', `${c.id} ${c.name}`, { 법인: c.entities, 질문: c.question });
  }
}

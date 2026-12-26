// 보고서 문장에 함께 쓰는 말과 SQL 조각
import type { ProcessCode } from '../types.ts';
import { INDICATORS } from '../detect/catalog.ts';
import { dec, int, josa, won } from '../format.ts';
import { lit } from './inquiry.ts';

/** '전자, 건설 등 5곳'. 셋까지는 모두 적는다 */
export function names(list: string[], unit = '곳', max = 3): string {
  const u = [...new Set(list)];
  return u.length <= max ? u.join(', ') : `${u.slice(0, max - 1).join(', ')} 등 ${u.length}${unit}`;
}
export const sum = <T>(rows: T[], f: (r: T) => number | null | undefined): number => rows.reduce((a, r) => a + Number(f(r) ?? 0), 0);
export const maxBy = <T>(rows: T[], f: (r: T) => number): T | undefined => rows.reduce<T | undefined>((a, r) => (a === undefined || f(r) > f(a) ? r : a), undefined);
/** 알림 가운데 무거운 것. '그 가운데 0건'이나 '1건 가운데 1건'이라고 하지 않는다 */
export const ofWhich = (all: number, heavy: number): string => (!heavy ? '경고 이상은 없습니다.' : heavy >= all ? '모두 경고 이상입니다.' : `그 가운데 ${int(heavy)}건이 경고 이상입니다.`);
/** 제목을 따옴표로 묶고 조사를 붙인다 */
export const quote = (t: string, withFinal: string, without: string): string => josa(`'${t}'`, withFinal, without);

export const SEVERITY_SQL = (col: string): string => `CASE ${col} WHEN 4 THEN '위험' WHEN 3 THEN '경고' WHEN 2 THEN '주의' ELSE '참고' END`;

export const PROCESS_NAME: Record<ProcessCode, string> = {
  P2P: '구매와 지급', O2C: '매출과 채권', R2R: '결산과 회계', INV: '재고와 생산', TRY: '자금', HRM: '인사와 급여', CRD: '법인카드', ITG: 'IT와 보안', CTR: '계약', CMP: '준법', EHS: '안전', SUB: '자회사 관리',
};
export const PROCESS_SQL = (col: string): string => `CASE ${col} ${Object.entries(PROCESS_NAME).map(([k, v]) => `WHEN ${lit(k)} THEN ${lit(v)}`).join(' ')} END`;

const METRICS = INDICATORS.filter((i) => i.kind === 'metric');
export const METRIC_IDS = METRICS.map((i) => i.id);
/** 지표 값 표에는 번호만 있어 이름과 단위를 붙인다 */
export const METRIC_SQL = (col: string): string => `CASE ${col} ${METRICS.map((i) => `WHEN ${lit(i.id)} THEN ${lit(`${i.name}(${i.unit})`)}`).join(' ')} ELSE ${col} END`;

/** 지표 값. 자본이 0 이하인 법인의 부채비율은 계산할 수 없어 999로 저장하므로(detect/kri.ts) 숫자 대신 말로 적는다 */
export const VALUE_SQL = (k: string, digits = 1): string => `CASE WHEN ${k}.indicator_id = 'TRY-06' AND ${k}.value >= 999 THEN '자본잠식' ELSE round(${k}.value, ${digits}) END`;
/** 값과 단위. 이름 끝 괄호에 단위가 있다. valued(12.3, '판매관리비율(%)') = '12.3%' */
export const valued = (v: number | string, label: string): string => (typeof v === 'number' ? `${dec(v)}${/\((.*)\)$/.exec(label)?.[1] ?? ''}` : v);

/** 알림 하나를 받았을 때 맨 먼저 할 일. 지표에 딱 맞는 말이 있으면 그것을, 없으면 업무 공통의 말을 쓴다 */
const BY_INDICATOR: Record<string, string> = {
  'P2P-01': '거래처에 두 번 받은 것이 맞는지 확인하고, 맞으면 돌려받거나 다음 대금에서 뺍니다.',
  'P2P-07': '거래처에 예전부터 쓰던 전화번호로 직접 확인하고, 거래처가 바꾼 적이 없다고 하면 바로 은행에 지급 정지와 반환을 요청합니다.',
  'P2P-08': '거래처와 직원의 관계를 확인하고, 확인이 끝날 때까지 이 거래처의 발주와 지급을 멈춥니다.',
  'AI-NET': '거래처와 직원의 관계를 확인하고, 확인이 끝날 때까지 이 거래처의 발주와 지급을 멈춥니다.',
  'AI-DUP': '두 송장이 같은 거래인지 거래처에 확인하고, 같은 거래면 나중 송장의 지급을 멈춥니다.',
  'O2C-03': '주문서와 반품 조건을 받아, 되돌려받기로 미리 약속한 매출이었는지 확인합니다.',
  'O2C-04': '깎아 준 까닭과 승인 기록을 확인하고, 한도를 넘는 할인은 다른 사람이 승인하게 합니다.',
  'O2C-05': '출하 서류와 인도 조건을 확인하고, 맞지 않으면 매출을 맞는 달로 옮깁니다.',
  'ITG-04': '내려받은 까닭과 자료의 내용을 확인하고, 확인이 끝날 때까지 접속 기록을 보존합니다.',
  'ITG-05': '본인이 시도한 것인지 확인하고, 아니라면 비밀번호를 바꾸고 접속한 곳을 막습니다.',
  'CTR-01': '계약을 다시 맺거나 연장하고, 그때까지 이 계약으로 새 발주를 내지 않습니다.',
  'CTR-03': '계약을 이어 갈지 정하고, 이어 간다면 끝나기 전에 조건을 다시 맞춥니다.',
  'CMP-01': '늦은 까닭을 확인하고, 아직 내지 않은 대금과 지연이자를 지급할 날짜를 정합니다.',
  'CMP-03': '경쟁 없이 계약한 까닭과 승인 기록을 확인합니다.',
  'ITG-02': '두 권한 가운데 하나를 거두거나, 남겨 둘 까닭과 대신할 점검 방법을 문서로 남깁니다.',
  'ITG-03': '계정을 쓸 사람이 있는지 묻고, 없으면 잠급니다.',
  'HRM-02': '같은 계좌로 급여를 받는 분들이 실제로 일하는지 확인하고, 계좌를 함께 쓰는 까닭을 듣습니다.',
};
const BY_PROCESS: Record<ProcessCode, string> = {
  P2P: '발주서, 검수서, 지급 승인 기록을 서로 맞춰 보고, 확인이 끝날 때까지 같은 거래처의 다음 지급을 멈춥니다.',
  O2C: '고객에게 잔액을 확인받고, 갚을 일정을 문서로 정합니다.',
  R2R: '전표마다 근거 서류와 승인 기록을 확인하고, 근거가 없으면 전표를 되돌립니다.',
  INV: '해당 창고를 다시 실사하고 조정 기록의 근거와 승인자를 확인합니다.',
  TRY: '받는 계좌의 주인과 이체 요청서를 확인하고, 필요하면 은행에 지급 정지를 요청합니다.',
  HRM: '근무 기록과 급여 지급 근거를 확인하고, 잘못 나간 금액이 있으면 바로잡습니다.',
  CRD: '사용한 분에게 영수증과 사용 목적을 받아 업무용인지 확인합니다.',
  ITG: '계정을 잠그고 접속 기록을 보존한 뒤, 누가 왜 썼는지 확인합니다.',
  CTR: '계약서와 실제 거래 조건을 맞춰 보고, 필요하면 새 발주를 멈춥니다.',
  CMP: '거래를 멈추고 법무 담당과 함께 상대를 확인합니다.',
  EHS: '현장 조치가 끝났는지 확인하고 남은 점검의 날짜를 정합니다.',
  SUB: '상대 법인과 명세를 맞춰 보고 차이의 까닭을 적어 둡니다.',
};
export const firstAction = (indicator: string, process: ProcessCode): string =>
  BY_INDICATOR[indicator] ?? (METRIC_IDS.includes(indicator) || indicator === 'AI-TRD' || indicator === 'AI-PEER' ? '지표가 나빠진 까닭을 확인하고 언제까지 어떻게 돌려놓을지 계획을 적습니다.' : BY_PROCESS[process]);

/** 거래처와 고객의 이름. 목록을 받지 않았거나 목록에 없는 곳이면 번호를 적고, 번호도 없으면 모른다고 적는다. JOIN으로 이으면 그 거래가 통째로 빠져 '없다'는 말이 된다 */
export const vendorName = (a: string): string => `coalesce((SELECT v.vendor_name FROM vendors v WHERE v.entity_code = ${a}.entity_code AND v.vendor_id = ${a}.vendor_id), ${a}.vendor_id, '이름 모를 거래처')`;
export const customerName = (a: string): string => `coalesce((SELECT c.customer_name FROM customers c WHERE c.entity_code = ${a}.entity_code AND c.customer_id = ${a}.customer_id), ${a}.customer_id, '이름 모를 고객')`;
/** 사번을 이름으로 바꾸는 조각. LEFT JOIN으로 쓰면 실행 비용 어림이 실제보다 훨씬 크게 나와 조회가 막힌다 */
export const emp = (col: string): string => `(SELECT w.emp_name FROM employees w WHERE w.entity_code = ${col.split('.')[0]}.entity_code AND w.emp_id = ${col})`;

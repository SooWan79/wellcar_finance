// 준비된 대시보드 위젯. 모델이 없을 때 목표에 맞는 주제를 골라 이 가운데서 대시보드를 짠다.
// SQL의 :today는 볼 때마다 그날로 바뀐다. 저장한 대시보드가 날이 지나도 '최근 90일'을 그대로 보여 주게 하기 위해서다.
import type { Widget } from '../api/contract.ts';
import { dealSql } from '../detect/deal.ts';
import { PRIORITY, PRIORITY_THEN } from '../services/alert-items.ts';
import type { ChartSpec, ValueFormat } from '../types.ts';
import { METRIC_SQL, PROCESS_SQL, SEVERITY_SQL, VALUE_SQL } from './say.ts';

export interface Topic { id: string; name: string; words: string[]; /** 중요한 것부터. 앞의 몇 개만 쓴다 */ widgets: Omit<Widget, 'id'>[] }

/** 숫자 하나. 자료를 받지 않은 법인에서는 0이 아니라 빈 값이 나오게 SQL을 쓴다. 0원은 '없다'로 읽힌다(tests/boards-gaps.test.ts) */
const one = (y: string, format: ValueFormat): ChartSpec => ({ type: 'number', y: [y], format });
const chart = (type: ChartSpec['type'], x: string, y: string | string[], format: ValueFormat, series?: string): ChartSpec => ({ type, x, y: typeof y === 'string' ? [y] : y, format, ...(series ? { series } : {}) });
const NOW = '이번 달은 오늘까지의 값입니다.';
const TABLE: ChartSpec = { type: 'table' };
/** question은 '이어서 질문하기'로 물을 말이다. 위젯과 같은 수를 답하는 말만 적고(tests/boards-ask.test.ts), 그런 말이 없으면 null로 두어 메뉴를 감춘다 */
const w = (title: string, question: string | null, size: Widget['size'], c: ChartSpec, sql: string, note?: string): Omit<Widget, 'id'> => ({ title, size, chart: c, sql, ...(note ? { note } : {}), ...(question ? { question } : {}) });

const NAME = 'JOIN entities e ON e.entity_code =';
const days = (col: string, n: number): string => `${col} >= date(:today, '-${n - 1} day') AND ${col} < date(:today, '+1 day')`;
/** 그 자료를 한 건이라도 받았을 때만 값을 낸다 */
const got = (from: string, value: string): string => `CASE WHEN EXISTS (SELECT 1 FROM ${from}) THEN ${value} END`;
/** 그 열을 한 건이라도 받은 법인의 행만 본다. 모두 비었으면 아직 안 한 것인지 받지 않은 것인지 알 수 없다 */
const sent = (a: string, table: string, filled: string): string => `${a}.entity_code IN (SELECT entity_code FROM ${table} WHERE ${filled})`;
/** 수금했는지 아는 법인의 매출 */
const PAID_KNOWN = (a: string): string => sent(a, 'ar_invoices', "status <> '' OR collected_krw <> ''");
/** 이번 달까지 열두 달 */
const YEAR = (col: string): string => `${col} >= date(:today, 'start of month', '-11 months') AND ${col} < date(:today, '+1 day')`;
const LAST_MONTH = "(SELECT max(month) FROM monthly_financials WHERE month < substr(:today, 1, 7))";
const kri = (ids: string, title: string, note: string, format: ValueFormat, size: Widget['size'] = 'm') => w(title, `월별 법인별 ${title}`, size, chart('line', '월', '값', format, '법인'),
  `SELECT k.month AS 월, e.short_name AS 법인, round(k.value, 1) AS 값
FROM kri_values k ${NAME} k.entity_code
WHERE k.indicator_id = '${ids}' AND k.month >= substr(date(:today, 'start of month', '-11 months'), 1, 7)
  AND k.entity_code IN (SELECT entity_code FROM kri_values WHERE indicator_id = '${ids}' GROUP BY entity_code ORDER BY max(value) DESC LIMIT 6)
ORDER BY k.month, 법인`, note);
const FLAGGED = "a.ref_type = 'card_transactions' AND coalesce(a.verdict, '') NOT IN ('오탐', '예외승인')";
const BIG_OPEN = "a.status <> '종결' AND a.severity >= 3";

export const TOPICS: Topic[] = [
  {
    id: 'overview', name: '그룹 위험 현황', words: ['경영진', '전체', '현황', '종합', '위험도', '그룹', '리스크', '요약', '한눈'],
    widgets: [
      w('끝나지 않은 위험 등급 알림', '끝나지 않은 위험 등급 알림은 몇 건이야?', 's', one('건수', 'int'), "SELECT count(*) AS 건수 FROM risk_alerts WHERE status <> '종결' AND severity = 4"),
      w('위험 등급 알림에 걸린 금액', '끝나지 않은 위험 등급 알림의 관련 금액', 's', one('금액', 'krw'), `SELECT coalesce(sum(m), 0) AS 금액 FROM (
  SELECT max(abs(a.amount_krw)) AS m FROM risk_alerts a WHERE a.status <> '종결' AND a.severity = 4 AND a.ref_type <> 'kri'
  GROUP BY a.entity_code, ${dealSql('a')}
)`, '끝나지 않은 위험 등급 알림의 관련 금액입니다. 같은 거래는 한 번만 더하고 비율형 지표의 금액은 뺍니다.'),
      w('법인과 업무별 위험도', '법인별 업무별 위험도', 'l', chart('heat', '업무', '위험도', 'int', '법인'), `SELECT e.short_name AS 법인, ${PROCESS_SQL('s.process')} AS 업무, round(s.score, 0) AS 위험도
FROM risk_scores s ${NAME} s.entity_code
WHERE s.score_date = (SELECT max(score_date) FROM risk_scores WHERE score_date <= :today) AND s.process <> 'ALL'
ORDER BY CASE e.entity_type WHEN 'HQ' THEN 0 WHEN 'DOMESTIC' THEN 1 ELSE 2 END, CASE e.entity_type WHEN 'OVERSEAS' THEN e.parent_code END, e.entity_code, s.process`, '100에 가까울수록 무거운 알림이 최근에 많이 나온 곳입니다.'),
      w('법인별 위험도', '법인별 위험도', 'm', chart('hbar', '법인', '위험도', 'int'), `SELECT e.short_name AS 법인, round(s.score, 0) AS 위험도
FROM risk_scores s ${NAME} s.entity_code
WHERE s.process = 'ALL' AND s.score_date = (SELECT max(score_date) FROM risk_scores WHERE score_date <= :today)
ORDER BY s.score DESC`),
      w('달마다 새로 나온 알림', '월별 심각도별 알림 건수', 'm', chart('line', '월', '알림수', 'int', '심각도'), `SELECT substr(event_date, 1, 7) AS 월, ${SEVERITY_SQL('severity')} AS 심각도, count(*) AS 알림수
FROM risk_alerts WHERE ${YEAR('event_date')} AND severity >= 2 GROUP BY 월, severity ORDER BY 월, severity DESC`, '거래가 있었던 날을 기준으로 셉니다. 이번 달은 오늘까지의 값입니다.'),
      w('먼저 볼 알림', '끝나지 않은 경고 등급 이상 알림', 'l', TABLE, `SELECT 알림번호, 법인, 제목, 관련금액, 발생일, 처리기한 FROM (
  SELECT a.alert_id AS 알림번호, e.short_name AS 법인, a.title AS 제목, a.amount_krw AS 관련금액, a.event_date AS 발생일, a.due_date AS 처리기한,
    a.entity_code AS 법인코드, ${dealSql('a')} AS 거래, row_number() OVER (ORDER BY ${PRIORITY} DESC, ${PRIORITY_THEN}) AS 순서
  FROM risk_alerts a ${NAME} a.entity_code WHERE ${BIG_OPEN}
) GROUP BY 법인코드, 거래 ORDER BY min(순서) LIMIT 12`, "알림 화면의 '먼저 볼 순서'와 같은 순서입니다. 같은 거래를 여러 지표가 찾았으면 하나만 보입니다."),
    ],
  },
  {
    id: 'handling', name: '알림 처리', words: ['처리', '기한', '담당', '밀린', '소명', '종결', '업무량', '대응'],
    widgets: [
      w('기한이 지난 알림', '처리 기한이 지난 알림은 몇 건이야?', 's', one('건수', 'int'), "SELECT count(*) AS 건수 FROM risk_alerts WHERE status <> '종결' AND due_date < :today"),
      w('법인별 기한 지난 알림', '법인별 기한이 지난 알림 건수', 'm', chart('hbar', '법인', '건수', 'int'), `SELECT e.short_name AS 법인, count(*) AS 건수
FROM risk_alerts a ${NAME} a.entity_code WHERE a.status <> '종결' AND a.due_date < :today GROUP BY a.entity_code ORDER BY 건수 DESC`),
      w('처리 단계별 알림', '최근 90일 처리 상태별 알림 건수', 'm', chart('bar', '처리단계', '건수', 'int'), `SELECT status AS 처리단계, count(*) AS 건수 FROM risk_alerts WHERE ${days('event_date', 90)}
GROUP BY status ORDER BY CASE status WHEN '신규' THEN 1 WHEN '확인중' THEN 2 WHEN '소명요청' THEN 3 WHEN '소명완료' THEN 4 WHEN '조치중' THEN 5 ELSE 6 END`, '최근 90일에 생긴 알림입니다.'),
      w('업무별로 끝나지 않은 알림', '업무별 끝나지 않은 알림 건수', 'm', chart('hbar', '업무', '건수', 'int'), `SELECT ${PROCESS_SQL('process')} AS 업무, count(*) AS 건수 FROM risk_alerts WHERE status <> '종결' GROUP BY process ORDER BY 건수 DESC`),
      w('끝내기까지 걸린 날', '최근 90일 법인별 평균 처리 일수', 'm', chart('bar', '법인', '걸린날', 'days'), `SELECT e.short_name AS 법인, round(avg(julianday(a.closed_at) - julianday(a.detected_at)), 1) AS 걸린날
FROM risk_alerts a ${NAME} a.entity_code WHERE a.status = '종결' AND a.verdict IS NOT '조건해소' AND ${days('a.closed_at', 90)} GROUP BY a.entity_code ORDER BY 걸린날 DESC`, '최근 90일에 사람이 끝낸 알림의 평균입니다.'),
    ],
  },
  {
    id: 'card', name: '법인카드', words: ['카드', '접대비', '회식', '가맹점', '유흥', '상품권', '경비', '정산'],
    widgets: [
      w('확인할 카드 사용', null, 's', one('건수', 'int'), `SELECT ${got('card_transactions', 'count(DISTINCT a.entity_code || a.ref_id)')} AS 건수 FROM risk_alerts a WHERE ${FLAGGED} AND a.status <> '종결' AND ${days('a.event_date', 90)}`, '최근 90일 사용 가운데 아직 끝나지 않은 건입니다.'),
      w('정산이 밀린 금액', '최근 24개월 30일 넘게 정산하지 않은 카드 사용액', 's', one('금액', 'krw'), "SELECT sum(CASE WHEN settlement_status = '미정산' AND approval_status IS NOT '취소' AND used_at < date(:today, '-30 day') THEN amount_krw ELSE 0 END) AS 금액 FROM card_transactions WHERE settlement_status <> '' AND amount_krw <> ''", '쓴 지 30일이 넘도록 정산하지 않은 금액입니다.'),
      w('달마다 쓴 법인카드', '최근 12개월 월별 법인카드 사용액', 'm', chart('line', '월', '사용금액', 'krw'), `SELECT substr(used_at, 1, 7) AS 월, sum(amount_krw) AS 사용금액 FROM card_transactions WHERE ${YEAR('used_at')} AND approval_status IS NOT '취소' GROUP BY 월 ORDER BY 월`, NOW),
      w('확인할 사용의 유형', null, 'm', chart('hbar', '유형', '건수', 'int'), `SELECT a.indicator_name AS 유형, count(*) AS 건수 FROM risk_alerts a WHERE ${FLAGGED} AND a.status <> '종결' AND ${days('a.event_date', 90)} GROUP BY a.indicator_id, a.indicator_name ORDER BY 건수 DESC`),
      w('요일과 시간대별 사용', null, 'l', chart('heat', '시간대', '건수', 'int', '요일'), `SELECT CASE strftime('%w', used_at) WHEN '0' THEN '일' WHEN '1' THEN '월' WHEN '2' THEN '화' WHEN '3' THEN '수' WHEN '4' THEN '목' WHEN '5' THEN '금' ELSE '토' END AS 요일,
  CASE WHEN h < 6 THEN '새벽' WHEN h < 11 THEN '아침' WHEN h < 14 THEN '점심' WHEN h < 18 THEN '오후' WHEN h < 22 THEN '저녁' ELSE '밤' END AS 시간대, count(*) AS 건수
FROM (SELECT used_at, CAST(substr(used_at, 12, 2) AS INTEGER) AS h FROM card_transactions WHERE ${days('used_at', 90)} AND substr(used_at, 12) > '00:00:00' AND approval_status IS NOT '취소')
GROUP BY strftime('%w', used_at), 시간대 ORDER BY (strftime('%w', used_at) + 6) % 7, min(h)`, '주말과 밤에 몰린 칸이 있는지 봅니다. 최근 90일이고, 시각이 없는 사용은 뺍니다.'),
      w('확인할 건이 많은 분', null, 'l', TABLE, `SELECT e.short_name AS 법인, coalesce(p.emp_name, t.emp_id) AS 이름, p.position AS 직위, count(DISTINCT t.txn_id) AS 확인할건수, count(DISTINCT a.indicator_id) AS 유형수, max(t.used_at) AS 마지막사용
FROM risk_alerts a JOIN card_transactions t ON t.entity_code = a.entity_code AND t.txn_id = a.ref_id LEFT JOIN employees p ON p.entity_code = t.entity_code AND p.emp_id = t.emp_id ${NAME} t.entity_code
WHERE ${FLAGGED} AND a.status <> '종결' AND ${days('t.used_at', 90)} AND t.emp_id <> '' GROUP BY t.entity_code, t.emp_id ORDER BY 유형수 DESC, 확인할건수 DESC LIMIT 10`),
      w('업종별 사용금액', '최근 90일 업종별 카드 사용액', 'm', chart('hbar', '업종', '사용금액', 'krw'), `SELECT merchant_category AS 업종, sum(amount_krw) AS 사용금액 FROM card_transactions WHERE ${days('used_at', 90)} AND approval_status IS NOT '취소' AND merchant_category <> '' GROUP BY merchant_category ORDER BY 사용금액 DESC LIMIT 12`),
    ],
  },
  {
    id: 'purchase', name: '구매와 지급', words: ['구매', '발주', '지급', '송장', '거래처', '수의계약', '입찰', '계좌', '매입', '송금'],
    widgets: [
      w('최근 30일 지급', '최근 30일 지급액', 's', one('지급금액', 'krw'), `SELECT sum(CASE WHEN ${days('paid_at', 30)} THEN amount_krw ELSE 0 END) AS 지급금액 FROM payments WHERE amount_krw <> ''`),
      w('바뀐 계좌로 나간 지급', null, 's', one('건수', 'int'), `SELECT ${got('vendor_changes', 'count(*)')} AS 건수 FROM risk_alerts WHERE indicator_id = 'P2P-07' AND status <> '종결'`, '거래처 계좌를 바꾼 직후에 나간 지급 가운데 아직 끝나지 않은 건입니다.'),
      w('달마다 발주와 지급', '최근 12개월 월별 발주액과 지급액', 'l', chart('line', '월', ['발주금액', '지급금액'], 'krw'), `SELECT 월, ${got("purchase_orders WHERE amount_krw <> ''", 'sum(발주)')} AS 발주금액, ${got("payments WHERE amount_krw <> ''", 'sum(지급)')} AS 지급금액 FROM (
  SELECT substr(po_date, 1, 7) AS 월, amount_krw AS 발주, 0 AS 지급 FROM purchase_orders WHERE ${YEAR('po_date')} AND status IS NOT '취소'
  UNION ALL SELECT substr(paid_at, 1, 7), 0, amount_krw FROM payments WHERE ${YEAR('paid_at')}
) GROUP BY 월 ORDER BY 월`, NOW),
      w('수의계약 비중', '최근 90일 법인별 수의계약 비중', 'm', chart('hbar', '법인', '수의계약비중', 'pct'), `SELECT e.short_name AS 법인, round(100.0 * sum(CASE WHEN o.contract_method = '수의계약' THEN o.amount_krw ELSE 0 END) / sum(o.amount_krw), 1) AS 수의계약비중
FROM purchase_orders o ${NAME} o.entity_code WHERE ${days('o.po_date', 90)} AND o.status IS NOT '취소' AND o.contract_method <> '' GROUP BY o.entity_code HAVING sum(o.amount_krw) > 0 ORDER BY 수의계약비중 DESC`, '최근 90일 발주금액 가운데 경쟁 없이 맺은 몫입니다.'),
      w('혼자 작성하고 승인한 지급', '최근 90일 작성한 사람이 승인한 법인별 지급액', 'm', chart('bar', '법인', '금액', 'krw'), `SELECT e.short_name AS 법인, sum(p.amount_krw) AS 금액 FROM payments p ${NAME} p.entity_code WHERE p.created_by = p.approved_by AND ${days('p.paid_at', 90)} GROUP BY p.entity_code ORDER BY 금액 DESC`, '최근 90일에 다른 사람의 확인 없이 나간 돈입니다.'),
      w('지급이 많은 거래처', '최근 90일 거래처별 지급액 상위 10', 'm', chart('hbar', '거래처', '지급금액', 'krw'), `SELECT coalesce(v.vendor_name, x.vendor_id) AS 거래처, x.s AS 지급금액 FROM (SELECT entity_code, vendor_id, sum(amount_krw) AS s FROM payments WHERE ${days('paid_at', 90)} AND vendor_id <> '' GROUP BY entity_code, vendor_id ORDER BY s DESC LIMIT 10) x
LEFT JOIN vendors v ON v.entity_code = x.entity_code AND v.vendor_id = x.vendor_id ORDER BY 지급금액 DESC`, '최근 90일입니다.'),
    ],
  },
  {
    id: 'sales', name: '매출과 채권', words: ['매출', '채권', '반품', '연체', '고객', '여신', '미수', '수금', '할인'],
    widgets: [
      w('90일 넘게 받지 못한 돈', '90일 넘게 연체된 채권 합계', 's', one('금액', 'krw'), `SELECT sum(CASE WHEN r.status IS NOT '완납' AND r.due_date < date(:today, '-90 day') THEN r.amount_krw - coalesce(r.collected_krw, 0) ELSE 0 END) AS 금액 FROM ar_invoices r
WHERE r.due_date <> '' AND r.amount_krw <> '' AND ${PAID_KNOWN('r')}`),
      w('달마다 매출과 반품', '최근 12개월 월별 매출과 반품액', 'l', chart('line', '월', ['매출', '반품'], 'krw'), `SELECT 월, ${got("ar_invoices WHERE revenue_date <> '' AND amount_krw <> ''", 'sum(s)')} AS 매출, ${got("sales_returns WHERE return_date <> '' AND amount_krw <> ''", 'sum(r)')} AS 반품 FROM (
  SELECT substr(revenue_date, 1, 7) AS 월, amount_krw AS s, 0 AS r FROM ar_invoices WHERE ${YEAR('revenue_date')}
  UNION ALL SELECT substr(return_date, 1, 7), 0, amount_krw FROM sales_returns WHERE ${YEAR('return_date')}
) GROUP BY 월 ORDER BY 월`, NOW),
      w('받지 못한 돈의 밀린 기간', null, 'm', chart('bar', '밀린기간', '금액', 'krw'), `SELECT CASE WHEN d < 0 THEN '기한 전' WHEN d <= 30 THEN '30일 안' WHEN d <= 90 THEN '90일 안' ELSE '90일 넘음' END AS 밀린기간, sum(amt) AS 금액
FROM (SELECT days_between(r.due_date, :today) AS d, r.amount_krw - coalesce(r.collected_krw, 0) AS amt FROM ar_invoices r WHERE r.status IS NOT '완납' AND r.due_date <> '' AND ${PAID_KNOWN('r')}) WHERE amt > 0 GROUP BY 밀린기간 ORDER BY min(d)`),
      w('여신 한도에 가까운 고객', null, 'm', chart('hbar', '고객', '한도대비', 'pct'), `SELECT c.customer_name AS 고객, round(100.0 * o.s / c.credit_limit_krw, 0) AS 한도대비
FROM (SELECT r.entity_code, r.customer_id, sum(r.amount_krw - coalesce(r.collected_krw, 0)) AS s FROM ar_invoices r WHERE r.status IS NOT '완납' AND ${PAID_KNOWN('r')} GROUP BY r.entity_code, r.customer_id) o
JOIN customers c ON c.entity_code = o.entity_code AND c.customer_id = o.customer_id WHERE c.credit_limit_krw > 0 AND o.s > 0 ORDER BY 한도대비 DESC LIMIT 10`, '100%를 넘으면 한도를 넘겨 판 것입니다.'),
      w('승인 없는 큰 할인', '최근 180일 승인 없는 할인', 'l', TABLE, `SELECT e.short_name AS 법인, o.so_date AS 수주일, coalesce(c.customer_name, o.customer_id) AS 고객, o.discount_pct AS 할인율, o.amount_krw AS 수주금액
FROM sales_orders o LEFT JOIN customers c ON c.entity_code = o.entity_code AND c.customer_id = o.customer_id ${NAME} o.entity_code
WHERE ${days('o.so_date', 180)} AND o.status IS NOT '취소' AND o.discount_pct >= 15 AND (o.approver_id IS NULL OR o.approver_id = o.salesperson_id)
  AND ${sent('o', 'sales_orders', "approver_id <> ''")} ORDER BY o.so_date DESC LIMIT 15`, '최근 180일 수주 가운데 15% 넘게 깎아 준 건입니다.'),
      kri('O2C-07', '매출채권 회수일수', '판 돈을 받기까지 걸리는 날입니다.', 'days'),
    ],
  },
  {
    id: 'stock', name: '재고와 생산', words: ['재고', '폐기', '창고', '실사', '생산', '불량', '품질'],
    widgets: [
      w('지난달 말 재고', '지난달 재고 금액', 's', one('재고금액', 'krw'), 'SELECT sum(value_krw) AS 재고금액 FROM inventory_balances WHERE month = (SELECT max(month) FROM inventory_balances WHERE month < substr(:today, 1, 7))'),
      w('조정으로 줄어든 재고', null, 'm', chart('bar', '법인', '줄인금액', 'krw'), `SELECT e.short_name AS 법인, -sum(a.value_krw) AS 줄인금액 FROM inventory_adjustments a ${NAME} a.entity_code WHERE a.value_krw < 0 AND ${days('a.adj_date', 90)} GROUP BY a.entity_code ORDER BY 줄인금액 DESC`, '최근 90일의 폐기, 파손, 실사 차이를 더한 금액입니다.'),
      w('재고를 줄인 까닭', null, 'm', chart('hbar', '까닭', '줄인금액', 'krw'), `SELECT reason AS 까닭, -sum(value_krw) AS 줄인금액 FROM inventory_adjustments WHERE value_krw < 0 AND reason <> '' AND ${days('adj_date', 90)} GROUP BY reason ORDER BY 줄인금액 DESC`),
      kri('INV-04', '재고 회전일수', '숫자가 클수록 재고가 천천히 팔립니다.', 'days'),
      kri('INV-05', '생산 불량률', '만든 것 가운데 불량의 비율입니다.', 'pct'),
      w('오래 움직이지 않은 재고', '금액 상관없이 180일 넘게 움직이지 않은 재고', 'l', TABLE, `SELECT e.short_name AS 법인, coalesce(m.item_name, b.item_code) AS 품목, b.warehouse AS 창고, b.last_movement_date AS 마지막움직인날, b.value_krw AS 재고금액
FROM inventory_balances b LEFT JOIN items m ON m.entity_code = b.entity_code AND m.item_code = b.item_code ${NAME} b.entity_code
WHERE b.month = (SELECT max(month) FROM inventory_balances WHERE month < substr(:today, 1, 7)) AND b.last_movement_date < date(:today, '-180 day') AND b.value_krw > 0 ORDER BY b.value_krw DESC LIMIT 15`),
    ],
  },
  {
    id: 'finance', name: '손익과 자금', words: ['손익', '이익', '자금', '현금', '결산', '부채', '환율', '환헤지', '재무', '영업이익'],
    widgets: [
      w('지난달 매출', '지난달 결산 매출', 's', one('매출', 'krw'), `SELECT sum(revenue_krw) AS 매출 FROM monthly_financials WHERE month = ${LAST_MONTH}`, '결산 자료의 매출로, 반품을 뺀 금액입니다.'),
      w('달마다 매출과 영업이익', '최근 13개월 월별 결산 매출과 영업이익', 'l', chart('line', '월', ['매출', '영업이익'], 'krw'), `SELECT month AS 월, sum(revenue_krw) AS 매출, sum(operating_profit_krw) AS 영업이익 FROM monthly_financials WHERE month >= substr(date(:today, 'start of month', '-12 months'), 1, 7) GROUP BY month ORDER BY month`),
      w('법인별 영업이익률', '최근 4개월 법인별 영업이익률', 'm', chart('hbar', '법인', '영업이익률', 'pct'), `SELECT e.short_name AS 법인, round(100.0 * sum(f.operating_profit_krw) / sum(f.revenue_krw), 1) AS 영업이익률
FROM monthly_financials f ${NAME} f.entity_code WHERE f.month >= substr(date(:today, 'start of month', '-3 months'), 1, 7) GROUP BY f.entity_code HAVING sum(f.revenue_krw) > 0 ORDER BY 영업이익률 DESC`, '최근 석 달입니다.'),
      kri('SUB-02', '결산 소요일', '달이 끝나고 결산을 마치기까지 걸린 날입니다.', 'days'),
      w('법인별 보유 현금', '지난달 법인별 보유 현금', 'm', chart('bar', '법인', '현금', 'krw'), `SELECT e.short_name AS 법인, f.cash_krw AS 현금 FROM monthly_financials f ${NAME} f.entity_code WHERE f.month = ${LAST_MONTH} ORDER BY 현금 DESC`, '지난달 말 잔액입니다.'),
      w('매출 규모와 영업이익률', '최근 4개월 법인별 결산 매출과 영업이익률', 'm', chart('scatter', '매출', '영업이익률', 'pct', '법인'), `SELECT e.short_name AS 법인, sum(f.revenue_krw) AS 매출, round(100.0 * sum(f.operating_profit_krw) / sum(f.revenue_krw), 1) AS 영업이익률
FROM monthly_financials f ${NAME} f.entity_code WHERE f.month >= substr(date(:today, 'start of month', '-3 months'), 1, 7) GROUP BY f.entity_code HAVING sum(f.revenue_krw) > 0`),
    ],
  },
  {
    id: 'access', name: '계정과 보안', words: ['계정', '권한', '퇴직자', '퇴사자', '로그인', '다운로드', '보안', '접속', '유출'],
    widgets: [
      w('퇴사한 분의 살아 있는 계정', '퇴직자의 활성 계정은 몇 개야?', 's', one('계정수', 'int'), `SELECT CASE WHEN EXISTS (SELECT 1 FROM user_accounts WHERE status <> '' AND emp_id <> '') AND EXISTS (SELECT 1 FROM employees WHERE status <> '' OR resign_date <> '') THEN count(*) END AS 계정수
FROM user_accounts u JOIN employees p ON p.entity_code = u.entity_code AND p.emp_id = u.emp_id WHERE u.status = '활성' AND (p.resign_date < date(:today, '-1 day') OR (p.resign_date IS NULL AND p.status = '퇴직'))`),
      w('날마다 로그인 실패', '최근 30일 날짜별 로그인 실패 건수', 'm', chart('line', '날짜', '실패횟수', 'int'), `SELECT substr(accessed_at, 1, 10) AS 날짜, count(*) AS 실패횟수 FROM access_logs WHERE action = '로그인실패' AND ${days('accessed_at', 30)} GROUP BY 날짜 ORDER BY 날짜`, '최근 30일입니다.'),
      w('한 번에 많이 내려받은 기록', '최근 90일 내려받은 자료가 많은 기록 상위 10', 'l', TABLE, `SELECT e.short_name AS 법인, coalesce(p.emp_name, g.emp_id, g.account_id) AS 이름, g.system_name AS 시스템, g.accessed_at AS 접속일시, g.record_count AS 내려받은건수, p.resign_date AS 퇴사일
FROM access_logs g LEFT JOIN employees p ON p.entity_code = g.entity_code AND p.emp_id = g.emp_id ${NAME} g.entity_code WHERE g.action = '다운로드' AND ${days('g.accessed_at', 90)} ORDER BY g.record_count DESC LIMIT 10`),
      w('특권 계정 비중', '법인별 특권 계정 비중', 'm', chart('hbar', '법인', '특권비중', 'pct'), `SELECT e.short_name AS 법인, round(100.0 * sum(u.privilege = '특권') / count(*), 1) AS 특권비중 FROM user_accounts u ${NAME} u.entity_code WHERE u.status = '활성' GROUP BY u.entity_code ORDER BY 특권비중 DESC`),
      w('시스템별 오래 쓰지 않은 계정', '시스템별 60일 넘게 로그인하지 않은 활성 계정 수', 'm', chart('bar', '시스템', '계정수', 'int'), `SELECT u.system_name AS 시스템, count(*) AS 계정수 FROM user_accounts u WHERE u.status = '활성' AND u.system_name <> '' AND coalesce(u.last_login_date, u.created_date) < date(:today, '-60 day')
  AND ${sent('u', 'user_accounts', "last_login_date <> ''")} GROUP BY u.system_name ORDER BY 계정수 DESC`, '60일 넘게 로그인하지 않은 계정입니다.'),
    ],
  },
  {
    id: 'people', name: '인사와 안전', words: ['인사', '급여', '초과근무', '퇴직률', '안전', '사고', '재해', '근로', '직원'],
    widgets: [
      w('재직 중인 임직원', '재직 중인 임직원은 몇 명이야?', 's', one('인원', 'int'), "SELECT sum(status = '재직') AS 인원 FROM employees WHERE status <> ''"),
      w('올해 안전사고', '올해 아차사고를 뺀 안전사고 건수', 's', one('건수', 'int'), "SELECT sum(occurred_at >= substr(:today, 1, 4) || '-01-01' AND severity <> '아차사고') AS 건수 FROM safety_incidents WHERE occurred_at <> '' AND severity <> ''", '아차사고는 뺀 수입니다.'),
      w('달마다 평균 초과근무', '최근 12개월 월별 평균 초과근무 시간', 'm', chart('line', '월', '초과근무시간', 'hours'), "SELECT month AS 월, round(avg(overtime_hours), 1) AS 초과근무시간 FROM payroll WHERE month >= substr(date(:today, 'start of month', '-11 months'), 1, 7) GROUP BY month ORDER BY month", '한 사람의 한 달 평균입니다.'),
      w('사업장별 안전사고', '최근 12개월 사업장별 사고 건수', 'm', chart('hbar', '사업장', '건수', 'int'), `SELECT site AS 사업장, count(*) AS 건수 FROM safety_incidents WHERE ${YEAR('occurred_at')} AND site <> '' GROUP BY site ORDER BY 건수 DESC LIMIT 10`, '최근 열두 달이며 아차사고도 셉니다.'),
      w('달마다 급여 총액', '최근 12개월 월별 급여 총액', 'm', chart('bar', '월', '급여총액', 'krw'), "SELECT month AS 월, sum(gross_pay_krw) AS 급여총액 FROM payroll WHERE month >= substr(date(:today, 'start of month', '-11 months'), 1, 7) GROUP BY month ORDER BY month"),
    ],
  },
  {
    id: 'overseas', name: '해외법인', words: ['해외', '현지', '베트남', '중국', '미국', '독일', '유럽', '인도네시아', '내부거래'],
    widgets: [
      w('해외법인 매출', '최근 13개월 해외법인의 월별 법인별 결산 매출', 'm', chart('line', '월', '매출', 'krw', '법인'), `SELECT f.month AS 월, e.short_name AS 법인, f.revenue_krw AS 매출 FROM monthly_financials f ${NAME} f.entity_code WHERE e.entity_type = 'OVERSEAS' AND f.month >= substr(date(:today, 'start of month', '-12 months'), 1, 7) ORDER BY f.month, 법인`),
      w('매출 1억 원당 접대비', null, 'm', chart('hbar', '법인', '접대비', 'krw'), `SELECT e.short_name AS 법인, round(100000000.0 * (SELECT coalesce(sum(t.amount_krw), 0) FROM card_transactions t WHERE t.entity_code = f.entity_code AND t.purpose = '접대비' AND t.approval_status IS NOT '취소' AND t.used_at >= min(f.month) || '-01' AND t.used_at < date(max(f.month) || '-01', '+1 month')) / sum(f.revenue_krw), 0) AS 접대비
FROM monthly_financials f ${NAME} f.entity_code WHERE e.entity_type = 'OVERSEAS' AND f.month >= substr(date(:today, 'start of month', '-3 months'), 1, 7)
  AND ${sent('f', 'card_transactions', "purpose <> '' AND amount_krw <> ''")} GROUP BY f.entity_code HAVING sum(f.revenue_krw) > 0 ORDER BY 접대비 DESC`, '규모가 다른 법인을 견주려고 매출로 나눴습니다. 최근 석 달입니다.'),
      w('현금으로 나간 지급', '최근 180일 법인별 현금 지급액', 'm', chart('bar', '법인', '현금지급', 'krw'), `SELECT e.short_name AS 법인, sum(p.amount_krw) AS 현금지급 FROM payments p ${NAME} p.entity_code WHERE p.method = '현금' AND ${days('p.paid_at', 180)} GROUP BY p.entity_code ORDER BY 현금지급 DESC`, '최근 180일입니다.'),
      w('기준을 넘은 지표', null, 'l', TABLE, `SELECT e.short_name AS 법인, ${METRIC_SQL('k.indicator_id')} AS 지표, ${VALUE_SQL('k')} AS 값, CASE k.level WHEN 3 THEN '위험' WHEN 2 THEN '경고' ELSE '주의' END AS 단계
FROM kri_values k ${NAME} k.entity_code WHERE e.entity_type = 'OVERSEAS' AND k.month = (SELECT max(month) FROM kri_values WHERE month < substr(:today, 1, 7)) AND k.level >= 1 AND k.value <> round(k.value) ORDER BY k.level DESC, 법인`),
      w('해외법인 위험도', '해외법인 위험도', 'm', chart('bar', '법인', '위험도', 'int'), `SELECT e.short_name AS 법인, round(s.score, 0) AS 위험도 FROM risk_scores s ${NAME} s.entity_code WHERE e.entity_type = 'OVERSEAS' AND s.process = 'ALL' AND s.score_date = (SELECT max(score_date) FROM risk_scores WHERE score_date <= :today) ORDER BY 위험도 DESC`),
    ],
  },
];

/** 목표에 어울리는 주제. 가장 잘 맞는 것부터 셋까지 */
export function topicsFor(goal: string): Topic[] {
  const t = goal.replace(/\s+/g, '').toLowerCase();
  return TOPICS.map((x) => ({ x, n: x.words.reduce((a, k) => a + (t.includes(k) ? (x.id === 'overview' ? 1 : 2) : 0), 0) })).filter((r) => r.n > 0).sort((a, b) => b.n - a.n).slice(0, 3).map((r) => r.x);
}

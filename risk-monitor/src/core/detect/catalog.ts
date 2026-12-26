// Rule 지표와 AI 탐지기의 정의(이름·논리·기준값). 실제 계산은 rules/ 와 ai/ 에 있다.
import type { DetectorMeta, IndicatorMeta, IndicatorParam, ProcessCode, Severity, Thresholds, ValueFormat } from '../types.ts';

type ParamOpt = Partial<Omit<IndicatorParam, 'key' | 'label' | 'type' | 'default'>>;
const days = (key: string, label: string, def: number, o: ParamOpt = {}): IndicatorParam => ({ key, label, type: 'int', default: def, min: 0, max: 365, step: 1, unit: '일', ...o });
const int = (key: string, label: string, def: number, unit: string, o: ParamOpt = {}): IndicatorParam => ({ key, label, type: 'int', default: def, min: 0, step: 1, unit, ...o });
const pct = (key: string, label: string, def: number, o: ParamOpt = {}): IndicatorParam => ({ key, label, type: 'pct', default: def, min: 0, max: 100, step: 0.5, unit: '%', ...o });
const krw = (key: string, label: string, def: number, o: ParamOpt = {}): IndicatorParam => ({ key, label, type: 'krw', default: def, min: 0, step: 100000, unit: '원', ...o });
const list = (key: string, label: string, def: string[], o: ParamOpt = {}): IndicatorParam => ({ key, label, type: 'list', default: def, ...o });

const COUNT: Thresholds = { warn: 1, alert: 3, critical: 6 };

interface ExOpt { params?: IndicatorParam[]; thresholds?: Thresholds; tables: string[]; needs?: string[]; partly?: string[]; whole?: string[] }
const ex = (id: string, name: string, severity: Severity, logic: string, why: string, o: ExOpt): IndicatorMeta => ({
  id, name, process: id.slice(0, 3) as ProcessCode, kind: 'exception', severity, logic, why,
  params: o.params ?? [], thresholds: o.thresholds ?? COUNT, direction: 'high', unit: '건', format: 'int', tables: o.tables, needs: o.needs, partly: o.partly, whole: o.whole,
});
interface MeOpt { direction?: 'high' | 'low'; unit: string; format: ValueFormat; tables: string[]; needs?: string[]; whole?: string[]; params?: IndicatorParam[] }
const me = (id: string, name: string, logic: string, why: string, t: [number, number, number], o: MeOpt): IndicatorMeta => ({
  id, name, process: id.slice(0, 3) as ProcessCode, kind: 'metric', severity: 2, logic, why,
  params: o.params ?? [], thresholds: { warn: t[0], alert: t[1], critical: t[2] }, direction: o.direction ?? 'high', unit: o.unit, format: o.format, tables: o.tables, needs: o.needs, whole: o.whole,
});

/** 휴일·심야 판단에 함께 쓰는 시간대 */
const night = (from: number, to: number): IndicatorParam[] => [
  int('night_from', '심야 시작', from, '시', { max: 23 }), int('night_to', '심야 끝', to, '시', { max: 12 }),
];

export const INDICATORS: IndicatorMeta[] = [
  // ───────────── 구매와 지급 ─────────────
  ex('P2P-01', '중복 지급', 3, '같은 거래처에 같은 금액을 {days}일 안에 다시 보냈고 송장번호가 같은 지급', '같은 청구서로 두 번 나간 돈은 늦게 알수록 돌려받기 어렵습니다.',
    { params: [days('days', '비교 기간', 30)], tables: ['payments', 'ap_invoices'], needs: ['payments.invoice_id', 'payments.amount_krw', 'payments.vendor_id|ap_invoices.vendor_id'] }),
  ex('P2P-02', '발주 없는 송장', 2, '발주번호 없이 들어온 {min_krw} 이상 매입 송장', '발주를 건너뛰면 가격과 거래처를 확인하는 단계가 사라집니다.',
    { params: [krw('min_krw', '최소 금액', 5_000_000)], tables: ['ap_invoices'], needs: ['ap_invoices.po_no', 'ap_invoices.posting_date|ap_invoices.invoice_date', 'ap_invoices.amount_krw'] }),
  ex('P2P-03', '전결 한도를 피한 분할 발주', 3, '한 요청자가 같은 거래처에 {days}일 안에 두 번 이상 발주했고, 건별로는 전결 한도보다 작지만 합치면 한도를 넘는 묶음', '상위 결재를 피하려고 나눈 발주는 수의계약 비리의 대표 징후입니다.',
    { params: [days('days', '묶는 기간', 7, { max: 60 })], tables: ['purchase_orders', 'entities'], needs: ['purchase_orders.requester_id', 'purchase_orders.amount_krw', 'entities.approval_limit_krw'] }),
  ex('P2P-04', '전결 한도 바로 아래 발주', 2, '전결 한도의 {pct} 이상 100% 미만인 발주', '한도 바로 아래 금액이 몰리면 결재를 피하려고 금액을 맞췄을 수 있습니다.',
    { params: [pct('pct', '한도 대비 하한', 95)], thresholds: { warn: 2, alert: 4, critical: 8 }, tables: ['purchase_orders', 'entities'], needs: ['purchase_orders.amount_krw', 'entities.approval_limit_krw'] }),
  ex('P2P-05', '발주나 입고와 다른 송장', 2, '송장 단가가 발주보다 {price_pct} 넘게 높거나, 청구 수량이 입고 수량보다 {qty_pct} 넘게 많은 송장', '받지 않은 물건값이나 올려 적은 단가를 그대로 지급하게 됩니다.',
    { params: [pct('price_pct', '단가 허용 차이', 3), pct('qty_pct', '수량 허용 차이', 2)], tables: ['ap_invoices', 'purchase_orders', 'goods_receipts'], needs: ['ap_invoices.po_no', 'ap_invoices.posting_date|ap_invoices.invoice_date', 'ap_invoices.unit_price|ap_invoices.qty'], partly: ['ap_invoices.unit_price', 'purchase_orders.unit_price', 'ap_invoices.qty', 'goods_receipts.po_no', 'goods_receipts.qty'] }),
  ex('P2P-06', '작성자와 승인자가 같은 지급', 3, '작성한 사람이 직접 승인한 {min_krw} 이상 지급', '한 사람이 작성과 승인을 모두 하면 잘못된 지급을 걸러 낼 사람이 없습니다.',
    { params: [krw('min_krw', '최소 금액', 1_000_000)], tables: ['payments'], needs: ['payments.created_by', 'payments.approved_by', 'payments.amount_krw'] }),
  ex('P2P-07', '계좌 변경 직후 고액 지급', 4, '거래처 계좌를 바꾼 지 {days}일 안에 바뀐 계좌로 나간 {min_krw} 이상 지급', '거래처를 사칭한 이메일 사기는 계좌를 바꾸게 한 뒤 바로 송금을 요구합니다.',
    { params: [days('days', '변경 뒤 기간', 14, { max: 90 }), krw('min_krw', '최소 금액', 10_000_000)], tables: ['vendor_changes', 'payments', 'vendors'], needs: ['vendor_changes.field', 'vendor_changes.new_value', 'vendor_changes.changed_at', 'payments.payee_account', 'payments.vendor_id', 'payments.amount_krw', 'vendor_changes.vendor_id'] }),
  ex('P2P-08', '임직원 계좌와 같은 거래처 계좌', 4, '거래처에 등록된 계좌번호가 임직원 급여 계좌와 같은 거래처', '직원이 만든 가공 거래처로 회삿돈이 나가는 전형적인 모습입니다.',
    { tables: ['vendors', 'employees'], needs: ['vendors.bank_account', 'employees.bank_account'] }),
  ex('P2P-09', '신규 거래처 고액 거래', 2, '등록한 지 {days}일 안에 발주 합계가 {min_krw}을 넘은 거래처', '검증이 끝나지 않은 거래처에 큰 금액이 몰리면 부실이나 가공 거래일 수 있습니다.',
    { params: [days('days', '등록 뒤 기간', 60), krw('min_krw', '발주 합계', 100_000_000)], tables: ['vendors', 'purchase_orders'], needs: ['vendors.created_date', 'purchase_orders.amount_krw'] }),
  ex('P2P-10', '거래중지나 휴폐업 거래처 지급', 3, '거래중지, 휴업, 폐업 상태인 거래처에 나간 지급', '영업하지 않는 업체에 나간 돈은 가공 매입이거나 세금계산서가 무효일 수 있습니다.',
    { tables: ['payments', 'vendors'], needs: ['vendors.status', 'payments.vendor_id', 'payments.amount_krw'] }),
  ex('P2P-11', '단가 급등', 2, '같은 거래처와 품목의 지난 {months}개월 평균보다 단가가 {pct} 넘게 오른 {min_krw} 이상 발주', '근거 없는 단가 인상은 원가 부담이면서 뒷거래의 신호일 수 있습니다.',
    { params: [int('months', '비교 기간', 6, '개월', { min: 1, max: 24 }), pct('pct', '상승률', 25), krw('min_krw', '최소 금액', 5_000_000)], tables: ['purchase_orders'], needs: ['purchase_orders.item_code', 'purchase_orders.unit_price', 'purchase_orders.amount_krw'] }),
  ex('P2P-12', '입고 전 지급', 2, '물건을 받기 전에 {min_krw} 이상 나간 지급', '선급금 약정이 없다면 물건을 못 받아도 돈을 돌려받기 어렵습니다.',
    { params: [krw('min_krw', '최소 금액', 10_000_000)], tables: ['payments', 'ap_invoices', 'goods_receipts'], needs: ['payments.invoice_id', 'ap_invoices.po_no', 'goods_receipts.po_no', 'goods_receipts.gr_date', 'payments.amount_krw'], whole: ['goods_receipts'] }),
  ex('P2P-13', '사후 발주', 2, '송장 작성일이나 입고일보다 발주일이 늦은 {min_krw} 이상 발주', '먼저 사고 나중에 결재를 맞추면 승인 절차가 형식이 됩니다.',
    { params: [krw('min_krw', '최소 금액', 1_000_000)], tables: ['purchase_orders', 'ap_invoices', 'goods_receipts'], needs: ['ap_invoices.po_no|goods_receipts.po_no', 'ap_invoices.invoice_date|goods_receipts.gr_date', 'purchase_orders.amount_krw'], partly: ['ap_invoices.po_no', 'ap_invoices.invoice_date', 'goods_receipts.po_no', 'goods_receipts.gr_date'] }),
  ex('P2P-14', '한 곳만 참여한 경쟁입찰', 2, '경쟁입찰인데 참여 업체가 한 곳뿐인 {min_krw} 이상 발주', '형식만 입찰이고 실제로는 업체를 정해 두었을 수 있습니다.',
    { params: [krw('min_krw', '최소 금액', 50_000_000)], tables: ['purchase_orders'], needs: ['purchase_orders.contract_method', 'purchase_orders.bid_count', 'purchase_orders.amount_krw'] }),
  me('P2P-15', '수의계약 비중', '최근 3개월 발주금액에서 수의계약이 차지하는 비율', '경쟁 없는 계약이 늘면 단가가 오르고 유착 위험이 커집니다.', [20, 30, 40], { unit: '%', format: 'pct', tables: ['purchase_orders'], needs: ['purchase_orders.contract_method', 'purchase_orders.amount_krw'] }),
  // ───────────── 매출과 채권 ─────────────
  ex('O2C-01', '여신 한도 초과', 3, '받지 못한 매출이 여신 한도의 {pct}를 넘은 고객', '한도를 넘겨 외상으로 팔면 고객이 부도났을 때 손실이 그만큼 커집니다.',
    { params: [pct('pct', '한도 대비', 100, { max: 300 })], tables: ['ar_invoices', 'customers'], needs: ['customers.credit_limit_krw', 'ar_invoices.revenue_date', 'ar_invoices.status|ar_invoices.collected_krw', 'ar_invoices.customer_id', 'ar_invoices.amount_krw'] }),
  ex('O2C-02', '장기 연체 채권', 3, '회수 기일이 {days}일 넘게 지난 {min_krw} 이상 미수금', '오래된 미수금은 회수율이 빠르게 떨어지고 대손충당금이 필요합니다.',
    { params: [days('days', '연체일', 90), krw('min_krw', '최소 금액', 10_000_000)], thresholds: { warn: 2, alert: 5, critical: 10 }, tables: ['ar_invoices', 'customers'], needs: ['ar_invoices.due_date', 'ar_invoices.status|ar_invoices.collected_krw', 'ar_invoices.amount_krw'] }),
  ex('O2C-03', '분기 말 매출 후 반품', 3, '분기 마지막 {end_days}일 안에 매출로 잡고 {return_days}일 안에 반품된 건', '실적을 맞추려고 밀어낸 매출은 다음 분기에 되돌아옵니다.',
    { params: [days('end_days', '분기 말 구간', 5, { max: 30 }), days('return_days', '반품까지', 45)], tables: ['ar_invoices', 'sales_returns'], needs: ['sales_returns.ar_id', 'sales_returns.return_date', 'ar_invoices.revenue_date'] }),
  ex('O2C-04', '승인 없는 과다 할인', 2, '할인율이 {pct} 이상인데 승인자가 없거나 영업 담당자 본인인 수주', '승인 없는 할인은 마진을 깎고 리베이트로 이어질 수 있습니다.',
    { params: [pct('pct', '할인율', 15)], tables: ['sales_orders'], needs: ['sales_orders.so_date', 'sales_orders.discount_pct', 'sales_orders.approver_id'], partly: ['sales_orders.salesperson_id'] }),
  ex('O2C-05', '매출 기간 귀속 오류', 3, '출하한 달보다 앞선 달에 매출로 잡은 {min_krw} 이상 건', '매출을 앞당겨 잡으면 분기 실적이 부풀고 재무제표가 틀어집니다.',
    { params: [krw('min_krw', '최소 금액', 1_000_000)], tables: ['ar_invoices'], needs: ['ar_invoices.ship_date', 'ar_invoices.revenue_date', 'ar_invoices.amount_krw'] }),
  me('O2C-06', '특수관계자 매출 비중', '최근 3개월 매출에서 특수관계자 고객이 차지하는 비율', '특수관계자 거래가 많으면 가격 조정이나 일감 몰아주기를 의심받습니다.', [25, 35, 50], { unit: '%', format: 'pct', tables: ['ar_invoices', 'customers'], needs: ['ar_invoices.revenue_date', 'customers.related_party', 'ar_invoices.customer_id', 'ar_invoices.amount_krw'], whole: ['customers'] }),
  me('O2C-07', '매출채권 회수일수', '받지 못한 매출채권 ÷ 최근 3개월 매출 × 90일', '회수일수가 길어지면 현금이 묶이고 부실이 늘고 있다는 뜻입니다.', [60, 75, 90], { unit: '일', format: 'days', tables: ['ar_invoices'], needs: ['ar_invoices.revenue_date', 'ar_invoices.collected_date', 'ar_invoices.status|ar_invoices.collected_krw', 'ar_invoices.amount_krw'] }),
  ex('O2C-08', '신규 고객 고액 미수', 2, '등록한 지 {days}일 안에 미수금이 {min_krw}을 넘은 고객', '거래 이력이 없는 고객에게 큰 외상을 주면 사기 거래를 놓칠 수 있습니다.',
    { params: [days('days', '등록 뒤 기간', 90), krw('min_krw', '미수금', 100_000_000)], tables: ['customers', 'ar_invoices'], needs: ['customers.created_date', 'ar_invoices.revenue_date', 'ar_invoices.status|ar_invoices.collected_krw', 'ar_invoices.customer_id', 'ar_invoices.amount_krw'] }),
  // ───────────── 결산과 회계 ─────────────
  ex('R2R-01', '휴일이나 심야의 수기 전표', 2, '주말, 공휴일, {night_from}시~{night_to}시에 손으로 입력한 {min_krw} 이상 전표', '아무도 없는 시간의 수기 전표는 회계 부정 점검에서 가장 먼저 봅니다.',
    { params: [...night(22, 6), krw('min_krw', '최소 금액', 10_000_000)], tables: ['journal_entries', 'holidays', 'entities'], needs: ['journal_entries.source', 'journal_entries.entry_at', 'journal_entries.amount_krw'], partly: ['journal_entries.entry_at@time'] }),
  ex('R2R-02', '마감 뒤 소급 전표', 3, '지난달 날짜로 전기했지만 월말에서 {days}일 넘게 지나 입력한 수기 전표', '마감한 달의 숫자를 나중에 바꾸면 이미 보고한 실적이 달라집니다.',
    { params: [days('days', '마감 여유', 10, { max: 60 }), krw('min_krw', '최소 금액', 1_000_000)], tables: ['journal_entries'], needs: ['journal_entries.source', 'journal_entries.entry_at', 'journal_entries.posting_date', 'journal_entries.amount_krw'] }),
  ex('R2R-03', '끝자리가 반듯한 고액 수기 전표', 1, '천만 원 단위로 딱 떨어지는 {min_krw} 이상 수기 전표', '추정이나 끼워 맞춘 금액은 끝자리가 반듯한 경우가 많습니다.',
    { params: [krw('min_krw', '최소 금액', 50_000_000)], tables: ['journal_entries'], needs: ['journal_entries.source', 'journal_entries.entry_at', 'journal_entries.amount_krw'] }),
  ex('R2R-04', '작성자와 승인자가 같은 전표', 3, '작성자가 직접 승인했거나 승인자가 없는 {min_krw} 이상 수기 전표', '검토 없는 수기 전표는 내부회계관리제도 평가에서 미비점으로 지적되고, 금액과 빈도에 따라 중요한 취약점이 될 수 있습니다.',
    { params: [krw('min_krw', '최소 금액', 1_000_000)], tables: ['journal_entries'], needs: ['journal_entries.source', 'journal_entries.entry_at', 'journal_entries.created_by', 'journal_entries.approved_by', 'journal_entries.amount_krw'] }),
  ex('R2R-05', '의심스러운 적요', 2, '적요에 "{words}" 같은 말이 들어간 {min_krw} 이상 수기 전표', '무엇을 왜 고쳤는지 설명하지 않는 전표는 근거를 확인해야 합니다.',
    { params: [list('words', '찾을 말', ['임시', '차이 조정', '맞춤', '지시', '대표님', '원인불명', '추후 정리']), krw('min_krw', '최소 금액', 5_000_000)], tables: ['journal_entries'], needs: ['journal_entries.source', 'journal_entries.entry_at', 'journal_entries.description', 'journal_entries.amount_krw'] }),
  ex('R2R-06', '오래된 가지급금', 2, '{days}일이 지나도 정리하지 않은 {min_krw} 이상 가지급금', '정리되지 않은 가지급금은 횡령을 감추거나 세무상 인정이자로 이어집니다.',
    { params: [days('days', '경과일', 60), krw('min_krw', '최소 금액', 1_000_000)], tables: ['journal_entries', 'accounts'], needs: ['journal_entries.posting_date', 'journal_entries.account_debit', 'journal_entries.cleared_date', 'journal_entries.amount_krw', 'accounts.account_name'] }),
  ex('R2R-07', '고정자산 저가 처분과 단기 처분', 3, '장부가액의 {pct} 아래로 팔았거나 산 지 {months}개월 안에 판 자산', '자산을 싸게 넘기고 뒤로 이익을 받는 거래일 수 있습니다.',
    { params: [pct('pct', '장부가액 대비', 50), int('months', '보유 기간', 12, '개월', { max: 60 })], tables: ['fixed_assets'], needs: ['fixed_assets.disposed_date', 'fixed_assets.disposal_price_krw'], partly: ['fixed_assets.book_value_krw', 'fixed_assets.acquired_date'] }),
  me('R2R-08', '공사 예정원가율', '총 예정원가 ÷ 도급금액이 가장 높은 공사의 비율', '100%에 가까워지면 손실 공사이고, 늦게 반영하면 분식으로 보일 수 있습니다.', [92, 97, 100], { unit: '%', format: 'pct', tables: ['project_monthly'], needs: ['project_monthly.est_total_cost_krw', 'project_monthly.contract_amount_krw'] }),
  me('R2R-09', '미청구공사 비중', '아직 청구하지 못한 누적 매출 ÷ 누적 매출', '미청구공사가 늘면 진행률을 부풀렸거나 발주처와 다툼이 있다는 신호입니다.', [10, 15, 20], { unit: '%', format: 'pct', tables: ['project_monthly'], needs: ['project_monthly.billed_to_date_krw', 'project_monthly.revenue_to_date_krw'] }),
  // ───────────── 재고와 생산 ─────────────
  ex('INV-01', '움직이지 않는 재고', 2, '{days}일 넘게 입출고가 없는 {min_krw} 이상 재고', '오래 묵은 재고는 평가손실로 이어지고 실물이 없을 수도 있습니다.',
    { params: [days('days', '입출고 없는 기간', 180), krw('min_krw', '최소 금액', 10_000_000)], thresholds: { warn: 2, alert: 5, critical: 10 }, tables: ['inventory_balances', 'items'], needs: ['inventory_balances.last_movement_date', 'inventory_balances.value_krw'] }),
  ex('INV-02', '고액 재고 조정', 3, '한 건에 {min_krw} 이상 늘리거나 줄인 재고 조정', '실사 차이나 폐기로 처리한 재고가 실제로는 빼돌려졌을 수 있습니다.',
    { params: [krw('min_krw', '최소 금액', 30_000_000)], tables: ['inventory_adjustments', 'items'], needs: ['inventory_adjustments.adj_date', 'inventory_adjustments.value_krw'] }),
  ex('INV-03', '음수 재고', 2, '월말 수량이 0보다 작은 재고', '장부와 실물이 어긋났다는 뜻이라 원가 계산이 틀어집니다.',
    { tables: ['inventory_balances', 'items'], needs: ['inventory_balances.qty'] }),
  me('INV-04', '재고 회전일수', '월말 재고금액 ÷ 최근 3개월 매출원가 × 90일', '회전이 느려지면 팔리지 않는 재고가 쌓이고 있다는 뜻입니다.', [75, 90, 120], { unit: '일', format: 'days', tables: ['inventory_balances', 'monthly_financials'], needs: ['inventory_balances.value_krw', 'monthly_financials.cogs_krw'], whole: ['inventory_balances'] }),
  me('INV-05', '생산 불량률', '그달 불량 수량 ÷ 전체 생산 수량', '불량률이 오르면 원가와 고객 클레임이 함께 늘어납니다.', [3, 5, 8], { unit: '%', format: 'pct', tables: ['production_orders'], needs: ['production_orders.prod_date', 'production_orders.good_qty', 'production_orders.defect_qty'] }),
  // ───────────── 자금 ─────────────
  ex('TRY-01', '등록되지 않은 계좌로 송금', 4, '거래처나 임직원 계좌로 등록되지 않은 곳에 나간 {min_krw} 이상 출금', '누구의 것인지 확인하지 않은 계좌로 나간 돈은 횡령이나 송금 사기의 마지막 단계일 수 있습니다.',
    { params: [krw('min_krw', '최소 금액', 1_000_000)], tables: ['bank_transactions', 'vendors', 'vendor_changes', 'employees', 'payments'], needs: ['bank_transactions.txn_at', 'bank_transactions.direction', 'bank_transactions.counterparty_account', 'vendors.bank_account', 'bank_transactions.amount_krw'], whole: ['vendors'] }),
  ex('TRY-02', '휴일이나 심야의 이체', 3, '주말, 공휴일, {night_from}시~{night_to}시에 나간 {min_krw} 이상 이체', '확인할 사람이 없는 시간을 노린 송금일 수 있습니다.',
    { params: [...night(22, 6), krw('min_krw', '최소 금액', 10_000_000)], tables: ['bank_transactions', 'holidays', 'entities'], needs: ['bank_transactions.txn_at', 'bank_transactions.direction', 'bank_transactions.amount_krw'], partly: ['bank_transactions.txn_at@time'] }),
  ex('TRY-03', '혼자 처리한 이체', 3, '등록한 사람이 직접 승인한 {min_krw} 이상 이체', '이체 등록과 승인은 반드시 다른 사람이 해야 합니다.',
    { params: [krw('min_krw', '최소 금액', 10_000_000)], tables: ['bank_transactions'], needs: ['bank_transactions.txn_at', 'bank_transactions.direction', 'bank_transactions.initiated_by', 'bank_transactions.approved_by', 'bank_transactions.amount_krw'] }),
  me('TRY-04', '현금 보유 개월 수', '현금성 자산 ÷ 최근 3개월 평균 월 비용', '한 달 치 비용도 없으면 작은 충격에도 지급이 막힙니다.', [2, 1.5, 1], { direction: 'low', unit: '개월', format: 'num', tables: ['monthly_financials'], needs: ['monthly_financials.cash_krw', 'monthly_financials.cogs_krw', 'monthly_financials.sga_krw'] }),
  me('TRY-05', '환헤지 비율', '헤지 금액 ÷ 외화 순노출액', '헤지가 부족하면 환율 변동이 손익에 그대로 옵니다.', [60, 50, 40], { direction: 'low', unit: '%', format: 'pct', tables: ['fx_exposures'], needs: ['fx_exposures.hedged_krw', 'fx_exposures.exposure_krw'] }),
  me('TRY-06', '부채비율', '부채 총계 ÷ 자본 총계', '부채비율이 오르면 차입 조건이 나빠지고 약정을 어길 수 있습니다.', [200, 250, 300], { unit: '%', format: 'pct', tables: ['monthly_financials'], needs: ['monthly_financials.total_liabilities_krw', 'monthly_financials.equity_krw'] }),
  // ───────────── 인사와 급여 ─────────────
  ex('HRM-01', '퇴직자 급여 지급', 4, '퇴사한 다음 달부터 나간 급여', '퇴직자 이름으로 급여를 계속 받아 가는 횡령 유형입니다.',
    { tables: ['payroll', 'employees'], needs: ['payroll.gross_pay_krw', 'employees.resign_date'] }),
  ex('HRM-02', '한 계좌로 받는 여러 명의 급여', 4, '두 명 이상의 급여가 같은 계좌로 들어간 달', '실제로 없는 직원을 만들어 급여를 빼돌리는 유령 직원의 흔적입니다.',
    { tables: ['payroll', 'employees'], needs: ['payroll.bank_account', 'payroll.gross_pay_krw'] }),
  ex('HRM-03', '연장근로 한도 초과', 2, '한 달 연장근로가 {hours}시간을 넘은 직원', '한국의 연장근로 한도는 한 주 12시간입니다. 월 합계가 이 기준을 넘으면 한도를 넘긴 주가 있었을 수 있어 주별 기록을 확인해야 합니다.',
    { params: [int('hours', '월 연장근로', 52, '시간', { max: 200, help: '주 12시간 × 4.345주 ≒ 52시간입니다. 해외법인에는 현지 법의 월 한도를 넣습니다(예: 중국 36시간, 베트남 원칙 40시간).' })], thresholds: { warn: 2, alert: 5, critical: 10 }, tables: ['payroll', 'employees'], needs: ['payroll.overtime_hours'] }),
  me('HRM-04', '월 퇴직률', '그달 퇴사자 ÷ 월초 재직 인원', '퇴직이 몰리면 업무 공백과 함께 정보 유출 위험도 커집니다.', [3, 5, 8], { unit: '%', format: 'pct', tables: ['employees'], needs: ['employees.resign_date'] }),
  // ───────────── 법인카드 ─────────────
  ex('CRD-01', '휴일 사용', 2, '주말이나 공휴일에 {min_krw} 이상 사용한 건({exempt} 업종은 제외)', '업무와 관계없는 개인 사용이 가장 많이 나오는 시간입니다.',
    { params: [krw('min_krw', '최소 금액', 50_000, { step: 10000 }), list('exempt', '제외 업종', ['주유', '주차', '택시와 대중교통', '항공', '숙박', '통신', '소프트웨어'])], thresholds: { warn: 3, alert: 6, critical: 12 }, tables: ['card_transactions', 'holidays', 'entities'], needs: ['card_transactions.merchant_category', 'card_transactions.amount_krw'] }),
  ex('CRD-02', '심야 사용', 2, '{night_from}시~{night_to}시에 {min_krw} 이상 사용한 건({exempt} 업종은 제외)', '늦은 밤 사용은 2차 회식이나 개인 사용일 가능성이 높습니다.',
    { params: [...night(23, 5), krw('min_krw', '최소 금액', 50_000, { step: 10000 }), list('exempt', '제외 업종', ['택시와 대중교통', '주유', '주차', '숙박', '항공', '통신', '소프트웨어'])], thresholds: { warn: 2, alert: 5, critical: 10 }, tables: ['card_transactions'], needs: ['card_transactions.used_at@time', 'card_transactions.merchant_category', 'card_transactions.amount_krw'] }),
  ex('CRD-03', '제한 업종 사용', 3, '{categories} 업종에서 사용한 건', '카드 규정에서 막아 둔 업종입니다. 접대라면 사전 승인이 있어야 합니다.',
    { params: [list('categories', '제한 업종', ['유흥주점', '노래연습장', '골프장', '사우나와 마사지', '귀금속'])], tables: ['card_transactions'], needs: ['card_transactions.merchant_category', 'card_transactions.amount_krw'] }),
  ex('CRD-04', '분할 결제', 3, '같은 가맹점에서 {minutes}분 안에 두 번 이상 나눠 결제해 합계가 {min_krw}을 넘은 묶음', '건당 한도나 증빙 기준을 피하려고 나눠 긁는 방법입니다.',
    { params: [int('minutes', '묶는 시간', 60, '분', { max: 1440 }), krw('min_krw', '합계', 300_000, { step: 10000 })], tables: ['card_transactions'], needs: ['card_transactions.used_at@time', 'card_transactions.merchant_name', 'card_transactions.emp_id|card_transactions.card_id', 'card_transactions.amount_krw'] }),
  ex('CRD-05', '월 한도 초과', 2, '한 달 사용액이 카드 월 한도를 넘은 카드', '한도를 넘겨 쓰면 예산 통제가 되지 않습니다.',
    { tables: ['card_transactions', 'cards'], needs: ['card_transactions.card_id', 'cards.monthly_limit_krw', 'card_transactions.amount_krw'] }),
  ex('CRD-06', '휴가 중 사용', 3, '휴가나 휴직 기간에 본인 카드로 {min_krw} 이상 사용한 건(공용 카드와 {exempt} 업종은 제외)', '쉬는 날의 사용은 업무 목적이라고 보기 어렵습니다.',
    { params: [krw('min_krw', '최소 금액', 10_000, { step: 10000 }), list('exempt', '제외 업종', ['통신', '소프트웨어'])], tables: ['card_transactions', 'leaves'], needs: ['card_transactions.emp_id', 'card_transactions.merchant_category', 'leaves.start_date', 'card_transactions.amount_krw', 'leaves.emp_id', 'leaves.end_date'] }),
  ex('CRD-07', '출장 기록 없는 해외 사용', 3, '법인 소재국이 아닌 나라에서 썼는데 그 날짜 앞뒤로 출장 기록이 없는 건({exempt} 업종은 제외)', '개인 여행이나 카드 도용일 수 있습니다.',
    { params: [list('exempt', '제외 업종', ['소프트웨어', '온라인쇼핑', '항공'])], tables: ['card_transactions', 'business_trips', 'entities'], needs: ['card_transactions.country', 'card_transactions.emp_id', 'card_transactions.merchant_category', 'business_trips.emp_id', 'business_trips.start_date', 'business_trips.end_date', 'card_transactions.amount_krw'], whole: ['business_trips'] }),
  ex('CRD-08', '장기 미정산과 증빙 누락', 1, '사용한 지 {days}일이 지나도 정산하지 않았거나 영수증이 없는 {min_krw} 이상 건', '증빙이 없으면 비용으로 인정받지 못하고 개인 사용을 숨길 수 있습니다.',
    { params: [days('days', '경과일', 30), krw('min_krw', '최소 금액', 50_000, { step: 10000 })], thresholds: { warn: 3, alert: 6, critical: 12 }, tables: ['card_transactions'], needs: ['card_transactions.settlement_status|card_transactions.receipt_attached', 'card_transactions.amount_krw'], partly: ['card_transactions.settlement_status', 'card_transactions.receipt_attached'] }),
  ex('CRD-09', '접대비 1인당 기준 초과', 3, '접대비(기업업무추진비)가 1인당 {per_person}을 넘거나 참석자 수를 적지 않은 건', '상대가 공직자, 언론인, 교직원이면 청탁금지법, 의료인이면 업계 규약 위반이 될 수 있습니다. 일반 거래처와의 식사는 회사 규정으로 판단합니다.',
    { params: [krw('per_person', '1인당 기준', 50_000, { step: 5000, help: '청탁금지법 시행령이 공직자 등에게 허용하는 음식물 가액은 5만 원입니다(2024년 8월 27일부터). 일반 거래처에는 회사 규정의 금액을 넣습니다.' })], tables: ['card_transactions'], needs: ['card_transactions.purpose', 'card_transactions.attendees', 'card_transactions.amount_krw'] }),
  ex('CRD-10', '상품권과 현금성 구매', 3, '상품권 등 현금처럼 쓸 수 있는 것을 {min_krw} 이상 산 건', '상품권은 현금화가 쉬워 비자금과 리베이트에 자주 쓰입니다.',
    { params: [krw('min_krw', '최소 금액', 100_000, { step: 10000 }), list('categories', '대상 업종', ['상품권'])], tables: ['card_transactions'], needs: ['card_transactions.merchant_category', 'card_transactions.amount_krw'] }),
  ex('CRD-11', '퇴직자나 휴직자 카드 사용', 4, '퇴사일 뒤나 휴직 중에 사용한 건', '회수하지 않은 카드가 계속 쓰이고 있다는 뜻입니다.',
    { tables: ['card_transactions', 'employees', 'leaves'], needs: ['card_transactions.emp_id', 'card_transactions.amount_krw'], partly: ['employees.resign_date', 'leaves.emp_id', 'leaves.leave_type', 'leaves.start_date'] }),
  ex('CRD-12', '특정 가맹점 집중', 2, '한 달에 같은 가맹점에서 {min_count}번 이상, 합계 {min_krw} 이상이면서 본인 사용액의 {pct} 이상을 쓴 사람', '가맹점과 짜고 허위로 결제하거나 지인 가게를 밀어주는 모습입니다.',
    { params: [int('min_count', '최소 횟수', 6, '번', { max: 100 }), pct('pct', '사용액 비중', 40), krw('min_krw', '합계', 1_000_000)], tables: ['card_transactions'], needs: ['card_transactions.merchant_name', 'card_transactions.emp_id|card_transactions.card_id', 'card_transactions.amount_krw'] }),
  ex('CRD-13', '이동할 수 없는 연속 사용', 3, '한 카드가 {minutes}분 안에 서로 다른 도시에서 쓰인 건({exempt} 업종은 제외)', '카드를 빌려주었거나 복제되었을 가능성이 있습니다.',
    { params: [int('minutes', '간격', 60, '분', { max: 600 }), list('exempt', '제외 업종', ['온라인쇼핑', '소프트웨어', '통신', '항공'])], tables: ['card_transactions'], needs: ['card_transactions.used_at@time', 'card_transactions.card_id', 'card_transactions.city', 'card_transactions.merchant_category', 'card_transactions.amount_krw'] }),
  // ───────────── IT와 보안 ─────────────
  ex('ITG-01', '퇴직자 활성 계정', 3, '퇴사한 지 {days}일이 지났는데 아직 쓸 수 있는 계정', '퇴직자가 밖에서 회사 정보를 계속 볼 수 있습니다.',
    { params: [days('days', '퇴사 뒤 여유', 1, { max: 90 })], tables: ['user_accounts', 'employees'], needs: ['user_accounts.status', 'user_accounts.emp_id', 'employees.resign_date'] }),
  ex('ITG-02', '함께 가지면 안 되는 권한', 3, '직무분리 규칙에서 금지한 두 권한을 한 계정이 모두 가진 경우', '거래처를 만들고 돈까지 보낼 수 있으면 혼자서 부정을 끝낼 수 있습니다.',
    { tables: ['user_roles', 'sod_rules', 'user_accounts'], needs: ['user_accounts.status', 'sod_rules.role_a', 'sod_rules.role_b'] }),
  ex('ITG-03', '오래 쓰지 않은 계정', 1, '{days}일 넘게 로그인하지 않은 활성 계정', '방치된 계정은 침입자가 가장 먼저 노리는 통로입니다.',
    { params: [days('days', '미사용 기간', 90)], thresholds: { warn: 3, alert: 8, critical: 15 }, tables: ['user_accounts'], needs: ['user_accounts.status', 'user_accounts.last_login_date'] }),
  ex('ITG-04', '대량 다운로드', 4, '한 번에 {count}건 이상 자료를 내려받은 기록', '퇴직을 앞둔 직원의 정보 유출은 대량 다운로드로 먼저 드러납니다.',
    { params: [int('count', '건수', 10_000, '건', { step: 1000 })], tables: ['access_logs', 'employees'], needs: ['access_logs.accessed_at', 'access_logs.action', 'access_logs.record_count'] }),
  ex('ITG-05', '로그인 실패 급증', 3, '한 계정에서 하루 {count}번 이상 로그인에 실패한 날', '비밀번호를 대입하는 공격이 진행 중일 수 있습니다.',
    { params: [int('count', '횟수', 10, '번', { max: 1000 })], tables: ['access_logs'], needs: ['access_logs.accessed_at', 'access_logs.action', 'access_logs.account_id'] }),
  me('ITG-06', '특권 계정 비중', '활성 계정 가운데 특권 계정이 차지하는 비율', '특권 계정이 많을수록 사고가 났을 때 피해 범위가 커집니다.', [8, 12, 15], { unit: '%', format: 'pct', tables: ['user_accounts'], needs: ['user_accounts.status', 'user_accounts.privilege'] }),
  // ───────────── 계약과 법무 ─────────────
  ex('CTR-01', '만료된 계약으로 거래', 2, '자동 갱신이 없는 계약이 끝난 뒤에 낸 발주', '계약 없이 거래하면 분쟁이 났을 때 책임 범위를 다투기 어렵습니다.',
    { tables: ['purchase_orders', 'contracts'], needs: ['purchase_orders.contract_no', 'contracts.end_date', 'contracts.auto_renew'] }),
  ex('CTR-02', '계약 체결 전 거래', 2, '계약서에 서명하기 전에 낸 발주', '서면 없이 먼저 일을 시키면 하도급법 위반이 될 수 있습니다.',
    { tables: ['purchase_orders', 'contracts'], needs: ['purchase_orders.contract_no', 'contracts.signed_date'] }),
  ex('CTR-03', '만료가 다가온 계약', 1, '{days}일 안에 끝나는데 자동 갱신이 없는 유효 계약', '갱신을 놓치면 공급이 끊기거나 불리한 조건으로 다시 맺게 됩니다.',
    { params: [days('days', '남은 기간', 30)], thresholds: { warn: 3, alert: 6, critical: 12 }, tables: ['contracts'], needs: ['contracts.status', 'contracts.end_date', 'contracts.auto_renew'] }),
  ex('CTR-04', '계약 단가를 넘은 발주', 3, '계약 단가보다 {pct} 넘게 비싸게 낸 발주', '협상한 단가를 지키지 않으면 그 차이가 그대로 손실입니다.',
    { params: [pct('pct', '허용 차이', 2)], tables: ['purchase_orders', 'contracts'], needs: ['purchase_orders.contract_no', 'purchase_orders.unit_price', 'contracts.unit_price'] }),
  // ───────────── 준법 ─────────────
  ex('CMP-01', '하도급 대금 지급 지연', 3, '하도급 거래처의 물건을 받은 날부터 {days}일이 지나 지급했거나 아직 지급하지 않은 건(국내 법인, 입고 기록이 있는 거래)', '하도급법은 받은 날부터 60일 안에 지급하도록 하고, 늦으면 지연이자를 물립니다. 발주자에게 기성금이나 준공금을 받았으면 15일 안에 줘야 하는데, 이 지표는 60일 기한만 봅니다.',
    { params: [days('days', '지급 기한', 60)], tables: ['goods_receipts', 'ap_invoices', 'payments', 'vendors'], needs: ['vendors.subcontract', 'ap_invoices.po_no', 'goods_receipts.po_no', 'goods_receipts.gr_date', 'ap_invoices.status|payments.invoice_id', 'ap_invoices.amount_krw'], partly: ['payments.invoice_id'], whole: ['payments'] }),
  ex('CMP-02', '제재나 주의 명단 거래', 4, '이름이 제재나 주의 명단과 같은 거래처나 고객', '제재 대상과 거래하면 과징금과 금융거래 제한을 받을 수 있습니다.',
    { tables: ['vendors', 'customers', 'watchlist'], needs: ['watchlist.party_name'] }),
  ex('CMP-03', '특수관계자 수의계약', 3, '특수관계자와 경쟁 없이 맺은 {min_krw} 이상 발주', '부당 지원이나 일감 몰아주기로 공정거래법 조사를 받을 수 있습니다.',
    { params: [krw('min_krw', '최소 금액', 50_000_000)], tables: ['purchase_orders', 'vendors'], needs: ['purchase_orders.contract_method', 'vendors.related_party', 'purchase_orders.amount_krw'] }),
  // ───────────── 안전과 환경 ─────────────
  ex('EHS-01', '휴업재해와 중대재해 발생', 4, '휴업재해나 중대재해로 등록된 사고', '중대재해처벌법 대상이 될 수 있어 원인 조사와 재발 방지가 바로 필요합니다.',
    { tables: ['safety_incidents'], needs: ['safety_incidents.occurred_at', 'safety_incidents.severity'] }),
  ex('EHS-02', '안전 점검 미이행', 2, '예정일에서 {days}일이 지나도 끝내지 않은 안전 점검', '점검을 건너뛴 사업장에서 사고가 나면 관리 책임을 피하기 어렵습니다.',
    { params: [days('days', '여유', 7, { max: 60 })], tables: ['safety_inspections'], needs: ['safety_inspections.planned_date', 'safety_inspections.done_date'] }),
  me('EHS-03', '연 재해 발생률', '최근 12개월 휴업재해와 중대재해 건수 ÷ 재직 인원(사내 기준)', '재해가 잦아지면 안전관리 체계를 다시 봐야 합니다. 정부 통계의 재해율은 다친 사람 수로 계산하므로 이 값과 바로 견주지 않습니다.', [1, 2, 3], { unit: '%', format: 'pct', tables: ['safety_incidents', 'employees'], needs: ['safety_incidents.occurred_at', 'safety_incidents.severity'], whole: ['safety_incidents'] }),
  // ───────────── 자회사 관리 ─────────────
  ex('SUB-01', '내부거래 잔액 불일치', 3, '두 법인 장부의 채권과 채무가 {min_krw} 이상, {pct} 넘게 다른 달', '맞지 않는 내부거래는 연결결산을 막고 자금 유용을 가릴 수 있습니다.',
    { params: [krw('min_krw', '최소 차이', 10_000_000), pct('pct', '허용 차이', 1)], tables: ['intercompany_balances', 'entities'], needs: ['intercompany_balances.amount_krw'], whole: ['intercompany_balances'] }),
  me('SUB-02', '결산 소요일', '월말부터 그달 결산을 끝낼 때까지 걸린 날', '결산이 늦는 법인은 장부 관리가 약하고 문제를 늦게 드러냅니다.', [8, 12, 15], { unit: '일', format: 'days', tables: ['monthly_financials'], needs: ['monthly_financials.closed_date'] }),
  ex('SUB-03', '고액 현금 지급', 3, '현금으로 {min_krw} 이상 내준 지급', '현금은 받은 사람을 확인할 수 없어 뇌물과 횡령에 쓰이기 쉽습니다.',
    { params: [krw('min_krw', '최소 금액', 5_000_000)], tables: ['payments'], needs: ['payments.method', 'payments.amount_krw'] }),
  me('SUB-04', '영업이익률 급변', '그달 영업이익률과 앞선 6개월 평균의 차이', '이유 없이 이익률이 튀면 비용 누락이나 매출 조작을 확인해야 합니다.', [5, 8, 12], { unit: '%p', format: 'num', tables: ['monthly_financials'], needs: ['monthly_financials.revenue_krw', 'monthly_financials.operating_profit_krw'] }),
];

const sens = (def: number): IndicatorParam => ({ key: 'cut', label: '알림 기준 점수', type: 'int', default: def, min: 50, max: 99, step: 1, unit: '점', help: '낮추면 더 많이 잡고, 높이면 확실한 것만 잡습니다.' });

export const DETECTORS: DetectorMeta[] = [
  { id: 'AI-PAY', name: '지급과 송장 이상 패턴', process: 'P2P', method: 'Isolation Forest', logic: '거래처별 평소 금액, 지급 간격, 승인자와 법인 전체의 지급 요일, 시각을 익혀 여러 특징이 한꺼번에 어긋난 지급을 찾습니다.', why: '한 가지 기준에는 걸리지 않지만 합쳐 보면 이상한 지급을 잡습니다.', params: [sens(80)], tables: ['payments', 'ap_invoices', 'vendors'], needs: ['payments.vendor_id', 'payments.amount_krw'] },
  { id: 'AI-CRD', name: '법인카드 사용 패턴', process: 'CRD', method: '본인과 동료 비교', logic: '본인의 평소 사용과 같은 직무 동료의 사용을 함께 견주어 업종, 금액, 시각, 장소가 벗어난 건을 찾습니다.', why: '규정에는 맞지만 그 사람답지 않은 사용을 찾아냅니다.', params: [sens(80)], tables: ['card_transactions', 'employees'], needs: ['card_transactions.emp_id', 'card_transactions.amount_krw'] },
  { id: 'AI-JNL', name: '드문 전표 조합', process: 'R2R', method: '희귀도 점수', logic: '차변과 대변 계정의 조합, 작성자, 입력 시각이 평소에 거의 없던 전표에 높은 점수를 줍니다.', why: '회계 부정은 평소에 쓰지 않는 계정 조합으로 나타나는 경우가 많습니다.', params: [sens(85)], tables: ['journal_entries', 'accounts'], needs: ['journal_entries.account_debit', 'journal_entries.account_credit'] },
  { id: 'AI-BEN', name: '첫 자리 숫자 분포', process: 'P2P', method: '벤포드 법칙', logic: '금액 첫 자리의 분포가 자연스러운 분포에서 크게 벗어난 거래처나 직원을 찾습니다.', why: '사람이 지어낸 금액은 첫 자리 숫자가 고르게 나오거나 특정 숫자에 몰립니다.', params: [sens(75), int('min_n', '최소 거래 수', 60, '건', { min: 30, max: 1000 })], tables: ['ap_invoices', 'card_transactions'], needs: ['ap_invoices.amount_krw|card_transactions.amount_krw'] },
  { id: 'AI-TRD', name: '지표 흐름 급변', process: 'SUB', method: '시계열 예측 오차', logic: '법인별 월 지표의 흐름을 예측하고, 예측 범위를 크게 벗어난 달을 찾습니다.', why: '기준값은 넘지 않았지만 갑자기 방향이 바뀐 지표를 먼저 알려 줍니다.', params: [sens(80)], tables: ['monthly_financials', 'ap_invoices', 'card_transactions', 'ar_invoices'] },
  { id: 'AI-DUP', name: '비슷한 송장과 거래처', process: 'P2P', method: '문자열 유사도', logic: '닮은 글자, 앞의 0, 공백과 기호, 끝에 붙은 글자, 법인 표기만 다른 송장과 거래처를 짝지어 찾습니다. 이어진 번호는 짝으로 보지 않습니다.', why: '번호를 살짝 바꾼 이중 청구는 똑같은 것만 찾는 규칙을 빠져나갑니다.', params: [sens(80)], tables: ['ap_invoices', 'vendors'] },
  { id: 'AI-NET', name: '임직원과 거래처 연결망', process: 'CMP', method: '관계 그래프', logic: '전화번호, 계좌, 예금주와 대표자 이름으로 임직원과 거래처를, 여기에 주소까지 더해 거래처끼리의 숨은 연결을 찾습니다. 그 직원이 등록이나 승인을 맡았으면 점수를 높입니다.', why: '겉으로는 남남인 업체들이 한 사람에게 이어지는 경우를 드러냅니다.', params: [sens(75)], tables: ['vendors', 'employees', 'purchase_orders'], needs: ['vendors.phone|vendors.bank_account|vendors.account_holder|vendors.address|vendors.ceo_name'] },
  { id: 'AI-PEER', name: '법인 간 비교', process: 'SUB', method: '동종 법인 편차', logic: '매출 대비 접대비, 판매관리비, 카드 사용액과 재고 감액, 현금 지급 비중을 비슷한 법인끼리 견주어 혼자만 높은 법인을 찾습니다.', why: '해외법인의 이상은 그 법인만 봐서는 보이지 않고 다른 법인과 견줘야 보입니다.', params: [sens(80)], tables: ['monthly_financials', 'card_transactions', 'payments', 'inventory_adjustments'], needs: ['monthly_financials.revenue_krw'] },
  { id: 'AI-TXT', name: '적요와 메모 읽기', process: 'R2R', method: '문장 분석', logic: '적요와 정산 메모에서 말과 계정이 어울리지 않거나 근거를 흐리는 표현을 찾습니다.', why: '사람이 남긴 글에는 숫자에 없는 단서가 있습니다.', params: [sens(80)], tables: ['journal_entries', 'card_transactions', 'payments'], needs: ['journal_entries.description|card_transactions.memo|payments.memo'] },
];

export const INDICATOR: Record<string, IndicatorMeta> = Object.fromEntries(INDICATORS.map((x) => [x.id, x]));
export const DETECTOR: Record<string, DetectorMeta> = Object.fromEntries(DETECTORS.map((x) => [x.id, x]));

// 원장 표마다 회사에서 흔히 쓰는 열 이름의 파일을 저절로 알아보는지, 원장이 아닌 파일은 잇지 않는지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { openFiles } from '../src/core/connect/files.ts';
import { automap } from '../src/core/connect/automap.ts';
import { TABLE } from '../src/core/dict/tables.ts';
import type { TableMapping } from '../src/core/connect/types.ts';

type H = [string, string][];
const L = (s: string): H => s.split(',').map((x) => { const [h, c] = x.split('='); return [h, c]; });
/** 열 이름과 이어져야 할 표준 열. @는 다른 표에서 가져온 이름으로, 어디에도 잇지 않거나 받는 사람의 이름으로만 쓴다 */
const FILES: [string, string, H][] = [
  ['departments', '부서마스터', L('부서코드=dept_code,부서명=dept_name,본부=division')],
  ['departments', '조직도', L('조직코드=dept_code,조직명=dept_name,본부명=division')],
  ['employees', '사원명부', L('사번=emp_id,성명=emp_name,부서코드=dept_code,부서명=@dept,직급=position,직무=job,입사일자=hire_date,퇴사일자=resign_date,재직구분=status,급여계좌=bank_account,휴대폰=phone,이메일=email')],
  ['employees', '인사기본정보', L('사원번호=emp_id,이름=emp_name,소속부서=dept_code,직위=position,담당업무=job,입사일=hire_date,퇴직일=resign_date,재직상태=status,E-MAIL=email')],
  ['vendors', '거래처등록', L('거래처코드=vendor_id,거래처명=vendor_name,사업자등록번호=biz_no,대표자명=ceo_name,주소=address,전화번호=phone,은행명=bank_name,계좌번호=bank_account,예금주=account_holder,등록일자=created_date,등록자=created_by,거래상태=status')],
  ['vendors', '공급업체마스터', L('공급업체=vendor_id,공급업체명=vendor_name,사업자번호=biz_no,대표자=ceo_name,국가키=country,은행=bank_name,은행계좌번호=bank_account,지급조건=payment_terms_days,생성일=created_date,생성자=created_by')],
  ['vendor_changes', '거래처변경이력', L('변경번호=change_id,거래처코드=vendor_id,거래처명=@vendor,변경일시=changed_at,변경항목=field,변경전=old_value,변경후=new_value,변경자=changed_by,승인자=approved_by')],
  ['vendor_changes', '공급업체 변경로그', L('로그번호=change_id,공급업체=vendor_id,변경일자=changed_at,필드명=field,이전값=old_value,새값=new_value,변경사용자=changed_by')],
  ['customers', '매출처등록', L('거래처코드=customer_id,거래처명=customer_name,사업자등록번호=biz_no,등록일자=created_date,여신한도=credit_limit_krw,신용등급=credit_grade,거래상태=status')],
  ['customers', '고객마스터', L('고객번호=customer_id,고객명=customer_name,사업자번호=biz_no,국가=country,생성일=created_date,신용한도=credit_limit_krw,등급=credit_grade,회수조건=payment_terms_days')],
  ['items', '품목등록', L('품번=item_code,품명=item_name,품목구분=item_group,단위=unit,표준원가=std_cost_krw')],
  ['items', '자재마스터', L('자재번호=item_code,자재명=item_name,자재그룹=item_group,기본단위=unit,표준가격=std_cost_krw')],
  ['accounts', '계정과목', L('계정코드=account_code,계정명=account_name,계정구분=account_type')],
  ['accounts', '계정과목표', L('G/L계정=account_code,계정과목명=account_name,계정유형=account_type')],
  ['purchase_orders', '발주현황', L('발주번호=po_no,발주일자=po_date,거래처코드=vendor_id,거래처명=@vendor,품번=item_code,품명=@item,발주수량=qty,발주단가=unit_price,발주금액=amount,통화=currency,납기일=delivery_due,담당자=requester_id,승인자=approver_id,진행상태=status')],
  ['purchase_orders', '구매오더', L('구매오더번호=po_no,오더일=po_date,공급업체=vendor_id,자재번호=item_code,오더수량=qty,단가=unit_price,금액=amount,통화=currency,납품요청일=delivery_due,구매요청자=requester_id')],
  ['goods_receipts', '입고현황', L('입고번호=gr_no,입고일자=gr_date,발주번호=po_no,거래처코드=vendor_id,거래처명=@vendor,품번=item_code,입고수량=qty,불량수량=defect_qty,검사자=inspected_by,검사결과=result')],
  ['goods_receipts', '자재입고', L('자재문서번호=gr_no,전기일=gr_date,구매오더=po_no,자재번호=item_code,수량=qty')],
  ['ap_invoices', '매입전표', L('전표번호=invoice_id,작성일자=invoice_date,전기일자=posting_date,거래처코드=vendor_id,거래처명=@vendor,공급가액=supply_amount,부가세=vat_amount,합계금액=amount,적요=description,작성자=created_by,승인자=approved_by,지급상태=status')],
  ['ap_invoices', '송장검증', L('송장문서번호=invoice_id,증빙일=invoice_date,전기일=posting_date,공급업체=vendor_id,구매오더=po_no,총액=amount,세액=vat_amount,통화=currency,만기일=due_date,입력자=created_by')],
  ['payments', '지급현황', L('지급번호=payment_id,지급일자=paid_at,거래처코드=vendor_id,거래처명=@vendor,지급금액=amount,지급방법=method,은행명=payee_bank,계좌번호=payee_account,예금주=payee_name,작성자=created_by,승인자=approved_by,적요=memo')],
  ['payments', '자금이체내역', L('이체번호=payment_id,이체일시=paid_at,받는분=payee_name,받는은행=payee_bank,받는계좌번호=payee_account,이체금액=amount,메모=memo')],
  ['sales_orders', '수주현황', L('수주번호=so_no,수주일자=so_date,거래처코드=customer_id,거래처명=@customer,품번=item_code,수주수량=qty,단가=unit_price,수주금액=amount,담당자=salesperson_id,진행상태=status')],
  ['sales_orders', '판매오더', L('판매오더번호=so_no,생성일=so_date,판매처=customer_id,자재번호=item_code,오더수량=qty,정가=list_price,순단가=unit_price,할인율=discount_pct,순금액=amount,통화=currency,영업담당=salesperson_id')],
  ['ar_invoices', '매출현황', L('매출번호=ar_id,매출일자=revenue_date,거래처코드=customer_id,거래처명=@customer,출고일자=ship_date,매출금액=amount,수금액=collected_krw,수금일자=collected_date,수금상태=status,수금예정일=due_date')],
  ['ar_invoices', '대금청구', L('청구문서번호=ar_id,청구일=revenue_date,판매처=customer_id,판매오더=so_no,순금액=amount,통화=currency,만기일=due_date')],
  ['sales_returns', '반품현황', L('반품번호=return_id,반품일자=return_date,거래처코드=customer_id,거래처명=@customer,반품금액=amount_krw,반품사유=reason')],
  ['sales_returns', '매출반품내역', L('반품전표번호=return_id,원매출번호=ar_id,고객코드=customer_id,반품일=return_date,금액=amount_krw,사유=reason')],
  ['journal_entries', '전표내역', L('전표번호=je_no,전표일자=posting_date,차변계정=account_debit,대변계정=account_credit,금액=amount_krw,적요=description,작성자=created_by,승인자=approved_by')],
  ['monthly_financials', '월별손익', L('기준월=month,매출액=revenue_krw,매출원가=cogs_krw,판매비와관리비=sga_krw,영업이익=operating_profit_krw,당기순이익=net_income_krw')],
  ['monthly_financials', '월별재무현황', L('결산월=month,매출=revenue_krw,매출원가=cogs_krw,판관비=sga_krw,영업이익=operating_profit_krw,당기순이익=net_income_krw,유동자산=current_assets_krw,유동부채=current_liabilities_krw,부채총계=total_liabilities_krw,자본총계=equity_krw,현금및현금성자산=cash_krw,결산완료일=closed_date')],
  ['fixed_assets', '고정자산대장', L('자산코드=asset_id,자산명=asset_name,자산분류=category,취득일자=acquired_date,취득가액=acquired_cost_krw,장부가액=book_value_krw,처분일자=disposed_date,처분가액=disposal_price_krw,처분처=disposed_to')],
  ['fixed_assets', '유형자산명세서', L('자산번호=asset_id,자산명=asset_name,자산구분=category,취득일=acquired_date,취득원가=acquired_cost_krw,미상각잔액=book_value_krw,처분일=disposed_date,처분금액=disposal_price_krw')],
  ['project_monthly', '공사진행현황', L('공사번호=project_code,공사명=project_name,기준월=month,도급금액=contract_amount_krw,예정원가=est_total_cost_krw,누적원가=cost_to_date_krw,누적수익=revenue_to_date_krw,누적청구액=billed_to_date_krw,진행률=progress_pct')],
  ['project_monthly', '프로젝트진행률', L('프로젝트코드=project_code,프로젝트명=project_name,연월=month,계약금액=contract_amount_krw,총예정원가=est_total_cost_krw,투입원가누계=cost_to_date_krw,매출누계=revenue_to_date_krw,청구누계=billed_to_date_krw,진행율=progress_pct')],
  ['inventory_balances', '재고현황', L('기준월=month,품번=item_code,품명=@item,창고=warehouse,재고수량=qty,재고금액=value_krw,최종입출고일=last_movement_date')],
  ['inventory_balances', '월말재고', L('연월=month,자재번호=item_code,저장위치=warehouse,재고량=qty,재고가액=value_krw')],
  ['inventory_adjustments', '재고조정내역', L('조정번호=adj_id,조정일자=adj_date,품번=item_code,창고=warehouse,조정수량=qty_diff,조정금액=value_krw,조정사유=reason,작성자=created_by,승인자=approved_by')],
  ['inventory_adjustments', '재고실사차이', L('실사번호=adj_id,실사일=adj_date,자재번호=item_code,저장위치=warehouse,차이수량=qty_diff,차이금액=value_krw,사유=reason')],
  ['production_orders', '생산실적', L('작업지시번호=prod_no,생산일자=prod_date,품번=item_code,라인=line,지시수량=planned_qty,양품수량=good_qty,불량수량=defect_qty')],
  ['production_orders', '생산오더', L('생산오더번호=prod_no,완료일=prod_date,자재번호=item_code,작업장=line,계획수량=planned_qty,양품량=good_qty,불량량=defect_qty')],
  ['quality_claims', '클레임현황', L('클레임번호=claim_id,접수일자=claim_date,거래처코드=customer_id,품번=item_code,클레임금액=claim_amount_krw,발생원인=cause,처리상태=status')],
  ['quality_claims', '고객불만접수', L('접수번호=claim_id,접수일=claim_date,고객코드=customer_id,제품코드=item_code,보상금액=claim_amount_krw,원인=cause,진행상태=status')],
  ['bank_transactions', '계좌거래내역', L('거래번호=txn_id,거래일시=txn_at,은행명=bank_name,계좌번호=account_no,입출금구분=direction,거래금액=amount_krw,상대예금주=counterparty_name,상대계좌번호=counterparty_account,적요=memo')],
  ['fx_exposures', '외화노출현황', L('기준월=month,통화=currency,순노출액=exposure_krw,헤지금액=hedged_krw')],
  ['fx_exposures', '환노출관리', L('연월=month,통화코드=currency,순포지션=exposure_krw,헤지액=hedged_krw')],
  ['payroll', '급여대장', L('귀속월=month,사번=emp_id,성명=@emp,기본급=base_pay_krw,연장시간=overtime_hours,연장수당=overtime_pay_krw,지급총액=gross_pay_krw,지급일=pay_date,계좌번호=bank_account')],
  ['payroll', '월급여내역', L('급여년월=month,사원번호=emp_id,기본급여=base_pay_krw,시간외근로시간=overtime_hours,시간외수당=overtime_pay_krw,급여총액=gross_pay_krw')],
  ['leaves', '휴가사용내역', L('신청번호=leave_id,사번=emp_id,성명=@emp,휴가구분=leave_type,시작일자=start_date,종료일자=end_date')],
  ['leaves', '근태신청', L('문서번호=leave_id,사원번호=emp_id,근태종류=leave_type,시작일=start_date,종료일=end_date')],
  ['business_trips', '출장내역', L('출장번호=trip_id,사번=emp_id,성명=@emp,국가=country,출장지=city,출장목적=purpose,출발일=start_date,도착일=end_date')],
  ['business_trips', '출장신청서', L('신청번호=trip_id,사원번호=emp_id,방문국가=country,방문도시=city,목적=purpose,시작일자=start_date,종료일자=end_date')],
  ['cards', '법인카드대장', L('카드번호=card_id,소지자사번=emp_id,소지자명=@emp,카드구분=card_type,발급일자=issued_date,월한도=monthly_limit_krw,상태=status')],
  ['cards', '법인카드관리', L('카드번호=card_id,사용자사번=emp_id,카드종류=card_type,발급일=issued_date,한도금액=monthly_limit_krw,사용상태=status')],
  ['card_transactions', '법인카드사용내역', L('승인번호=txn_id,카드번호=card_id,사번=emp_id,승인일시=used_at,가맹점명=merchant_name,가맹점사업자번호=merchant_biz_no,업종=merchant_category,승인금액=amount,승인구분=approval_status,사용목적=purpose,정산메모=memo,참석인원=attendees,영수증=receipt_attached')],
  ['user_accounts', '사용자계정목록', L('사용자ID=account_id,사번=emp_id,시스템명=system_name,권한구분=privilege,생성일자=created_date,최종접속일=last_login_date,계정상태=status')],
  ['user_accounts', 'ERP사용자', L('계정ID=account_id,사원번호=emp_id,시스템=system_name,계정유형=privilege,등록일=created_date,마지막로그인일시=last_login_date,상태=status')],
  ['user_roles', '권한부여현황', L('사용자ID=account_id,권한명=role_name,부여일자=granted_date,부여자=granted_by')],
  ['user_roles', '역할할당', L('계정=account_id,역할명=role_name,할당일=granted_date,할당자=granted_by')],
  ['access_logs', '접속로그', L('로그번호=log_id,사용자ID=account_id,사번=emp_id,접속일시=accessed_at,시스템명=system_name,행위=action,조회건수=record_count,IP주소=ip_address')],
  ['access_logs', '다운로드이력', L('기록번호=log_id,사용자ID=account_id,사용일시=accessed_at,시스템=system_name,작업구분=action,건수=record_count,접속IP=ip_address')],
  ['contracts', '계약대장', L('계약번호=contract_no,계약명=title,거래처코드=vendor_id,거래처명=@vendor,계약구분=contract_type,계약금액=amount_krw,계약일자=signed_date,계약시작일=start_date,계약종료일=end_date,자동연장여부=auto_renew,담당자=owner_id,계약상태=status')],
  ['contracts', '구매계약현황', L('계약문서번호=contract_no,계약건명=title,공급업체=vendor_id,자재번호=item_code,계약단가=unit_price,통화=currency,계약금액=amount_krw,체결일=signed_date,유효시작일=start_date,유효종료일=end_date')],
  ['safety_incidents', '사고발생현황', L('사고번호=incident_id,발생일시=occurred_at,사업장=site,사고등급=severity,휴업일수=lost_days,사고원인=cause,보고일자=reported_date,조치상태=status')],
  ['safety_incidents', '산업재해현황', L('재해번호=incident_id,재해일자=occurred_at,사업장명=site,재해정도=severity,근로손실일수=lost_days,재해유형=cause,신고일=reported_date')],
  ['safety_inspections', '안전점검현황', L('점검번호=inspection_id,사업장=site,점검예정일=planned_date,점검완료일=done_date,점검자=inspector_id,지적건수=findings')],
  ['safety_inspections', '안전점검계획', L('계획번호=inspection_id,현장명=site,계획일자=planned_date,실시일자=done_date,담당자=inspector_id,지적사항수=findings')],
  ['intercompany_balances', '내부거래잔액', L('기준월=month,상대법인코드=counterparty_code,채권채무구분=side,잔액=amount_krw')],
  ['intercompany_balances', '관계사채권채무', L('연월=month,관계사코드=counterparty_code,구분=side,금액=amount_krw')],
  ['fx_rates', '환율', L('기준월=month,통화=currency,환율=rate_krw')],
  ['fx_rates', '환율고시', L('고시년월=month,통화코드=currency,매매기준율=rate_krw')],
  ['holidays', '휴일', L('국가=country,일자=holiday_date,휴일명=holiday_name')],
  ['watchlist', '거래제한명단', L('관리번호=list_id,업체명=party_name,국가=country,등재사유=reason,등재일자=listed_date')],
  ['sod_rules', '직무분리기준', L('규칙번호=rule_id,권한1=role_a,권한2=role_b,위험내용=risk_desc')],
];

const NAMES: Record<string, [string, string, string]> = { '@vendor': ['vendors', 'vendor_id', 'vendor_name'], '@customer': ['customers', 'customer_id', 'customer_name'], '@emp': ['employees', 'emp_id', 'emp_name'], '@dept': ['departments', 'dept_code', 'dept_name'], '@item': ['items', 'item_code', 'item_name'] };
const link = async (name: string, csv: string, code = 'KR10'): Promise<TableMapping[]> => automap(await openFiles([{ name: `${name}.csv`, data: new TextEncoder().encode(csv) }]), {
  entity: { currency: 'KRW', country: 'KR', names: [code === 'KR30' ? '누리벨건설' : '누리벨전자'], rivals: ['누리벨케미칼'] },
});
const cell = (v: unknown, flag: boolean): string => { const s = v == null ? '' : flag ? (Number(v) ? 'Y' : 'N') : String(v); return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };

test('원장 표 38가지를 회사에서 흔히 쓰는 열 이름 그대로 알아보고, 모든 열을 제자리에 잇는다', async () => {
  const app = await demoApp({ today: '2026-12-24' });
  try {
    const off: string[] = [];
    for (const [target, sheet, heads] of FILES) {
      const t = TABLE[target];
      const code = ['project_monthly', 'safety_incidents'].includes(target) ? 'KR30' : 'KR10';
      const own = t.columns.some((c) => c.name === 'entity_code');
      const extra = heads.map(([, c]) => c).filter((c) => c in NAMES);
      const rows = app.mart.all<Record<string, unknown>>(`SELECT x.*${extra.map((c) => `, (SELECT n.${NAMES[c][2]} FROM ${NAMES[c][0]} n WHERE n.entity_code = x.entity_code AND n.${NAMES[c][1]} = x.${NAMES[c][1]}) AS "${c}"`).join('')} FROM ${target} x ${own ? 'WHERE x.entity_code = :code' : ''} ORDER BY x.rowid LIMIT 60`, own ? { code } : {});
      const csv = [heads.map(([h]) => h).join(','), ...rows.map((r) => heads.map(([, c]) => cell(r[c], t.columns.find((x) => x.name === c)?.type === 'flag')).join(','))].join('\n');
      const list = await link(sheet, csv, code);
      const m = list[0];
      if (list.length !== 1 || m.target !== target) { off.push(`${target} '${sheet}' → ${list.map((x) => x.target).join(', ') || '없음'}`); continue; }
      for (const [h, c] of heads) {
        const at = Object.entries(m.columns).filter(([, x]) => x.from?.includes(h)).map(([k]) => k);
        const ok = c in NAMES ? at.every((k) => k === 'payee_name') : at.includes(c) || (c === 'amount' && at.includes('amount_krw'));
        if (!ok) off.push(`${target} '${sheet}' ${h} → ${at.join(', ') || '없음'}`);
      }
    }
    assert.deepEqual(off, []);
  } finally { app.close(); }
});

test('회의실 예약이나 식단표처럼 원장이 아닌 파일은 저절로 잇지 않는다', async () => {
  const d = (i: number) => `2026-11-${String(1 + (i % 28)).padStart(2, '0')}`; const n = (i: number) => String(1000 * (i + 3)); const P = ['김하나', '이두리', '박세찬', '최네온', '정다솜'];
  const Q = ['한빛정밀', '대성부품', '가람상사', '누리포장', '다온철강']; const at = (l: string[]) => (i: number) => l[i % l.length];
  const FILES: [string, Record<string, (i: number) => string>, string?][] = [
    ['회의실예약현황', { 예약번호: (i) => `R${i}`, 회의실: at(['대회의실', '소회의실']), 예약자: at(P), 시작일시: (i) => `${d(i)} 10:00`, 종료일시: (i) => `${d(i)} 11:00`, 목적: at(['주간회의', '면접']) }],
    ['차량운행일지', { 운행일자: d, 차량번호: at(['12가3456', '34나5678']), 운전자: at(P), 출발지: at(['본사', '공장']), 도착지: at(['부산', '대전']), 주행거리: n, 목적: at(['납품', '방문']) }],
    ['교육이력', { 사번: (i) => `E${i}`, 성명: at(P), 교육명: at(['정보보안', '성희롱예방']), 시작일: d, 종료일: d, 교육시간: (i) => String(i % 8), 이수여부: () => 'Y' }],
    ['비품대장', { 비품번호: (i) => `B${i}`, 품명: at(['책상', '의자']), 구입일: d, 수량: (i) => String(i), 위치: at(['3층', '4층']) }],
    ['영업일보', { 일자: d, 담당자: at(P), 방문처: at(Q), 상담내용: at(['견적 요청', '단가 협의']) }],
    ['예산집행현황', { 부서: at(['영업팀', '구매팀']), 계정과목: at(['접대비', '소모품비']), 예산금액: n, 집행금액: n, 잔액: n }],
    ['법인차량현황', { 차량번호: at(['12가3456', '34나5678']), 차종: at(['승용', '화물']), 등록일: d, 보험만기일: d, 담당자: at(P) }],
    ['주주명부', { 주주번호: (i) => `S${i}`, 성명: at(P), 주식수: n, 지분율: (i) => String(i % 10) }],
    ['메일발송로그', { 번호: (i) => String(i), 수신자: at(P), 발송일시: (i) => `${d(i)} 09:10:00`, 제목: at(['안내', '공지']), 상태: () => '성공' }],
    ['검사성적서', { 검사번호: (i) => `Q${i}`, 품번: (i) => `M${i % 7}`, 검사일: d, 검사항목: at(['외경', '두께']), 측정값: n, 판정: () => '합격' }],
    ['고객상담이력', { 상담번호: (i) => `C${i}`, 고객명: at(Q), 상담일시: (i) => `${d(i)} 14:00`, 상담내용: at(['배송 문의', '교환']), 상담원: at(P) }],
    ['출퇴근기록', { 사번: (i) => `E${i % 9}`, 성명: at(P), 근무일자: d, 출근시각: () => '08:55', 퇴근시각: () => '18:10', 근무시간: () => '8' }],
    ['견적현황', { 견적번호: (i) => `Q${i}`, 견적일자: d, 고객명: at(Q), 품명: at(['베어링', '볼트']), 견적금액: n, 유효기간: d }],
    ['차입금현황', { 차입번호: (i) => `L${i}`, 은행명: at(['가온은행', '별하은행']), 차입일: d, 만기일: d, 차입금액: n, 이자율: () => '4.2' }],
    ['보험가입현황', { 증권번호: (i) => `I${i}`, 보험사: at(['가온화재', '누리생명']), 보험종류: at(['화재', '배상']), 시작일: d, 종료일: d, 보험료: n }],
    ['소송현황', { 사건번호: (i) => `2026가합${i}`, 상대방: at(Q), 소송가액: n, 제기일: d, 진행상태: () => '1심' }],
    ['거래처별 매출 순위', { 순위: (i) => String(i + 1), 거래처명: at(Q), 매출액: n, 비중: (i) => String(i % 30) }],
    ['임차계약현황', { 물건명: at(['본사 사옥', '물류창고']), 임대인: at(Q), 보증금: n, 월임차료: n, 시작일: d, 만료일: d }],
    ['식단표', { 일자: d, 중식: at(['비빔밥', '돈까스']), 석식: at(['김치찌개', '제육볶음']) }],
    ['설비점검일지', { 설비번호: (i) => `EQ${i % 4}`, 설비명: at(['프레스', '사출기']), 점검일자: d, 점검자: at(P), 점검결과: () => '양호' }],
    ['개인정보 파기대장', { 번호: (i) => String(i), 파기일자: d, 파일명: at(['고객명부', '지원서']), 파기건수: n, 파기자: at(P), 승인자: at(P) }],
    ['연차현황', { 사번: (i) => `E${i}`, 성명: at(P), 발생일수: () => '15', 사용일수: (i) => String(i % 15), 잔여일수: (i) => String(15 - (i % 15)) }],
    ['급여이체결과', { 순번: (i) => String(i + 1), 예금주: at(P), 은행: at(['가온은행', '별하은행']), 계좌번호: (i) => `110-${200 + i}-${100000 + i}`, 이체금액: n, 처리결과: () => '정상' }, 'payments bank_transactions'],
    ['인사발령', { 발령번호: (i) => `H${i}`, 사번: (i) => `E${i}`, 성명: at(P), 발령일자: d, 발령구분: at(['승진', '전보']), 이전부서: at(['영업팀', '구매팀']), 발령부서: at(['영업팀', '구매팀']) }],
    ['채용지원자', { 지원번호: (i) => `A${i}`, 성명: at(P), 지원부서: at(['영업팀', '구매팀']), 지원일: d, 전화번호: (i) => `010-1234-${1000 + i}`, 전형상태: () => '서류' }],
    ['수출신고필증', { 신고번호: (i) => `X${i}`, 신고일자: d, 수출자: () => '누리벨전자', 구매자: at(['ACME', 'BETA']), 신고금액: n, 통화: () => 'USD', 선적일: d }, 'ar_invoices'],
    ['고객만족도 조사', { 응답번호: (i) => String(i), 고객명: at(Q), 응답일: d, 점수: (i) => String(i % 5), 의견: at(['좋음', '보통']) }],
    ['공지사항', { 번호: (i) => String(i), 제목: at(['창립기념일', '정기점검']), 작성자: at(P), 작성일: d, 조회수: n }],
    ['매출목표', { 연월: () => '2026-11', 부서: at(['영업1팀', '영업2팀']), 목표금액: n, 실적금액: n, 달성률: () => '80' }],
    ['원가계산서', { 품번: (i) => `M${i}`, 재료비: n, 노무비: n, 경비: n, 제조원가: n }],
    ['BOM', { 모품번: (i) => `M${i % 3}`, 자품번: (i) => `P${i}`, 소요량: (i) => String(i), 단위: () => 'EA' }],
    ['전력사용량', { 연월: () => '2026-11', 사업장: at(['창원', '구미']), 사용량: n, 요금: n }],
  ];

  const off: string[] = [];
  for (const [name, cols, ok] of FILES) {
    const heads = Object.keys(cols);
    const list = await link(name, [heads.join(','), ...Array.from({ length: 30 }, (_, i) => heads.map((h) => cols[h](i)).join(','))].join('\n'));
    off.push(...list.filter((m) => !ok?.includes(m.target)).map((m) => `${name} → ${m.target}`));
  }
  assert.deepEqual(off, []);
});

test('창고를 적지 않은 재고와 귀속월을 적지 않은 급여는 확인할 것으로 표시해 잇는다', async () => {
  const [pay] = await link('급여대장', ['사번,성명,부서,기본급,연장수당,지급총액,지급일', ...Array.from({ length: 12 }, (_, i) => `E${i},김수${i},영업팀,3000000,100000,3100000,2026-11-25`)].join('\n'));
  assert.deepEqual([pay.target, pay.columns.month, pay.columns.pay_date?.from], ['payroll', { from: ['지급일'], transform: 'month', confidence: 60 }, ['지급일']]);
  const [stock] = await link('재고현황', ['기준월,품번,품명,재고수량,재고금액', ...Array.from({ length: 12 }, (_, i) => `2026-11,M${i},부품${i},${i + 1},${(i + 1) * 100}`)].join('\n'));
  assert.deepEqual([stock.target, stock.columns.warehouse], ['inventory_balances', { value: '전체', confidence: 60 }]);
});

// 원장 표마다 회사에서 흔히 쓰는 열 이름의 파일을 저절로 알아보는지, 원장이 아닌 파일은 잇지 않는지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoApp } from './helpers/demo.ts';
import { feed } from './helpers/files.ts';
import { fixture } from './helpers/fixture.ts';
import { openFiles } from '../src/core/connect/files.ts';
import { valueOf } from '../src/core/connect/aliases.ts';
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

test('쓰지 않는 열이 많은 넓은 표에서도 맞는 열만 고른다', async () => {
  const pad = (i: number, n = 2) => String(i).padStart(n, '0');
  const D = (i: number) => `2026-11-${pad(1 + (i % 28))}`; const T = (i: number) => `${D(i)} ${pad(8 + (i % 10))}:${pad(i % 60)}:00`; const M = (i: number) => (i < 20 ? '2026-10' : '2026-11');
  const P = ['김하나', '이두리', '박세찬', '최네온', '정다솜', '오라온']; const Q = ['한빛정밀', '대성부품', '가람상사', '누리포장', '다온철강']; const pick = (l: string[]) => (i: number) => l[i % l.length];
  const num = (k: number) => (i: number) => String(k * (i + 3)); const id = (p: string, n = 4) => (i: number) => `${p}${pad(i + 1, n)}`;
  type C = [string, (i: number) => string, string?];
  /** 열 이름과 값, 이어져야 할 표준 열. 물음표로 끝나면 어디에 이어도 되고, 없으면 쓰지 않는 열이다 */
  const WIDE: [string, string, C[]][] = [
    ['inventory_balances', '재고수불현황', [['기준년월', M, 'month'], ['사업장', pick(['창원공장'])], ['창고코드', pick(['WH01', 'WH02'])], ['창고명', pick(['원자재창고', '제품창고']), 'warehouse'], ['품목코드', id('M'), 'item_code'], ['품목명', pick(['베어링', '볼트'])], ['규격', pick(['A1', 'B2'])], ['단위', () => 'EA'], ['기초재고수량', num(3)], ['입고수량', num(5)], ['출고수량', num(4)], ['기말재고수량', num(7), 'qty'], ['기말재고단가', () => '100'], ['기말재고금액', num(700), 'value_krw'], ['최종입고일', D], ['최종출고일', D, 'last_movement_date']]],
    ['production_orders', '생산실적현황', [['작업지시번호', id('WO'), 'prod_no'], ['지시일자', D], ['생산일자', D, 'prod_date'], ['공장', pick(['창원'])], ['작업장', pick(['프레스', '조립']), 'line'], ['품번', id('M'), 'item_code'], ['품명', pick(['베어링', '볼트'])], ['지시수량', num(10), 'planned_qty'], ['생산수량', num(9)], ['양품수량', num(8), 'good_qty'], ['불량수량', num(1), 'defect_qty'], ['불량률', () => '1.2'], ['작업자', pick(P)], ['작업시간', () => '8']]],
    ['payroll', '급여대장', [['귀속년월', M, 'month'], ['지급일', (i) => (i < 20 ? '2026-10-25' : '2026-11-25'), 'pay_date'], ['사번', (i) => `E${pad(1 + (i % 20), 4)}`, 'emp_id'], ['성명', pick(P)], ['부서', pick(['영업팀', '구매팀'])], ['직급', pick(['과장', '대리'])], ['기본급', num(100000), 'base_pay_krw'], ['직책수당', () => '100000'], ['식대', () => '200000'], ['연장근로시간', (i) => String(i % 30), 'overtime_hours'], ['연장근로수당', num(3000), 'overtime_pay_krw'], ['야간근로수당', () => '0'], ['상여금', () => '0'], ['지급총액', num(110000), 'gross_pay_krw'], ['국민연금', num(4500)], ['건강보험', num(3500)], ['소득세', num(3000)], ['공제총액', num(12000)], ['차인지급액', num(98000)], ['은행', pick(['가온은행'])], ['계좌번호', (i) => `110-${200 + i}-${100000 + i}`, 'bank_account']]],
    ['leaves', '근태신청현황', [['신청번호', id('LV'), 'leave_id'], ['신청일자', D], ['사번', id('E'), 'emp_id'], ['성명', pick(P)], ['부서', pick(['영업팀'])], ['근태구분', pick(['연차', '반차', '병가']), 'leave_type'], ['시작일자', D, 'start_date'], ['종료일자', D, 'end_date'], ['일수', () => '1'], ['사유', pick(['개인 사정', '병원'])], ['결재상태', () => '승인']]],
    ['business_trips', '출장신청현황', [['품의번호', id('BT'), 'trip_id'], ['신청일', D], ['사번', id('E'), 'emp_id'], ['성명', pick(P)], ['출장지', pick(['부산', '대전']), 'city'], ['국내외구분', pick(['국내', '해외'])], ['출장시작일', D, 'start_date'], ['출장종료일', D, 'end_date'], ['출장일수', () => '2'], ['출장목적', pick(['납품 협의', '점검']), 'purpose'], ['예상경비', num(1000)], ['정산금액', num(900)], ['상태', () => '승인']]],
    ['contracts', '계약관리대장', [['계약번호', id('CT'), 'contract_no'], ['계약명', pick(['부품 공급 계약', '용역 계약']), 'title'], ['계약구분', pick(['단가', '총액']), 'contract_type'], ['거래처코드', id('V'), 'vendor_id'], ['거래처명', pick(Q)], ['계약일자', D, 'signed_date'], ['계약시작일', D, 'start_date'], ['계약종료일', () => '2027-12-31', 'end_date'], ['계약금액', num(1000000), 'amount_krw'], ['부가세', num(100000)], ['지급조건', () => '60일'], ['자동연장여부', () => 'Y', 'auto_renew'], ['담당부서', () => '구매팀'], ['담당자', pick(P), 'owner_id?'], ['비고', () => '']]],
    ['user_accounts', '시스템 사용자 목록', [['사용자ID', id('u'), 'account_id'], ['사용자명', pick(P)], ['사번', id('E'), 'emp_id'], ['부서명', pick(['영업팀'])], ['직급', pick(['과장'])], ['권한그룹', pick(['일반', '관리자']), 'privilege?'], ['계정상태', pick(['사용', '잠금']), 'status'], ['생성일자', () => '2020-01-02', 'created_date'], ['최종로그인일시', T, 'last_login_date'], ['비밀번호변경일', D], ['비고', () => '']]],
    ['access_logs', '개인정보 접속기록', [['일련번호', (i) => String(1000 + i), 'log_id'], ['접속일시', T, 'accessed_at'], ['사용자ID', id('u'), 'account_id'], ['사용자명', pick(P)], ['부서', () => '인사팀'], ['접속IP', (i) => `10.0.0.${i}`, 'ip_address'], ['메뉴명', pick(['고객조회', '사원조회'])], ['작업구분', pick(['조회', '다운로드']), 'action'], ['조회건수', num(3), 'record_count'], ['다운로드사유', () => '업무']]],
    ['safety_incidents', '안전사고 발생현황', [['사고번호', id('AC'), 'incident_id'], ['발생일시', T, 'occurred_at'], ['사업장', pick(['창원공장', '구미공장']), 'site'], ['부서', () => '생산팀'], ['재해자명', pick(P)], ['사고유형', pick(['넘어짐', '끼임']), 'cause'], ['재해정도', pick(['경상', '중상']), 'severity'], ['상해부위', pick(['손', '발'])], ['휴업일수', (i) => String(i % 5), 'lost_days'], ['사고경위', () => '이동하다 넘어짐'], ['재발방지대책', () => '교육'], ['보고일자', D, 'reported_date'], ['처리상태', () => '완료', 'status']]],
    ['fixed_assets', '유형자산대장', [['자산번호', id('FA'), 'asset_id'], ['자산명', pick(['프레스', '차량']), 'asset_name'], ['자산분류', pick(['기계장치', '차량운반구']), 'category'], ['취득일자', () => '2020-05-01', 'acquired_date'], ['취득수량', () => '1'], ['취득가액', num(1000000), 'acquired_cost_krw'], ['전기말상각누계액', num(300000)], ['당기상각액', num(100000)], ['상각누계액', num(400000)], ['장부가액', num(600000), 'book_value_krw'], ['내용연수', () => '5'], ['상각방법', () => '정액법'], ['사용부서', () => '생산팀'], ['관리자', pick(P)], ['처분일자', (i) => (i < 5 ? D(i) : ''), 'disposed_date'], ['처분가액', (i) => (i < 5 ? num(1000)(i) : ''), 'disposal_price_krw']]],
    ['monthly_financials', '월별 손익현황', [['월', (i) => `2026-${pad(1 + (i % 11))}`, 'month'], ['매출액', num(100000), 'revenue_krw'], ['매출원가', num(70000), 'cogs_krw'], ['매출총이익', num(30000)], ['판매비와관리비', num(20000), 'sga_krw'], ['영업이익', num(10000), 'operating_profit_krw'], ['영업외수익', num(100)], ['영업외비용', num(200)], ['법인세비용차감전순이익', num(9900)], ['법인세비용', num(2000)], ['당기순이익', num(7900), 'net_income_krw']]],
    ['project_monthly', '공사별 진행현황', [['공사번호', (i) => `PJ${pad(1 + (i % 20))}`, 'project_code'], ['공사명', pick(['하수처리장', '물류센터']), 'project_name'], ['발주처', pick(Q)], ['기준월', M, 'month'], ['도급금액', num(1000000), 'contract_amount_krw'], ['실행예산', num(900000), 'est_total_cost_krw'], ['당월원가', num(30000)], ['누계원가', num(300000), 'cost_to_date_krw'], ['진행률', () => '33.3', 'progress_pct'], ['당월수익', num(33000)], ['누계수익', num(333000), 'revenue_to_date_krw'], ['당월기성', num(30000)], ['누계기성', num(310000), 'billed_to_date_krw'], ['미청구공사', num(23000)]]],
    ['quality_claims', '고객클레임 접수대장', [['접수번호', id('QC'), 'claim_id'], ['접수일자', D, 'claim_date'], ['고객코드', id('C'), 'customer_id'], ['고객명', pick(Q)], ['품목코드', id('M'), 'item_code'], ['품목명', pick(['베어링'])], ['LOT번호', id('L')], ['불량유형', pick(['외관', '치수']), 'cause'], ['클레임내용', () => '긁힘'], ['클레임수량', num(1)], ['클레임금액', num(10000), 'claim_amount_krw'], ['원인부서', () => '생산팀'], ['처리상태', () => '완료', 'status'], ['완료일자', D]]],
    ['sales_returns', '매출반품현황', [['반품번호', id('RT'), 'return_id'], ['반품일자', D, 'return_date'], ['거래처코드', id('C'), 'customer_id'], ['거래처명', pick(Q)], ['품목코드', id('M'), 'item_code?'], ['품목명', pick(['베어링'])], ['반품수량', num(1)], ['단가', () => '1000'], ['공급가액', num(10000)], ['부가세', num(1000)], ['합계금액', num(11000), 'amount_krw'], ['반품사유', pick(['불량', '오배송']), 'reason'], ['원매출번호', id('AR'), 'ar_id']]],
    ['items', '품목마스터', [['품목코드', id('M'), 'item_code'], ['품목명', (i) => `부품${i}`, 'item_name'], ['규격', pick(['A1'])], ['단위', () => 'EA', 'unit'], ['품목구분', pick(['원자재', '제품']), 'item_group'], ['대분류', pick(['기계'])], ['중분류', pick(['베어링'])], ['표준원가', num(100), 'std_cost_krw'], ['판매단가', num(150)], ['안전재고', num(1)], ['사용여부', () => 'Y'], ['등록일자', D]]],
    ['vendors', '거래처마스터', [['거래처코드', id('V'), 'vendor_id'], ['거래처명', (i) => `${Q[i % 5]}${i}`, 'vendor_name'], ['거래처구분', pick(['매입', '매입매출'])], ['사업자등록번호', (i) => `123-45-${10000 + i}`, 'biz_no'], ['대표자명', pick(P), 'ceo_name'], ['업태', pick(['제조', '도매'])], ['종목', pick(['부품', '포장']), 'category?'], ['우편번호', () => '12345'], ['주소', () => '경남 창원시', 'address'], ['전화번호', (i) => `055-123-${1000 + i}`, 'phone'], ['팩스번호', (i) => `055-124-${1000 + i}`], ['담당자', pick(P)], ['이메일', (i) => `a${i}@x.kr`], ['은행명', pick(['가온은행']), 'bank_name'], ['계좌번호', (i) => `110-${200 + i}-${100000 + i}`, 'bank_account'], ['예금주', pick(Q), 'account_holder'], ['결제조건', () => '30', 'payment_terms_days'], ['사용여부', () => 'Y', 'status'], ['등록일자', D, 'created_date'], ['등록자', id('E'), 'created_by']]],
    ['employees', '사원명부', [['사번', id('E'), 'emp_id'], ['성명', (i) => `${P[i % 6]}`, 'emp_name'], ['부서코드', pick(['D01', 'D02']), 'dept_code'], ['부서명', pick(['영업팀', '구매팀'])], ['직급', pick(['과장', '대리']), 'position'], ['직책', pick(['팀장', '팀원'])], ['입사일자', () => '2019-03-02', 'hire_date'], ['퇴사일자', (i) => (i < 4 ? D(i) : ''), 'resign_date'], ['재직구분', (i) => (i < 4 ? '퇴직' : '재직'), 'status'], ['휴대폰', (i) => `010-1234-${1000 + i}`, 'phone'], ['이메일', (i) => `a${i}@x.kr`, 'email'], ['급여은행', pick(['가온은행'])], ['급여계좌', (i) => `110-${200 + i}-${100000 + i}`, 'bank_account']]],
    ['cards', '법인카드 관리대장', [['카드번호', (i) => `9410-12**-****-${1000 + i}`, 'card_id|card_no_masked'], ['카드사', pick(['누리카드'])], ['카드종류', pick(['개인형', '공용']), 'card_type'], ['사용자사번', id('E'), 'emp_id'], ['사용자명', pick(P)], ['부서', () => '영업팀'], ['월한도', num(100000), 'monthly_limit_krw'], ['발급일', D, 'issued_date'], ['유효기간', () => '2029-12'], ['상태', () => '사용', 'status'], ['결제계좌', () => '110-222-333333']]],
    ['purchase_orders', '발주현황', [['발주번호', id('PO'), 'po_no'], ['발주일자', D, 'po_date'], ['거래처코드', id('V'), 'vendor_id'], ['거래처명', pick(Q)], ['품번', id('M'), 'item_code'], ['품명', pick(['베어링'])], ['규격', () => 'A'], ['단위', () => 'EA'], ['발주수량', num(1), 'qty'], ['단가', () => '1000', 'unit_price'], ['공급가액', num(1000), 'amount?'], ['부가세', num(100)], ['합계금액', num(1100), 'amount?'], ['납기일자', D, 'delivery_due'], ['입고수량', num(1)], ['미입고수량', () => '0'], ['담당자', pick(P), 'requester_id?'], ['승인자', pick(P), 'approver_id'], ['승인일자', D, 'approved_at?'], ['진행상태', () => '완료', 'status']]],
    ['goods_receipts', '입고현황', [['입고번호', id('GR'), 'gr_no'], ['입고일자', D, 'gr_date'], ['발주번호', id('PO'), 'po_no'], ['거래처코드', id('V'), 'vendor_id'], ['거래처명', pick(Q)], ['품번', id('M'), 'item_code'], ['품명', pick(['베어링'])], ['입고수량', num(3), 'qty'], ['합격수량', num(2)], ['불량수량', num(1), 'defect_qty'], ['단가', () => '1000'], ['입고금액', num(3000)], ['창고', pick(['WH01'])], ['검수자', pick(P), 'inspected_by?']]],
    ['sales_orders', '수주현황', [['수주번호', id('SO'), 'so_no'], ['수주일자', D, 'so_date'], ['거래처코드', id('C'), 'customer_id'], ['거래처명', pick(Q)], ['품번', id('M'), 'item_code'], ['품명', pick(['베어링'])], ['수주수량', num(1), 'qty'], ['단가', () => '1000', 'unit_price'], ['할인율', () => '5', 'discount_pct'], ['공급가액', num(1000), 'amount?'], ['부가세', num(100)], ['합계금액', num(1100), 'amount?'], ['납기요청일', D], ['출하수량', num(1)], ['미출하수량', () => '0'], ['영업담당자', pick(P), 'salesperson_id?'], ['진행상태', () => '출하완료', 'status']]],
    ['fx_rates', '일별 환율고시', [['고시일자', D, 'month'], ['통화코드', pick(['USD', 'EUR', 'JPY']), 'currency'], ['매매기준율', (i) => String(1300 + i), 'rate_krw'], ['현찰살때', (i) => String(1320 + i)], ['현찰팔때', (i) => String(1280 + i)], ['송금보낼때', (i) => String(1310 + i)], ['송금받을때', (i) => String(1290 + i)]]],
  ];
  const off: string[] = [];
  for (const [target, name, cols] of WIDE) {
    const list = await link(name, [cols.map(([h]) => h).join(','), ...Array.from({ length: 40 }, (_, i) => cols.map(([, f]) => f(i)).join(','))].join('\n'));
    if (list.length !== 1 || list[0].target !== target) { off.push(`${name} → ${list.map((m) => m.target).join(', ') || '없음'}`); continue; }
    for (const [h, , want] of cols) {
      const at = Object.entries(list[0].columns).filter(([, x]) => x.from?.includes(h)).map(([k]) => k);
      if (want?.endsWith('?')) continue;
      if (want ? !at.some((k) => want.split('|').includes(k)) : at.length) off.push(`${name}의 ${h} → ${at.join(', ') || '없음'}`);
    }
  }
  assert.deepEqual(off, []);
});

test('상태와 구분에 흔히 적는 말을 정해진 말로 바꾸고, 사용여부 같은 예와 아니오는 열 이름을 보고 읽는다', () => {
  const say = (at: string, raw: string, head?: string) => { const [t, c] = at.split('.'); return valueOf(t, TABLE[t].columns.find((x) => x.name === c)!, raw, head); };
  const KNOWN: [string, string, string][] = [
    ['fixed_assets.category', '차량운반구', '차량'], ['items.item_group', '원재료', '원자재'], ['items.item_group', 'HALB', '반제품'], ['user_accounts.privilege', '시스템 관리자', '특권'], ['user_accounts.status', '사용중지', '잠금'],
    ['access_logs.action', '엑셀 다운로드', '다운로드'], ['contracts.contract_type', '업무위탁', '용역'], ['contracts.status', '계약만료', '만료'], ['safety_incidents.severity', '중상', '휴업재해'], ['safety_incidents.cause', '떨어짐', '추락'],
    ['intercompany_balances.side', '미지급금', '채무'], ['quality_claims.status', '처리완료', '보상완료'], ['leaves.leave_type', '출산휴가', '육아휴직'], ['accounts.account_type', '판매비와관리비', '비용'], ['employees.position', '상무이사', '임원'],
    ['sales_orders.status', '출고완료', '출하완료'], ['payments.method', '무통장 입금', '계좌이체'], ['vendors.category', '운송업', '물류'],
  ];
  assert.deepEqual(KNOWN.map(([at, raw]) => [at, raw, say(at, raw)]), KNOWN);
  const YES_NO: [string, string, string, string][] = [
    ['vendors.status', '사용여부', '정상', '거래중지'], ['vendors.status', '거래중지여부', '거래중지', '정상'], ['employees.status', '퇴직여부', '퇴직', '재직'], ['user_accounts.status', '사용여부', '활성', '잠금'], ['user_accounts.status', '사용중지여부', '잠금', '활성'],
    ['ap_invoices.status', '지급여부', '지급완료', '미지급'], ['card_transactions.settlement_status', '정산여부', '정산완료', '미정산'], ['card_transactions.approval_status', '취소여부', '취소', '승인'], ['cards.status', '정지여부', '정지', '사용'],
  ];
  assert.deepEqual(YES_NO.map(([at, head]) => [at, head, say(at, 'Y', head), say(at, 'N', head)]), YES_NO);
  // 무엇을 묻는지 모르는 예와 아니오는 사람이 잇는다
  assert.deepEqual([say('vendors.status', 'Y', '구분'), say('items.item_group', 'Y', '사용여부'), say('vendors.status', '갑'), say('employees.status', '1', '재직구분')], [null, null, null, null]);
  assert.deepEqual([say('employees.status', '1', '재직여부'), say('employees.status', '0', '재직여부')], ['재직', '퇴직']);
});

test('맞출 때는 없던 말이 나중에 나와도 같은 사전으로 읽고, 맞는 값이 없다고 정한 말은 더 묻지 않는다', async () => {
  const kinds = (extra: string[]): string => `승인번호,카드번호,승인일시,가맹점명,업종명,승인금액\n${[...Array.from({ length: 5200 }, (_, i) => ['일반음식점', '카페', '편의점'][i % 3]), ...extra].map((k, i) => `${100000 + i},1234-****-****-5678,2026-11-${String((i % 28) + 1).padStart(2, '0')} 12:${String(i % 60).padStart(2, '0')}:00,가게${i % 90},${k},${9000 + i}`).join('\n')}`;
  const CATEGORY = "SELECT merchant_category AS k, count(*) AS n FROM card_transactions WHERE merchant_category NOT IN ('일반음식점', '카페', '편의점') GROUP BY 1 ORDER BY 1";
  const f = fixture();
  const r = await feed(f, { 카드승인내역: kinds(['대형마트', '한식', '전자제품', '전자제품']) });
  assert.deepEqual(r.mappings.find((m) => m.target === 'card_transactions')!.columns.merchant_category.codes, undefined, '앞쪽만 보면 바꿀 말이 없다');
  assert.deepEqual(r.all(CATEGORY), [{ k: '마트', n: 1 }, { k: '전자제품', n: 2 }]);
  assert.match(String(r.said('모르는 값')), /주의,업종에 모르는 값이 있습니다\('전자제품' 2건\).*'이 가운데 없음'/);

  const next = r.mappings.map((m) => (m.target === 'card_transactions' ? { ...m, columns: { ...m.columns, merchant_category: { ...m.columns.merchant_category, transform: 'code' as const, codes: { 전자제품: '전자제품' } } } } : m));
  const again = await feed(f, { 카드승인내역: kinds(['대형마트', '한식', '전자제품', '전자제품']) }, { mappings: next });
  assert.deepEqual([again.said('모르는 값'), again.all(CATEGORY)], [[], [{ k: '마트', n: 1 }, { k: '전자제품', n: 2 }]]);
  // 그 뒤에 처음 보는 말이 또 나오면 그 말만 묻는다
  const later = await feed(f, { 카드승인내역: kinds(['전자제품', '서적']) }, { mappings: next });
  assert.match(String(later.said('모르는 값')), /주의,업종에 모르는 값이 있습니다\('서적' 1건\)/);
});

// ERP마다 다른 표·열 이름을 표준 표에 잇는 사전. 자동 매핑이 읽고, 데모 원천(sample.ts)이 거꾸로 써서 ERP 모양의 표를 만든다.
// 열마다 후보를 앞에서부터 찾는다. ZZ로 시작하는 열은 표준 SAP에 없어 회사가 추가해 쓰는 열이다.
import type { ColumnMapping, LinePair, Lookup, RowFilter } from './types.ts';
import { CREDIT, DEBIT, PAIR_AMOUNT, PAIR_NO } from './lines.ts';

export interface Candidate extends ColumnMapping {
  /** 첫 원천 열의 표본이 이 모양일 때만 쓴다 */
  when?: RegExp;
  /** 장부 통화가 원화인 법인에서만 쓴다 */
  krwBooks?: boolean;
}

export interface Preset {
  target: string;
  source: string;
  lookups?: Lookup[];
  filter?: RowFilter[];
  /** 차변과 대변이 줄로 나뉜 전표. entry는 한 전표를 알아보는 열의 후보다 */
  pair?: Omit<LinePair, 'entry' | 'down'> & { entry: Candidate | Candidate[] };
  columns: Record<string, Candidate | Candidate[]>;
}

export interface PresetFamily { id: 'sap' | 'douzone'; origin: string; tables: Record<string, string>; presets: Preset[] }

const t = (f: string): Candidate => ({ from: [f], transform: 'trim' });
/** 앞에 0을 채워 저장하는 코드 */
const k = (f: string): Candidate => ({ from: [f], transform: 'strip_zero' });
const d = (f: string): Candidate => ({ from: [f], transform: 'date' });
const dt = (day: string, time: string): Candidate => ({ from: [day, time], transform: 'datetime' });
const ym = (y: string, m: string): Candidate => ({ from: [y, m], transform: 'month' });
const n = (f: string): Candidate => ({ from: [f], transform: 'number' });
const i = (f: string): Candidate => ({ from: [f], transform: 'int' });
const x = (f: string): Candidate => ({ from: [f], transform: 'flag' });
const cd = (f: string | string[], codes: Record<string, string>): Candidate => ({ from: [f].flat(), transform: 'code', codes });
/** 거래 통화 금액 */
const amt = (f: string, cur: string, per?: string): Candidate => ({ from: per ? [f, cur, per] : [f, cur], transform: 'sap_amount' });
/** 장부 통화(원화) 금액 */
const won = (f: string): Candidate => ({ from: [f], transform: 'sap_amount', value: 'KRW', krwBooks: true });
/** SAP 전표번호는 해마다 다시 시작하므로 열 자리 번호에는 회계연도를 붙여야 겹치지 않는다 */
const doc = (no: string, year: string): Candidate[] => [{ from: [no, year], transform: 'concat', when: /^\d{10}$/ }, t(no)];

const CURRENT: RowFilter[] = [{ column: 'ENDDA', values: ['99991231'] }];
/** 3은 한국어, E는 영어 */
const LANGUAGE: RowFilter[] = [{ column: 'SPRAS', values: ['3', 'E'] }];
/** 플랜트가 어느 회사 것인지 */
const plant = (f: string): Lookup => ({ source: 'T001K', on: { BWKEY: f } });

export const SAP: PresetFamily = {
  id: 'sap', origin: 'SAP 표준',
  tables: {
    LFA1: '공급업체 기본정보', LFBK: '공급업체 은행 계좌', LFB1: '공급업체 회사별 정보', CDHDR: '변경 문서 머리', CDPOS: '변경 문서 항목', KNA1: '고객 기본정보', KNKK: '고객 여신', KNB1: '고객 회사별 정보',
    MARA: '자재 기본정보', MAKT: '자재 이름', MBEW: '자재 평가', T001K: '플랜트별 회사', CSKS: '코스트센터', CSKT: '코스트센터 이름', PA0001: '인사 조직 배정', PA0000: '인사 재직 상태', PA0009: '인사 급여 계좌', PA0041: '인사 날짜', PA0105: '인사 연락처', PA0006: '인사 주소',
    EKKO: '구매오더 머리', EKPO: '구매오더 항목', EKKN: '구매오더 계정 지정', EKET: '구매오더 납품 일정', EKBE: '구매오더 이력', RBKP: '송장 머리', RSEG: '송장 항목', REGUH: '자동지급 결과', REGUP: '자동지급 처리 항목',
    VBAK: '판매오더 머리', VBAP: '판매오더 항목', VBRK: '청구 문서 머리', VBRP: '청구 문서 항목', LIKP: '출하 머리', BSID: '고객 미결 항목', BKPF: '회계전표 머리', BSEG: '회계전표 항목', ANLA: '고정자산 기본정보', ANLC: '고정자산 금액',
    MARDH: '저장위치별 월말 재고', MBEWH: '월말 재고 금액', AFKO: '생산오더 머리', AFPO: '생산오더 항목', PA2001: '근태', PTRV_HEAD: '출장 머리', USR02: '사용자 로그인 정보', AGR_USERS: '역할별 사용자',
  },
  presets: [
    { target: 'departments', source: 'CSKS', lookups: [{ source: 'CSKT', on: { KOSTL: 'KOSTL' }, filter: LANGUAGE }], columns: { entity_code: t('BUKRS'), dept_code: k('KOSTL'), dept_name: t('CSKT.KTEXT'), division: t('KHINR') } },
    { target: 'employees', source: 'PA0001', filter: CURRENT, lookups: [
      { source: 'PA0000', on: { PERNR: 'PERNR' }, filter: CURRENT }, { source: 'PA0041', on: { PERNR: 'PERNR' }, filter: CURRENT }, { source: 'PA0009', on: { PERNR: 'PERNR' }, filter: CURRENT },
      { source: 'PA0006', on: { PERNR: 'PERNR' }, filter: CURRENT }, { source: 'PA0105', on: { PERNR: 'PERNR' }, filter: [{ column: 'SUBTY', values: ['0010'] }, ...CURRENT] },
    ], columns: {
      entity_code: t('BUKRS'), emp_id: k('PERNR'), emp_name: t('ENAME'), dept_code: k('KOSTL'), position: t('ZZJIKGUB'), job: t('ZZJIKMU'), hire_date: d('PA0041.DAT01'), resign_date: d('PA0041.DAT02'),
      status: cd('PA0000.STAT2', { 3: '재직', 1: '휴직', 0: '퇴직' }), bank_account: t('PA0009.BANKN'), phone: t('PA0006.TELNR'), home_area: t('PA0006.ORT01'), email: t('PA0105.USRID_LONG'),
    } },
    { target: 'vendors', source: 'LFA1', lookups: [{ source: 'LFB1', on: { LIFNR: 'LIFNR' } }, { source: 'LFBK', on: { LIFNR: 'LIFNR' } }], columns: {
      entity_code: t('LFB1.BUKRS'), vendor_id: k('LIFNR'), vendor_name: t('NAME1'), biz_no: [t('STCD2'), t('STCD1')], ceo_name: t('J_1KFREPRE'), country: t('LAND1'), bank_name: [t('LFBK.ZZBANKA'), t('LFBK.BANKL')], bank_account: t('LFBK.BANKN'), account_holder: t('LFBK.KOINH'),
      address: t('STRAS'), phone: t('TELF1'), created_date: d('ERDAT'), created_by: t('ERNAM'), status: [cd('ZZSTATUS', { '': '정상', X: '거래중지', H: '휴업', C: '폐업' }), cd('SPERR', { '': '정상', X: '거래중지' })], category: [t('ZZCATEGORY'), t('KTOKK')],
      related_party: [x('ZZRELATED'), cd('VBUND', { '': '0', '*': '1' })], payment_terms_days: i('LFB1.ZZZTAGE'), subcontract: x('ZZSUBCON'),
    } },
    { target: 'vendor_changes', source: 'CDHDR', filter: [{ column: 'OBJECTCLAS', values: ['KRED'] }], lookups: [{ source: 'CDPOS', on: { CHANGENR: 'CHANGENR' } }], columns: {
      entity_code: t('ZZBUKRS'), change_id: k('CHANGENR'), vendor_id: k('OBJECTID'), changed_at: dt('UDATE', 'UTIME'), field: cd('CDPOS.FNAME', { BANKN: '계좌번호', STRAS: '주소', J_1KFREPRE: '대표자', ZTERM: '지급조건', TELF1: '전화번호' }),
      old_value: t('CDPOS.VALUE_OLD'), new_value: t('CDPOS.VALUE_NEW'), changed_by: t('USERNAME'), approved_by: t('ZZAPPROVER'),
    } },
    { target: 'customers', source: 'KNA1', lookups: [{ source: 'KNB1', on: { KUNNR: 'KUNNR' } }, { source: 'KNKK', on: { KUNNR: 'KUNNR' } }], columns: {
      entity_code: t('KNB1.BUKRS'), customer_id: k('KUNNR'), customer_name: t('NAME1'), biz_no: [t('STCD2'), t('STCD1')], country: t('LAND1'), created_date: d('ERDAT'), credit_limit_krw: won('KNKK.KLIMK'),
      credit_grade: t('KNKK.CTLPC'), related_party: [x('ZZRELATED'), cd('VBUND', { '': '0', '*': '1' })], status: [cd('ZZSTATUS', { '': '정상', X: '거래중지', H: '휴업', C: '폐업' }), cd('SPERR', { '': '정상', X: '거래중지' })], payment_terms_days: i('KNB1.ZZZTAGE'),
    } },
    { target: 'items', source: 'MBEW', lookups: [plant('BWKEY'), { source: 'MARA', on: { MATNR: 'MATNR' } }, { source: 'MAKT', on: { MATNR: 'MATNR' }, filter: LANGUAGE }], columns: {
      entity_code: t('T001K.BUKRS'), item_code: k('MATNR'), item_name: t('MAKT.MAKTX'), item_group: cd('MARA.MTART', { ROH: '원자재', ERSA: '부품', HALB: '반제품', FERT: '제품', HAWA: '상품', HIBE: '소모품', DIEN: '용역' }), unit: t('MARA.MEINS'), std_cost_krw: won('STPRS'),
    } },
    { target: 'purchase_orders', source: 'EKKO', filter: [{ column: 'BSTYP', values: ['F'] }], lookups: [
      { source: 'EKPO', on: { EBELN: 'EBELN' }, sum: ['MENGE', 'NETWR', 'ZZNETWR_KRW'] }, { source: 'EKKN', on: { EBELN: 'EBELN' } }, { source: 'EKET', on: { EBELN: 'EBELN' } },
    ], columns: {
      entity_code: t('BUKRS'), po_no: k('EBELN'), po_date: d('BEDAT'), vendor_id: k('LIFNR'), item_code: k('EKPO.MATNR'), qty: n('EKPO.MENGE'), unit_price: amt('EKPO.NETPR', 'WAERS', 'EKPO.PEINH'), amount: amt('EKPO.NETWR', 'WAERS'), currency: t('WAERS'), amount_krw: won('EKPO.ZZNETWR_KRW'),
      dept_code: k('EKKN.KOSTL'), requester_id: t('ERNAM'), approver_id: t('ZZAPPROVER'), approved_at: dt('ZZAPPRDAT', 'ZZAPPRTIM'), contract_method: t('ZZBIDTYPE'), bid_count: i('ZZBIDCNT'), contract_no: k('EKPO.KONNR'), delivery_due: d('EKET.EINDT'),
      status: cd(['EKPO.LOEKZ', 'EKPO.ELIKZ'], { '|': '발주', '|X': '입고완료', 'L|': '취소', 'L|X': '취소' }),
    } },
    { target: 'contracts', source: 'EKKO', filter: [{ column: 'BSTYP', values: ['K'] }], lookups: [{ source: 'EKPO', on: { EBELN: 'EBELN' } }], columns: {
      entity_code: t('BUKRS'), contract_no: k('EBELN'), vendor_id: k('LIFNR'), title: [t('ZZTITLE'), t('EKPO.TXZ01')], contract_type: t('ZZCTRTYPE'), item_code: k('EKPO.MATNR'), unit_price: amt('EKPO.NETPR', 'WAERS', 'EKPO.PEINH'), currency: t('WAERS'), amount_krw: won('ZZKTWRT_KRW'),
      signed_date: [d('ZZSIGNDAT'), d('BEDAT')], start_date: d('KDATB'), end_date: d('KDATE'), auto_renew: x('ZZRENEW'), owner_id: t('ERNAM'), status: t('ZZCTRSTAT'),
    } },
    { target: 'goods_receipts', source: 'EKBE', filter: [{ column: 'VGABE', values: ['1'] }], lookups: [{ source: 'EKKO', on: { EBELN: 'EBELN' } }], columns: {
      entity_code: t('EKKO.BUKRS'), gr_no: doc('BELNR', 'GJAHR'), po_no: k('EBELN'), vendor_id: [k('ZZLIFNR'), k('EKKO.LIFNR')], gr_date: d('BUDAT'), item_code: k('MATNR'), qty: n('MENGE'), inspected_by: [t('ZZPRUEFER'), t('ERNAM')],
      result: cd('ZZVCODE', { A: '합격', B: '조건부', R: '불합격' }), defect_qty: n('ZZDEFECT'),
    } },
    { target: 'ap_invoices', source: 'RBKP', lookups: [{ source: 'RSEG', on: { BELNR: 'BELNR', GJAHR: 'GJAHR' }, sum: ['MENGE', 'WRBTR'] }], columns: {
      entity_code: t('BUKRS'), invoice_id: doc('BELNR', 'GJAHR'), vendor_id: k('LIFNR'), vendor_invoice_no: t('XBLNR'), po_no: k('RSEG.EBELN'), invoice_date: d('BLDAT'), posting_date: d('BUDAT'), due_date: [d('ZZFAEDT'), d('ZFBDT')],
      qty: n('RSEG.MENGE'), unit_price: amt('RSEG.ZZNETPR', 'WAERS'), supply_amount: amt('RSEG.WRBTR', 'WAERS'), vat_amount: amt('WMWST1', 'WAERS'), amount: amt('RMWWR', 'WAERS'), currency: t('WAERS'), amount_krw: won('ZZRMWWR_KRW'), description: t('BKTXT'), created_by: t('USNAM'), approved_by: t('ZZAPPROVER'),
      status: [cd('ZZPAYSTAT', { '': '미지급', P: '지급완료', A: '보류' }), cd('ZLSPR', { '': '미지급', '*': '보류' })],
    } },
    { target: 'payments', source: 'REGUH', filter: [{ column: 'XVORL', values: [''] }], lookups: [
      { source: 'REGUP', on: { ZBUKR: 'ZBUKR', LAUFD: 'LAUFD', LAUFI: 'LAUFI', VBLNR: 'VBLNR' } }, { source: 'BKPF', on: { BUKRS: 'REGUP.BUKRS', BELNR: 'REGUP.BELNR', GJAHR: 'REGUP.GJAHR' } },
    ], columns: {
      entity_code: t('ZBUKR'), payment_id: [{ from: ['VBLNR', 'REGUP.GJAHR'], transform: 'concat', when: /^\d{10}$/ }, t('VBLNR')],
      // 회계전표의 AWKEY에는 송장 문서번호와 회계연도가 이어 붙어 있어 ap_invoices의 번호와 맞는다
      invoice_id: [{ from: ['BKPF.AWKEY'], transform: 'trim', when: /^\d{14}/ }, t('REGUP.BELNR')], vendor_id: k('LIFNR'), paid_at: [dt('ZALDT', 'ZZZALTM'), d('ZALDT')], amount: amt('RWBTR', 'WAERS'), currency: t('WAERS'), amount_krw: won('RBETR'),
      payee_name: [t('KOINH'), t('ZNME1')], payee_bank: [t('ZZBANKA'), t('ZBNKL')], payee_account: t('ZBNKN'), method: cd('RZAWE', { T: '계좌이체', W: '어음', E: '현금', K: '카드' }), created_by: t('ZZERNAM'), approved_by: t('ZZAPPROVER'), approved_at: dt('ZZAPPRDAT', 'ZZAPPRTIM'), memo: t('ZZSGTXT'),
    } },
    { target: 'sales_orders', source: 'VBAK', filter: [{ column: 'VBTYP', values: ['C'] }], lookups: [{ source: 'VBAP', on: { VBELN: 'VBELN' }, sum: ['KWMENG'] }], columns: {
      entity_code: t('BUKRS_VF'), so_no: k('VBELN'), so_date: d('AUDAT'), customer_id: k('KUNNR'), item_code: k('VBAP.MATNR'), qty: n('VBAP.KWMENG'), list_price: amt('VBAP.ZZLISTPR', 'WAERK'), unit_price: amt('VBAP.NETPR', 'WAERK', 'VBAP.KPEIN'), discount_pct: n('VBAP.ZZDISCPCT'), amount: amt('NETWR', 'WAERK'), currency: t('WAERK'), amount_krw: won('ZZNETWR_KRW'),
      salesperson_id: [t('ZZSALESMAN'), t('ERNAM')], approver_id: t('ZZAPPROVER'), status: cd(['GBSTK', 'ABSTK'], { 'A|A': '접수', 'B|A': '접수', 'C|A': '출하완료', 'C|C': '취소', 'A|C': '취소', 'A|': '접수', 'B|': '접수', 'C|': '출하완료' }),
    } },
    { target: 'sales_returns', source: 'VBAK', filter: [{ column: 'VBTYP', values: ['H'] }], columns: { entity_code: t('BUKRS_VF'), return_id: k('VBELN'), ar_id: k('VGBEL'), customer_id: k('KUNNR'), return_date: d('AUDAT'), amount_krw: [won('ZZNETWR_KRW'), { from: ['NETWR', 'WAERK', 'AUDAT'], transform: 'fx_krw' }], reason: [t('ZZREASON'), t('AUGRU')] } },
    { target: 'ar_invoices', source: 'VBRK', lookups: [{ source: 'VBRP', on: { VBELN: 'VBELN' } }, { source: 'LIKP', on: { VBELN: 'VBRP.VGBEL' } }, { source: 'BSID', on: { VBELN: 'VBELN' } }], columns: {
      entity_code: t('BUKRS'), ar_id: k('VBELN'), so_no: k('VBRP.AUBEL'), customer_id: k('KUNRG'), ship_date: d('LIKP.WADAT_IST'), revenue_date: d('FKDAT'), due_date: [d('BSID.ZZFAEDT'), d('BSID.ZFBDT')], amount: amt('NETWR', 'WAERK'), currency: t('WAERK'), amount_krw: won('ZZNETWR_KRW'),
      collected_krw: won('ZZCOLLECT_KRW'), collected_date: d('ZZCOLLECT_DAT'), status: cd('ZZCLRSTAT', { A: '미수', B: '부분수금', C: '완납' }), bl_no: t('LIKP.BOLNR'),
    } },
    // 송장·매출·지급 전표는 각각의 표에서 읽으므로 총계정원장 전표만 가져온다
    { target: 'journal_entries', source: 'BSEG', lookups: [{ source: 'BKPF', on: { BUKRS: 'BUKRS', BELNR: 'BELNR', GJAHR: 'GJAHR' }, filter: [{ column: 'BLART', values: ['SA', 'SB', 'AB', 'ZA'] }], required: true }],
      pair: { entry: doc('BELNR', 'GJAHR'), debit: 'DMBTR', credit: 'DMBTR', side: { column: 'SHKZG', debit: 'S', credit: 'H' } }, columns: {
        entity_code: t('BUKRS'), je_no: t(PAIR_NO), posting_date: d('BKPF.BUDAT'), entry_at: dt('BKPF.CPUDT', 'BKPF.CPUTM'), account_debit: k(`${DEBIT}HKONT`), account_credit: k(`${CREDIT}HKONT`), amount_krw: won(PAIR_AMOUNT), description: [t('BKPF.BKTXT'), t('SGTXT')],
        source: cd('BKPF.TCODE', { FB50: '수기', FB01: '수기', FBB1: '수기', FBD1: '자동', 'F-03': '반제', FB1S: '반제', '*': '자동' }), created_by: t('BKPF.USNAM'), approved_by: [t('BKPF.ZZAPPROVER'), t('BKPF.PPNAM')], is_reversal: cd('BKPF.XREVERSAL', { '': '0', 1: '1', 2: '1' }), cleared_date: d(`${DEBIT}AUGDT`), ref_no: t('BKPF.XBLNR'),
      } },
    { target: 'fixed_assets', source: 'ANLA', lookups: [{ source: 'ANLC', on: { BUKRS: 'BUKRS', ANLN1: 'ANLN1' } }], columns: {
      entity_code: t('BUKRS'), asset_id: k('ANLN1'), asset_name: t('TXT50'), category: cd('ANLKL', { 2000: '기계장치', 3100: '차량', 3000: '비품', 1100: '건물', 4000: '소프트웨어' }), acquired_date: d('AKTIV'), acquired_cost_krw: won('ANLC.KANSW'), book_value_krw: won('ANLC.ZZBUCHWERT'),
      disposed_date: d('DEAKT'), disposal_price_krw: won('ANLC.ZZERLOES'), disposed_to: t('ZZKUNNR'), approved_by: t('ZZAPPROVER'),
    } },
    { target: 'inventory_balances', source: 'MARDH', lookups: [plant('WERKS'), { source: 'MBEWH', on: { MATNR: 'MATNR', LFGJA: 'LFGJA', LFMON: 'LFMON', ZZLGORT: 'LGORT' } }], columns: {
      entity_code: t('T001K.BUKRS'), month: ym('LFGJA', 'LFMON'), item_code: k('MATNR'), warehouse: t('LGORT'), qty: n('LABST'), value_krw: won('MBEWH.SALK3'), last_movement_date: d('ZZLASTMOVE'),
    } },
    { target: 'production_orders', source: 'AFKO', lookups: [{ source: 'AFPO', on: { AUFNR: 'AUFNR' } }, plant('AFPO.DWERK')], columns: { entity_code: t('T001K.BUKRS'), prod_no: k('AUFNR'), prod_date: d('GSTRP'), item_code: k('AFPO.MATNR'), line: t('ZZLINE'), planned_qty: n('GAMNG'), good_qty: n('AFPO.WEMNG'), defect_qty: n('ZZDEFECT') } },
    { target: 'leaves', source: 'PA2001', columns: { entity_code: t('ZZBUKRS'), leave_id: k('ZZDOCNR'), emp_id: k('PERNR'), leave_type: cd('AWART', { '0100': '연차', '0200': '병가', '0300': '경조', '0400': '육아휴직', '0500': '휴직' }), start_date: d('BEGDA'), end_date: d('ENDDA') } },
    { target: 'business_trips', source: 'PTRV_HEAD', columns: { entity_code: t('ZZBUKRS'), trip_id: k('REINR'), emp_id: k('PERNR'), country: t('MOLGA'), city: t('ZORT1'), purpose: t('KUNDE'), start_date: d('DATV1'), end_date: d('DATB1') } },
    { target: 'user_accounts', source: 'USR02', columns: {
      entity_code: t('ZZBUKRS'), account_id: t('BNAME'), emp_id: k('ZZPERNR'), system_name: [t('ZZSYSTEM'), { value: 'ERP' }], privilege: cd('CLASS', { SUPER: '특권', '': '일반', '*': '일반' }), created_date: d('ERDAT'), last_login_date: d('TRDAT'), status: cd('UFLAG', { 0: '활성', 64: '잠금', 128: '잠금', 32: '잠금', 192: '잠금', 255: '삭제' }),
    } },
    { target: 'user_roles', source: 'AGR_USERS', columns: {
      entity_code: t('ZZBUKRS'), account_id: t('UNAME'), granted_date: d('FROM_DAT'), granted_by: t('CHANGE_USR'), role_name: cd('AGR_NAME', {
        Z_VENDOR_MAINTAIN: '거래처등록', Z_PO_CREATE: '발주작성', Z_PO_RELEASE: '발주승인', Z_INVOICE_POST: '송장입력', Z_PAYMENT_RUN: '지급실행', Z_JE_POST: '전표작성', Z_JE_APPROVE: '전표승인', Z_PAYROLL_MASTER: '급여마스터', Z_PAYROLL_RUN: '급여지급', Z_STOCK_ADJUST: '재고조정', Z_DISPLAY: '조회',
      }),
    } },
  ],
};

export const DOUZONE: PresetFamily = {
  id: 'douzone', origin: '더존 표준',
  tables: {
    MA_DEPT: '부서', MA_EMP: '사원', MA_PARTNER: '거래처', MA_PITEM: '품목', PU_POH: '발주 머리', PU_POL: '발주 항목', PU_RCVH: '입고 머리', PU_RCVL: '입고 항목', PU_IVH: '매입 머리', PU_IVL: '매입 항목',
    SA_SOH: '수주 머리', SA_SOL: '수주 항목', SA_IVH: '매출 머리', SA_IVL: '매출 항목', FI_DOCU: '회계전표', CZ_FI_PAYMENT: '대금 지급', CZ_SA_PARTNER: '매출처',
  },
  presets: [
    { target: 'departments', source: 'MA_DEPT', columns: { entity_code: t('CD_COMPANY'), dept_code: t('CD_DEPT'), dept_name: t('NM_DEPT'), division: t('NM_BIZAREA') } },
    { target: 'employees', source: 'MA_EMP', columns: {
      entity_code: t('CD_COMPANY'), emp_id: t('NO_EMP'), emp_name: t('NM_KOR'), dept_code: t('CD_DEPT'), position: t('NM_DUTY_RANK'), job: t('NM_DUTY_WORK'), hire_date: d('DT_ENTER'), resign_date: d('DT_RETIRE'), status: cd('CD_INCOM', { '001': '재직', '002': '휴직', '099': '퇴직' }),
      bank_account: t('NO_BANK1'), phone: t('NO_TEL_EMER'), home_area: t('NM_AREA'), email: t('NO_EMAIL'),
    } },
    { target: 'vendors', source: 'MA_PARTNER', columns: {
      entity_code: t('CD_COMPANY'), vendor_id: t('CD_PARTNER'), vendor_name: t('LN_PARTNER'), biz_no: t('NO_COMPANY'), ceo_name: t('NM_CEO'), country: t('CD_NATION'), bank_name: t('NM_BANK'), bank_account: t('NO_DEPOSIT'), account_holder: t('NM_DEPOSIT'), address: t('DC_ADS1_H'), phone: t('NO_TEL'),
      created_date: d('DTS_INSERT'), created_by: t('ID_INSERT'), status: cd('CD_CLOSE', { '': '정상', 1: '거래중지', 2: '휴업', 3: '폐업' }), category: t('NM_CLS_PARTNER'), related_party: x('YN_RELATED'), payment_terms_days: i('DT_PAY_TERM'), subcontract: x('YN_SUBCON'),
    } },
    { target: 'customers', source: 'CZ_SA_PARTNER', columns: {
      entity_code: t('CD_COMPANY'), customer_id: t('CD_PARTNER'), customer_name: t('LN_PARTNER'), biz_no: t('NO_COMPANY'), country: t('CD_NATION'), created_date: d('DTS_INSERT'), credit_limit_krw: n('AM_CREDIT'), credit_grade: t('CD_CREDIT_GRADE'), related_party: x('YN_RELATED'),
      status: cd('CD_CLOSE', { '': '정상', 1: '거래중지', 2: '휴업', 3: '폐업' }), payment_terms_days: i('DT_RCP_TERM'),
    } },
    { target: 'items', source: 'MA_PITEM', columns: { entity_code: t('CD_COMPANY'), item_code: t('CD_ITEM'), item_name: t('NM_ITEM'), item_group: cd('CLS_ITEM', { '001': '원자재', '002': '부품', '004': '반제품', '005': '제품', '009': '상품', '003': '소모품', '006': '용역' }), unit: t('UNIT_IM'), std_cost_krw: n('UM_STND') } },
    { target: 'purchase_orders', source: 'PU_POH', lookups: [{ source: 'PU_POL', on: { CD_COMPANY: 'CD_COMPANY', NO_PO: 'NO_PO' }, sum: ['QT_PO', 'AM_EX', 'AM'] }], columns: {
      entity_code: t('CD_COMPANY'), po_no: t('NO_PO'), po_date: d('DT_PO'), vendor_id: t('CD_PARTNER'), item_code: t('PU_POL.CD_ITEM'), qty: n('PU_POL.QT_PO'), unit_price: n('PU_POL.UM_EX_PO'), amount: n('PU_POL.AM_EX'), currency: t('CD_EXCH'), amount_krw: n('PU_POL.AM'), dept_code: t('CD_DEPT'), requester_id: t('NO_EMP'),
      approver_id: t('ID_APPROVAL'), approved_at: dt('DT_APPROVAL', 'TM_APPROVAL'), contract_method: t('NM_BID'), bid_count: i('QT_BID'), contract_no: t('PU_POL.NO_CONTRACT'), delivery_due: d('PU_POL.DT_LIMIT'), status: cd('PU_POL.FG_POST', { O: '발주', C: '입고완료', D: '취소' }),
    } },
    { target: 'goods_receipts', source: 'PU_RCVH', lookups: [{ source: 'PU_RCVL', on: { CD_COMPANY: 'CD_COMPANY', NO_RCV: 'NO_RCV' }, sum: ['QT_RCV', 'QT_BAD'] }], columns: {
      entity_code: t('CD_COMPANY'), gr_no: t('NO_RCV'), po_no: t('PU_RCVL.NO_PO'), vendor_id: t('CD_PARTNER'), gr_date: d('DT_RCV'), item_code: t('PU_RCVL.CD_ITEM'), qty: n('PU_RCVL.QT_RCV'), inspected_by: t('NO_EMP'), result: cd('PU_RCVL.FG_QC', { Y: '합격', C: '조건부', N: '불합격' }), defect_qty: n('PU_RCVL.QT_BAD'),
    } },
    { target: 'ap_invoices', source: 'PU_IVH', lookups: [{ source: 'PU_IVL', on: { CD_COMPANY: 'CD_COMPANY', NO_IV: 'NO_IV' }, sum: ['QT_IV'] }], columns: {
      entity_code: t('CD_COMPANY'), invoice_id: t('NO_IV'), vendor_id: t('CD_PARTNER'), vendor_invoice_no: t('NO_TAX'), po_no: t('PU_IVL.NO_PO'), invoice_date: d('DT_TAX'), posting_date: d('DT_PROCESS'), due_date: d('DT_PAY_PREARRANGED'), qty: n('PU_IVL.QT_IV'), unit_price: n('PU_IVL.UM_EX'),
      supply_amount: n('AM_EX'), vat_amount: n('VAT_TAX'), amount: n('AM_TOT'), currency: t('CD_EXCH'), amount_krw: n('AM_K'), description: t('DC_REMARK'), created_by: t('ID_INSERT'), approved_by: t('ID_APPROVAL'), status: cd('ST_PAY', { N: '미지급', Y: '지급완료', H: '보류' }),
    } },
    { target: 'payments', source: 'CZ_FI_PAYMENT', columns: {
      entity_code: t('CD_COMPANY'), payment_id: t('NO_PAY'), invoice_id: t('NO_IV'), vendor_id: t('CD_PARTNER'), paid_at: dt('DT_PAY', 'TM_PAY'), amount: n('AM_EX'), currency: t('CD_EXCH'), amount_krw: n('AM'), payee_name: t('NM_DEPOSIT'), payee_bank: t('NM_BANK'), payee_account: t('NO_DEPOSIT'), method: cd('FG_PAY', { 1: '계좌이체', 2: '어음', 3: '현금', 4: '카드' }),
      created_by: t('ID_INSERT'), approved_by: t('ID_APPROVAL'), approved_at: dt('DT_APPROVAL', 'TM_APPROVAL'), memo: t('DC_REMARK'),
    } },
    { target: 'sales_orders', source: 'SA_SOH', lookups: [{ source: 'SA_SOL', on: { CD_COMPANY: 'CD_COMPANY', NO_SO: 'NO_SO' }, sum: ['QT_SO', 'AM_SO', 'AM_WONAMT'] }], columns: {
      entity_code: t('CD_COMPANY'), so_no: t('NO_SO'), so_date: d('DT_SO'), customer_id: t('CD_PARTNER'), item_code: t('SA_SOL.CD_ITEM'), qty: n('SA_SOL.QT_SO'), list_price: n('SA_SOL.UM_BASE'), unit_price: n('SA_SOL.UM_SO'), discount_pct: n('SA_SOL.RT_DSCNT'), amount: n('SA_SOL.AM_SO'), currency: t('CD_EXCH'), amount_krw: n('SA_SOL.AM_WONAMT'),
      salesperson_id: t('NO_EMP'), approver_id: t('ID_APPROVAL'), status: cd('STA_SO', { O: '접수', C: '출하완료', D: '취소' }),
    } },
    { target: 'ar_invoices', source: 'SA_IVH', lookups: [{ source: 'SA_IVL', on: { CD_COMPANY: 'CD_COMPANY', NO_IV: 'NO_IV' } }], columns: {
      entity_code: t('CD_COMPANY'), ar_id: t('NO_IV'), so_no: t('SA_IVL.NO_SO'), customer_id: t('CD_PARTNER'), ship_date: d('SA_IVL.DT_IO'), revenue_date: d('DT_PROCESS'), due_date: d('DT_RCP_RSV'), amount: n('AM_EX'), currency: t('CD_EXCH'), amount_krw: n('AM_K'), collected_krw: n('AM_RCP'), collected_date: d('DT_RCP'), status: cd('ST_RCP', { N: '미수', P: '부분수금', Y: '완납' }), bl_no: t('NO_BL'),
    } },
    { target: 'journal_entries', source: 'FI_DOCU', pair: { entry: t('NO_DOCU'), debit: 'AM_DR', credit: 'AM_CR', side: { column: 'TP_DRCR', debit: '1', credit: '2' } }, columns: {
      entity_code: t('CD_COMPANY'), je_no: t(PAIR_NO), posting_date: d('DT_ACCT'), entry_at: dt('DT_WRITE', 'TM_WRITE'), account_debit: t(`${DEBIT}CD_ACCT`), account_credit: t(`${CREDIT}CD_ACCT`), amount_krw: n(PAIR_AMOUNT), description: t('NM_NOTE'), source: cd('CD_DOCU', { '11': '수기', '21': '자동', '31': '반제' }),
      created_by: t('ID_WRITE'), approved_by: t('ID_ACCEPT'), is_reversal: x('YN_REVERSE'), cleared_date: d(`${DEBIT}DT_BAN`), ref_no: t('NO_REF'),
    } },
  ],
};

export const FAMILIES = [SAP, DOUZONE];
export const listOf = <T>(v: T | T[]): T[] => (Array.isArray(v) ? v : [v]);

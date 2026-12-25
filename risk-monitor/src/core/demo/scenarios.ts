// 데모 데이터에 심는 이상거래 목록. 생성기가 이 목록대로 넣고 _truth에 정답을 남긴다.
// when: 'recent' 최근 30일 안, 'window' 최근 90일 안, 'history' 그 전(지난 추이용)

export interface Scenario {
  id: string;
  title: string;
  /** 이야기. 생성기가 자료로 옮기고, 화면의 데모 안내에도 쓴다 */
  story: string;
  plants: { entity: string; indicator: string; count: number; when: 'recent' | 'window' | 'history'; aiOnly?: boolean; note?: string }[];
}

export const SCENARIOS: Scenario[] = [
  { id: 'S01', title: '베트남 송금 사기', story: '베트남 법인 구매팀이 이메일을 받고 부품 거래처의 계좌를 바꿨습니다. 이틀 뒤 밤 11시 41분에 바뀐 계좌로 3억 8,200만 원이 나갔습니다. 계좌 변경자와 지급 작성자가 같은 사람입니다.',
    plants: [{ entity: 'VN11', indicator: 'P2P-07', count: 1, when: 'recent', note: '변경은 5~6일 전, 지급은 그 이틀 뒤 23:41, 3억 8,200만 원. 평일 밤' }, { entity: 'VN11', indicator: 'TRY-02', count: 1, when: 'recent', note: '위 지급의 은행 거래' }] },
  { id: 'S02', title: '건설 분할 발주와 직원 계좌', story: '건설 구매팀 직원이 같은 업체에 엿새 동안 네 번, 전결 한도(5천만 원)보다 조금 작은 금액으로 수의계약 발주를 냈습니다. 그 업체의 계좌번호는 그 직원의 급여 계좌와 같습니다.',
    plants: [{ entity: 'KR30', indicator: 'P2P-03', count: 1, when: 'recent', note: '4건 각 4,700만~4,900만 원, 합계 약 1억 9천만 원' }, { entity: 'KR30', indicator: 'P2P-04', count: 3, when: 'recent' }, { entity: 'KR30', indicator: 'P2P-08', count: 1, when: 'window' }, { entity: 'KR10', indicator: 'P2P-03', count: 1, when: 'window' }, { entity: 'KR40', indicator: 'P2P-03', count: 1, when: 'window' }] },
  { id: 'S03', title: '리테일 영업팀장의 법인카드', story: '리테일 영업팀장이 휴가 기간에 법인카드를 여섯 번 썼고, 심야 유흥주점 결제와 같은 가맹점에서 몇 분 간격으로 나눈 결제가 반복됩니다.',
    plants: [{ entity: 'KR40', indicator: 'CRD-06', count: 6, when: 'recent', note: '합계 약 214만 원' }, { entity: 'KR40', indicator: 'CRD-03', count: 5, when: 'window' }, { entity: 'KR40', indicator: 'CRD-02', count: 6, when: 'window' }, { entity: 'KR40', indicator: 'CRD-04', count: 3, when: 'window' }, { entity: 'KR40', indicator: 'CRD-12', count: 1, when: 'window' }] },
  { id: 'S04', title: '미국 법인의 분기 말 밀어내기', story: '미국 판매법인이 분기 마지막 나흘 동안 한 총판에 매출을 몰아 잡았고, 다음 분기 5주 안에 18%가 반품됐습니다. 그 총판의 미수금은 여신 한도를 넘었습니다.',
    plants: [{ entity: 'US13', indicator: 'O2C-03', count: 6, when: 'window', note: '반품일이 최근 90일 안에 오게 가장 가까운 분기 말을 쓴다' }, { entity: 'US13', indicator: 'O2C-01', count: 1, when: 'recent' }] },
  { id: 'S05', title: '쑤저우 재고와 현금', story: '쑤저우 법인의 창고 담당자 한 명이 고액 재고를 폐기와 실사 차이로 줄였고, 현금 지급과 맞지 않는 내부거래 잔액이 함께 나옵니다.',
    plants: [{ entity: 'CN12', indicator: 'INV-02', count: 4, when: 'window' }, { entity: 'CN12', indicator: 'INV-01', count: 6, when: 'recent' }, { entity: 'CN12', indicator: 'SUB-01', count: 2, when: 'window', note: '상대는 KR10' }, { entity: 'CN12', indicator: 'SUB-03', count: 3, when: 'window' }, { entity: 'CN12', indicator: 'INV-03', count: 2, when: 'recent' }] },
  { id: 'S06', title: '홀딩스 마감 뒤 전표', story: '홀딩스 회계팀에서 마감이 끝난 지난달 날짜로 수기 전표를 넣었습니다. 작성자가 직접 승인했고 적요에는 "차이 조정", "추후 정리"라고만 적혀 있습니다.',
    plants: [{ entity: 'HQ01', indicator: 'R2R-02', count: 4, when: 'recent' }, { entity: 'HQ01', indicator: 'R2R-04', count: 3, when: 'recent' }, { entity: 'HQ01', indicator: 'R2R-05', count: 3, when: 'recent' }, { entity: 'HQ01', indicator: 'R2R-01', count: 2, when: 'window' }] },
  { id: 'S07', title: '제약 접대비와 상품권', story: '제약 영업부가 병원 근처 식당에서 1인당 5만 원을 넘는 접대비를 반복해서 썼고, 월말마다 상품권을 샀습니다.',
    plants: [{ entity: 'KR50', indicator: 'CRD-09', count: 7, when: 'window' }, { entity: 'KR50', indicator: 'CRD-10', count: 4, when: 'window' }] },
  { id: 'S08', title: '인도네시아 신규 거래처', story: '인도네시아 법인이 등록한 지 한 달 된 운송 업체에 발주를 몰아줬습니다. 이 업체의 송장 금액은 첫 자리 숫자가 5~8에 몰려 있습니다.',
    plants: [{ entity: 'ID61', indicator: 'P2P-09', count: 1, when: 'recent' }, { entity: 'ID61', indicator: 'AI-BEN', count: 1, when: 'window', aiOnly: true, note: '첫 자리가 5~8에 몰린 송장 80건 이상. 신규 거래처와 다른, 예전부터 거래한 업체여도 된다' }] },
  { id: 'S09', title: '퇴직자 계정의 대량 다운로드', story: '홀딩스에서 퇴사한 직원의 계정이 살아 있었고, 퇴사 나흘 뒤 새벽에 고객정보 48,210건을 내려받았습니다.',
    plants: [{ entity: 'HQ01', indicator: 'ITG-01', count: 1, when: 'recent' }, { entity: 'HQ01', indicator: 'ITG-04', count: 1, when: 'recent', note: '48,210건' }, { entity: 'KR10', indicator: 'ITG-01', count: 3, when: 'window' }, { entity: 'KR40', indicator: 'ITG-01', count: 1, when: 'window' }] },
  { id: 'S10', title: '유령 직원과 퇴직자 급여', story: '로지스에서 세 명의 급여가 한 계좌로 들어갑니다. 전자에서는 퇴사한 직원에게 두 달 더 급여가 나갔습니다.',
    plants: [{ entity: 'KR60', indicator: 'HRM-02', count: 1, when: 'window' }, { entity: 'KR10', indicator: 'HRM-01', count: 2, when: 'window' }] },
  { id: 'S11', title: '중복 지급과 번호만 바꾼 송장', story: '케미칼에서 같은 송장으로 두 번 지급했습니다. 전자에서는 송장번호의 0과 O를 바꾸거나 하이픈을 뺀 이중 청구가 들어왔습니다.',
    plants: [{ entity: 'KR20', indicator: 'P2P-01', count: 3, when: 'window' }, { entity: 'VN11', indicator: 'P2P-01', count: 1, when: 'window' }, { entity: 'KR10', indicator: 'AI-DUP', count: 4, when: 'window', aiOnly: true, note: '같은 거래처, 같은 금액, 송장번호의 한 글자나 기호만 다름. 숫자만 남겨 비교하면 같아지지 않게 만든다' }] },
  { id: 'S12', title: '휴폐업 거래처 지급', story: '폐업 신고가 된 거래처에 대금이 나갔습니다.', plants: [{ entity: 'KR40', indicator: 'P2P-10', count: 2, when: 'window' }, { entity: 'KR30', indicator: 'P2P-10', count: 1, when: 'window' }] },
  { id: 'S13', title: '단가 인상과 계약 단가 초과', story: '전자의 부품 단가가 한 번에 30% 넘게 올랐고, 케미칼은 계약 단가보다 비싸게 발주했습니다.', plants: [{ entity: 'KR10', indicator: 'P2P-11', count: 4, when: 'window' }, { entity: 'KR20', indicator: 'CTR-04', count: 3, when: 'window' }] },
  { id: 'S14', title: '3-way 불일치와 입고 전 지급', story: '받은 수량보다 많이 청구한 송장과, 물건을 받기 전에 나간 지급이 있습니다.', plants: [{ entity: 'KR10', indicator: 'P2P-05', count: 4, when: 'window' }, { entity: 'VN11', indicator: 'P2P-05', count: 3, when: 'window' }, { entity: 'KR60', indicator: 'P2P-12', count: 2, when: 'window' }, { entity: 'VN11', indicator: 'P2P-12', count: 2, when: 'window' }] },
  { id: 'S15', title: '매출 기간 귀속', story: '다음 달에 실은 물건을 이번 달 매출로 잡았습니다.', plants: [{ entity: 'KR10', indicator: 'O2C-05', count: 3, when: 'window' }, { entity: 'US13', indicator: 'O2C-05', count: 2, when: 'window' }] },
  { id: 'S16', title: '승인 없는 할인', story: '리테일 영업 담당자가 승인 없이 15% 넘게 할인했습니다.', plants: [{ entity: 'KR40', indicator: 'O2C-04', count: 5, when: 'window' }, { entity: 'US13', indicator: 'O2C-04', count: 2, when: 'window' }] },
  { id: 'S17', title: '연체와 신규 고객 외상', story: '케미칼과 로지스에 석 달 넘게 연체된 채권이 있고, 새 고객에게 큰 외상을 줬습니다.', plants: [{ entity: 'KR20', indicator: 'O2C-02', count: 4, when: 'window' }, { entity: 'KR60', indicator: 'O2C-02', count: 3, when: 'window' }, { entity: 'KR60', indicator: 'O2C-08', count: 1, when: 'recent' }] },
  { id: 'S18', title: '하도급 대금 지연', story: '건설이 하도급 업체의 대금을 60일 넘게 주지 않았습니다.', plants: [{ entity: 'KR30', indicator: 'CMP-01', count: 6, when: 'window' }, { entity: 'KR10', indicator: 'CMP-01', count: 2, when: 'window' }] },
  { id: 'S19', title: '명단에 오른 거래처', story: '유럽 법인의 거래처 한 곳이 수출통제 명단에 올라 있습니다.', plants: [{ entity: 'DE21', indicator: 'CMP-02', count: 1, when: 'window' }] },
  { id: 'S20', title: '특수관계자 수의계약', story: '전자와 홀딩스가 특수관계 회사와 경쟁 없이 계약했습니다.', plants: [{ entity: 'KR10', indicator: 'CMP-03', count: 2, when: 'window' }, { entity: 'HQ01', indicator: 'CMP-03', count: 1, when: 'window' }] },
  { id: 'S21', title: '안전사고와 미뤄진 점검', story: '케미칼 공장에서 끼임 사고로 휴업재해가 났고, 건설 현장 두 곳은 점검을 미루고 있습니다.', plants: [{ entity: 'KR20', indicator: 'EHS-01', count: 1, when: 'recent' }, { entity: 'KR30', indicator: 'EHS-01', count: 1, when: 'window' }, { entity: 'KR30', indicator: 'EHS-02', count: 3, when: 'recent' }, { entity: 'VN11', indicator: 'EHS-02', count: 1, when: 'recent' }] },
  { id: 'S22', title: '내부거래 불일치', story: '케미칼과 유럽 법인의 내부거래 잔액이 맞지 않습니다.', plants: [{ entity: 'DE21', indicator: 'SUB-01', count: 1, when: 'window', note: '상대는 KR20' }] },
  { id: 'S23', title: '이체 통제', story: '베트남에서 등록자와 승인자가 같은 이체가 있고, 로지스에서 등록되지 않은 계좌로 돈이 나갔습니다.', plants: [{ entity: 'VN11', indicator: 'TRY-03', count: 2, when: 'window' }, { entity: 'KR60', indicator: 'TRY-01', count: 1, when: 'recent' }, { entity: 'ID61', indicator: 'TRY-01', count: 1, when: 'window' }, { entity: 'DE21', indicator: 'P2P-06', count: 3, when: 'window' }, { entity: 'ID61', indicator: 'P2P-06', count: 2, when: 'window' }] },
  { id: 'S24', title: '권한과 로그인', story: '한 사람이 거래처 등록과 지급 실행 권한을 모두 갖고 있습니다. 리테일에서는 새벽에 로그인 실패가 몰렸습니다.', plants: [{ entity: 'VN11', indicator: 'ITG-02', count: 2, when: 'window' }, { entity: 'KR30', indicator: 'ITG-02', count: 1, when: 'window' }, { entity: 'ID61', indicator: 'ITG-02', count: 1, when: 'window' }, { entity: 'KR40', indicator: 'ITG-05', count: 2, when: 'recent' }] },
  { id: 'S25', title: '고정자산 저가 처분', story: '케미칼이 산 지 7개월 된 차량을 장부가액의 3분의 1에 팔았습니다.', plants: [{ entity: 'KR20', indicator: 'R2R-07', count: 2, when: 'window' }] },
  { id: 'S26', title: '카드 관리 빈틈', story: '퇴직자 카드가 계속 쓰이고, 출장 기록 없는 해외 사용과 30분 간격의 서울과 부산 결제가 있습니다.', plants: [{ entity: 'KR10', indicator: 'CRD-11', count: 3, when: 'window' }, { entity: 'KR60', indicator: 'CRD-07', count: 4, when: 'window' }, { entity: 'KR50', indicator: 'CRD-13', count: 1, when: 'window' }, { entity: 'KR10', indicator: 'CRD-05', count: 1, when: 'window' }, { entity: 'KR40', indicator: 'CRD-05', count: 1, when: 'window' }, { entity: 'KR30', indicator: 'CRD-03', count: 2, when: 'window' }, { entity: 'VN11', indicator: 'CRD-03', count: 2, when: 'window' }, { entity: 'KR20', indicator: 'CRD-04', count: 1, when: 'window' }] },
  { id: 'S27', title: '계약 관리', story: '만료된 계약으로 계속 발주하고, 계약서에 서명하기 전에 공사를 시켰습니다.', plants: [{ entity: 'KR10', indicator: 'CTR-01', count: 3, when: 'window' }, { entity: 'KR40', indicator: 'CTR-01', count: 2, when: 'window' }, { entity: 'KR30', indicator: 'CTR-02', count: 2, when: 'window' }] },
  { id: 'S28', title: '입찰과 사후 발주', story: '참여 업체가 한 곳뿐인 입찰과, 물건을 받고 나서 끊은 발주서가 있습니다.', plants: [{ entity: 'KR30', indicator: 'P2P-14', count: 3, when: 'window' }, { entity: 'KR10', indicator: 'P2P-14', count: 1, when: 'window' }, { entity: 'KR40', indicator: 'P2P-13', count: 3, when: 'window' }, { entity: 'KR50', indicator: 'P2P-13', count: 2, when: 'window' }, { entity: 'KR50', indicator: 'P2P-02', count: 4, when: 'window' }, { entity: 'KR40', indicator: 'P2P-02', count: 2, when: 'window' }] },
  { id: 'S29', title: '가지급금', story: '건설 현장소장의 가지급금이 넉 달째 정리되지 않았습니다.', plants: [{ entity: 'KR30', indicator: 'R2R-06', count: 2, when: 'window' }, { entity: 'HQ01', indicator: 'R2R-06', count: 1, when: 'window' }] },
  { id: 'S30', title: '규칙에 걸리지 않는 카드 사용', story: '전자 연구원이 최근 6주 동안 평일 점심과 퇴근 무렵에 백화점과 온라인쇼핑에서 자잘하게 결제했습니다. 금액과 시각은 규정 안입니다.',
    plants: [{ entity: 'KR10', indicator: 'AI-CRD', count: 8, when: 'recent', aiOnly: true, note: '평일 낮, 건당 7만~28만 원, 업종은 백화점, 온라인쇼핑, 마트. CRD 규칙에 하나도 걸리지 않게' }, { entity: 'VN11', indicator: 'AI-CRD', count: 4, when: 'window', aiOnly: true }] },
  { id: 'S31', title: '규칙에 걸리지 않는 지급', story: '유럽 법인에서 평소 수천만 원씩 받던 거래처에 금액은 다섯 배, 간격은 절반인 지급이 평일 낮에 나갔습니다.',
    plants: [{ entity: 'DE21', indicator: 'AI-PAY', count: 3, when: 'window', aiOnly: true, note: '평일 낮, 승인자도 정상, 발주와 입고도 있음. 평소보다 금액이 크고 간격이 짧고 평소와 다른 승인자' }, { entity: 'KR20', indicator: 'AI-PAY', count: 3, when: 'window', aiOnly: true }] },
  { id: 'S32', title: '낯선 계정 조합', story: '제약에서 판매촉진비를 현금으로 바로 처리하고, 홀딩스에서 선급비용을 가수금과 상계한 전표가 있습니다. 시각과 승인은 정상입니다.',
    plants: [{ entity: 'KR50', indicator: 'AI-JNL', count: 4, when: 'window', aiOnly: true }, { entity: 'HQ01', indicator: 'AI-JNL', count: 2, when: 'window', aiOnly: true }] },
  { id: 'S33', title: '숨은 연결', story: '케미칼의 운송, 청소, 경비 업체 세 곳이 주소와 전화번호를 함께 쓰고, 그 번호가 구매팀 차장의 것과 같습니다.',
    plants: [{ entity: 'KR20', indicator: 'AI-NET', count: 1, when: 'window', aiOnly: true }, { entity: 'KR30', indicator: 'AI-NET', count: 1, when: 'window', note: 'S02의 업체' }] },
  { id: 'S34', title: '글에 남은 단서', story: '교육훈련비로 처리한 전표에 "임원 자녀 어학캠프"라고 적혀 있고, 접대비 메모에 "원장님 개인 모임 지원"이라고 적혀 있습니다.',
    plants: [{ entity: 'KR40', indicator: 'AI-TXT', count: 2, when: 'window', aiOnly: true }, { entity: 'KR50', indicator: 'AI-TXT', count: 3, when: 'window', aiOnly: true }, { entity: 'KR30', indicator: 'AI-TXT', count: 1, when: 'window', aiOnly: true }] },
  { id: 'S35', title: '지표 흐름과 법인 비교', story: '인도네시아 법인의 판매관리비가 석 달 만에 두 배가 됐고, 베트남 법인의 접대비 비중은 다른 제조 법인의 네 배입니다.',
    plants: [{ entity: 'ID61', indicator: 'AI-TRD', count: 1, when: 'window', aiOnly: true, note: '판매관리비가 최근 2~3개월에 약 2배' }, { entity: 'KR60', indicator: 'AI-TRD', count: 1, when: 'window', aiOnly: true, note: '반품이나 매입 단가 등 다른 지표 하나의 급변' }, { entity: 'VN11', indicator: 'AI-PEER', count: 1, when: 'window', aiOnly: true, note: '매출 대비 접대비' }] },
  // 비율형 지표는 추이로 드러나게 한다. _truth에는 최근 완결된 달을 'kri' / '<지표>:<월>'로 남긴다.
  { id: 'S36', title: '비율 지표의 흐름', story: '베트남의 불량률이 두 달 새 두 배로 올랐고, 건설의 한 공사는 예정원가가 도급금액을 넘기 직전입니다.',
    plants: [
      { entity: 'VN11', indicator: 'INV-05', count: 1, when: 'recent', note: '2%대 → 5.5% 안팎' }, { entity: 'KR30', indicator: 'R2R-08', count: 1, when: 'recent', note: '가장 높은 공사 98% 안팎' }, { entity: 'KR30', indicator: 'R2R-09', count: 1, when: 'recent', note: '16% 안팎' },
      { entity: 'KR30', indicator: 'P2P-15', count: 1, when: 'recent', note: '35% 안팎' }, { entity: 'ID61', indicator: 'SUB-02', count: 1, when: 'recent', note: '14일 안팎' }, { entity: 'CN12', indicator: 'SUB-02', count: 1, when: 'recent', note: '10일 안팎' },
      { entity: 'ID61', indicator: 'TRY-04', count: 1, when: 'recent', note: '1.4개월 안팎' }, { entity: 'VN11', indicator: 'TRY-05', count: 1, when: 'recent', note: '45% 안팎' }, { entity: 'US13', indicator: 'TRY-05', count: 1, when: 'recent', note: '55% 안팎' }, { entity: 'KR30', indicator: 'TRY-06', count: 1, when: 'recent', note: '260% 안팎' },
      { entity: 'US13', indicator: 'O2C-07', count: 1, when: 'recent', note: '80일 안팎' }, { entity: 'CN12', indicator: 'INV-04', count: 1, when: 'recent', note: '105일 안팎' }, { entity: 'ID61', indicator: 'HRM-04', count: 1, when: 'recent', note: '그달 퇴사 2명 이상' }, { entity: 'KR40', indicator: 'ITG-06', count: 1, when: 'recent', note: '13% 안팎' }, { entity: 'KR60', indicator: 'O2C-06', count: 1, when: 'recent', note: '38% 안팎(그룹 물량)' },
    ] },
  { id: 'S37', title: '연장근로와 정산 지연', story: '베트남 공장과 전자 생산직의 연장근로가 월 한도를 넘었고, 영수증 없는 카드 건이 쌓여 있습니다.', plants: [{ entity: 'VN11', indicator: 'HRM-03', count: 4, when: 'window' }, { entity: 'KR10', indicator: 'HRM-03', count: 3, when: 'window' }, { entity: 'KR30', indicator: 'CRD-08', count: 4, when: 'window' }, { entity: 'KR40', indicator: 'CRD-08', count: 4, when: 'window' }] },
  { id: 'S38', title: '늘 조금씩 나오는 예외', story: '휴일 결제, 끝자리가 반듯한 수기 전표, 오래 쓰지 않은 계정처럼 어느 회사에나 조금씩 있는 건입니다.',
    plants: [{ entity: 'KR10', indicator: 'CRD-01', count: 3, when: 'window' }, { entity: 'KR30', indicator: 'CRD-01', count: 2, when: 'window' }, { entity: 'KR20', indicator: 'R2R-03', count: 2, when: 'window' }, { entity: 'KR40', indicator: 'ITG-03', count: 3, when: 'window' }, { entity: 'KR10', indicator: 'CTR-03', count: 2, when: 'recent' }, { entity: 'KR50', indicator: 'CTR-03', count: 1, when: 'recent' }, { entity: 'KR30', indicator: 'EHS-03', count: 1, when: 'recent', note: '최근 12개월 휴업재해 2건으로 연 재해율 3% 이상' }, { entity: 'US13', indicator: 'SUB-04', count: 1, when: 'recent', note: '반품과 함께 이익률이 6%p 이상 하락' }] },
];

/** '실시간 재생'에서 한 건씩 흘려보내는 새 거래. 누르면 원장에 넣고 바로 탐지한다 */
export interface LiveEvent { id: string; entity: string; indicator: string; title: string; story: string }
export const LIVE_EVENTS: LiveEvent[] = [
  { id: 'L1', entity: 'KR10', indicator: 'P2P-07', title: '계좌를 바꾼 거래처에 지급', story: '전자의 부품 거래처가 어제 계좌를 바꿨고, 방금 그 계좌로 지급이 나갔습니다.' },
  { id: 'L2', entity: 'KR40', indicator: 'CRD-03', title: '심야 유흥주점 결제', story: '리테일 직원의 법인카드가 새벽 1시에 유흥주점에서 쓰였습니다.' },
  { id: 'L3', entity: 'KR20', indicator: 'P2P-01', title: '같은 송장 두 번 지급', story: '케미칼에서 지난주에 지급한 송장이 오늘 한 번 더 지급됐습니다.' },
  { id: 'L4', entity: 'KR60', indicator: 'TRY-01', title: '등록되지 않은 계좌로 이체', story: '로지스에서 거래처나 임직원 계좌가 아닌 곳으로 이체가 나갔습니다.' },
  { id: 'L5', entity: 'KR50', indicator: 'ITG-04', title: '연구 자료 대량 다운로드', story: '제약의 퇴직 예정자가 설계도면 시스템에서 1만 2천 건을 내려받았습니다.' },
  { id: 'L6', entity: 'CN12', indicator: 'INV-02', title: '고액 재고 폐기', story: '쑤저우 창고에서 6천만 원어치 부품을 폐기로 처리했습니다.' },
];

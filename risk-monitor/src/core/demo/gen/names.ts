// 데모에 나오는 사람, 업체, 품목, 가맹점 이름. 모두 지어낸 것이다.
import type { IndustryCode } from '../../types.ts';
import type { Rng } from './rng.ts';

const w = (s: string): string[] => s.trim().split(/\s+/);
const list = (s: string): string[] => s.split(',').map((x) => x.trim());

// ───────────── 사람 ─────────────
const KO_FAMILY = w('김 이 박 최 정 강 조 윤 장 임 한 오 서 신 권 황 안 송 류 전 홍 고 문 양 손 배 백 허 남 심 노 하 곽 성 차 주 우 구 민 진 엄 채 원 천 방 공 현 함 변 염');
const KO_GIVEN = w(`가람 가온 강윤 건아 경담 규온 기람 나윤 남혁 다온 다겸 도겸 도율 동욱 라온 로운 류하 명진 문결 미소 민결 병훈 보겸 새봄 서율 석현 선우 성담 세은 소율 솔비 수겸 승연 시온 아람 애란 연서 영담 예담 예람 온유 용재 우겸 유담 윤슬 은결 은솔 이든 인서 재담 정담 주원 준겸 지담 지율 진솔 찬들 채담 태겸 태온 하람 하율 한결 해담 해솔 현담 형준 혜담 호연 효담 희람`);
const VN_FAMILY = w('Nguyễn Trần Lê Phạm Hoàng Vũ Đặng Bùi Đỗ Ngô Dương Lý');
const VN_MIDDLE = w('Thị Văn Minh Ngọc Thu Đức Hữu Thanh Quỳnh Gia');
const VN_GIVEN = w('Lan Hương Dũng Tuấn Mai Hạnh Khánh Linh Nhung Phúc Quyên Sơn Thảo Trang Tùng Vân Yến Bách Châu Diệp Giang Hiếu Kiên Loan Nga Oanh');
const CN_FAMILY = w('Wang Li Zhang Liu Chen Yang Zhao Huang Zhou Wu Xu Sun Zhu Gao Lin He Guo Ma Luo Tang');
const CN_GIVEN = w('Yaning Zihan Ruixin Haoran Jiayi Mingzhe Xinyue Bowen Shuting Kaiwen Yifei Lingxi Tianyu Qiuyan Junhao Siqi Weiran Peishan Zhenyu Anqi Chuhan Dongmei Fangyu Guoliang Hongli');
const US_FAMILY = w('Colworth Hadley Marlowe Trenton Aldridge Beckett Carver Dunmore Ellery Fairbank Garrison Holloway Kipling Lockhart Merrick Norwood Pemberton Quimby Radcliff Thornbury');
const US_GIVEN = w('Megan Tyler Rachel Austin Brooke Derek Hannah Joel Kelsey Logan Molly Nathan Paige Spencer Tara Wesley Alicia Curtis Erin Garrett');
const DE_FAMILY = w('Hartwig Brückmann Eschenbach Falkner Grothaus Heidrich Immerath Kaltenbach Lindhorst Moosbauer Niehues Oberwald Pfannkuch Rehberg Steinkamp Tiedemann');
const DE_GIVEN = w('Lena Jonas Katrin Moritz Svenja Tobias Annika Felix Greta Henrik Ines Lars Miriam Nils Paula Rainer');
const ID_FAMILY = w('Pranowo Kusnadi Hartanto Wirawan Santika Maulidin Nurcahya Permadi Rahmania Setiadi Utomo Wicaksana Yulianti Ardiansyah Basuki Cahyadi');
const ID_GIVEN = w('Ayu Budiman Citra Dian Eka Fajar Galih Hesti Indra Kartika Lukman Mega Nanda Rizal Sari Taufan Vina Wulan Yoga Zahra');

export function personName(country: string, rng: Rng): string {
  switch (country) {
    case 'VN': return `${rng.pick(VN_FAMILY)} ${rng.pick(VN_MIDDLE)} ${rng.pick(VN_GIVEN)}`;
    case 'CN': return `${rng.pick(CN_FAMILY)} ${rng.pick(CN_GIVEN)}`;
    case 'US': return `${rng.pick(US_GIVEN)} ${rng.pick(US_FAMILY)}`;
    case 'DE': return `${rng.pick(DE_GIVEN)} ${rng.pick(DE_FAMILY)}`;
    case 'ID': return `${rng.pick(ID_GIVEN)} ${rng.pick(ID_FAMILY)}`;
    default: return rng.pick(KO_FAMILY) + rng.pick(KO_GIVEN);
  }
}

// ───────────── 업체 ─────────────
export type VendorCategory = '원자재' | '부품' | '설비' | '용역' | '물류' | '공사' | 'MRO' | '광고' | 'IT';
const KO_BRAND = w(`가온누리 갈마루 겨레솔 고운빛 그루터 나래온 너울가지 누온 다솜들 달구름 도담솔 두레온 든해 마루한 먼동 모꼬지 무지개솔 물오름 미리내온 바다솔 바른결 별하랑 보늬 봄내음 빛가람솔 산들마루 새녘 새론솔 샛별온 소담뜰 솔빛터 시나래 아라솔 아침놀 여울목 예그리나 온새 우리솔길 윤슬터 은가비 이루온 자드락 중마루 차오름 큰솔밭 타래온 파란들 푸르미르 한마루온 해든솔 해맑들녘 혜윰터 희나리 흰여울`);
const KO_KIND: Record<VendorCategory, string[]> = {
  원자재: w('소재 화학 금속 머티리얼'), 부품: w('정밀 테크 전자부품 커넥트 몰드'), 설비: w('기계 엔지니어링 시스템즈'), 용역: w('서비스 파트너스 컨설팅 시설관리'),
  물류: w('운수 물류 로직스'), 공사: w('건설 이엔씨 토건 전기공사 설비공사'), MRO: w('상사 산업용품 종합상사'), 광고: w('애드 커뮤니케이션 기획'), IT: w('소프트 데이터 정보기술'),
};
const FOREIGN: Record<string, { brand: string[]; make: (b: string, kind: string) => string; kind: Record<VendorCategory, string> }> = {
  VN: { brand: list('Minh Phát Long, An Khang Việt, Đại Thành Phú, Hưng Thịnh An, Tân Bình Minh, Phú Gia Hòa, Thiên Lộc Phát, Việt Hải Sơn, Hoàng Mai Phú, Lộc An Thịnh, Trường Giang Bắc, Nam Hà Phát, Kim Ngân Việt, Đông Á Phong, Quang Vinh Đạt, Bảo Tín Long, Song Hồng Phát, Yên Phong Đạt, Gia Bình Phú, Sao Mai Xanh, Thuận Thành An, Hải Đăng Việt, Tiến Đạt Phong, Phương Nam Lộc, Từ Sơn Phát, Ánh Dương Bắc, Vạn Xuân Phú, Hòa Bình Xanh, Long Biên Tín, Cát Tường An, Đức Phú Hưng, Xuân Mai Phát'),
    make: (b, k) => `Công ty TNHH ${k} ${b}`, kind: { 원자재: 'Vật liệu', 부품: 'Linh kiện', 설비: 'Cơ khí', 용역: 'Dịch vụ', 물류: 'Vận tải', 공사: 'Xây dựng', MRO: 'Thương mại', 광고: 'Truyền thông', IT: 'Phần mềm' } },
  CN: { brand: list('Qichen, Hengyuan, Ruifeng, Jinyao, Haosheng, Yulong, Tianrui, Dingxin, Fuhai, Guangli, Mingda, Xinhe, Zhongrui, Lianyi, Baicheng, Shunda, Yongtai, Kaiyue, Wanfeng, Jiarun, Huayue, Senlan, Dongze, Aoxin, Puyuan, Linghang, Chengyi, Tongsheng'),
    make: (b, k) => `Suzhou ${b} ${k} Co., Ltd.`, kind: { 원자재: 'Materials', 부품: 'Precision', 설비: 'Machinery', 용역: 'Services', 물류: 'Logistics', 공사: 'Engineering', MRO: 'Trading', 광고: 'Media', IT: 'Software' } },
  US: { brand: list('Canyon Ridge, Blue Harbor, Silver Mesa, Oak Hollow, Redwood Gate, Pacific Crestline, Stonebrook, Golden Poppy, Juniper Point, Sierra Vale, Westlake Bay, Coral Dune, Maple Junction, Northwind Valley, Cedar Bluff, Amber Trail, Summit Lane, Harbor Mist, Prairie Star, Willow Fork, Iron Creek, Copper Basin'),
    make: (b, k) => `${b} ${k} Inc.`, kind: { 원자재: 'Materials', 부품: 'Components', 설비: 'Equipment', 용역: 'Services', 물류: 'Freight', 공사: 'Contractors', MRO: 'Supply', 광고: 'Marketing', IT: 'Systems' } },
  DE: { brand: list('Rheintal, Mosella, Eifelwerk, Nordhang, Lahnbogen, Saaleland, Harzquell, Weserpark, Neckarfels, Tannengrund, Isarwinkel, Elbmark, Ruhrwiese, Spreehof, Donaublick, Allgrund, Ostseeufer, Bergstern, Taunusblick, Kieselbach'),
    make: (b, k) => `${b} ${k} GmbH`, kind: { 원자재: 'Chemiehandel', 부품: 'Technik', 설비: 'Anlagenbau', 용역: 'Dienstleistungen', 물류: 'Spedition', 공사: 'Bau', MRO: 'Industriebedarf', 광고: 'Werbung', IT: 'Informatik' } },
  ID: { brand: list('Samudra Jaya Abadi, Bintang Timur Raya, Cakra Buana, Nusa Lestari, Mitra Sejati Utama, Surya Kencana Baru, Karya Mandala, Rimba Perdana, Sinar Pelita, Delta Khatulistiwa, Anugrah Makmur Sentosa, Tirta Wijaya, Lintas Merapi, Graha Pertiwi, Bumi Selaras, Mega Arung, Citra Laut Biru, Prima Lintang, Duta Rejeki, Selaras Angkasa'),
    make: (b, k) => `PT ${b} ${k}`, kind: { 원자재: 'Material', 부품: 'Teknik', 설비: 'Mesin', 용역: 'Jasa', 물류: 'Trans', 공사: 'Konstruksi', MRO: 'Niaga', 광고: 'Media', IT: 'Digital' } },
};

/** 한 법인 안에서 겹치지 않는 업체 이름을 차례로 내준다 */
export function companyNamer(country: string, rng: Rng): (category: VendorCategory) => string {
  const f = FOREIGN[country];
  const brands = rng.shuffle(f ? f.brand : KO_BRAND);
  let i = 0;
  return (category) => {
    const b = brands[i % brands.length];
    const again = Math.floor(i / brands.length);
    i += 1;
    if (f) return f.make(again ? `${b} ${again + 1}` : b, f.kind[category]);
    const name = `${b}${again ? `${again + 1}` : ''}${rng.pick(KO_KIND[category])}`;
    return rng.chance(0.5) ? `(주)${name}` : rng.chance(0.3) ? `주식회사 ${name}` : name;
  };
}

const CUSTOMER_KIND: Record<string, string[]> = {
  MFG: w('전자 모빌리티 가전 디스플레이 오토시스템'), CHEM: w('도료 플라스틱 섬유 페인트 필름'), CONST: w('개발 산업단지 자산신탁 도시재생'), RETAIL: w('마트 유통 할인점 스토어 슈퍼'), PHARMA: w('약품 메디칼 헬스케어 의약품'), LOGIS: w('식품 패션 가구 리빙 무역'), HOLD: w('브랜드샵 리빙 에너지 라이프'),
};
export function customerNamer(country: string, industry: IndustryCode, rng: Rng): () => string {
  const f = FOREIGN[country];
  const brands = rng.shuffle(f ? f.brand : KO_BRAND);
  let i = 0;
  const word: Record<string, string> = { VN: 'Phân phối', CN: 'Electronics', US: 'Distribution', DE: 'Vertrieb', ID: 'Distribusi' };
  return () => {
    const b = brands[i % brands.length];
    i += 1;
    return f ? f.make(b, word[country]) : `${b}${rng.pick(CUSTOMER_KIND[industry] ?? CUSTOMER_KIND.HOLD)}`;
  };
}

// ───────────── 장소 ─────────────
export interface Place { city: string; address: string[]; areas: string[]; phone: string; banks: string[]; sites: string[] }
const KR_BANKS = w('가온샘은행 별하은행 달무리은행 솔향은행 여울은행');
export const PLACE: Record<string, Place> = {
  HQ01: { city: '서울', address: list('서울 중구 가람로, 서울 종로구 솔내길, 서울 영등포구 물빛로'), areas: list('서울 마포구, 서울 성북구, 경기 고양시, 경기 과천시'), phone: '02', banks: KR_BANKS, sites: ['본사 사옥'] },
  KR10: { city: '화성', address: list('경기 화성시 동산단로, 경기 평택시 새들로, 경기 오산시 솔숲길, 경기 용인시 한빛로'), areas: list('경기 화성시, 경기 수원시, 경기 오산시, 경기 용인시'), phone: '031', banks: KR_BANKS, sites: ['화성 1공장', '화성 2공장'] },
  KR20: { city: '울산', address: list('울산 남구 바닷들로, 울산 울주군 온들길, 부산 사하구 파도로, 경남 양산시 새터로'), areas: list('울산 남구, 울산 북구, 울산 울주군, 부산 기장군'), phone: '052', banks: KR_BANKS, sites: ['울산 합성공장', '울산 저장소'] },
  KR30: { city: '서울', address: list('서울 강서구 나루터길, 경기 부천시 큰들로, 인천 서구 갯벌로, 경기 김포시 하늘로'), areas: list('서울 강서구, 서울 양천구, 경기 부천시, 인천 계양구'), phone: '02', banks: KR_BANKS, sites: ['새별 물류센터 현장', '한들 주상복합 현장', '누리 하수처리장 현장'] },
  KR40: { city: '서울', address: list('서울 송파구 샛길로, 경기 하남시 고운로, 서울 광진구 물안개길, 경기 구리시 새봄로'), areas: list('서울 송파구, 서울 강동구, 경기 하남시, 경기 성남시'), phone: '02', banks: KR_BANKS, sites: ['하남 물류센터', '송파 본점'] },
  KR50: { city: '청주', address: list('충북 청주시 새빛로, 충북 진천군 푸른로, 대전 유성구 샘내로, 세종 한누리길'), areas: list('충북 청주시, 충북 진천군, 세종시, 대전 유성구'), phone: '043', banks: KR_BANKS, sites: ['오송 제제공장', '오송 연구소'] },
  KR60: { city: '인천', address: list('인천 중구 부두안길, 인천 연수구 바람로, 경기 시흥시 갯길, 경기 안산시 너른로'), areas: list('인천 연수구, 인천 남동구, 경기 시흥시, 경기 안산시'), phone: '032', banks: KR_BANKS, sites: ['인천 터미널', '시흥 물류센터'] },
  VN11: { city: '박닌', address: list('KCN Yên Phong Lô, KCN Quế Võ Lô, Đường Lý Thái Bắc Ninh số, KCN Tiên Sơn Lô'), areas: list('Bắc Ninh, Từ Sơn, Hà Nội, Bắc Giang'), phone: '+84-222', banks: list('Ngân hàng Sông Cầu, Ngân hàng Hoa Sen, Ngân hàng Bắc Đô'), sites: ['박닌 1공장', '박닌 2공장'] },
  CN12: { city: '쑤저우', address: list('Suzhou SIP Xinghai Lu, Suzhou SND Changjiang Lu, Kunshan Qianjin Lu, Wujiang Yundong Lu'), areas: list('Suzhou, Kunshan, Wujiang, Wuxi'), phone: '+86-512', banks: list('Lanhu Bank, Jiangnan River Bank, Dongwu Harbor Bank'), sites: ['쑤저우 공장'] },
  US13: { city: 'Irvine', address: list('Alder Creek Dr Irvine CA, Mission Ridge Rd Tustin CA, Sandpiper Way Anaheim CA, Orchard Bend Ave Ontario CA'), areas: list('Irvine, Tustin, Anaheim, Long Beach'), phone: '+1-949-555', banks: list('Amber Cove Bank, Juniper Hollow Bank, Quail Canyon Bank'), sites: ['Irvine Warehouse'] },
  DE21: { city: 'Essen', address: list('Lindenhofweg Essen, Kohlenpfad Bochum, Hafenring Duisburg, Mühlengasse Krefeld'), areas: list('Essen, Bochum, Duisburg, Mülheim'), phone: '+49-201', banks: list('Ruhrland Bank, Rheinufer Sparbank, Handelsbank Westfeld'), sites: ['Essen Lager'] },
  ID61: { city: '자카르타', address: list('Jl. Melati Raya Bekasi No., Jl. Kenanga Cikarang No., Jl. Pelabuhan Baru Jakarta No., Jl. Cempaka Tangerang No.'), areas: list('Bekasi, Cikarang, Jakarta Utara, Tangerang'), phone: '+62-21', banks: list('Bank Khatulistiwa Raya, Bank Nusa Bahari, Bank Lintas Pulau'), sites: ['Cikarang 창고', 'Tanjung 터미널'] },
};
export const TRIP_CITIES: Record<string, string[]> = { KR: w('서울 부산 대전 광주 대구 울산 청주 창원'), VN: w('하노이 호찌민 다낭 하이퐁'), CN: w('상하이 선전 톈진 청두'), US: ['Dallas', 'Chicago', 'Seattle', 'Phoenix'], DE: w('Hamburg München Köln Leipzig'), ID: w('수라바야 반둥 스마랑 메단'), JP: w('도쿄 오사카') };

// ───────────── 품목 ─────────────
export type ItemGroup = '원자재' | '부품' | '반제품' | '제품' | '상품' | '소모품' | '용역';
export interface ItemSpec { name: string; group: ItemGroup; unit: string; cost: number; category?: VendorCategory }
const item = (group: ItemGroup, category: VendorCategory | undefined, unit: string, ...xs: [string, number][]): ItemSpec[] => xs.map(([name, cost]) => ({ name, group, unit, cost, category }));
const COMMON_ITEMS = [
  ...item('용역', '용역', '시간', ['시설 관리 용역', 32_000], ['회계와 법률 자문', 180_000]),
  ...item('용역', 'IT', '시간', ['전산 유지보수', 74_000]),
  ...item('용역', '광고', '건', ['광고 제작', 5_400_000]),
  ...item('소모품', 'MRO', '세트', ['안전용품 세트', 36_000], ['사무용품 묶음', 24_000]),
];
export const ITEMS: Record<string, ItemSpec[]> = {
  MFG: [
    ...item('부품', '부품', '개', ['적층 콘덴서 모듈', 1_850], ['신호 커넥터 24핀', 2_400], ['제어용 반도체 칩', 13_800], ['방열판 조립품', 6_200], ['소형 모터', 9_700], ['전원 케이블', 3_100], ['터치 센서', 11_500], ['외장 케이스', 7_400]),
    ...item('원자재', '원자재', 'kg', ['구리 박판', 13_200], ['난연 수지', 4_300], ['알루미늄 코일', 5_100], ['솔더 페이스트', 58_000]),
    ...item('반제품', undefined, '개', ['회로기판 반제품', 24_500], ['구동부 반제품', 31_000]),
    ...item('제품', undefined, '대', ['차량용 제어기', 164_000], ['산업용 전원장치', 238_000], ['무선 통신 모듈', 47_000], ['스마트 센서 허브', 92_000]),
    ...item('용역', '물류', '회', ['완제품 운송', 420_000]), ...item('용역', '설비', '식', ['설비 정비', 6_800_000]), ...COMMON_ITEMS,
  ],
  CHEM: [
    ...item('원자재', '원자재', 'kg', ['아크릴 단량체', 2_150], ['에폭시 원료', 3_900], ['이산화티타늄', 4_700], ['용제 혼합액', 1_680], ['경화 촉매', 27_500], ['안정제', 8_800]),
    ...item('부품', '부품', '개', ['드럼 용기', 21_000], ['필터 카트리지', 64_000]),
    ...item('반제품', undefined, 'kg', ['중간 수지', 5_600]),
    ...item('제품', undefined, 'kg', ['산업용 접착제', 9_800], ['바닥 코팅제', 12_400], ['전자용 봉지재', 38_000], ['수처리제', 3_600]),
    ...item('용역', '물류', '회', ['탱크로리 운송', 780_000]), ...item('용역', '설비', '식', ['반응기 정비', 9_400_000]), ...COMMON_ITEMS,
  ],
  CONST: [
    ...item('원자재', '원자재', '톤', ['철근 13mm', 865_000], ['H형강', 1_120_000], ['시멘트', 98_000]),
    ...item('부품', '부품', '개', ['방화문', 540_000], ['조명 기구', 47_000]),
    ...item('용역', '공사', '㎡', ['골조 공사', 164_000], ['방수 공사', 42_000], ['전기 공사', 71_000], ['미장 공사', 28_000], ['조경 공사', 35_000]),
    ...item('용역', '설비', '일', ['타워크레인 임대', 1_350_000]), ...item('용역', '물류', '회', ['자재 운반', 310_000]), ...COMMON_ITEMS,
  ],
  RETAIL: [
    ...item('상품', '원자재', '상자', ['즉석밥 묶음', 11_200], ['생수 묶음', 4_900], ['과일 상자', 19_500], ['세탁세제 묶음', 14_300], ['화장지 묶음', 9_600], ['냉동 간편식', 16_800], ['커피 원두', 28_500], ['견과 세트', 21_400]),
    ...item('부품', '부품', '개', ['진열대 부속', 33_000]),
    ...item('용역', '물류', '회', ['점포 배송', 185_000]), ...item('용역', '설비', '식', ['냉장 설비 정비', 3_900_000]), ...item('용역', '공사', '㎡', ['매장 인테리어', 390_000]), ...COMMON_ITEMS,
  ],
  PHARMA: [
    ...item('원자재', '원자재', 'kg', ['해열 원료의약품', 186_000], ['항생 원료의약품', 412_000], ['부형제', 9_300], ['캡슐 기제', 26_000]),
    ...item('부품', '부품', '개', ['유리 바이알', 310], ['포장 상자', 240]),
    ...item('반제품', undefined, 'kg', ['과립 반제품', 98_000]),
    ...item('제품', undefined, '갑', ['해열제 정제', 4_800], ['위장약 캡슐', 7_900], ['항생제 주사', 23_500], ['비타민 정제', 6_100]),
    ...item('용역', '용역', '건', ['임상 시험 대행', 14_500_000]), ...item('용역', '물류', '회', ['저온 운송', 540_000]), ...item('용역', '설비', '식', ['무균실 정비', 7_200_000]), ...COMMON_ITEMS,
  ],
  LOGIS: [
    ...item('용역', '물류', '회', ['간선 운송 위탁', 460_000], ['지역 배송 위탁', 138_000], ['해상 운송', 2_850_000], ['통관 대행', 95_000]),
    ...item('원자재', '원자재', 'L', ['경유', 1_520]), ...item('부품', '부품', '개', ['화물차 타이어', 385_000]), ...item('소모품', 'MRO', '개', ['팔레트', 18_500], ['포장 필름', 7_200]),
    ...item('용역', '설비', '대', ['차량 정비', 740_000], ['지게차 임대', 1_080_000]), ...COMMON_ITEMS,
  ],
  HOLD: [...item('용역', '용역', '건', ['경영 진단 용역', 16_000_000], ['교육 운영 대행', 3_400_000]), ...item('용역', '공사', '㎡', ['사옥 보수', 210_000]), ...item('부품', '부품', '대', ['사무용 컴퓨터', 1_490_000]), ...COMMON_ITEMS],
};
/** 매출에 쓰는 용역. 재고가 없는 업종은 이 이름으로 판다 */
export const SERVICE_SALES: Record<string, ItemSpec[]> = {
  CONST: item('용역', undefined, '식', ['공사 기성 청구', 280_000_000], ['설계 용역', 46_000_000]),
  LOGIS: item('용역', undefined, '건', ['운송 서비스', 880_000], ['창고 보관 서비스', 1_450_000]),
  HOLD: item('용역', undefined, '건', ['브랜드 사용권', 68_000_000], ['사옥 임대', 24_000_000]),
};
export const PROJECTS = ['새별 물류센터 신축', '한들 주상복합 신축', '누리 하수처리장 증설', '가람 연구단지 조성', '물빛 도서관 신축', '솔내 산업단지 기반시설', '해밀 아파트 재건축', '온들 교량 보강'];

// ───────────── 가맹점 ─────────────
export type MerchantCategory = '일반음식점' | '카페' | '유흥주점' | '노래연습장' | '골프장' | '숙박' | '항공' | '택시와 대중교통' | '주유' | '마트' | '편의점' | '백화점' | '상품권' | '온라인쇼핑' | '사무용품' | '주차' | '통신' | '소프트웨어' | '택배와 물류';
type Pool = Partial<Record<MerchantCategory, string[]>>;
const MERCHANTS: Record<string, Pool> = {
  KR: {
    일반음식점: list('들녘밥상, 솔잎한정식, 큰가마국밥, 달빛초밥, 노을횟집, 참나무숯불, 마당깊은집, 산너머칼국수, 별미중화요리, 옹기종기쌈밥, 바다향해물탕, 오솔길파스타, 새벽시장식당, 은행나무갈비'), 카페: list('구름정원커피, 나무그늘커피, 하루끝다방, 볕드는카페, 작은숲로스터리'),
    유흥주점: list('블루문라운지, 샹들리에클럽, 밤그늘바'), 노래연습장: list('메아리노래연습장, 별밤노래연습장'), 골프장: list('솔바람컨트리클럽, 은빛언덕골프클럽'), 숙박: list('머무름비즈니스호텔, 푸른창호텔, 강변스테이호텔'), 항공: list('하늘결항공, 새길항공'),
    '택시와 대중교통': list('한빛콜택시, 시민교통카드, 고속열차 승차권'), 주유: list('너른들주유소, 새길주유소, 다온셀프주유소'), 마트: list('싱싱한마트, 이웃마트, 큰장터할인점'), 편의점: list('24시반짝편의점, 골목편의점'), 백화점: list('가온백화점, 별빛백화점'), 상품권: list('한마음상품권샵, 나눔상품권'),
    온라인쇼핑: list('클릭장터, 바로담아몰, 구름창고몰'), 사무용품: list('문구나라, 책상위사무용품'), 주차: list('도심공영주차장, 한터주차장'), 통신: list('이음텔레콤, 나래통신'), 소프트웨어: list('클라우드온 구독, 문서협업툴 구독'), '택배와 물류': list('빠른손택배, 온길퀵서비스'),
  },
  VN: {
    일반음식점: list('Nhà hàng Hoa Ban, Quán Phở Làng Xưa, Nhà hàng Sen Hồng, Bếp Việt Xanh, Quán Cơm Bà Sáu, Nhà hàng Hải Vị, Nhà hàng Hàn Bắc Ninh, Lẩu Nấm Rừng'), 카페: list('Cà phê Góc Phố, Trà Sen Xanh, Cà phê Mây'), 유흥주점: list('Bar Đêm Xanh, Lounge Sao Khuya'), 노래연습장: list('Karaoke Ngàn Sao'), 골프장: list('Sân golf Đồi Thông'), 숙박: list('Khách sạn Ánh Trăng, Khách sạn Sông Cầu'), 항공: list('Hàng không Cánh Én'),
    '택시와 대중교통': list('Taxi Hoa Mai, Xe Công Nghệ Nhanh'), 주유: list('Cửa hàng xăng dầu số 7, Trạm xăng Quế Võ'), 마트: list('Siêu thị Gia Đình, Siêu thị Bắc Hà'), 편의점: list('Tạp hóa 24h'), 백화점: list('TTTM Ngôi Sao Bắc'), 상품권: list('Phiếu Quà Tặng Sen'), 온라인쇼핑: list('Chợ Online Nhanh, Mua Dễ'), 사무용품: list('Văn phòng phẩm Bút Xanh'), 주차: list('Bãi xe Trung Tâm'), 통신: list('Viễn thông Sóng Xanh'), 소프트웨어: list('Phần mềm Mây Văn Phòng'), '택배와 물류': list('Giao Hàng Tia Chớp'),
  },
  CN: {
    일반음식점: list('Jiangnan Xiaochu, Lianhua Restaurant, Taihu Xianyu, Laojie Noodle House, Hanguo Kaorou Suzhou, Pingjiang Kitchen, Yunding Hotpot'), 카페: list('Qingchen Coffee, Moli Tea House'), 유흥주점: list('Yese Lounge'), 노래연습장: list('Xingguang KTV'), 골프장: list('Jinji Green Golf'), 숙박: list('Hupan Business Hotel, Yuehe Inn'), 항공: list('Yunyan Airlines'),
    '택시와 대중교통': list('Suzhou Taxi, Metro Card Service'), 주유: list('Xinghu Gas Station'), 마트: list('Jiajia Supermarket, Lvye Market'), 편의점: list('Haolin 24H'), 백화점: list('Jinyu Department Store'), 상품권: list('Lipin Card Center'), 온라인쇼핑: list('Kuaimai Online, Xiaodian Mall'), 사무용품: list('Wenxin Stationery'), 주차: list('Xinghai Parking'), 통신: list('Tonglian Telecom'), 소프트웨어: list('Yunban Cloud Office'), '택배와 물류': list('Feiyan Express'),
  },
  US: {
    일반음식점: list("Harvest Table Grill, Poppy Diner, Seaside Taqueria, Hanok Kitchen Irvine, Copper Pot Bistro, Orange Grove Cafe & Grill, Mesa Barbecue"), 카페: list('Morning Tide Coffee, Paper Lantern Tea'), 유흥주점: list('Velvet Hour Lounge'), 노래연습장: list('Starlite Karaoke'), 골프장: list('Canyon Fairways'), 숙박: list('Lantern Suites, Bayline Hotel'), 항공: list('Skylark Air'),
    '택시와 대중교통': list('RideNow Car, Airport Shuttle Co'), 주유: list('Sunny Mile Gas, Route Nine Fuel'), 마트: list('Greenleaf Grocers'), 편의점: list('Corner Stop'), 백화점: list('Marigold Department Store'), 상품권: list('GiftNest Cards'), 온라인쇼핑: list('CartBreeze, QuickCrate'), 사무용품: list('Desk & Pen Supply'), 주차: list('Civic Center Parking'), 통신: list('ClearWave Mobile'), 소프트웨어: list('Cloudnote Subscription'), '택배와 물류': list('Pronto Courier'),
  },
  DE: {
    일반음식점: list('Gasthaus Zur Linde, Ristorante Bellaluna, Brauhaus Kupferkessel, Seoul Garten Essen, Bistro am Kanal'), 카페: list('Café Morgenrot, Teestube Nord'), 유흥주점: list('Nachtfalter Bar'), 노래연습장: list('Karaoke Keller'), 골프장: list('Golfpark Grünau'), 숙박: list('Hotel Ruhrblick, Pension Waldrand'), 항공: list('Nordwind Air'),
    '택시와 대중교통': list('Taxi Zentrale West, Regionalbahn Ticket'), 주유: list('Tankstelle Am Ring'), 마트: list('Frischmarkt Krone'), 편의점: list('Kiosk 24'), 백화점: list('Kaufhaus Lindner'), 상품권: list('Gutschein Welt'), 온라인쇼핑: list('Paketladen Online'), 사무용품: list('Papier & Stift'), 주차: list('Parkhaus Mitte'), 통신: list('Funknetz Plus'), 소프트웨어: list('Wolkenbüro Abo'), '택배와 물류': list('Eilbote Kurier'),
  },
  ID: {
    일반음식점: list('Rumah Makan Sari Laut, Warung Ibu Tini, Restoran Taman Bambu, Dapur Nusantara, Saung Pinus'), 카페: list('Kopi Senja, Kedai Teh Pagi'), 유흥주점: list('Malam Biru Lounge'), 노래연습장: list('Karaoke Bintang'), 골프장: list('Golf Bukit Hijau'), 숙박: list('Hotel Matahari Timur, Hotel Pelangi'), 항공: list('Garis Biru Air'),
    '택시와 대중교통': list('Taksi Elang, Ojek Cepat'), 주유: list('SPBU Cikarang 12'), 마트: list('Pasar Segar Mart'), 편의점: list('Toko 24 Jam'), 백화점: list('Plaza Cempaka'), 상품권: list('Kartu Hadiah Ceria'), 온라인쇼핑: list('Belanja Kilat'), 사무용품: list('Toko Alat Tulis Pena'), 주차: list('Parkir Pusat'), 통신: list('Selular Nusa'), 소프트웨어: list('Awan Kantor Langganan'), '택배와 물류': list('Kurir Angin'),
  },
};
/** 해외 출장지 가맹점. 나라 목록에 없는 곳은 여기 이름을 쓴다 */
const JAPAN: Pool = { 일반음식점: list('Komorebi Shokudo, Hanabi Izakaya, Sakuragi Soba'), 숙박: list('Hotel Minato Terrace'), '택시와 대중교통': list('Asahi Taxi'), 카페: list('Kissa Tsukimi') };
export const merchantsOf = (country: string, category: MerchantCategory): string[] => (country === 'JP' ? JAPAN : MERCHANTS[country])?.[category] ?? [];
export const HOSPITAL_RESTAURANTS = ['새봄병원앞 한우마을', '메디타운 일식당', '중앙의료원앞 참치집'];

// ───────────── 적요 ─────────────
/** 용도로 고르는 메모 */
export const CARD_MEMO: Record<string, string[]> = {
  복리후생비: list('팀 간식, 탕비실 간식, 회의 간식'),
  여비교통비: list('거래처 방문 이동, 출장 이동, 현장 점검 이동'), 소모품비: list('사무용품 구매, 회의실 비품, 시험용 소모품'), 통신비: list('업무용 회선 요금'), 차량유지비: list('업무 차량 운행'), 교육훈련비: list('직무 교육 교재'),
};
/** 식당에서 쓴 건의 메모. 낮, 저녁, 밤, 출장지에서 쓰는 말이 다르다 */
export const MEAL_MEMO: Record<'낮' | '저녁' | '밤' | '출장', Record<string, string[]>> = {
  낮: { 접대비: list('납품 일정 협의 식사, 신규 거래처 상담 식사, 분기 실적 공유 오찬, 품질 회의 뒤 식사'), 회의비: list('주간 회의 점심, 프로젝트 회의 식사, 부서 업무 회의 식사, 교육 준비 회의 식사'), 복리후생비: list('부서 점심, 신입 직원 환영 식사') },
  저녁: { 접대비: list('거래처 실무 협의 저녁, 납품 일정 협의 식사, 신규 거래처 상담 식사, 품질 회의 뒤 식사'), 회의비: list('회의 뒤 저녁 식사, 프로젝트 회의 식사, 부서 업무 회의 식사'), 복리후생비: list('부서 저녁, 신입 직원 환영 식사, 야간 작업 식사') },
  밤: { 복리후생비: list('야간 근무 식사, 야간 작업 식사') },
  출장: { 회의비: list('출장지 회의 식사, 출장지 업무 협의 식사'), 복리후생비: list('출장 중 식사') },
};
/** 업종만 봐도 쓴 까닭이 뻔한 건의 메모 */
export const PLACE_MEMO: Partial<Record<MerchantCategory, string[]>> = {
  숙박: ['출장 숙박'], 항공: ['출장 항공권'], 주유: ['업무 차량 주유'], 주차: list('업무 차량 주차, 거래처 방문 주차'), '택배와 물류': list('문서 발송, 견본 발송'), 소프트웨어: list('업무용 프로그램 구독, 서버 이용료'), 카페: list('회의 다과, 거래처 방문 다과, 팀 간식'),
};

// 상황판 첫 줄. 지금 가장 먼저 확인할 알림 하나를 골라 지표 이름이 아니라 발견한 사실로 적는다.
import type { AppContext } from '../context.ts';
import type { AlertItem, Headline } from '../api/contract.ts';
import type { Evidence, Fact } from '../types.ts';
import { TABLE } from '../dict/tables.ts';
import { DETECTORS, INDICATORS } from '../detect/catalog.ts';
import { isState } from '../detect/refs.ts';
import { dateKo, dateTimeKo, int, josa, show, won } from '../format.ts';
import { alertItems } from './alert-items.ts';

/** 앞, 동그라미 칠 부분, 뒤. 이어 붙이면 한 문장이 된다 */
type Parts = [before: string, mark: string, after: string];

const MISSING = Symbol('값 없음');
/** 문장 틀이 쓰는 값. 없는 값을 찾으면 MISSING을 던져 제목으로 만든 문장으로 떨어진다 */
class Found {
  readonly a: AlertItem;
  private facts: Fact[];
  constructor(a: AlertItem, facts: Fact[]) { this.a = a; this.facts = facts; }
  /** 기준값이 이름에 섞인 항목(예: '지난 6개월 평균 단가')도 있어 똑같은 이름이 없으면 앞부분으로 찾는다 */
  private fact(label: string): Fact | undefined { return this.facts.find((f) => f.label === label) ?? this.facts.find((f) => f.label.startsWith(label)); }
  has(label: string): boolean { const v = this.fact(label)?.value; return v != null && v !== '' && v !== '-'; }
  text(label: string): string {
    const f = this.fact(label);
    if (!f || !this.has(label)) throw MISSING;
    return show(f.value, f.format);
  }
  name(label: string): string { const f = this.fact(label); if (!f) throw MISSING; return f.label; }
  num(label: string): number {
    const v = Number(this.fact(label)?.value ?? NaN);
    if (!Number.isFinite(v)) throw MISSING;
    return v;
  }
  /** 알림에 적힌 관련 금액. 0원이면 문장이 어색해 없는 것으로 본다 */
  get money(): string { if (!this.a.amount_krw) throw MISSING; return won(Math.abs(this.a.amount_krw)); }
  get e(): string { return this.a.short_name; }
  /** 비율형 지표가 잰 달 */
  get month(): string { return `${+this.a.event_date.slice(5, 7)}월`; }
}

const spent = (before: (f: Found) => string, after = '이 쓰였습니다.') => (f: Found): Parts => [before(f), f.money, after];
const pay = (how: string, after = '이 나갔습니다.') => (f: Found): Parts => [`${f.e}에서 ${how} `, f.money, after];

const SENTENCE: Record<string, (f: Found) => Parts> = {
  // 구매와 지급
  'P2P-01': pay('이미 지급한 송장으로', '이 한 번 더 나갔습니다.'),
  'P2P-02': (f) => [`${f.e}에 발주번호가 없는 송장 `, f.money, '이 들어왔습니다.'],
  'P2P-03': (f) => [`${f.e}에서 전결 한도를 넘는 `, f.money, `을 ${f.text('발주 건수')}번에 나눠 발주했습니다.`],
  'P2P-04': pay('전결 한도에 조금 못 미치는', '을 발주했습니다.'),
  'P2P-05': (f) => [`${f.e}에 발주나 입고 기록과 맞지 않는 송장 `, f.money, '이 들어왔습니다.'],
  'P2P-06': pay('한 사람이 작성하고 승인한 지급으로'),
  'P2P-07': pay('바뀐 계좌로'),
  'P2P-08': (f) => (f.a.amount_krw ? pay('임직원 급여 계좌와 같은 거래처 계좌로')(f) : [`${f.e}에 등록된 거래처의 계좌가 `, '임직원 급여 계좌', '와 같습니다.']),
  'P2P-09': pay('새로 등록한 거래처에', '을 발주했습니다.'),
  'P2P-10': (f) => pay(`지금 ${f.text('지금 거래 상태')} 상태인 거래처에`)(f),
  'P2P-11': (f) => [`${f.e}에서 ${josa(f.text('품목'), '을', '를')} 지난 평균보다 `, f.text('상승률'), ' 비싸게 발주했습니다.'],
  'P2P-12': pay('물건을 받기 전에', '을 먼저 지급했습니다.'),
  'P2P-13': pay('물건이나 송장을 받은 뒤에야', ' 발주서를 냈습니다.'),
  'P2P-14': pay('한 업체만 참여한 입찰로', '을 발주했습니다.'),
  'P2P-15': (f) => [`${f.e}의 최근 석 달 발주에서 수의계약이 `, f.text('수의계약 비중'), '를 차지했습니다.'],
  // 매출과 채권
  'O2C-01': (f) => [`${f.e}에서 여신 한도를 ${f.has('여신 한도') && f.num('여신 한도') > 0 ? '넘긴' : '받지 않은'} 고객에게 받지 못한 돈이 `, f.money, '입니다.'],
  'O2C-02': (f) => [`${f.e}에서 회수 기일이 ${f.text('연체일')} 지난 매출 `, f.money, '을 아직 받지 못했습니다.'],
  'O2C-03': (f) => [`${f.e}에서 분기 말에 잡은 매출 가운데 `, f.money, `이 ${f.text('반품까지 걸린 날')} 만에 반품됐습니다.`],
  'O2C-04': (f) => [`${f.e}에서 다른 사람의 승인 없이 `, f.text('할인율'), '를 깎아 준 수주가 있습니다.'],
  'O2C-05': (f) => [`${f.e}에서 출하한 달보다 앞선 달에 매출 `, f.money, '을 잡았습니다.'],
  'O2C-06': (f) => [`${f.e}의 최근 석 달 매출에서 특수관계자가 `, f.text('특수관계자 비중'), '를 차지했습니다.'],
  'O2C-07': (f) => [`${josa(f.e, '이', '가')} 외상값을 받는 데 `, f.text('회수일수'), '이 걸리고 있습니다.'],
  'O2C-08': (f) => [`${f.e}에서 새로 등록한 고객에게 받지 못한 돈이 `, f.money, '입니다.'],
  // 결산과 회계
  'R2R-01': (f) => [`${f.e}에서 ${f.text('구분')}에 `, f.money, ' 전표를 손으로 입력했습니다.'],
  'R2R-02': (f) => { const m = `${+f.text('전기일').slice(5, 7)}월`; return [`${f.e}에서 ${josa(m, '이', '가')} 끝나고 ${f.text('월말 뒤 지난 날')} 뒤에 `, f.money, ` 전표를 ${m} 날짜로 입력했습니다.`]; },
  'R2R-03': pay('천만 원 단위로 딱 떨어지는', ' 전표를 손으로 입력했습니다.'),
  'R2R-04': (f) => pay(f.text('승인자') === '없음' ? '승인 기록이 없는' : '작성자가 직접 승인한', ' 수기 전표가 있습니다.')(f),
  'R2R-05': (f) => [`${f.e}에서 적요에 ${josa(`"${f.text('찾은 말')}"`, '이라고', '라고')} 적은 `, f.money, ' 전표를 입력했습니다.'],
  'R2R-06': (f) => [`${f.e}에서 내준 가지급금 `, f.money, `이 ${f.text('경과일')}째 정리되지 않았습니다.`],
  'R2R-07': (f) => [`${f.e}에서 장부가액 ${won(f.num('장부가액'))}인 자산을 `, won(f.num('처분금액')), '에 팔았습니다.'],
  'R2R-08': (f) => [`${f.e}의 ${f.text('공사')} 예정원가가 도급금액의 `, f.text('예정원가율'), '입니다.'],
  'R2R-09': (f) => [`${f.e}에서 아직 청구하지 못한 공사 매출이 `, f.money, '입니다.'],
  // 재고와 생산
  'INV-01': (f) => [`${f.e}에 ${f.text('움직이지 않은 날')} 동안 드나들지 않은 재고 `, f.money, '이 쌓여 있습니다.'],
  'INV-02': (f) => [`${f.e}에서 재고 `, f.money, `을 한 번에 ${f.num('조정금액') < 0 ? '줄였' : '늘렸'}습니다.`],
  'INV-03': (f) => [`${f.e} 장부에 ${f.text('품목')} 수량이 `, '0보다 적게', ' 적혀 있습니다.'],
  'INV-04': (f) => [`${f.e}에 재고가 `, `${int(f.num('회전일수'))}일 치`, ' 쌓여 있습니다.'],
  'INV-05': (f) => [`${f.e}에서 ${f.month}에 만든 제품의 `, f.text('불량률'), '가 불량으로 나왔습니다.'],
  // 자금
  'TRY-01': pay('등록되지 않은 계좌로'),
  'TRY-02': (f) => pay(`${f.text('구분')}에`)(f),
  'TRY-03': pay('한 사람이 등록하고 승인한 이체로'),
  'TRY-04': (f) => [`${f.e}에 남은 현금은 `, `${show(Math.round(f.num('현금 보유 개월 수') * 10) / 10, 'num')}개월`, ' 치 비용만큼입니다.'],
  'TRY-05': (f) => [`${josa(f.e, '은', '는')} 환율 위험이 있는 외화 가운데 `, f.text('헤지 비율'), '만 헤지했습니다.'],
  'TRY-06': (f) => (f.num('자본 총계') > 0 ? [`${f.e}의 부채가 자본의 `, f.text('부채비율'), '입니다.'] : [`${f.e}의 자본이 `, '모두 잠식', '됐습니다.']),
  // 인사와 급여
  'HRM-01': pay('퇴사한 직원에게 급여'),
  'HRM-02': (f) => [`${f.e}에서 ${f.text('인원')}명의 급여 `, f.money, '이 한 계좌로 들어갔습니다.'],
  'HRM-03': (f) => [`${f.e}에 한 달 연장근로가 `, f.text('연장근로 시간'), '인 직원이 있습니다.'],
  'HRM-04': (f) => [`${f.e}에서 ${f.month}에 직원의 `, f.text('월 퇴직률'), '가 퇴사했습니다.'],
  // 법인카드
  'CRD-01': spent((f) => `${f.e}의 법인카드로 ${f.text('휴일 구분')}에 `),
  'CRD-02': spent((f) => `${f.e}의 법인카드로 심야에 `),
  'CRD-03': spent((f) => `${f.e}의 법인카드로 ${f.text('업종')}에서 `),
  'CRD-04': (f) => [`${f.e}의 법인카드로 한 가맹점에서 `, f.money, `을 ${f.text('결제 횟수')}번에 나눠 결제했습니다.`],
  'CRD-05': (f) => [`${f.e}의 법인카드 한 장이 월 한도를 `, f.money, ' 넘겼습니다.'],
  'CRD-06': spent((f) => `${f.e}에서 ${f.text('휴가 종류')} 중인 직원의 법인카드로 `),
  'CRD-07': spent((f) => `${f.e}의 법인카드로 해외 출장 기록 없이 ${f.text('사용 국가')}에서 `),
  'CRD-08': (f) => [f.text('정산 상태') === '정산완료' ? `${f.e}에서 영수증을 붙이지 않은 법인카드 사용액이 ` : `${f.e}에서 ${f.text('지난 날수')}째 정산하지 않은 법인카드 사용액이 `, f.money, '입니다.'],
  'CRD-09': (f) => (f.has('1인당 금액') ? [`${f.e}에서 한 사람당 `, `${int(f.num('1인당 금액'))}원`, '을 쓴 접대가 있습니다.'] : [`${f.e}에서 참석자 수를 적지 않은 접대비가 `, f.money, '입니다.']),
  'CRD-10': (f) => [`${f.e}의 법인카드로 ${f.text('업종')} `, f.money, '어치를 샀습니다.'],
  'CRD-11': spent((f) => `${f.e}에서 ${f.has('퇴사일') ? '퇴사한' : '휴직 중인'} 직원의 법인카드로 `),
  'CRD-12': (f) => [`${f.e}에서 한 직원이 한 달 동안 같은 가맹점에서 `, f.money, '을 썼습니다.'],
  'CRD-13': (f) => [`${f.e}의 법인카드 한 장이 `, f.text('두 사용의 간격'), ' 사이에 서로 다른 두 도시에서 쓰였습니다.'],
  // IT와 보안
  'ITG-01': (f) => [`${f.e}에서 퇴사한 지 `, f.text('퇴사 뒤 지난 날'), '이 지난 직원의 계정이 아직 열려 있습니다.'],
  'ITG-02': (f) => [`${f.e}의 한 계정이 함께 가지면 안 되는 `, '두 권한', '을 갖고 있습니다.'],
  'ITG-03': (f) => [`${f.e}에 `, f.text('쓰지 않은 날'), ' 동안 쓰지 않은 계정이 아직 열려 있습니다.'],
  'ITG-04': (f) => [`${f.e}에서 ${f.text('시스템')} 자료 `, `${int(f.num('내려받은 건수'))}건`, '을 한 번에 내려받은 기록이 있습니다.'],
  'ITG-05': (f) => [`${f.e}의 한 계정이 하루에 `, `${f.text('실패 횟수')}번`, ' 로그인에 실패했습니다.'],
  'ITG-06': (f) => [`${f.e}의 활성 계정 가운데 `, f.text('특권 계정 비중'), '가 특권 계정입니다.'],
  // 계약
  'CTR-01': pay('이미 끝난 계약으로', '을 발주했습니다.'),
  'CTR-02': pay('계약서에 서명하기 전에', '을 발주했습니다.'),
  'CTR-03': (f) => [`${josa(f.e, '이', '가')} 맺은 계약 하나가 자동 갱신 없이 `, dateKo(f.text('계약 만료일')), '에 끝납니다.'],
  'CTR-04': (f) => [`${f.e}에서 계약 단가보다 비싸게 발주해 `, won(f.num('더 내는 금액')), '을 더 내게 됐습니다.'],
  // 컴플라이언스
  'CMP-01': (f) => [`${f.e}에서 하도급 대금 `, f.money, /^\d/.test(f.text('지급을 마친 날')) ? '을 기한보다 늦게 지급했습니다.' : '이 기한이 지나도록 다 지급되지 않았습니다.'],
  'CMP-02': (f) => (!f.a.amount_krw ? [`${f.e}에 등록된 ${f.a.ref_type === 'customers' ? '고객' : '거래처'}의 이름이 `, '주의 명단', '에 오른 이름과 같습니다.']
    : f.a.ref_type === 'customers' ? [`${josa(f.e, '이', '가')} 주의 명단과 이름이 같은 고객에게 최근 1년 동안 `, f.money, '어치를 팔았습니다.'] : [`${josa(f.e, '이', '가')} 주의 명단과 이름이 같은 거래처에 최근 1년 동안 `, f.money, '을 지급했습니다.']),
  'CMP-03': pay('특수관계자에게 수의계약으로', '을 발주했습니다.'),
  // 안전
  'EHS-01': (f) => [`${f.e} 사업장에서 `, f.text('사고 등급'), `${josa(f.text('사고 등급'), '이', '가').slice(-1)} 발생했습니다.`],
  'EHS-02': (f) => [`${f.e}에서 안전 점검이 예정일을 `, f.text('지난 날수'), ' 넘기고도 끝나지 않았습니다.'],
  'EHS-03': (f) => [`${f.e}에서 최근 12개월 동안 휴업재해와 중대재해가 `, `${f.text('휴업·중대재해')}건`, ' 발생했습니다.'],
  // 법인관리
  'SUB-01': (f) => [`${josa(f.e, '과', '와')} ${f.text('상대 법인')}의 내부거래 잔액이 `, f.money, ' 다르게 적혀 있습니다.'],
  'SUB-02': (f) => (/^\d/.test(f.text('결산을 끝낸 날')) ? [`${josa(f.e, '이', '가')} ${f.month} 결산을 끝내는 데 `, f.text('걸린 날'), '이 걸렸습니다.'] : [`${f.e}의 ${f.month} 결산이 월말에서 `, f.text('걸린 날'), '이 지나도록 끝나지 않았습니다.']),
  'SUB-03': pay('현금으로'),
  'SUB-04': (f) => [`${f.e}의 영업이익률이 앞선 여섯 달 평균보다 `, `${show(Math.round(Math.abs(f.num('평균과의 차이')) * 10) / 10, 'num')}%p`, ` ${f.num('그달 영업이익률') < f.num('앞선 여섯 달 평균') ? '낮아' : '높아'}졌습니다.`],
  // AI 탐지기
  'AI-PAY': pay('평소 지급과 다른 모습으로'),
  'AI-CRD': (f) => [`${f.e}에서 평소와 다른 법인카드 결제 `, f.money, '이 있었습니다.'],
  'AI-JNL': pay('드물게 쓰는 계정 조합으로', '을 처리했습니다.'),
  'AI-BEN': (f) => [`${f.e}의 한 ${f.a.ref_type === 'vendors' ? '거래처가 청구한 송장은' : '직원이 쓴 카드 사용은'} `, `${int(f.num('첫 자리가'))}%`, `가 ${josa(f.name('첫 자리가').replace(/[^\d, ]/g, '').trim(), '으로', '로')} 시작하는 금액입니다.`],
  'AI-TRD': (f) => [`${f.e}의 ${f.month} ${josa(f.text('지표'), '이', '가')} 예측한 범위를 벗어나 `, f.text('실제 값'), `${josa(f.text('실제 값'), '으로', '로').slice(f.text('실제 값').length)} ${f.a.title.includes('급락') ? '내려갔' : '올라갔'}습니다.`],
  'AI-DUP': (f) => (f.a.ref_type === 'vendors' ? [`${f.e}에 같은 곳으로 보이는 거래처가 `, '두 번', ' 등록돼 있습니다.'] : [`${f.e}에 앞선 송장과 번호만 조금 다른 청구 `, f.money, '이 들어왔습니다.']),
  'AI-NET': (f) => { const who = f.text('이어진 임직원') === '없음' ? '서로 정보가 겹치는 거래처들에' : '임직원과 정보가 겹치는 거래처에'; return f.a.amount_krw ? pay(who, '을 발주했습니다.')(f) : [`${f.e}에 `, who.slice(0, -1), '가 있습니다.']; },
  'AI-PEER': (f) => [`${f.e}의 ${josa(f.text('비율'), '이', '가')} 비슷한 법인들보다 높은 `, f.text(`${f.e}의 값`), '입니다.'],
  'AI-TXT': (f) => (f.a.ref_type === 'card_transactions' ? pay('정산 메모를 다시 확인할 법인카드 사용', '이 있습니다.') : f.a.ref_type === 'payments' ? pay('메모를 다시 확인할 지급', '이 있습니다.') : pay('적요를 다시 확인할', ' 전표가 있습니다.'))(f),
  // 증빙 대사와 직접 등록
  DOC: (f) => (f.a.amount_krw ? pay('증빙과 원장이 맞지 않는', ' 거래를 찾았습니다.')(f) : [`${f.e}에서 `, '증빙과 원장이 맞지 않는', ' 거래를 찾았습니다.']),
  MANUAL: pay('담당자가 확인을 요청한', ' 건이 있습니다.'),
};
/** 문장 틀이 있는 지표와 탐지기(시험에서 빠진 것이 없는지 본다) */
export const HEADLINE_IDS = Object.keys(SENTENCE);

/** 질문에서 만든 지표처럼 틀이 없거나 값이 빠졌을 때. 제목에 금액이 있으면 거기에 동그라미를 친다 */
function fromTitle(a: AlertItem): Parts {
  const title = a.title.trim().replace(/[.!?\s]+$/, '');
  const cut = title.length > 60 ? `${title.slice(0, 60)}…` : title;
  const money = a.amount_krw ? won(Math.abs(a.amount_krw)) : '';
  const at = money ? cut.indexOf(money) : -1;
  if (at >= 0) return [`${a.short_name}에서 '${cut.slice(0, at)}`, money, `${cut.slice(at + money.length)}' 건을 확인해야 합니다.`];
  return [`${a.short_name}에서 '${cut}' `, '한 건', '을 확인해야 합니다.'];
}

export function sentenceOf(a: AlertItem, ev: Evidence): Parts {
  const make = SENTENCE[a.source === 'RULE' || a.source === 'AI' ? a.indicator_id : a.source];
  if (!make) return fromTitle(a);
  try { return make(new Found(a, ev.facts ?? [])); } catch (e) { if (e === MISSING) return fromTitle(a); throw e; }
}

/** 언제, 누가, 왜 걸렸는지 한 문장. 규칙이 쓴 설명은 첫 문장에 그 내용이 다 있다 */
export function subOf(a: AlertItem, ev: Evidence): string {
  // AI 탐지기의 첫 문장에는 무엇이 평소와 달랐는지가 없어 근거에서 가장 큰 이유를 옮겨 적는다
  const why = [...(ev.factors ?? [])].sort((x, y) => y.weight - x.weight).slice(0, 2).map((x) => x.label);
  if (why.length && ['AI-PAY', 'AI-CRD', 'AI-JNL'].includes(a.indicator_id)) {
    const what = a.indicator_id === 'AI-PAY' ? `${a.party}에 지급한 건으로` : a.indicator_id === 'AI-CRD' ? `${a.party} 님이 쓴 건으로` : `${josa(a.party ?? '작성자 미상', '이', '가')} 입력한 전표로`;
    return `${dateKo(a.event_date)}에 ${what}, ${josa(why.join(', '), '이', '가')} 평소와 달랐습니다.`;
  }
  // '습니다. ' 뒤에서 끊는다. 'Co., Ltd.'나 'Inc.' 같은 상호의 마침표에서 끊기지 않게 하기 위해서다
  const said = a.summary.trim().split(/(?<=다\.)\s/);
  const first = said[0].endsWith('살폈습니다.') ? said[1] : said[0];
  return first || `${dateKo(a.event_date)}에 찾은 건입니다.`;
}

/**
 * 첫 줄로 고르는 순서. 이미 처리하고 있는 건은 뒤로 미루고 신규와 소명완료 가운데서 먼저 고른다.
 * 그 안에서는 우선순위 점수에 무게를 곱한다. 방금 일어난 거래는 늦을수록 되돌리기 어려우므로 그대로 두고,
 * 거래처나 계정의 이어지는 상태는 0.8, 달마다 재는 비율은 0.5를 곱한다.
 */
const PENDING = "a.status IN ('신규', '소명완료')";
function weightOf(a: AlertItem): number {
  if (a.ref_type === 'kri') return 0.5;
  if (a.source === 'DOC' || a.source === 'MANUAL') return 1;
  return isState(a.indicator_id) || !TABLE[a.ref_type]?.dateColumn ? 0.8 : 1;
}

/** 점수가 같으면 지표 목록에서 앞선 것. 같은 돈을 두 지표가 잡았을 때 어느 것이 첫 줄인지 흔들리지 않게 한다 */
const TURN = new Map([...INDICATORS, ...DETECTORS].map((x, i) => [x.id, i]));
export function pickHeadline(ctx: Pick<AppContext, 'mart' | 'sys' | 'today'>, codes: string[]): AlertItem | null {
  for (const where of [PENDING, "a.status <> '종결'"]) {
    const best = alertItems(ctx, { codes, where, limit: 60 }).map((a) => ({ a, w: a.priority * weightOf(a) })).sort((x, y) => y.w - x.w || (TURN.get(x.a.indicator_id) ?? 999) - (TURN.get(y.a.indicator_id) ?? 999))[0];
    if (best) return best.a;
  }
  return null;
}

export function headlineFor(ctx: AppContext, a: AlertItem): Headline {
  const ev = JSON.parse(ctx.mart.get<{ evidence: string | null }>('SELECT evidence FROM risk_alerts WHERE alert_id = :id', { id: a.alert_id })?.evidence ?? '{}') as Evidence;
  const [before, mark, after] = sentenceOf(a, ev);
  return { alertId: a.alert_id, before, mark, after, sub: subOf(a, ev), action: '이 건 확인하기' };
}

/** 열린 알림이 없을 때. mark는 비어 있다 */
export function quietHeadline(ctx: AppContext, o: { codes: string[]; running: boolean; indicators: number; detectors: number }): Headline {
  const quiet = (before: string, sub: string): Headline => ({ alertId: null, before, mark: '', after: '', sub, action: '지난 알림 보기' });
  if (!o.running) return quiet('지금은 점검하지 않는 법인입니다.', '법인 상태를 운영으로 바꾸면 리스크 Pool에 담은 지표로 점검을 시작합니다.');
  if (!o.indicators && !o.detectors) return quiet('켜 둔 지표가 없습니다.', '리스크 Pool에 리스크를 담으면 연결된 지표로 점검을 시작합니다.');
  const run = ctx.sys.get<{ at: string }>(`SELECT finished_at AS at FROM detect_runs r WHERE status = '완료'
    AND EXISTS (SELECT 1 FROM json_each(r.scope) s WHERE s.value = '*' OR s.value IN (SELECT value FROM json_each(:codes))) ORDER BY started_at DESC, rowid DESC LIMIT 1`, { codes: JSON.stringify(o.codes) });
  if (!run?.at) return quiet('아직 점검한 기록이 없습니다.', '탐지를 한 번 실행하면 확인할 알림을 여기에 보여 드립니다.');
  const today = ctx.today();
  const when = run.at.startsWith(today) ? `오늘 ${run.at.slice(11, 16)}` : dateTimeKo(run.at, today);
  const what = [o.indicators ? `지표 ${o.indicators}개` : '', o.detectors ? `AI 탐지기 ${o.detectors}개` : ''].filter(Boolean).join('와 ');
  return quiet('확인할 알림이 없습니다.', `${when}에 ${josa(what, '으로', '로')} 점검했습니다.`);
}

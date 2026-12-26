// 시험용 AI. 실제 Claude 대신 정해 둔 답을 조금씩 흘려보냅니다. 업무는 늘 ‘구매 요청 처리’입니다.
const lines = (...rows) => rows.map((r) => JSON.stringify(r)).join('\n');
const full = (...slots) => slots.map(([slot, note]) => ({ slot, state: 'full', note }));

const ASKS = [
  { ack: '요청을 받아 물건이 들어올 때까지 책임지는 일이군요.', slot: 'steps', question: '요청서가 들어온 뒤 물건을 받을 때까지 어떤 순서로 진행되나요?', why: '큰 단계를 먼저 알아야 나눌 수 있습니다.', hints: ['요청을 확인하고, 업체를 고르고, 발주합니다', '예산부터 확인합니다'], coverage: full(['purpose', '검수까지 끝난 물건'], ['trigger', '요청이 올 때마다'], ['volume', '한 달에 서른 건, 건마다 일주일쯤'], ['people', '총무팀, 구매팀']), enough: false },
  { ack: '예산을 넘으면 요청 부서로 되돌아가는군요.', slot: 'input', question: '업체를 고를 때 어떤 자료를 받아 보시나요?', why: '받는 자료와 앞 업무를 잇기 위해 여쭙니다.', hints: ['업체 견적서를 메일로 받습니다'], coverage: full(['steps', '접수, 업체 선정, 발주와 검수'], ['detail', '요청서를 내려받아 목록에 적음'], ['decision', '예산을 넘으면 반려'], ['rule', '남은 예산과 비교'], ['owner', '접수는 총무팀, 나머지는 구매팀'], ['system', '그룹웨어와 엑셀']), enough: false },
  { ack: '견적서는 업체에서 메일로 받으시는군요.', slot: '', question: '', why: '', hints: [], coverage: full(['input', '구매 요청서, 업체 견적서'], ['output', '발주서'], ['shared', '예산 현황표'], ['items', '품목, 수량, 금액'], ['exception', '급하면 전화로 먼저 주문'], ['pain', '목록을 두 번 적음'], ['wish', '목록을 한 번만 적기'], ['g_wait', '견적 회신에 사흘'], ['g_measure', '요청부터 입고까지 일수']), enough: true },
];

const SKELETON = lines(
  { t: 'unit', k: '1', name: '요청 접수', org: '총무팀', detail: '요청을 확인해 구매 여부를 가린다', ev: [1] },
  { t: 'unit', k: '1.1', name: '구매 요청서 확인', org: '총무팀', ev: [1, 2] },
  { t: 'unit', k: '1.2', name: '예산 안에 드는지', kind: 'decision', org: '총무팀', rule: '남은 예산과 비교', ev: [2] },
  { t: 'unit', k: '2', name: '업체 선정', org: '구매팀', ev: [2] },
  { t: 'unit', k: '2.1', name: '견적 비교', org: '구매팀', ev: [2, 3] },
  { t: 'unit', k: '3', name: '발주와 검수', org: '구매팀', ev: [2] },
  { t: 'unit', k: '3.1', name: '발주서 발송', org: '구매팀', ev: [2] },
  { t: 'unit', k: '3.2', name: '입고 검수', org: '총무팀', ev: [] },
  { t: 'next', from: '1.2', to: '1.1', label: '예산을 넘음' }, { t: 'next', from: '1.2', to: '2.1', label: '예산 안' },
  { t: 'data', name: '구매 요청서', kind: '문서', ext: true, items: ['품목', '수량', '필요한 날짜'], ev: [1] },
  { t: 'data', name: '발주서', kind: '문서', final: true, ev: [2] });

const DETAIL = {
  1: lines(
    { t: 'unit', k: '1.1.1', name: '요청서 내려받기', sys: ['그룹웨어'], effort: '10분', ev: [2] },
    { t: 'in', u: '1.1.1', d: '구매 요청서', how: '그룹웨어', ev: [1] },
    { t: 'unit', k: '1.1.1.1', name: '결재함에서 요청서 열기', ev: [2] }, { t: 'unit', k: '1.1.1.2', name: '첨부 파일 저장', ev: [] },
    { t: 'unit', k: '1.1.2', name: '요청 목록에 적기', sys: ['엑셀'], mode: '수작업', effort: '20분', ev: [2] },
    { t: 'out', u: '1.1.2', d: '요청 목록', ev: [2] }, { t: 'share', u: '1.1.2', d: '예산 현황표', access: '조회', ev: [3] },
    { t: 'issue', u: '1.1.2', name: '같은 내용을 그룹웨어와 엑셀에 두 번 적음', kind: '수작업', ev: [3] },
    { t: 'unit', k: '1.1.2.1', name: '품목과 수량 옮겨 적기', ev: [2] }, { t: 'unit', k: '1.1.2.2', name: '요청 번호 매기기', ev: [] }),
  2: lines(
    { t: 'unit', k: '2.1.1', name: '업체에 견적 요청', sys: ['메일'], ev: [3] }, { t: 'in', u: '2.1.1', d: '요청 목록', ev: [2] },
    { t: 'unit', k: '2.1.1.1', name: '견적 요청 메일 쓰기', ev: [3] },
    { t: 'unit', k: '2.1.2', name: '견적 비교표 만들기', sys: ['엑셀'], mode: '수작업', ev: [3] }, { t: 'in', u: '2.1.2', d: '업체 견적서', how: '메일', ev: [3] }, { t: 'out', u: '2.1.2', d: '견적 비교표', ev: [3] },
    { t: 'share', u: '2.1.2', d: '예산 현황표', access: '수정', ev: [3] },
    { t: 'unit', k: '2.1.2.1', name: '금액과 납기 옮겨 적기', ev: [3] }, { t: 'unit', k: '2.1.2.2', name: '가장 나은 업체 고르기', ev: [3] },
    { t: 'data', name: '업체 견적서', kind: '문서', ev: [3] }),
  3: lines(
    { t: 'unit', k: '3.1.1', name: '발주서 만들어 보내기', sys: ['엑셀', '메일'], ev: [2] }, { t: 'in', u: '3.1.1', d: '견적 비교표', ev: [3] }, { t: 'out', u: '3.1.1', d: '발주서', how: '메일', ev: [2] },
    { t: 'unit', k: '3.1.1.1', name: '양식에 금액 넣기', ev: [2] }, { t: 'unit', k: '3.1.1.2', name: '업체에 메일 보내기', ev: [2] },
    { t: 'unit', k: '3.2.1', name: '수량과 상태 확인', ev: [] }, { t: 'in', u: '3.2.1', d: '발주서', ev: [] }),
};

const SAMPLE = '그룹웨어로 구매 요청서가 오면 총무팀이 내려받아 엑셀 목록에 적습니다. 예산을 넘으면 요청 부서로 돌려보내고, 괜찮으면 구매팀이 업체 세 곳에 견적을 받아 비교합니다. 그다음 발주서를 보내고 물건이 오면 검수합니다.';

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

export function fakeAi({ pause = 12, log = [] } = {}) {
  let asked = 0;
  const reply = ({ system, prompt }) => {
    if (system.includes('현업을 인터뷰하는')) return JSON.stringify(ASKS[Math.min(asked++, ASKS.length - 1)]);
    if (system.includes('As-Is 골격을 만듭니다')) return SKELETON;
    if (system.includes('맡은 부분만')) return DETAIL[/맡은 부분은 (\d+)/.exec(prompt)[1]] || '';
    if (system.includes('바뀌어야 할 것만')) { const n = Number(/새로 들은 답변 \(번호 (\d+)/.exec(prompt)[1]); return lines({ t: 'data', name: '업체 견적서', kind: '문서', ext: true, ev: [n] }, { t: 'set', k: '3.2', effort: '반나절', ev: [n] }); }
    if (system.includes('현업 담당자입니다')) return SAMPLE;
    throw new Error('시험용 AI가 모르는 요청입니다.');
  };
  return {
    log,
    async run({ system, prompt, onText, signal }) {
      log.push(prompt);
      const text = reply({ system, prompt });
      for (let i = 0; i < text.length; i += 80) { signal?.throwIfAborted(); onText?.(text.slice(i, i + 80)); await wait(pause); }
      return { text, stop: 'end' };
    },
  };
}

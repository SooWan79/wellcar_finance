// 구조적 질의. 단계(STAGES)마다 꼭 알아야 할 것(slot)이 정해져 있고,
// 답을 들을 때마다 무엇을 얼마나 알게 됐는지(coverage)를 갱신해 빠진 것부터 다시 묻습니다.
import { GOALS } from './schema.js';
import { kidIds } from './views.js';
import { say } from './words.js';

const MAX_ASKS = 2; // 같은 것을 이보다 많이 되묻지 않습니다. 세부 작업은 단계마다 달라서 더 물을 수 있습니다.
// 묻는 말(ask)과 묻는 까닭(why)은 현업이 그대로 읽습니다. 분석 용어를 쓰지 않습니다.
const slot = (id, name, ask, why, hints = [], max = MAX_ASKS) => ({ id, name, ask, why, hints, max });

export const STAGES = [
  { id: 'outline', name: '업무 개요', slots: [
    slot('purpose', '목적과 최종 산출물', '‘{업무}’은(는) 왜 하는 일이고, 끝나면 무엇이 남나요? 최종 산출물의 이름까지 말씀해 주세요.', '어디까지가 이 업무인지 먼저 맞춰 두려는 것입니다.', ['경영진에게 보고할 자료를 만듭니다', '시스템에 확정값을 올리면 끝납니다']),
    slot('trigger', '시작 계기와 주기', '이 업무는 언제, 무엇을 계기로 시작하나요? 얼마나 자주 하나요?', '앞에서 무엇이 끝나야 시작할 수 있는지 알아보려는 것입니다.', ['매년 9월 초 지침이 나오면 시작합니다', '매월 초 마감이 끝나면 시작합니다']),
    slot('volume', '건수와 걸리는 시간', '한 번 할 때 몇 건쯤 다루고, 처음부터 끝까지 얼마나 걸리나요?', '일의 양을 알아야 어디부터 손볼지 정할 수 있습니다.', ['한 번에 40건쯤이고 사흘 걸립니다', '건수는 따로 없고 석 달쯤 걸립니다']),
    slot('people', '참여 부서와 역할', '이 업무에 참여하는 부서와 담당은 누구이고, 각자 무엇을 맡나요?', '업무 그림을 부서별로 나눠 그리려고 여쭙니다.', ['저희 팀이 주관하고 각 부서는 자료를 냅니다']),
  ] },
  { id: 'flow', name: '업무 순서', slots: [
    slot('steps', '처음부터 끝까지의 단계', '처음 시작해서 끝날 때까지 어떤 순서로 진행되나요? 큰 단계 4~6개로 나눠 말씀해 주세요.', '큰 순서를 먼저 잡고, 그다음에 단계마다 자세히 여쭤보려는 것입니다.', ['먼저 자료를 모으고, 점검하고, 정리해서 보고합니다']),
    slot('detail', '단계별 세부 작업', '방금 말씀하신 단계마다 실제로 하는 일을 조금 더 자세히 말씀해 주시겠어요? 여는 파일이나 화면까지 알려 주시면 더 좋습니다.', '실제로 손이 가는 일을 빠뜨리지 않고 그리려는 것입니다.', [], 5),
    slot('decision', '갈림길과 되돌이', '중간에 통과나 반려처럼 결과에 따라 길이 갈리는 곳이 있나요? 통과하지 못하면 어디로 돌아가나요?', '일을 다시 하게 되는 곳을 찾으려는 것입니다.', ['양식이 맞지 않으면 본부로 돌려보냅니다', '따로 갈리는 곳은 없습니다']),
    slot('rule', '판단 기준', '판단하거나 검토할 때는 무엇을 보고 정하시나요? 정해진 숫자나 문서가 있나요, 아니면 경험으로 정하시나요?', '사람마다 다르게 정할 수 있는 곳인지 알아보려는 것입니다.', ['작년보다 10% 넘게 차이 나면 확인합니다', '정한 기준은 없고 경험으로 봅니다']),
  ] },
  { id: 'role', name: '담당과 시스템', slots: [
    slot('owner', '단계별 담당', '단계마다 누가 하나요? 한 부서에서 다른 부서로 일이 넘어가는 곳도 말씀해 주세요.', '부서 사이로 일이 넘어갈 때 늦어지거나 빠지는 일이 많아 여쭙니다.', []),
    slot('system', '쓰는 시스템과 파일', '단계마다 어떤 시스템이나 파일을 쓰나요? 시스템에서 내려받아 엑셀로 다시 작업하는 부분도 말씀해 주세요.', '시스템 밖에서 손으로 하는 일을 찾으려는 것입니다.', ['ERP에서 내려받아 엑셀로 정리합니다']),
  ] },
  { id: 'data', name: '데이터', slots: [
    slot('input', '받는 자료와 출처', '이 업무를 하려면 어떤 자료를 받아야 하나요? 자료마다 어디에서, 어떤 방법으로 받는지 말씀해 주세요.', '앞에서 누가 무엇을 넘겨주는지 이어 보려는 것입니다.', ['재무팀에서 메일로 전년 실적을 받습니다']),
    slot('output', '만드는 자료와 받는 곳', '이 업무에서 만들어지는 자료는 무엇이고, 각각 누구에게 가나요?', '만든 자료가 다음에 어디에 쓰이는지 이어 보려는 것입니다.', ['취합본을 만들어 재무팀에 넘깁니다']),
    slot('shared', '함께 쓰는 자료', '여러 부서가 같이 보거나 고치는 자료가 있나요? 공유폴더 파일, 기준표, 공통 시스템 같은 것입니다. 원본은 어디에 있고 누가 관리하나요?', '여럿이 함께 쓰는 자료는 누가 관리하는지 흐려지기 쉬워 여쭙니다.', ['공유폴더의 기준표를 모두 같이 씁니다', '없습니다']),
    slot('items', '핵심 자료의 항목', '가장 중요한 자료 두세 개에는 어떤 항목이 들어가나요? 표라면 맨 윗줄의 열 이름을 그대로 붙여 넣으셔도 됩니다.', '같은 자료를 두고 서로 다르게 이해하지 않으려는 것입니다.', []),
  ] },
  { id: 'issue', name: '예외와 문제점', slots: [
    slot('exception', '예외와 재작업', '평소와 다르게 처리하는 경우나, 이미 한 일을 다시 하게 되는 경우가 있나요? 어떤 때 그런가요?', '가끔이지만 시간이 많이 드는 일을 놓치지 않으려는 것입니다.', []),
    slot('pain', '힘든 점', '가장 시간이 많이 들거나 힘든 부분은 어디인가요? 얼마나 걸리는지도 말씀해 주세요.', '무엇부터 바꿀지 정할 때 근거로 씁니다.', []),
    slot('wish', '바꾸고 싶은 점', '하나만 바꿀 수 있다면 무엇을 바꾸고 싶으세요? 하지 않아도 될 것 같은 일이 있으면 그것도 말씀해 주세요.', '일하는 분이 생각하는 해법을 먼저 들으려는 것입니다.', []),
  ] },
];

// 목적에 따라 덧붙는 질문
const GOAL_SLOTS = {
  redesign: [
    slot('g_wait', '기다리는 시간', '다른 사람의 자료나 결재를 기다리느라 멈춰 있는 시간은 어디에서 얼마나 생기나요?', '일하는 시간보다 기다리는 시간이 긴 곳을 찾으려는 것입니다.'),
    slot('g_measure', '잘했는지 보는 기준', '이 업무를 잘했는지 무엇으로 판단하나요? 관리하는 지표나 마감 기준이 있으면 말씀해 주세요.', '바꾼 뒤에 좋아졌는지 견줄 기준이 필요합니다.'),
  ],
  system: [
    slot('g_rule', '시스템이 따라야 할 규칙', '계산식이나 확인 규칙처럼 늘 똑같이 적용하는 규칙이 있나요? 예외도 함께 말씀해 주세요.', '시스템이 대신 계산하고 확인할 수 있는 것을 추리려는 것입니다.'),
    slot('g_link', '이어야 할 다른 시스템', '다른 시스템에서 자동으로 가져오거나 보내면 좋을 자료는 무엇인가요?', '두 번 입력하지 않아도 되는 자료를 찾으려는 것입니다.'),
  ],
  automation: [
    slot('g_format', '자료의 양식', '받는 자료의 양식은 늘 같나요? 보내는 사람에 따라 달라진다면 어떻게 다른가요?', '양식이 늘 같은 일부터 자동으로 바꿀 수 있습니다.'),
    slot('g_fixed', '규칙이 분명한 작업', '생각할 필요 없이 정해진 대로만 하면 되는 작업은 어디인가요? 반대로 경험이 있어야 하는 판단은 무엇인가요?', '기계에 맡길 일과 사람이 볼 일을 가르려는 것입니다.'),
  ],
  control: [
    slot('g_approval', '승인과 증빙', '누가 어떤 기준으로 승인하고, 승인했다는 기록은 어디에 남나요?', '나중에 누가 승인했는지 찾아볼 수 있는지 보려는 것입니다.'),
    slot('g_split', '작성과 검토의 분리', '자료를 만드는 사람과 검토하는 사람이 다른가요? 급할 때는 어떻게 하나요?', '실수가 있을 때 다른 사람이 알아챌 수 있는지 보려는 것입니다.'),
  ],
  data: [
    slot('g_term', '부서마다 다른 말', '같은 것을 부서마다 다르게 부르거나, 같은 이름인데 뜻이 다른 자료가 있나요?', '부서마다 다르게 쓰는 말을 하나로 맞추려는 것입니다.'),
    slot('g_quality', '틀리거나 빠지는 자료', '자료가 자주 틀리거나 늦거나 비어 있는 항목은 무엇인가요? 어떻게 알아차리나요?', '어떤 자료를 먼저 바로잡을지 정하려는 것입니다.'),
  ],
};

export const stagesFor = (goal) => [...STAGES, { id: 'goal', name: GOALS[goal]?.name ? `${GOALS[goal].name} 확인` : '목적별 확인', slots: GOAL_SLOTS[goal] || [] }].filter((s) => s.slots.length);
export const slotsFor = (goal) => stagesFor(goal).flatMap((st) => st.slots.map((s) => ({ ...s, stage: st.id, stageName: st.name })));

export const SLOT_STATE = { none: '아직', part: '일부', full: '파악', skip: '다른 분께 확인' };

export const readCoverage = (interview) => { try { return JSON.parse(interview?.coverage || '{}') || {}; } catch { return {}; } };

export const interviewsOf = (g, unitId) => g.from(unitId, 'ABOUT').filter((n) => n.t === 'Interview').sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));

// 같은 업무를 여러 분께 물었으면 모아서 봅니다. 칸마다 더 잘 아는 쪽을, 같으면 지금 보는 인터뷰(own)를 따릅니다. by는 그 인터뷰입니다.
const KNOWN = { full: 3, part: 2, skip: 1 };
export function coverageOf(g, unitId, own = null) {
  const out = {};
  for (const v of interviewsOf(g, unitId).sort((a, b) => (b.id === own) - (a.id === own))) {
    for (const [id, c] of Object.entries(readCoverage(v))) if ((KNOWN[c?.s] || 0) > (KNOWN[out[id]?.s] || 0)) out[id] = { ...c, by: v.id };
  }
  return out;
}

export const answersOf = (g, interviewId) => g.to(interviewId, 'ASKED').sort((a, b) => a.ord - b.ord);
export const pendingOf = (g, interviewId) => answersOf(g, interviewId).filter((a) => a.kind !== 'doc' && !a.answeredAt);

// 얼마나 알게 됐는지: 0~1. 모른다고 하신 칸(skip)은 더 여쭙지 않지만, 아직 알게 된 것은 아닙니다.
export function coverageRate(goal, coverage) {
  const slots = slotsFor(goal);
  return slots.reduce((sum, s) => sum + ({ full: 1, part: 0.5 }[coverage[s.id]?.s] || 0), 0) / slots.length;
}

// 분해해도 될 만큼 들었는지: 순서와 담당을 알고, 전체의 절반 가까이 파악했을 때(순서, 담당, 받고 만드는 자료를 들으면 이만큼 됩니다)
export function readyToSplit(goal, coverage) {
  const known = (id) => ['full', 'part'].includes(coverage[id]?.s);
  return known('steps') && (known('owner') || known('people')) && coverageRate(goal, coverage) >= 0.45;
}

const askedCount = (answers) => { const m = {}; for (const a of answers) if (a.kind === 'ask') m[a.slot] = (m[a.slot] || 0) + 1; return m; };

// 다음에 물을 것들: 아직 모르는 것 → 일부만 아는 것. 물을 수 있는 횟수를 채운 것은 뺍니다.
// 준비된 질문은 글이 늘 같아서 두 번까지만 묻고, AI는 slot.max까지 물을 수 있습니다.
export function openSlots(goal, coverage, answers, { ai = false } = {}) {
  const asked = askedCount(answers), slots = slotsFor(goal);
  const open = slots.filter((s) => !['full', 'skip'].includes(coverage[s.id]?.s) && (asked[s.id] || 0) < (ai ? s.max : MAX_ASKS));
  return [...open.filter((s) => (coverage[s.id]?.s || 'none') === 'none'), ...open.filter((s) => coverage[s.id]?.s === 'part')];
}

const DONT_KNOW = /^(잘?\s*모르|글쎄|모릅니다|제 담당이? ?아니|담당이? ?아니|해당 ?없|없습니다\.?$|없어요\.?$|없음\.?$|패스|넘어가)/;
export const isDontKnow = (text) => /모르|담당이? ?아니|글쎄|패스|넘어가/.test(text) && String(text).trim().length < 40;

// AI 없이 진행할 때의 파악 정도: 답의 길이로만 봅니다.
export function judgePlain(body) {
  const text = String(body || '').trim();
  if (!text) return 'none';
  if (isDontKnow(text)) return 'skip';
  if (DONT_KNOW.test(text)) return 'full'; // ‘없습니다’도 답입니다
  return text.length >= 15 ? 'full' : 'part';
}

// 답은 들었는데 파악 정도가 비어 있는 칸을 답의 길이로 채웁니다(AI 답을 읽지 못했을 때).
export function judgeAll(coverage, answers) {
  const out = { ...coverage };
  for (const a of answers) {
    if (a.kind !== 'ask' || !a.slot || !a.answeredAt || (out[a.slot]?.s || 'none') !== 'none') continue;
    out[a.slot] = { s: judgePlain(a.body), note: noteOf(a.body) };
  }
  return out;
}
export function noteOf(body) {
  const t = String(body || '').replace(/\s+/g, ' ').trim();
  if (t.length <= 44) return t;
  const cut = t.slice(0, 43), at = cut.lastIndexOf(' ');
  return `${(at > 24 ? cut.slice(0, at) : cut).replace(/[.,]$/, '')}…`;
}

const fill = (text, name) => say(text.replaceAll('{업무}', name));

// 준비된 질문 하나(AI를 쓰지 않거나, AI 답이 잘못됐을 때 대신 씀)
export function scriptedQuestion(goal, coverage, answers, unitName) {
  const next = openSlots(goal, coverage, answers)[0];
  if (!next) return null;
  return { slot: next.id, question: fill(next.ask, unitName), why: next.why, hints: next.hints };
}

// 인터뷰가 어디까지 왔는지: 단계별로 끝난 칸 수
export function stageProgress(goal, coverage) {
  return stagesFor(goal).map((st) => {
    const done = st.slots.filter((s) => ['full', 'skip'].includes(coverage[s.id]?.s)).length;
    return { id: st.id, name: st.name, done, total: st.slots.length, slots: st.slots.map((s) => ({ id: s.id, name: s.name, state: coverage[s.id]?.s || 'none', note: coverage[s.id]?.note || '', by: coverage[s.id]?.by || '' })) };
  });
}

export const isSplit = (g, unitId) => kidIds(g, unitId).length > 0;

// 그래프 모델의 정의. 저장소(Ladybug·Neo4j)의 표 구조, 화면의 선택지, AI 프롬프트가 모두 여기서 나옵니다.

const S = 'STRING', B = 'BOOL', I = 'INT64', F = 'DOUBLE';

// 노드 종류와 속성. 모든 노드에는 문자열 id가 있습니다.
export const NODES = {
  Meta: { name: S, client: S, goal: S, scope: S, levelNames: S, createdAt: S },
  Unit: {
    level: I, kind: S, name: S, detail: S,
    trigger: S, finish: S, measure: S, // 시작 계기, 끝나는 조건, 지표·목표. 주로 L3과 L4에 적습니다
    freq: S, effort: S, wait: S, mode: S, rule: S,
    status: S, inferred: B, author: S, updatedAt: S, checkedBy: S, checkedAt: S, approvedBy: S, approvedAt: S,
    drawn: B, // 하위 업무의 순서를 화살표로 직접 적었는지(아니면 적힌 차례대로 이어진다고 봄)
  },
  Data: {
    name: S, kind: S, detail: S, items: S, isExternal: B, isFinal: B,
    status: S, inferred: B, author: S, updatedAt: S, checkedBy: S, checkedAt: S, approvedBy: S, approvedAt: S,
  },
  Org: { name: S, kind: S, detail: S },
  System: { name: S, kind: S, detail: S },
  Issue: { name: S, kind: S, effect: S, idea: S, inferred: B, author: S, updatedAt: S },
  Interview: { title: S, person: S, dept: S, stage: S, coverage: S, mode: S, status: S, createdAt: S, author: S },
  Answer: { ord: I, slot: S, kind: S, question: S, why: S, hints: S, body: S, ack: S, askedAt: S, answeredAt: S, author: S, used: B }, // used: 분해에 반영했는지
  Comment: { kind: S, body: S, author: S, role: S, createdAt: S, done: B, doneBy: S, doneAt: S },
  Waiver: { rule: S, reason: S, author: S, createdAt: S },
};

// 관계 종류: [시작, 끝] 짝과 속성.
// INPUT·OUTPUT은 데이터가 흐르는 방향 그대로라서, 한 방향으로만 따라가면 영향 범위가 나옵니다.
export const EDGES = {
  HAS: { pairs: [['Unit', 'Unit']], props: { ord: F } },
  NEXT: { pairs: [['Unit', 'Unit']], props: { label: S } },
  INPUT: { pairs: [['Data', 'Unit']], props: { how: S } },
  OUTPUT: { pairs: [['Unit', 'Data']], props: { how: S } },
  SHARES: { pairs: [['Unit', 'Data']], props: { access: S } },
  DONE_BY: { pairs: [['Unit', 'Org']], props: { role: S } },
  USES: { pairs: [['Unit', 'System']], props: {} },
  STORED_IN: { pairs: [['Data', 'System']], props: {} },
  OWNED_BY: { pairs: [['Data', 'Org']], props: {} },
  HAS_ISSUE: { pairs: [['Unit', 'Issue']], props: {} },
  ABOUT: { pairs: [['Interview', 'Unit']], props: {} },
  ASKED: { pairs: [['Interview', 'Answer']], props: {} },
  EVIDENCE: { pairs: [['Unit', 'Answer'], ['Data', 'Answer'], ['Issue', 'Answer']], props: {} },
  ON_ITEM: { pairs: [['Comment', 'Unit'], ['Comment', 'Data'], ['Waiver', 'Unit'], ['Waiver', 'Data']], props: {} },
};

// L1~L7. 이름은 프로젝트마다 바꿀 수 있습니다(Meta.levelNames).
export const LEVELS = [
  { level: 1, name: '가치사슬', hint: '회사의 큰 활동 묶음', example: '경영관리' },
  { level: 2, name: '프로세스 그룹', hint: '목적과 결과물이 비슷한 프로세스 묶음', example: '경영기획' },
  { level: 3, name: '프로세스', hint: '시작과 끝, 산출물이 분명한 업무 한 건', example: '연간 사업계획 수립' },
  { level: 4, name: '서브프로세스', hint: '업무를 나누는 큰 단계', example: '부문 계획 취합·검증' },
  { level: 5, name: '액티비티', hint: '한 부서가 이어서 하는 일', example: '전년 대비 차이 확인' },
  { level: 6, name: '태스크', hint: '한 사람이 한 번에 끝내는 일', example: '차이가 큰 계정 표시하기' },
  { level: 7, name: '스텝', hint: '화면 조작, 파일 작업, 판단 하나', example: '기준을 넘는 계정에 색 칠하기' },
];

export const STATUS = {
  draft: { name: '초안', mark: '형광펜', next: '현업 확인' },
  checked: { name: '현업 확인', mark: '파란 체크', next: '승인' },
  approved: { name: '승인', mark: '도장', next: '' },
  fix: { name: '수정 요청', mark: '빨간펜', next: '고친 뒤 다시 확인' }, // 저장값이 아니라 풀리지 않은 수정 요청이 있을 때의 표시
};

export const ROLES = {
  admin: '관리자',
  consultant: '컨설턴트',
  sme: '현업',
};

export const UNIT_KINDS = { work: '업무', decision: '판단' };
export const MODES = ['수작업', '반자동', '자동'];
export const DATA_KINDS = ['문서', '엑셀', '시스템 데이터', '메일·메신저', '외부 자료', '구두 전달'];
export const ORG_KINDS = ['부서', '회의체', '외부'];
// 이름으로 어림한 종류. 틀리면 사람이 고칩니다. ‘고객지원팀’처럼 부서 이름으로 끝나면 부서로 봅니다.
export const orgKindOf = (name) => {
  const s = String(name || '').trim();
  if (/^(정부|관계\s*부처)(\s*(기관|부처))?$/.test(s)) return '외부';
  if (/(팀|부|실|과|본부|센터|그룹|파트|담당|담당자|사업장|공장|지점|사무국)$/.test(s)) return '부서';
  if (/(회의|회의체|위원회|이사회|협의회|협의체|심의회)$/.test(s)) return '회의체';
  return /(외부|협력사|거래처|고객|기관|법인|공단|공사|대행사|업체)/.test(s) ? '외부' : '부서';
};
export const ISSUE_KINDS = ['지연·대기', '중복 입력', '수작업', '오류·재작업', '정보 단절', '통제 미흡', '기준 불명확'];
export const ACCESS = ['조회', '수정'];
export const DUTY = ['주관', '협조', '승인'];

// 프로젝트 목적. 목적에 따라 인터뷰에서 더 캐묻는 것과 반드시 채워야 하는 칸이 달라집니다.
export const GOALS = {
  redesign: {
    name: '프로세스 재설계·표준화',
    line: '일하는 순서와 역할을 다시 짜기 위해 병목, 재작업, 부서 간 인계를 자세히 봅니다.',
    need: ['effort'],
  },
  system: {
    name: '시스템 구축',
    line: '화면과 기능 요건을 뽑기 위해 데이터 항목, 처리 규칙, 다른 시스템과의 연결을 자세히 봅니다.',
    need: ['items', 'system'],
  },
  automation: {
    name: '자동화 발굴',
    line: '자동화할 일을 고르기 위해 건수, 걸리는 시간, 손으로 하는 작업, 규칙이 분명한지를 자세히 봅니다.',
    need: ['effort', 'freq', 'mode'],
  },
  control: {
    name: '내부통제',
    line: '통제 공백을 찾기 위해 승인, 증빙, 작성자와 검토자의 분리를 자세히 봅니다.',
    need: [], // 칸을 채우는 것보다 승인 기록과 직무 분리(규칙 C1·C2)를 봅니다
  },
  data: {
    name: '데이터 표준',
    line: '데이터 기준을 맞추기 위해 용어, 항목, 원본 위치, 책임 부서를 자세히 봅니다.',
    need: ['items', 'owner', 'storage'],
  },
};

// 인터뷰 답변의 종류
export const ANSWER_KINDS = { ask: '질문', doc: '참고 자료', follow: '보완 질문' };
export const COMMENT_KINDS = { fix: '수정 요청', note: '의견', ask: '질문' };

export const defaults = (type) => {
  const v = {};
  for (const [k, t] of Object.entries(NODES[type])) v[k] = t === B ? false : t === I || t === F ? 0 : '';
  if (type === 'Unit') { v.kind = 'work'; v.status = 'draft'; }
  if (type === 'Data') { v.kind = '문서'; v.status = 'draft'; v.items = '[]'; }
  if (type === 'Org') v.kind = '부서';
  if (type === 'Answer') { v.kind = 'ask'; v.hints = '[]'; }
  if (type === 'Interview') { v.coverage = '{}'; v.mode = 'ai'; v.status = 'open'; }
  if (type === 'Comment') v.kind = 'note';
  return v;
};

export const edgeDefaults = (type) => Object.fromEntries(Object.entries(EDGES[type].props).map(([k, t]) => [k, t === F ? 0 : '']));

// 들어온 값을 정의된 형에 맞춥니다. 정의에 없는 속성은 버립니다.
export const clean = (props, spec) => {
  const out = {};
  for (const [k, t] of Object.entries(spec)) {
    if (!(k in props)) continue;
    const v = props[k];
    if (t === B) out[k] = v === true || v === 'true';
    else if (t === I) out[k] = Number.isFinite(+v) ? Math.trunc(+v) : 0;
    else if (t === F) out[k] = Number.isFinite(+v) ? +v : 0;
    else out[k] = v == null ? '' : String(v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  }
  return out;
};

export const edgePairOk = (type, from, to) => !!EDGES[type]?.pairs.some(([a, b]) => a === from && b === to);

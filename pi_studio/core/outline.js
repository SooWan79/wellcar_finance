// 텍스트로 한꺼번에 넣기. AI를 쓰지 않거나 이미 정리된 업무 목록이 있을 때 씁니다.
//
//   부문 계획 취합 | @경영기획팀
//     제출본 접수 | #그룹웨어 | <부문 제출본(메일) | >취합 파일 | 1일 | 수작업
//       첨부 파일 내려받기
//       공유폴더에 저장
//     양식이 맞는지 판단? | 기준: 필수 칸이 모두 채워짐 | →적합: 정합성 점검, 부적합: 제출본 접수
//
// 들여쓰기 한 단계가 L4 → L5 → L6 → L7입니다. 이름 뒤에 ?를 붙이면 판단입니다.
// @주관부서 @협조:부서 @승인:부서  #시스템  <받는 자료  >만드는 자료  =함께 쓰는 자료(수정)  !종류: 문제점  →조건: 갈 곳(거기서 끝나면 →끝)
// 주기: 연 1회  대기: 회신 2주  기준: …  계기: 언제 시작하는지  끝: 언제 끝나는지  지표: …  설명: …
// 이름 자리에 ‘업무 전체’라고 적은 줄은 하위 업무가 아니라, 넣는 업무(L3) 자신의 정의입니다. 예) 업무 전체 | @경영기획팀 | 계기: 9월에 전략이 정리되면 | 끝: 승인본을 배포하면
// [3,7]은 근거가 된 답변 번호이고, 적지 않으면 상위와 같습니다. []는 근거가 없다는 뜻입니다(인터뷰와 함께 넣을 때만 씀).

import { MODES, ISSUE_KINDS } from './schema.js';
import { norm } from './views.js';
import { say } from './words.js';

const names = (s) => s.split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean);
const withNote = (s) => { const m = s.match(/^(.*?)\s*\(([^()]*)\)$/); return m && m[1] ? [m[1], m[2]] : [s, '']; };
const WHOLE = '업무 전체';
const FIELDS = { 주기: 'freq', 대기: 'wait', 기준: 'rule', 설명: 'detail', 계기: 'trigger', 끝: 'finish', 지표: 'measure' };
const TIME = /^약?\s*[\d.~\-]+\s*(분|시간|일|주|개월|달|영업일)(\s*(이내|정도|내외))?$/;

export function parseOutline(text, { base = '', levels = 4 } = {}) {
  const lines = [], problems = [], stack = [], byName = new Map(), jumps = [];
  const count = {};
  const rows = String(text || '').replace(/\t/g, '  ').split('\n');
  rows.forEach((raw, i) => {
    if (!raw.trim() || raw.trim().startsWith('//')) return;
    const indent = raw.length - raw.trimStart().length;
    while (stack.length && stack.at(-1).indent >= indent) stack.pop();
    const [head, ...parts] = raw.trim().replace(/^([-*•]|\d+[.)])\s+/, '').split(/\s*\|\s*/);
    if (!base && norm(head) === norm(WHOLE)) {
      const unit = { t: 'whole' }, extra = [];
      read(parts, unit, extra, i);
      if (extra.length) problems.push(`${i + 1}번째 줄: ‘${WHOLE}’에는 자료, 문제점, 순서를 적을 수 없어 뺐습니다`);
      lines.push(unit);
      return;
    }
    const parent = stack.at(-1), prefix = parent ? parent.k : base;
    const depth = (prefix ? prefix.split('.').length : 0) + 1;
    if (depth > levels) { problems.push(`${i + 1}번째 줄: L7보다 깊어 넣지 못했습니다 (${head})`); return; }
    count[prefix] = (count[prefix] || 0) + 1;
    const k = prefix ? `${prefix}.${count[prefix]}` : `${count[prefix]}`;
    const decision = /\?$/.test(head);
    const unit = { t: 'unit', k, name: head.replace(/\?$/, '').trim(), ...(decision ? { kind: 'decision' } : {}) };
    if (!unit.name) { problems.push(`${i + 1}번째 줄: 이름이 없습니다`); return; }
    const extra = [];
    read(parts, unit, extra, i);
    unit.ev ??= parent?.ev;
    stack.push({ indent, k, ev: unit.ev });
    const same = byName.get(norm(unit.name));
    if (same) same.push({ k, row: i, name: unit.name }); else byName.set(norm(unit.name), [{ k, row: i, name: unit.name }]);
    lines.push(unit, ...extra.filter((x) => x.t !== 'jump').map((x) => ({ ...x, ev: unit.ev })));
    jumps.push(...extra.filter((x) => x.t === 'jump'));
  });

  // 이름 뒤에 |로 나눠 적은 것들
  function read(parts, unit, extra, i) {
    const k = unit.k;
    for (const p of parts.map((x) => x.trim()).filter(Boolean)) {
      const mark = p[0], body = p.slice(1).trim(), field = p.match(/^([가-힣]{1,2})\s*:\s*(.*)$/);
      if (mark === '@') { const m = body.match(/^(협조|승인)\s*:\s*(.*)$/); if (m) unit[m[1] === '협조' ? 'with' : 'sign'] = names(m[2]); else unit.org = body; }
      else if (mark === '#') unit.sys = [...(unit.sys || []), ...names(body)];
      else if (mark === '<' || mark === '>') for (const x of names(body)) { const [d, how] = withNote(x); extra.push({ t: mark === '<' ? 'in' : 'out', u: k, d, how }); }
      else if (mark === '=') for (const x of names(body)) { const [d, access] = withNote(x); extra.push({ t: 'share', u: k, d, access }); }
      else if (mark === '!') { const m = body.match(/^([^:]+):\s*(.+)$/), kind = m && ISSUE_KINDS.find((x) => norm(x) === norm(m[1])); extra.push({ t: 'issue', u: k, name: kind ? m[2] : body, kind: kind || '' }); }
      else if (/^\[[\d,\s]*\]$/.test(p)) unit.ev = names(p.slice(1, -1)).map(Number);
      else if (mark === '→' || p.startsWith('->')) for (const x of names(p.replace(/^(→|->)\s*/, ''))) { const m = x.match(/^(?:(.*?)\s*:\s*)?(.+)$/); extra.push({ t: 'jump', k, label: m[1] || '', to: m[2], row: i }); }
      else if (field && FIELDS[field[1]]) unit[FIELDS[field[1]]] = field[2];
      else if (MODES.includes(p)) unit.mode = p;
      else if (TIME.test(p)) unit.effort = p;
      else unit.detail = unit.detail ? `${unit.detail} ${p}` : p;
    }
  }

  // 갈 곳은 이름으로 찾습니다. 같은 이름이 여럿이면 가까운 묶음 안의 것을 먼저 고릅니다.
  const shared = (a, b) => { const x = a.split('.'), y = b.split('.'); let n = 0; while (n < x.length && x[n] === y[n]) n++; return n; };
  for (const j of jumps) {
    if (j.to === '끝') { lines.push({ t: 'next', from: j.k, to: 'end', label: j.label }); continue; }
    const all = byName.get(norm(j.to)) || [], pool = all.length > 1 ? all.filter((x) => x.k !== j.k) : all;
    if (!pool.length) { problems.push(say(`${j.row + 1}번째 줄: ‘${j.to}’(이)라는 업무를 찾지 못했습니다`)); continue; }
    const near = Math.max(...pool.map((x) => shared(x.k, j.k))), best = pool.filter((x) => shared(x.k, j.k) === near).sort((a, b) => Math.abs(a.row - j.row) - Math.abs(b.row - j.row));
    if (best.length > 1) problems.push(say(`${j.row + 1}번째 줄: ‘${j.to}’이(가) 둘 이상이라 가장 가까운 ${best[0].row + 1}번째 줄의 것으로 이었습니다`));
    lines.push({ t: 'next', from: j.k, to: best[0].k, label: j.label });
  }
  return { lines, problems };
}

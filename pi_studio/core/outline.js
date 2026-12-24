// 텍스트로 한꺼번에 넣기. AI를 쓰지 않거나 이미 정리된 업무 목록이 있을 때 씁니다.
//
//   부문 계획 취합 | @경영기획팀
//     제출본 접수 | #그룹웨어 | <부문 제출본(메일) | >취합 파일 | 1일 | 수작업
//       첨부 파일 내려받기
//       공유폴더에 저장
//     양식이 맞는지 판단? | 기준: 필수 칸이 모두 채워짐 | →적합: 정합성 점검, 부적합: 제출본 접수
//
// 들여쓰기 한 단계가 L4 → L5 → L6 → L7입니다. 이름 뒤에 ?를 붙이면 판단입니다.
// @주관부서 @협조:부서  #시스템  <받는 자료  >만드는 자료  =함께 쓰는 자료(수정)  !종류: 문제점  주기: 연 1회  기준: …  →조건: 갈 곳
// [3,7]은 근거가 된 답변 번호이고, 적지 않으면 상위와 같습니다. []는 근거가 없다는 뜻입니다(인터뷰와 함께 넣을 때만 씀).

import { MODES, ISSUE_KINDS } from './schema.js';
import { norm } from './views.js';

const names = (s) => s.split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean);
const withNote = (s) => { const m = s.match(/^(.*?)\s*\(([^()]*)\)$/); return m && m[1] ? [m[1], m[2]] : [s, '']; };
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
    const parent = stack.at(-1), prefix = parent ? parent.k : base;
    const depth = (prefix ? prefix.split('.').length : 0) + 1;
    if (depth > levels) { problems.push(`${i + 1}번째 줄: L7보다 깊어 넣지 못했습니다 (${head})`); return; }
    count[prefix] = (count[prefix] || 0) + 1;
    const k = prefix ? `${prefix}.${count[prefix]}` : `${count[prefix]}`;
    const decision = /\?$/.test(head);
    const unit = { t: 'unit', k, name: head.replace(/\?$/, '').trim(), ...(decision ? { kind: 'decision' } : {}) };
    if (!unit.name) { problems.push(`${i + 1}번째 줄: 이름이 없습니다`); return; }
    const extra = [];
    for (const p of parts.map((x) => x.trim()).filter(Boolean)) {
      const mark = p[0], body = p.slice(1).trim();
      if (mark === '@') { const m = body.match(/^협조\s*:\s*(.*)$/); if (m) unit.with = names(m[1]); else unit.org = body; }
      else if (mark === '#') unit.sys = [...(unit.sys || []), ...names(body)];
      else if (mark === '<' || mark === '>') for (const x of names(body)) { const [d, how] = withNote(x); extra.push({ t: mark === '<' ? 'in' : 'out', u: k, d, how }); }
      else if (mark === '=') for (const x of names(body)) { const [d, access] = withNote(x); extra.push({ t: 'share', u: k, d, access }); }
      else if (mark === '!') { const m = body.match(/^([^:]+):\s*(.+)$/), kind = m && ISSUE_KINDS.find((x) => norm(x) === norm(m[1])); extra.push({ t: 'issue', u: k, name: kind ? m[2] : body, kind: kind || '' }); }
      else if (/^\[[\d,\s]*\]$/.test(p)) unit.ev = names(p.slice(1, -1)).map(Number);
      else if (mark === '→' || p.startsWith('->')) for (const x of names(p.replace(/^(→|->)\s*/, ''))) { const m = x.match(/^(?:(.*?)\s*:\s*)?(.+)$/); jumps.push({ k, label: m[1] || '', to: m[2], row: i + 1 }); }
      else if (/^주기\s*:/.test(p)) unit.freq = p.replace(/^주기\s*:\s*/, '');
      else if (/^기준\s*:/.test(p)) unit.rule = p.replace(/^기준\s*:\s*/, '');
      else if (/^설명\s*:/.test(p)) unit.detail = p.replace(/^설명\s*:\s*/, '');
      else if (MODES.includes(p)) unit.mode = p;
      else if (TIME.test(p)) unit.effort = p;
      else unit.detail = unit.detail ? `${unit.detail} ${p}` : p;
    }
    unit.ev ??= parent?.ev;
    stack.push({ indent, k, ev: unit.ev });
    byName.set(norm(unit.name), k);
    lines.push(unit, ...extra.map((x) => ({ ...x, ev: unit.ev })));
  });

  for (const j of jumps) {
    const to = byName.get(norm(j.to));
    if (to) lines.push({ t: 'next', from: j.k, to, label: j.label });
    else problems.push(`${j.row}번째 줄: ‘${j.to}’(이)라는 업무를 찾지 못했습니다`);
  }
  return { lines, problems, byName };
}

// 지금 있는 분해를 같은 글 형식으로 내보냅니다(고쳐서 다시 넣거나 메모로 쓰기).
export function toOutline(rows) {
  return rows.map((r) => `${'  '.repeat(r.depth)}${r.name}${r.kind === 'decision' ? '?' : ''}${r.parts.map((p) => ` | ${p}`).join('')}`).join('\n');
}

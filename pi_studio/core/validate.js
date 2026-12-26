// 검증 규칙. 그래프를 훑어 끊긴 흐름, 출처 없는 Input, 담당자 누락 같은 문제를 찾습니다.
// 심각도: error = 승인할 수 없음, warn = 확인 필요, info = 참고
import { GOALS } from './schema.js';
import { kidIds, kidsOf, underIds, parentOf, processOf, atLevel, orgOf, usesOf, isShared, itemsOf, norm, commentsOf, waiversOf, systemsOf, dataUnder } from './views.js';
import { flowOf, siblingLinks, reaches, handedOver } from './flow.js';
import { answersOf } from './interview.js';
import { say } from './words.js';

const VAGUE = /^(기타|업무|처리|관리|진행|확인|검토|작업|준비|정리|등|기타\s*업무)$/;
const n = (g, id) => g.node(id)?.name || '';

const few = (list) => `${list.slice(0, 5).map((x) => `‘${x.name}’`).join(', ')}${list.length > 5 ? ' 등' : ''}`;

// ask: 현업에게 되물을 때 쓰는 질문
export const RULES = {
  F1: { level: 'error', group: '흐름', title: '흐름이 끊긴 업무', fix: '앞이나 뒤 업무와 이어 주세요.', ask: (f) => `‘${f.name}’은(는) 어떤 일이 끝난 뒤에 시작하고, 끝나면 다음에 무엇을 하시나요?` },
  F2: { level: 'error', group: '흐름', title: '갈래가 하나뿐인 판단', fix: '다른 결과가 나왔을 때 어디로 가는지 이어 주세요.', ask: (f) => `‘${f.name}’에서 통과하지 못하면 어떻게 하시나요? 누구에게 돌아가나요?` },
  F3: { level: 'warn', group: '흐름', title: '조건이 적히지 않은 갈래', fix: '화살표에 ‘적합’, ‘반려’ 같은 조건을 적어 주세요.', ask: (f) => `‘${f.name}’의 결과는 어떤 경우들로 나뉘나요?` },
  F4: { level: 'error', group: '흐름', title: '빠져나올 수 없는 되돌이', fix: '되돌이가 끝나고 다음으로 넘어가는 화살표를 이어 주세요.', ask: (f) => `‘${f.name}’ 부근에서 반복되는 일은 언제 끝나고 다음으로 넘어가나요?` },
  F5: { level: 'warn', group: '흐름', title: '기준이 적히지 않은 판단', fix: '무엇을 보고 정하는지 ‘기준·규칙’에 적어 주세요.', ask: (f) => `‘${f.name}’은(는) 무엇을 보고 정하시나요? 숫자나 정해진 기준이 있으면 알려 주세요.` },
  F6: { level: 'warn', group: '흐름', title: '승인되지 않았을 때 갈 곳이 없는 승인', fix: '반려나 부결이 나오면 어디로 돌아가는지 판단이나 화살표로 이어 주세요.', ask: (f) => `‘${f.name}’에서 승인되지 않으면 어떻게 하시나요? 누구에게 돌아가나요?` },
  R1: { level: 'error', group: '담당', title: '담당 부서가 없는 업무', fix: '이 업무를 맡은 부서를 정해 주세요.', ask: (f) => `‘${f.name}’은(는) 어느 부서의 누가 하시나요?` },
  R2: { level: 'warn', group: '담당', title: '맡은 부서가 확인하지 않은 업무', fix: '그 부서를 인터뷰하거나 검토에 초대해 확인을 받으세요.', ask: (f) => `‘${f.org}’이(가) 맡은 ${few([f, ...(f.also || [])])}은(는) 누구에게 여쭤보면 정확할까요? 성함이나 직책을 알려 주세요.` },
  D1: { level: 'error', group: '데이터', title: '출처를 모르는 Input', fix: '이 데이터를 만드는 업무의 Output으로 잇거나, 분석 범위 밖에서 받는 자료로 표시하세요.', ask: (f) => `‘${f.name}’은(는) 어디에서 받으시나요? 부서, 시스템, 외부 기관 가운데 어디인지 알려 주세요.` },
  D2: { level: 'warn', group: '데이터', title: '쓰는 곳이 없는 Output', fix: '받아 쓰는 업무의 Input으로 잇거나, 최종 산출물로 표시하세요.', ask: (f) => `‘${f.name}’은(는) 완성한 뒤 누구에게 보내고, 어디에 쓰이나요?` },
  D3: { level: 'warn', group: '데이터', title: '이름이 비슷한 데이터', fix: '같은 데이터라면 하나로 합치고, 다르다면 이름을 구별되게 바꿔 주세요.', ask: (f) => `${f.also.map((x) => `‘${x.name}’`).join(', ')}은(는) ‘${f.name}’과(와) 같은 자료인가요?` },
  D4: { level: 'warn', group: '데이터', title: '여러 곳에서 만드는 데이터', fix: '원본을 만드는 곳이 어디인지 정해 주세요. 같은 내용을 두 번 입력하고 있을 수 있습니다.', ask: (f) => `‘${f.name}’은(는) 어느 쪽 것을 원본으로 보시나요?` },
  D5: { level: 'warn', group: '데이터', title: '책임이나 원본이 정해지지 않은 공유 데이터', fix: '책임 부서와 원본 위치를 정해 주세요.', ask: (f) => `여러 곳에서 함께 쓰는 ‘${f.name}’은(는) 어느 부서가 관리하고, 원본은 어디에 있나요?` },
  D6: { level: 'warn', group: '데이터', title: 'Input·Output이 없는 태스크', fix: '무엇을 보고 무엇을 만드는 일인지 적어 주세요.', ask: (f) => `‘${f.name}’을(를) 할 때 무엇을 보고, 끝나면 무엇이 만들어지나요?` },
  D7: { level: 'warn', group: '데이터', title: '만들어지기 전에 쓰는 데이터', fix: '업무 순서가 맞는지, 지난번 자료를 쓰는 것인지 확인하세요.', ask: (f) => `‘${f.name}’은(는) 이번에 만든 것을 쓰시나요, 지난번 것을 쓰시나요?` },
  D8: { level: 'warn', group: '데이터', title: '다른 부서로 넘어가는데 넘기는 자료가 없는 업무', fix: '무엇을 넘기는지 앞 업무의 Output과 뒤 업무의 Input으로 적어 주세요. 말로만 전한다면 ‘구두 전달’ 자료로 적으세요.', ask: (f) => `‘${f.name}’이(가) 끝나면 ${few(f.also)} 쪽에는 무엇을 어떻게 넘기시나요?` },
  C1: { level: 'warn', group: '통제', title: '승인 기록이 남는 곳이 없는 승인', fix: '승인한 문서나 결재 시스템을 적어 주세요.', ask: (f) => `‘${f.name}’을(를) 했다는 기록은 어디에 남나요?` },
  C2: { level: 'warn', group: '통제', title: '만든 부서가 스스로 승인하는 업무', fix: '만드는 사람과 승인하는 사람이 다른지 확인하고, 승인하는 부서를 따로 적어 주세요.', ask: (f) => `‘${f.name}’은(는) 자료를 만든 분과 다른 분이 하시나요? 어느 부서의 누가 하시나요?` },
  S1: { level: 'warn', group: '분해', title: '이름이 같은 업무', fix: '같은 일이면 하나로 합치고, 다르면 이름을 구별해 주세요.', ask: null },
  S2: { level: 'info', group: '분해', title: '하위가 하나뿐인 업무', fix: '더 나눌 일이 있는지 보거나 한 단계를 줄이세요.', ask: (f) => `‘${f.name}’ 안에서 하는 일을 순서대로 조금 더 나눠 말씀해 주시겠어요?` },
  S3: { level: 'warn', group: '분해', title: '스텝(L7)까지 나누지 않은 업무', fix: '화면을 열고, 붙여 넣고, 판단하는 수준까지 나눠 주세요.', ask: (f) => `‘${f.name}’을(를) 처음부터 끝까지 어떤 순서로 하시나요? 여는 파일이나 화면까지 말씀해 주세요.` },
  S4: { level: 'info', group: '분해', title: '하위가 너무 많은 업무', fix: '아홉 개가 넘으면 중간 묶음을 두는 편이 읽기 쉽습니다.', ask: null },
  S5: { level: 'warn', group: '분해', title: '뜻이 넓은 업무 이름', fix: '‘무엇을 어떻게 한다’가 드러나는 이름으로 바꿔 주세요.', ask: (f) => `‘${f.name}’은(는) 구체적으로 무엇을 하는 일인가요?` },
  N1: { level: 'warn', group: '목적', title: '목적에 필요한 칸이 빈 업무', fix: '프로젝트 목적에 꼭 필요한 정보입니다. 현업에게 확인해 채워 주세요.', ask: (f) => (f.also?.length ? `‘${f.name}’의 ${few(f.also)}은(는) 각각 ${f.missing.join(', ')}이(가) 어떻게 되나요?` : `‘${f.name}’의 ${f.missing.join(', ')}을(를) 알려 주세요.`) },
  N2: { level: 'warn', group: '목적', title: '목적에 필요한 칸이 빈 데이터', fix: '프로젝트 목적에 꼭 필요한 정보입니다. 현업에게 확인해 채워 주세요.', ask: (f) => `‘${f.name}’의 ${f.missing.join(', ')}을(를) 알려 주세요.` },
  E1: { level: 'warn', group: '근거', title: '확인하지 않은 AI 추정', fix: '인터뷰에 나오지 않은 내용입니다. 맞는지 확인하거나 고쳐 주세요.', ask: (f) => (f.also?.length ? `‘${f.name}’을(를) 할 때 ${few(f.also)}도 하시나요? 실제와 다르면 어떻게 하시는지 알려 주세요.` : `‘${f.name}’은(는) 말씀 중에 직접 나오지 않아 추정한 내용입니다. 실제로 이렇게 하시나요?`) },
  E2: { level: 'error', group: '근거', title: '풀리지 않은 수정 요청', fix: '요청 내용을 반영한 뒤 ‘고쳤습니다’를 누르세요.', ask: null },
};
for (const r of Object.values(RULES)) if (r.ask) { const ask = r.ask; r.ask = (f) => say(ask(f)); }
export const LEVEL_NAME = { error: '오류', warn: '확인 필요', info: '참고' };

const NEED_NAME = { effort: '걸리는 시간', freq: '주기나 건수', mode: '처리 방식(수작업·반자동·자동)', system: '사용 시스템', items: '항목', owner: '책임 부서', storage: '원본 위치' };

// 이름으로 본 승인하는 일. ‘승인 요청’, ‘승인본 배포’는 아닙니다.
const APPROVES = /(승인|결재|의결|재가)(\s*(받기|하기))?$/;
const isFar = (g, id) => ['회의체', '외부'].includes(orgOf(g, id)?.node.kind); // 화면 조작까지 들여다보지 않는 곳

// 이 업무에 대해 답했거나 확인한 부서
function heardFrom(g, p) {
  const out = new Set(), dept = (who) => norm(/\(([^()]+)\)\s*$/.exec(who || '')?.[1]);
  for (const v of g.from(p, 'ABOUT')) {
    if (v.t !== 'Interview') continue;
    const said = answersOf(g, v.id).filter((a) => a.answeredAt && a.body);
    if (said.length) out.add(norm(v.dept));
    for (const a of said) out.add(dept(a.author));
  }
  for (const id of underIds(g, p)) { const u = g.node(id); out.add(dept(u.author)); out.add(dept(u.checkedBy)); }
  out.delete('');
  return out;
}

function scan(g) {
  const found = [];
  const add = (rule, id, text, more = {}) => found.push({ key: `${rule}:${id}`, rule, level: RULES[rule].level, on: id, name: n(g, id), text: say(text), ...more });
  const units = g.all('Unit'), need = new Set(GOALS[g.node('project')?.goal]?.need || []);
  const started = new Set(g.all('Unit').filter((u) => u.level === 3 && kidIds(g, u.id).length).flatMap((u) => underIds(g, u.id)));

  for (const u of units) {
    const kids = kidsOf(g, u.id);

    // 분해
    const names = new Map();
    for (const k of kids) { const key = norm(k.name); if (names.has(key)) add('S1', k.id, `같은 묶음 안에 ‘${k.name}’이(가) 또 있습니다.`, { also: [{ id: names.get(key), name: k.name }] }); else names.set(key, k.id); }
    if (kids.length === 1 && u.level >= 3 && u.level < 7) add('S2', u.id, `하위 업무가 ‘${kids[0].name}’ 하나뿐입니다.`);
    if (kids.length > 9) add('S4', u.id, `하위 업무가 ${kids.length}개입니다.`);
    if (!started.has(u.id) || u.level < 4) continue;
    if (VAGUE.test(u.name.trim()) || u.name.trim().length < 2) add('S5', u.id, `이름만으로는 무엇을 하는지 알기 어렵습니다.`);
    if (u.kind === 'work' && u.level < 7 && !kids.length && !(u.level > 4 && isFar(g, u.id))) add('S3', u.id, `L${u.level}에서 멈췄습니다.`);

    // 흐름: 형제들 사이에 순서가 적혀 있는데 혼자 떨어져 있으면 끊긴 것
    const parent = parentOf(g, u.id);
    if (parent) {
      const links = siblingLinks(g, parent.id);
      if (parent.drawn && kidIds(g, parent.id).length > 1 && !links.some((l) => l.a === u.id || l.b === u.id)
        && !underIds(g, u.id).some((x) => g.outs(x, 'NEXT').length + g.ins(x, 'NEXT').length)) {
        add('F1', u.id, `‘${parent.name}’ 안의 다른 업무와 순서로 이어져 있지 않습니다.`);
      }
    }
    if (u.kind === 'decision') {
      const outs = g.outs(u.id, 'NEXT');
      if (outs.length < 2) add('F2', u.id, outs.length ? `결과가 ‘${outs[0].label || n(g, outs[0].to)}’ 하나로만 이어집니다.` : '판단한 뒤 어디로 가는지 적혀 있지 않습니다.');
      const bare = outs.filter((e) => !e.label.trim());
      if (outs.length > 1 && bare.length) add('F3', u.id, `‘${n(g, bare[0].to)}’(으)로 가는 갈래에 조건이 없습니다.`);
      if (!u.rule.trim()) add('F5', u.id, '무엇을 보고 정하는지 적혀 있지 않습니다.');
    }

    // 담당
    if (u.level === 5 && !orgOf(g, u.id)) add('R1', u.id, '어느 부서가 하는 일인지 적혀 있지 않습니다.');

    // 태스크의 Input·Output
    if (u.level === 6) {
      const touched = underIds(g, u.id).some((x) => g.outs(x, 'OUTPUT').length || g.ins(x, 'INPUT').length || g.outs(x, 'SHARES').length);
      if (!touched) add('D6', u.id, '무엇을 보고 무엇을 만드는지 적혀 있지 않습니다.');
    }

    // 목적별 필수 칸. 같은 묶음의 빈 칸은 상위 업무 하나로 모아, 한 번에 물을 수 있게 합니다.
    if (u.kind === 'decision') continue;
    const any = (id, field) => underIds(g, id).some((x) => g.node(x)[field]);
    const lack = u.level === 4 ? { effort: (k) => !u.effort && !any(k.id, 'effort'), freq: (k) => !u.freq && !any(k.id, 'freq') }
      : u.level === 5 ? { mode: (k) => !u.mode && !any(k.id, 'mode'), system: (k) => !systemsOf(g, k.id).length && k.mode !== '수작업' } : {};
    const missing = [], also = new Map();
    for (const [f, empty] of Object.entries(lack)) {
      const bare = need.has(f) ? kids.filter((k) => k.kind === 'work' && empty(k)) : [];
      if (bare.length) missing.push(NEED_NAME[f]);
      for (const k of bare) also.set(k.id, { id: k.id, name: k.name });
    }
    if (missing.length) add('N1', u.id, `하위 업무 ${also.size}개에 ${missing.join(', ')}이(가) 비어 있습니다: ${[...also.values()].map((x) => x.name).join(', ')}`, { missing, also: [...also.values()] });
  }

  // 업무마다 L5로 펼쳐 봅니다
  for (const p of units.filter((u) => u.level === 3 && started.has(u.id))) {
    const flow = flowOf(g, p.id, 5), under = underIds(g, p.id);

    // 다른 부서로 넘어가는 화살표에 자료가 실려 있는지
    const bare = new Map();
    for (const e of flow.edges) {
      const a = orgOf(g, e.from)?.node, b = orgOf(g, e.to)?.node;
      if (!e.back && a && b && a !== b && !handedOver(g, flow, e.from, e.to).length) bare.set(e.from, [...(bare.get(e.from) || []), { id: e.to, name: n(g, e.to), org: b.name }]);
    }
    for (const [id, also] of bare) add('D8', id, `${also.map((x) => `${x.org}의 ‘${x.name}’`).join(', ')}(으)로 넘어가는데 주고받는 자료가 적혀 있지 않습니다.`, { also });

    // 맡은 부서의 말을 들었는지. 누가 답했는지 적힌 것이 있을 때만 봅니다
    const heard = heardFrom(g, p.id), silent = new Map();
    for (const x of under) {
      const u = g.node(x), own = u.level > 5 ? g.outs(x, 'DONE_BY').find((e) => (e.role || '주관') === '주관') : null;
      const org = u.level > 5 ? own && g.node(own.to) : u.level === 5 || (u.level === 4 && !kidIds(g, x).length) ? orgOf(g, x)?.node : null;
      if (heard.size && org?.kind === '부서' && !heard.has(norm(org.name)) && !(own && orgOf(g, atLevel(g, x, 5).id)?.node === org)) silent.set(org, [...(silent.get(org) || []), { id: x, name: u.name }]);
    }
    for (const [org, [first, ...also]] of silent) add('R2', first.id, `‘${org.name}’의 답변이나 확인이 없이 적은 내용입니다${also.length ? `. 이 부서가 맡은 다른 업무: ${also.map((x) => x.name).join(', ')}` : ''}.`, { also, org: org.name });

    // 승인: 되돌아가는 길, 기록, 직무 분리. L5와 그 안의 L6이 모두 승인이면 L5만 봅니다
    const signs = under.map((x) => g.node(x)).filter((u) => u.kind === 'work' && [5, 6].includes(u.level) && (APPROVES.test(u.name.trim()) || g.outs(u.id, 'DONE_BY').some((e) => e.role === '승인')));
    for (const u of signs.filter((x) => !signs.includes(parentOf(g, x.id)))) {
      const mine = new Set(underIds(g, u.id)), sees = u.level === 5 ? flow : flowOf(g, p.id, 6), outs = sees.edges.filter((e) => e.from === u.id);
      const parts = [...mine].some((x) => g.node(x).kind === 'decision' || g.outs(x, 'NEXT').filter((e) => !mine.has(e.to)).length > 1);
      if (APPROVES.test(u.name.trim()) && !parts && !outs.some((e) => e.back || g.node(e.to).kind === 'decision')) add('F6', u.id, '승인되는 경우만 적혀 있습니다.');
      if (g.node('project')?.goal !== 'control') continue;
      if (![...mine].some((x) => g.outs(x, 'OUTPUT').length || g.outs(x, 'USES').length || g.outs(x, 'SHARES').some((e) => e.access === '수정'))) add('C1', u.id, '승인 결과 문서도, 결재에 쓰는 시스템도 적혀 있지 않습니다.');
      const by = g.outs(u.id, 'DONE_BY').filter((e) => e.role === '승인').map((e) => e.to), signers = by.length ? by : [orgOf(g, u.id)?.node.id];
      const took = [...mine].flatMap((x) => g.ins(x, 'INPUT').map((e) => e.from)).flatMap((d) => usesOf(g, d).makers).filter((x) => !mine.has(x));
      const makers = new Set((took.length ? took : by.length ? [u.id] : sees.edges.filter((e) => e.to === u.id && !e.back).map((e) => e.from)).map((x) => orgOf(g, x)?.node.id));
      const same = signers.find((o) => o && makers.has(o));
      if (same) add('C2', u.id, `승인하는 ‘${n(g, same)}’이(가) 그 자료를 만든 부서이기도 합니다.`);
    }

    // 되돌이에서 빠져나올 수 있는지
    const stuck = flow.endless && flow.ends.find((c) => g.node(c).kind === 'work' || g.outs(c, 'NEXT').length > 1); // 갈래가 모자란 판단은 F2가 알립니다
    if (stuck) add('F4', stuck, '되돌아가기만 하고 끝나는 길이 없습니다.');
  }

  // 데이터
  const datas = g.all('Data');
  for (const d of datas) {
    const { makers, users, sharers } = usesOf(g, d.id);
    if (users.length && !makers.length && !d.isExternal) add('D1', d.id, `‘${n(g, users[0])}’에서 쓰는데 어디서 오는지 적혀 있지 않습니다.`);
    if (makers.length && !users.length && !sharers.length && !d.isFinal) add('D2', d.id, `‘${n(g, makers[0])}’에서 만들지만 받아 쓰는 곳이 없습니다.`);
    // 받아서 고쳐 돌려놓는 곳은 새로 만드는 곳으로 세지 않습니다. 업무(L5) 안에서 이 자료를 처음 다루는 태스크가 받아서 시작하는지 봅니다
    const homes = [...new Set(makers.map((u) => atLevel(g, u, 5)?.id || u))].filter((h) => !users.includes(underIds(g, h).find((x) => makers.includes(x) || users.includes(x))));
    if (homes.length > 1) add('D4', d.id, `${homes.length}곳(${homes.slice(0, 3).map((h) => `‘${n(g, h)}’`).join(', ')})에서 만듭니다.`);
    const owner = g.outs(d.id, 'OWNED_BY').length > 0, stored = g.outs(d.id, 'STORED_IN').length > 0;
    if (isShared(g, d.id) && (!owner || !stored)) add('D5', d.id, `${[!owner && '책임 부서', !stored && '원본 위치'].filter(Boolean).join('와 ')}가 적혀 있지 않습니다.`);
    const missing = [];
    if (need.has('items') && !itemsOf(d).length) missing.push(NEED_NAME.items);
    if (need.has('owner') && !owner && !isShared(g, d.id)) missing.push(NEED_NAME.owner);
    if (need.has('storage') && !stored && !isShared(g, d.id)) missing.push(NEED_NAME.storage);
    if (missing.length) add('N2', d.id, `${missing.join(', ')}이(가) 비어 있습니다.`, { missing });

    // 만들기 전에 쓰는지. 한 업무(L5)에서 처음 만드는 것만 봅니다
    if (homes.length === 1 && users.length) {
      const p = processOf(g, homes[0]), made = atLevel(g, homes[0], 5);
      if (p && made) {
        const flow = flowOf(g, p.id, 5);
        for (const u of users) {
          const used = atLevel(g, u, 5);
          if (!used || used.id === made.id || processOf(g, u)?.id !== p.id) continue;
          if (reaches(flow, used.id, made.id) && !reaches(flow, made.id, used.id)) { add('D7', d.id, `‘${used.name}’에서 쓰지만 그 뒤인 ‘${made.name}’에서 만들어집니다.`); break; }
        }
      }
    }
  }
  for (const [a, b] of similarPairs(datas)) add('D3', a.id, `‘${b.name}’과(와) 이름이 비슷합니다.`, { also: [{ id: b.id, name: b.name }] });

  // 근거
  const guessed = new Map(); // L5 → 그 안에서 추정한 태스크·스텝
  for (const x of [...units.filter((u) => started.has(u.id)), ...datas]) {
    if (x.inferred && x.status === 'draft') {
      const home = x.t === 'Unit' && x.level > 5 ? atLevel(g, x.id, 5) : null;
      if (home && !(home.inferred && home.status === 'draft')) guessed.set(home.id, [...(guessed.get(home.id) || []), { id: x.id, name: x.name }]);
      else if (!home) add('E1', x.id, '인터뷰 답변에 나오지 않은 내용입니다.');
    }
    const open = commentsOf(g, x.id).filter((c) => c.kind === 'fix' && !c.done);
    if (open.length) add('E2', x.id, `${open[0].author}: ${open[0].body}`, { count: open.length });
  }
  for (const [id, also] of guessed) add('E1', id, `안에 추정한 내용이 ${also.length}개 있습니다: ${also.map((x) => x.name).join(', ')}`, { also });
  return found;
}

// 뜻을 바꾸지 않는 말을 덜어 낸 이름: ‘부문별 계획서’와 ‘부문 계획’은 같은 것으로 봅니다.
const core = (s) => norm(s).replace(/별/g, '').replace(/년도/g, '년').replace(/(서|표|안|자료|파일|목록|내역|현황|리스트|양식)$/, '');

const grams = (s) => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const k = s.slice(i, i + 2); m.set(k, (m.get(k) || 0) + 1); } return m; };

// 이름이 닮은 정도(0~1). 덜어 낸 이름이 같으면 1, 아니면 두 글자씩 잘라 겹치는 비율.
export function likeness(a, b) {
  const x = norm(a), y = norm(b);
  if (!x || !y) return 0;
  if (x === y || (core(a) && core(a) === core(b))) return 1;
  const p = grams(x), q = grams(y);
  let hit = 0;
  for (const [k, c] of p) hit += Math.min(c, q.get(k) || 0);
  return (2 * hit) / Math.max(1, x.length - 1 + y.length - 1);
}

// 닮은 이름의 짝. 하나씩 모두 견주면 데이터가 많을 때 느리므로, 두 글자 조각을 함께 가진 것끼리만 겹친 수를 셉니다.
const ALIKE = 0.85;
function similarPairs(list) {
  const names = list.map((d) => norm(d.name)), index = new Map(), groups = new Map(), hits = new Int32Array(names.length), pairs = [];
  names.forEach((x, j) => {
    if (!x) return;
    const near = new Set();
    for (const key of [`=${x}`, core(x) && `~${core(x)}`]) { // 이름이나 덜어 낸 이름이 같은 것
      if (!key) continue;
      const same = groups.get(key);
      if (same) { for (const i of same) near.add(i); same.push(j); } else groups.set(key, [j]);
    }
    const met = [];
    for (const [k, c] of grams(x)) {
      let at = index.get(k); // [번호, 개수, 번호, 개수 …]
      if (!at) index.set(k, (at = []));
      for (let p = 0; p < at.length; p += 2) { if (!hits[at[p]]) met.push(at[p]); hits[at[p]] += Math.min(c, at[p + 1]); }
      at.push(j, c);
    }
    for (const i of met) { if ((2 * hits[i]) / Math.max(1, x.length + names[i].length - 2) >= ALIKE) near.add(i); hits[i] = 0; }
    for (const i of near) pairs.push([i, j]);
  });
  return pairs.sort((p, q) => p[0] - q[0] || p[1] - q[1]).map(([i, j]) => [list[i], list[j]]);
}

const RANK = { error: 0, warn: 1, info: 2 };

// 모든 발견. 예외로 인정한 것은 waived에 인정한 사람과 까닭이 붙습니다.
export function check(g) {
  return g.memo('check', () => scan(g).map((f) => {
    const waived = waiversOf(g, f.on).find((w) => w.rule === f.rule) || null;
    return { ...f, waived };
  }).sort((a, b) => RANK[a.level] - RANK[b.level] || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0)));
}

export function checkUnder(g, id) {
  if (!id) return check(g);
  const ids = new Set([...underIds(g, id), ...dataUnder(g, id).map((d) => d.id)]);
  return check(g).filter((f) => ids.has(f.on));
}

export const openFindings = (g, id) => checkUnder(g, id).filter((f) => !f.waived);

// 승인을 막는 까닭: 항목 id → 이유
export function blockersOf(g) {
  return g.memo('blockers', () => {
    const m = new Map();
    for (const f of check(g)) if (f.level === 'error' && !f.waived && !m.has(f.on)) m.set(f.on, RULES[f.rule].title);
    return m;
  });
}

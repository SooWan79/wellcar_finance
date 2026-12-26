// 인터뷰: 구조적 질문과 답, 파악한 내용, 업무 나누기
import { h, cx } from '../lib/dom.js';
import { Btn, Edit, Empty, Name, Busy, Lv, grow, icon, when } from '../parts/bits.js';
import { ancestorsOf, kidIds, underIds, kidsOf, levelNames, levelCounts } from '../../core/views.js';
import { openFindings, RULES } from '../../core/validate.js';
import { freshAnswers } from '../../core/studio.js';
import { interviewsOf, answersOf, pendingOf, readCoverage, coverageOf, coverageRate, readyToSplit, stageProgress, SLOT_STATE } from '../../core/interview.js';
import { processesOf, mineFirst } from '../../core/todo.js';

const goalOf = (g) => g.node('project')?.goal || 'redesign';

// 업무(L3)를 정하고 인터뷰를 만듭니다. unit을 주면 그 업무의 인터뷰입니다.
export async function newInterview(app, unit = null) {
  const g = app.g, names = levelNames(g), known = (level) => [...new Set(g.all('Unit').filter((u) => u.level === level).map((u) => u.name))];
  const place = ['경영관리', '경영기획', '연간 사업계획 수립'];
  const up = unit ? [] : [1, 2, 3].map((l) => ({ id: `l${l}`, label: `L${l} ${names[l - 1]}`, need: true, list: known(l), place: `예: ${place[l - 1]}`, value: l < 3 && known(l).length === 1 ? known(l)[0] : '', hint: l === 3 ? '시작과 끝, 산출물이 분명한 업무 한 건을 적으세요.' : undefined }));
  const on = !!app.ai?.ok;
  const v = await app.form({
    title: unit ? `‘${g.node(unit).name}’ 인터뷰` : '업무와 인터뷰 추가', ok: '인터뷰 시작',
    fields: [...up, { id: 'person', label: '답할 분', place: '이름이나 직책' }, { id: 'dept', label: '부서', list: g.all('Org').map((o) => o.name) },
      { id: 'mode', label: '질문 방식', type: 'pick', value: on ? 'ai' : 'form', options: [['ai', 'AI가 답을 듣고 다음 질문을 고름'], ['form', '준비된 질문을 차례대로']], hint: on ? undefined : '지금은 AI가 연결되어 있지 않아 준비된 질문으로 진행합니다.' }],
  });
  if (!v) return;
  const r = await app.cmd('interview.add', { unit, path: unit ? undefined : [v.l1, v.l2, v.l3], person: v.person, dept: v.dept, mode: v.mode }, { quiet: true });
  if (!r) return;
  app.go('talk', r.result.id);
  app.run(`talk:${r.result.id}`, 'ask', { interview: r.result.id });
}

// 빈 화면에서 바로 할 수 있는 다음 일: 업무가 없으면 하나 만들고, 있으면 인터뷰로 갑니다.
export function StartHere(app) {
  if (app.locked) return null;
  const g = app.g, talk = processesOf(g).flatMap((u) => interviewsOf(g, u.id))[0];
  if (talk) return h('a', { class: 'btn main', href: app.link('talk') }, '인터뷰로 가기');
  return app.lead ? Btn({ kind: 'main', icon: 'plus', onclick: () => newInterview(app) }, '업무와 인터뷰 추가') : null;
}

export function Talk(app, id, q) {
  const g = app.g, list = mineFirst(g, processesOf(g), app.me).flatMap((u) => interviewsOf(g, u.id).map((v) => ({ v, u })));
  const now = list.find((x) => x.v.id === id) || (id ? null : list.find((x) => pendingOf(g, x.v.id).length) || list[0]);
  if (q.unit && !id && app.lead && app.asked !== location.hash) { app.asked = location.hash; queueMicrotask(() => newInterview(app, q.unit)); }
  if (!list.length) return h('main', { class: 'page' }, h('h1', null, '인터뷰'), Empty({ title: '아직 인터뷰가 없습니다.' }, h('p', null, app.lead ? '업무 하나를 정하면 순서, 담당, 시스템, 데이터, 예외를 빠짐없이 묻습니다.' : '컨설턴트가 인터뷰를 만들면 여기에 나타납니다.'), StartHere(app)));
  return h('main', { class: 'talk' },
    h('aside', { class: 'talk-list' }, app.small
      ? h('div', { class: 'row' }, h('label', { for: 'talk-pick' }, '인터뷰'), h('select', { id: 'talk-pick', class: 'field', value: now?.v.id || '', onchange: (e) => app.go('talk', e.target.value) }, list.map(({ v, u }) => h('option', { key: v.id, value: v.id }, `${u.name}${v.person ? `, ${v.person}` : ''}`))))
      : h('ul', null, list.map(({ v, u }) => { const wait = pendingOf(g, v.id).length; return h('li', { key: v.id }, h('a', { href: app.link('talk', v.id), class: cx(v.id === now?.v.id && 'on') }, h('b', null, u.name), h('small', null, [v.person, v.dept].filter(Boolean).join(', ') || '답할 분 미정'), h('small', null, [`답변 ${answersOf(g, v.id).filter((a) => a.answeredAt).length}개`, wait && `답할 질문 ${wait}개`, v.status === 'done' && '끝남'].filter(Boolean).join(', ')))); })),
    app.lead && !app.locked && Btn({ icon: 'plus', onclick: () => newInterview(app) }, '업무와 인터뷰 추가')),
    now ? [Script(app, now.v, now.u), Side(app, now.v, now.u)] : h('section', { class: 'script' }, Empty({ title: '지워졌거나 없는 인터뷰입니다.' })));
}

// ── 문답 ──
function Script(app, v, u) {
  const g = app.g, answers = answersOf(g, v.id), wait = pendingOf(g, v.id), run = app.p.runs.get(`talk:${v.id}`), work = app.p.runs.get(`work:${u.id}`);
  const others = app.p.jobs.filter((j) => (j.interview === v.id || j.unit === u.id || underIds(g, u.id).includes(j.unit)) && !(run || work));
  return h('section', { key: v.id, class: 'script' },
    h('div', { class: 'script-head' }, h('div', null, h('small', { class: 'dim' }, ancestorsOf(g, u.id).map((x) => x.name).join(' › ')), h('h1', null, u.name), h('p', { class: 'dim' }, [v.person, v.dept, v.mode === 'ai' ? 'AI가 다음 질문을 고름' : '준비된 질문'].filter(Boolean).join(', '))),
      app.lead && !app.locked && app.Menu({ id: `v-${v.id}`, title: '인터뷰 메뉴', label: icon('more') },
        h('button', { type: 'button', onclick: () => editInterview(app, v) }, '인터뷰 정보 고치기'),
        h('button', { type: 'button', onclick: () => app.cmd('interview.set', { id: v.id, props: { status: v.status === 'done' ? 'open' : 'done' } }) }, v.status === 'done' ? '다시 열기' : '인터뷰 끝내기'),
        h('button', { type: 'button', onclick: () => newInterview(app, u.id) }, '이 업무의 인터뷰 더 만들기'),
        h('button', { type: 'button', class: 'bad', onclick: async () => { if (await app.sure('인터뷰 지우기', `질문과 답 ${answers.length}개가 지워집니다. 이미 나눈 업무는 남지만 근거가 사라집니다.`) && await app.cmd('interview.del', { id: v.id })) app.go('talk'); } }, '인터뷰 지우기'))),
    work && Working(app, work),
    others.map((j) => h('div', { key: j.id, class: 'working' }, Busy(`${j.by}: ${j.text || `${j.name} 중`}${j.total ? ` (${j.done}/${j.total})` : ''}`), app.lead && Btn({ icon: 'stop', onclick: () => app.stop(j.id) }, '멈추기'))),
    h('ol', { class: 'qa' }, answers.filter((a) => a.answeredAt).map((a) => Heard(app, v, a))),
    run?.busy && h('div', { class: 'next ghost' }, Busy(run.text || '질문을 준비하는 중'), run.draft?.ack && h('p', { class: 'ack' }, run.draft.ack), run.draft?.question && h('p', { class: 'question' }, run.draft.question)),
    !run?.busy && (wait.length ? Composer(app, v, wait) : v.status === 'done' ? null : Ending(app, v, u, answers)));
}

function Heard(app, v, a) {
  const g = app.g, from = g.from(a.id, 'EVIDENCE'), s = app.keep(`heard:${a.id}`, () => ({ open: false }));
  const mine = app.lead || a.author === app.sign, edit = !app.locked && mine;
  return h('li', { key: a.id, class: cx('heard', a.kind, app.route.q.at === a.id && 'aim'), made: (el) => { if (app.route.q.at === a.id) el.scrollIntoView({ block: 'center' }); } },
    h('span', { class: 'no', 'aria-label': `${a.ord}번` }, a.ord),
    h('div', null,
      a.kind === 'doc' ? h('p', { class: 'question' }, h('span', { class: 'tag' }, '참고 자료'), a.question) : h('p', { class: 'question' }, a.kind === 'follow' && h('span', { class: 'tag' }, '보완 질문'), a.question),
      a.body ? (a.kind === 'doc' && !s.long && a.body.length > 400 ? h('p', { class: 'said' }, `${a.body.slice(0, 400)}… `, h('button', { type: 'button', class: 'linky', onclick: () => { s.long = true; app.draw(); } }, '모두 보기')) : Edit(app, { id: `answer:${a.id}`, value: a.body, area: true, can: edit, cls: 'said', label: '답', save: (body) => app.cmd('answer.set', { id: a.id, body, was: { body: a.body } }) }))
        : h('p', { class: 'said dim' }, '모른다고 하셔서 다른 분께 확인하기로 했습니다.'),
      h('p', { class: 'heard-foot' }, h('span', null, `${a.author || v.person || '현업'}, ${when(a.answeredAt)}`), a.kind !== 'doc' && a.body && !a.used && kidIds(g, g.to(v.id, 'ABOUT')[0].id).length ? h('span', { class: 'tag' }, '아직 반영 전') : null,
        from.length ? h('button', { type: 'button', class: 'linky', 'aria-expanded': String(s.open), onclick: () => { s.open = !s.open; app.draw(); } }, `이 답에서 나온 항목 ${from.length}개`) : null),
      a.ack && h('p', { class: 'ack' }, a.ack),
      s.open && h('ul', { class: 'from' }, from.slice(0, 60).map((n) => h('li', { key: n.id }, n.t === 'Unit' ? h('a', { href: app.link('map', n.id) }, Lv(n.level), ' ', Name({ g, node: n })) : n.t === 'Data' ? h('a', { href: app.link('data', n.id) }, h('span', { class: 'lv' }, '데이터'), ' ', Name({ g, node: n })) : h('span', null, h('span', { class: 'lv' }, '문제점'), ' ', n.name))))));
}

function Composer(app, v, wait) {
  const a = wait[0], s = app.keep(`say:${a.id}`, () => ({ text: '' })), last = answersOf(app.g, v.id).filter((x) => x.answeredAt).at(-1), sample = app.p.runs.get(`sample:${a.id}`);
  let hints = [];
  try { hints = JSON.parse(a.hints || '[]'); } catch { /* 보기 없이 */ }
  const send = async (skip) => {
    if (!skip && !s.text.trim()) { s.miss = true; app.draw(); document.getElementById(`say-${a.id}`)?.focus(); return; }
    const r = await app.run(`talk:${v.id}`, 'answer', { interview: v.id, answerId: a.id, body: s.text, skip });
    if (r) app.memory.delete(`say:${a.id}`);
  };
  const example = async () => { const r = await app.run(`sample:${a.id}`, 'sample', { interview: v.id, answerId: a.id }); if (r?.result?.text) { s.text = r.result.text; app.draw(); } };
  return h('div', { key: a.id, class: 'next', made: (el) => { if (last && !app.route.q.at) el.scrollIntoView({ block: 'end' }); } },
    h('p', { class: 'question', id: `ask-${a.id}` }, a.kind === 'follow' && h('span', { class: 'tag' }, '보완 질문'), a.question),
    a.why && h('p', { class: 'why' }, a.why),
    app.locked ? null : [
      h('textarea', { key: 'box', id: `say-${a.id}`, class: 'field', rows: 5, 'aria-labelledby': `ask-${a.id}`, 'aria-invalid': s.miss ? 'true' : undefined, 'aria-describedby': s.miss ? `miss-${a.id}` : undefined, placeholder: '평소에 하시는 대로 편하게 적어 주세요.', value: sample ? sample.out : s.text, disabled: !!sample, autofocus: !app.small, made: grow, drawn: grow, oninput: (e) => { s.text = e.target.value; grow(e.target); if (s.miss) { s.miss = false; app.draw(); } }, onkeydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(false); } }),
      s.miss ? h('p', { key: 'miss', id: `miss-${a.id}`, class: 'form-error', role: 'alert' }, '답을 적어 주세요. 모르시면 아래 ‘잘 모릅니다’를 누르시면 됩니다.') : null,
      hints.length ? h('div', { key: 'hints', class: 'hints' }, h('span', { class: 'dim' }, '이렇게 답할 수 있습니다'), hints.map((x) => h('button', { key: x, type: 'button', class: 'hint', onclick: () => { s.text = s.text ? `${s.text.trimEnd()} ${x}` : x; app.draw(); } }, x))) : null,
      h('div', { key: 'end', class: 'next-end' }, Btn({ kind: 'main', icon: 'send', onclick: () => send(false), disabled: !!sample }, '답하기'), Btn({ onclick: () => send(true), disabled: !!sample }, '잘 모릅니다. 다른 분께 확인'),
        app.ai?.ok && app.lead && Btn({ kind: 'bare', onclick: example, disabled: !!sample }, sample ? '예시 답을 쓰는 중' : '예시 답 만들기'), !app.small && h('small', { class: 'dim' }, 'Ctrl+Enter로 보내기')),
      wait.length > 1 && h('details', { key: 'rest', class: 'rest' }, h('summary', null, `이어서 여쭐 질문 ${wait.length - 1}개`), h('ol', null, wait.slice(1).map((x) => h('li', { key: x.id }, x.question)))),
    ]);
}

function Ending(app, v, u, answers) {
  const g = app.g, split = kidIds(g, u.id).length > 0, rate = coverageRate(goalOf(g), readCoverage(v)), start = () => app.run(`talk:${v.id}`, 'ask', { interview: v.id });
  if (app.locked) return null;
  if (!answers.length) return h('div', { class: 'next' }, h('p', { class: 'question' }, '인터뷰를 시작할 준비가 됐습니다.'), h('p', { class: 'why' }, '업무의 목적부터 순서, 담당, 시스템, 데이터, 예외와 문제점까지 차례로 여쭙니다. 중간에 나가도 이어서 할 수 있습니다.'), Btn({ kind: 'main', onclick: start }, '첫 질문 받기'));
  if (split) return null;
  const all = rate >= 0.99 || v.stage === 'done';
  return h('div', { class: 'next' }, h('p', { class: 'question' }, all ? '필요한 내용을 모두 여쭸습니다.' : '다음 질문이 아직 없습니다.'),
    h('p', { class: 'why' }, app.lead ? '업무를 나누면 답변마다 근거를 달아 L4~L7 초안을 만듭니다.' : '컨설턴트가 업무를 나누면, 맞게 정리됐는지 확인을 부탁드립니다.'),
    h('div', { class: 'next-end' }, app.lead && SplitButton(app, u), !all && Btn({ onclick: start }, '질문 더 받기')));
}

async function editInterview(app, v) {
  const r = await app.form({ title: '인터뷰 정보', fields: [{ id: 'title', label: '제목', value: v.title }, { id: 'person', label: '답할 분', value: v.person }, { id: 'dept', label: '부서', value: v.dept }, { id: 'mode', label: '질문 방식', type: 'pick', value: v.mode, options: [['ai', 'AI가 답을 듣고 다음 질문을 고름'], ['form', '준비된 질문을 차례대로']] }] });
  if (r) app.cmd('interview.set', { id: v.id, props: r });
}

// ── 업무 나누기 ──
// 확인된 항목은 AI가 바꾸지 않고 의견으로 남기므로, 어디로 갔는지 알려 줍니다.
const left = (x) => (x.suggest ? ` 이미 확인된 항목은 그대로 두고 제안 ${x.suggest}건을 의견으로 남겼습니다.` : '');
const split = (app, u, restart) => app.run(`work:${u.id}`, 'split', { unit: u.id, restart }).then((r) => {
  if (!r) return;
  const x = r.result;
  app.toast(`L4~L7 ${x.unit}개와 데이터 ${x.data}개를 만들었습니다.${x.failed?.length ? ` ${x.failed.map((f) => `‘${f.name}’`).join(', ')}은(는) 나누지 못했습니다. ${x.failed[0].why}` : ''}${left(x)}`, { act: '흐름도 보기', run: () => app.go('map', u.id) });
});
function patched(app, count, x) {
  const same = !['unit', 'data', 'link', 'issue', 'set', 'drop', 'suggest'].some((k) => x[k]);
  if (x.cut) app.toast(`답이 길어 앞부분만 반영했습니다. ‘새 답변 반영하기’를 한 번 더 눌러 주세요.${left(x)}`, { bad: true });
  else app.toast(same ? `새 답변 ${count}개를 읽었습니다. 바꿀 것은 없었습니다.` : `새 답변 ${count}개를 반영했습니다.${left(x)}`);
}
const SplitButton = (app, u, kind = 'main') => Btn({ kind, icon: 'split', disabled: !app.ai?.ok || !!app.p.runs.get(`work:${u.id}`), title: app.ai?.ok ? undefined : 'AI가 연결되어 있어야 합니다', onclick: () => split(app, u, false) }, 'AI로 L7까지 나누기');

function Working(app, run) {
  const rows = run.lines.filter((l) => l.t === 'unit').slice(-9);
  return h('div', { class: 'working', role: 'status' }, h('div', { class: 'working-head' }, Busy(run.text || '준비하는 중'), Btn({ icon: 'stop', onclick: () => app.stop(run.job) }, '멈추기')),
    run.total ? h('div', { class: 'steps' }, h('div', { class: 'bar', role: 'img', 'aria-label': `${run.total}개 가운데 ${run.done}개 끝남` }, h('i', { class: 'approved', style: { 'flex-grow': run.done || 0.001 } }), h('i', { class: 'none', style: { 'flex-grow': run.total - run.done || 0.001 } })), h('small', null, `큰 단계 ${run.total}개 가운데 ${run.done}개를 스텝까지 나눔`)) : null,
    rows.length ? h('ul', { class: 'coming' }, rows.map((l) => h('li', { key: l.k, style: { 'padding-left': `${(String(l.k).split('.').length - 1) * 18}px` } }, h('span', { class: 'code' }, l.k), h('span', { class: 'name draft' }, l.name)))) : null,
    run.notes.map((t, i) => h('p', { key: i, class: 'dim' }, t)));
}

export async function addOutline(app, unit) {
  const g = app.g, u = g.node(unit), deep = 7 - u.level;
  const v = await app.form({ title: '텍스트로 넣기', wide: true, ok: '넣기', text: `‘${u.name}’ 아래에 붙입니다. 한 줄에 업무 하나, 들여쓰기 한 번에 한 단계씩 내려갑니다(${deep}단계까지).`, fields: [{ id: 'text', label: '업무 목록', type: 'area', rows: 13, need: true, place: '제출본 접수 | @경영기획팀 | #그룹웨어 | <부문 제출본(메일) | >취합 파일 | 1일\n  첨부 파일 내려받기\n  공유폴더에 저장\n양식이 맞는지? | 기준: 필수 칸이 채워짐 | →맞음: 정합성 점검, 맞지 않음: 제출본 접수\n정합성 점검' }],
    body: () => h('dl', { class: 'syntax' }, [['@부서', '담당. @협조:부서, @승인:부서도 됩니다'], ['#시스템', '쓰는 시스템이나 파일'], ['<자료  >자료  =자료', 'Input, Output, 함께 쓰는 자료'], ['이름?', '판단. →조건: 갈 곳, 끝나면 →끝'], ['!종류: 내용', '문제점'], ['1일  수작업  주기: 월 1회', '걸리는 시간, 처리 방식, 주기'], ['기준: …  대기: 회신 2일', '판단 기준, 기다리는 시간'], ...(u.level === 3 ? [['업무 전체 | 계기: … | 끝: … | 지표: …', `‘${u.name}’ 자신의 시작 계기, 끝나는 조건, 지표`]] : [])].map(([a, b]) => [h('dt', { key: a }, a), h('dd', { key: `${a}d` }, b)])) });
  if (!v) return;
  const r = await app.act('outline', { unit, text: v.text });
  if (r?.result?.problems?.length) app.form({ title: '넣지 못한 줄이 있습니다', text: '나머지는 모두 넣었습니다.', ok: '', wide: true, body: () => h('ul', { class: 'plainlist' }, r.result.problems.map((t) => h('li', { key: t }, t))) });
}

async function addDoc(app, v) {
  const r = await app.form({ title: '참고 자료 붙이기', wide: true, ok: '붙이기', text: '업무 매뉴얼, 업무분장표, 회의록처럼 글로 된 자료를 붙이면 인터뷰 답변과 함께 근거로 씁니다. 2만 자까지 읽습니다.', fields: [{ id: 'title', label: '자료 이름', place: '예: 사업계획 수립 지침(2025)' }, { id: 'file', label: '텍스트 파일에서 가져오기', type: 'file', accept: '.txt,.md,.csv,text/plain', on: async (f, value) => { if (f) { value.body = await f.text(); value.title ||= f.name.replace(/\.\w+$/, ''); app.draw(); } } }, { id: 'body', label: '내용', type: 'area', rows: 12, need: true }] });
  if (r) { const out = await app.act('doc', { interview: v.id, title: r.title, body: r.body }); if (out?.result?.cut) app.toast('2만 자가 넘어 앞부분만 붙였습니다.', { bad: true }); }
}

// ── 오른쪽: 파악한 내용과 다음 일 ──
function Side(app, v, u) {
  const g = app.g, goal = goalOf(g), cover = coverageOf(g, u.id, v.id), stages = stageProgress(goal, cover), rate = Math.round(coverageRate(goal, cover) * 100), done = kidIds(g, u.id).length > 0;
  const said = (x) => [x.note, x.by && x.by !== v.id && x.state !== 'skip' && `${g.node(x.by).person || g.node(x.by).dept || '다른 분'}의 답`].filter(Boolean);
  const list = h('div', { class: 'cover' }, stages.map((st) => h('div', { key: st.id, class: 'cover-stage' }, h('h3', null, st.name), h('ul', null, st.slots.map((x) => h('li', { key: x.id, class: x.state }, h('i', { class: cx('dot', x.state), role: 'img', 'aria-label': SLOT_STATE[x.state] }), h('span', null, x.name, said(x).map((t) => h('small', { key: t }, t)))))))));
  return h('aside', { class: 'talk-side' },
    app.lead && !app.locked && Work(app, v, u, done, goal, cover),
    app.small ? h('details', { class: 'fold' }, h('summary', null, `파악한 내용 ${rate}%`), list) : [h('h2', { key: 't' }, `파악한 내용 ${rate}%`), list]);
}

function Work(app, v, u, done, goal, cover) {
  const g = app.g, busy = !!app.p.runs.get(`work:${u.id}`), fresh = freshAnswers(g, u.id).length, c = levelCounts(g, u.id), old = new Set(interviewsOf(g, u.id).flatMap((x) => answersOf(g, x.id).map((a) => a.slot)));
  const askable = openFindings(g, u.id).filter((f) => RULES[f.rule].ask && !old.has(f.key)).length, touched = kidsOf(g, u.id).some((k) => underIds(g, k.id).some((x) => g.node(x).status !== 'draft'));
  const follow = async () => { const r = await app.act('followUps', { interview: v.id, limit: 5 }); if (r && !r.result.made) app.toast('더 물을 것이 없습니다.'); };
  const again = async () => { if (await app.form({ title: '처음부터 다시 나누기', text: '지금 나뉘어 있는 L4~L7과 거기 적힌 데이터를 비우고, 답변을 다시 읽어 나눕니다. 되돌리기로 살릴 수 있습니다.', ok: '다시 나누기', danger: true })) split(app, u, true); };
  return h('div', { class: 'work-box' }, h('h2', null, '업무 나누기'),
    done ? h('p', null, h('a', { href: app.link('map', u.id) }, `L4 ${c[4]}개, L5 ${c[5]}개, L6 ${c[6]}개, L7 ${c[7]}개`), '로 나뉘어 있습니다.')
      : h('p', { class: 'dim' }, readyToSplit(goal, cover) ? '나누기에 충분히 들었습니다.' : '순서와 담당을 더 들은 뒤에 나누면 빈칸이 줄어듭니다.'),
    h('div', { class: 'col' },
      !done && SplitButton(app, u, readyToSplit(goal, cover) ? 'main' : 'line'),
      done && fresh ? Btn({ kind: 'main', disabled: busy || !app.ai?.ok, title: app.ai?.ok ? undefined : 'AI가 연결되어 있어야 합니다', onclick: () => app.run(`work:${u.id}`, 'patch', { interview: v.id }).then((r) => r && patched(app, fresh, r.result)) }, `새 답변 ${fresh}개 반영하기`) : null,
      done && askable ? Btn({ onclick: follow, disabled: busy }, '빠진 것 보완 질문 만들기') : null,
      Btn({ onclick: () => addDoc(app, v), icon: 'doc' }, '참고 자료 붙이기'),
      Btn({ onclick: () => addOutline(app, u.id), icon: 'pen' }, '텍스트로 넣기'),
      done && !touched && app.ai?.ok ? Btn({ kind: 'bare', onclick: again, disabled: busy }, '처음부터 다시 나누기') : null),
    !app.ai?.ok && h('p', { class: 'dim small' }, 'AI가 연결되어 있지 않습니다. 답변을 보며 업무를 직접 고치거나, ‘텍스트로 넣기’로 한꺼번에 넣을 수 있습니다.'));
}

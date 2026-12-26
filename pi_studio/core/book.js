// 엑셀 정의서: 그래프에 쌓인 As-Is를 컨설팅 산출물 모양의 시트로 옮깁니다.
import { GraphError } from './graph.js';
import { GOALS, LEVELS, STATUS, COMMENT_KINDS, ANSWER_KINDS } from './schema.js';
import { kidIds, kidsOf, underIds, ancestorsOf, atLevel, processOf, codeOf, shortCode, levelNames, orgOf, dutiesOf, systemsOf, ioOf, usesOf, isShared, itemsOf, evidenceOf, interviewOf, issuesOf, commentsOf, statusOf, progressOf, levelCounts, pathOf, isReviewed } from './views.js';
import { flowOf, nearOf, handedOver } from './flow.js';
import { checkUnder, check, RULES, LEVEL_NAME } from './validate.js';
import { processesOf } from './todo.js';
import { interviewsOf } from './interview.js';
import { answersOf } from './interview.js';
import { INK } from './map.js';
import { wrap } from './text.js';
import { workbook, colName } from './xlsx.js';

// ── 서식 ──────────────────────────────────────────────────
const RULE = ['thin', INK.rule], row = { line: { bottom: RULE } }, box = { left: RULE, right: RULE, top: RULE, bottom: RULE };
const S = {
  title: { size: 18, bold: true, wrap: false, valign: 'center' }, sub: { size: 10, color: INK.ink2, wrap: false },
  head: { bold: true, color: INK.paper, fill: INK.ink, valign: 'center', line: { left: ['thin', INK.ink2], right: ['thin', INK.ink2] } }, h2: { size: 12, bold: true, wrap: false, valign: 'center' },
  text: row, dim: { ...row, color: INK.ink3 }, bold: { ...row, bold: true }, mid: { ...row, align: 'center' }, num: { ...row, align: 'right', num: 3 }, link: { ...row, color: INK.blue, link: true }, bad: { ...row, color: INK.red }, badNum: { ...row, color: INK.red, bold: true, align: 'right', num: 3 },
  key: { ...row, bold: true, color: INK.ink2 },
};
const MARK = { draft: { ...row, fill: INK.hl, align: 'center' }, checked: { ...row, bold: true, color: INK.blue, align: 'center' }, approved: { ...row, bold: true, align: 'center' }, fix: { ...row, bold: true, color: INK.red, align: 'center' } };
const c = (v, s = S.text, to) => ({ v, s, to });
const day = (iso) => { const d = new Date(iso); if (!iso || Number.isNaN(+d)) return ''; const two = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const signed = (who, at) => (who ? `${who}\n${day(at)}` : '');
const yes = (v) => c(v ? 'O' : '', S.mid);
const lines = (list) => list.filter(Boolean).join('\n');
const byCode = (g) => (a, b) => codeOf(g, a).localeCompare(codeOf(g, b), 'en', { numeric: true });

// 제목, 설명, 머리글(4행), 내용(5행부터)으로 된 표 한 장
const TOP = 4;
function table(name, title, note, cols, rows, { fix = 0, ...more } = {}) {
  return {
    name, note: more.about || note, cols: cols.map((x) => x[1]), freeze: `${colName(fix)}${TOP + 1}`, titles: `${TOP}:${TOP}`, paper: cols.reduce((n, x) => n + x[1], 0) > 170 ? 8 : 9,
    rows: [{ cells: [c(title, S.title)], h: 30 }, [c(note, S.sub)], [], { cells: cols.map((x) => c(x[0], S.head)), h: 26 }, ...(rows.length ? rows : [[c('아직 적힌 내용이 없습니다.', S.dim)]])],
    filter: rows.length ? `A${TOP}:${colName(cols.length - 1)}${TOP + rows.length}` : '', ...more,
  };
}

// ── 글로 풀기 ─────────────────────────────────────────────
// 업무를 가리키는 말. 다른 업무(L3)의 것이면 그 이름을 앞에 붙입니다.
function refOf(g, id, from) {
  const u = g.node(id), p = processOf(g, id), mine = from && processOf(g, from);
  return `${p && p.id !== id && (!mine || mine.id !== p.id) ? `[${p.name}] ` : ''}${u.level > 3 ? `${shortCode(g, id)} ` : ''}${u.name}`;
}
const sorted = (g, ids) => [...new Set(ids)].sort(byCode(g));
// 한 줄에 몇 개만: '2.1 고르기, 2.2 매기기 외 3곳'
const some = (g, ids, from, max = 3) => { const list = sorted(g, ids); return `${list.slice(0, max).map((x) => refOf(g, x, from)).join(', ')}${list.length > max ? ` 외 ${list.length - max}곳` : ''}`; };
// 여러 줄로 모두. 같은 업무(L3)끼리 모으고 그 이름은 한 번만 적습니다(home은 이름을 적지 않는 업무).
function refs(g, ids, home, tail = () => '') {
  const by = new Map();
  for (const x of sorted(g, ids)) { const p = processOf(g, x)?.id || x; by.set(p, [...(by.get(p) || []), x]); }
  return lines([...by].flatMap(([p, list]) => [p !== home && !list.includes(p) && `[${g.node(p).name}]`, ...list.map((x) => `${refOf(g, x, x)}${tail(x)}`)]));
}

// 근거가 된 답변 번호. 다른 업무(L3)의 인터뷰이거나 한 업무를 여러 분께 물었으면 누구의 인터뷰인지 적습니다.
function proofOf(g, id) {
  const by = new Map(), list = evidenceOf(g, id), about = (a) => { const v = interviewOf(g, a.id); return { v, on: v && g.to(v.id, 'ABOUT')[0]?.id }; }, procs = new Set(list.map((a) => about(a).on).filter(Boolean));
  for (const a of list) {
    if (a.kind === 'doc') { by.set(`자료 ‘${a.question}’`, null); continue; }
    const { v, on } = about(a), who = on && interviewsOf(g, on).length > 1 ? `${v.person || v.title} ` : '', key = `${procs.size > 1 && on ? `[${g.node(on).name}] ` : ''}${who}인터뷰`;
    by.set(key, new Set([...(by.get(key) || []), a.ord]));
  }
  return lines([...by].map(([k, set]) => (set ? `${k} ${[...set].sort((a, b) => a - b).join(', ')}번` : k)));
}

// Input·공유·Output 한 칸. 어디서 오고 어디로 가는지 함께 적습니다.
function ioText(g, id) {
  const io = ioOf(g, id), shared = new Set(io.shared.map((r) => r.data.id)), level = g.node(id).level;
  const up = (list) => some(g, list.map((x) => (atLevel(g, x, level) || g.node(x)).id).filter((x) => x !== id), id);
  return {
    in: lines(io.input.filter((r) => !shared.has(r.data.id)).map((r) => `${r.data.name} ← ${r.madeOutside.length ? up(r.madeOutside) : r.data.isExternal ? '분석 범위 밖' : '출처 모름'}`)),
    share: lines(io.shared.map((r) => `${r.data.name} (${r.access.some((a) => a.access === '수정') ? '수정' : '조회'})${!r.made.length && r.madeOutside.length ? ` ← ${up(r.madeOutside)}` : !r.made.length && r.data.isExternal ? ' ← 분석 범위 밖' : r.usedOutside.length ? ` → ${up(r.usedOutside)}` : ''}`)),
    out: lines(io.output.filter((r) => !shared.has(r.data.id)).map((r) => `${r.data.name} → ${r.usedOutside.length ? up(r.usedOutside) : r.data.isFinal ? '최종 산출물' : '쓰는 곳 모름'}`)),
  };
}
// 순서로 이어진 업무는 한 줄씩, 데이터로만 이어진 업무는 끝에 한 줄로 모읍니다.
function nearText(g, id, side) {
  const list = nearOf(g, id)[side], byData = list.filter((n) => !n.flow);
  return lines([...list.filter((n) => n.flow).map((n) => `${refOf(g, n.unit.id, id)}${n.label ? ` (${n.label})` : ''}${n.back ? ' [되돌아감]' : ''}`), byData.length && `데이터로 이어짐: ${some(g, byData.map((n) => n.unit.id), id)}`]);
}

const markOf = (g, id) => { const n = g.node(id), st = statusOf(g, id); return c(`${STATUS[st].name}${n.inferred && n.status === 'draft' ? '\n(AI 추정)' : ''}`, MARK[st]); };

// ── 시트 ──────────────────────────────────────────────────
function outlineSheet(g, procs) {
  const names = levelNames(g), leaves = procs.flatMap((p) => underIds(g, p.id).filter((x) => !kidIds(g, x).length));
  let before = [];
  const rows = leaves.map((id) => {
    const way = [...ancestorsOf(g, id), g.node(id)], cells = [c(codeOf(g, id), S.dim)];
    for (let l = 1; l <= 7; l++) { const u = way.find((x) => x.level === l); cells.push(u ? c(u.name, before.includes(u.id) ? S.dim : l < 7 ? S.bold : S.text) : c('')); }
    before = way.map((x) => x.id);
    return [...cells, c(orgOf(g, id)?.node.name || '정해지지 않음', orgOf(g, id) ? S.text : S.bad), markOf(g, id)];
  });
  return table('프로세스 체계', '프로세스 체계 (L1~L7)', '한 줄이 가장 아래 단위 하나입니다. 앞줄과 같은 상위 이름은 흐리게 적었습니다.', [['번호', 14], ...names.map((n, i) => [`L${i + 1} ${n}`, [14, 16, 20, 24, 26, 30, 38][i]]), ['담당 부서', 16], ['검토 상태', 12]], rows, { fix: 1 });
}

const LOOK = { 1: { bold: true, fill: INK.rule }, 2: { bold: true, fill: INK.rule }, 3: { bold: true, fill: '#e4e9ee', size: 11 }, 4: { bold: true, fill: INK.lane }, 5: { bold: true }, 6: {}, 7: { color: INK.ink2 } };
function unitSheet(g, procs) {
  const names = levelNames(g), rows = [], seen = new Set();
  const put = (u) => {
    const id = u.id, look = { ...row, ...LOOK[u.level] }, t = (v) => c(v, u.level < 5 ? { ...row, fill: LOOK[u.level].fill } : S.text), io = u.level >= 3 ? ioText(g, id) : { in: '', share: '', out: '' }, org = u.level >= 3 && orgOf(g, id), duty = dutiesOf(g, id).filter((d) => d.role !== '주관');
    rows.push({ level: Math.max(0, Math.min(u.level - 3, 7)), cells: [
      c(codeOf(g, id), { ...look, bold: false, color: INK.ink3 }), c(`L${u.level}`, { ...look, bold: false, align: 'center', color: INK.ink3 }), c(u.name, { ...look, indent: Math.max(0, u.level - 3) * 2 }),
      t(u.kind === 'decision' ? '판단' : ''), t(u.detail), t(u.trigger), t(u.finish), t(u.measure), u.level < 3 || org ? t(org ? org.node.name : '') : c('정해지지 않음', { ...S.bad, fill: LOOK[u.level].fill }), t(lines(duty.map((d) => `${d.role}: ${d.org.name}`))), t(u.level >= 3 ? systemsOf(g, id).map((s) => s.name).join(', ') : ''),
      t(u.freq), t(u.effort), t(u.wait), t(u.mode), t(u.rule), t(io.in), t(io.share), t(io.out), t(u.level >= 3 ? nearText(g, id, 'before') : ''), t(u.level >= 3 ? nearText(g, id, 'after') : ''), t(lines(issuesOf(g, id).map(({ issue }) => issue.name))), t(proofOf(g, id)),
      isReviewed(g, u) ? markOf(g, id) : t(''), t(signed(u.checkedBy, u.checkedAt)), t(signed(u.approvedBy, u.approvedAt)),
    ] });
  };
  for (const p of procs) { for (const a of ancestorsOf(g, p.id)) if (!seen.has(a.id)) { seen.add(a.id); put(a); } for (const x of underIds(g, p.id)) put(g.node(x)); }
  return table('프로세스 정의서', '프로세스 정의서', `왼쪽 위의 1~5 단추로 L3부터 L7까지 접고 펼칩니다. ${names.map((n, i) => `L${i + 1} ${n}`).slice(2).join(', ')}.`, [['번호', 13], ['단계', 6], ['업무', 44], ['종류', 7], ['설명', 38], ['시작 계기', 26], ['끝나는 조건', 26], ['지표·목표', 26], ['담당 부서', 14], ['협조·승인', 18], ['시스템', 18], ['주기·건수', 13], ['걸리는 시간', 12], ['기다리는 시간', 12], ['처리 방식', 10], ['기준·규칙', 28], ['Input (어디에서)', 36], ['공유 데이터', 26], ['Output (어디로)', 36], ['앞 업무', 30], ['다음 업무 (조건)', 30], ['문제점', 36], ['근거', 15], ['검토 상태', 12], ['현업 확인', 17], ['승인', 14]], rows, { fix: 3, about: 'L1~L7 모든 단위의 담당, 시스템, 시간, Input·공유·Output 데이터, 앞뒤 업무, 문제점, 근거, 검토 기록' });
}

const cellOf = (g, x) => (atLevel(g, x, 5) || g.node(x)).id;
function linkSheet(g, procs) {
  const mine = new Set(procs.flatMap((p) => underIds(g, p.id))), pairs = new Map();
  const at = (a, b) => { const k = `${a}>${b}`; if (!pairs.has(k)) pairs.set(k, { a, b, flow: null, data: [] }); return pairs.get(k); };
  for (const p of procs) { const flow = flowOf(g, p.id, 5); for (const e of flow.edges) Object.assign(at(e.from, e.to), { flow: e, data: handedOver(g, flow, e.from, e.to).map((d) => g.node(d).name) }); }
  for (const d of g.all('Data')) { const { makers, users } = usesOf(g, d.id); for (const a of new Set(makers.map((x) => cellOf(g, x)))) for (const b of new Set(users.map((x) => cellOf(g, x)))) if (a !== b && (mine.has(a) || mine.has(b)) && !at(a, b).data.includes(d.name)) at(a, b).data.push(d.name); }
  const side = (id) => [c(processOf(g, id)?.name || ''), c(refOf(g, id, id), S.bold), c(orgOf(g, id)?.node.name || '')], cmp = byCode(g);
  const rows = [...pairs.values()].sort((x, y) => cmp(x.a, y.a) || cmp(x.b, y.b)).map(({ a, b, flow, data }) => { const x = orgOf(g, a)?.node.id, y = orgOf(g, b)?.node.id; return [...side(a), ...side(b), c(flow ? (flow.back ? '되돌아감' : '이어짐') : '데이터만', flow?.back ? S.bad : S.text), c(flow?.label || ''), c(data.join(', ')), yes(x && y && x !== y), c(flow && !flow.back && x && y && x !== y && !data.length ? '부서가 바뀌는데 넘기는 데이터가 적혀 있지 않음' : '', S.bad)]; });
  return table('업무 연결', '업무 연결 (액티비티 사이)', '순서로 이어지거나 데이터를 주고받는 업무의 짝입니다.', [['보내는 쪽 업무(L3)', 22], ['보내는 업무', 32], ['부서', 14], ['받는 쪽 업무(L3)', 22], ['받는 업무', 32], ['부서', 14], ['순서', 11], ['조건', 16], ['넘기는 데이터', 40], ['부서 바뀜', 10], ['확인할 점', 34]], rows);
}

function dataOf(g, procs, whole) {
  if (whole) return [...g.all('Data')].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const seen = new Map();
  for (const p of procs) { const io = ioOf(g, p.id); for (const r of [...io.input, ...io.output, ...io.inner, ...io.shared]) seen.set(r.data.id, r.data); }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
}
function dataSheet(g, datas, home) {
  const found = new Map();
  for (const f of check(g)) if (!f.waived && f.level !== 'info') found.set(f.on, [...(found.get(f.on) || []), RULES[f.rule].title]);
  const rows = datas.map((d, i) => {
    const u = usesOf(g, d.id), all = [...u.makers, ...u.users, ...u.sharers.map((s) => s.unit)], procs = [...new Set(all.map((x) => processOf(g, x)?.name).filter(Boolean))], owner = g.to(d.id, 'OWNED_BY')[0], store = g.to(d.id, 'STORED_IN')[0], shared = isShared(g, d.id), items = itemsOf(d);
    const from = u.makers.length ? c(refs(g, u.makers, home)) : d.isExternal ? c('분석 범위 밖에서 받음', S.dim) : u.sharers.length ? c('함께 쓰는 자료', S.dim) : c('모름', S.bad);
    const to = u.users.length ? c(refs(g, u.users, home)) : d.isFinal || u.sharers.length ? c('') : c('모름', S.bad);
    return [c(i + 1, S.mid), c(d.name, S.bold), c(d.kind), c(d.detail), c(items.map((x) => x.name).join(', ')), yes(shared), owner || !shared ? c(owner?.name || '') : c('미정', S.bad), store || !shared ? c(store?.name || '') : c('미정', S.bad), from, to, c(refs(g, u.sharers.map((s) => s.unit), home, (x) => ` (${u.sharers.find((s) => s.unit === x).access})`)), yes(d.isFinal), c(procs.join(', ')), c(lines(found.get(d.id) || []), S.bad), c(proofOf(g, d.id)), markOf(g, d.id), c(signed(d.checkedBy, d.checkedAt)), c(signed(d.approvedBy, d.approvedAt))];
  });
  return table('데이터 정의서', '데이터 정의서', `${home ? '이 업무가' : '업무가'} 받고, 함께 쓰고, 만드는 자료입니다.`, [['번호', 7], ['데이터', 28], ['형태', 12], ['설명', 36], ['항목', 36], ['공유', 7], ['책임 부서', 14], ['원본 위치', 16], ['만드는 업무', 34], ['받아 쓰는 업무', 34], ['함께 쓰는 업무', 34], ['최종 산출물', 11], ['관련 업무(L3)', 24], ['확인할 점', 28], ['근거', 15], ['검토 상태', 12], ['현업 확인', 17], ['승인', 14]], rows, { fix: 2, about: '데이터마다 형태, 항목, 책임 부서, 원본 위치, 만드는 곳과 쓰는 곳' });
}
function itemSheet(g, datas) {
  const rows = datas.flatMap((d) => itemsOf(d).map((x, i) => [c(d.name, i ? S.dim : S.bold), c(i + 1, S.mid), c(x.name), c(x.note || ''), c(g.to(d.id, 'OWNED_BY')[0]?.name || '', S.dim), c(g.to(d.id, 'STORED_IN')[0]?.name || '', S.dim)]));
  return table('데이터 항목', '데이터 항목', '데이터 안에 든 칸(필드)입니다.', [['데이터', 30], ['순번', 8], ['항목', 30], ['설명', 50], ['책임 부서', 16], ['원본 위치', 18]], rows, { fix: 1 });
}

// 가로로 업무(L4), 세로로 데이터
function matrixSheet(g, procs, datas) {
  const cols = procs.flatMap((p) => kidsOf(g, p.id).map((u) => ({ p, u, inside: new Set(underIds(g, u.id)) }))), merges = [], heads = [c('', S.head)];
  for (let i = 0; i < cols.length;) { let j = i; while (j < cols.length && cols[j].p === cols[i].p) j++; if (j - i > 1) merges.push(`${colName(i + 1)}3:${colName(j)}3`); for (let k = i; k < j; k++) heads.push(c(k === i ? cols[i].p.name : '', { ...S.head, align: 'center' })); i = j; }
  const PAINT = { 만듦: { fill: INK.ink, color: INK.paper }, 함께: { fill: '#e4e9ee' } };
  const rows = datas.map((d) => [c(d.name, S.bold), ...cols.map(({ inside }) => {
    const u = usesOf(g, d.id), out = [u.users.some((x) => inside.has(x)) && '받음', u.sharers.some((s) => inside.has(s.unit)) && '함께', u.makers.some((x) => inside.has(x)) && '만듦'].filter(Boolean);
    return c(out.join(', '), { line: box, align: 'center', valign: 'center', ...(out.includes('만듦') ? PAINT.만듦 : out.includes('함께') ? PAINT.함께 : {}) });
  })]);
  const t = table('업무×데이터', '업무×데이터', '업무(L4)마다 어떤 데이터를 받고, 함께 쓰고, 만드는지 봅니다. 검은 칸이 만드는 곳입니다.', [['데이터', 30], ...cols.map(({ u }) => [`${shortCode(g, u.id)}\n${u.name}`, 14])], rows, { fix: 1, merges });
  t.rows[2] = { cells: heads, h: 22 }; t.rows[3] = { ...t.rows[3], h: 48 };
  return t;
}
function dutySheet(g, procs) {
  const units = procs.flatMap((p) => flowOf(g, p.id, 5).cells.map((id) => ({ p, id }))), used = new Map();
  const roles = units.map(({ id }) => {
    const m = new Map(), main = orgOf(g, id)?.node;
    if (main) m.set(main.id, ['주관']);
    for (const d of dutiesOf(g, id)) if (d.role !== '주관') m.set(d.org.id, [...(m.get(d.org.id) || []), d.role]);
    for (const x of underIds(g, id).slice(1)) for (const d of dutiesOf(g, x)) if (!m.has(d.org.id)) m.set(d.org.id, ['일부']);
    for (const o of m.keys()) used.set(o, (used.get(o) || 0) + 1);
    return m;
  });
  const orgs = [...used].sort((a, b) => b[1] - a[1]).map(([id]) => g.node(id)), LOOKS = { 주관: { fill: INK.ink, color: INK.paper, bold: true }, 승인: { bold: true }, 협조: {}, 일부: { color: INK.ink3 } };
  const rows = units.map(({ p, id }, i) => [c(p.name, i && units[i - 1].p === p ? S.dim : S.text), c(refOf(g, id, id), S.bold), ...orgs.map((o) => { const r = roles[i].get(o.id) || []; return c(r.join(', '), { line: box, align: 'center', valign: 'center', ...(r.length ? LOOKS[r[0]] : {}) }); })]);
  const t = table('업무×부서', '업무×부서', '액티비티(L5)마다 맡은 부서입니다. ‘일부’는 그 안의 태스크 가운데 일부를 맡은 부서입니다.', [['업무(L3)', 22], ['업무', 36], ...orgs.map((o) => [o.name, 12])], rows, { fix: 2 });
  t.rows[3] = { ...t.rows[3], h: 36 };
  return t;
}
function systemSheet(g, procs) {
  const mine = new Set(procs.flatMap((p) => underIds(g, p.id))), rows = [];
  for (const s of g.all('System')) {
    const units = g.from(s.id, 'USES').map((u) => u.id).filter((u) => mine.has(u)), data = g.from(s.id, 'STORED_IN').filter((d) => { const u = usesOf(g, d.id); return [...u.makers, ...u.users, ...u.sharers.map((x) => x.unit)].some((x) => mine.has(x)); });
    if (units.length || data.length) rows.push({ n: units.length, cells: [c(s.name, S.bold), c(units.length, S.mid), c(refs(g, units.map((u) => cellOf(g, u)), procs.length === 1 ? procs[0].id : '')), c([...new Set(units.map((u) => orgOf(g, u)?.node.name).filter(Boolean))].join(', ')), c(data.map((d) => d.name).join(', '))] });
  }
  return table('시스템', '시스템과 파일 도구', '업무에서 쓰는 시스템과 그 안에 원본을 두는 데이터입니다.', [['시스템', 24], ['쓰는 업무 수', 12], ['쓰는 업무', 44], ['쓰는 부서', 34], ['원본으로 둔 데이터', 44]], rows.sort((a, b) => b.n - a.n).map((r) => r.cells));
}
function issueSheet(g, procs) {
  const rows = procs.flatMap((p) => issuesOf(g, p.id, true)).map(({ issue: x, unit }, i) => [c(i + 1, S.mid), c(processOf(g, unit.id)?.name || ''), c(refOf(g, unit.id, unit.id)), c(orgOf(g, unit.id)?.node.name || ''), c(x.name, S.bold), c(x.kind), c(x.effect), c(x.idea), c(proofOf(g, x.id)), c(x.inferred ? 'AI 추정' : '', S.dim)]);
  return table('문제점', '문제점과 개선 의견', '인터뷰에서 나온 불편과 문제, 그 영향과 개선 실마리입니다.', [['번호', 7], ['업무(L3)', 22], ['업무', 32], ['부서', 14], ['문제점', 44], ['종류', 14], ['영향', 34], ['개선 의견', 34], ['근거', 15], ['비고', 10]], rows);
}
function checkSheet(g, list) {
  const rows = list.map((f) => { const n = g.node(f.on), unit = n.t === 'Unit', r = RULES[f.rule]; return [c(f.waived ? '예외 인정' : LEVEL_NAME[f.level], f.waived ? S.dim : f.level === 'error' ? S.bad : S.text), c(r.title, S.bold), c(unit ? '업무' : '데이터'), c(unit ? refOf(g, f.on) : n.name), c(f.text), c(r.fix), c(f.waived ? `${f.waived.reason} (${f.waived.author}, ${day(f.waived.createdAt)})` : '')]; });
  return table('검증 결과', '검증 결과', '프로그램이 흐름, 담당, 데이터, 분해, 근거를 훑어 찾은 점입니다.', [['심각도', 11], ['찾은 점', 32], ['대상', 9], ['이름', 40], ['내용', 46], ['고치는 법', 46], ['예외로 인정한 까닭', 40]], rows);
}
function talkSheet(g, procs) {
  const rows = procs.flatMap((p) => interviewsOf(g, p.id).flatMap((v) => answersOf(g, v.id).map((a) => [c(p.name), c([v.person, v.dept].filter(Boolean).join(', ')), c(a.ord, S.num), c(ANSWER_KINDS[a.kind] || ''), c(a.question, S.bold), a.answeredAt ? c(a.body) : c('아직 답하지 않음', S.dim), c(a.author), c(day(a.answeredAt))])));
  return table('인터뷰', '인터뷰 원문', '현업이 말한 그대로입니다. 밖으로 보낼 때 주의하세요.', [['업무(L3)', 22], ['답할 분', 18], ['번호', 7], ['종류', 11], ['질문', 46], ['답변', 80], ['답한 사람', 16], ['답한 날', 12]], rows, { about: '질문과 답변 원문' });
}
function noteSheet(g, procs, datas) {
  const ids = [...procs.flatMap((p) => underIds(g, p.id)), ...datas.map((d) => d.id)], rows = ids.flatMap((id) => commentsOf(g, id).map((x) => ({ x, id }))).sort((a, b) => (a.x.createdAt < b.x.createdAt ? 1 : -1)).map(({ x, id }) => [c(COMMENT_KINDS[x.kind], x.kind === 'fix' && !x.done ? S.bad : S.text), c(g.is(id, 'Unit') ? refOf(g, id) : g.node(id).name, S.bold), c(x.body), c(x.author), c(day(x.createdAt)), c(x.done ? `해결 (${x.doneBy || x.author}, ${day(x.doneAt || x.createdAt)})` : '남음', x.done ? S.dim : S.text)]);
  return table('검토 의견', '수정 요청과 의견', '검토하면서 주고받은 말입니다.', [['종류', 12], ['대상', 40], ['내용', 60], ['쓴 사람', 18], ['쓴 날', 12], ['처리', 30]], rows);
}

function coverSheet(g, procs, sheets, { date, whole }) {
  const m = g.node('project') || {}, goal = GOALS[m.goal], W = [30, 34, 22, 8, 8, 8, 8, 9, 9, 10, 9, 10, 9, 10], last = colName(W.length - 1), rows = [], merges = [];
  const push = (r) => rows.push(r) , pair = (k, v) => { const n = wrap(v, 170 * 7, 13.3, 40).length; push({ cells: [c(k, S.key), c(v), ...W.slice(2).map(() => c(''))], h: Math.max(20, n * 16.5 + 4) }); merges.push(`B${rows.length}:${last}${rows.length}`); };
  push({ cells: [c('As-Is 프로세스 정의서', { ...S.title, size: 22 })], h: 40 });
  push({ cells: [c(whole ? m.name : `${m.name}: ${procs[0].name}`, { size: 13, color: INK.ink2, wrap: false })], h: 24 });
  push([]);
  if (m.client) pair('고객사', m.client);
  if (goal) pair('목적', `${goal.name}. ${goal.line}`);
  if (m.scope) pair('범위와 배경', m.scope);
  pair('기준일', date);
  push([]);
  push({ cells: [c('업무별 현황', S.h2)], h: 24 });
  push({ cells: ['업무(L3)', '상위 업무', '인터뷰한 분', 'L4', 'L5', 'L6', 'L7', '데이터', '초안', '현업 확인', '승인', '수정 요청', '오류', '확인 필요'].map((t) => c(t, S.head)), h: 26 });
  for (const p of procs) {
    const n = levelCounts(g, p.id), k = progressOf(g, p.id), f = checkUnder(g, p.id).filter((x) => !x.waived), who = [...new Set(interviewsOf(g, p.id).map((v) => [v.person, v.dept].filter(Boolean).join(', ')).filter(Boolean))], errors = f.filter((x) => x.level === 'error').length;
    push([c(p.name, S.bold), c(ancestorsOf(g, p.id).map((x) => x.name).join(' › ')), c(lines(who)), ...[n[4], n[5], n[6], n[7], k.data, k.draft, k.checked, k.approved].map((v) => c(v, S.num)), c(k.fix, k.fix ? S.badNum : S.num), c(errors, errors ? S.badNum : S.num), c(f.filter((x) => x.level === 'warn').length, S.num)]);
  }
  push([]);
  push({ cells: [c('이 파일에 든 시트', S.h2)], h: 24 });
  for (const s of sheets) { push([c(s.name, S.link, { sheet: s.name, cell: 'A1' }), c(s.note), ...W.slice(2).map(() => c(''))]); merges.push(`B${rows.length}:${last}${rows.length}`); }
  push([]);
  push({ cells: [c('단계 기준', S.h2)], h: 24 });
  levelNames(g).forEach((name, i) => { push([c(`L${i + 1} ${name}`, S.bold), c(LEVELS[i].hint), c(`예: ${LEVELS[i].example}`, S.dim), ...W.slice(3).map(() => c(''))]); merges.push(`C${rows.length}:${last}${rows.length}`); });
  push([]);
  push({ cells: [c('검토 표시', S.h2)], h: 24 });
  for (const [k, text] of [['draft', 'AI가 답변을 나누거나 컨설턴트가 적은 뒤 아직 현업이 보지 않은 내용'], ['checked', '현업이 맞다고 확인한 내용'], ['approved', '컨설턴트가 승인해 확정한 내용'], ['fix', '현업이나 컨설턴트가 고쳐 달라고 남긴 내용']]) { push([c(STATUS[k].name, MARK[k]), c(text), ...W.slice(2).map(() => c(''))]); merges.push(`B${rows.length}:${last}${rows.length}`); }
  return { name: '개요', cols: W, rows, merges, tab: INK.ink, onePage: true };
}

// unit: L3 하나만 담을 때의 id. talks: 인터뷰 원문과 검토 의견도 넣을지. pictures: [{ unit, level, png, w, h }]
export function bookOf(g, { unit = '', talks = false, pictures = [], date = day(new Date().toISOString()) } = {}) {
  const whole = !unit, procs = (whole ? processesOf(g) : [g.node(unit)]).filter((p) => p && kidIds(g, p.id).length);
  if (!procs.length) throw new GraphError(whole ? '아직 나눈 업무가 없어 정의서를 만들 수 없습니다.' : `‘${g.node(unit)?.name || '고른 업무'}’은(는) 아직 나누지 않아 정의서를 만들 수 없습니다.`);
  const datas = dataOf(g, procs, whole), names = levelNames(g);
  const maps = pictures.map((p) => ({ name: `흐름도 ${g.node(p.unit).name}`, note: `${g.node(p.unit).name} As-Is 흐름도 (L${p.level} ${names[p.level - 1]})`, cols: [], rows: [{ cells: [c(`${pathOf(g, p.unit)}: As-Is 흐름도`, S.h2)], h: 26 }], pictures: [{ png: p.png, w: p.w, h: p.h, col: 0, row: 2, name: `${g.node(p.unit).name} 흐름도` }], paper: 8 }));
  const items = itemSheet(g, datas), body = [...maps, outlineSheet(g, procs), unitSheet(g, procs), linkSheet(g, procs), dataSheet(g, datas, unit), items.filter ? items : null, matrixSheet(g, procs, datas), dutySheet(g, procs), systemSheet(g, procs), issueSheet(g, procs), checkSheet(g, whole ? check(g) : checkUnder(g, unit)), talks && talkSheet(g, procs), talks && noteSheet(g, procs, datas)].filter(Boolean);
  return { title: `${g.node('project')?.name || ''} As-Is 프로세스 정의서`, sheets: [coverSheet(g, procs, body, { date, whole }), ...body] };
}
export const bookFile = (g, options) => workbook({ author: 'PI 프로세스 스튜디오', ...bookOf(g, options) });

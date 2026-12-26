// 분해 결과의 공통 줄 형식과 그 적용.
// AI의 응답, 텍스트로 한꺼번에 넣기(outline.js), 데모 자료가 모두 이 형식을 거쳐 그래프에 들어갑니다.
//
//   {"t":"whole","trigger":"9월 첫째 주에 …","finish":"승인본을 배포하면","measure":"…","freq":"연 1회","effort":"3개월","org":"경영기획팀","detail":"…","ev":[1,2]}      나누는 업무(L3) 전체의 정의
//   {"t":"unit","k":"1.2","name":"제출본 접수","kind":"work","org":"경영기획팀","with":["협조 부서"],"sign":["승인하는 부서나 회의체"],"sys":["그룹웨어"],"effort":"1일","wait":"회신 2일","freq":"연 1회","mode":"수작업","rule":"","detail":"","ev":[4]}
//   {"t":"next","from":"1.2","to":"1.3","label":"적합"}      to가 "end"면 거기서 끝나는 갈래
//   {"t":"in","u":"1.2","d":"부문 제출본","how":"메일","ev":[7]}      out도 같은 모양
//   {"t":"share","u":"1.2","d":"계정 기준표","access":"조회","ev":[]}
//   {"t":"data","name":"부문 제출본","kind":"엑셀","items":["계정","금액"],"ext":false,"final":false,"owner":"각 부문","store":"공유폴더","ev":[7]}
//   {"t":"issue","u":"1.2","name":"…","kind":"지연·대기","effect":"…","idea":"…","ev":[9]}
//   {"t":"set","k":"1.2","name":"…"}          이미 있는 단위 고치기(보완 답변을 반영할 때)
//   {"t":"unit","k":"1.9","after":"1.2", …}    after 바로 뒤에 새 단위 끼워 넣기(보완 답변을 반영할 때)
//   {"t":"drop","k":"1.4"}                     이미 있는 단위 빼기
//   {"t":"none"}                               바꿀 것이 없음
//
// k는 L3 업무 안에서의 번호(1 = 첫 L4, 1.2 = 그 아래 둘째 L5 …), ev는 근거가 된 답변 번호입니다.
// ev가 비어 있으면 인터뷰에 나오지 않은 내용이므로 ‘추정’으로 표시합니다.
// 줄의 차례는 상관없습니다. 업무를 번호 순으로 먼저 만들고 나머지를 붙입니다.

import { Work, parseItems, FIELD_NAME } from './edit.js';
import { kidsOf, findByName, underIds, shortCode, norm, itemsOf, commentsOf } from './views.js';
import { siblingLinks } from './flow.js';
import { MODES, DATA_KINDS, ISSUE_KINDS, ACCESS } from './schema.js';
import { say } from './words.js';

const KEY = /^\d+(\.\d+){0,3}$/;
const str = (v, max = 400) => (v == null || typeof v === 'object' ? '' : String(v).trim().slice(0, max));
const list = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
const oneOf = (v, options) => { const s = str(v); return options.includes(s) ? s : options.find((o) => norm(o) === norm(s)) || ''; };
const flag = (v) => v === true || /^(y|yes|true|예)$/i.test(str(v));

const TEXTS = [['detail', 1000], ['trigger', 300], ['finish', 300], ['measure', 400], ['freq', 80], ['effort', 80], ['wait', 80], ['rule', 1000]]; // 글로 적는 칸과 최대 길이

export const AI_WHO = { name: 'AI', role: 'consultant' };

// 지금 있는 단위의 번호표: '1.2' → id
export function keyMapOf(g, l3) {
  const m = new Map();
  for (const id of underIds(g, l3)) if (id !== l3) m.set(shortCode(g, id), id);
  return m;
}

const TURN = { unit: 0, out: 1, data: 2, in: 3, share: 3, issue: 4, whole: 5, set: 5, next: 6, drop: 7 };
const kindOf = (l) => (l && typeof l === 'object' && Object.hasOwn(TURN, l.t) ? l.t : '');
const byKey = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? -1) - (y[i] ?? -1); if (d) return d || 0; } return 0; };

// 아직 만들지 않은 업무를 가리키는 줄이 앞에 와도 되도록 차례를 맞춥니다.
function inTurn(lines) {
  return lines.map((line, i) => ({ line, i, turn: TURN[kindOf(line)] ?? 9 }))
    .sort((a, b) => a.turn - b.turn || (a.turn === 0 && KEY.test(a.line.k) && KEY.test(b.line.k) ? byKey(a.line.k, b.line.k) : 0) || a.i - b.i)
    .map((x) => x.line);
}

// lines를 그래프에 반영합니다. 잘못된 줄은 건너뛰고 까닭을 모읍니다.
// ctx: { root: L3 id, answers: [답변 id …] (번호 순), keys: 번호표, who,
//        stated: 사람이 적은 것(추정 표시 안 함), into: 사람이 고른, 넣을 곳, patch: 보완 반영, seen: AI에게 물어볼 때의 고친 시각(id → 시각) }
export function applyLines(g, lines, { root, answers = [], keys = new Map(), who = AI_WHO, stated = false, into = '', patch = false, seen = null }) {
  const w = new Work(g, who);
  const ended = new Set();   // 다음으로 이어지지 않고 거기서 끝나는 업무
  const claimed = new Set(); // 이번에 적은 줄과 이미 짝지은 업무. 이름이 같은 줄이 또 나오면 다른 업무입니다
  const held = new Map();    // 만들지 않고 제안으로 돌린 번호 → 제안을 남길 업무
  const kept = new Map();    // 사람이 확인해 둔 항목 id → 넣지 않은 내용
  const skipped = [], made = { unit: 0, data: 0, link: 0, issue: 0, set: 0, drop: 0, suggest: 0 };
  const skip = (line, why) => { skipped.push({ line, why: say(why) }); return null; };

  const evidence = (ev) => [...new Set(list(ev).map((n) => answers[Number(n) - 1]).filter((id) => id && g.node(id)))];
  const prove = (id, ev) => { for (const a of evidence(ev)) w.tx.link('EVIDENCE', id, a); };
  const guess = (ev) => !stated && evidence(ev).length === 0;
  // 고쳐도 되는 것: 아직 아무도 확인하지 않았고, AI가 답하는 동안 사람이 손대지 않은 초안
  const settled = new Set([...g.all('Unit'), ...g.all('Data')].filter((n) => n.status !== 'draft').map((n) => n.id));
  const free = (n) => !settled.has(n.id) && !(seen && n.author !== who.name && seen.get(n.id) !== n.updatedAt);

  // 고치면 안 되는 항목에 온 내용은 버리지 않고 모아 둡니다. AI의 것은 의견 하나로, 사람이 넣은 것은 안내 한 줄로 남깁니다.
  const keep = (id, text, ev) => {
    if (!text) return null;
    const v = kept.get(id) || { parts: [], from: new Set() };
    if (!v.parts.includes(text)) v.parts.push(text);
    for (const a of evidence(ev)) v.from.add(g.node(a).ord);
    kept.set(id, v);
    return null;
  };
  const target = (key) => { const k = str(key); return held.has(k) ? null : keys.get(k); };

  const dataId = (line, name) => {
    const text = str(name, 120);
    if (!text) return null;
    const old = findByName(g, 'Data', text);
    if (old) { prove(old.id, line.ev); if (old.inferred && !guess(line.ev) && free(old)) w.tx.set(old.id, { inferred: false }); return old.id; }
    const id = w.tx.add('Data', { name: text, inferred: guess(line.ev), author: who.name, updatedAt: w.now });
    prove(id, line.ev);
    made.data++;
    return id;
  };

  const setUnit = (id, line, fresh) => {
    const n = g.node(id), v = {}, set = line.t === 'set';
    for (const [k, max] of TEXTS) { const s = str(line[k], max); if (s && (fresh || !n[k] || set)) v[k] = s; }
    const mode = oneOf(line.mode, MODES);
    if (mode && (fresh || !n.mode || set)) v.mode = mode;
    if (set) { const name = str(line.name, 200); if (name) v.name = name; if (line.kind) v.kind = line.kind === 'decision' ? 'decision' : 'work'; }
    if (evidence(line.ev).length && n.inferred) v.inferred = false;
    if (Object.keys(v).length) w.tx.set(id, v);
    const org = str(line.org, 80), main = () => g.outs(id, 'DONE_BY').filter((e) => (e.role || '주관') === '주관');
    if (org && (set || !main().length)) {
      for (const e of main()) w.tx.unlink('DONE_BY', id, e.to);
      w.tx.link('DONE_BY', id, w.named('Org', org), { role: '주관' });
    }
    for (const [names, role] of [[line.with, '협조'], [line.sign, '승인']]) for (const o of list(names)) if (str(o)) { const org = w.named('Org', str(o, 80)); if (!main().some((e) => e.to === org)) w.tx.link('DONE_BY', id, org, { role }); }
    for (const s of list(line.sys)) if (str(s)) w.tx.link('USES', id, w.named('System', str(s, 80)));
    prove(id, line.ev);
  };

  // 고치자는 내용 가운데 지금과 다른 것만 글로 옮깁니다.
  const changesOf = (id, line) => {
    const n = g.node(id), out = [], now = (t) => g.to(id, t).map((x) => norm(x.name));
    for (const k of ['name', ...TEXTS.map((x) => x[0])]) { const s = str(line[k]); if (s && norm(s) !== norm(n[k])) out.push(`${FIELD_NAME[k]}: ${s}`); }
    const mode = oneOf(line.mode, MODES);
    if (mode && mode !== n.mode) out.push(`처리 방식: ${mode}`);
    if (str(line.org) && !now('DONE_BY').includes(norm(line.org))) out.push(`담당: ${str(line.org, 80)}`);
    for (const [names, role] of [[line.with, '협조'], [line.sign, '승인']]) for (const o of list(names)) if (str(o) && !now('DONE_BY').includes(norm(o))) out.push(`${role}: ${str(o, 80)}`);
    for (const s of list(line.sys)) if (str(s) && !now('USES').includes(norm(s))) out.push(`시스템: ${str(s, 80)}`);
    return out;
  };

  const HANDLE = {
    whole(line) { // 이름은 바꾸지 않습니다
      const v = { ...line, name: '', kind: '' };
      if (free(g.node(root))) { setUnit(root, { ...v, t: patch ? 'set' : 'whole' }, false); made.set++; } else for (const c of changesOf(root, v)) keep(root, c, line.ev);
      return null;
    },
    unit(line) {
      const k = str(line.k), name = str(line.name, 200);
      if (!KEY.test(k)) return skip(line, '번호가 올바르지 않음');
      if (!name) return skip(line, '이름이 없음');
      const parentKey = k.includes('.') ? k.slice(0, k.lastIndexOf('.')) : '';
      if (held.has(parentKey)) { held.set(k, held.get(parentKey)); return null; }
      const parent = parentKey ? keys.get(parentKey) : root;
      if (!parent || !g.node(parent)) return skip(line, `상위 업무 ${parentKey}이(가) 없음`);
      const taken = keys.get(k) ? g.node(keys.get(k)) : null;
      const twin = taken && !(patch && norm(taken.name) !== norm(name)) ? taken : kidsOf(g, parent).find((u) => !claimed.has(u.id) && norm(u.name) === norm(name));
      if (twin) { // 이미 있는 단위: 비어 있는 칸만 채웁니다
        keys.set(k, twin.id); claimed.add(twin.id);
        if (free(twin)) setUnit(twin.id, line, false);
        else if (stated) for (const c of changesOf(twin.id, line)) keep(twin.id, c);
        return null;
      }
      if (g.node(parent).status === 'approved' && parent !== into) { held.set(k, parent); return keep(parent, `하위 업무: ${name}`, line.ev); }
      const kids = kidsOf(g, parent).map((u) => u.id), spot = keys.get(str(line.after));
      const after = kids.includes(spot) ? spot : kids.at(-1) || null;
      const id = w.addUnit(parent, { name, kind: line.kind === 'decision' ? 'decision' : 'work', inferred: guess(line.ev) }, after);
      w.weave(id, after);
      keys.set(k, id); claimed.add(id);
      setUnit(id, line, true);
      made.unit++;
      return null;
    },
    next(line) {
      if (held.has(str(line.from)) || held.has(str(line.to))) return null;
      const a = keys.get(str(line.from)), b = keys.get(str(line.to)), label = str(line.label, 60);
      if (a && g.node(a) && /^(end|끝)$/i.test(str(line.to))) { ended.add(a); return null; }
      if (!a || !b || !g.node(a) || !g.node(b)) return skip(line, '이을 업무가 없음');
      if (a === b || underIds(g, a).includes(b) || underIds(g, b).includes(a)) return skip(line, '자기 자신이나 상하위끼리는 이을 수 없음');
      const old = g.edge('NEXT', a, b);
      if (old && (!label || old.label === label)) return null;
      if (!free(g.node(a))) return keep(a, `다음 업무: ${g.node(b).name}${label && ` (${label})`}`, line.ev);
      w.tx.link('NEXT', a, b, { label });
      made.link++;
      return null;
    },
    in(line) { return io(line, 'INPUT', 'Input'); },
    out(line) { return io(line, 'OUTPUT', 'Output'); },
    share(line) { return io(line, 'SHARES', '공유 데이터'); },
    data(line) {
      const old = findByName(g, 'Data', str(line.name, 120)), id = dataId(line, line.name);
      if (!id) return skip(line, '데이터 이름이 없음');
      const n = g.node(id), items = parseItems(list(line.items)), have = new Set(itemsOf(n).map((x) => x.name)), more = items.filter((x) => !have.has(x.name));
      const kind = oneOf(line.kind, DATA_KINDS), detail = str(line.detail, 1000), owner = str(line.owner, 80), store = str(line.store, 80);
      const noOwner = owner && !g.outs(id, 'OWNED_BY').length, noStore = store && !g.outs(id, 'STORED_IN').length;
      if (!free(n)) {
        for (const text of [kind && kind !== n.kind && old && `형태: ${kind}`, detail && !n.detail && `설명: ${detail}`, more.length && `항목: ${more.map((x) => x.name).join(', ')}`, noOwner && `책임 부서: ${owner}`, noStore && `원본 위치: ${store}`]) if (text) keep(id, text, line.ev);
        return null;
      }
      const v = {};
      if (kind) v.kind = kind;
      if (detail && !n.detail) v.detail = detail;
      if (more.length) v.items = JSON.stringify([...itemsOf(n), ...more]);
      if (flag(line.ext) && !g.ins(id, 'OUTPUT').length) v.isExternal = true;
      if (flag(line.final)) v.isFinal = true;
      w.tx.set(id, v);
      if (noOwner) w.tx.link('OWNED_BY', id, w.named('Org', owner));
      if (noStore) w.tx.link('STORED_IN', id, w.named('System', store));
      return null;
    },
    issue(line) {
      if (held.has(str(line.u))) return null;
      const u = keys.get(str(line.u)) || root, name = str(line.name, 400);
      if (!name) return skip(line, '문제점 내용이 없음');
      if (g.to(u, 'HAS_ISSUE').some((i) => norm(i.name) === norm(name))) return null;
      if (!free(g.node(u))) return keep(u, `문제점: ${name}`, line.ev);
      const id = w.tx.add('Issue', { name, kind: oneOf(line.kind, ISSUE_KINDS), effect: str(line.effect), idea: str(line.idea), inferred: guess(line.ev), author: who.name, updatedAt: w.now });
      w.tx.link('HAS_ISSUE', u, id);
      prove(id, line.ev);
      made.issue++;
      return null;
    },
    set(line) {
      const id = target(line.k), n = id && g.node(id);
      if (!n) return skip(line, '고칠 업무가 없음');
      if (!free(n)) { for (const c of changesOf(id, line)) keep(id, c, line.ev); return null; }
      setUnit(id, line, false);
      made.set++;
      return null;
    },
    drop(line) {
      const id = target(line.k), n = id && g.node(id);
      if (!n) return skip(line, '뺄 업무가 없음');
      if (underIds(g, id).some((u) => !free(g.node(u)))) return keep(id, '이 업무는 빼는 편이 맞아 보입니다.', line.ev);
      w.removeUnit(id);
      made.drop++;
      return null;
    },
  };

  function io(line, type, title) {
    if (held.has(str(line.u))) return null;
    const u = keys.get(str(line.u)), name = str(line.d, 120), how = str(line.how, 80);
    if (!u || !g.node(u)) return skip(line, '데이터를 붙일 업무가 없음');
    if (!name) return skip(line, '데이터 이름이 없음');
    const old = findByName(g, 'Data', name);
    if (!free(g.node(u))) {
      const there = old && (type === 'INPUT' ? g.edge(type, old.id, u) : g.edge(type, u, old.id));
      return there ? null : keep(u, `${title}: ${name}${how && ` (${how})`}`, line.ev);
    }
    if (type === 'OUTPUT' && old?.status === 'approved' && who.role === 'sme') return keep(old.id, `만드는 업무: ${g.node(u).name}`);
    const d = dataId(line, name);
    if (type === 'INPUT') w.tx.link(type, d, u, { how });
    else if (type === 'OUTPUT') { w.tx.link(type, u, d, { how }); w.adopt(d); if (g.node(d).status === 'draft') settled.delete(d); } // 만드는 쪽이 드러나 확인이 풀린 정의는 그쪽 답변으로 채웁니다
    else w.tx.link(type, u, d, { access: oneOf(line.access, ACCESS) || '조회' });
    made.link++;
    return null;
  }

  // 사람이 이미 확인한 것을 AI가 바꾸고 싶어 하면, 고치지 않고 항목마다 의견 하나로 남깁니다. 한 번 남긴 제안은 되풀이하지 않습니다.
  function leaveNotes() {
    for (const [id, { parts, from }] of kept) {
      const n = g.node(id);
      if (stated) { skip(null, `‘${n.name}’은(는) 이미 확인된 ${n.t === 'Unit' ? '업무' : '데이터'}라 그대로 두었습니다(넣지 않은 내용: ${parts.join(' / ')}).`); continue; }
      const said = commentsOf(g, id).filter((c) => c.author === who.name).map((c) => c.body).join('\n'), fresh = parts.filter((p) => !said.includes(p));
      if (!fresh.length) continue;
      w.comment(id, 'note', `${from.size ? `답변 ${[...from].sort((a, b) => a - b).join(', ')}번에 따른` : 'AI의'} 제안입니다. ${fresh.join(' / ')}`.slice(0, 2000));
      made.suggest++;
    }
  }

  try {
    for (const line of inTurn(lines)) { const t = kindOf(line); if (t) HANDLE[t](line); else if (line?.t !== 'none') skip(line, '알 수 없는 줄'); }
    joinGaps(w, root, ended, free);
    leaveNotes();
  } catch (e) { w.tx.rollback(); throw e; }
  return { ops: w.tx.ops, made, skipped, keys };
}

// 화살표가 일부만 적힌 묶음에서 빠진 순서를 채웁니다.
// 마지막이 아닌데 앞으로 나가는 화살표가 없는 업무는 바로 다음 업무로 이어진다고 봅니다.
// 다만 되돌아가는 화살표가 적힌 업무는, 다음 업무로 가는 다른 길이 있으면 되돌아가는 것으로 끝난 것입니다(미달 → 조정 → 다시 계산).
function joinGaps(w, root, ended, free) {
  const order = new Map(underIds(w.g, root).map((id, i) => [id, i]));
  for (const p of underIds(w.g, root)) {
    const kids = kidsOf(w.g, p).map((u) => u.id);
    if (kids.length < 2 || w.g.node(p).drawn || w.g.node(p).status === 'approved' || (!kids.some((k) => ended.has(k)) && !siblingLinks(w.g, p).some((l) => !l.implied))) continue;
    const gaps = kids.slice(0, -1).filter((k, i) => {
      if (ended.has(k) || !free(w.g.node(k))) return false;
      const mine = new Set(underIds(w.g, k)), last = Math.max(...[...mine].map((u) => order.get(u)));
      const outs = [...mine].flatMap((u) => w.g.outs(u, 'NEXT').filter((e) => !mine.has(e.to)));
      if (outs.some((e) => (order.get(e.to) ?? -1) > last)) return false;
      const reached = underIds(w.g, kids[i + 1]).some((u) => w.g.ins(u, 'NEXT').some((e) => !underIds(w.g, kids[i + 1]).includes(e.from)));
      return !(outs.length && reached && w.g.node(k).kind === 'work');
    });
    for (const k of gaps) w.tx.link('NEXT', k, kids[kids.indexOf(k) + 1], { label: '' });
    w.tx.set(p, { drawn: true });
  }
}

// 글자 조각을 받아 JSON 객체를 하나씩 읽습니다. 한 줄에 하나가 약속이지만, 배열로 묶거나 여러 줄로 펼쳐 써도 읽습니다.
// 읽지 못한 것은 버리고 그 수를 셉니다(응답이 중간에 끊긴 마지막 반쪽도 하나로 셈).
export class LineReader {
  constructor(onLine) { this.rest = ''; this.open = ''; this.lines = []; this.bad = 0; this.talk = false; this.onLine = onLine || (() => {}); }

  push(text) {
    this.rest += text;
    let at;
    while ((at = this.rest.indexOf('\n')) >= 0) { this.take(this.rest.slice(0, at)); this.rest = this.rest.slice(at + 1); }
  }

  end() {
    const last = this.rest;
    this.rest = '';
    if (last.trim()) this.take(last);
    if (this.open) { // 닫히지 않은 채 끝난 것. 그 안에 온전한 줄이 있으면 건집니다
      this.bad++;
      for (let i = this.open.indexOf('{', 1); i >= 0; i = this.open.indexOf('{', i + 1)) { const got = objects(this.open.slice(i)).done[0]; if (got?.t) { this.add(got); i += got.size - 1; } }
      this.open = '';
    }
    return this.lines;
  }

  add({ t, size, value }) { this.lines.push(value); this.onLine(value); return t && size; }

  take(raw) {
    const s = raw.trim().replace(/^```\w*$/, '').replace(/^[-*]\s+(?=\{)/, '');
    if (!s) return;
    if (!this.open && !/^[[{]/.test(s)) { this.talk = true; return; } // 설명하는 글은 그냥 넘깁니다
    if (this.open && objects(s).done.some((o) => o.t)) { this.bad++; this.open = ''; } // 앞의 것이 닫히지 않았는데 온전한 줄이 나오면 앞의 것은 틀린 줄입니다
    const { done, bad, rest } = objects(this.open ? `${this.open} ${s}` : s);
    for (const o of done) this.add(o);
    this.bad += bad;
    this.open = rest;
  }
}

// 글 속의 바깥쪽 JSON 객체들. done: 읽은 것, bad: 짝은 맞는데 읽지 못한 수, rest: 아직 닫히지 않은 끝부분
function objects(s) {
  const done = [];
  let bad = 0, depth = 0, from = 0, quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; } else if (c === '"') quoted = depth > 0;
    else if (c === '{') { if (!depth++) from = i; } else if (c === '}' && depth && !--depth) {
      try { const value = JSON.parse(s.slice(from, i + 1)); done.push({ value, t: value.t, size: i + 1 - from }); } catch { bad++; }
    }
  }
  return { done, bad, rest: depth ? s.slice(from) : '' };
}

// 글 속에서 첫 번째 JSON 객체를 꺼냅니다(앞뒤 설명이나 ```가 붙어도 읽음).
export function jsonFrom(text) {
  const s = String(text || '');
  for (let i = s.indexOf('{'); i >= 0; i = s.indexOf('{', i + 1)) {
    let depth = 0, quoted = false;
    for (let j = i; j < s.length; j++) {
      const c = s[j];
      if (quoted) { if (c === '\\') j++; else if (c === '"') quoted = false; } else if (c === '"') quoted = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) { try { return JSON.parse(s.slice(i, j + 1)); } catch { break; } }
    }
  }
  return null;
}

// 분해 결과의 공통 줄 형식과 그 적용.
// AI의 응답, 텍스트로 한꺼번에 넣기(outline.js), 데모 자료가 모두 이 형식을 거쳐 그래프에 들어갑니다.
//
//   {"t":"unit","k":"1.2","name":"제출본 접수","kind":"work","org":"경영기획팀","sys":["그룹웨어"],"effort":"1일","freq":"연 1회","mode":"수작업","rule":"","detail":"","ev":[4]}
//   {"t":"next","from":"1.2","to":"1.3","label":"적합"}      to가 "end"면 거기서 끝나는 갈래
//   {"t":"in","u":"1.2","d":"부문 제출본","how":"메일","ev":[7]}      out도 같은 모양
//   {"t":"share","u":"1.2","d":"계정 기준표","access":"조회","ev":[]}
//   {"t":"data","name":"부문 제출본","kind":"엑셀","items":["계정","금액"],"ext":false,"final":false,"owner":"각 부문","store":"공유폴더","ev":[7]}
//   {"t":"issue","u":"1.2","name":"…","kind":"지연·대기","effect":"…","idea":"…","ev":[9]}
//   {"t":"set","k":"1.2","name":"…"}          이미 있는 단위 고치기(보완 답변을 반영할 때)
//   {"t":"unit","k":"1.9","after":"1.2", …}    after 바로 뒤에 새 단위 끼워 넣기(보완 답변을 반영할 때)
//   {"t":"drop","k":"1.4"}                     이미 있는 단위 빼기
//
// k는 L3 업무 안에서의 번호(1 = 첫 L4, 1.2 = 그 아래 둘째 L5 …), ev는 근거가 된 답변 번호입니다.
// ev가 비어 있으면 인터뷰에 나오지 않은 내용이므로 ‘추정’으로 표시합니다.
// 줄의 차례는 상관없습니다. 업무를 번호 순으로 먼저 만들고 나머지를 붙입니다.

import { Work, parseItems } from './edit.js';
import { kidsOf, findByName, underIds, shortCode, norm, itemsOf } from './views.js';
import { siblingLinks } from './flow.js';
import { MODES, DATA_KINDS, ISSUE_KINDS, ACCESS } from './schema.js';

const KEY = /^\d+(\.\d+){0,3}$/;
const str = (v, max = 400) => (v == null || typeof v === 'object' ? '' : String(v).trim().slice(0, max));
const list = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
const oneOf = (v, options) => { const s = str(v); return options.includes(s) ? s : options.find((o) => norm(o) === norm(s)) || ''; };
const flag = (v) => v === true || /^(y|yes|true|예)$/i.test(str(v));

export const AI_WHO = { name: 'AI', role: 'consultant' };

// 지금 있는 단위의 번호표: '1.2' → id
export function keyMapOf(g, l3) {
  const m = new Map();
  for (const id of underIds(g, l3)) if (id !== l3) m.set(shortCode(g, id), id);
  return m;
}

const TURN = { unit: 0, out: 1, data: 2, in: 3, share: 3, issue: 4, set: 5, next: 6, drop: 7 };
const kindOf = (l) => (l && typeof l === 'object' && Object.hasOwn(TURN, l.t) ? l.t : '');
const byKey = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? -1) - (y[i] ?? -1); if (d) return d || 0; } return 0; };

// 아직 만들지 않은 업무를 가리키는 줄이 앞에 와도 되도록 차례를 맞춥니다.
function inTurn(lines) {
  return lines.map((line, i) => ({ line, i, turn: TURN[kindOf(line)] ?? 9 }))
    .sort((a, b) => a.turn - b.turn || (a.turn === 0 && KEY.test(a.line.k) && KEY.test(b.line.k) ? byKey(a.line.k, b.line.k) : 0) || a.i - b.i)
    .map((x) => x.line);
}

// lines를 그래프에 반영합니다. 잘못된 줄은 건너뛰고 까닭을 모읍니다.
// ctx: { root: L3 id, answers: [답변 id …] (번호 순), keys: 번호표, who, stated: 사람이 적은 것(추정 표시 안 함), patch: 보완 반영 }
export function applyLines(g, lines, { root, answers = [], keys = new Map(), who = AI_WHO, stated = false, patch = false }) {
  const w = new Work(g, who);
  const ended = new Set(); // 다음으로 이어지지 않고 거기서 끝나는 업무
  const skipped = [], made = { unit: 0, data: 0, link: 0, issue: 0, set: 0, drop: 0 };
  const skip = (line, why) => skipped.push({ line, why });

  const evidence = (ev) => [...new Set(list(ev).map((n) => answers[Number(n) - 1]).filter((id) => id && g.node(id)))];
  const prove = (id, ev) => { for (const a of evidence(ev)) w.tx.link('EVIDENCE', id, a); };
  const guess = (ev) => !stated && evidence(ev).length === 0;
  const free = (n) => n.status === 'draft'; // 사람이 확인·승인한 것은 고치지 않습니다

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
    const n = g.node(id), v = {};
    for (const k of ['detail', 'freq', 'effort', 'rule']) { const s = str(line[k], k === 'detail' || k === 'rule' ? 1000 : 80); if (s && (fresh || !n[k] || line.t === 'set')) v[k] = s; }
    const mode = oneOf(line.mode, MODES);
    if (mode && (fresh || !n.mode || line.t === 'set')) v.mode = mode;
    if (line.t === 'set') { const name = str(line.name, 200); if (name) v.name = name; if (line.kind) v.kind = line.kind === 'decision' ? 'decision' : 'work'; }
    if (evidence(line.ev).length && n.inferred) v.inferred = false;
    if (Object.keys(v).length) w.tx.set(id, v);
    const org = str(line.org, 80);
    if (org && (line.t === 'set' || !g.outs(id, 'DONE_BY').length)) {
      for (const e of g.outs(id, 'DONE_BY')) if ((e.role || '주관') === '주관') w.tx.unlink('DONE_BY', id, e.to);
      w.tx.link('DONE_BY', id, w.named('Org', org), { role: '주관' });
    }
    for (const o of list(line.with)) if (str(o)) w.tx.link('DONE_BY', id, w.named('Org', str(o, 80)), { role: '협조' });
    for (const s of list(line.sys)) if (str(s)) w.tx.link('USES', id, w.named('System', str(s, 80)));
    prove(id, line.ev);
  };

  const HANDLE = {
    unit(line) {
      const k = str(line.k), name = str(line.name, 200);
      if (!KEY.test(k)) return skip(line, '번호가 올바르지 않음');
      if (!name) return skip(line, '이름이 없음');
      const parentKey = k.includes('.') ? k.slice(0, k.lastIndexOf('.')) : '';
      const parent = parentKey ? keys.get(parentKey) : root;
      if (!parent || !g.node(parent)) return skip(line, `상위 업무 ${parentKey}이(가) 없음`);
      const taken = keys.get(k) ? g.node(keys.get(k)) : null;
      const twin = taken && !(patch && norm(taken.name) !== norm(name)) ? taken : kidsOf(g, parent).find((u) => norm(u.name) === norm(name));
      if (twin) { // 이미 있는 단위: 비어 있는 칸만 채웁니다
        keys.set(k, twin.id);
        if (free(twin)) setUnit(twin.id, line, false);
        return null;
      }
      const kids = kidsOf(g, parent).map((u) => u.id), spot = keys.get(str(line.after));
      const after = kids.includes(spot) ? spot : kids.at(-1) || null;
      const id = w.addUnit(parent, { name, kind: line.kind === 'decision' ? 'decision' : 'work', inferred: guess(line.ev) }, after);
      w.weave(id, after);
      keys.set(k, id);
      setUnit(id, line, true);
      made.unit++;
      return null;
    },
    next(line) {
      const a = keys.get(str(line.from)), b = keys.get(str(line.to));
      if (a && g.node(a) && /^(end|끝)$/i.test(str(line.to))) { ended.add(a); return null; }
      if (!a || !b || !g.node(a) || !g.node(b)) return skip(line, '이을 업무가 없음');
      if (a === b || underIds(g, a).includes(b) || underIds(g, b).includes(a)) return skip(line, '자기 자신이나 상하위끼리는 이을 수 없음');
      w.tx.link('NEXT', a, b, { label: str(line.label, 60) });
      made.link++;
      return null;
    },
    in(line) { return io(line, 'INPUT'); },
    out(line) { return io(line, 'OUTPUT'); },
    share(line) { return io(line, 'SHARES'); },
    data(line) {
      const id = dataId(line, line.name);
      if (!id) return skip(line, '데이터 이름이 없음');
      const n = g.node(id);
      if (!free(n)) return null;
      const items = parseItems(list(line.items)), have = new Set(itemsOf(n).map((x) => x.name)), v = {};
      const kind = oneOf(line.kind, DATA_KINDS), detail = str(line.detail, 1000);
      if (kind) v.kind = kind;
      if (detail && !n.detail) v.detail = detail;
      if (items.length) v.items = JSON.stringify([...itemsOf(n), ...items.filter((x) => !have.has(x.name))]);
      if (flag(line.ext) && !g.ins(id, 'OUTPUT').length) v.isExternal = true;
      if (flag(line.final)) v.isFinal = true;
      w.tx.set(id, v);
      const owner = str(line.owner, 80), store = str(line.store, 80);
      if (owner && !g.outs(id, 'OWNED_BY').length) w.tx.link('OWNED_BY', id, w.named('Org', owner));
      if (store && !g.outs(id, 'STORED_IN').length) w.tx.link('STORED_IN', id, w.named('System', store));
      return null;
    },
    issue(line) {
      const u = keys.get(str(line.u)) || root, name = str(line.name, 400);
      if (!name) return skip(line, '문제점 내용이 없음');
      if (g.to(u, 'HAS_ISSUE').some((i) => norm(i.name) === norm(name))) return null;
      const id = w.tx.add('Issue', { name, kind: oneOf(line.kind, ISSUE_KINDS), effect: str(line.effect), idea: str(line.idea), inferred: guess(line.ev), author: who.name, updatedAt: w.now });
      w.tx.link('HAS_ISSUE', u, id);
      prove(id, line.ev);
      made.issue++;
      return null;
    },
    set(line) {
      const id = keys.get(str(line.k)), n = id && g.node(id);
      if (!n) return skip(line, '고칠 업무가 없음');
      if (!free(n)) { suggest(id, line); return null; }
      setUnit(id, line, false);
      made.set++;
      return null;
    },
    drop(line) {
      const id = keys.get(str(line.k)), n = id && g.node(id);
      if (!n) return skip(line, '뺄 업무가 없음');
      if (underIds(g, id).some((u) => !free(g.node(u)))) { suggest(id, line); return null; }
      w.removeUnit(id);
      made.drop++;
      return null;
    },
  };

  // 사람이 이미 확인한 것을 AI가 바꾸고 싶어 하면, 고치지 않고 의견으로 남깁니다.
  function suggest(id, line) {
    const parts = line.t === 'drop' ? ['이 업무는 빼는 편이 맞아 보입니다.']
      : [line.name && `이름: ${str(line.name, 200)}`, line.org && `담당: ${str(line.org)}`, line.detail && `설명: ${str(line.detail)}`, line.rule && `기준: ${str(line.rule)}`, line.effort && `걸리는 시간: ${str(line.effort)}`, line.freq && `주기·건수: ${str(line.freq)}`].filter(Boolean);
    if (!parts.length) return;
    const from = evidence(line.ev).map((a) => g.node(a).ord);
    w.comment(id, 'note', `보완 답변${from.length ? ` ${from.join(', ')}번` : ''}에 따른 제안입니다. ${parts.join(' / ')}`);
    made.set++;
  }

  function io(line, type) {
    const u = keys.get(str(line.u));
    if (!u || !g.node(u)) return skip(line, '데이터를 붙일 업무가 없음');
    const d = dataId(line, line.d);
    if (!d) return skip(line, '데이터 이름이 없음');
    if (type === 'INPUT') w.tx.link(type, d, u, { how: str(line.how, 80) });
    else if (type === 'OUTPUT') { w.tx.link(type, u, d, { how: str(line.how, 80) }); w.adopt(d); }
    else w.tx.link(type, u, d, { access: oneOf(line.access, ACCESS) || '조회' });
    made.link++;
    return null;
  }

  try {
    for (const line of inTurn(lines)) { const t = kindOf(line); if (t) HANDLE[t](line); else skip(line, '알 수 없는 줄'); }
    joinGaps(w, root, ended);
  } catch (e) { w.tx.rollback(); throw e; }
  return { ops: w.tx.ops, made, skipped, keys };
}

// 화살표가 일부만 적힌 묶음에서 빠진 순서를 채웁니다.
// 마지막이 아닌데 앞으로 나가는 화살표가 없는 업무는 바로 다음 업무로 이어진다고 봅니다.
// 다만 되돌아가는 화살표가 적힌 업무는, 다음 업무로 가는 다른 길이 있으면 되돌아가는 것으로 끝난 것입니다(미달 → 조정 → 다시 계산).
function joinGaps(w, root, ended) {
  const order = new Map(underIds(w.g, root).map((id, i) => [id, i]));
  for (const p of underIds(w.g, root)) {
    const kids = kidsOf(w.g, p).map((u) => u.id);
    if (kids.length < 2 || w.g.node(p).drawn || (!kids.some((k) => ended.has(k)) && !siblingLinks(w.g, p).some((l) => !l.implied))) continue;
    const gaps = kids.slice(0, -1).filter((k, i) => {
      if (ended.has(k)) return false;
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

// 글자 조각을 받아 줄마다 JSON으로 읽습니다. 응답이 중간에 끊기면 마지막 반쪽 줄은 버리고 그 수를 셉니다.
export class LineReader {
  constructor(onLine) { this.rest = ''; this.lines = []; this.bad = 0; this.onLine = onLine || (() => {}); }

  push(text) {
    this.rest += text;
    let at;
    while ((at = this.rest.indexOf('\n')) >= 0) { this.take(this.rest.slice(0, at)); this.rest = this.rest.slice(at + 1); }
  }

  end() { const last = this.rest; this.rest = ''; if (last.trim()) this.take(last); return this.lines; }

  take(raw) {
    const s = raw.trim().replace(/^```\w*$/, '').replace(/^[-*]\s+(?=\{)/, '').replace(/,$/, '');
    if (!s || s === '[' || s === ']') return;
    if (!s.startsWith('{')) return; // 설명하는 글은 그냥 넘깁니다
    try { const o = JSON.parse(s); this.lines.push(o); this.onLine(o); } catch { this.bad++; }
  }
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

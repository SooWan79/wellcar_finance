// 편집 명령. 누가(역할) 무엇을 바꿀 수 있는지와 확인·승인 상태의 규칙이 모두 여기 있습니다.
// 서버와 데모가 같은 명령을 실행합니다: run(graph, who, 이름, 인자) → { ops, label, result }
import { Tx, GraphError } from './graph.js';
import { LEVELS, GOALS, DATA_KINDS, UNIT_KINDS, COMMENT_KINDS, ORG_KINDS, orgKindOf, clean, NODES } from './schema.js';
import { kidIds, kidsOf, parentOf, underIds, findByName, itemsOf, hasOpenFix, ancestorsOf, isLeaf, levelNames, dataUnder } from './views.js';
import { orderWritten, commonParent } from './flow.js';
import { blockersOf } from './validate.js';
import { josa, say } from './words.js';

const fail = (message, code) => { throw new GraphError(message, code); };
const isLead = (who) => who.role === 'consultant' || who.role === 'admin';
const nameOf = (n) => n.name || n.title || '';
const quote = (n) => `‘${nameOf(n).replace(/\s+/g, ' ').slice(0, 40)}’`;
const eul = (n) => `${quote(n)}${josa(nameOf(n), '을', '를')}`;

// 확인·승인을 풀 때 함께 지우는 것
const REOPEN = { status: 'draft', checkedBy: '', checkedAt: '', approvedBy: '', approvedAt: '' };

class Work {
  constructor(g, who) { this.g = g; this.who = who; this.tx = new Tx(g); this.now = new Date().toISOString(); }

  unit(id) { const n = this.g.node(id); return n?.t === 'Unit' ? n : fail('업무를 찾을 수 없습니다. 다른 사람이 지웠을 수 있습니다.', 'gone'); }
  data(id) { const n = this.g.node(id); return n?.t === 'Data' ? n : fail('데이터를 찾을 수 없습니다. 다른 사람이 지웠을 수 있습니다.', 'gone'); }
  item(id) { const n = this.g.node(id); return n?.t === 'Unit' || n?.t === 'Data' ? n : fail('항목을 찾을 수 없습니다. 다른 사람이 지웠을 수 있습니다.', 'gone'); }

  // 승인된 것은 컨설턴트만 바꿀 수 있습니다.
  guard(id) {
    const n = this.g.node(id);
    if (n?.status === 'approved' && !isLead(this.who)) fail(`${quote(n)}은(는) 이미 승인되어 바꿀 수 없습니다. 고칠 내용이 있으면 수정 요청을 남겨 주세요.`, 'locked');
    return n;
  }

  // 내용을 고쳤을 때의 상태 규칙.
  // 승인된 것을 고치면 다시 초안이 됩니다. 현업이 확인한 것을 컨설턴트가 고치면 다시 확인을 받아야 합니다.
  // 이 사람이 고치면 확인·승인이 풀리는가. 현업이 고친 것은 현업이 확인한 것이므로 그대로 둡니다.
  unseals(n) { return n.status === 'approved' || (n.status === 'checked' && this.who.role !== 'sme'); }

  touch(id) {
    const n = this.guard(id), v = { author: this.who.name, updatedAt: this.now };
    if (this.unseals(n)) Object.assign(v, REOPEN);
    if (this.who.role === 'sme' && n.inferred) v.inferred = false; // 현업이 직접 고쳤으면 더는 추정이 아님
    this.tx.set(id, v);
  }

  // 화면에서 보던 값과 지금 값이 다르면 덮어쓰지 않고 알립니다.
  expect(id, was) {
    const n = this.g.node(id);
    for (const [k, v] of Object.entries(clean(was || {}, NODES[n.t]))) {
      if (n[k] !== v) { const e = new GraphError(`${eul(n)} 다른 사람이 방금 고쳤습니다. 바뀐 내용을 확인한 뒤 다시 저장하세요.`, 'conflict'); e.current = { [k]: n[k] }; throw e; }
    }
  }

  named(type, name, props = {}) {
    const text = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 120);
    if (!text) fail('이름을 입력하세요.');
    const old = findByName(this.g, type, text);
    if (old) return old.id;
    const extra = type === 'Data' ? { author: this.who.name, updatedAt: this.now } : type === 'Org' ? { kind: orgKindOf(text) } : {};
    return this.tx.add(type, { ...props, name: text, ...extra });
  }

  lastOrd(parent) { return Math.max(0, ...this.g.outs(parent, 'HAS').map((e) => e.ord)); }

  // 차례대로 이어진다고 보던 순서를 실제 화살표로 적습니다. 화살표를 하나만 고쳐도 나머지 순서가 사라지지 않게 합니다.
  writeOrder(parent) {
    if (!parent) return;
    if (!orderWritten(this.g, parent)) {
      const kids = kidIds(this.g, parent);
      kids.slice(1).forEach((k, i) => { if (!this.g.edge('NEXT', kids[i], k)) this.tx.link('NEXT', kids[i], k, { label: '' }); });
    }
    this.tx.set(parent, { drawn: true });
  }

  // 화살표를 긋거나 지우기 전에: 떠나는 업무의 내용이 바뀌는 것이고, 현업은 승인된 업무로 가는 화살표도 건드릴 수 없습니다.
  arrow(from, to) {
    const parent = commonParent(this.g, from, to);
    this.touch(from); this.guard(to); this.guard(parent);
    this.writeOrder(parent);
  }

  // 흐름에서 이 단위를 빼면서 앞뒤를 이어 줍니다.
  heal(id) {
    const ins = this.g.ins(id, 'NEXT'), outs = this.g.outs(id, 'NEXT');
    if (outs.length !== 1) return;
    for (const e of ins) if (e.from !== outs[0].to && !this.g.edge('NEXT', e.from, outs[0].to)) this.tx.link('NEXT', e.from, outs[0].to, { label: e.label });
  }

  // 순서가 직접 적힌 묶음이면 after 바로 뒤에 끼워 넣습니다. after가 없으면 맨 앞입니다.
  weave(id, after) {
    const parent = parentOf(this.g, id)?.id;
    if (!parent || !orderWritten(this.g, parent)) return;
    const siblings = new Set(kidIds(this.g, parent));
    if (!after) {
      const next = [...siblings].find((s) => s !== id);
      if (next) this.tx.link('NEXT', id, next, { label: '' });
      return;
    }
    const outs = this.g.outs(after, 'NEXT').filter((e) => siblings.has(e.to));
    if (this.g.node(after).kind !== 'decision' && outs.length === 1) {
      this.tx.unlink('NEXT', after, outs[0].to);
      this.tx.link('NEXT', id, outs[0].to, { label: '' });
    }
    this.tx.link('NEXT', after, id, { label: '' });
  }

  addUnit(parentId, props, after) {
    const parent = parentId ? this.unit(parentId) : null;
    const level = parent ? parent.level + 1 : 1;
    if (level > LEVELS.length) fail(`L${LEVELS.length}보다 더 나눌 수 없습니다.`);
    if (parent) this.guard(parentId);
    const name = String(props.name || '').trim();
    if (!name) fail('이름을 입력하세요.');
    const id = this.tx.add('Unit', { ...props, name: name.slice(0, 200), level, status: 'draft', author: this.who.name, updatedAt: this.now });
    if (parent) {
      const list = this.g.outs(parentId, 'HAS').sort((a, b) => a.ord - b.ord);
      const i = after ? list.findIndex((e) => e.to === after) : list.length - 1;
      const lo = i >= 0 ? list[i].ord : 0, hi = list[i + 1]?.ord ?? lo + 2;
      this.tx.link('HAS', parentId, id, { ord: (lo + hi) / 2 });
    }
    return id;
  }

  // 단위와 하위를 모두 지웁니다. 더는 쓰는 곳이 없는 데이터·문제점도 함께 정리합니다.
  removeUnit(id) {
    const ids = underIds(this.g, id).slice().reverse();
    const maybe = new Set();
    this.heal(id);
    for (const u of ids) {
      for (const e of [...this.g.outs(u, 'OUTPUT'), ...this.g.outs(u, 'SHARES')]) maybe.add(e.to);
      for (const e of this.g.ins(u, 'INPUT')) maybe.add(e.from);
      for (const e of this.g.outs(u, 'HAS_ISSUE')) if (this.g.ins(e.to, 'HAS_ISSUE').length === 1) this.tx.del(e.to);
      for (const e of this.g.ins(u, 'ON_ITEM')) this.tx.del(e.from);
      this.tx.del(u);
    }
    for (const d of maybe) this.dropIfUnused(d);
  }

  dropIfUnused(d) {
    const n = this.g.node(d);
    if (!n || n.status !== 'draft') return;
    if (this.g.ins(d, 'OUTPUT').length || this.g.outs(d, 'INPUT').length || this.g.ins(d, 'SHARES').length) return;
    for (const e of this.g.ins(d, 'ON_ITEM')) this.tx.del(e.from);
    this.tx.del(d);
  }

  // 만드는 곳이 처음 생긴 데이터는 더는 범위 밖 자료가 아닙니다. 정의를 확인할 책임도 만드는 업무로 옮겨 가므로,
  // 쓰는 쪽에서 해 둔 확인·승인은 풀고 만드는 쪽에서 다시 확인하게 합니다.
  adopt(d) {
    this.guard(d);
    if (this.g.ins(d, 'OUTPUT').length !== 1) return;
    const n = this.g.node(d), reopen = n.status === 'approved' || (n.status === 'checked' && this.who.role !== 'sme');
    this.tx.set(d, { isExternal: false, ...(reopen ? REOPEN : {}) });
  }

  comment(on, kind, body) {
    const id = this.tx.add('Comment', { kind, body, author: this.who.name, role: this.who.role, createdAt: this.now });
    this.tx.link('ON_ITEM', id, on);
    return id;
  }
}

const UNIT_FIELDS = ['name', 'detail', 'trigger', 'finish', 'measure', 'freq', 'effort', 'wait', 'mode', 'rule', 'kind'];
const DATA_FIELDS = ['name', 'kind', 'detail', 'items', 'isExternal', 'isFinal'];
export const FIELD_NAME = { name: '이름', detail: '설명', trigger: '시작 계기', finish: '끝나는 조건', measure: '지표·목표', freq: '주기·건수', effort: '걸리는 시간', wait: '기다리는 시간', mode: '처리 방식', rule: '기준·규칙', kind: '종류', items: '항목', isExternal: '범위 밖 자료 여부', isFinal: '최종 산출물 여부' };
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o && k in o).map((k) => [k, o[k]]));
const IO = { in: ['INPUT', 'Input'], out: ['OUTPUT', 'Output'], share: ['SHARES', '공유 데이터'] };

const COMMANDS = {
  // ── 프로젝트 ──
  'project.set': {
    lead: true,
    run(w, { props = {}, was }) {
      const v = pick(props, ['name', 'client', 'goal', 'scope', 'levelNames']);
      if ('name' in v && !String(v.name).trim()) fail('프로젝트 이름을 입력하세요.');
      if ('goal' in v && !GOALS[v.goal]) fail('프로젝트 목적을 고르세요.');
      if (!w.g.node('project')) w.tx.add('Meta', { createdAt: w.now, ...v }, 'project');
      else { w.expect('project', was); w.tx.set('project', v); }
      return { label: '프로젝트 정보를 고침' };
    },
  },

  // ── 업무 단위 ──
  'unit.add': {
    run(w, { parent = null, after = null, name, kind = 'work', props = {} }) {
      if (!parent && !isLead(w.who)) fail('맨 위 단계는 컨설턴트가 추가할 수 있습니다.', 'denied');
      if (after && parentOf(w.g, after)?.id !== parent) fail('같은 묶음 안의 업무 뒤에만 넣을 수 있습니다.');
      const last = after || kidIds(w.g, parent).at(-1) || null;
      const id = w.addUnit(parent, { ...pick(props, UNIT_FIELDS), name, kind: UNIT_KINDS[kind] ? kind : 'work' }, last);
      if (parent && w.g.node(id).level >= 4) w.weave(id, last);
      return { label: `${eul(w.g.node(id))} 추가함`, result: { id } };
    },
  },
  'unit.set': {
    run(w, { id, props, was }) {
      const n = w.unit(id), v = pick(props, UNIT_FIELDS);
      if ('name' in v && !String(v.name).trim()) fail('이름을 입력하세요.');
      if ('kind' in v && !UNIT_KINDS[v.kind]) fail('종류를 고르세요.');
      w.expect(id, pick(was, UNIT_FIELDS));
      const before = nameOf(n);
      const fields = Object.keys(v).filter((k) => n[k] !== clean({ [k]: v[k] }, NODES.Unit)[k]);
      if (!fields.length) return { label: '' };
      w.touch(id);
      w.tx.set(id, v);
      return { label: `‘${before}’의 ${fields.map((k) => FIELD_NAME[k]).join('·')} 고침` };
    },
  },
  'unit.place': {
    run(w, { id, parent, after = null }) {
      const n = w.unit(id), old = parentOf(w.g, id), dest = parent ?? old?.id;
      if (!dest) fail('맨 위 단계의 순서는 바꿀 수 없습니다.');
      if (w.unit(dest).level !== n.level - 1) fail(`L${n.level}은 L${n.level - 1} 아래로만 옮길 수 있습니다.`);
      if (after === id) return { label: '' };
      if (after && parentOf(w.g, after)?.id !== dest) fail('옮길 자리를 찾을 수 없습니다.');
      w.guard(old.id); w.guard(dest);
      // 앞뒤가 하나씩인 업무는 흐름에서도 함께 옮깁니다. 갈래가 있으면 화살표를 그대로 둡니다.
      const moved = old.id !== dest, simple = w.g.ins(id, 'NEXT').length <= 1 && w.g.outs(id, 'NEXT').length <= 1;
      const rethread = moved || (simple && orderWritten(w.g, dest));
      if (rethread) { w.heal(id); for (const e of [...w.g.ins(id, 'NEXT'), ...w.g.outs(id, 'NEXT')]) w.tx.unlink('NEXT', e.from, e.to); }
      w.tx.unlink('HAS', old.id, id);
      const list = w.g.outs(dest, 'HAS').sort((a, b) => a.ord - b.ord);
      const i = after ? list.findIndex((e) => e.to === after) : -1;
      const lo = i >= 0 ? list[i].ord : (list[0]?.ord ?? 1) - 2, hi = list[i + 1]?.ord ?? lo + 2;
      w.tx.link('HAS', dest, id, { ord: (lo + hi) / 2 });
      if (rethread) w.weave(id, after);
      w.touch(id);
      return { label: `${quote(n)}의 위치를 옮김` };
    },
  },
  'unit.del': {
    run(w, { id }) {
      const n = w.unit(id), all = underIds(w.g, id).map((u) => w.g.node(u));
      if (all.some((u) => u.status === 'approved')) fail('승인된 업무가 들어 있어 지울 수 없습니다. 먼저 승인을 취소하세요.', 'locked');
      if (!isLead(w.who) && all.some((u) => u.status !== 'draft')) fail('확인이 끝난 업무가 들어 있습니다. 컨설턴트에게 수정 요청을 남겨 주세요.', 'denied');
      if (w.g.ins(id, 'ABOUT').length && !isLead(w.who)) fail('인터뷰가 연결된 업무는 컨설턴트만 지울 수 있습니다.', 'denied');
      w.guard(parentOf(w.g, id)?.id);
      w.removeUnit(id);
      return { label: `${eul(n)} 지움${all.length > 1 ? ` (하위 ${all.length - 1}개 포함)` : ''}` };
    },
  },
  'unit.org': {
    run(w, { id, name, role = '주관' }) {
      const n = w.unit(id), text = String(name || '').trim(), same = text && findByName(w.g, 'Org', text);
      if (role !== '주관' && same && (w.g.edge('DONE_BY', id, same.id)?.role ?? '') === '주관') fail(`‘${same.name}’은(는) 이미 이 업무의 주관 부서입니다.`);
      w.touch(id);
      for (const e of w.g.outs(id, 'DONE_BY')) if ((e.role || '주관') === role) w.tx.unlink('DONE_BY', id, e.to);
      if (text) w.tx.link('DONE_BY', id, w.named('Org', text), { role });
      return { label: `${quote(n)}의 ${role} 부서를 ${text ? `‘${text}’(으)로 정함` : '비움'}` };
    },
  },
  'unit.system': {
    run(w, { id, name, remove = false }) {
      const n = w.unit(id);
      w.touch(id);
      if (remove) { const s = findByName(w.g, 'System', name); if (s) w.tx.unlink('USES', id, s.id); } else w.tx.link('USES', id, w.named('System', name));
      return { label: `${quote(n)}의 시스템 ‘${name}’ ${remove ? '뺌' : '추가함'}` };
    },
  },

  // ── 흐름 ──
  'flow.link': {
    run(w, { from, to, label = '' }) {
      const a = w.unit(from), b = w.unit(to);
      if (from === to) fail('같은 업무끼리는 이을 수 없습니다.');
      if (ancestorsOf(w.g, from).some((x) => x.id === to) || ancestorsOf(w.g, to).some((x) => x.id === from)) fail('상위 업무와 하위 업무는 순서로 이을 수 없습니다.');
      w.arrow(from, to);
      w.tx.link('NEXT', from, to, { label });
      return { label: `${quote(a)} 다음을 ${quote(b)}(으)로 이음` };
    },
  },
  'flow.unlink': {
    run(w, { from, to }) {
      const a = w.unit(from), b = w.unit(to);
      w.arrow(from, to);
      if (!w.tx.unlink('NEXT', from, to)) fail('이미 끊어진 흐름입니다.', 'gone');
      return { label: `${quote(a)}에서 ${quote(b)}(으)로 가는 흐름을 끊음` };
    },
  },

  'flow.reset': { // 직접 그은 화살표를 지우고 적힌 차례대로 다시 잇기(되돌이는 남김)
    run(w, { parent }) {
      const n = w.unit(parent), rank = new Map(kidIds(w.g, parent).map((k, i) => [k, i]));
      w.guard(parent);
      for (const k of rank.keys()) {
        const ahead = w.g.outs(k, 'NEXT').filter((e) => rank.has(e.to) && rank.get(e.to) > rank.get(k));
        if (ahead.length) w.touch(k);
        for (const e of ahead) w.tx.unlink('NEXT', k, e.to);
      }
      w.tx.set(parent, { drawn: false });
      return { label: `${quote(n)} 안의 순서를 차례대로 다시 이음` };
    },
  },

  // ── 데이터 ──
  'io.add': {
    run(w, { unit, dir, name, data, how = '', access = '조회' }) {
      const u = w.unit(unit), [type, title] = IO[dir] || fail('Input, Output, 공유 데이터 가운데 고르세요.');
      const d = data ? w.data(data).id : w.named('Data', name, { status: 'draft' });
      w.touch(unit);
      if (dir === 'in') w.tx.link(type, d, unit, { how });
      else w.tx.link(type, unit, d, dir === 'share' ? { access } : { how });
      if (dir === 'out') w.adopt(d);
      return { label: `${quote(u)}의 ${title}에 ${quote(w.g.node(d))} 추가함`, result: { id: d } };
    },
  },
  'io.del': {
    run(w, { unit, dir, data }) {
      const u = w.unit(unit), d = w.data(data), [type, title] = IO[dir] || fail('Input, Output, 공유 데이터 가운데 고르세요.');
      w.touch(unit);
      if (dir === 'out') w.guard(data);
      if (dir === 'in') w.tx.unlink(type, data, unit); else w.tx.unlink(type, unit, data);
      w.dropIfUnused(data);
      return { label: `${quote(u)}의 ${title}에서 ${quote(d)} 뺌` };
    },
  },
  'data.set': {
    run(w, { id, props, was }) {
      const n = w.data(id), v = pick(props, DATA_FIELDS);
      if ('name' in v) {
        if (!String(v.name).trim()) fail('이름을 입력하세요.');
        const twin = findByName(w.g, 'Data', v.name);
        if (twin && twin.id !== id) fail(`‘${twin.name}’이(가) 이미 있습니다. 같은 데이터라면 ‘합치기’를 쓰세요.`, 'twin');
      }
      if ('kind' in v && !DATA_KINDS.includes(v.kind)) fail('데이터 형태를 고르세요.');
      if ('items' in v) v.items = JSON.stringify(parseItems(v.items));
      w.expect(id, pick(was, DATA_FIELDS));
      const fields = Object.keys(v).filter((k) => n[k] !== v[k]);
      if (!fields.length) return { label: '' };
      w.touch(id);
      w.tx.set(id, v);
      return { label: `데이터 ${quote(n)}의 ${fields.map((k) => FIELD_NAME[k]).join('·')} 고침` };
    },
  },
  'data.owner': {
    run(w, { id, name }) {
      const n = w.data(id);
      w.touch(id);
      for (const e of w.g.outs(id, 'OWNED_BY')) w.tx.unlink('OWNED_BY', id, e.to);
      if (String(name || '').trim()) w.tx.link('OWNED_BY', id, w.named('Org', name));
      return { label: `데이터 ${quote(n)}의 책임 부서를 ${String(name || '').trim() ? `‘${name.trim()}’(으)로 정함` : '비움'}` };
    },
  },
  'data.store': {
    run(w, { id, name }) {
      const n = w.data(id);
      w.touch(id);
      for (const e of w.g.outs(id, 'STORED_IN')) w.tx.unlink('STORED_IN', id, e.to);
      if (String(name || '').trim()) w.tx.link('STORED_IN', id, w.named('System', name));
      return { label: `데이터 ${quote(n)}의 원본 위치를 ${String(name || '').trim() ? `‘${name.trim()}’(으)로 정함` : '비움'}` };
    },
  },
  'data.merge': {
    lead: true,
    run(w, { from, to }) {
      const a = w.data(from), b = w.data(to);
      if (from === to) fail('서로 다른 데이터 둘을 고르세요.');
      if (a.status === 'approved') fail('승인된 데이터는 합쳐 없앨 수 없습니다. 먼저 승인을 취소하세요.', 'locked');
      w.touch(to);
      for (const e of w.g.outs(from, 'INPUT')) w.tx.link('INPUT', to, e.to, { how: w.g.edge('INPUT', to, e.to)?.how || e.how });
      for (const e of w.g.ins(from, 'OUTPUT')) w.tx.link('OUTPUT', e.from, to, { how: w.g.edge('OUTPUT', e.from, to)?.how || e.how });
      for (const e of w.g.ins(from, 'SHARES')) w.tx.link('SHARES', e.from, to, { access: w.g.edge('SHARES', e.from, to)?.access || e.access });
      for (const t of ['STORED_IN', 'OWNED_BY']) if (!w.g.outs(to, t).length) for (const e of w.g.outs(from, t)) w.tx.link(t, to, e.to);
      for (const e of w.g.outs(from, 'EVIDENCE')) w.tx.link('EVIDENCE', to, e.to);
      const items = itemsOf(b), have = new Set(items.map((x) => x.name));
      w.tx.set(to, {
        items: JSON.stringify([...items, ...itemsOf(a).filter((x) => !have.has(x.name))]),
        detail: b.detail || a.detail, isExternal: b.isExternal || a.isExternal, isFinal: b.isFinal || a.isFinal,
      });
      for (const e of w.g.ins(from, 'ON_ITEM')) w.tx.del(e.from);
      w.tx.del(from);
      return { label: `데이터 ${eul(a)} ${quote(b)}에 합침`, result: { id: to } };
    },
  },
  'data.del': {
    run(w, { id }) {
      const n = w.data(id);
      if (n.status === 'approved') fail('승인된 데이터입니다. 먼저 승인을 취소하세요.', 'locked');
      if (!isLead(w.who) && n.status !== 'draft') fail('확인이 끝난 데이터입니다. 컨설턴트에게 수정 요청을 남겨 주세요.', 'denied');
      for (const u of new Set([...w.g.outs(id, 'INPUT').map((e) => e.to), ...w.g.ins(id, 'OUTPUT').map((e) => e.from), ...w.g.ins(id, 'SHARES').map((e) => e.from)])) w.touch(u);
      for (const e of w.g.ins(id, 'ON_ITEM')) w.tx.del(e.from);
      w.tx.del(id);
      return { label: `데이터 ${eul(n)} 지움` };
    },
  },

  // ── 문제점 ──
  'issue.add': {
    run(w, { unit, name, kind = '', effect = '', idea = '' }) {
      const u = w.unit(unit);
      if (!String(name || '').trim()) fail('문제점을 입력하세요.');
      w.touch(unit);
      const id = w.tx.add('Issue', { name: String(name).trim(), kind, effect, idea, author: w.who.name, updatedAt: w.now });
      w.tx.link('HAS_ISSUE', unit, id);
      return { label: `${quote(u)}에 문제점을 적음`, result: { id } };
    },
  },
  'issue.set': {
    run(w, { id, props, was }) {
      if (!w.g.is(id, 'Issue')) fail('문제점을 찾을 수 없습니다.', 'gone');
      const v = pick(props, ['name', 'kind', 'effect', 'idea']);
      if ('name' in v && !String(v.name).trim()) fail('문제점을 입력하세요.');
      w.expect(id, pick(was, ['name', 'kind', 'effect', 'idea']));
      for (const u of w.g.from(id, 'HAS_ISSUE')) w.touch(u.id);
      w.tx.set(id, { ...v, author: w.who.name, updatedAt: w.now, ...(w.who.role === 'sme' ? { inferred: false } : {}) });
      return { label: '문제점을 고침' };
    },
  },
  'issue.del': {
    run(w, { id }) {
      if (!w.g.is(id, 'Issue')) fail('문제점을 찾을 수 없습니다.', 'gone');
      for (const u of w.g.from(id, 'HAS_ISSUE')) w.touch(u.id);
      w.tx.del(id);
      return { label: '문제점을 지움' };
    },
  },

  // ── 부서·시스템 이름 ──
  'name.set': {
    lead: true,
    run(w, { id, name, kind }) {
      const n = w.g.node(id);
      if (n?.t !== 'Org' && n?.t !== 'System') fail('부서나 시스템을 찾을 수 없습니다.', 'gone');
      if (kind !== undefined && (n.t !== 'Org' || !ORG_KINDS.includes(kind))) fail(`${ORG_KINDS.join(', ')} 가운데 고르세요.`);
      const text = String(name ?? n.name).trim().replace(/\s+/g, ' ').slice(0, 120);
      if (!text) fail('이름을 입력하세요.');
      const twin = findByName(w.g, n.t, text);
      if (twin && twin.id !== id) { // 이미 있는 이름으로 바꾸면 하나로 합칩니다
        for (const t of n.t === 'Org' ? ['DONE_BY', 'OWNED_BY'] : ['USES', 'STORED_IN']) {
          for (const e of w.g.ins(id, t)) { const had = w.g.edge(t, e.from, twin.id); if (!had || (t === 'DONE_BY' && e.role === '주관')) w.tx.link(t, e.from, twin.id, t === 'DONE_BY' ? { role: e.role } : {}); } // 두 이름이 한 업무에 함께 있으면 주관이 남습니다
        }
        w.tx.del(id);
        return { label: `${eul(n)} ${quote(twin)}에 합침`, result: { id: twin.id } };
      }
      const before = nameOf(n);
      if (!w.tx.set(id, { name: text, ...(kind ? { kind } : {}) })) return { label: '' };
      return { label: text === before ? `‘${text}’을(를) ${kind}(으)로 구분함` : `‘${before}’의 이름을 ‘${text}’(으)로 바꿈` };
    },
  },

  // ── 검토 ──
  'review.check': {
    run(w, { ids, deep = false }) {
      const done = [], skipped = [];
      for (const id of spread(w, ids, deep)) {
        const n = w.item(id);
        if (n.status !== 'draft') continue;
        if (hasOpenFix(w.g, id)) { skipped.push({ id, why: '풀리지 않은 수정 요청이 있음' }); continue; }
        w.tx.set(id, { status: 'checked', checkedBy: w.who.name, checkedAt: w.now });
        done.push(id);
      }
      const by = w.who.role === 'sme' ? '' : ' (컨설턴트가 대신)';
      return { label: done.length ? `${many(w, done)} 현업 확인${by}` : '', result: { done: done.length, skipped } };
    },
  },
  'review.approve': {
    lead: true,
    run(w, { ids, deep = false }) {
      const done = [], skipped = [];
      const blockers = blockersOf(w.g);
      for (const id of spread(w, ids, deep)) {
        const n = w.item(id);
        if (n.status === 'approved') continue;
        const why = n.status !== 'checked' ? '현업 확인 전' : hasOpenFix(w.g, id) ? '풀리지 않은 수정 요청이 있음' : blockers.get(id);
        if (why) { skipped.push({ id, why }); continue; }
        done.push(id);
      }
      for (const id of done) w.tx.set(id, { status: 'approved', approvedBy: w.who.name, approvedAt: w.now });
      return { label: done.length ? `${many(w, done)} 승인` : '', result: { done: done.length, skipped } };
    },
  },
  'review.reopen': {
    lead: true,
    run(w, { ids, deep = false }) {
      const done = spread(w, ids, deep).filter((id) => w.tx.set(id, REOPEN));
      return { label: done.length ? `${many(w, done)} 다시 초안으로 돌림` : '', result: { done: done.length } };
    },
  },
  'comment.add': {
    run(w, { on, kind = 'note', body }) {
      const n = w.item(on), text = String(body || '').trim();
      if (!text) fail('내용을 입력하세요.');
      if (!COMMENT_KINDS[kind]) fail('종류를 고르세요.');
      const id = w.comment(on, kind, text.slice(0, 2000));
      return { label: `${quote(n)}에 ${COMMENT_KINDS[kind]}${josa(COMMENT_KINDS[kind], '을', '를')} 남김`, result: { id } };
    },
  },
  'comment.done': {
    run(w, { id, done = true }) {
      const c = w.g.node(id);
      if (c?.t !== 'Comment') fail('의견을 찾을 수 없습니다.', 'gone');
      if (c.kind === 'fix' && done && !isLead(w.who) && c.author !== w.who.name) fail('수정 요청은 남긴 사람이나 컨설턴트가 풀 수 있습니다.', 'denied');
      w.tx.set(id, { done, doneBy: done ? w.who.name : '', doneAt: done ? w.now : '' });
      return { label: `${COMMENT_KINDS[c.kind]}${josa(COMMENT_KINDS[c.kind], '을', '를')} ${done ? '해결함' : '다시 엶'}` };
    },
  },
  'waive.add': {
    lead: true,
    run(w, { on, rule, reason }) {
      const n = w.item(on);
      if (!String(reason || '').trim()) fail('예외로 인정하는 까닭을 적어 주세요.');
      const id = w.tx.add('Waiver', { rule, reason: String(reason).trim(), author: w.who.name, createdAt: w.now });
      w.tx.link('ON_ITEM', id, on);
      return { label: `${quote(n)}의 검증 결과를 예외로 인정함` };
    },
  },
  'waive.del': {
    lead: true,
    run(w, { id }) {
      if (!w.g.is(id, 'Waiver')) fail('예외 인정을 찾을 수 없습니다.', 'gone');
      w.tx.del(id);
      return { label: '예외 인정을 거둠' };
    },
  },

  // ── 인터뷰 ──
  'interview.add': {
    lead: true,
    run(w, { title = '', person = '', dept = '', mode = 'ai', unit, path }) {
      let id = unit;
      if (id) { if (w.unit(id).level !== 3) fail(`인터뷰는 L3 ${levelNames(w.g)[2]} 단위로 만듭니다.`); } else {
        const names = (path || []).map((s) => String(s || '').trim());
        if (names.length !== 3 || names.some((s) => !s)) fail('어느 업무의 인터뷰인지 L1~L3 이름을 채워 주세요.');
        let parent = null;
        for (const [i, name] of names.entries()) {
          const pool = parent ? kidsOf(w.g, parent) : w.g.all('Unit').filter((u) => u.level === 1);
          const hit = pool.find((u) => u.name.replace(/\s/g, '') === name.replace(/\s/g, ''));
          parent = hit ? hit.id : w.addUnit(parent, { name });
          if (i === 2) id = parent;
        }
      }
      const v = w.tx.add('Interview', { title: String(title).trim() || `${w.g.node(id).name} 인터뷰`, person, dept, mode: mode === 'form' ? 'form' : 'ai', stage: 'outline', createdAt: w.now, author: w.who.name });
      w.tx.link('ABOUT', v, id);
      return { label: `${quote(w.g.node(id))} 인터뷰를 시작함`, result: { id: v, unit: id } };
    },
  },
  'interview.set': {
    lead: true,
    run(w, { id, props }) {
      if (!w.g.is(id, 'Interview')) fail('인터뷰를 찾을 수 없습니다.', 'gone');
      w.tx.set(id, pick(props, ['title', 'person', 'dept', 'mode', 'status']));
      return { label: '인터뷰 정보를 고침' };
    },
  },
  'interview.del': {
    lead: true,
    run(w, { id }) {
      const n = w.g.node(id);
      if (n?.t !== 'Interview') fail('인터뷰를 찾을 수 없습니다.', 'gone');
      for (const a of w.g.outs(id, 'ASKED')) w.tx.del(a.to);
      w.tx.del(id);
      return { label: `인터뷰 ${eul(n)} 지움` };
    },
  },
  'answer.set': {
    run(w, { id, body, was }) {
      const n = w.g.node(id);
      if (n?.t !== 'Answer') fail('답변을 찾을 수 없습니다.', 'gone');
      w.expect(id, pick(was, ['body']));
      const text = String(body || '').trim().slice(0, 20000);
      if (text === n.body) return { label: '' };
      w.tx.set(id, { body: text, answeredAt: n.answeredAt || w.now, author: n.author || w.who.name, used: false }); // 고친 답은 다시 반영할 수 있게 합니다
      return { label: `인터뷰 답변 ${n.ord}번을 고침` };
    },
  },
};

const many = (w, ids) => (ids.length === 1 ? quote(w.g.node(ids[0])) : `${quote(w.g.node(ids[0]))} 외 ${ids.length - 1}건`);

// 묶음으로 확인·승인할 때: 하위 단위와 거기서 책임지는 데이터까지 펼칩니다.
function spread(w, ids, deep) {
  if (!Array.isArray(ids) || !ids.length) fail('항목을 고르세요.');
  if (!deep) return [...new Set(ids)];
  const out = new Set();
  for (const id of ids) {
    if (!w.g.is(id, 'Unit')) { out.add(id); continue; }
    for (const u of underIds(w.g, id)) out.add(u);
    for (const d of dataUnder(w.g, id)) out.add(d.id);
  }
  return [...out];
}

// 데이터 항목: [{ name, note }] 또는 줄·쉼표로 나눈 글
export function parseItems(value) {
  let list = value;
  if (typeof value === 'string') { try { list = JSON.parse(value); } catch { list = value.split(/[\n,]/); } }
  if (!Array.isArray(list)) return [];
  const seen = new Set(), out = [];
  for (const x of list) {
    const name = String(typeof x === 'object' && x ? x.name ?? '' : x ?? '').trim().slice(0, 80);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const note = typeof x === 'object' && x ? String(x.note ?? '').trim().slice(0, 200) : '';
    out.push(note ? { name, note } : { name });
    if (out.length >= 80) break;
  }
  return out;
}

export function run(g, who, name, args = {}) {
  const cmd = COMMANDS[name];
  if (!cmd) fail(`알 수 없는 명령입니다: ${name}`);
  if (cmd.lead && !isLead(who)) fail('컨설턴트만 할 수 있는 일입니다.', 'denied');
  const w = new Work(g, who);
  try {
    const { label, result = null } = cmd.run(w, args || {});
    return { ops: w.tx.ops, label: say(label), result };
  } catch (e) {
    w.tx.rollback();
    throw e;
  }
}

// 되돌리기 뒤에: 내용이 달라진 업무와 데이터에 고칠 때와 같은 규칙을 적용합니다. ops는 이미 그래프에 반영된 되돌림 묶음이고, at은 되돌린 변경이 있었던 때입니다.
// - 현업은 승인된 것을 되돌릴 수 없습니다.
// - 확인·승인 상태까지 함께 돌아온 것은 그때 확인한 내용 그대로이므로 둡니다.
// - 그 변경 뒤에 확인·승인한 것은 확인한 내용이 달라지므로 다시 초안으로 엽니다. 현업이 고친 것을 컨설턴트가 되돌릴 때도 같습니다.
const MARKS = new Set([...Object.keys(REOPEN), 'author', 'updatedAt', 'inferred', 'drawn']);
const HOLDER = { NEXT: 'from', OUTPUT: 'from', SHARES: 'from', DONE_BY: 'from', USES: 'from', HAS_ISSUE: 'from', STORED_IN: 'from', OWNED_BY: 'from', INPUT: 'to' };
export function reopen(g, who, ops, at = '') {
  const w = new Work(g, who), settled = new Set(), changed = new Set(), touched = new Set(), moved = ops.some((o) => o.t === 'HAS');
  for (const o of ops) {
    if (o.op === 'add') settled.add(o.id);
    else if (o.op === 'set') {
      if ('status' in o.v) settled.add(o.id);
      if ('author' in o.v || 'updatedAt' in o.v) touched.add(o.id);
      if (Object.keys(o.v).some((k) => !MARKS.has(k))) for (const id of o.t === 'Issue' ? g.from(o.id, 'HAS_ISSUE').map((u) => u.id) : [o.id]) changed.add(id);
    } else if (o.t === 'HAS') w.guard(o.from); // 업무를 넣고 빼는 일은 묶음(상위 업무)의 내용이 바뀌는 것입니다
    else if (HOLDER[o.t] && !(moved && o.t === 'NEXT')) changed.add(o[HOLDER[o.t]]);
  }
  for (const id of changed) {
    const n = w.guard(id);
    if (settled.has(id) || !['Unit', 'Data'].includes(n?.t) || !w.unseals(n)) continue;
    if (touched.has(id) || n.checkedAt > at || n.approvedAt > at) w.touch(id);
  }
  return w.tx.ops;
}

export { Work, isLeaf };

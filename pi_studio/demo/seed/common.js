// 데모 자료를 그래프에 넣는 공용 도우미. 화면에서 하는 것과 같은 명령과 줄 형식을 씁니다.
import { Tx } from '../../core/graph.js';
import { run } from '../../core/edit.js';
import { applyLines, keyMapOf } from '../../core/lines.js';
import { parseOutline } from '../../core/outline.js';
import { slotsFor, noteOf } from '../../core/interview.js';

export const LEAD = { name: '이컨설턴트', role: 'consultant' };

export class Seeder {
  constructor(g, start) { this.g = g; this.clock = Date.parse(start); this.log = []; }

  // 데모의 시각: 부를 때마다 조금씩 흐릅니다.
  at(minutes = 7) { this.clock += minutes * 60000; return new Date(this.clock).toISOString(); }

  keep(who, label, ops) { if (ops.length) this.log.push({ at: this.at(), author: who.name, role: who.role, label, ops }); }

  do(who, name, args) {
    const { ops, label, result } = run(this.g, who, name, args);
    const at = this.at();
    // 시각이 모두 같아지지 않게 데모 시각으로 바꿔 적습니다.
    for (const o of ops) if (o.v) for (const k of ['createdAt', 'updatedAt', 'doneAt']) if (o.v[k]) { o.v[k] = at; if (o.op === 'add' || o.op === 'set') this.g.apply([{ op: 'set', t: o.t, id: o.id, v: { [k]: at } }]); }
    if (ops.length) this.log.push({ at, author: who.name, role: who.role, label, ops });
    return result;
  }

  // 인터뷰와 문답을 넣고 { id, unit, answers }를 돌려줍니다.
  interview({ path, person, dept, by, answers }, { used = true } = {}) {
    const goal = this.g.node('project')?.goal || 'redesign', known = new Map(slotsFor(goal).map((s) => [s.id, s]));
    const { id, unit } = this.do(LEAD, 'interview.add', { path, person, dept });
    const who = { name: by, role: 'sme' }, coverage = {}, ids = [];
    answers.forEach(([slot, question, body, more = {}], i) => {
      const tx = new Tx(this.g), asked = this.at(1), answered = this.at(4);
      const a = tx.add('Answer', { ord: i + 1, slot, kind: 'ask', question, why: more.why || known.get(slot)?.why || '', ack: more.ack || '', body, askedAt: asked, answeredAt: answered, author: by, used });
      tx.link('ASKED', id, a);
      ids.push(a);
      if (known.has(slot)) coverage[slot] = { s: more.state || 'full', note: more.note || noteOf(body) };
      this.log.push({ at: answered, author: who.name, role: who.role, label: '인터뷰에 답함', ops: tx.ops });
    });
    const tx = new Tx(this.g);
    tx.set(id, { coverage: JSON.stringify(coverage), stage: 'done' });
    this.keep(LEAD, '인터뷰 질문을 마침', tx.ops);
    return { id, unit, answers: ids };
  }

  // 텍스트로 적은 분해를 넣습니다. [3,7]처럼 적은 번호는 근거 답변입니다.
  outline(iv, text, label, extra = []) {
    const { lines, problems } = parseOutline(text);
    if (problems.length) throw new Error(problems.join('\n'));
    const r = applyLines(this.g, [...lines, ...extra], { root: iv.unit, answers: iv.answers, keys: keyMapOf(this.g, iv.unit) });
    if (r.skipped.length) throw new Error(JSON.stringify(r.skipped, null, 1));
    this.keep({ name: 'AI', role: 'consultant' }, label, r.ops);
    return r;
  }
}

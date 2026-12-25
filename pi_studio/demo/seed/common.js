// 데모 자료를 그래프에 넣는 공용 도우미. 화면에서 하는 것과 같은 명령과 줄 형식을 씁니다.
import { Tx } from '../../core/graph.js';
import { run } from '../../core/edit.js';
import { applyLines, keyMapOf } from '../../core/lines.js';
import { parseOutline } from '../../core/outline.js';
import { slotsFor, noteOf, answersOf } from '../../core/interview.js';
import { RULES, check } from '../../core/validate.js';
import { findByName } from '../../core/views.js';
import { signOf } from '../../core/words.js';

export const LEAD = { name: '이컨설턴트', role: 'consultant' };
const AI = { name: 'AI', role: 'consultant' };
const TIMES = ['createdAt', 'updatedAt', 'doneAt', 'askedAt', 'answeredAt', 'checkedAt', 'approvedAt'];

export class Seeder {
  constructor(g, start) { this.g = g; this.start(start); this.log = []; }

  // 데모의 시각: 부를 때마다 조금씩 흐릅니다.
  start(at) { this.clock = Date.parse(at); }
  at(minutes = 7) { this.clock += minutes * 60000; return new Date(this.clock).toISOString(); }

  // 한 일을 이력에 적습니다. 실제 시각으로 찍힌 값은 데모 시각으로 바꿔, 언제 만들어도 같은 자료가 되게 합니다.
  keep(who, label, ops, { stamped = false } = {}) {
    if (!ops.length) return;
    const at = this.at();
    if (!stamped) for (const o of ops) for (const k of TIMES) if (o.v?.[k]) { o.v[k] = at; if (this.g.node(o.id)) this.g.apply([{ op: 'set', t: o.t, id: o.id, v: { [k]: at } }]); }
    this.log.push({ at, author: who.name, role: who.role, label, ops });
  }

  id(name, type = 'Unit') { const n = findByName(this.g, type, name); if (!n) throw new Error(`데모 자료에 없음: ${name}`); return n.id; }

  do(who, name, args) {
    const { ops, label, result } = run(this.g, who, name, args);
    this.keep(who, label, ops);
    return result;
  }

  // 인터뷰와 문답을 넣고 { id, unit, by, answers }를 돌려줍니다. answers는 근거 번호 순의 답변 id입니다.
  // heard에는 다른 질문에 답하면서 함께 알게 된 것을 적습니다. { owner: ['full', '들은 내용'] }
  interview({ path, person, dept, by, answers, heard = {} }) {
    const goal = this.g.node('project').goal, known = new Map(slotsFor(goal).map((s) => [s.id, s]));
    const { id, unit } = this.do(LEAD, 'interview.add', { path, person, dept });
    const iv = { id, unit, by: { name: signOf({ name: by, dept, role: 'sme' }), role: 'sme' }, answers: [] }, coverage = {}; // 초대받은 현업의 기록과 같은 이름 꼴
    for (const [slot, question, body, more = {}] of answers) {
      this.answer(iv, { slot, question, body, why: known.get(slot)?.why, used: true });
      coverage[slot] = { s: more.state || 'full', note: more.note || noteOf(body) };
    }
    for (const [slot, [s, note]] of Object.entries(heard)) coverage[slot] = { s, note };
    const tx = new Tx(this.g);
    tx.set(id, { coverage: JSON.stringify(coverage), stage: 'done' });
    this.keep(LEAD, '인터뷰 질문을 마침', tx.ops);
    return iv;
  }

  answer(iv, { slot, question, body = '', why = '', kind = 'ask', used = false }) {
    const tx = new Tx(this.g), asked = this.at(1), answered = body ? this.at(4) : '';
    const a = tx.add('Answer', { ord: (answersOf(this.g, iv.id).at(-1)?.ord || 0) + 1, slot, kind, question, why, body, askedAt: asked, answeredAt: answered, author: body ? iv.by.name : '', used });
    tx.link('ASKED', iv.id, a);
    iv.answers.push(a);
    if (body) this.keep(iv.by, '인터뷰에 답함', tx.ops, { stamped: true }); else this.keep(LEAD, '보완 질문을 만듦', tx.ops, { stamped: true });
  }

  // 검증에서 나온 문제를 물은 보완 질문. 답이 없으면 아직 기다리는 질문입니다.
  follow(iv, rows, { used = true } = {}) {
    for (const [rule, name, question, body = ''] of rows) {
      const f = check(this.g).find((x) => x.rule === rule && x.name === name);
      if (!f) throw new Error(`데모 자료의 검증 결과에 없음: ${rule} ${name}`);
      this.answer(iv, { slot: f.key, kind: 'follow', question: question || RULES[rule].ask(f), why: `${RULES[rule].title}: ${f.text}`, body, used: used && !!body });
    }
  }

  // 텍스트로 적은 분해를 넣습니다. [3,7]처럼 적은 번호는 근거 답변입니다.
  outline(iv, text, label, extra = []) {
    const { lines, problems } = parseOutline(text);
    if (problems.length) throw new Error(problems.join('\n'));
    this.lines(iv, [...lines, ...extra], label);
  }

  lines(iv, lines, label, { patch = false } = {}) {
    const r = applyLines(this.g, lines, { root: iv.unit, answers: iv.answers, keys: keyMapOf(this.g, iv.unit), patch });
    if (r.skipped.length) throw new Error(JSON.stringify(r.skipped, null, 1));
    this.keep(AI, label, r.ops);
  }
}

// [이름, 형태, 설명, 항목, 나머지] → 데이터 줄
export const dataLines = (rows) => rows.map(([name, kind, detail, items, more = {}]) => ({ t: 'data', name, kind, detail, items, ...more }));

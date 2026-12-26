// 프로젝트 하나를 맡는 서비스. 명령 실행, 저장, 이력, 되돌리기와 AI 작업(질문·분해·보완 반영)을 한곳에서 합니다.
// 서버는 그래프DB 저장소를, 데모는 브라우저 저장소를 끼워 같은 코드를 씁니다.
import { Graph, GraphError, Tx, invert, undoBlocker } from './graph.js';
import { run, reopen } from './edit.js';
import { applyLines, keyMapOf, LineReader } from './lines.js';
import { parseOutline } from './outline.js';
import { askPrompt, parseAsk, peekAsk, ASK_SCHEMA, skeletonPrompt, detailPrompt, patchPrompt, sampleAnswerPrompt, sourcesOf } from './prompts.js';
import { readCoverage, scriptedQuestion, judgePlain, judgeAll, noteOf, pendingOf, answersOf, slotsFor, isDontKnow, openSlots } from './interview.js';
import { kidsOf, underIds, shortCode, processOf, isLeaf } from './views.js';
import { openFindings, RULES } from './validate.js';
import { say } from './words.js';

const KEEP = 400; // 다른 화면이 뒤따라올 수 있게 메모리에 남겨 두는 최근 변경 수
const deny = (message, code = 'bad') => { throw new GraphError(message, code); };
const isLead = (who) => who.role === 'consultant' || who.role === 'admin';

export class Studio {
  constructor({ store, graph, seq = 0, ai = null, parallel = 3 }) {
    Object.assign(this, { store, g: graph, seq, ai, parallel });
    this.recent = [];
    this.queue = Promise.resolve();
    this.jobs = new Map(); // 진행 중인 AI 작업: 업무 id → 이름
  }

  static async open(store, options = {}) {
    const { nodes, edges, seq } = await store.load();
    return new Studio({ store, graph: Graph.from({ nodes, edges }), seq, ...options });
  }

  snapshot() { return { seq: this.seq, graph: this.g.toJSON() }; }

  // since 뒤의 변경. 너무 오래돼 남아 있지 않으면 통째로 다시 받으라고 알립니다.
  since(seq) {
    if (seq === this.seq) return { seq, changes: [] };
    const changes = this.recent.filter((c) => c.seq > seq);
    if (seq > this.seq || changes.length !== this.seq - seq) return { seq: this.seq, reload: true };
    return { seq: this.seq, changes };
  }

  // 변경은 한 번에 하나씩: 만들어 보고 → 저장하고 → 저장이 끝나면 그래프에 반영합니다.
  // 저장되지 않은 것은 어느 화면에도 보이지 않고, 중간에 실패하면 아무것도 바뀌지 않습니다.
  commit(who, make, extra = {}) {
    const job = async () => {
      const { ops, label: raw, result = null, ...rest } = this.g.draft(make), label = say(raw);
      if (!ops.length) return { seq: this.seq, ops, result, label: '', ...rest };
      const change = { seq: this.seq + 1, at: new Date().toISOString(), author: who.name, role: who.role, label, ...extra };
      await this.store.apply(ops, change);
      this.g.apply(ops);
      this.seq = change.seq;
      this.recent.push({ ...change, ops });
      if (this.recent.length > KEEP) this.recent.splice(0, this.recent.length - KEEP);
      return { seq: this.seq, ops, result, label, ...rest };
    };
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => {});
    return next;
  }

  exec(who, name, args) { return this.commit(who, (g) => run(g, who, name, args)); }

  // 이미 적힌 이력을 처음부터 그대로 다시 실행합니다(예시 프로젝트 만들기).
  async replay(log) { for (const { ops, label, author, role, at } of log) await this.commit({ name: author, role }, (g) => { g.apply(ops); return { ops, label }; }, { at }); }

  history(options) { return this.store.changes(options); }

  async undo(who, seq) {
    const [change] = await this.store.changes({ limit: 1, before: seq + 1 });
    if (!change || change.seq !== seq) deny('이력을 찾을 수 없습니다.', 'gone');
    if (!isLead(who) && (change.author !== who.name || change.role !== who.role)) deny('다른 사람이 고친 것은 컨설턴트만 되돌릴 수 있습니다.', 'denied');
    return this.commit(who, (g) => {
      const why = undoBlocker(g, change.ops);
      if (why) deny(`되돌릴 수 없습니다. ${why}`, 'conflict');
      const ops = invert(change.ops);
      g.apply(ops);
      return { ops: [...ops, ...reopen(g, who, ops, change.at)], label: `되돌림: ${change.label}` };
    }, { undoOf: seq });
  }

  // 텍스트로 한꺼번에 넣기. 맡은 단위 아래에 붙입니다.
  async outline(who, unitId, text) {
    const unit = this.g.node(unitId);
    if (unit?.t !== 'Unit' || unit.level < 3) deny('L3 업무나 그 아래 단위를 고르세요.');
    const l3 = processOf(this.g, unitId).id, base = unitId === l3 ? '' : shortCode(this.g, unitId);
    const { lines, problems } = parseOutline(text, { base });
    if (!lines.length) deny('넣을 내용이 없습니다.');
    return this.commit(who, (g) => {
      const keys = keyMapOf(g, l3), shift = kidsOf(g, unitId).length;
      const r = applyLines(g, shift ? renumber(lines, base, shift) : lines, { root: l3, keys, who, stated: true, into: unitId });
      return { ops: r.ops, label: r.made.unit ? `텍스트로 ‘${unit.name}’ 아래에 ${r.made.unit}개 업무를 넣음` : `텍스트로 ‘${unit.name}’의 정의를 채움`, result: { ...r.made, problems: [...problems, ...r.skipped.map((s) => s.why)] } };
    });
  }

  // ── 인터뷰 ───────────────────────────────────────────────

  interview(id) {
    const v = this.g.node(id);
    if (v?.t !== 'Interview') deny('인터뷰를 찾을 수 없습니다.', 'gone');
    const l3 = this.g.to(id, 'ABOUT')[0];
    if (!l3) deny('인터뷰가 가리키는 업무가 지워졌습니다.', 'gone');
    return { v, l3: l3.id, goal: this.g.node('project')?.goal || 'redesign' };
  }

  // 답을 저장하고 다음 질문을 만듭니다. answer가 없으면 첫 질문(또는 이어서 할 질문)을 만듭니다.
  async ask(who, id, { answer = null, on = () => {}, signal } = {}) {
    if (answer) await this.saveAnswer(who, id, answer);
    const { v, l3, goal } = this.interview(id);
    if (pendingOf(this.g, id).some((a) => a.kind === 'ask')) return { asked: false };
    const lock = `ask:${id}`;
    if (this.jobs.has(lock)) deny('다음 질문을 만들고 있습니다.', 'busy');
    this.jobs.set(lock, '질문');
    try {
      let next = null, note = '';
      // 첫 질문은 늘 같으므로 기다리지 않게 준비된 것을 씁니다. 들은 말이 있을 때부터 AI가 고릅니다.
      if (v.mode === 'ai' && this.ai && sourcesOf(this.g, l3).length) {
        on({ type: 'stage', text: '답을 읽고 다음 질문을 고르는 중' });
        try {
          let text = '';
          const show = (t) => { text += t; on({ type: 'draft', ...peekAsk(text) }); };
          const res = await this.ai.run({ ...askPrompt(this.g, v, l3), effort: 'low', maxTokens: 16000, schema: ASK_SCHEMA, signal, onText: show, onRestart: () => { text = ''; } });
          next = res.stop === 'end' ? parseAsk(res.text, goal, readCoverage(v)) : null;
          if (!next) note = 'AI의 답을 읽지 못해 준비된 질문으로 이어 갑니다.';
        } catch (e) {
          if (e.name === 'AbortError') throw e;
          note = `${e.message} 준비된 질문으로 이어 갑니다.`;
        }
      }
      const out = await this.commit(who, (g) => this.placeQuestion(g, id, goal, next));
      return { asked: !!out.result?.id, note, ...out };
    } finally { this.jobs.delete(lock); }
  }

  placeQuestion(g, id, goal, next) {
    const tx = new Tx(g), v = g.node(id), answers = answersOf(g, id), name = g.to(id, 'ABOUT')[0].name;
    let coverage = next?.coverage || readCoverage(v);
    // AI가 이미 두 번 물은 것을 또 고르면 준비된 다음 질문으로 바꿉니다.
    const open = new Set(openSlots(goal, coverage, answers, { ai: true }).map((s) => s.id));
    let q = next?.question && (!next.slot || open.has(next.slot)) ? next : null;
    if (!q && !next?.enough) { coverage = judgeAll(coverage, answers); q = scriptedQuestion(goal, coverage, answers, name); }
    const slot = q?.slot || '', stage = slotsFor(goal).find((s) => s.id === slot)?.stage || (q ? v.stage : 'done');
    tx.set(id, { coverage: JSON.stringify(coverage), stage });
    const last = answers.filter((a) => a.answeredAt).at(-1);
    if (next?.ack && last && !last.ack) tx.set(last.id, { ack: next.ack });
    let made = null;
    if (q) {
      made = tx.add('Answer', { ord: (answers.at(-1)?.ord || 0) + 1, slot, kind: 'ask', question: q.question, why: q.why || '', hints: JSON.stringify(q.hints || []), askedAt: new Date().toISOString() });
      tx.link('ASKED', id, made);
    }
    return { ops: tx.ops, label: q ? `인터뷰 질문을 만듦` : '인터뷰 질문을 마침', result: { id: made, enough: !!next?.enough || !q } };
  }

  // 답 저장. AI를 쓰지 않는 인터뷰는 답의 길이로 파악 정도를 정합니다.
  async saveAnswer(who, id, { answerId, body, skip = false }) {
    const { v } = this.interview(id);
    const text = skip ? '' : String(body || '').trim().slice(0, 20000);
    if (!skip && !text) deny('답을 입력하세요.');
    return this.commit(who, (g) => {
      const a = g.node(answerId);
      if (a?.t !== 'Answer' || !g.edge('ASKED', id, answerId)) deny('질문을 찾을 수 없습니다.', 'gone');
      if (a.answeredAt) deny('이미 답한 질문입니다.', 'conflict');
      const tx = new Tx(g);
      tx.set(answerId, { body: text, answeredAt: new Date().toISOString(), author: who.name });
      if (a.kind === 'ask' && a.slot && (skip || v.mode !== 'ai' || !this.ai || isDontKnow(text))) {
        const c = readCoverage(g.node(id));
        c[a.slot] = { s: skip ? 'skip' : judgePlain(text), note: skip ? '다른 분께 확인 필요' : noteOf(text) };
        tx.set(id, { coverage: JSON.stringify(c) });
      }
      return { ops: tx.ops, label: skip ? '인터뷰 질문을 건너뜀' : '인터뷰에 답함' };
    });
  }

  // 업무 매뉴얼, 업무분장표 같은 참고 자료를 근거로 붙입니다.
  addDoc(who, id, { title, body }) {
    this.interview(id);
    const text = String(body || '').trim();
    if (!text) deny('붙여 넣을 내용이 없습니다.');
    return this.commit(who, (g) => {
      const tx = new Tx(g), now = new Date().toISOString();
      const a = tx.add('Answer', { ord: (answersOf(g, id).at(-1)?.ord || 0) + 1, slot: 'doc', kind: 'doc', question: String(title || '').trim() || '참고 자료', body: text.slice(0, 20000), askedAt: now, answeredAt: now, author: who.name });
      tx.link('ASKED', id, a);
      return { ops: tx.ops, label: '참고 자료를 붙임', result: { id: a, cut: text.length > 20000 } };
    });
  }

  // 검증에서 나온 문제를 보완 질문으로 바꿉니다.
  followUps(who, id, { limit = 5, keys = null } = {}) {
    const { l3 } = this.interview(id);
    return this.commit(who, (g) => {
      const old = new Set(sourcesAll(g, l3).map((a) => a.slot));
      const found = openFindings(g, l3).filter((f) => RULES[f.rule].ask && !old.has(f.key) && (!keys || keys.includes(f.key)));
      const picked = spreadRules(found).slice(0, limit);
      const tx = new Tx(g);
      let ord = answersOf(g, id).at(-1)?.ord || 0;
      for (const f of picked) {
        const a = tx.add('Answer', { ord: ++ord, slot: f.key, kind: 'follow', question: RULES[f.rule].ask(f), why: `${RULES[f.rule].title}: ${f.text}`, askedAt: new Date().toISOString() });
        tx.link('ASKED', id, a);
      }
      return { ops: tx.ops, label: `보완 질문 ${picked.length}개를 만듦`, result: { made: picked.length, left: found.length - picked.length } };
    });
  }

  async sampleAnswer(id, answerId, { signal, on = () => {} } = {}) {
    if (!this.ai) deny('AI가 연결되어 있지 않습니다.', 'no-ai');
    const { v, l3 } = this.interview(id), a = this.g.node(answerId);
    if (!a) deny('질문을 찾을 수 없습니다.', 'gone');
    const res = await this.ai.run({ ...sampleAnswerPrompt(this.g, v, l3, a.question), effort: 'low', maxTokens: 8000, signal, onText: (t) => on({ type: 'text', text: t }) });
    if (!res.text.trim()) deny('AI가 예시 답변을 만들지 못했습니다. 직접 적어 주세요.', 'ai');
    return { text: res.text.trim() };
  }

  // ── 분해 ────────────────────────────────────────────────

  // 업무를 L7까지 나눕니다. L3이면 골격(L4·L5)을 만든 뒤 L4마다 나누고, 그 아래 단위면 그 단위만 나눕니다.
  async split(who, unitId, { on = () => {}, signal, restart = false } = {}) {
    if (!isLead(who)) deny('업무 나누기는 컨설턴트가 할 수 있습니다.', 'denied');
    if (!this.ai) deny('AI가 연결되어 있지 않습니다. ‘텍스트로 넣기’나 직접 입력을 쓰세요.', 'no-ai');
    const unit = this.g.node(unitId);
    if (unit?.t !== 'Unit' || unit.level < 3 || unit.level > 6) deny('L3~L6 단위를 고르세요.');
    if (unit.status === 'approved') deny('승인된 업무입니다. 나누려면 먼저 승인을 취소하세요.', 'locked');
    const l3 = processOf(this.g, unitId).id;
    if (!sourcesOf(this.g, l3).length) deny('먼저 인터뷰 답변이나 참고 자료를 넣어 주세요.');
    return this.alone(l3, '업무 나누기', async () => {
      const total = { unit: 0, data: 0, issue: 0, suggest: 0, skipped: 0, failed: [] };
      const count = (r) => { for (const k of ['unit', 'data', 'issue', 'suggest']) total[k] += r.made[k]; total.skipped += r.skipped; };
      if (unit.level > 3) {
        if (!isLeaf(this.g, unitId)) deny('이미 나뉜 업무입니다. 하위 업무를 고르거나 직접 고쳐 주세요.');
        on({ type: 'stage', text: say(`‘${unit.name}’을(를) 스텝까지 나누는 중`) });
        count(await this.expand(who, l3, unitId, { on, signal }));
        return total;
      }
      // 다시 나눌 때: AI에게는 빈 업무로 보여 주고, 옛 분해는 새것을 받은 뒤에 한 번에 바꿉니다. 실패하면 옛것이 그대로 남습니다.
      const again = kidsOf(this.g, l3).length > 0, bare = again ? this.g.clone() : this.g;
      if (again) { if (!restart) deny('이미 나뉜 업무입니다.', 'exists'); clear(bare, who, l3); }
      on({ type: 'stage', text: '인터뷰를 읽고 큰 단계(L4·L5)를 나누는 중' });
      const heard = sourcesOf(this.g, l3).map((s) => s.answer.id);
      count(await this.lines(who, l3, skeletonPrompt(bare, l3), {
        on, signal, used: heard, again, only: (l) => l.t !== 'unit' || String(l.k).split('.').length <= 2,
        label: (m) => `AI가 ${again ? '처음부터 다시 ' : ''}L4·L5 ${m.unit}개를 나눔`,
      }));
      const parts = kidsOf(this.g, l3).filter((u) => u.kind === 'work').map((u) => u.id);
      let done = 0, stop = '';
      on({ type: 'parts', total: parts.length, done });
      await pool(parts, this.parallel, async (p) => {
        const name = this.g.node(p)?.name;
        if (!name) return;
        if (stop) { total.failed.push({ id: p, name, why: stop }); return; }
        try { count(await this.expand(who, l3, p, { on, signal })); } catch (e) {
          if (e.name === 'AbortError') throw e;
          if (e.final) stop = e.message; // 한도나 권한처럼 다시 불러도 같은 문제면 나머지는 부르지 않습니다
          total.failed.push({ id: p, name, why: e.message }); // 한 부분이 실패해도 나머지는 계속합니다
        }
        on({ type: 'parts', total: parts.length, done: ++done, name });
      });
      if (total.failed.length === parts.length) deny(total.failed[0].why, 'ai');
      return total;
    });
  }

  expand(who, l3, unitId, { on, signal }) {
    const head = shortCode(this.g, unitId);
    // 맡은 부분 밖의 번호를 새로 만들지는 못하게 합니다(이어 붙이는 next·in은 허용).
    const only = (l) => l.t !== 'unit' || String(l.k) === head || String(l.k).startsWith(`${head}.`);
    return this.lines(who, l3, detailPrompt(this.g, l3, unitId), { on, signal, only, label: (m) => `AI가 ‘${this.g.node(unitId)?.name || ''}’을(를) ${m.unit}개로 나눔` });
  }

  // 새로 들은 보완 답변을 반영합니다.
  async patch(who, id, { on = () => {}, signal } = {}) {
    if (!isLead(who)) deny('보완 답변 반영은 컨설턴트가 할 수 있습니다.', 'denied');
    if (!this.ai) deny('AI가 연결되어 있지 않습니다. 답변을 보고 직접 고쳐 주세요.', 'no-ai');
    const { l3 } = this.interview(id);
    const fresh = freshAnswers(this.g, l3).map((a) => a.id);
    if (!fresh.length) deny('새로 들은 답변이 없습니다.');
    return this.alone(l3, '보완 반영', async () => {
      on({ type: 'stage', text: `새 답변 ${fresh.length}개를 반영하는 중` });
      const r = await this.lines(who, l3, patchPrompt(this.g, l3, { fresh, findings: openFindings(this.g, l3).slice(0, 25) }), {
        on, signal, used: fresh, patch: true, label: () => `AI가 보완 답변 ${fresh.length}개를 반영함`,
      });
      return { ...r.made, skipped: r.skipped, cut: r.cut };
    });
  }

  // AI의 답을 줄 단위로 받아 한 번에 반영합니다. 중간에 끊기면 읽은 데까지만 반영합니다.
  // used: 이 작업으로 반영이 끝나는 답변, again: 있던 분해를 비우고 새로 넣음
  async lines(who, l3, { system, prompt }, { on, signal, only = () => true, label, used = [], patch = false, again = false }) {
    const listen = () => new LineReader((l) => on({ type: 'line', line: l }));
    let reader = listen(), heard = false;
    const answers = sourcesOf(this.g, l3).map((s) => s.answer.id), was = keyMapOf(this.g, l3);
    const seen = new Map([...this.g.all('Unit'), ...this.g.all('Data')].map((n) => [n.id, n.updatedAt])); // 그 사이 사람이 고친 것을 알아보려고
    const res = await this.ai.run({ system, prompt, effort: 'medium', maxTokens: 64000, signal, onText: (t) => { heard = true; reader.push(t); }, onRestart: () => { reader = listen(); on({ type: 'restart' }); } });
    if (!heard) reader.push(res.text);
    const all = reader.end(), cut = res.stop === 'length';
    if (res.stop === 'refusal') deny('AI가 이 내용의 처리를 거절했습니다. 답변의 표현을 바꾸거나 직접 입력해 주세요.', 'ai');
    if (!all.length && (!patch || cut || reader.bad || reader.talk)) deny('AI의 답을 읽지 못했습니다. 다시 시도해 주세요.', 'ai'); // 보완 반영에서 빈 답은 바꿀 것이 없다는 뜻입니다
    const out = await this.commit({ name: 'AI', role: 'consultant' }, (g) => {
      const cleared = again ? clear(g, who, l3) : [];
      // AI가 답하는 동안 사람이 업무를 넣고 빼서 번호가 달라졌을 수 있으므로, 물어볼 때의 번호표를 씁니다.
      const keys = again ? new Map() : new Map([...was].filter(([, id]) => g.node(id)));
      const r = applyLines(g, all.filter(only), { root: l3, answers, keys, patch, seen });
      if (again && !r.made.unit) deny('AI의 답에서 업무를 읽지 못했습니다. 다시 시도해 주세요.', 'ai');
      const tx = new Tx(g);
      if (!cut) for (const a of used) if (g.node(a)) tx.set(a, { used: true }); // 다 읽지 못했으면 이어서 다시 반영할 수 있게 둡니다
      return { ops: [...cleared, ...r.ops, ...tx.ops], label: label(r.made), result: { made: r.made, skipped: r.skipped.length + reader.bad, cut } };
    });
    if (cut) on({ type: 'note', text: 'AI의 답이 중간에 끊겼습니다. 읽은 데까지 반영했습니다.' });
    on({ type: 'commit', seq: out.seq });
    return out.result;
  }

  // 같은 업무에 AI 작업이 둘 겹치지 않게 합니다.
  async alone(l3, name, work) {
    if (this.jobs.has(l3)) deny(`이 업무는 지금 ${this.jobs.get(l3)} 중입니다. 끝난 뒤에 다시 시도하세요.`, 'busy');
    this.jobs.set(l3, name);
    try { return await work(); } finally { this.jobs.delete(l3); }
  }
}

const sourcesAll = (g, l3) => g.from(l3, 'ABOUT').filter((n) => n.t === 'Interview').flatMap((v) => answersOf(g, v.id));

// 나눈 뒤에 새로 들어서 아직 반영하지 않은 답변
export const freshAnswers = (g, l3) => (kidsOf(g, l3).length ? sourcesAll(g, l3).filter((a) => a.answeredAt && a.body && !a.used) : []);

// 규칙마다 하나씩 돌아가며 골라, 질문이 한 종류로 쏠리지 않게 합니다.
function spreadRules(found) {
  const byRule = new Map();
  for (const f of found) { if (!byRule.has(f.rule)) byRule.set(f.rule, []); byRule.get(f.rule).push(f); }
  const out = [];
  for (let i = 0; out.length < found.length; i++) for (const list of byRule.values()) if (list[i]) out.push(list[i]);
  return out;
}

async function pool(items, size, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => { while (queue.length) await work(queue.shift()); }));
}

// 있던 분해를 비웁니다. 사람이 확인한 것이 있으면 비우지 않습니다.
function clear(g, who, l3) {
  if (underIds(g, l3).slice(1).some((u) => g.node(u).status !== 'draft')) deny('현업이 확인한 업무가 있어 처음부터 다시 나눌 수 없습니다. 보완 답변을 반영하거나 직접 고쳐 주세요.', 'locked');
  return kidsOf(g, l3).flatMap((k) => run(g, who, 'unit.del', { id: k.id }).ops);
}

// 이미 하위가 있는 단위 아래에 이어 붙일 때 번호를 뒤로 밉니다(‘끝’은 번호가 아니므로 그대로).
function renumber(lines, base, shift) {
  const at = base ? base.split('.').length : 0;
  const move = (k) => { if (!/^[\d.]+$/.test(k)) return k; const p = String(k).split('.'); p[at] = String(Number(p[at]) + shift); return p.join('.'); };
  return lines.map((l) => { const o = { ...l }; for (const f of ['k', 'u', 'from', 'to']) if (o[f]) o[f] = move(o[f]); return o; });
}

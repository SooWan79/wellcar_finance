// 화면이 하는 일을 한곳에서 받는 창구. 서버와 데모가 같은 것을 씁니다.
// 오래 걸리는 AI 작업은 창구가 맡아 두므로, 시작한 사람이 화면을 닫아도 끝까지 진행되고 다른 사람의 화면에도 보입니다.
import { GraphError, newId } from './graph.js';
import { say } from './words.js';

// 바로 끝나는 일
const QUICK = {
  cmd: (s, who, b) => s.exec(who, String(b.name || ''), b.args),
  undo: (s, who, b) => s.undo(who, Number(b.seq)),
  outline: (s, who, b) => s.outline(who, b.unit, String(b.text || '')),
  doc: (s, who, b) => s.addDoc(who, b.interview, b),
  followUps: (s, who, b) => s.followUps(who, b.interview, { limit: Math.min(20, Number(b.limit) || 5), keys: Array.isArray(b.keys) ? b.keys : null }),
};

// AI가 하는 일
const asked = async (work) => { const { label = '', asked: yes, note = '', result } = await work; return { label, result: { asked: yes, note, enough: !!result?.enough } }; };
const LONG = {
  ask: { name: '질문 만들기', run: (s, who, b, o) => asked(s.ask(who, b.interview, o)) },
  // 보완 질문의 답은 저장만 합니다. 인터뷰 질문의 답이면 이어서 다음 질문을 만듭니다.
  answer: { name: '다음 질문 만들기', run: (s, who, b, o) => (s.g.node(b.answerId)?.kind === 'follow' ? s.saveAnswer(who, b.interview, b) : asked(s.ask(who, b.interview, { ...o, answer: b }))) },
  sample: { name: '예시 답변 만들기', run: (s, who, b, o) => s.sampleAnswer(b.interview, b.answerId, o) },
  split: { name: '업무 나누기', run: (s, who, b, o) => s.split(who, b.unit, { ...o, restart: !!b.restart }) },
  patch: { name: '보완 답변 반영', run: (s, who, b, o) => s.patch(who, b.interview, o) },
};

// 컨설턴트만 하는 일. 화면도 이 단추들은 컨설턴트에게만 보여 줍니다.
// 답하기, 고치기, 확인, 글로 넣기, 되돌리기는 현업도 합니다. 승인한 것을 지키고 남의 것을 막는 일은 편집 명령(core/edit.js)과 되돌리기(core/studio.js)가 항목마다 살핍니다.
const LEAD = { split: '업무 나누기', patch: '보완 답변 반영', sample: '예시 답 만들기', followUps: '보완 질문 만들기', doc: '참고 자료 붙이기' };

export const isLong = (kind) => Object.hasOwn(LONG, kind);
export const isQuick = (kind) => Object.hasOwn(QUICK, kind);

export class Desk {
  constructor(studio) { this.studio = studio; this.jobs = new Map(); this.after = () => {}; }

  // 진행 중인 AI 작업. 다른 사람의 화면에도 이 내용이 보입니다.
  running() { return [...this.jobs.values()].map(({ ctrl, ...job }) => job); }

  snapshot() { return { ...this.studio.snapshot(), jobs: this.running() }; }
  since(seq) { return { ...this.studio.since(seq), jobs: this.running() }; }

  // 일을 하고, since 뒤로 달라진 것을 함께 돌려줍니다. 화면은 받은 변경을 그대로 따라 적용합니다.
  async act(who, kind, body, { on = () => {}, since = null } = {}) {
    const b = body && typeof body === 'object' ? body : {};
    if (!isQuick(kind) && !isLong(kind)) throw new GraphError(`알 수 없는 일입니다: ${kind}`);
    if (LEAD[kind] && who.role === 'sme') throw new GraphError(say(`${LEAD[kind]}은(는) 컨설턴트가 할 수 있습니다.`), 'denied');
    const { ops, seq, label = '', result, ...rest } = isQuick(kind) ? await QUICK[kind](this.studio, who, b) : await this.work(kind, who, b, on);
    this.after(who, kind);
    return { label, ...rest, did: label ? seq : 0, result: result ?? null, ...(since == null ? { seq: this.studio.seq } : this.since(since)) };
  }

  async work(kind, who, b, on) {
    const ctrl = new AbortController();
    const job = { id: newId('j'), kind, name: LONG[kind].name, by: who.name, byId: who.id || '', unit: b.unit || '', interview: b.interview || '', at: new Date().toISOString(), text: '', done: 0, total: 0, ctrl };
    this.jobs.set(job.id, job);
    const tell = (e) => {
      if (e.type === 'stage') job.text = e.text;
      if (e.type === 'parts') Object.assign(job, { done: e.done, total: e.total });
      try { on(e); } catch { /* 보고 있던 화면이 닫혀도 작업은 계속합니다 */ }
    };
    tell({ type: 'job', id: job.id });
    try {
      const out = await LONG[kind].run(this.studio, who, b, { on: tell, signal: ctrl.signal });
      return 'result' in out ? out : { result: out };
    } catch (e) {
      if (ctrl.signal.aborted) throw new GraphError('멈췄습니다. 그때까지 만든 내용은 남아 있습니다.', 'stopped');
      throw e;
    } finally { this.jobs.delete(job.id); }
  }

  cancel(who, id) {
    const job = this.jobs.get(id);
    if (!job) return false;
    if (who.role === 'sme' && job.byId !== who.id) throw new GraphError('다른 사람이 시작한 작업은 컨설턴트만 멈출 수 있습니다.', 'denied');
    job.ctrl.abort();
    return true;
  }
}

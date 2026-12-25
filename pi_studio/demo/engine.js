// 데모의 그래프DB. 서버와 같은 엔진(Ladybug)의 브라우저용이며, 직접 질의를 처음 쓸 때 내려받습니다.
// 프로젝트의 변경 이력을 서버와 똑같은 Cypher 문장으로 넣은 뒤, 화면에서 쓴 질의를 그대로 실행합니다.
import { LadybugProject } from '../core/lbug.js';
import { readOnlyProblem } from '../core/cypher.js';

const MB = 1024 * 1024;

export class Engine {
  // base: 엔진 파일이 있는 주소, bytes: 내려받을 크기(진행 표시에 씀), load: 시험에서 다른 엔진을 끼울 때
  constructor({ base = '', bytes = 0, load = null } = {}) { Object.assign(this, { base, bytes, load: load || ((on) => this.fetch(on)), now: null, turn: Promise.resolve() }); }

  async fetch(on) {
    const mod = await import(new URL('index.js', this.base).href), lb = mod.default ?? mod;
    const res = await fetch(new URL('lbug_wasm_worker.js', this.base));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader(), parts = [];
    let got = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      parts.push(value); got += value.length;
      on(`그래프DB 엔진을 내려받는 중 ${Math.round(got / MB)}/${Math.round(Math.max(this.bytes, got) / MB)}MB`);
    }
    lb.setWorkerPath(URL.createObjectURL(new Blob(parts, { type: 'text/javascript' })));
    on('그래프DB를 켜는 중');
    await lb.init();
    return lb;
  }

  // 질의는 한 번에 하나씩 차례대로
  ask(pid, log, text, { limit = 500, on = () => {} } = {}) {
    const problem = readOnlyProblem(text);
    if (problem) return Promise.reject(new Error(problem));
    const job = async () => {
      this.lb ||= this.load(on).catch((e) => { this.lb = null; throw new Error('그래프DB 엔진을 켜지 못했습니다. 네트워크를 확인하고 다시 실행해 보세요.', { cause: e }); });
      const lb = await this.lb;
      const p = await this.bring(lb, pid, log, on);
      on('질의를 실행하는 중');
      return p.cypher(text, { limit });
    };
    const next = this.turn.then(job, job);
    this.turn = next.catch(() => {});
    return next;
  }

  forget(pid) { if (this.now?.pid === pid) this.now = null; }

  // 그래프DB를 이력의 끝까지 따라오게 합니다. 처음이면 표부터 만들고 처음부터 넣습니다.
  async bring(lb, pid, log, on) {
    if (this.now?.pid !== pid || this.now.seq > (log.at(-1)?.seq ?? 0)) {
      const old = this.now;
      this.now = null;
      await old?.project.close().catch(() => {});
      const project = new LadybugProject(lb, new lb.Database(':memory:', 256 * MB));
      on('그래프DB에 표를 만드는 중');
      await project.init();
      this.now = { pid, project, seq: 0 };
    }
    const now = this.now, rest = log.filter((c) => c.seq > now.seq), all = rest.reduce((n, c) => n + c.ops.length, 0);
    let n = 0;
    for (const c of rest) {
      if (all > 60) on(`업무와 데이터를 그래프DB에 넣는 중 ${Math.round((n / all) * 100)}%`);
      try { await now.project.apply(c.ops, c); } catch (e) { this.now = null; await now.project.close().catch(() => {}); throw e; } // 반쯤 들어간 것은 버리고 다음에 처음부터
      now.seq = c.seq; n += c.ops.length;
    }
    return now.project;
  }
}
